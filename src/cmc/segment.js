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
  fusion: false, // CMC1 fusion: never split the fused thumb block lengthwise as two rays
  removeMetal: false, // also cut the bright halo round the metal out of the bone, keeping the bone next to it (metalShell)
  metalShellMm: 0.7, // halo width: CT blooming + partial volume round plates and screws
};

/**
 * Metal handling. The metal itself (raw HU >= metalHU) never belongs to a bone. Plates and screws are ringed by a
 * bright halo (blooming, partial volume, blur) that would otherwise stay attached to the bone as a crust in the shape
 * of the plate. With removeMetal the halo is cut out, then given back where it continues real bone: a conditional
 * dilation from the bone outside the halo, no further than the halo is wide. Bone right up to a screw thread is kept
 * (it is surrounded by bone), while the halo of a plate lying in soft tissue is not (nothing to grow from).
 * Returns the metal core mask (Uint8Array) and its voxel count.
 */
export function metalMask(work, metalHU) {
  const hu = work.hu, N = hu.length, core = new Uint8Array(N);
  let n = 0;
  for (let i = 0; i < N; i++) if (hu[i] >= metalHU) { core[i] = 1; n++; }
  return { core, n };
}

/**
 * Fatty marrow (around -100 HU, common in older or disused metacarpals) looks like a joint space to the valley finder,
 * so a canal can come out as a "bone" of its own. A label whose surface touches one other label over >= 85% of its
 * faces and the background over <= 10% lies inside that bone: merge it in. (Real bones meet their neighbours across
 * joint spaces, i.e. mostly background.) Returns the number of labels merged.
 */
export function mergeEnclosed(lab, dims, count) {
  const [nx, ny, nz] = dims, plane = nx * ny, N = lab.length;
  const faces = new Map(); // label -> Map(other -> n)
  const bump = (a, b) => { let m = faces.get(a); if (!m) faces.set(a, (m = new Map())); m.set(b, (m.get(b) || 0) + 1); };
  for (let i = 0; i < N; i++) {
    const a = lab[i];
    if (!a) continue;
    const x = i % nx, y = ((i / nx) | 0) % ny, z = (i / plane) | 0;
    if (x > 0 && lab[i - 1] !== a) bump(a, lab[i - 1]);
    if (x < nx - 1 && lab[i + 1] !== a) bump(a, lab[i + 1]);
    if (y > 0 && lab[i - nx] !== a) bump(a, lab[i - nx]);
    if (y < ny - 1 && lab[i + nx] !== a) bump(a, lab[i + nx]);
    if (z > 0 && lab[i - plane] !== a) bump(a, lab[i - plane]);
    if (z < nz - 1 && lab[i + plane] !== a) bump(a, lab[i + plane]);
  }
  const into = new Map();
  for (const [a, m] of faces) {
    let tot = 0, best = 0, bl = 0;
    for (const [b, n] of m) { tot += n; if (b && n > best) { best = n; bl = b; } }
    if (tot && best / tot >= 0.85 && (m.get(0) || 0) / tot <= 0.1) into.set(a, bl);
  }
  if (!into.size) return 0;
  const root = (a) => { const seen = new Set(); while (into.has(a) && !seen.has(a)) { seen.add(a); a = into.get(a); } return a; };
  for (let i = 0; i < N; i++) if (lab[i] && into.has(lab[i])) lab[i] = root(lab[i]);
  return into.size;
}

/**
 * A wide canal full of fat reads as a joint space too, and can cut a metacarpal or phalanx lengthwise (or obliquely) into
 * half-pipes. Two pieces are one shaft when together they make a single straight rod no thicker than one bone and either
 * lie side by side over much of its length, or meet across the middle of it. Returns the number of merges.
 */
export function mergeShafts(lab, grid, count, { maxLenMm = 68, maxMidLenMm = 58, maxDiaMm = 21, cortexHU = 800 } = {}) {
  const hu = grid.hu;
  const [nx, ny, nz] = grid.dims, plane = nx * ny, vx = grid.voxel, R = count + 1, mom = new Float64Array(R * 10), faces = new Map();
  for (let v = 0, z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, v++) {
    const a = lab[v]; if (!a) continue;
    const m = a * 10; mom[m]++; mom[m + 1] += x; mom[m + 2] += y; mom[m + 3] += z; mom[m + 4] += x * x; mom[m + 5] += y * y; mom[m + 6] += z * z; mom[m + 7] += x * y; mom[m + 8] += x * z; mom[m + 9] += y * z;
    for (const [u, ok] of [[v + 1, x < nx - 1], [v + nx, y < ny - 1], [v + plane, z < nz - 1]]) {
      const b = ok ? lab[u] : 0; if (!b || b === a) continue;
      const k = a < b ? a * R + b : b * R + a; let f = faces.get(k); if (!f) faces.set(k, (f = new Float64Array(11))); f[0]++; f[1] += x; f[2] += y; f[3] += z; if (hu[v] > cortexHU || hu[u] > cortexHU) f[4]++; f[5] += x * x; f[6] += y * y; f[7] += z * z; f[8] += x * y; f[9] += x * z; f[10] += y * z;
    }
  }
  /** Length and mean diameter (mm) of a uniform rod with the piece's second moments, its axis and centre (voxels). */
  const rod = (M) => {
    const n = M[0], c = [M[1] / n, M[2] / n, M[3] / n], C = [[M[4] / n - c[0] * c[0], M[7] / n - c[0] * c[1], M[8] / n - c[0] * c[2]], [0, M[5] / n - c[1] * c[1], M[9] / n - c[1] * c[2]], [0, 0, M[6] / n - c[2] * c[2]]];
    C[1][0] = C[0][1]; C[2][0] = C[0][2]; C[2][1] = C[1][2];
    let u = [1, 0.7, 0.4], l0 = 0; for (let i = 0; i < 60; i++) { const w = C.map((r) => r[0] * u[0] + r[1] * u[1] + r[2] * u[2]); l0 = Math.hypot(...w) || 1e-9; u = w.map((q) => q / l0); }
    const tr = C[0][0] + C[1][1] + C[2][2]; return { L: Math.sqrt(12 * l0) * vx, D: 4 * Math.sqrt(Math.max(1e-6, (tr - l0) / 2)) * vx, u, c, vol: n * vx ** 3 };
  };
  const at = (a) => Array.from(mom.subarray(a * 10, a * 10 + 10));
  const into = new Int32Array(R).map((_, i) => i), root = (a) => { while (into[a] !== a) a = into[a]; return a; };
  let merges = 0;
  for (;;) {
    const acc = new Map();
    for (const [k, f] of faces) { const a = root(Math.floor(k / R)), b = root(k % R); if (a === b) continue; const q = a < b ? a * R + b : b * R + a, g = acc.get(q) || new Float64Array(11); for (let i = 0; i < 11; i++) g[i] += f[i]; acc.set(q, g); }
    let pick = null;
    for (const [k, f] of acc) {
      const a = Math.floor(k / R), b = k % R, A = at(a), B = at(b), n = f[0]; if (n * vx * vx < 25 || Math.min(A[0], B[0]) * vx ** 3 < 150) continue;
      const U = rod(A.map((q, i) => q + B[i])); if (U.L > maxLenMm || U.L < 24 || U.D > maxDiaMm || U.L < 2.3 * U.D) continue;
      const ra = rod(A), rb = rod(B), along = ((f[1] / n - U.c[0]) * U.u[0] + (f[2] / n - U.c[1]) * U.u[1] + (f[3] / n - U.c[2]) * U.u[2]) * vx / U.L;
      const thin = U.D <= 1.3 * Math.max(ra.D, rb.D), area = n * vx * vx / 1.35; // faces of an oblique surface over-count its area
      // side by side: the contact itself runs along the rod (a joint surface lies across it)
      const [x, y, z] = U.u, m = [f[1] / n, f[2] / n, f[3] / n], v2 = x * x * (f[5] / n - m[0] * m[0]) + y * y * (f[6] / n - m[1] * m[1]) + z * z * (f[7] / n - m[2] * m[2]) + 2 * (x * y * (f[8] / n - m[0] * m[1]) + x * z * (f[9] / n - m[0] * m[2]) + y * z * (f[10] / n - m[1] * m[2]));
      const run = Math.sqrt(12 * Math.max(0, v2)) * vx;
      const side = U.D <= 1.55 * Math.max(ra.D, rb.D) && run >= 0.38 * U.L && area >= 0.15 * U.L * U.D && Math.min(ra.L, rb.L) >= 0.5 * U.L; // (a trapezium jammed on the M1 base in arthritis is under half its length)
      // (cortex runs through a cut shaft; between two carpals or phalanges end to end there is a joint space instead)
      const end = thin && f[4] >= 0.2 * n && U.L <= maxMidLenMm && Math.abs(along) <= 0.2 && Math.min(ra.L, rb.L) > 0.3 * U.L && Math.min(ra.vol, rb.vol) > 0.2 * U.vol;
      if ((side || end) && (!pick || area > pick.area)) pick = { a, b, area };
    }
    if (!pick) break;
    into[pick.b] = pick.a; for (let i = 0; i < 10; i++) mom[pick.a * 10 + i] += mom[pick.b * 10 + i]; merges++;
  }
  if (merges) for (let v = 0; v < lab.length; v++) if (lab[v]) lab[v] = root(lab[v]);
  return merges;
}

function cutMetalHalo(mask, core, dims, voxel, shellMm) {
  const [nx, ny, nz] = dims, plane = nx * ny, N = nx * ny * nz;
  const r = Math.max(1, Math.round(shellMm / voxel));
  // halo: within r voxels (6-connected steps) of the metal
  const halo = new Uint8Array(N);
  let front = [];
  for (let i = 0; i < N; i++) if (core[i]) front.push(i);
  const nb = (v, f) => {
    const x = v % nx, y = ((v / nx) | 0) % ny, z = (v / plane) | 0;
    if (x > 0) f(v - 1); if (x < nx - 1) f(v + 1); if (y > 0) f(v - nx); if (y < ny - 1) f(v + nx); if (z > 0) f(v - plane); if (z < nz - 1) f(v + plane);
  };
  for (let s = 0; s < r; s++) {
    const next = [];
    for (const v of front) nb(v, (u) => { if (!core[u] && !halo[u]) { halo[u] = 1; next.push(u); } });
    front = next;
  }
  // candidates: bone-bright halo voxels; take them all out, then give back what continues the bone outside the halo
  const cand = new Uint8Array(N);
  let removed = 0;
  for (let i = 0; i < N; i++) if (halo[i] && mask[i]) { cand[i] = 1; mask[i] = 0; removed++; }
  front = [];
  for (let i = 0; i < N; i++) if (cand[i]) { let touches = false; nb(i, (u) => { if (mask[u] && !halo[u]) touches = true; }); if (touches) front.push(i); }
  let back = 0;
  for (let s = 0; s < r && front.length; s++) {
    const next = [];
    for (const v of front) { if (!cand[v]) continue; cand[v] = 0; mask[v] = 1; back++; nb(v, (u) => { if (cand[u]) next.push(u); }); }
    front = next;
  }
  return { removed: removed - back, kept: back, shellVox: r };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

/** Work grid: isotropic resample of the focused bony region. */
export function makeWorkGrid(volume, o = {}) {
  // with a crop (the user picked the thumb on a large scan) every bone group inside it is kept
  const focusResult = focusVolume(volume, o.crop ? { focus: false } : {});
  const sp = Math.min(Math.hypot(...volume.stepX), Math.hypot(...volume.stepY));
  const voxel = o.voxel || Math.min(0.45, Math.max(0.3, Math.round(sp * 20) / 20));
  const work = prepareVolume(volume, { voxelSize: voxel, focusResult, maxVoxels: o.maxVoxels || SEG_DEFAULTS.maxVoxels, crop: o.crop || null });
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
  const mm = metalMask(work, o.metalHU);
  const metal = mm.n;
  for (let i = 0; i < N; i++) if (S[i] >= thr && !mm.core[i]) mask[i] = 1;
  let metalCut = null;
  if (o.removeMetal && metal) metalCut = cutMetalHalo(mask, mm.core, dims, work.voxel, o.metalShellMm);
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
    sp.refined = 0;
    const tried = new Set();
    for (let round = 0; round < 3; round++) { const k = refineLarge(lab, sp, nearM, work, o, tried); sp.refined += k; if (!k) break; }
  }
  sp.marrowMerged = mergeEnclosed(lab, dims, sp.count);
  sp.shaftMerged = mergeShafts(lab, work, sp.count);
  onProgress(0.7, 'Measuring bones');
  await tick();
  const bones = boneStats(lab, sp.count, work, S, minVox);
  return { grid: work, S, labels: lab, thr, bones, metalVoxels: metal, metalCore: metal ? mm.core : null, metalCut, removeMetal: !!o.removeMetal, split: sp, cut, near };
}

/**
 * Pieces that are too big for one hand bone and are not a forearm bone get a second, stricter separation of their own
 * (lower persistence, any valley evidence keeps pieces apart). The split is kept only if it yields sizeable pieces.
 */
function refineLarge(lab, sp, near, work, o, tried = new Set()) {
  const N = lab.length, voxVol = work.voxel ** 3;
  let refined = 0;
  const stats = boneStats(lab, sp.count, work, work.hu, 0);
  for (const b of stats) {
    // too big for one carpal or metacarpal, or an elongated piece too wide for one ray (two metacarpals fused at the base)
    const fusedRays = b.volumeMm3 >= 3500 && b.extents[0] > 40 && b.extents[1] > 24;
    if (o.debugRefine && b.volumeMm3 > 3000) (sp.refineCand = sp.refineCand || []).push([b.label, Math.round(b.volumeMm3), b.extents.map(Math.round), fusedRays, b.touchesEdge]);
    if (b.volumeMm3 < (o.refineMm3 || 6000) && !fusedRays) continue;
    const forearm = b.extents[0] > 60 && b.extents[1] > 18 && b.touchesEdge && b.extents[0] > 2.2 * b.extents[1];
    if (forearm) continue;
    // longer than any hand piece (even two fused metacarpals) or bigger than a fused carpus: forearm, humerus, skull...
    if (b.extents[0] > 110 || b.volumeMm3 > 60000) continue;
    const sig = `${b.label}:${Math.round(b.volumeMm3)}`;
    if (tried.has(sig)) continue;
    tried.add(sig);
    const mask = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (lab[i] === b.label) mask[i] = 1;
    const r = separateBones(mask, near, work.dims, work.voxel, { persistMm: 0.8, nearShare: 0.12, tubeNearShare: 0.6, minBoneMm3: 300, debugContacts: !!o.debugRefine, ...(o.refine || {}) });
    if (o.debugRefine) (sp.refineDebug = sp.refineDebug || []).push(r.contacts);
    if (r.count < 2 && fusedRays && !o.fusion) { // fusion mode: the fused thumb ray is one block on purpose
      const kl = splitTwoRods(mask, work);
      if (kl) { let next = sp.count; for (let i = 0; i < N; i++) if (kl[i] === 2) lab[i] = next + 1; sp.count = next + 1; refined++; sp.rodSplits = (sp.rodSplits || 0) + 1; }
      continue;
    }
    if (r.count < 2) continue;
    let next = sp.count;
    for (let i = 0; i < N; i++) if (mask[i] && r.labels[i] > 1) lab[i] = next + r.labels[i] - 1;
    sp.count = next + r.count - 1;
    refined++;
  }
  return refined;
}

/**
 * Two metacarpals fused at the base (a V or Y): cluster the voxels around two lines (k-lines). Accepted only if both
 * parts are rods (length >= 2.5 x width, >= 25 mm) diverging by >= 6°. Returns labels 1/2 per voxel, or null.
 */
export function splitTwoRods(mask, work, dbg = null) {
  const [nx, ny, nz] = work.dims, v = work.voxel, idx = [];
  for (let i = 0; i < mask.length; i++) if (mask[i]) idx.push(i);
  const P = new Float64Array(idx.length * 3);
  idx.forEach((i, k) => { P[3 * k] = (i % nx) * v; P[3 * k + 1] = (((i / nx) | 0) % ny) * v; P[3 * k + 2] = ((i / (nx * ny)) | 0) * v; });
  const n = idx.length;
  const fit = (sel) => {
    let c = [0, 0, 0], m = 0;
    for (let k = 0; k < n; k++) if (sel[k]) { c[0] += P[3 * k]; c[1] += P[3 * k + 1]; c[2] += P[3 * k + 2]; m++; }
    if (m < 50) return null;
    c = c.map((x) => x / m);
    const C = [0, 0, 0, 0, 0, 0];
    for (let k = 0; k < n; k++) if (sel[k]) { const a = P[3 * k] - c[0], b = P[3 * k + 1] - c[1], d = P[3 * k + 2] - c[2]; C[0] += a * a; C[1] += b * b; C[2] += d * d; C[3] += a * b; C[4] += a * d; C[5] += b * d; }
    let u = [1, 1, 1];
    for (let it = 0; it < 50; it++) { const w = [C[0] * u[0] + C[3] * u[1] + C[4] * u[2], C[3] * u[0] + C[1] * u[1] + C[5] * u[2], C[4] * u[0] + C[5] * u[1] + C[2] * u[2]]; const l = Math.hypot(...w) || 1; u = w.map((x) => x / l); }
    const l0 = (u[0] * (C[0] * u[0] + C[3] * u[1] + C[4] * u[2]) + u[1] * (C[3] * u[0] + C[1] * u[1] + C[5] * u[2]) + u[2] * (C[4] * u[0] + C[5] * u[1] + C[2] * u[2])) / m;
    const tr = (C[0] + C[1] + C[2]) / m;
    return { c, u, m, L: Math.sqrt(12 * l0), D: 4 * Math.sqrt(Math.max(1e-6, (tr - l0) / 2)) };
  };
  const d2 = (k, f) => { const a = P[3 * k] - f.c[0], b = P[3 * k + 1] - f.c[1], d = P[3 * k + 2] - f.c[2]; const t = a * f.u[0] + b * f.u[1] + d * f.u[2]; return a * a + b * b + d * d - t * t; };
  // initialise: split along the second principal axis of the whole piece
  const all = fit(new Uint8Array(n).fill(1));
  const sel = new Uint8Array(n);
  {
    let w = [0, 0, 1]; if (Math.abs(all.u[2]) > 0.9) w = [1, 0, 0];
    const t = w[0] * all.u[0] + w[1] * all.u[1] + w[2] * all.u[2]; w = w.map((x, i) => x - t * all.u[i]);
    // pick the cross direction of largest spread
    let best = null;
    for (let a = 0; a < 6; a++) {
      const ang = (a / 6) * Math.PI, e = [Math.cos(ang) * w[0], Math.cos(ang) * w[1], Math.cos(ang) * w[2]];
      const x = [all.u[1] * w[2] - all.u[2] * w[1], all.u[2] * w[0] - all.u[0] * w[2], all.u[0] * w[1] - all.u[1] * w[0]];
      const dir = e.map((q, i) => q + Math.sin(ang) * x[i]);
      let s2 = 0; for (let k = 0; k < n; k++) { const p = (P[3 * k] - all.c[0]) * dir[0] + (P[3 * k + 1] - all.c[1]) * dir[1] + (P[3 * k + 2] - all.c[2]) * dir[2]; s2 += p * p; }
      if (!best || s2 > best.s2) best = { s2, dir };
    }
    for (let k = 0; k < n; k++) sel[k] = (P[3 * k] - all.c[0]) * best.dir[0] + (P[3 * k + 1] - all.c[1]) * best.dir[1] + (P[3 * k + 2] - all.c[2]) * best.dir[2] > 0 ? 1 : 0;
  }
  let A = null, B = null;
  for (let it = 0; it < 15; it++) {
    A = fit(sel); B = fit(sel.map((x) => 1 - x));
    if (!A || !B) return null;
    let ch = 0;
    for (let k = 0; k < n; k++) { const s1 = d2(k, A) < d2(k, B) ? 1 : 0; if (s1 !== sel[k]) { sel[k] = s1; ch++; } }
    if (ch < n * 0.001) break;
  }
  A = fit(sel); B = fit(sel.map((x) => 1 - x));
  if (!A || !B) return null;
  const ang = Math.acos(Math.min(1, Math.abs(A.u[0] * B.u[0] + A.u[1] * B.u[1] + A.u[2] * B.u[2]))) * 180 / Math.PI;
  const rod = (f) => f.L >= 25 && f.L >= 2.5 * f.D;
  if (dbg) Object.assign(dbg, { A: { L: A.L, D: A.D, m: A.m }, B: { L: B.L, D: B.D, m: B.m }, ang });
  // two rods side by side: their centres lie apart across the shafts (metacarpal shafts are nearly parallel)
  const dc = [B.c[0] - A.c[0], B.c[1] - A.c[1], B.c[2] - A.c[2]], ua = A.u;
  const along = dc[0] * ua[0] + dc[1] * ua[1] + dc[2] * ua[2];
  const across = Math.sqrt(Math.max(0, dc[0] ** 2 + dc[1] ** 2 + dc[2] ** 2 - along * along));
  if (dbg) dbg.across = across;
  if (!rod(A) || !rod(B) || (ang < 6 && across < 0.7 * (A.D + B.D) / 2)) return null;
  const out = new Uint8Array(mask.length);
  idx.forEach((i, k) => { out[i] = sel[k] ? 1 : 2; });
  return out;
}

export function boneStats(labels, count, grid, S, minVox = 0, { box = null, only = null } = {}) {
  const [nx, ny, nz] = grid.dims;
  const n = new Float64Array(count + 1), hu = new Float64Array(count + 1), edge = new Uint8Array(count + 1);
  const pts = Array.from({ length: count + 1 }, () => []);
  // box/only: stats of just these labels, all of which lie inside the box (a re-split fused block)
  const [X0, Y0, Z0, X1, Y1, Z1] = box || [0, 0, 0, nx - 1, ny - 1, nz - 1];
  // subsample voxels for PCA (every voxel is fine for hand-sized grids, but cap memory)
  for (let z = Z0; z <= Z1; z++) for (let y = Y0; y <= Y1; y++) for (let x = X0, i = X0 + nx * (y + ny * z); x <= X1; x++, i++) {
    const l = labels[i];
    if (l <= 0 || (only && !only.has(l))) continue;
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
