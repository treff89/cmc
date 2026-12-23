// Anatomy: name the bones around the thumb CMC joint and measure their axes and articular surfaces.
//
// Bones come from segment.js as labels with PCA statistics. Naming uses contacts and shape only (no atlas):
//   * long bones (metacarpals, phalanges, radius/ulna) are elongated; metacarpals have a compact (carpal) bone at one
//     end; the forearm bones are wider and usually cut by the edge of the scan;
//   * M1 is the metacarpal that diverges most from the others and is short and stout; if only one metacarpal is
//     found it is taken as M1 (thumb-centred scans);
//   * the trapezium is the compact bone with the largest contact at the M1 base; M2 is the metacarpal whose base is
//     nearest the trapezium; the trapezoid touches both; the scaphoid is the remaining compact bone in contact with
//     the trapezium on its proximal side.
// Frames: distal = M2 axis (base -> head), palmar = side of the M2/M3 plane on which the thumb lies, radial = toward
// M1. Articular surfaces are the voxels of one bone within `gapMm` of its partner, fitted with a plane.
import { indexToWorld, worldToIndex } from '../core/affine.js';
import { add, sub, mul, dot, cross, unit, len, dist, pca3, fitPlane, angle, perpTo, DEG } from './vec.js';
import { separateBones } from './bones.js';
import { boneStats } from './segment.js';

const LONG_RATIO = 1.75;

/** Contacts between labelled bones (including gaps up to maxGap voxels along the grid axes). */
export function boneContacts(labels, dims, maxGap = 3, { box = null, only = null } = {}) {
  const [nx, ny, nz] = dims, plane = nx * ny;
  const map = new Map();
  const offs = [1, nx, plane];
  // box: scan only there (contacts of the `only` labels inside it; the caller grows it by maxGap)
  const [X0, Y0, Z0, X1, Y1, Z1] = box || [0, 0, 0, nx - 1, ny - 1, nz - 1];
  for (let z = Z0; z <= Z1; z++) for (let y = Y0; y <= Y1; y++) for (let x = X0, v = X0 + nx * y + plane * z; x <= X1; x++, v++) {
    const a = labels[v];
    if (a <= 0) continue;
    const c3 = [x, y, z];
    for (let ax = 0; ax < 3; ax++) {
      const lim = dims[ax];
      for (let g = 1; g <= maxGap; g++) {
        if (c3[ax] + g >= lim) break;
        const b = labels[v + g * offs[ax]];
        if (b === a) break;
        if (b <= 0) continue;
        if (only && !only.has(a) && !only.has(b)) break;
        const lo = Math.min(a, b), hi = Math.max(a, b), key = lo * 65536 + hi;
        let e = map.get(key);
        if (!e) { e = { a: lo, b: hi, n: 0, sx: 0, sy: 0, sz: 0 }; map.set(key, e); }
        e.n++; e.sx += x + 0.5 * g * (ax === 0); e.sy += y + 0.5 * g * (ax === 1); e.sz += z + 0.5 * g * (ax === 2);
        break;
      }
    }
  }
  return [...map.values()].map((e) => ({ a: e.a, b: e.b, n: e.n, ijk: [e.sx / e.n, e.sy / e.n, e.sz / e.n] }));
}

/** World-space points of one label (every `step`-th voxel). */
export function labelPoints(labels, grid, label, step = 1) {
  const [nx, ny] = grid.dims;
  const pts = [];
  const bb = labelBox(labels, grid.dims, label);
  if (!bb) return pts;
  // same voxels as a whole-grid scan from 0 in `step`s
  const s0 = (a) => Math.ceil(a / step) * step;
  for (let z = s0(bb[2]); z <= bb[5]; z += step) for (let y = s0(bb[1]); y <= bb[4]; y += step) for (let x = s0(bb[0]); x <= bb[3]; x += step) {
    if (labels[x + nx * (y + ny * z)] === label) pts.push(indexToWorld(grid, x, y, z));
  }
  return pts;
}

/** Voxels of label `a` within `gapMm` of label `b` (world points) - an articular facing surface. */
export function facingSurface(labels, grid, a, b, gapMm = 2.0) {
  const [nx, ny, nz] = grid.dims, plane = nx * ny;
  const r = Math.max(1, Math.round(gapMm / grid.voxel)), r2 = r * r;
  const out = [];
  const bb = labelBox(labels, grid.dims, b, r), ba = labelBox(labels, grid.dims, a);
  if (!bb || !ba) return out;
  // surface voxels of a whose squared voxel distance to b is <= r^2 (a ball of radius r), via an exact separable
  // squared distance transform of b over b's box grown by r
  const X0 = Math.max(bb[0], ba[0]), Y0 = Math.max(bb[1], ba[1]), Z0 = Math.max(bb[2], ba[2]);
  const X1 = Math.min(bb[3], ba[3]), Y1 = Math.min(bb[4], ba[4]), Z1 = Math.min(bb[5], ba[5]);
  if (X0 > X1 || Y0 > Y1 || Z0 > Z1) return out;
  const [bx0, by0, bz0] = bb, cx = bb[3] - bx0 + 1, cy = bb[4] - by0 + 1, cz = bb[5] - bz0 + 1, cp = cx * cy;
  const INF = 1e9, D = new Float64Array(cx * cy * cz);
  for (let z = 0; z < cz; z++) for (let y = 0; y < cy; y++) for (let x = 0; x < cx; x++) D[x + cx * y + cp * z] = labels[x + bx0 + nx * (y + by0) + plane * (z + bz0)] === b ? 0 : INF;
  edt3(D, cx, cy, cz);
  for (let z = Z0; z <= Z1; z++) for (let y = Y0; y <= Y1; y++) for (let x = X0; x <= X1; x++) {
    const v = x + nx * y + plane * z;
    if (labels[v] !== a) continue;
    if (D[x - bx0 + cx * (y - by0) + cp * (z - bz0)] > r2) continue;
    let surf = false;
    if (x === 0 || y === 0 || z === 0 || x === nx - 1 || y === ny - 1 || z === nz - 1) surf = true;
    else if (labels[v - 1] !== a || labels[v + 1] !== a || labels[v - nx] !== a || labels[v + nx] !== a || labels[v - plane] !== a || labels[v + plane] !== a) surf = true;
    if (surf) out.push(indexToWorld(grid, x, y, z));
  }
  return out;
}

/** In-place exact squared Euclidean distance transform (Felzenszwalb-Huttenlocher), voxel units; 0 = feature. */
export function edt3(D, cx, cy, cz) {
  const nmax = Math.max(cx, cy, cz), f = new Float64Array(nmax), d = new Float64Array(nmax), v = new Int32Array(nmax), zz = new Float64Array(nmax + 1);
  const line = (n) => {
    let k = 0; v[0] = 0; zz[0] = -Infinity; zz[1] = Infinity;
    for (let q = 1; q < n; q++) {
      if (f[q] >= 1e9 && f[v[k]] >= 1e9) { /* both far: the parabola of q never wins over a finite one */ }
      let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= zz[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; zz[k] = s; zz[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < n; q++) { while (zz[k + 1] < q) k++; d[q] = (q - v[k]) * (q - v[k]) + f[v[k]]; }
  };
  const cp = cx * cy;
  for (let z = 0; z < cz; z++) for (let y = 0; y < cy; y++) { const o = cx * y + cp * z; for (let x = 0; x < cx; x++) f[x] = D[o + x]; line(cx); for (let x = 0; x < cx; x++) D[o + x] = d[x]; }
  for (let z = 0; z < cz; z++) for (let x = 0; x < cx; x++) { const o = x + cp * z; for (let y = 0; y < cy; y++) f[y] = D[o + cx * y]; line(cy); for (let y = 0; y < cy; y++) D[o + cx * y] = d[y]; }
  for (let y = 0; y < cy; y++) for (let x = 0; x < cx; x++) { const o = x + cx * y; for (let z = 0; z < cz; z++) f[z] = D[o + cp * z]; line(cz); for (let z = 0; z < cz; z++) D[o + cp * z] = d[z]; }
}

function bboxOfLabel(labels, dims, l) {
  const [nx, ny, nz] = dims;
  let x0 = nx, y0 = ny, z0 = nz, x1 = -1, y1 = -1, z1 = -1;
  for (let z = 0, v = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, v++) if (labels[v] === l) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  return x1 < 0 ? null : { min: [x0, y0, z0], max: [x1, y1, z1] };
}

/** Long-bone description: axis through the shaft, base/head ends. `toward` = point the base should face. */
export function longBone(pts, toward = null, { iter = 1, from = 0.25, to = 0.75 } = {}) {
  const p = pca3(pts);
  let a = unit(p.vecs[0]);
  let lo = Infinity, hi = -Infinity;
  for (const q of pts) { const d = dot(sub(q, p.c), a); if (d < lo) lo = d; if (d > hi) hi = d; }
  let endA = add(p.c, mul(a, hi)), endB = add(p.c, mul(a, lo));
  if (toward && dist(endB, toward) > dist(endA, toward)) { a = mul(a, -1); [endA, endB] = [endB, endA]; [lo, hi] = [-hi, -lo]; }
  // shaft axis: PCA of the middle 50% (excludes base and head flare)
  // (iter > 1: repeat along the refined axis, for a bone whose base carries a large mass, e.g. a fused M1)
  let axis = a, c = p.c;
  for (let it = 0; it < iter; it++) {
    let l0 = Infinity, h0 = -Infinity;
    for (const q of pts) { const d = dot(sub(q, c), axis); if (d < l0) l0 = d; if (d > h0) h0 = d; }
    const L = h0 - l0;
    const mid = pts.filter((q) => { const d = dot(sub(q, c), axis); return d > l0 + from * L && d < l0 + to * L; });
    if (mid.length <= 50) break;
    const m = pca3(mid);
    const ax2 = unit(m.vecs[0]);
    axis = dot(ax2, axis) < 0 ? mul(ax2, -1) : ax2;
    c = m.c;
  }
  // recompute ends along the shaft axis; base = most proximal point (B end, along -axis)
  let lo2 = Infinity, hi2 = -Infinity;
  for (const q of pts) { const d = dot(sub(q, c), axis); if (d < lo2) lo2 = d; if (d > hi2) hi2 = d; }
  return { centre: c, axis, length: hi2 - lo2, base: add(c, mul(axis, lo2)), head: add(c, mul(axis, hi2)) }; // axis points base -> head
}

const FACET_MAX_DEG = 52;
export const TRAP_LIMITS = { volMm3: 3700, longMm: 30, minMm3: 1000 };
const SCAPHOID_LIMITS = { volMm3: 6000, longMm: 43, minMm3: 900 };
const M1_FAT_MM = 25; // an M1 "piece" thicker than this (normal 18-23 mm) has its trapezium stuck to it
const CUT_LEVELS = [[0.8, 0.12], [0.5, 0.08], [0.3, 0.05], [0.2, 0.02]];
const MIN_BONE_MM3 = 900; // the part cut off must itself be the size of a carpal bone (trapezoid ~1.2-2 cm³), not a chip
const CONTACT_VOX = 60; // contact with another metacarpal that marks a cut-off part as the trapezoid (the trapezium's own parts do not reach one)

/**
 * Which way is the palm? Distance from the finger metacarpal shafts to the air along +dir and -dir (a small fan of rays).
 * Returns +1 (dir points to the palm), -1, or 0 when it cannot tell (skin outside the scan, or both sides alike).
 */
function palmarBySkin(seg, rays, dir) {
  const { grid } = seg, hu = grid.hu, [nx, ny, nz] = grid.dims; if (!hu) return 0;
  const reach = (p, d) => { // mm to the first 3 mm of air
    let air = 0;
    for (let t = 6; t <= 60; t += 0.75) { const q = worldToIndex(grid, ...add(p, mul(d, t))).map(Math.round); if (q[0] < 0 || q[1] < 0 || q[2] < 0 || q[0] >= nx || q[1] >= ny || q[2] >= nz) return NaN; if (hu[q[0] + nx * (q[1] + ny * q[2])] < -300) { air += 0.75; if (air >= 3) return t - 3; } else air = 0; }
    return NaN;
  };
  const up = [], dn = [];
  for (const r of rays) if (r) { const ax = unit(sub(r.head, r.base)), side = unit(cross(ax, dir)); for (const f of [0.35, 0.5, 0.65, 0.8]) for (const s of [-0.35, 0, 0.35]) { const p = add(r.base, mul(sub(r.head, r.base), f)), d = unit(add(dir, mul(side, s))), a = reach(p, d), b = reach(p, unit(add(mul(dir, -1), mul(side, s)))); if (a > 0) up.push(a); if (b > 0) dn.push(b); } }
  if (up.length < 4 || dn.length < 4) return 0;
  const med = (a) => a.sort((x, y) => x - y)[a.length >> 1], q = med(up) / med(dn);
  return q > 1.4 ? 1 : q < 1 / 1.4 ? -1 : 0;
}

/** Write a cut into the segmentation: `main` keeps the piece's label, the other parts get new ones. Returns main's bone. */
function applyCut(seg, piece, r, st, main, byLabel, flags) {
  const { labels } = seg, N = labels.length;
  let next = seg.bones.reduce((m, b) => Math.max(m, b.label), 0);
  const to = new Int32Array(r.count + 1); for (const x of st) to[x.label] = x === main ? piece.label : ++next;
  for (let i = 0; i < N; i++) if (r.labels[i]) labels[i] = to[r.labels[i]];
  // the cut refines the segmentation itself, so a later re-identification (another bone clicked) starts from it
  if (seg.labelsOrig) { seg.labelsOrig = seg.labelsOrig.slice(); for (let i = 0; i < N; i++) if (r.labels[i]) seg.labelsOrig[i] = to[r.labels[i]]; }
  const rest = st.filter((x) => x !== main).map((x) => ({ ...x, label: to[x.label], fromCut: true, long: false, compact: x.volumeMm3 >= 500 && x.extents[0] < 40 }));
  const cut = { ...main, label: piece.label, ...flags }; // a new object: the uncut one is kept for re-identification
  const swap = (list) => [...list.filter((b) => b.label !== piece.label), cut, ...rest];
  seg.bones = swap(seg.bones); if (seg.bonesOrig) seg.bonesOrig = swap(seg.bonesOrig);
  for (const x of [cut, ...rest]) byLabel.set(x.label, x);
  delete seg._boxes; invalidateBoxes(labels);
  return cut;
}

/** An M1 piece with the trapezium stuck to its base: cut there. Returns the M1 alone, or null when no sound cut exists. */
function freeM1(seg, m1, base0, byLabel, log) {
  const { labels, grid } = seg, N = labels.length, mask = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (labels[i] === m1.label) mask[i] = 1;
  for (const [persistMm, nearShare] of CUT_LEVELS) {
    const r = separateBones(mask, seg.near, grid.dims, grid.voxel, { persistMm, nearShare, minBoneMm3: 300 });
    if (r.count < 2) continue;
    const st = boneStats(r.labels, r.count, grid, seg.S, 0), main = st.reduce((b, x) => (!b || x.volumeMm3 > b.volumeMm3 ? x : b), null);
    if (log) log(`M1 cut ${persistMm}: ${st.map((x) => `${Math.round(x.volumeMm3)}/${x.extents.map(Math.round).join('x')}`).join(' ')}`);
    // the shaft must stay whole, and what comes off must be a carpal-sized bone at the base
    const off = st.filter((x) => x !== main), big = off.reduce((b, x) => (!b || x.volumeMm3 > b.volumeMm3 ? x : b), null);
    if (main.extents[0] < 36 || main.extents[0] < LONG_RATIO * main.extents[1] || main.extents[1] >= m1.extents[1] || big.volumeMm3 < MIN_BONE_MM3 || big.volumeMm3 > SCAPHOID_LIMITS.volMm3 || dist(big.centroid, base0) > 22) continue;
    return applyCut(seg, m1, r, st, main, byLabel, { long: true, compact: false });
  }
  return null;
}

/**
 * Cut a piece that is too big for a trapezium (or scaphoid: `lim`) at its remaining joints, with ever stricter
 * separation, until the part on the bone `m1` (M1 base; for the scaphoid, the trapezium) has the right size.
 * Updates labels, bones and byLabel; returns the new bone, or null.
 */
function splitOffTrapezium(seg, trap, m1, byLabel, lim = TRAP_LIMITS, log = null) {
  const { labels, grid } = seg, N = labels.length, mask = new Uint8Array(N), vox = grid.voxel ** 3, [nx, ny] = grid.dims, plane = nx * ny;
  for (let i = 0; i < N; i++) if (labels[i] === trap.label) mask[i] = 1;
  for (const [persistMm, nearShare] of CUT_LEVELS) {
    const r = separateBones(mask, seg.near, grid.dims, grid.voxel, { persistMm, nearShare, minBoneMm3: 300 });
    if (r.count < 2) continue;
    const st = boneStats(r.labels, r.count, grid, seg.S, 0), touch = new Float64Array(r.count + 1);
    // the part facing the M1 base (within ~2 mm of it)
    const g = Math.max(2, Math.round(2 / grid.voxel));
    for (let i = 0; i < N; i++) if (labels[i] === m1) for (const d of [1, nx, plane]) for (let k = 1; k <= g; k++) for (const q of [i + d * k, i - d * k]) if (q >= 0 && q < N && r.labels[q]) touch[r.labels[q]]++;
    let main = st.reduce((b, x) => (!b || touch[x.label] > touch[b.label] ? x : b), null);
    const nearLong = new Float64Array(r.count + 1);
    for (let i = 0; i < N; i++) { const l = labels[i]; if (l && l !== m1 && l !== trap.label && byLabel.get(l) && byLabel.get(l).long) for (const d of [1, nx, plane]) for (let k = 1; k <= g; k++) for (const q of [i + d * k, i - d * k]) if (q >= 0 && q < N && r.labels[q]) nearLong[r.labels[q]]++; }
    if (r.count > 2 && main) {
      // cut into more than two: give the trapezium back its own fragments, i.e. those that reach no other metacarpal (the
      // trapezoid does), largest shared surface first, while it stays the size of a trapezium
      const shared = new Float64Array(r.count + 1);
      for (let i = 0; i < N - plane; i++) { const a = r.labels[i]; if (a) for (const d of [1, nx, plane]) { const b = r.labels[i + d]; if (b && b !== a) { if (a === main.label) shared[b]++; else if (b === main.label) shared[a]++; } } }
      let vol = main.volumeMm3; const own = [];
      for (const x of st.filter((q) => q !== main && shared[q.label] > 20 && nearLong[q.label] < CONTACT_VOX).sort((p, q) => shared[q.label] - shared[p.label])) if (vol + x.volumeMm3 <= lim.volMm3) { own.push(x.label); vol += x.volumeMm3; }
      if (own.length) {
        for (let i = 0; i < N; i++) if (own.includes(r.labels[i])) r.labels[i] = main.label;
        const joined = boneStats(r.labels, r.count, grid, seg.S, 0); st.length = 0; st.push(...joined); main = st.find((x) => x.label === main.label);
      }
    }
    if (log) log(`cut ${trap.label} ${persistMm}: ${st.map((x) => `${x === main ? '*' : ''}${Math.round(x.volumeMm3)}/${x.extents.map(Math.round).join('x')}/t${touch[x.label]}/l${nearLong[x.label]}`).join(' ')}`);
    if (!main || !(touch[main.label] > 0) || main.volumeMm3 < lim.minMm3 || main.volumeMm3 > lim.volMm3 * 1.1 || main.extents[0] > lim.longMm + 1) continue;
    // what came off must be a bone of its own: a trapezoid (it meets another metacarpal), a metacarpal or a large carpal;
    // a chip, or a part that only the trapezium reaches, means the piece was one big trapezium
    const isBone = (x) => (x.volumeMm3 >= MIN_BONE_MM3 && nearLong[x.label] >= CONTACT_VOX) || x.extents[0] >= 34 || x.volumeMm3 >= 1.4 * MIN_BONE_MM3;
    if (!st.some((x) => x !== main && isBone(x))) continue;
    return applyCut(seg, trap, r, st, main, byLabel, { long: false, compact: true });
  }
  return null;
}

/**
 * Identify the thumb-CMC bones.
 * @returns {object} { ok, warnings[], ids: {m1, trapezium, m2, trapezoid, scaphoid, m3}, bones:{...}, frame:{distal,palmar,radial}, side }
 */
export function identifyBones(seg, opts = {}) {
  const { labels, grid, bones } = seg;
  const warnings = [];
  // opts.near = { p, dir }: where the user clicked the thumb base on the preview of a large scan (a world point) and the
  // viewing direction of that preview, along which the depth of the click is uncertain. seg.near0: the same, kept with
  // the segmentation.
  const hint = opts.near || seg.near0 || null;
  const offHint = (q) => { const d = sub(q, hint.p), a = hint.dir ? dot(d, hint.dir) : 0; return Math.hypot(len(hint.dir ? perpTo(d, hint.dir) : d), 0.25 * a); };
  // opts.contactsBase = { list, changed: Set, box }: contacts of the unchanged labels (from before a re-split) plus a
  // scan of the box where the changed labels are
  const gapV = Math.max(2, Math.round(1.2 / grid.voxel));
  const hintToAxis = (ends) => { let b = Infinity; for (let k = 0; k <= 20; k++) b = Math.min(b, offHint(add(ends[0], mul(sub(ends[1], ends[0]), k / 20)))); return b; };
  const contacts = opts.contactsBase
    ? [...opts.contactsBase.list.filter((c) => !opts.contactsBase.changed.has(c.a) && !opts.contactsBase.changed.has(c.b)), ...boneContacts(labels, grid.dims, gapV, { box: opts.contactsBase.box, only: opts.contactsBase.changed })]
    : boneContacts(labels, grid.dims, gapV);
  const byLabel = new Map(bones.map((b) => [b.label, b]));
  const partners = (l) => contacts.filter((c) => c.a === l || c.b === l).map((c) => ({ other: c.a === l ? c.b : c.a, n: c.n, at: indexToWorld(grid, ...c.ijk) }));
  for (const b of bones) {
    const [e0, e1, e2] = b.extents;
    b.long = e0 >= LONG_RATIO * e1 && e0 >= 18;
    b.compact = !b.long && b.volumeMm3 >= 500 && e0 < 40; // carpals (sesamoids are < ~300 mm³)
  }
  // metacarpal candidates: long, 30-80 mm, not too wide (forearm bones are wider and longer), one end on a compact bone
  const cands = [];
  // a bone cut by the edge of the scan (or of the thumb crop) may be a phalanx base, not a carpal
  const atEdge = (l) => { const x = labelBox(labels, grid.dims, l, 0); return !!x && (x[0] <= 0 || x[1] <= 0 || x[2] <= 0 || x[3] >= grid.dims[0] - 1 || x[4] >= grid.dims[1] - 1 || x[5] >= grid.dims[2] - 1); };
  for (const b of bones) {
    if (!b.long) continue;
    const L = b.extents[0];
    if (L < 28 || L > 85 || b.extents[1] > (opts.fusion ? 32 : hint ? 33 : 24)) continue; // a fused M1 + trapezium block is wider
    const slim = opts.fusion || b.extents[1] <= 24; // (only the thumb pointed at may be wider: a piece of the radius is, too)
    const ends = [add(b.centroid, mul(b.axes[0], L / 2)), add(b.centroid, mul(b.axes[0], -L / 2))];
    const ps = partners(b.label).filter((p) => p.n >= 15);
    let carpalEnd = -1, carpalN = 0;
    const longEnds = [0, 0], compactEnds = [0, 0];
    for (const p of ps) {
      const o = byLabel.get(p.other);
      if (!o) continue;
      const e = dist(p.at, ends[0]) < dist(p.at, ends[1]) ? 0 : 1;
      if (o.compact && !(o.volumeMm3 < 1500 && atEdge(o.label))) { compactEnds[e] += p.n; if (p.n > carpalN) { carpalN = p.n; carpalEnd = e; } } else if (o.long) longEnds[e] += p.n;
    }
    if (hint) {
      // the user pointed at the thumb base: a long bone with an end there is a candidate whatever it touches (its carpal
      // neighbours may be fused to each other or cut), and that end is its base
      // (measured to the bone's axis, so a click on the shaft is as good as one on the base)
      const h = [offHint(ends[0]), offHint(ends[1])], m = hintToAxis(ends);
      let e = h[0] < h[1] ? 0 : 1;
      if (Math.abs(h[0] - h[1]) <= 6 && carpalEnd >= 0) e = carpalEnd; // clicked mid-shaft: the base is the end on the carpus
      if (m < 9 && h[e] < 34) { cands.push({ b, base0: ends[e], head0: ends[1 - e], carpalN, distalLong: longEnds[1 - e], hintMm: m }); continue; }
    }
    if (carpalEnd < 0 || !slim) continue;
    // a metacarpal head meets a phalanx (or nothing, if the scan stops); carpal bones have carpals all round
    if (compactEnds[1 - carpalEnd] > 0.35 * compactEnds[carpalEnd]) continue;
    cands.push({ b, base0: ends[carpalEnd], head0: ends[1 - carpalEnd], carpalN, distalLong: longEnds[1 - carpalEnd] });
  }
  // after a fusion takedown the M1 piece may no longer touch a carpal bone (a wafer was removed): take it as given
  // (and its base is the end nearest the trapezium piece, whatever else touches it)
  if (opts.m1Label && opts.trapLabel) {
    const b = byLabel.get(opts.m1Label), t = byLabel.get(opts.trapLabel);
    const k = cands.findIndex((c) => c.b.label === opts.m1Label);
    if (k >= 0) cands.splice(k, 1);
    if (b && t) {
      const L = b.extents[0], ends = [add(b.centroid, mul(b.axes[0], L / 2)), add(b.centroid, mul(b.axes[0], -L / 2))];
      const e = dist(ends[0], t.centroid) < dist(ends[1], t.centroid) ? 0 : 1;
      cands.push({ b, base0: ends[e], head0: ends[1 - e], carpalN: 0, distalLong: 0 });
    }
  }
  if (!cands.length) return { ok: false, warnings: ['No metacarpal found next to a carpal bone. Is this a hand/wrist CT that includes the thumb base?'], contacts };
  for (const c of cands) c.dir = unit(sub(c.head0, c.base0));
  let m1;
  if (opts.m1Label) m1 = cands.find((c) => c.b.label === opts.m1Label) || null;
  if (!m1) {
    if (cands.length === 1) { m1 = cands[0]; warnings.push('Only one metacarpal found; taken as the thumb metacarpal.'); } else {
      const maxL = Math.max(...cands.map((c) => c.b.extents[0]));
      let best = -Infinity;
      for (const c of cands) {
        const others = cands.filter((o) => o !== c);
        const ang = others.reduce((s, o) => s + angle(c.dir, o.dir), 0) / others.length;
        const baseGap = Math.min(...others.map((o) => dist(c.base0, o.base0)));
        const stout = c.b.extents[1] / c.b.extents[0];
        // a metacarpal base sits in the carpal row next to the other bases; a phalanx resting on a sesamoid does not
        let score = ang / 25 + (1 - c.b.extents[0] / maxL) * 2 + stout * 2 - Math.max(0, baseGap - 22) / 4;
        if (hint) score -= hintToAxis([c.base0, c.head0]) / 2.5; // the click outweighs shape: a finger ray 10 mm further away loses 4 points
        c.m1score = score;
        if (score > best) { best = score; m1 = c; }
      }
    }
  }
  /** After a cut, the freed remainder may be a metacarpal (M2): offer it as one, base = the end nearest the trapezium. */
  const recand = (tr) => {
    for (const b of seg.bones) {
      if (!b.fromCut || cands.some((c) => c.b.label === b.label) || b.extents[0] < 34 || b.extents[0] < LONG_RATIO * b.extents[1]) continue;
      b.long = true; b.compact = false; const L = b.extents[0], ends = [add(b.centroid, mul(b.axes[0], L / 2)), add(b.centroid, mul(b.axes[0], -L / 2))], e = dist(ends[0], tr.centroid) < dist(ends[1], tr.centroid) ? 0 : 1;
      cands.push({ b, base0: ends[e], head0: ends[1 - e], carpalN: 0, distalLong: 0, dir: unit(sub(ends[1 - e], ends[e])) });
    }
  };
  const log = opts.debugScaphoid ? (t) => console.log(t) : null;
  const rescan = () => { contacts.length = 0; contacts.push(...boneContacts(labels, grid.dims, gapV)); };
  const mayCut = opts.splitTrapezium !== false && !opts.trapLabel && !opts.fusion && !!seg.near;
  if (mayCut && m1.b.extents[1] > M1_FAT_MM) {
    const cut = freeM1(seg, m1.b, m1.base0, byLabel, log);
    if (cut) {
      const L = cut.extents[0], ends = [add(cut.centroid, mul(cut.axes[0], L / 2)), add(cut.centroid, mul(cut.axes[0], -L / 2))], e = dist(ends[0], m1.base0) < dist(ends[1], m1.base0) ? 0 : 1;
      Object.assign(m1, { b: cut, base0: ends[e], head0: ends[1 - e], dir: unit(sub(ends[1 - e], ends[e])) });
      rescan();
    }
  }
  const m1Pts = labelPoints(labels, grid, m1.b.label);
  const M1 = longBone(m1Pts, m1.base0, opts.trapLabel ? { iter: 3, from: 0.35, to: 0.85 } : {});
  // trapezium: compact bone with the largest contact near the M1 base
  const tps = partners(m1.b.label).map((p) => ({ ...p, o: byLabel.get(p.other) })).filter((p) => p.o && !p.o.long && dist(p.at, M1.base) < 0.45 * M1.length + 6);
  tps.sort((a, b) => b.n - a.n);
  let trap = opts.trapLabel ? byLabel.get(opts.trapLabel) || null : tps[0] ? tps[0].o : null;
  if (!trap && mayCut) {
    // the trapezium may be stuck to the second metacarpal or the carpus (one long piece): cut it free there
    const big = partners(m1.b.label).map((p) => ({ ...p, o: byLabel.get(p.other) })).filter((p) => p.o && p.o.long && p.n >= 20 && dist(p.at, M1.base) < 0.35 * M1.length + 4).sort((a, b) => b.n - a.n)[0];
    if (log) log(`no trapezium; partners ${partners(m1.b.label).map((p) => `${p.other}:n${p.n}:d${dist(p.at, M1.base).toFixed(0)}`).join(' ')}`);
    if (big) { trap = splitOffTrapezium(seg, big.o, m1.b.label, byLabel, TRAP_LIMITS, log); if (trap) { rescan(); const k = cands.findIndex((c) => c.b.label === trap.label); if (k >= 0) cands.splice(k, 1); recand(trap); } }
  }
  if (!trap) return { ok: false, warnings: [...warnings, 'No trapezium found at the base of the thumb metacarpal.'], contacts, ids: { m1: m1.b.label } };
  // over-split trapezium: another compact piece also seated on the M1 base, in broad contact with the first
  const merged = [];
  if (opts.mergeTrapezium !== false && !opts.trapLabel) {
    for (const p of tps.slice(1)) {
      if (p.n < 0.3 * tps[0].n || !p.o.compact) continue;
      const lo = Math.min(p.other, trap.label), hi = Math.max(p.other, trap.label);
      const mutual = contacts.find((c) => c.a === lo && c.b === hi);
      if (!mutual || mutual.n < 1.5 * p.n) continue;
      if (trap.volumeMm3 + p.o.volumeMm3 + merged.reduce((s, q) => s + q.volumeMm3, 0) > 5200) continue;
      merged.push(p.o);
    }
    if (merged.length) {
      for (let v = 0; v < labels.length; v++) for (const q of merged) if (labels[v] === q.label) labels[v] = trap.label;
      for (const q of merged) { trap.volumeMm3 += q.volumeMm3; q.mergedInto = trap.label; }
      delete seg._boxes; invalidateBoxes(labels);
      warnings.push(`The trapezium was found in ${merged.length + 1} pieces and joined; check it in the 3D view.`);
      // contacts changed: recompute
      contacts.length = 0;
      contacts.push(...boneContacts(labels, grid.dims, Math.max(2, Math.round(1.2 / grid.voxel))));
    }
  }
  // a metacarpal on the trapezium that was passed over above (its head split off, or its carpal neighbours stuck together):
  // without it a finger further away would be taken as M2, and "proximal" would be judged along the wrong ray
  for (const p of partners(trap.label)) {
    const b = byLabel.get(p.other);
    if (!b || !b.long || p.n < 100 || b.label === m1.b.label || cands.some((c) => c.b.label === b.label) || b.extents[0] < 38 || b.extents[0] > 85 || b.extents[1] > 27) continue;
    const L = b.extents[0], ends = [add(b.centroid, mul(b.axes[0], L / 2)), add(b.centroid, mul(b.axes[0], -L / 2))], e = dist(ends[0], p.at) < dist(ends[1], p.at) ? 0 : 1;
    if (dist(ends[e], p.at) < 0.4 * L) cands.push({ b, base0: ends[e], head0: ends[1 - e], carpalN: 0, distalLong: 0, dir: unit(sub(ends[1 - e], ends[e])) });
  }
  // a "trapezium" too big to be one (adult: up to ~3.7 cm³, ~30 mm) still holds a neighbour, mostly the trapezoid: cut it.
  // When the trapezoid is already there by itself, a big trapezium is more likely just big (osteophytes)
  const isMc = (l) => l !== m1.b.label && cands.some((c) => c.b.label === l);
  const hasTz = partners(trap.label).some((p) => { const o = byLabel.get(p.other); return o && p.n >= 100 && o.compact && o.volumeMm3 >= MIN_BONE_MM3 && o.volumeMm3 <= 3500 && partners(o.label).some((q) => q.n >= 100 && isMc(q.other)); });
  const tooBig = hasTz ? trap.volumeMm3 > 1.3 * TRAP_LIMITS.volMm3 || trap.extents[0] > TRAP_LIMITS.longMm + 4 : trap.volumeMm3 > TRAP_LIMITS.volMm3 || trap.extents[0] > TRAP_LIMITS.longMm;
  if (mayCut && !(opts.extraTrapezium && opts.extraTrapezium.length) && !merged.length && tooBig) {
    const cut = splitOffTrapezium(seg, trap, m1.b.label, byLabel, TRAP_LIMITS, log);
    if (cut) { trap = cut; rescan(); recand(trap); }
  }
  if (opts.extraTrapezium && opts.extraTrapezium.length) { for (const l of opts.extraTrapezium) for (let v = 0; v < labels.length; v++) if (labels[v] === l) labels[v] = trap.label; delete seg._boxes; invalidateBoxes(labels); }
  const trapPts = labelPoints(labels, grid, trap.label);
  const trapC = pca3(trapPts).c;
  // the finger metacarpals lie within ~100° of the M1 seen from the trapezium, however far the thumb is held out; a slender
  // scaphoid or a piece of the radius lies on the other side
  const distalOf = (c) => { const d = sub(c.b.centroid, trapC); return dot(d, M1.axis) > -0.3 * len(d) && dot(c.dir, M1.axis) > -0.3; };
  // M2: the metacarpal articulating with the trapezium (its base facet), else the base nearest the trapezium
  let m2 = null, m2d = Infinity;
  {
    const tp = partners(trap.label);
    let bestN = 0;
    for (const c of cands) if (c !== m1 && distalOf(c)) {
      const k = tp.find((p) => p.other === c.b.label);
      if (k && k.n > bestN && dist(k.at, c.base0) < 0.35 * c.b.extents[0]) { bestN = k.n; m2 = c; m2d = dist(c.base0, trapC); }
    }
    if (!m2) for (const c of cands) if (c !== m1 && distalOf(c)) { const d = dist(c.base0, trapC); if (d < m2d) { m2d = d; m2 = c; } }
  }
  let M2 = null;
  if (m2 && m2d < 30) M2 = longBone(labelPoints(labels, grid, m2.b.label, 1), m2.base0);
  else { m2 = null; warnings.push('Second metacarpal not identified: arch and M1/M2 measurements are unavailable, and the radial/palmar directions and the side (left or right) are uncertain.'); }
  // M3: metacarpal with base nearest M2's base
  let m3 = null;
  // (neighbouring metacarpals meet at their bases only; a piece split off the M2 lies against it along the shaft. Taking
  // such a piece for M3 turned the palm by 40° and swapped left and right)
  const pieceOfM2 = (c) => {
    const f = facingSurface(labels, grid, m2.b.label, c.b.label, 1.2); if (f.length < 30) return false;
    const h = f.map((q) => dot(q, m2.dir)).sort((a, b) => a - b); return h[Math.floor(0.95 * (h.length - 1))] - h[Math.floor(0.05 * (h.length - 1))] > PIECE_CONTACT_MM;
  };
  if (m2) { let d3 = Infinity; for (const c of cands) if (c !== m1 && c !== m2 && distalOf(c) && angle(c.dir, m2.dir) < 50 && !pieceOfM2(c)) { const d = dist(c.base0, m2.base0); if (d < d3 && d < 25) { d3 = d; m3 = c; } } }
  // trapezoid & scaphoid
  const findPartners = () => partners(trap.label).filter((p) => !merged.some((q) => q.label === p.other)).map((p) => ({ ...p, o: byLabel.get(p.other) })).filter((p) => p.o && p.other !== m1.b.label);
  let trapezoid = null, scaphoid = null;
  for (let round = 0; round < 2; round++) {
    const trapPartners = findPartners();
    if (log) log(`trapezium ${trap.label} (${Math.round(trap.volumeMm3)}) partners ${trapPartners.map((p) => `${p.other}:n${p.n}:v${Math.round(p.o.volumeMm3)}:ax${dot(sub(p.at, trapC), M1.axis).toFixed(0)}`).join(' ')}`);
    // the scaphoid: a carpal-sized neighbour on the proximal side of the trapezium. Proximal is judged along the hand (M2),
    // not along the thumb, which can stand 60° away from it. It is told from the trapezoid (which meets M2) and the
    // capitate (M3) by lying more proximal and, usually, by meeting the radius. Contact size misleads: the trapezoid or
    // capitate contact is often larger; and the scaphoid is elongated, so "compact" is not required.
    const up = M2 ? M2.axis : M1.axis;
    const mcs = new Set(cands.filter((c) => c === m1 || distalOf(c)).map((c) => c.b.label));
    const touchesMc = (l) => partners(l).some((q) => q.n >= 60 && mcs.has(q.other) && q.other !== m1.b.label);
    // the radius (usually cut by the scan edge): the largest wide bone that is not a metacarpal. Of the trapezium's
    // neighbours only the scaphoid meets it.
    const onTrap = new Set(trapPartners.filter((p) => p.n >= 30).map((p) => p.other));
    const radius = seg.bones.filter((o) => !mcs.has(o.label) && !onTrap.has(o.label) && o.label !== trap.label && o.volumeMm3 >= 6000 && o.extents[1] >= 22).sort((a, b) => b.volumeMm3 - a.volumeMm3)[0];
    const touchesRadius = (l) => !!radius && partners(l).some((q) => q.other === radius.label && q.n >= 100);
    const carpalSized = (o) => o.volumeMm3 >= 700 && o.volumeMm3 <= SCAPHOID_LIMITS.volMm3 && o.extents[0] <= SCAPHOID_LIMITS.longMm;
    const prox = trapPartners.filter((p) => p.n >= 30 && carpalSized(p.o) && (!m2 || p.other !== m2.b.label) && (!m3 || p.other !== m3.b.label))
      .map((p) => ({ ...p, ax: dot(sub(p.at, trapC), M1.axis), hand: dot(sub(p.o.centroid, trapC), up), mc: touchesMc(p.other), rad: touchesRadius(p.other) }))
      .filter((p) => (p.ax < 0 || p.hand < -6) && p.hand < 2)
      .sort((a, b) => (b.rad - a.rad) || (a.mc - b.mc) || (a.hand - b.hand));
    if (opts.debugScaphoid) console.log('scaphoid candidates', prox.map((p) => `${p.other}:n${p.n}:ax${p.ax.toFixed(1)}:hand${p.hand.toFixed(1)}:mc${p.mc ? 1 : 0}:rad${p.rad ? 1 : 0}`).join(' '));
    // one that meets a metacarpal and not the radius is the scaphoid only if it lies well proximal of the trapezium
    const fine = prox.filter((p) => p.rad || !p.mc || p.hand < -9);
    // the scaphoid facet of the trapezium faces away from the M1 facet: the planes differ by 2-32° (38 wrists), ~37° in
    // advanced arthritis. A candidate whose facet lies further off is another bone (trapezoid, capitate). Not after a fusion
    // takedown: the distal face is a saw cut then, and stands 50-65° off the scaphoid facet.
    const facet = (other) => { const pts = facingSurface(labels, grid, trap.label, other, 2.2); return pts.length < 12 ? null : fitPlane(pts).n; };
    const dn = fine.length && !opts.fusion ? facet(m1.b.label) : null;
    for (const p of fine.slice(0, 4)) { const n = dn && facet(p.other), a = n ? angle(n, dn) : 0; if (opts.debugScaphoid) console.log('facet', p.other, a.toFixed(0)); if (Math.min(a, 180 - a) <= FACET_MAX_DEG) { scaphoid = p.o; break; } }
    if (!scaphoid && !round && mayCut) {
      // several carpals stuck together proximal to the trapezium: cut the part next to it free, then look again
      const mass = trapPartners.filter((p) => p.n >= 30 && !mcs.has(p.other) && p.o !== radius && !carpalSized(p.o) && p.o.volumeMm3 > SCAPHOID_LIMITS.volMm3 && p.o.volumeMm3 < 30000 && dot(sub(p.at, trapC), M1.axis) < 2).sort((a, b) => b.n - a.n)[0];
      if (mass && splitOffTrapezium(seg, mass.o, trap.label, byLabel, SCAPHOID_LIMITS, log)) { rescan(); continue; }
    }
    const rest = trapPartners.filter((p) => p.o.compact && (!scaphoid || p.other !== scaphoid.label) && (!m2 || p.other !== m2.b.label)).sort((a, b) => b.n - a.n);
    const m2p = new Set(m2 ? partners(m2.b.label).map((p) => p.other) : []);
    // the trapezoid meets M2; without M2, the compact neighbour with the largest contact that is not the scaphoid
    const tz = rest.find((p) => m2p.has(p.other)) || rest.find((p) => p.n >= 30 && carpalSized(p.o));
    if (tz) trapezoid = tz.o;
    break;
  }
  // frame
  const distal = M2 ? M2.axis : M1.axis;
  let palmar, radial;
  if (M2) {
    // ulnar-ish: from the M2 to the M3 shaft centre (the bases sit only ~6 mm apart, partly along the axis, and gave a
    // radio-ulnar direction up to ~65° off on a fused hand, i.e. palmar and radial nearly swapped)
    let lat = m3 ? perpTo(sub(m3.b.centroid, m2.b.centroid), distal) : perpTo(sub(M2.base, M1.base), distal);
    lat = unit(lat);
    if (!m3) { // without M3: the ulnar direction is away from M1, measured at the heads (less palmar offset there)
      lat = unit(perpTo(sub(M2.head, M1.head), distal));
    }
    palmar = unit(cross(distal, lat));
    const m1side = dot(sub(M1.centre, M2.centre), palmar);
    // The thumb lies palmar to the plane of the finger rays - unless it is held in that plane, or the plane is off. The
    // skin tells better: the metacarpals lie right under the back of the hand, with the whole palm on the other side.
    const skin = palmarBySkin(seg, [M2, m3 && { base: m3.base0, head: m3.head0 }], palmar);
    if (skin ? skin < 0 : m1side < 0) palmar = mul(palmar, -1);
    radial = unit(perpTo(sub(M1.centre, M2.centre), distal));
    radial = unit(perpTo(radial, palmar));
    if (dot(radial, sub(M1.centre, M2.centre)) < 0) radial = mul(radial, -1);
  } else {
    palmar = unit(perpTo(sub(trapC, M1.centre), distal));
    radial = unit(cross(palmar, distal));
  }
  // handedness: right hand has (distal x radial) . palmar < 0 in a right-handed world frame?
  // distal x radial points dorsal for a right hand and palmar for a left hand (palm facing the viewer).
  const side = !M2 ? null : dot(cross(distal, radial), palmar) > 0 ? 'L' : 'R'; // without the hand's own axes it would be a guess
  const out = {
    ok: true, warnings, contacts, side,
    ids: { m1: m1.b.label, trapezium: trap.label, m2: m2 ? m2.b.label : null, m3: m3 ? m3.b.label : null, trapezoid: trapezoid ? trapezoid.label : null, scaphoid: scaphoid ? scaphoid.label : null },
    M1, M2, frame: { distal, palmar, radial },
    trapezium: { centre: trapC, volumeMm3: trap.volumeMm3, pts: null },
    candidates: cands.map((c) => ({ label: c.b.label, score: c.m1score, length: c.b.extents[0] })),
  };
  // Proportions of a thumb: adult M1 ~40-55 mm and ~0.65-0.80 of M2. A first metatarsal (foot) is ~65-75 mm and about as
  // long as the second. A user-chosen M1 is trusted (warning only).
  const ratio = M2 ? M1.length / M2.length : null;
  const odd = M1.length > HAND_LIMITS.m1MaxMm || (ratio != null && ratio > HAND_LIMITS.m1m2MaxRatio);
  if (odd) {
    const msg = `The bone taken as the thumb metacarpal is ${M1.length.toFixed(0)} mm long${ratio != null ? ` (${ratio.toFixed(2)} of the second metacarpal)` : ''}: unlike a thumb (40-55 mm, 0.65-0.80 of M2). Is this a hand CT? Click the thumb metacarpal to choose it yourself.`;
    const pointed = hint && m1.hintMm != null && (M1.length <= HAND_LIMITS.m1MaxMm || (m1.hintMm < 6 && M1.length <= 78));
    if (!opts.m1Label && !pointed) return { ok: false, warnings: [...warnings, msg], contacts, ids: out.ids };
    out.warnings.push(msg);
  }
  // A trapezium meets the scaphoid or the trapezoid. When neither is found next to it, the "thumb" found is most
  // likely a finger ray (a fused or operated thumb is missed and a phalanx taken instead): ask rather than plan.
  if (!opts.m1Label && !opts.trapLabel && !out.ids.trapezoid && !out.ids.scaphoid) {
    const msg = 'The bone taken as the trapezium touches neither the scaphoid nor the trapezoid, so the thumb was probably not recognised (a fused CMC1, previous surgery or an unusual position?). Click the thumb metacarpal and the trapezium to identify them' + (opts.fusion ? '.' : ', or plan a fusion takedown if the joint is fused.');
    return { ok: false, warnings: [...warnings, msg], contacts, ids: out.ids };
  }
  if (!opts.m1Label && !opts.trapLabel && M1.length < HAND_LIMITS.m1MinMm) {
    const msg = `The bone taken as the thumb metacarpal is only ${M1.length.toFixed(0)} mm long (adult thumb metacarpal 40-55 mm): probably a phalanx. Click the thumb metacarpal to choose it yourself.`;
    return { ok: false, warnings: [...warnings, msg], contacts, ids: out.ids };
  }
  return out;
}

/** Outward surface points and normals of one label (normals from the gradient of a box-blurred mask). */
export function surfaceNormals(seg, label, rMm = 2.5) {
  const { labels, grid } = seg, [nx, ny] = grid.dims, r = Math.max(2, Math.round(rMm / grid.voxel));
  const bb = labelBox(labels, grid.dims, label, r + 1);
  if (!bb) return { pts: [], nrm: [] };
  const [x0, y0, z0, x1, y1, z1] = bb, X = x1 - x0 + 1, Y = y1 - y0 + 1, Z = z1 - z0 + 1;
  const mask = new Uint8Array(X * Y * Z);
  for (let z = 0; z < Z; z++) for (let y = 0; y < Y; y++) { const row = nx * ((y + y0) + ny * (z + z0)) + x0, o = X * (y + Y * z); for (let x = 0; x < X; x++) if (labels[row + x] === label) mask[o + x] = 1; }
  let m = Float32Array.from(mask);
  const blur = (a, n, stride) => { // sliding box sum of radius r along one axis
    const o = new Float32Array(a.length);
    for (let base = 0; base < a.length; base++) {
      if (Math.floor(base / stride) % n !== 0) continue;
      let acc = 0;
      for (let i = 0; i <= r && i < n; i++) acc += a[base + i * stride];
      for (let i = 0; i < n; i++) { o[base + i * stride] = acc; if (i + r + 1 < n) acc += a[base + (i + r + 1) * stride]; if (i - r >= 0) acc -= a[base + (i - r) * stride]; }
    }
    return o;
  };
  m = blur(m, X, 1); m = blur(m, Y, X); m = blur(m, Z, X * Y);
  const pts = [], nrm = [], XY = X * Y;
  for (let z = 1; z < Z - 1; z++) for (let y = 1; y < Y - 1; y++) for (let x = 1; x < X - 1; x++) {
    const i = x + X * (y + Y * z);
    if (!mask[i] || (mask[i - 1] && mask[i + 1] && mask[i - X] && mask[i + X] && mask[i - XY] && mask[i + XY])) continue;
    const gx = m[i + 1] - m[i - 1], gy = m[i + X] - m[i - X], gz = m[i + XY] - m[i - XY];
    const g = [0, 1, 2].map((k) => -(grid.stepX[k] * gx + grid.stepY[k] * gy + grid.stepZ[k] * gz));
    if (!len(g)) continue;
    pts.push(indexToWorld(grid, x + x0, y + y0, z + z0)); nrm.push(unit(g));
  }
  return { pts, nrm };
}

/** The PAST estimated from the trapezium alone (no scaphoid): the surface facing away from the distal facet, minus
 * surface facing M1, M2 or the trapezoid; mean outward normal in a 30° cone, re-centred twice, then a flat facet fitted
 * there if it agrees within 15°. Brown carpal database (35 wrists, true labels): 5.7° mean, 19° max from the mesh PAST,
 * vs 13° / 34° for taking the distal facet normal. Returns { c, n (into the trapezium, like a found PAST), radius, estimated }. */
export function pastFromShape(seg, id, dast, { coneDeg = 30, refine = 1.5, recenter = 2 } = {}) {
  const { labels, grid } = seg, [nx, ny] = grid.dims, cosMin = Math.cos(coneDeg / DEG);
  let { pts, nrm } = surfaceNormals(seg, id.ids.trapezium);
  const nb = new Set([id.ids.m1, id.ids.m2, id.ids.trapezoid].filter(Boolean));
  const faces = (p, n) => {
    for (const k of [0.7, 1.4, 2.1, 2.8]) {
      const q = worldToIndex(grid, add(p, mul(n, k))).map(Math.round);
      if (q.some((v, j) => v < 0 || v >= grid.dims[j])) continue;
      if (nb.has(labels[q[0] + nx * (q[1] + ny * q[2])])) return true;
    }
    return false;
  };
  const keep = pts.map((p, i) => !faces(p, nrm[i]));
  pts = pts.filter((_, i) => keep[i]); nrm = nrm.filter((_, i) => keep[i]);
  let ax = mul(unit(dast.n), -1), sel = []; // dast.n points toward M1
  for (let k = 0; k <= recenter; k++) {
    const s = [0, 0, 0]; sel = [];
    for (let i = 0; i < pts.length; i++) if (dot(nrm[i], ax) > cosMin) { sel.push(pts[i]); s[0] += nrm[i][0]; s[1] += nrm[i][1]; s[2] += nrm[i][2]; }
    if (sel.length < 12) return null;
    ax = unit(s);
  }
  let c = mul(sel.reduce((a, p) => add(a, p), [0, 0, 0]), 1 / sel.length), out = ax;
  let f = fitPlane(sel);
  for (let j = 0; j < 2; j++) { const s2 = sel.filter((p) => Math.abs(dot(sub(p, f.c), f.n)) < refine); if (s2.length < 12) break; f = fitPlane(s2); }
  const fn = dot(f.n, ax) > 0 ? f.n : mul(f.n, -1);
  if (dot(fn, ax) > Math.cos(15 / DEG)) { out = fn; c = f.c; }
  let radius = 0;
  for (const p of sel) radius = Math.max(radius, len(perpTo(sub(p, c), out)));
  return { c, n: mul(out, -1), n0: sel.length, radius: Math.min(radius, 8), estimated: true };
}

export const HAND_LIMITS = { m1MaxMm: 62, m1m2MaxRatio: 0.92, m1MinMm: 33 };

const PIECE_CONTACT_MM = 18; // two metacarpals touch over ~10 mm at their bases; longer contact along the shaft = one bone split in two
export const SURFACE_LIMITS = { angleDeg: 38, heightMm: 7, tallMm: 15.5 };

/** Articular surfaces and derived trapezium measures. fusion: the distal face is a saw cut, so the two are not compared. */
export function articularAnatomy(seg, id, { fusion = false } = {}) {
  const { labels, grid } = seg;
  const r = { warnings: [] };
  const plane = (pts, towardPt) => {
    if (pts.length < 12) return null;
    const f = fitPlane(pts);
    let n = f.n;
    if (towardPt && dot(sub(towardPt, f.c), n) < 0) n = mul(n, -1);
    let ext = 0;
    for (const p of pts) ext = Math.max(ext, len(perpTo(sub(p, f.c), n)));
    return { c: f.c, n, n0: pts.length, radius: ext, axes: f.axes, pts };
  };
  const { m1, trapezium: tr, m2, trapezoid: tz, scaphoid: sc } = id.ids;
  // distal articular surface of the trapezium (facing M1) and the M1 base surface
  r.dast = plane(facingSurface(labels, grid, tr, m1, 2.2), id.M1.centre);
  r.m1base = plane(facingSurface(labels, grid, m1, tr, 2.2), id.trapezium.centre);
  if (!r.dast) r.warnings.push('Trapezio-metacarpal articular surface not found.');
  r.past = sc ? plane(facingSurface(labels, grid, tr, sc, 2.2), r.dast ? r.dast.c : id.M1.centre) : null; // normal points distally (into trapezium)
  if (r.past) r.past.n = mul(r.past.n, 1); // n points from the scaphoid facet into the trapezium (toward DAST)
  if (!r.past && r.dast) {
    // no scaphoid (out of the scan, merged, unrecognised): estimate the PAST from the trapezium's own shape
    const e = pastFromShape(seg, id, r.dast);
    if (e) {
      r.past = e;
      r.warnings.push('Scaphoid not identified: the proximal articular surface (PAST) was estimated from the shape of the trapezium (on 35 public wrists about 6° from the true surface on average, up to 19°). Check the cup tilt against the scaphoid on the scan.');
    }
  }
  if (!r.past) r.warnings.push('Scaphotrapezial (proximal) articular surface not found; cup orientation falls back to the trapezium facet normal.');
  // do the two surfaces make sense together? On 38 public wrists they differ by 2-32° and lie 8-14 mm apart. Outside that
  // the trapezium is probably cut wrongly (stuck to, or missing a part shared with, a neighbour): say so, do not just plan
  if (r.dast && r.past && !fusion) {
    const t = angle(r.dast.n, r.past.n); r.pastDastDeg = Math.min(t, 180 - t);
    r.trapHeightMm = Math.abs(dot(sub(r.dast.c, r.past.c), r.past.n));
    if (r.pastDastDeg > SURFACE_LIMITS.angleDeg) r.warnings.push(`The distal and proximal surfaces of the trapezium differ by ${r.pastDastDeg.toFixed(0)}° (usually 2-32°): the trapezium may be outlined wrongly. Check it, and the cup direction, on the sections before using this plan.`);
    if (r.trapHeightMm > SURFACE_LIMITS.tallMm) r.warnings.push(`The trapezium measures ${r.trapHeightMm.toFixed(0)} mm between its joint surfaces (usually 8-14 mm): the proximal surface may have been taken from the wrong bone. Check the cup direction on the sections before using this plan.`);
    if (r.trapHeightMm < SURFACE_LIMITS.heightMm) r.warnings.push(`The trapezium measures only ${r.trapHeightMm.toFixed(0)} mm between its joint surfaces: part of it may be missing from the outline, or it is badly worn. Check it on the sections before using this plan.`);
  }
  r.trast = tz ? plane(facingSurface(labels, grid, tr, tz, 2.2), null) : null;
  r.m2facet = m2 ? plane(facingSurface(labels, grid, tr, m2, 2.2), null) : null;
  // trapezium dimensions along the frame
  const tp = labelPoints(labels, grid, tr);
  id.trapezium.pts = tp;
  const span = (dir) => { let lo = Infinity, hi = -Infinity; for (const p of tp) { const d = dot(p, dir); if (d < lo) lo = d; if (d > hi) hi = d; } return hi - lo; };
  r.trapeziumSize = { distal: span(id.frame.distal), radial: span(id.frame.radial), palmar: span(id.frame.palmar) };
  // TRAST angle (Van Royen 2024): how far the trapezoid facet leans in under a cup that stands on the PAST, i.e. its slope
  // from the PAST normal; positive when the trapezium tapers towards the scaphoid (the paper: mean 33°, risk from 35°)
  if (r.trast && r.past) {
    const tzb = seg.bones.find((b) => b.label === tz), out = dot(r.trast.n, sub(tzb.centroid, r.trast.c)) < 0 ? -1 : 1; // outwards = towards the trapezoid
    const ref = r.dast ? r.dast.c : id.trapezium.centroid, prox = dot(r.past.n, sub(r.past.c, ref)) < 0 ? -1 : 1; // towards the scaphoid
    r.trastAngle = 90 - angle(r.trast.n.map((v) => v * out), r.past.n.map((v) => v * prox));
  }
  if (r.m2facet) r.m2facetMm = 2 * r.m2facet.radius;
  // joint space and subluxation at the CMC: gap between facing surfaces; M1 base centre offset in the facet plane
  if (r.dast && r.m1base) {
    const n = r.dast.n;
    r.jointGapMm = Math.max(0, dot(sub(r.m1base.c, r.dast.c), n));
    const off = perpTo(sub(r.m1base.c, r.dast.c), n);
    r.subluxationMm = len(off);
    r.subluxationDir = { radial: dot(off, id.frame.radial), palmar: dot(off, id.frame.palmar) };
    r.subluxationPct = (100 * r.subluxationMm) / Math.max(8, 2 * r.m1base.radius);
  }
  return r;
}

export { DEG };

/** Trilinear HU and nearest label at a world point. */
export function sampler(seg) {
  const { grid, labels } = seg;
  const hu = grid.hu, [nx, ny, nz] = grid.dims, plane = nx * ny;
  return {
    hu(p) {
      const [fi, fj, fk] = worldToIndex(grid, p);
      const i = Math.floor(fi), j = Math.floor(fj), k = Math.floor(fk);
      if (i < 0 || j < 0 || k < 0 || i >= nx - 1 || j >= ny - 1 || k >= nz - 1) return -1000;
      const a = fi - i, b = fj - j, c = fk - k, v = i + nx * j + plane * k;
      const l00 = hu[v] * (1 - a) + hu[v + 1] * a, l10 = hu[v + nx] * (1 - a) + hu[v + nx + 1] * a;
      const l01 = hu[v + plane] * (1 - a) + hu[v + plane + 1] * a, l11 = hu[v + plane + nx] * (1 - a) + hu[v + plane + nx + 1] * a;
      return (l00 * (1 - b) + l10 * b) * (1 - c) + (l01 * (1 - b) + l11 * b) * c;
    },
    label(p) {
      const [fi, fj, fk] = worldToIndex(grid, p);
      const i = Math.round(fi), j = Math.round(fj), k = Math.round(fk);
      if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) return 0;
      return labels[i + nx * j + plane * k];
    },
  };
}

/**
 * M1 cross-sections perpendicular to the shaft axis, from the base (t = 0) distally every `step` mm.
 * For each: outer bone widths and endosteal (canal) widths along the bone's own radio-ulnar (`wDir`, wide) and
 * dorso-palmar (`dDir`, palmar positive) axes, and the canal centre. The canal is the low-density core of the section:
 * bone pixels below `cortHU` connected to the centre.
 */
const METAL_HU = 2600; // as segment.js metalHU

export function canalProfile(seg, id, { to = 40, step = 1, res = 0.25, R = 9, bone = 'm1', method = 'rays' } = {}) {
  const LB = bone === 'm2' ? id.M2 : id.M1;
  if (!LB) return null;
  const S = sampler(seg), m1 = id.ids[bone], ax = LB.axis;
  // bone frame from the mid-shaft section: wide axis = radio-ulnar
  const L = LB.length;
  id = { ...id, M1: LB }; // below, "M1" is the bone being profiled
  const mid = [];
  for (let t = 0.35 * L; t <= 0.65 * L; t += 1.5) {
    const c = add(id.M1.base, mul(ax, t));
    const u0 = unit(anyPerpTo(ax)), v0 = cross(ax, u0);
    for (let a = -R; a <= R; a += 0.5) for (let b = -R; b <= R; b += 0.5) {
      const p = add(c, add(mul(u0, a), mul(v0, b)));
      if (S.label(p) === m1) mid.push(perpTo(sub(p, c), ax));
    }
  }
  const pc = pca3(mid.length > 10 ? mid : [[1, 0, 0], [-1, 0, 0], [0, 1, 0]]);
  let wDir = unit(perpTo(pc.vecs[0], ax));
  let dDir = unit(cross(ax, wDir));
  // palmar side of the thumb metacarpal faces the second metacarpal / palm
  const toPalm = bone === 'm1' && id.M2 ? sub(id.M2.centre, id.M1.centre) : id.frame.palmar;
  if (dot(dDir, toPalm) < 0) dDir = mul(dDir, -1);
  if (dot(cross(dDir, ax), wDir) < 0) wDir = mul(wDir, -1); // right-handed (w, d, axis)
  // cortical threshold from the shaft: HU of the densest 30% of the bone pixels at mid-shaft
  const hs = [];
  for (let t = 0.4 * L; t <= 0.6 * L; t += 2) {
    const c = add(id.M1.base, mul(ax, t));
    for (let a = -R; a <= R; a += 0.5) for (let b = -R; b <= R; b += 0.5) {
      const p = add(c, add(mul(wDir, a), mul(dDir, b)));
      if (S.label(p) === m1) hs.push(S.hu(p));
    }
  }
  hs.sort((x, y) => x - y);
  const cortPeak = hs.length ? hs[Math.floor(0.85 * hs.length)] : 1200;
  const cancel = hs.length ? hs[Math.floor(0.15 * hs.length)] : 300;
  const cortHU = cancel + 0.5 * (cortPeak - cancel);
  const n = Math.round((2 * R) / res) + 1, out = [];
  let cen = [0, 0];
  for (let t = 0; t <= Math.min(to, L - 3); t += step) {
    const c = add(add(id.M1.base, mul(ax, t)), add(mul(wDir, cen[0]), mul(dDir, cen[1])));
    const bone = new Uint8Array(n * n), soft = new Uint8Array(n * n), hu = new Float32Array(n * n), raw = new Float32Array(n * n);
    let metal = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const p = add(c, add(mul(wDir, -R + i * res), mul(dDir, -R + j * res)));
      raw[i + n * j] = S.hu(p);
      if (Math.hypot(-R + i * res - cen[0], -R + j * res - cen[1]) < 5 && raw[i + n * j] >= METAL_HU) metal++;
      if (S.label(p) !== m1) continue;
      bone[i + n * j] = 1;
      hu[i + n * j] = S.hu(p);
    }
    // marrow the segmentation left out (a hollow cortical tube, e.g. a sclerotic or disused metacarpal): fill the
    // holes of the section so the canal is the whole space inside the cortex
    {
      const out = new Uint8Array(n * n), st = [];
      for (let k = 0; k < n; k++) for (const q of [k, k + n * (n - 1), n * k, n - 1 + n * k]) if (!bone[q] && !out[q]) { out[q] = 1; st.push(q); }
      while (st.length) {
        const q = st.pop(), qi = q % n, qj = (q / n) | 0;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const a = qi + di, b2 = qj + dj;
          if (a < 0 || b2 < 0 || a >= n || b2 >= n) continue;
          const r = a + n * b2;
          if (!bone[r] && !out[r]) { out[r] = 1; st.push(r); }
        }
      }
      for (let q = 0; q < n * n; q++) if (!bone[q] && !out[q]) { bone[q] = 1; hu[q] = -1000; }
    }
    for (let q = 0; q < n * n; q++) if (bone[q] && hu[q] < cortHU) soft[q] = 1;
    // outer: component of bone at the centre; canal: soft region connected to the centre-most soft pixel
    const comp = (mask) => {
      const h = n >> 1;
      let seed = -1, bd = Infinity;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (mask[i + n * j]) { const d = (i - h) ** 2 + (j - h) ** 2; if (d < bd) { bd = d; seed = i + n * j; } }
      const m = new Uint8Array(n * n);
      if (seed < 0 || bd > (4 / res) ** 2) return null;
      const st = [seed]; m[seed] = 1;
      while (st.length) {
        const q = st.pop(), qi = q % n, qj = (q / n) | 0;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const a = qi + di, b = qj + dj;
          if (a < 0 || b < 0 || a >= n || b >= n) continue;
          const r = a + n * b;
          if (mask[r] && !m[r]) { m[r] = 1; st.push(r); }
        }
      }
      return m;
    };
    const ob = comp(bone);
    if (!ob) { out.push({ t, ok: false }); continue; }
    const cn = comp(soft);
    const meas = (m) => {
      let sx = 0, sy = 0, k = 0, i0 = n, i1 = -1, j0 = n, j1 = -1;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (m[i + n * j]) { sx += i; sy += j; k++; }
      if (!k) return null;
      const ci = Math.round(sx / k), cj = Math.round(sy / k);
      for (let i = 0; i < n; i++) if (m[i + n * cj]) { i0 = Math.min(i0, i); i1 = Math.max(i1, i); }
      for (let j = 0; j < n; j++) if (m[ci + n * j]) { j0 = Math.min(j0, j); j1 = Math.max(j1, j); }
      return { w: (i1 - i0 + 1) * res, d: (j1 - j0 + 1) * res, area: k * res * res, c: [-R + (sx / k) * res, -R + (sy / k) * res], mid: [-R + ((i0 + i1) / 2) * res, -R + ((j0 + j1) / 2) * res] };
    };
    const o = meas(ob), cm0 = cn ? meas(cn) : null;
    // the canal cannot leak outside the outer bone: a soft region larger than 90% of the section is a cortex gap
    const canalT = cm0 && cm0.area < 0.9 * o.area ? cm0 : null;
    // endosteal / periosteal edges found along rays at the half-maximum of the local cortical peak (independent of a
    // global threshold, which misses thin or porotic cortex and the metaphysis); the threshold canal is the fallback
    const rays = method === 'rays' && !(metal >= 4) ? cortexRays(raw, ob, n, res, R, o.c) : null;
    const canal = rays && rays.canal ? rays.canal : canalT;
    // centre: of the outer bone; canalCentre: midway between the endosteal walls (where a centred stem sits)
    const canalCentre = canal ? add(c, add(mul(wDir, canal.mid[0]), mul(dDir, canal.mid[1]))) : null;
    out.push({ t, ok: true, outer: o, canal, canalT, cortex: rays && rays.cortex, centre: add(c, add(mul(wDir, o.c[0]), mul(dDir, o.c[1]))), canalCentre, metal: metal >= 4 });
    cen = [cen[0] + o.c[0], cen[1] + o.c[1]];
  }
  // a screw across the canal (post-fixation scans) narrows the measured canal where the track will be empty once the
  // hardware is out: such sections take the canal of the nearest section free of metal
  const clean = out.filter((x) => x.ok && !x.metal && x.canal);
  for (const x of out) {
    if (!x.ok || !x.metal || !clean.length) continue;
    let b = clean[0];
    for (const q of clean) if (Math.abs(q.t - x.t) < Math.abs(b.t - x.t)) b = q;
    if (Math.abs(b.t - x.t) <= 6) { x.canalMeasured = x.canal; x.canal = b.canal && { ...b.canal }; }
  }
  return { wDir, dDir, cortHU, cortPeak, cancel, sections: out };
}

/**
 * Cortex of one cross-section along 72 rays from the bone's centre. Per ray: the cortical peak near the outer surface,
 * the marrow level inside it and the soft tissue outside; the endosteal edge is where the profile falls to halfway
 * between marrow and peak going inward, the periosteal edge halfway between peak and soft tissue going outward.
 * raw: HU image (n x n, res mm/px, centred, half-width R mm); mask: the bone (outer) mask; c0: its centre (mm).
 * Returns { canal: { w, d, area, c, mid } like the threshold canal, cortex: { thick (median mm), thickW: [ulnar, radial]
 * -side mean along the wide axis, peak, marrow, rays } } or null when too few rays show a cortex.
 */
export function cortexRays(raw, mask, n, res, R, c0, { nRays = 72 } = {}) {
  const at = (x, y) => { // bilinear, x/y in mm from the image centre
    const fi = (x + R) / res, fj = (y + R) / res, i = Math.floor(fi), j = Math.floor(fj);
    if (i < 0 || j < 0 || i >= n - 1 || j >= n - 1) return -1000;
    const a = fi - i, b = fj - j, q = i + n * j;
    return (1 - a) * (1 - b) * raw[q] + a * (1 - b) * raw[q + 1] + (1 - a) * b * raw[q + n] + a * b * raw[q + n + 1];
  };
  const dr = 0.1, pts = [], thick = [], peaks = [], marrows = [];
  let good = 0;
  for (let k = 0; k < nRays; k++) {
    const th = (2 * Math.PI * k) / nRays, ux = Math.cos(th), uy = Math.sin(th);
    // the HU profile from the centre outward; the label is not used (a bone the segmentation split or left hollow
    // still has its cortex in the image): the cortex is the first rise of >= 300 HU above the lowest value so far
    const m = Math.round(R / dr) + 1, h = new Float32Array(m);
    for (let q = 0; q < m; q++) h[q] = at(c0[0] + ux * q * dr, c0[1] + uy * q * dr);
    let lo = Infinity, qa = -1;
    for (let q = 0; q < m; q++) { if (h[q] < lo) lo = h[q]; if (h[q] >= lo + 300) { qa = q; break; } }
    if (qa < 0) { if (globalThis.__rayDbg) globalThis.__rayDbg.push({ k, fail: 'no rise' }); pts.push(null); continue; }
    // the run of cortex: up to where the profile falls back below halfway between its peak and the inside level
    let qp = qa, hp = h[qa], q = qa;
    for (; q < m; q++) { if (h[q] > hp) { hp = h[q]; qp = q; } if (h[q] < (hp + lo) / 2 && q > qp) break; }
    if (q >= m - 1) { if (globalThis.__rayDbg) globalThis.__rayDbg.push({ k, fail: 'no exit' }); pts.push(null); continue; }
    // marrow: median inside (1 mm short of the rise), else the lowest value; soft tissue: just outside the run
    const inner = [];
    for (let r = 0; r <= qa - Math.round(1 / dr); r++) inner.push(h[r]);
    let hm = lo;
    if (inner.length >= 5) { inner.sort((a, b) => a - b); hm = inner[inner.length >> 1]; }
    const outer = [];
    for (let r = q + Math.round(0.5 / dr); r < Math.min(m, q + Math.round(1.5 / dr)); r++) outer.push(h[r]);
    outer.sort((a, b) => a - b);
    const hs = outer.length ? outer[outer.length >> 1] : lo;
    if (globalThis.__rayDbg) globalThis.__rayDbg.push({ k, qa: +(qa * dr).toFixed(1), qp: +(qp * dr).toFixed(1), q: +(q * dr).toFixed(1), hp: Math.round(hp), hm: Math.round(hm), hs: Math.round(hs) });
    if (!(hp - hm > 150 && hp - hs > 300)) { pts.push(null); continue; } // no clear cortex on this ray
    const te = (hm + hp) / 2, tp = (hp + hs) / 2;
    let re = 0;
    for (let r = qp; r > 0; r--) if (h[r - 1] < te) { re = (r - 1 + (te - h[r - 1]) / (h[r] - h[r - 1])) * dr; break; }
    let rp = q * dr;
    for (let r = qp; r < m - 1; r++) if (h[r + 1] < tp) { rp = (r + (h[r] - tp) / (h[r] - h[r + 1])) * dr; break; }
    good++;
    pts.push([c0[0] + ux * re, c0[1] + uy * re]);
    thick.push({ ux, t: rp - re });
    peaks.push(hp); marrows.push(hm);
  }
  if (good < 0.7 * nRays) return null;
  // canal: the polygon of endosteal points (rays without a cortex take the mean of their neighbours' radii)
  const P = pts.map((p, k) => p || (() => { const a = pts[(k + nRays - 1) % nRays], b = pts[(k + 1) % nRays]; return a && b ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : null; })()).filter(Boolean);
  let area = 0, cx = 0, cy = 0;
  for (let k = 0; k < P.length; k++) { const a = P[k], b = P[(k + 1) % P.length], cr = a[0] * b[1] - b[0] * a[1]; area += cr; cx += (a[0] + b[0]) * cr; cy += (a[1] + b[1]) * cr; }
  area /= 2;
  const med = (a) => { const b = [...a].sort((x, y) => x - y); return b[b.length >> 1]; };
  if (Math.abs(area) < 0.5) return { canal: null, cortex: { thick: med(thick.map((x) => x.t)), peak: med(peaks), marrow: med(marrows), rays: good } };
  cx /= 6 * area; cy /= 6 * area; area = Math.abs(area);
  const xs = P.map((p) => p[0]), ys = P.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const side = (s) => { const t = thick.filter((x) => s * x.ux > 0.94).map((x) => x.t); return t.length ? t.reduce((a, b) => a + b, 0) / t.length : null; };
  return {
    canal: { w: x1 - x0, d: y1 - y0, area, c: [cx, cy], mid: [(x0 + x1) / 2, (y0 + y1) / 2], rays: true },
    cortex: { thick: med(thick.map((x) => x.t)), thickW: [side(-1), side(1)], peak: med(peaks), marrow: med(marrows), rays: good },
  };
}

function anyPerpTo(n) { return Math.abs(n[0]) < 0.9 ? cross(n, [1, 0, 0]) : cross(n, [0, 1, 0]); }

/**
 * Solid crop of one bone: the label closed by `closeVox` voxels (cube) and with every cavity not reachable from the crop
 * border filled. Osteopenic cancellous bone falls below the bone threshold and leaves holes in the label; implants
 * are judged against the solid bone.
 */
/** Bounding boxes of all labels in one pass: Map label -> [x0,y0,z0,x1,y1,z1]. Cached on the seg object. */
const BOXES = new WeakMap();
/** Bounding boxes [x0,y0,z0,x1,y1,z1] (voxels) of every label of a labels array, cached per array. A box may be set by
 * whoever makes a labels array (setBoxes) when it is known: a superset of the true box is fine. */
export function boxesFor(labels, dims) {
  let m = BOXES.get(labels);
  if (m) return m;
  m = scanBoxes(labels, dims);
  BOXES.set(labels, m);
  return m;
}
export function setBoxes(labels, m) { BOXES.set(labels, m); }
/** After labels were changed in place (a label grew): forget their boxes. */
export function invalidateBoxes(labels) { BOXES.delete(labels); }
/** The box of one label grown by r voxels and clipped to the grid, or null. */
export function labelBox(labels, dims, label, r = 0) {
  const b = boxesFor(labels, dims).get(label);
  if (!b) return null;
  return [Math.max(0, b[0] - r), Math.max(0, b[1] - r), Math.max(0, b[2] - r), Math.min(dims[0] - 1, b[3] + r), Math.min(dims[1] - 1, b[4] + r), Math.min(dims[2] - 1, b[5] + r)];
}
export function labelBoxes(seg) {
  if (seg._boxes && seg._boxesFor === seg.labels) return seg._boxes;
  seg._boxes = boxesFor(seg.labels, seg.grid.dims); seg._boxesFor = seg.labels;
  return seg._boxes;
}
function scanBoxes(labels, dims) {
  const [nx, ny, nz] = dims;
  let maxL = 0;
  for (let v = 0; v < labels.length; v++) if (labels[v] > maxL) maxL = labels[v];
  const B = new Int32Array(6 * (maxL + 1));
  for (let l = 0; l <= maxL; l++) { B[6 * l] = B[6 * l + 1] = B[6 * l + 2] = 1 << 30; B[6 * l + 3] = B[6 * l + 4] = B[6 * l + 5] = -1; }
  for (let z = 0, v = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, v++) {
    const l = labels[v];
    if (l <= 0) continue;
    const k = 6 * l;
    if (x < B[k]) B[k] = x; if (x > B[k + 3]) B[k + 3] = x;
    if (y < B[k + 1]) B[k + 1] = y; if (y > B[k + 4]) B[k + 4] = y;
    if (z < B[k + 2]) B[k + 2] = z; if (z > B[k + 5]) B[k + 5] = z;
  }
  const m = new Map();
  for (let l = 1; l <= maxL; l++) if (B[6 * l + 3] >= 0) m.set(l, Array.from(B.subarray(6 * l, 6 * l + 6)));
  return m;
}

export function solidBone(seg, label, { marginVox = 6, closeVox = 3, tubeMm = 0 } = {}) {
  const { labels, grid } = seg;
  const [nx, ny, nz] = grid.dims, plane = nx * ny;
  const bb = labelBoxes(seg).get(label);
  if (!bb) return null;
  let [x0, y0, z0, x1, y1, z1] = bb;
  x0 = Math.max(0, x0 - marginVox); y0 = Math.max(0, y0 - marginVox); z0 = Math.max(0, z0 - marginVox);
  x1 = Math.min(nx - 1, x1 + marginVox); y1 = Math.min(ny - 1, y1 + marginVox); z1 = Math.min(nz - 1, z1 + marginVox);
  const cx = x1 - x0 + 1, cy = y1 - y0 + 1, cz = z1 - z0 + 1, cp = cx * cy, n = cp * cz;
  let m = new Uint8Array(n);
  for (let z = 0; z < cz; z++) for (let y = 0; y < cy; y++) for (let x = 0; x < cx; x++) m[x + cx * y + cp * z] = labels[x + x0 + nx * (y + y0) + plane * (z + z0)] === label ? 1 : 0;
  // separable cube dilation / erosion: a running count of set voxels in the window along one axis (outside the crop
  // counts as unset), so each pass costs the same whatever the radius
  const pass = (src, axis, r, dil) => {
    const out = new Uint8Array(n), st = axis === 0 ? 1 : axis === 1 ? cx : cp, L = [cx, cy, cz][axis];
    const [ua, ub] = axis === 0 ? [cy, cz] : axis === 1 ? [cx, cz] : [cx, cy];
    const [sa, sb] = axis === 0 ? [cx, cp] : axis === 1 ? [1, cp] : [1, cx];
    const full = 2 * r + 1;
    for (let b = 0; b < ub; b++) for (let a = 0; a < ua; a++) {
      const v0 = a * sa + b * sb;
      let cnt = 0;
      for (let q = 0; q <= Math.min(r, L - 1); q++) cnt += src[v0 + q * st];
      for (let c = 0; c < L; c++) {
        out[v0 + c * st] = dil ? (cnt > 0 ? 1 : 0) : (cnt === full ? 1 : 0);
        const qa = c + r + 1, qr = c - r;
        if (qa < L) cnt += src[v0 + qa * st];
        if (qr >= 0) cnt -= src[v0 + qr * st];
      }
    }
    return out;
  };
  const orig = m;
  if (closeVox > 0) {
    for (let a = 0; a < 3; a++) m = pass(m, a, closeVox, true);
    for (let a = 0; a < 3; a++) m = pass(m, a, closeVox, false);
    // closing must not bridge into a neighbouring bone
    for (let z = 0; z < cz; z++) for (let y = 0; y < cy; y++) for (let x = 0; x < cx; x++) {
      const v = x + cx * y + cp * z;
      if (m[v] && !orig[v]) { const l = labels[x + x0 + nx * (y + y0) + plane * (z + z0)]; if (l > 0 && l !== label) m[v] = 0; }
    }
  }
  // fill cavities: background reachable from the crop border stays background
  const reach = new Uint8Array(n), st = [];
  for (let z = 0; z < cz; z++) for (let y = 0; y < cy; y++) for (let x = 0; x < cx; x++) {
    if (x && y && z && x < cx - 1 && y < cy - 1 && z < cz - 1) continue;
    const v = x + cx * y + cp * z;
    if (!m[v] && !reach[v]) { reach[v] = 1; st.push(v); }
  }
  while (st.length) {
    const v = st.pop(), x = v % cx, y = ((v / cx) | 0) % cy, z = (v / cp) | 0;
    if (x > 0 && !m[v - 1] && !reach[v - 1]) { reach[v - 1] = 1; st.push(v - 1); }
    if (x < cx - 1 && !m[v + 1] && !reach[v + 1]) { reach[v + 1] = 1; st.push(v + 1); }
    if (y > 0 && !m[v - cx] && !reach[v - cx]) { reach[v - cx] = 1; st.push(v - cx); }
    if (y < cy - 1 && !m[v + cx] && !reach[v + cx]) { reach[v + cx] = 1; st.push(v + cx); }
    if (z > 0 && !m[v - cp] && !reach[v - cp]) { reach[v - cp] = 1; st.push(v - cp); }
    if (z < cz - 1 && !m[v + cp] && !reach[v + cp]) { reach[v + cp] = 1; st.push(v + cp); }
  }
  for (let v = 0; v < n; v++) if (!reach[v]) m[v] = 1;
  // tubeMm (long bones only): a hollow tube open at an end (a metacarpal cut across, or a canal the segmentation left
  // out) has no closed cavity, and a thin cortex has gaps. Close the shell by tubeMm, then fill the holes enclosed
  // within single slices along each grid axis; only those holes (the canal) are added, not the closing itself.
  if (tubeMm > 0) {
    const rc = Math.max(1, Math.round(tubeMm / grid.voxel));
    let mc = m;
    for (let a = 0; a < 3; a++) mc = pass(mc, a, rc, true);
    for (let a = 0; a < 3; a++) mc = pass(mc, a, rc, false);
    const add2 = new Uint8Array(n);
    for (let ax = 0; ax < 3; ax++) {
      const dimsA = [cx, cy, cz], strides = [1, cx, cp];
      const u = (ax + 1) % 3, w = (ax + 2) % 3, nu = dimsA[u], nw = dimsA[w], su = strides[u], sw = strides[w];
      const out = new Uint8Array(nu * nw), stk = [];
      for (let s = 0; s < dimsA[ax]; s++) {
        const base = s * strides[ax];
        out.fill(0);
        const push = (a, b) => { const q = a + nu * b; if (!out[q] && !mc[base + a * su + b * sw]) { out[q] = 1; stk.push(q); } };
        for (let a = 0; a < nu; a++) { push(a, 0); push(a, nw - 1); }
        for (let b = 0; b < nw; b++) { push(0, b); push(nu - 1, b); }
        while (stk.length) {
          const q = stk.pop(), a = q % nu, b = (q / nu) | 0;
          if (a > 0) push(a - 1, b); if (a < nu - 1) push(a + 1, b); if (b > 0) push(a, b - 1); if (b < nw - 1) push(a, b + 1);
        }
        for (let b = 0; b < nw; b++) for (let a = 0; a < nu; a++) if (!out[a + nu * b]) { const v = base + a * su + b * sw; if (!mc[v]) add2[v] = 1; }
      }
    }
    for (let v = 0; v < n; v++) if (add2[v]) {
      // never into a neighbouring bone
      const x = v % cx, y = ((v / cx) | 0) % cy, z = (v / cp) | 0, l = labels[x + x0 + nx * (y + y0) + plane * (z + z0)];
      if (!(l > 0 && l !== label)) m[v] = 1;
    }
  }
  const inside = (p) => {
    const [fi, fj, fk] = worldToIndex(grid, p);
    const i = Math.round(fi) - x0, j = Math.round(fj) - y0, k = Math.round(fk) - z0;
    if (i < 0 || j < 0 || k < 0 || i >= cx || j >= cy || k >= cz) return false;
    return m[i + cx * j + cp * k] === 1;
  };
  return { label, o: [x0, y0, z0], dims: [cx, cy, cz], mask: m, inside };
}
