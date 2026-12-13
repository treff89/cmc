// CMC1 arthrodesis takedown.
//
// After a trapeziometacarpal fusion the thumb metacarpal (M1) and the trapezium are one bone. Converting it to an
// arthroplasty starts with an osteotomy through the old joint line; a second, parallel cut can take out a wafer of the
// fusion mass to make room for the implant without lengthening the thumb. Here the fused block is split along those
// planes into a "trapezium" piece (proximal) and an "M1" piece (distal); everything downstream (cup, stem, length,
// motion) then works on the two pieces as on a native joint, with the osteotomy faces as the joint surfaces.
//
// Osteotomy (saved in the plan as plan.fusion): { p: [x,y,z] a point of the proximal cut, n: unit normal pointing
// distally (toward the M1 head), gap: wafer thickness in mm (the distal cut is gap mm along n; 0 = a single cut) }.
import { labelPoints, labelBox, boxesFor, setBoxes } from './anatomy.js';
import { add, sub, mul, dot, unit, pca3, cross, rotAxis, mvec, RAD } from './vec.js';
import { indexToWorld, worldToIndex } from '../core/affine.js';

/**
 * Frame of the fused block: long axis from the trapezium end (wider) to the M1 head, its length, the
 * cross-sectional area every millimetre along it, and the M1 shaft axis (distal half, less pulled by the trapezium).
 */
export function blockFrame(seg, label) {
  const pts = labelPoints(seg.labels, seg.grid, label, 1);
  if (pts.length < 200) return null;
  const P = pca3(pts);
  const span = (ax) => { let t0 = Infinity, t1 = -Infinity; for (const p of pts) { const t = dot(sub(p, P.c), ax); if (t < t0) t0 = t; if (t > t1) t1 = t; } return [t0, t1]; };
  // the proximal end (trapezium + fusion mass) holds more bone than the M1 head end
  let ax = P.vecs[0];
  {
    const [t0, t1] = span(ax), q = (t1 - t0) / 4;
    let n0 = 0, n1 = 0;
    for (const p of pts) { const t = dot(sub(p, P.c), ax); if (t < t0 + q) n0++; else if (t > t1 - q) n1++; }
    if (n1 > n0) ax = mul(ax, -1);
  }
  // M1 shaft axis: the trapezium pulls the block's principal axis off the shaft, so refine it from the distal part
  let shaftAxis = ax;
  for (let it = 0; it < 3; it++) {
    const [t0, t1] = span(shaftAxis), L = t1 - t0;
    const shaft = pts.filter((p) => { const u = (dot(sub(p, P.c), shaftAxis) - t0) / L; return u > 0.55 && u < 0.85; });
    if (shaft.length < 100) break;
    const S = pca3(shaft);
    shaftAxis = unit(dot(S.vecs[0], shaftAxis) < 0 ? mul(S.vecs[0], -1) : S.vecs[0]);
  }
  // cross-section area every millimetre along the shaft axis, from the proximal end
  const [t0, t1] = span(shaftAxis), L = t1 - t0;
  const vox3 = seg.grid.voxel ** 3;
  const nb = Math.ceil(L) + 1, area = new Float64Array(nb), cen = Array.from({ length: nb }, () => [0, 0, 0]);
  for (const p of pts) {
    const k = Math.min(nb - 1, Math.max(0, Math.floor(dot(sub(p, P.c), shaftAxis) - t0)));
    area[k] += vox3; cen[k][0] += p[0]; cen[k][1] += p[1]; cen[k][2] += p[2];
  }
  for (let k = 0; k < nb; k++) { const c = area[k] / vox3; if (c) cen[k] = cen[k].map((x) => x / c); }
  const base = add(P.c, mul(shaftAxis, t0));
  return { label, c: P.c, axis: shaftAxis, shaftAxis, blockAxis: ax, base, length: L, area: Array.from(area), centres: cen, n: pts.length };
}

/**
 * Default osteotomy: the old joint line, estimated where the cross-section falls fastest between the widest part of
 * the proximal block (trapezium) and the M1 shaft, perpendicular to the M1 shaft. Returns { p, n, gap, tMm, why }.
 */
export function defaultOsteotomy(frame) {
  const A = frame.area, L = A.length;
  const sm = A.map((_, i) => { let s = 0, k = 0; for (let j = i - 1; j <= i + 1; j++) if (j >= 0 && j < L) { s += A[j]; k++; } return s / k; });
  let iMax = 0;
  for (let i = 0; i < Math.floor(0.45 * L); i++) if (sm[i] > sm[iMax]) iMax = i;
  let shaftMin = Infinity;
  for (let i = Math.floor(0.5 * L); i < Math.floor(0.85 * L); i++) shaftMin = Math.min(shaftMin, sm[i]);
  let best = -1, drop = 0;
  for (let i = iMax + 1; i < Math.floor(0.6 * L); i++) {
    const d = sm[i - 1] - sm[i + 1];
    if (sm[i] > 1.3 * shaftMin && d > drop) { drop = d; best = i; }
  }
  let t = best > 0 ? best + 0.5 : Math.min(L - 1, iMax + 6);
  const why = best > 0 ? 'where the cross-section narrows from the trapezium to the M1 base' : 'a fixed distance distal to the widest part of the block (no clear narrowing found)';
  const k = Math.round(Math.min(L - 1, Math.max(0, t)));
  const p = frame.centres[k] && frame.area[k] ? frame.centres[k] : add(frame.base, mul(frame.axis, t));
  return { p, n: frame.shaftAxis, gap: 0, tMm: t, why };
}

export const FUSION_RULES = {
  // default trapezium cut: turned this far from square-to-the-M1-shaft toward parallel with the PAST. On case 4 (M1
  // fused at 65° to the PAST): 0.3 left the cut 47° off the PAST (cup aim rule off), 0.5 gave the cup 4° from the PAST
  // with a 7.6 mm M1 squaring cut and no warnings, 0.65-0.8 cost 12 mm of M1 base for no better cup.
  cutPastWeight: 0.5,
};

/** Signed distance of point x from the proximal cut (positive distally). */
const sd = (o, x) => dot(sub(x, o.p), o.n);

/**
 * Split the fused block (label `block` in `labelsIn`) into the trapezium piece (new label `trapLabel`, proximal to the
 * cut) and the M1 piece (label `block`, distal to the wafer). Voxels in the wafer become background. Returns
 * { labels, waferVoxels, trapVoxels, m1Voxels } (labels: a new Int32Array).
 */
export function splitFused(labelsIn, grid, block, trapLabel, o) {
  const labels = new Int32Array(labelsIn);
  const [nx, ny] = grid.dims;
  const gap = Math.max(0, o.gap || 0);
  let wafer = 0, nt = 0, nm = 0;
  const wv = [];
  const bb = labelBox(labelsIn, grid.dims, block);
  if (!bb) return { labels, waferVoxels: 0, wafer: wv, trapVoxels: 0, m1Voxels: 0, box: null };
  // both pieces lie inside the block's box: the other labels keep theirs
  const boxes = new Map(boxesFor(labelsIn, grid.dims));
  const bt = [Infinity, Infinity, Infinity, -1, -1, -1], bm = [Infinity, Infinity, Infinity, -1, -1, -1];
  const grow = (q, x, y, z) => { if (x < q[0]) q[0] = x; if (y < q[1]) q[1] = y; if (z < q[2]) q[2] = z; if (x > q[3]) q[3] = x; if (y > q[4]) q[4] = y; if (z > q[5]) q[5] = z; };
  for (let z = bb[2]; z <= bb[5]; z++) for (let y = bb[1]; y <= bb[4]; y++) for (let x = bb[0], v = bb[0] + nx * (y + ny * z); x <= bb[3]; x++, v++) {
    if (labels[v] !== block) continue;
    const s = sd(o, indexToWorld(grid, x, y, z));
    if (s < 0) { labels[v] = trapLabel; nt++; grow(bt, x, y, z); } else if (s < gap) { labels[v] = 0; wafer++; wv.push(v); } else { nm++; grow(bm, x, y, z); }
  }
  if (nt) boxes.set(trapLabel, bt); else boxes.delete(trapLabel);
  if (nm) boxes.set(block, bm); else boxes.delete(block);
  setBoxes(labels, boxes);
  return { labels, waferVoxels: wafer, wafer: wv, trapVoxels: nt, m1Voxels: nm, box: bb };
}

/** Points of `label` within `mm` of the plane through p with normal n (a cut face). */
export function cutFace(labels, grid, label, p, n, mm = 1.0) {
  const out = [];
  const [nx, ny] = grid.dims;
  const bb = labelBox(labels, grid.dims, label);
  if (!bb) return out;
  for (let z = bb[2]; z <= bb[5]; z++) for (let y = bb[1]; y <= bb[4]; y++) for (let x = bb[0], v = bb[0] + nx * (y + ny * z); x <= bb[3]; x++, v++) {
    if (labels[v] !== label) continue;
    const q = indexToWorld(grid, x, y, z);
    if (Math.abs(dot(sub(q, p), n)) <= mm) out.push(q);
  }
  return out;
}

/** The two osteotomy faces as articular-surface records { c, n, radius, n0, pts } (n: trapezium face points distally). */
export function osteotomyFaces(labels, grid, ids, o) {
  const pd = add(o.p, mul(o.n, Math.max(0, o.gap || 0)));
  const face = (label, p, n) => {
    const pts = cutFace(labels, grid, label, p, n, Math.max(0.6, grid.voxel * 1.6));
    if (pts.length < 12) return null;
    const c = pts.reduce((s, q) => add(s, q), [0, 0, 0]).map((x) => x / pts.length);
    let r = 0;
    for (const q of pts) { const d = sub(q, c); r = Math.max(r, Math.hypot(...sub(d, mul(n, dot(d, n))))); }
    return { c, n, radius: r, n0: pts.length, pts, osteotomy: true };
  };
  return { dast: face(ids.trapezium, o.p, o.n), m1base: face(ids.m1, pd, mul(o.n, -1)) };
}

/** Move/tilt an osteotomy: along n by `dMm`, tilted by `aDeg` about unit axis `k` through p. */
export function moveOsteotomy(o, { dMm = 0, k = null, aDeg = 0, gap = null } = {}) {
  let n = o.n, p = add(o.p, mul(o.n, dMm));
  if (k && aDeg) n = unit(mvec(rotAxis(k, aDeg * RAD), n));
  return { ...o, p, n, gap: gap != null ? Math.max(0, gap) : o.gap };
}

/** Two directions across the cut plane (for tilt handles). */
export function planeAxes(n, hint) {
  const a = unit(sub(hint, mul(n, dot(hint, n))));
  return [a, cross(n, a)];
}

/**
 * Old hardware next to the planned components: how many sample points of the cup bed / stem surface lie within `mm`
 * of a metal voxel (screw tracks left in the bone once the hardware is out). seg.metalCore: the metal mask.
 */
export function metalNear(seg, ev, mm = 1.0) {
  const core = seg.metalCore, g = seg.grid;
  if (!core) return { cup: 0, stem: 0 };
  const [nx, ny, nz] = g.dims, r = Math.max(1, Math.ceil(mm / g.voxel));
  const hit = (p) => {
    const [fi, fj, fk] = worldToIndex(g, p), i = Math.round(fi), j = Math.round(fj), k = Math.round(fk);
    for (let dz = -r; dz <= r; dz++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const x = i + dx, y = j + dy, z = k + dz;
      if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) continue;
      if (core[x + nx * (y + ny * z)]) return true;
    }
    return false;
  };
  let cup = 0, stem = 0, nc = 0, ns = 0;
  const c = ev.cup;
  if (c && c.profile) for (const [rr, zz] of c.profile) for (let q = 0; q < 16; q++) {
    const ph = (q / 16) * 2 * Math.PI, dir = add(mul(c.radialU, Math.cos(ph)), mul(c.palmarU, Math.sin(ph)));
    nc++;
    if (hit(add(c.rim, add(mul(dir, rr), mul(c.axis, zz))))) cup++;
  }
  const s = ev.stem;
  if (s) for (let t = 0; t <= s.length; t += 1.5) {
    const rad = 3.4 - 2.2 * (t / s.length);
    for (let q = 0; q < 12; q++) {
      const ph = (q / 12) * 2 * Math.PI;
      ns++;
      if (hit(add(add(s.top, mul(s.axis, t)), add(mul(s.wDir, rad * Math.cos(ph)), mul(s.dDir, rad * Math.sin(ph)))))) stem++;
    }
  }
  return { cup, stem, cupPct: nc ? (100 * cup) / nc : 0, stemPct: ns ? (100 * stem) / ns : 0 };
}

/**
 * The fused thumb block, when the fusion hardware is still in: the long bone (30-90 mm) in contact with the most
 * metal voxels (within 2 voxels). Returns the label or null (no metal, or none of it on a long bone).
 */
export function fusedBlockByMetal(seg) {
  const core = seg.metalCore;
  if (!core) return null;
  const { labels, grid } = seg, [nx, ny, nz] = grid.dims, plane = nx * ny;
  const longs = new Set(seg.bones.filter((b) => b.extents[0] >= 30 && b.extents[0] <= 90).map((b) => b.label));
  const tally = new Map();
  for (let i = 0; i < core.length; i++) {
    if (!core[i]) continue;
    const x = i % nx, y = ((i / nx) | 0) % ny, z = (i / plane) | 0;
    const seen = new Set();
    for (let d = -2; d <= 2; d++) {
      if (!d) continue;
      for (const [dx, dy, dz] of [[d, 0, 0], [0, d, 0], [0, 0, d]]) {
        const xx = x + dx, yy = y + dy, zz = z + dz;
        if (xx < 0 || yy < 0 || zz < 0 || xx >= nx || yy >= ny || zz >= nz) continue;
        const l = labels[xx + nx * yy + plane * zz];
        if (l > 0 && longs.has(l) && !seen.has(l)) { seen.add(l); tally.set(l, (tally.get(l) || 0) + 1); }
      }
    }
  }
  let best = null, bn = 0;
  for (const [l, n] of tally) if (n > bn) { bn = n; best = l; }
  return bn >= 100 ? best : null;
}

/**
 * Tilt the trapezium cut toward the proximal articular surface (PAST) of the trapezium: weight w of the PAST normal,
 * 1 - w of the cut's current normal (the M1 shaft), turning about the old-joint centre p. Lets the cup seat close to
 * parallel with the PAST (the planning rule for native joints) when the M1 was fused at an angle to it.
 */
export function tiltToPast(o, pastN, w) {
  let pn = pastN;
  if (dot(pn, o.n) < 0) pn = mul(pn, -1);
  return { ...o, n: unit(add(mul(pn, w), mul(o.n, 1 - w))), pastW: w };
}
