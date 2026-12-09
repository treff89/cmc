// Hand CT -> separated, solid bones on an isotropic work grid.
//
// Chain (from 3D Bones): focus on the bony region the scan was centred on, resample to an isotropic grid, smooth,
// threshold from the scan's own histogram, connected components, seal pinholes and fill marrow so each bone is solid,
// then split bones that touch across narrow joints (split.js: a joint is a dark sheet between two subchondral plates).
// The result is a label volume (1..n, one bone each) plus per-bone statistics used by anatomy.js to name them.
import { focusVolume } from '../core/focus.js';
import { prepareVolume } from '../core/resample.js';
import { analyze } from '../core/analyze.js';
import { gaussianBlurInt16, solidify, fillEnclosed } from '../core/morph.js';
import { labelComponents } from '../core/components.js';
import { splitBones } from '../core/split.js';
import { indexToWorld } from '../core/affine.js';
import { pca3 } from './vec.js';
import { jointValleys } from './jointcut.js';
import { separateBones } from './bones.js';

export const SEG_DEFAULTS = {
  voxel: null, // mm; null = automatic (0.3-0.45 mm, from the scan's own spacing and the size of the hand region)
  maxVoxels: 14e6,
  minBoneMm3: 30,
  smoothing: 0.5,
  metalHU: 2600, // voxels above this are metal (post-operative scans); kept out of bone labels
};

const tick = () => new Promise((r) => setTimeout(r, 0));

/** Work grid: isotropic resample of the focused bony region. */
export function makeWorkGrid(volume, o = {}) {
  const focusResult = focusVolume(volume, {});
  const sp = Math.min(Math.hypot(...volume.stepX), Math.hypot(...volume.stepY));
  const voxel = o.voxel || Math.min(0.45, Math.max(0.3, Math.round(sp * 20) / 20));
  const work = prepareVolume(volume, { voxelSize: voxel, focusResult, maxVoxels: o.maxVoxels || SEG_DEFAULTS.maxVoxels });
  return work;
}

/**
 * @returns {{grid, S:Int16Array, labels:Int32Array, thr:number, bones:Array}}
 *   bones[k] = { label, voxels, volumeMm3, centroid:[x,y,z] (world mm), axes:[[...]x3], extents:[l0,l1,l2] (mm, along axes),
 *                meanHU, touchesEdge }
 */
export async function segmentHand(volume, opts = {}, onProgress = () => {}) {
  const o = { ...SEG_DEFAULTS, ...opts };
  onProgress(0.02, 'Resampling');
  await tick();
  const work = o.work || makeWorkGrid(volume, o);
  const dims = work.dims, [nx, ny, nz] = dims, N = nx * ny * nz;
  const an = analyze(work);
  const thr = Math.round(o.threshold || an.threshold || 220);
  onProgress(0.12, 'Smoothing');
  await tick();
  const sigma = Math.max(0.05, Math.min(1, an.smoothing ?? o.smoothing));
  const S = gaussianBlurInt16(work.hu, dims, sigma);
  const mask = new Uint8Array(N);
  let metal = 0;
  for (let i = 0; i < N; i++) {
    const v = S[i];
    if (v >= thr && work.hu[i] < o.metalHU) mask[i] = 1;
    if (work.hu[i] >= o.metalHU) metal++;
  }
  onProgress(0.2, 'Finding bones');
  await tick();
  const cc = labelComponents(mask, dims, S, thr + 100);
  const labels = cc.labels;
  const voxVol = work.voxel ** 3;
  const minVox = o.minBoneMm3 / voxVol;
  const keep = [];
  for (let c = 1; c <= cc.count; c++) if (cc.size[c] >= minVox && cc.strong[c] >= 8) keep.push(c);
  keep.sort((a, b) => cc.size[b] - cc.size[a]);
  const remap = new Int32Array(cc.count + 1);
  keep.forEach((c, k) => { remap[c] = k + 1; });
  for (let i = 0; i < N; i++) labels[i] = remap[labels[i]];
  onProgress(0.3, 'Filling marrow');
  await tick();
  const rVox = Math.max(0.6, 1.2 * work.voxel) / work.voxel;
  solidify(labels, dims, rVox, { fillCavities: true, separateJoints: true, nParts: keep.length, scratchF32: new Float32Array(N) });
  fillEnclosed(labels, dims);
  onProgress(0.45, 'Separating bones at the joints');
  await tick();
  let cut = null, near = null;
  if (o.valleys !== false) {
    const jv = jointValleys(work.hu, dims, work.voxel, thr, (i) => labels[i] > 0, o.valleyOpts || {});
    near = jv.near; cut = o.seedBlock === "hysteresis" ? jv.cut : near;
    if (o.debug) console.log("valleys", jv.count);
  }
  let sp, lab = labels;
  if (o.method === 'split') {
    const splitOpts = { ...(opts.split || {}), cut, jointNear: near, debug: o.debug ? {} : undefined };
    sp = splitBones(labels, dims, S, thr, work.voxel, splitOpts);
    if (o.debug) sp.faces = splitOpts.debug.faces;
  } else {
    const nearM = near || new Uint8Array(N);
    sp = separateBones(labels, nearM, dims, work.voxel, opts.bones || {});
    lab = sp.labels; delete sp.labels;
    sp.refined = refineLarge(lab, sp, nearM, work, o);
  }
  onProgress(0.7, 'Measuring bones');
  await tick();
  const bones = boneStats(lab, sp.count, work, S, minVox);
  return { grid: work, S, labels: lab, thr, bones, metalVoxels: metal, split: sp, cut, near };
}

/**
 * Pieces that are too big for one hand bone and are not a forearm bone get a second, stricter separation of their own
 * (lower persistence, any valley evidence keeps pieces apart). The split is kept only if it yields sizeable pieces.
 */
function refineLarge(lab, sp, near, work, o) {
  const N = lab.length, voxVol = work.voxel ** 3;
  let refined = 0;
  const stats = boneStats(lab, sp.count, work, work.hu, 0);
  for (const b of stats) {
    if (b.volumeMm3 < (o.refineMm3 || 6000)) continue;
    const forearm = b.extents[0] > 60 && b.extents[1] > 18 && b.touchesEdge && b.extents[0] > 2.2 * b.extents[1];
    if (forearm) continue;
    const mask = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (lab[i] === b.label) mask[i] = 1;
    const r = separateBones(mask, near, work.dims, work.voxel, { persistMm: 0.8, nearShare: 0.12, tubeNearShare: 0.6, minBoneMm3: 300 });
    if (r.count < 2) continue;
    let next = sp.count;
    for (let i = 0; i < N; i++) if (mask[i] && r.labels[i] > 1) lab[i] = next + r.labels[i] - 1;
    sp.count = next + r.count - 1;
    refined++;
  }
  return refined;
}

export function boneStats(labels, count, grid, S, minVox = 0) {
  const [nx, ny, nz] = grid.dims;
  const n = new Float64Array(count + 1), hu = new Float64Array(count + 1), edge = new Uint8Array(count + 1);
  const pts = Array.from({ length: count + 1 }, () => []);
  // subsample voxels for PCA (every voxel is fine for hand-sized grids, but cap memory)
  for (let z = 0, i = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, i++) {
    const l = labels[i];
    if (l <= 0) continue;
    n[l]++; hu[l] += S[i];
    if (x === 0 || y === 0 || z === 0 || x === nx - 1 || y === ny - 1 || z === nz - 1) edge[l] = 1;
    if (((x + y + z) & 1) === 0) pts[l].push(x, y, z);
  }
  const out = [];
  for (let l = 1; l <= count; l++) {
    if (n[l] < Math.max(1, minVox)) continue;
    const P = [];
    const a = pts[l];
    for (let k = 0; k < a.length; k += 3) P.push(indexToWorld(grid, a[k], a[k + 1], a[k + 2]));
    const { c: mean, vecs } = pca3(P);
    const ext = vecs.map((v) => {
      let lo = Infinity, hi = -Infinity;
      for (const p of P) { const d = (p[0] - mean[0]) * v[0] + (p[1] - mean[1]) * v[1] + (p[2] - mean[2]) * v[2]; if (d < lo) lo = d; if (d > hi) hi = d; }
      return hi - lo + grid.voxel;
    });
    out.push({ label: l, voxels: n[l], volumeMm3: n[l] * grid.voxel ** 3, centroid: mean, axes: vecs, extents: ext, meanHU: hu[l] / n[l], touchesEdge: !!edge[l] });
  }
  out.sort((a, b) => b.volumeMm3 - a.volumeMm3);
  return out;
}
