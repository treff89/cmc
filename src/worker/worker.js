// Web Worker: reading, anonymisation, decoding, segmentation, planning and motion analysis all run here, on the
// user's own device. Nothing is sent anywhere (the page forbids every network connection).
// main -> worker
//   {type:'scan', files}                 -> {type:'scanned', result}            (CT series + radiographs found)
//   {type:'analyze', seriesId, ids?}     -> {type:'analyzed', payload}          (bones, anatomy, automatic plan)
//   {type:'evaluate', plan, rom?}        -> {type:'evaluated', payload}         (measurements + resected meshes)
//   {type:'rom', plan, functional}       -> {type:'rom', payload}
//   {type:'trim', plan, functional}      -> {type:'trimmed', payload}            (bone to remove: auto osteophyte trim)
//   {type:'auto', system, lengthTarget}  -> {type:'auto', plan}
//   {type:'xray', id}                    -> {type:'xray', payload}
//   {type:'osteotomy', ost, plan}        -> {type:'analyzed', payload (keep: true)}  (fusion takedown: move the cuts)
// worker -> main: {type:'progress', fraction, label}, {type:'error', message}
import { StudyLoader } from '../dicom/index.js';
import { setWasmBinaries } from '../dicom/codecs.js';
import charlsWasm from '@cornerstonejs/codec-charls/decodewasm';
import openjpegWasm from '@cornerstonejs/codec-openjpeg/decodewasm';
import { segmentHand, boneStats } from '../cmc/segment.js';
import { blockFrame, defaultOsteotomy, splitFused, osteotomyFaces, metalNear, fusedBlockByMetal, tiltToPast, FUSION_RULES } from '../cmc/fusion.js';
import { identifyBones, articularAnatomy, canalProfile, labelPoints, solidBone, boneContacts } from '../cmc/anatomy.js';
import { planContext, autoPlan, evaluatePlan } from '../cmc/plan.js';
import { SYSTEMS } from '../cmc/implants.js';
import { ctArch } from '../cmc/length.js';
import { boneMesh } from '../cmc/mesh.js';
import { buildObstacles, movingBody, romSweep, kinContext, sweptTrim, poseContacts } from '../cmc/kinematics.js';
import { drr } from '../cmc/drr.js';
import { planSections, cortexExits } from '../cmc/sections.js';
import { boneQuality } from '../cmc/bonequality.js';
import { apPose, AP_DEFAULTS } from '../cmc/apview.js';
import { focusVolume } from '../core/focus.js';
import { findROI } from '../core/resample.js';
import { indexToWorld, worldToIndex, len3 } from '../core/affine.js';

// A bony region longer than BIG_LONG_MM, or wider than BIG_WIDE_MM in a second direction, is more than one hand/wrist
// (a hand with spread fingers reaches ~210 x 60 x 120 mm): ask where the thumb is.
const BIG_LONG_MM = 260, BIG_WIDE_MM = 190;
const CROP_MM = 150;

setWasmBinaries({ charls: charlsWasm, openjpeg: openjpegWasm });

const loader = new StudyLoader();
let seriesInfo = [];
let S = null; // current case: { seg, id, art, canal, ctx, solids, labelsOrig }
const post = (m, t) => self.postMessage(m, t || []);
const progress = (fraction, label) => post({ type: 'progress', fraction, label });
const tick = () => new Promise((r) => setTimeout(r, 0));

self.onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.type === 'scan') await scan(m.files);
    else if (m.type === 'analyze') await analyze(m.seriesId, m.ids || {}, m.pick || null, m.opts || {});
    else if (m.type === 'osteotomy') {
      if (m.reset && S.fusion) S.fusion.ost = null; // back to the automatic cut
      await fusionPlan({ m1: S.fusion && S.fusion.block }, 0, { ost: m.reset ? null : m.ost, plan: m.plan });
    }
    else if (m.type === 'reidentify') await reidentify(m.ids || {});
    else if (m.type === 'evaluate') evaluate(m.plan, m.seq);
    else if (m.type === 'rom') rom(m.plan, m.functional, m.seq);
    else if (m.type === 'trim') trim(m.plan, m.functional, m.labels);
    else if (m.type === 'pose') pose(m.plan, m.ra, m.pa, m.seq);
    else if (m.type === 'auto') post({ type: 'auto', plan: autoPlan(S.ctx, m.system, { lengthTarget: m.lengthTarget }) });
    else if (m.type === 'xray') await xray(m.id);
    else if (m.type === 'apview') await apViewMsg(m.view || AP_DEFAULTS);
  } catch (e) {
    post({ type: 'error', message: (e && e.message) || String(e), during: m.type });
  }
};

async function scan(files) {
  const sources = files.map((f) => ({ name: f.webkitRelativePath || f.name, size: f.size, read: () => f.arrayBuffer() }));
  try {
    const result = await loader.scan(sources, (p) => progress(p.total ? p.done / p.total : 0, p.message || 'Reading files…'));
    seriesInfo = result.series;
    post({ type: 'scanned', result });
  } catch (e) {
    if (e.code === 'NO_CT_SERIES') post({ type: 'scanned', result: e.result, message: e.message });
    else throw e;
  }
}

async function xray(id) {
  progress(0.3, 'Decoding the radiograph');
  const x = await loader.readXray(id);
  post({ type: 'xray', payload: x }, [x.gray.buffer, x.raw.buffer]);
}

let pending = null; // { seriesId, vol, preview } while the user picks the thumb on a large scan

async function analyze(seriesId, ids, pick, opts = {}) {
  if (pick == null && pending && pending.opts) opts = pending.opts;
  const info = seriesInfo.find((s) => s.id === seriesId);
  let vol;
  if (pending && pending.seriesId === seriesId) vol = pending.vol;
  else {
    progress(0.01, 'Decoding images');
    vol = await loader.buildVolume(seriesId, (p) => progress(0.15 * (p.total ? p.done / p.total : 0), 'Decoding images'));
    await tick();
  }
  let crop = null;
  if (pick && pending && pending.preview) {
    const c = pending.preview.toWorld(pick[0], pick[1]);
    crop = { min: c.map((x) => x - CROP_MM / 2), max: c.map((x) => x + CROP_MM / 2) };
  } else if (!pick) {
    const preview = largeScanPreview(vol);
    if (preview) {
      pending = { seriesId, vol, preview, opts };
      post({ type: 'pickThumb', seriesId, image: { w: preview.w, h: preview.h, gray: preview.gray }, extentMm: preview.extentMm });
      return;
    }
  }
  pending = null;
  if (pick && pending && pending.opts) opts = pending.opts;
  const segOpts = { ...(crop ? { crop } : {}), removeMetal: !!opts.removeMetal, fusion: !!opts.fusion };
  const seg = await segmentHand(vol, segOpts, (f, l) => progress(0.15 + 0.6 * f, l || 'Segmenting bones'));
  seg.labelsOrig = seg.labels.slice();
  seg.bonesOrig = seg.bones.slice();
  S = { seg, info, opts };
  await identifyAndPlan(ids, 0.75);
}

async function reidentify(ids) {
  S.seg.labels = S.seg.labelsOrig.slice();
  S.seg.bones = S.seg.bonesOrig.slice();
  delete S.seg._boxes;
  S.boneQuality = undefined; // bones re-identified
  if (S.fusion) S.fusion = { ...S.fusion, block: ids.m1 || S.fusion.block, ost: ids.m1 && ids.m1 !== S.fusion.block ? null : S.fusion.ost };
  await identifyAndPlan(ids, 0);
}

/**
 * CMC1 fusion takedown: find the fused M1 + trapezium block, split it at the osteotomy (default: the old joint line),
 * then plan as for a native joint with the osteotomy faces as the joint surfaces. `keep` = { ost, plan } re-splits
 * with the user's cuts and keeps their plan (the bone meshes of the two pieces are rebuilt).
 */
async function fusionPlan(ids, p0, keep = null) {
  const { seg } = S;
  progress(p0 + 0.02, keep ? 'Cutting the osteotomy' : 'Finding the fused thumb block');
  await tick();
  seg.labels = seg.labelsOrig.slice();
  seg.bones = seg.bonesOrig.slice();
  delete seg._boxes;
  let block = ids.m1 || (S.fusion && S.fusion.block) || null;
  if (!block) block = fusedBlockByMetal(seg); // the fusion hardware marks the block
  if (!block) {
    const id0 = identifyBones(seg, { fusion: true, mergeTrapezium: false });
    block = id0.ids && id0.ids.m1;
    if (!block) {
      const meshes = await allMeshes(seg, null, p0);
      post({ type: 'analyzed', payload: { ok: false, fusion: true, warnings: ['The fused thumb block was not found. Click it in the 3D view and choose "This is the fused thumb (M1 + trapezium)".', ...(id0.warnings || [])], meshes: meshes.list, bones: boneList(seg, null) } }, meshes.transfer);
      return;
    }
  }
  const frame = blockFrame(seg, block);
  if (!frame) throw new Error('The fused block is too small to plan.');
  const def = defaultOsteotomy(frame);
  const trapLabel = seg.bonesOrig.reduce((m, b) => Math.max(m, b.label), 0) + 1;
  const minVox = 30 / seg.grid.voxel ** 3;
  // a re-cut changes only the block's two pieces: stats, contacts and boxes of every other bone are kept from the
  // segmentation, and only the block's box is scanned (a few seconds instead of ~25 s on a large hand scan)
  const gapV = Math.max(2, Math.round(1.2 / seg.grid.voxel));
  if (!S.contactsOrig) S.contactsOrig = boneContacts(seg.labelsOrig, seg.grid.dims, gapV);
  const changed = new Set([block, trapLabel]);
  const cutAt = (o) => {
    const sp = splitFused(seg.labelsOrig, seg.grid, block, trapLabel, o);
    seg.labels = sp.labels;
    delete seg._boxes;
    const d = seg.grid.dims, bb = sp.box;
    const grown = bb && [Math.max(0, bb[0] - gapV), Math.max(0, bb[1] - gapV), Math.max(0, bb[2] - gapV), Math.min(d[0] - 1, bb[3] + gapV), Math.min(d[1] - 1, bb[4] + gapV), Math.min(d[2] - 1, bb[5] + gapV)];
    const pieces = bb ? boneStats(seg.labels, trapLabel, seg.grid, seg.S, minVox, { box: bb, only: changed }) : [];
    seg.bones = [...seg.bonesOrig.filter((b) => !changed.has(b.label)), ...pieces].sort((a, b) => b.volumeMm3 - a.volumeMm3);
    return { sp, id: identifyBones(seg, { m1Label: block, trapLabel, fusion: true, contactsBase: grown ? { list: S.contactsOrig, changed, box: grown } : null }) };
  };
  let ost = keep && keep.ost ? keep.ost : (S.fusion && S.fusion.block === block && S.fusion.ost) || null;
  if (!ost && !keep && S.opts && S.opts.ost) { ost = S.opts.ost; S.opts.ost = null; } // from a saved plan (once)
  progress(p0 + 0.04, 'Identifying the pieces');
  await tick();
  let cut;
  if (ost) cut = cutAt(ost);
  else {
    // first at the old joint line square to the M1 shaft, to find the PAST; then tilt the trapezium cut toward it
    ost = { p: def.p, n: def.n, gap: 0, pastW: 0 };
    cut = cutAt(ost);
    const past = cut.id.ok ? articularAnatomy(seg, cut.id).past : null;
    if (past) { ost = tiltToPast(ost, past.n, FUSION_RULES.cutPastWeight); cut = cutAt(ost); }
  }
  const { sp, id } = cut;
  S.fusion = { block, trapLabel, ost, def, frame: { base: frame.base, axis: frame.axis, length: frame.length, area: frame.area }, waferVoxels: sp.wafer, waferMm3: sp.waferVoxels * seg.grid.voxel ** 3, trapMm3: sp.trapVoxels * seg.grid.voxel ** 3, m1Mm3: sp.m1Voxels * seg.grid.voxel ** 3 };
  if (!id.ok) {
    const meshes = await allMeshes(seg, null, p0);
    post({ type: 'analyzed', payload: { ok: false, fusion: true, warnings: [...id.warnings, 'Check the osteotomy level, or click the fused block and choose "This is the fused thumb".'], meshes: meshes.list, bones: boneList(seg, null) } }, meshes.transfer);
    return;
  }
  const art = articularAnatomy(seg, id);
  // the osteotomy faces are the joint surfaces now
  const faces = osteotomyFaces(seg.labels, seg.grid, id.ids, ost);
  if (faces.dast) art.dast = faces.dast;
  if (faces.m1base) art.m1base = faces.m1base;
  art.warnings = art.warnings.filter((w) => !/Trapezio-metacarpal articular surface/.test(w));
  const canal = canalProfile(seg, id);
  const ctx = planContext(seg, id, art, canal);
  ctx.fusion = true;
  S = { ...S, id, art, canal, ctx, thumbPts: null, thumbChain: null };
  progress(p0 + 0.06, 'Planning the implant');
  await tick();
  // a moved osteotomy keeps the user's implant choices; the M1 squaring cut follows the new face
  // a re-cut reshapes the trapezium piece: re-plan the cup for it unless the surgeon has set the cup by hand
  let plan;
  if (keep && keep.plan) { const ap = autoPlan(ctx, keep.plan.system || 'touch'); plan = { ...keep.plan, m1Cut: ap.m1Cut, ...(keep.plan.cupEdited ? {} : { cup: ap.cup }) }; } else plan = { ...autoPlan(ctx, 'touch'), fusion: ost };
  plan.fusion = ost;
  const { arch, image } = apView(AP_DEFAULTS);
  const meshes = await allMeshes(seg, id, p0 + 0.08, keep ? new Set([block, trapLabel]) : null);
  const wafer = waferMesh();
  const hw = keep ? null : hardwareMesh(); // the hardware does not move: the page keeps the mesh it has
  const transfer = [...meshes.transfer];
  for (const m of [wafer, hw]) if (m) transfer.push(m.positions.buffer, m.indices.buffer);
  if (image) transfer.push(image.gray.buffer);
  post({
    type: 'analyzed',
    payload: {
      ok: true, keep: !!keep, warnings: [...id.warnings, ...art.warnings], bones: boneList(seg, id), meshes: meshes.list,
      ids: id.ids, side: id.side, thumbChain: thumbChain(seg, id), frame: id.frame, M1: strip(id.M1), M2: id.M2 && strip(id.M2),
      anatomy: { ...anatomySummary(art), stt: sttPoint(id, art) }, canal: { wDir: canal.wDir, dDir: canal.dDir, cortHU: canal.cortHU, sections: canal.sections.map((s) => ({ t: s.t, ok: s.ok, outer: s.outer && { w: s.outer.w, d: s.outer.d }, canal: s.canal && { w: s.canal.w, d: s.canal.d } })) },
      plan, arch: archPayload(arch), drr: image, voxel: seg.grid.voxel, series: S.info ? { label: S.info.label, age: S.info.age, sex: S.info.sex } : null,
      fusion: fusionSummary(), waferMesh: wafer, hardwareMesh: hw, metal: metalSummary(), boneQuality: boneQualityOnce(seg, id),
    },
  }, transfer);
}

/** Fusion takedown: where the osteotomy and the M1 squaring cut leave the cortex, from the M1 head tip (MP joint). */
function cutGuide(ev, plan) {
  const F = S.fusion, seg = S.seg, M1 = S.id.M1, g = seg.grid, [nx, ny, nz] = g.dims;
  const lab = seg.labelsOrig, ids = new Set([F.block]);
  const inBone = (p) => {
    const [fi, fj, fk] = worldToIndex(g, p), i = Math.round(fi), j = Math.round(fj), k = Math.round(fk);
    return i >= 0 && j >= 0 && k >= 0 && i < nx && j < ny && k < nz && ids.has(lab[i + nx * (j + ny * k)]);
  };
  const o = plan.fusion || F.ost;
  const ost1 = cortexExits(inBone, o, M1.base, M1.axis, M1.head, S.id.frame);
  const cutP = add3(M1.base, M1.axis.map((x) => x * plan.m1Cut.t));
  return { ost1, m1LeftMm: dot3(sub3(M1.head, cutP), M1.axis), gapMm: o.gap || 0 };
}
const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function fusionSummary() {
  const F = S.fusion, M1 = S.id.M1, art = S.art;
  if (!F) return null;
  // trapezium left under the cut, along the M1 axis: from the cut face to the far side of the trapezium piece
  let trapH = 0;
  const tp = labelPoints(S.seg.labels, S.seg.grid, F.trapLabel, 2);
  for (const p of tp) trapH = Math.max(trapH, -((p[0] - F.ost.p[0]) * F.ost.n[0] + (p[1] - F.ost.p[1]) * F.ost.n[1] + (p[2] - F.ost.p[2]) * F.ost.n[2]));
  const tFromBase = (p) => (p[0] - F.frame.base[0]) * F.frame.axis[0] + (p[1] - F.frame.base[1]) * F.frame.axis[1] + (p[2] - F.frame.base[2]) * F.frame.axis[2];
  return {
    block: F.block, trapLabel: F.trapLabel, ost: F.ost, def: { p: F.def.p, n: F.def.n, tMm: F.def.tMm, why: F.def.why },
    frame: F.frame, tCutMm: tFromBase(F.ost.p), waferMm3: F.waferMm3, trapMm3: F.trapMm3, m1Mm3: F.m1Mm3,
    trapHeightMm: trapH, m1LengthMm: M1.length, faces: { dast: !!(art.dast && art.dast.osteotomy), m1base: !!(art.m1base && art.m1base.osteotomy) },
  };
}

/** Mesh of the wafer of fusion mass removed between the two cuts (shown as a ghost). */
function waferMesh() {
  const F = S.fusion;
  if (!F || !F.waferVoxels || !F.waferVoxels.length) return null;
  return maskMesh(F.waferVoxels, 9001);
}

/** Mesh of the metal (plates, screws), shown as hardware to remove. */
function hardwareMesh() {
  const core = S.seg.metalCore;
  if (!core) return null;
  const idx = [];
  for (let i = 0; i < core.length; i++) if (core[i]) idx.push(i);
  return idx.length ? maskMesh(idx, 9002) : null;
}

function maskMesh(indices, label) {
  // mesh the voxels on a grid cropped to their box (+2 voxels), not a whole-scan label array
  const g = S.seg.grid, [nx, ny, nz] = g.dims, plane = nx * ny;
  let x0 = nx, y0 = ny, z0 = nz, x1 = -1, y1 = -1, z1 = -1;
  for (const i of indices) {
    const x = i % nx, y = ((i / nx) | 0) % ny, z = (i / plane) | 0;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  if (x1 < 0) return null;
  x0 = Math.max(0, x0 - 2); y0 = Math.max(0, y0 - 2); z0 = Math.max(0, z0 - 2);
  x1 = Math.min(nx - 1, x1 + 2); y1 = Math.min(ny - 1, y1 + 2); z1 = Math.min(nz - 1, z1 + 2);
  const cx = x1 - x0 + 1, cy = y1 - y0 + 1, cz = z1 - z0 + 1;
  const lab = new Int32Array(cx * cy * cz);
  for (const i of indices) { const x = i % nx, y = ((i / nx) | 0) % ny, z = (i / plane) | 0; lab[x - x0 + cx * (y - y0 + cy * (z - z0))] = label; }
  const grid = { ...g, dims: [cx, cy, cz], origin: indexToWorld(g, x0, y0, z0), hu: null };
  const m = boneMesh({ labels: lab, grid }, label, {}, { stride: 1, smooth: 3, closeVox: 0 });
  return m ? { ...m, label } : null;
}

function metalSummary() {
  const seg = S.seg;
  return { voxels: seg.metalVoxels || 0, mm3: (seg.metalVoxels || 0) * seg.grid.voxel ** 3, removed: !!seg.removeMetal, haloMm3: seg.metalCut ? seg.metalCut.removed * seg.grid.voxel ** 3 : 0 };
}

async function identifyAndPlan(ids, p0) {
  if (S.opts && S.opts.fusion) return fusionPlan(ids, p0);
  const { seg } = S;
  progress(p0 + 0.02, 'Identifying bones');
  await tick();
  const id = identifyBones(seg, { m1Label: ids.m1 || null, extraTrapezium: ids.extraTrapezium || [] });
  if (!id.ok) {
    // still show the bones so the user can pick M1 and the trapezium by hand
    const meshes = await allMeshes(seg, null, p0);
    post({ type: 'analyzed', payload: { ok: false, warnings: id.warnings, meshes: meshes.list, bones: boneList(seg, null), metal: metalSummary(), fusionHint: fusionHint(seg, null) } }, meshes.transfer);
    return;
  }
  const art = articularAnatomy(seg, id);
  const canal = canalProfile(seg, id);
  const ctx = planContext(seg, id, art, canal);
  S = { ...S, id, art, canal, ctx, thumbPts: null, thumbChain: null };
  progress(p0 + 0.05, 'Planning the implant');
  await tick();
  const plan = autoPlan(ctx, 'touch');
  const { arch, image } = apView(AP_DEFAULTS);
  const meshes = await allMeshes(seg, id, p0 + 0.08);
  const transfer = [...meshes.transfer];
  if (image) transfer.push(image.gray.buffer);
  post({
    type: 'analyzed',
    payload: {
      ok: true, warnings: [...id.warnings, ...art.warnings], bones: boneList(seg, id), meshes: meshes.list,
      ids: id.ids, side: id.side, thumbChain: thumbChain(seg, id), frame: id.frame, M1: strip(id.M1), M2: id.M2 && strip(id.M2),
      anatomy: { ...anatomySummary(art), stt: sttPoint(id, art) }, canal: { wDir: canal.wDir, dDir: canal.dDir, cortHU: canal.cortHU, sections: canal.sections.map((s) => ({ t: s.t, ok: s.ok, outer: s.outer && { w: s.outer.w, d: s.outer.d }, canal: s.canal && { w: s.canal.w, d: s.canal.d } })) },
      plan, arch: archPayload(arch),
      drr: image, voxel: seg.grid.voxel, series: S.info ? { label: S.info.label, age: S.info.age, sex: S.info.sex } : null,
      metal: metalSummary(), fusionHint: fusionHint(seg, id), boneQuality: boneQualityOnce(seg, id),
    },
  }, transfer);
}

/**
 * Planned as a native joint, but is the CMC1 fused? Metal at the thumb base (within 15 mm of the M1 base), or
 * metal when the bones could not be identified, suggests a previous arthrodesis or fixation: the page offers to plan
 * a takedown. Returns { mm3 } of metal near the base, or null.
 */
/** Bone quality screen (capitate HU, 2MCP): once per analysis; a re-cut osteotomy does not change it. */
function boneQualityOnce(seg, id) {
  if (S.boneQuality === undefined) { try { S.boneQuality = boneQuality(seg, id); } catch { S.boneQuality = null; } }
  return S.boneQuality;
}

function fusionHint(seg, id) {
  const core = seg.metalCore;
  if (!core) return null;
  const vox = seg.grid.voxel ** 3;
  if (!id || !id.ok) return seg.metalVoxels * vox > 30 ? { mm3: seg.metalVoxels * vox, unidentified: true } : null;
  const g = seg.grid, [nx, ny] = g.dims, b = id.M1.base;
  let n = 0;
  for (let i = 0; i < core.length; i++) {
    if (!core[i]) continue;
    const x = i % nx, y = ((i / nx) | 0) % ny, z = (i / (nx * ny)) | 0;
    const p = indexToWorld(g, x, y, z);
    if ((p[0] - b[0]) ** 2 + (p[1] - b[1]) ** 2 + (p[2] - b[2]) ** 2 < 225) n++;
  }
  return n * vox > 15 ? { mm3: n * vox } : null;
}

/**
 * The CT seen as an AP radiograph with the thumb moved to the radiographic position (apview.js), the arch measured
 * there. o: { ra, pa } in degrees, or { scan: true } for the thumb where the scan shows it.
 */
function apView(o) {
  const { seg, id, art } = S;
  let pose = null;
  try { pose = o.scan ? null : apPose(id, art, o); } catch { pose = null; }
  if (pose && !S.thumbPts) {
    S.thumbChain = thumbChain(seg, id);
    S.thumbPts = [id.ids.m1, ...S.thumbChain].flatMap((l) => labelPoints(seg.labels, seg.grid, l, 3));
  }
  let arch = null;
  try { arch = ctArch(seg, id, art, labelPoints, pose); } catch { arch = null; }
  let image = null;
  try { image = drr(seg, id, pose ? { pose, moving: S.thumbChain, thumbPts: S.thumbPts } : {}); } catch { image = null; }
  return { arch, image };
}
function archPayload(arch) {
  return arch && { deficitMm: arch.arch && arch.arch.deficitMm, residualMm: arch.arch && arch.arch.residualMm, ledoux: arch.ledoux, landmarks: arch.landmarks, pose: arch.pose, note: arch.note };
}
async function apViewMsg(o) {
  if (!S || !S.id) return;
  progress(0.5, 'Rendering the X-ray view');
  await tick();
  const { arch, image } = apView(o);
  progress(1, '');
  post({ type: 'apview', arch: archPayload(arch), drr: image }, image ? [image.gray.buffer] : []);
}

/** Bones distal to M1 (phalanges, sesamoids): they move with the thumb. */
function thumbChain(seg, id) {
  const out = new Set(), m1 = id.ids.m1, head = id.M1.head, base = id.M1.base;
  const byLabel = new Map(seg.bones.map((b) => [b.label, b]));
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  let frontier = [m1];
  for (let depth = 0; depth < 4 && frontier.length; depth++) {
    const next = [];
    for (const l of frontier) for (const c of id.contacts) {
      if (c.a !== l && c.b !== l) continue;
      const o = c.a === l ? c.b : c.a;
      if (o === m1 || out.has(o) || Object.values(id.ids).includes(o)) continue;
      const b = byLabel.get(o);
      if (!b || d(b.centroid, head) > d(b.centroid, base)) continue; // must lie toward the thumb tip
      out.add(o); next.push(o);
    }
    frontier = next;
  }
  return [...out];
}

/** Centre of the scaphotrapezial joint, or the most proximal point of the trapezium if that facet was not found. */
function sttPoint(id, art) {
  if (art.past) return art.past.c;
  const d = id.frame.distal, pts = id.trapezium.pts || [];
  let best = null, bv = Infinity;
  for (const p of pts) { const v = p[0] * d[0] + p[1] * d[1] + p[2] * d[2]; if (v < bv) { bv = v; best = p; } }
  return best;
}

const strip = (b) => ({ centre: b.centre, axis: b.axis, length: b.length, base: b.base, head: b.head });
function anatomySummary(art) {
  const pl = (p) => p && { c: p.c, n: p.n, radius: p.radius, n0: p.n0 };
  return {
    dast: pl(art.dast), past: pl(art.past), m1base: pl(art.m1base), trast: pl(art.trast), m2facet: pl(art.m2facet),
    trastAngle: art.trastAngle, m2facetMm: art.m2facetMm, trapeziumSize: art.trapeziumSize,
    jointGapMm: art.jointGapMm, subluxationMm: art.subluxationMm, subluxationPct: art.subluxationPct, subluxationDir: art.subluxationDir,
  };
}

function boneList(seg, id) {
  const role = {};
  if (id) for (const [k, l] of Object.entries(id.ids)) if (l) role[l] = k;
  const present = new Set();
  for (let i = 0; i < seg.labels.length; i += 1) { const l = seg.labels[i]; if (l > 0) present.add(l); }
  return seg.bones.filter((b) => present.has(b.label)).map((b) => ({ label: b.label, volumeMm3: b.volumeMm3, extents: b.extents, centroid: b.centroid, role: role[b.label] || null }));
}

async function allMeshes(seg, id, p0, only = null) {
  const list = [], transfer = [];
  S.meshCache = S.meshCache || new Map();
  const key = id ? new Set([id.ids.m1, id.ids.trapezium, id.ids.m2, id.ids.trapezoid, id.ids.scaphoid].filter(Boolean)) : new Set();
  const present = new Set();
  for (let i = 0; i < seg.labels.length; i++) { const l = seg.labels[i]; if (l > 0) present.add(l); }
  const bones = seg.bones.filter((b) => present.has(b.label));
  if (!only) S.solids = new Map();
  let k = 0;
  for (const b of bones) {
    const near = key.has(b.label);
    if (only && !only.has(b.label) && S.meshCache.has(b.label)) {
      // unchanged bone: resend a copy of the cached surface (the transferred buffers are gone)
      const c = S.meshCache.get(b.label), m = { ...c, positions: c.positions.slice(), indices: c.indices.slice() };
      if (near && !S.solids.has(b.label)) S.solids.set(b.label, solidBone(seg, b.label, { closeVox: 2 }));
      list.push(m); transfer.push(m.positions.buffer, m.indices.buffer);
      continue;
    }
    progress(p0 + (1 - p0) * 0.95 * (k++ / bones.length), 'Building bone surfaces');
    await tick();
    const solid = solidBone(seg, b.label, { closeVox: 2 });
    if (near) S.solids.set(b.label, solid);
    const m = boneMesh(seg, b.label, {}, { solid, stride: near ? 1 : 2, smooth: near ? 6 : 4 });
    if (!m) continue;
    S.meshCache.set(b.label, { ...m, positions: m.positions.slice(), indices: m.indices.slice() });
    list.push(m); transfer.push(m.positions.buffer, m.indices.buffer);
  }
  return { list, transfer };
}

/** Edits of a plan, in the form used by the meshing and the motion analysis. */
function editsOf(plan, ev) {
  const id = S.id;
  const trap = { planes: [{ p: ev.cup.cut || ev.cup.rim, n: ev.cup.axis }], cavity: ev.cup, spheres: [], voxels: [] };
  const m1 = { planes: [{ p: ev.stem.cut || ev.stem.top, n: (ev.stem.cutN || ev.stem.axis).map((x) => -x) }], spheres: [], voxels: [] };
  if (ev.beak) m1.planes.push({ p: ev.beak.p, n: ev.beak.n });
  const other = new Map();
  for (const e of plan.edits || []) {
    const tgt = e.label === id.ids.trapezium ? trap : e.label === id.ids.m1 ? m1 : (other.get(e.label) || (other.set(e.label, { spheres: [], voxels: [] }), other.get(e.label)));
    if (e.type === 'sphere') tgt.spheres.push({ p: e.p, r: e.r });
    if (e.type === 'voxels') for (const x of e.pts) tgt.voxels.push(x);
  }
  return { trap, m1, other };
}

function kinEdits(plan, ev) {
  const id = S.id, out = [{ type: 'cut', label: id.ids.trapezium, p: ev.cup.cut || ev.cup.rim, n: ev.cup.axis }];
  for (const e of plan.edits || []) {
    if (e.type === 'sphere') out.push({ type: 'sphere', label: e.label, p: e.p, r: e.r });
    if (e.type === 'voxels') {
      const key = (x, y, z) => `${Math.round(x * 100)},${Math.round(y * 100)},${Math.round(z * 100)}`;
      const set = new Set();
      for (let i = 0; i < e.pts.length; i += 3) set.add(key(e.pts[i], e.pts[i + 1], e.pts[i + 2]));
      out.push({ type: 'cavity', label: e.label, test: (p) => set.has(key(p[0], p[1], p[2])) });
    }
  }
  return out;
}

function evaluate(plan, seq) {
  const ev = evaluatePlan(S.ctx, plan);
  const E = editsOf(plan, ev);
  const meshes = [], transfer = [];
  const add = (label, edits) => {
    const m = boneMesh(S.seg, label, edits, { solid: S.solids.get(label), smooth: 6 });
    if (m) { meshes.push({ ...m, resected: true }); transfer.push(m.positions.buffer, m.indices.buffer); }
  };
  add(S.id.ids.trapezium, E.trap);
  add(S.id.ids.m1, E.m1);
  for (const [label, ed] of E.other) add(label, ed);
  const sys = SYSTEMS[plan.system] || SYSTEMS.touch;
  const out = { ...ev, sysName: sys.name };
  if (S.seg.metalCore) {
    const hw = metalNear(S.seg, ev, 1.0);
    out.hardware = hw;
    if (hw.cupPct >= 2) out.warnings = [...out.warnings, `Old screw tracks or plate lie within 1 mm of ${hw.cupPct.toFixed(0)}% of the cup bed: once the hardware is out the cup sits over screw holes. Plan to graft them (see the CT sections); moving the cup off them usually takes it out of the trapezium.`];
    if (hw.stemPct >= 2) out.notes = [...out.notes, `Old screw tracks cross the stem's path (${hw.stemPct.toFixed(0)}% of its surface within 1 mm): expect empty tracks in the canal.`];
  }
  // CT sections through the components (AP and lateral), and for a fusion the cutting guide
  try {
    out.sections = planSections(S.seg, ev, S.id.frame);
    for (const x of out.sections) transfer.push(x.gray.buffer);
  } catch { out.sections = []; }
  if (S.fusion) out.cutGuide = cutGuide(ev, plan);
  post({ type: 'evaluated', seq, payload: { ev: out, meshes } }, transfer);
}

let kinCache = null;
function prepKin(plan) {
  const key = JSON.stringify(plan);
  if (kinCache && kinCache.key === key) return kinCache.val;
  const sys = SYSTEMS[plan.system] || SYSTEMS.touch;
  const ev = evaluatePlan(S.ctx, plan, { light: false });
  const ob = buildObstacles(S.seg, [S.id.ids.m1], ev.post.centre, kinEdits(plan, ev));
  const m1sph = (plan.edits || []).filter((e) => e.label === S.id.ids.m1 && e.type === 'sphere');
  const body = movingBody(S.seg, S.id.ids.m1, ev, sys, m1sph);
  const kc = kinContext(S.id, ev, sys);
  const val = { ev, ob, body, kc, sys };
  kinCache = { key, val };
  return val;
}

function pose(plan, ra, pa, seq) {
  const { ob, body, kc } = prepKin(plan);
  const r = poseContacts(kc, ob, body, ra, pa);
  post({ type: 'pose', seq, payload: r });
}

function rom(plan, functional, seq) {
  progress(0.2, 'Taking the thumb through its range of motion');
  const { ob, body, kc } = prepKin(plan);
  const r = romSweep(kc, ob, body, { functional });
  r.sites = r.sites.map((s) => ({ ...s, pts: s.pts.slice(0, 150) }));
  post({ type: 'rom', seq, payload: { ...r, kin: { centre: kc.centre, shift: kc.shift, m1Axis: kc.m1Axis, cupAxis: kc.cupAxis, coneDeg: kc.coneDeg, side: kc.side } } });
}

function trim(plan, functional, labels) {
  progress(0.2, 'Finding the bone that blocks the functional range');
  const { ob, body, kc } = prepKin(plan);
  const allow = labels && labels.length ? labels : [S.id.ids.trapezium];
  const pts = sweptTrim(kc, ob, body, allow, { functional });
  // group by label
  const byLabel = new Map();
  for (const p of pts) {
    const l = labelAt(p);
    if (!byLabel.has(l)) byLabel.set(l, []);
    byLabel.get(l).push(+p[0].toFixed(2), +p[1].toFixed(2), +p[2].toFixed(2));
  }
  const edits = [...byLabel.entries()].map(([label, arr]) => ({ type: 'voxels', label, pts: arr, auto: true }));
  post({ type: 'trimmed', payload: { edits, volumeMm3: pts.length * S.seg.grid.voxel ** 3 } });
}

const labelAt = (p) => S.ctx.S.label(p);

/**
 * Scans covering much more than one hand (both hands, a whole arm, a PET/CT) are slow to segment and can hold two
 * thumbs. Returns a bone projection along the thinnest axis of the bony region for the user to click the thumb base on,
 * or null when the scan is hand-sized.
 */
function largeScanPreview(vol) {
  const sp = [len3(vol.stepX), len3(vol.stepY), len3(vol.stepZ)];
  let roi;
  try { const f = focusVolume(vol, { focus: false }); roi = f.active ? f.roi : findROI(vol, 200, 3); } catch { roi = findROI(vol, 200, 3); }
  if (!roi || !roi.min) return null;
  const ext = [0, 1, 2].map((a) => (roi.max[a] - roi.min[a] + 1) * sp[a]);
  const srt = [...ext].sort((a, b) => b - a);
  if (srt[0] <= BIG_LONG_MM && srt[1] <= BIG_WIDE_MM) return null;
  const ax = ext.indexOf(Math.min(...ext)), [ia, ib] = [0, 1, 2].filter((a) => a !== ax);
  const lenA = roi.max[ia] - roi.min[ia] + 1, lenB = roi.max[ib] - roi.min[ib] + 1;
  const mmA = lenA * sp[ia], mmB = lenB * sp[ib], px = Math.max(mmA, mmB) / 600; // ~600 px on the long side
  const w = Math.max(1, Math.round(mmA / px)), h = Math.max(1, Math.round(mmB / px));
  const gray = new Uint8ClampedArray(w * h), depth = new Int32Array(w * h);
  const [nx, ny] = vol.dims, data = vol.data;
  const idx = [0, 0, 0];
  for (let y = 0; y < h; y++) {
    idx[ib] = roi.min[ib] + Math.min(lenB - 1, Math.floor(((h - 1 - y) + 0.5) * px / sp[ib])); // larger index at the top
    for (let x = 0; x < w; x++) {
      idx[ia] = roi.min[ia] + Math.min(lenA - 1, Math.floor((x + 0.5) * px / sp[ia]));
      let best = -32768, at = roi.min[ax];
      for (let k = roi.min[ax]; k <= roi.max[ax]; k++) {
        idx[ax] = k;
        const v = data[idx[0] + nx * (idx[1] + ny * idx[2])];
        if (v > best) { best = v; at = k; }
      }
      gray[y * w + x] = Math.max(0, Math.min(255, ((best - 100) / 1200) * 255));
      depth[y * w + x] = at;
    }
  }
  const toWorld = (x, y) => {
    const xi = Math.max(0, Math.min(w - 1, Math.round(x))), yi = Math.max(0, Math.min(h - 1, Math.round(y)));
    const q = [0, 0, 0];
    q[ia] = roi.min[ia] + (xi + 0.5) * px / sp[ia];
    q[ib] = roi.min[ib] + ((h - 1 - yi) + 0.5) * px / sp[ib];
    q[ax] = depth[yi * w + xi];
    return indexToWorld(vol, q[0], q[1], q[2]);
  };
  return { w, h, gray, toWorld, extentMm: ext.map((e) => Math.round(e)) };
}
