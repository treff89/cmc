// Thumb-column length on an anteroposterior view (radiograph, or the CT projected along the palmar axis).
//
// M1-M2 arch (Duché & Trabelsi, Hand Surg Rehabil 2022;41:163, doi:10.1016/j.hansur.2021.12.011): on an AP view with
// the thumb abducted, the ulnar border of the M1 base and shaft and the radial border of the M2 base form one smooth
// arch ("metacarpal hanger", by analogy with Shenton's line at the hip). When the trapeziometacarpal joint collapses
// the M1 migrates proximally and the arch breaks. Here the arch is modelled as one circle through both borders; the
// M1 translation along its own axis that best restores a single circle is the arch deficit (positive = the thumb
// column is short by that much and the prosthesis may lengthen it; ~0 = arch conserved, place the implant iso-long).
// This is an implementation of the published concept, not the authors' own measuring protocol.
//
// Ledoux M1/M2 ratio: (scaphotrapezial joint to the M1 head) / (M2 base to head), both on the AP view. Reported values:
// 0.70 before and 0.78 after TOUCH arthroplasty (Touch publications synthesis); no normal range is assumed here.
import { fitCircle2 } from './vec.js';

const sub2 = (a, b) => [a[0] - b[0], a[1] - b[1]];
const dot2 = (a, b) => a[0] * b[0] + a[1] * b[1];
const unit2 = (a) => { const l = Math.hypot(a[0], a[1]) || 1; return [a[0] / l, a[1] / l]; };

/**
 * pts: { m1Ulnar: [[x,y]...], m2Radial: [[x,y]...], m1Axis: [ux,uy] (base -> head) }.
 * Returns { deficitMm, residualMm, circle, curve:[s, rms][], broken }.
 */
export function archDeficit(pts, { range = 8, step = 0.25 } = {}) {
  const u = unit2(pts.m1Axis);
  const A = pts.m2Radial, B = pts.m1Ulnar;
  if (A.length < 3 || B.length < 3) return null;
  const fitAt = (s) => {
    const all = A.concat(B.map((p) => [p[0] + u[0] * s, p[1] + u[1] * s]));
    const c = fitCircle2(all);
    if (!c || !Number.isFinite(c.r)) return { rms: Infinity };
    return { rms: c.rms, c: { cx: c.c[0], cy: c.c[1], r: c.r } };
  };
  const curve = [];
  let best = null;
  for (let s = -range; s <= range + 1e-9; s += step) {
    const f = fitAt(s);
    curve.push([s, f.rms]);
    if (!best || f.rms < best.rms) best = { s, ...f };
  }
  const f0 = fitAt(0);
  return { deficitMm: best.s, residualMm: best.rms, residualAtZero: f0.rms, circle: best.c, circle0: f0.c, curve, broken: Math.abs(best.s) >= 1.5 };
}

/** Ledoux ratio from 2D landmarks: stt (scaphotrapezial joint centre), m1Head, m2Base, m2Head. */
export function ledouxRatio({ stt, m1Head, m2Base, m2Head }) {
  if (!stt || !m1Head || !m2Base || !m2Head) return null;
  const col = Math.hypot(...sub2(m1Head, stt)), m2 = Math.hypot(...sub2(m2Head, m2Base));
  return { columnMm: col, m2Mm: m2, ratio: col / m2 };
}

/**
 * CT: project the bones on the AP plane (x = radial, y = distal; the view along the palmar axis) and extract the
 * arch borders and the Ledoux landmarks automatically.
 */
export function ctArch(seg, id, art, labelPoints) {
  if (!id.M2) return null;
  const f = id.frame, O = id.M2.base;
  const P = (p) => [dot3(sub3(p, O), f.radial), dot3(sub3(p, O), f.distal)];
  const m2 = labelPoints(seg.labels, seg.grid, id.ids.m2, 1);
  const m1 = labelPoints(seg.labels, seg.grid, id.ids.m1, 1);
  // M2 radial border over its proximal 40%
  const L2 = id.M2.length, bins2 = new Map();
  for (const p of m2) {
    const t = dot3(sub3(p, id.M2.base), id.M2.axis);
    if (t < 0 || t > 0.4 * L2) continue;
    const q = P(p), k = Math.round(q[1]);
    const cur = bins2.get(k);
    if (!cur || q[0] > cur[0]) bins2.set(k, q);
  }
  // M1 ulnar border (the side facing M2) over its proximal 55%
  const u = unit2(P(add3(O, id.M1.axis))), n = [-u[1], u[0]];
  const m1b = P(id.M1.base), m2c = P(id.M2.centre);
  const toward = dot2(sub2(m2c, m1b), n) > 0 ? n : [-n[0], -n[1]];
  const L1 = id.M1.length, bins1 = new Map();
  for (const p of m1) {
    const t = dot3(sub3(p, id.M1.base), id.M1.axis);
    if (t < 0.03 * L1 || t > 0.55 * L1) continue;
    const q = P(p), along = dot2(sub2(q, m1b), u), side = dot2(sub2(q, m1b), toward), k = Math.round(along);
    const cur = bins1.get(k);
    if (!cur || side > cur.side) bins1.set(k, { side, q });
  }
  const m2Radial = [...bins2.values()].sort((a, b) => a[1] - b[1]);
  const m1Ulnar = [...bins1.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v.q);
  const arch = archDeficit({ m1Ulnar, m2Radial, m1Axis: u });
  // Ledoux landmarks
  const stt = art.past ? P(art.past.c) : null;
  const led = ledouxRatio({ stt, m1Head: P(id.M1.head), m2Base: P(id.M2.base), m2Head: P(id.M2.head) });
  return { arch, ledoux: led, m1Ulnar, m2Radial, project: P, m1AxisUV: u, note: 'Measured on the CT projected along the palmar axis in the scan position of the thumb.' };
}

const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
