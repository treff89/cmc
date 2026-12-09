// Digitally reconstructed radiograph of the hand bones, seen along the palmar axis (an anteroposterior view), for the
// 2D length tools (M1-M2 arch, Ledoux ratio). Pixel (u, v): u along the radial axis, v along the distal axis.
import { worldToIndex } from '../core/affine.js';
import { posedBone, applyPose } from './apview.js';

export function drr(seg, id, { mmPerPx = 0.3, marginMm = 14, pose = null, moving = [], thumbPts = null } = {}) {
  const f = id.frame, grid = seg.grid, labels = seg.labels, hu = grid.hu;
  const [nx, ny, nz] = grid.dims, plane = nx * ny;
  // pose: rigid transform of the thumb (M1 and the bones in `moving`) to the radiographic position; the rest stays
  const movSet = new Set(pose ? [id.ids.m1, ...moving] : []);
  const Rt = pose && [pose.R[0], pose.R[3], pose.R[6], pose.R[1], pose.R[4], pose.R[7], pose.R[2], pose.R[5], pose.R[8]];
  const keys = [pose ? posedBone(pose, id.M1) : id.M1, id.M2].filter(Boolean);
  // extent: M1 and M2 (with heads) and the trapezium, in (radial, distal, palmar) coordinates
  const pts = [];
  for (const b of keys) pts.push(b.base, b.head);
  pts.push(id.trapezium.centre);
  const O = id.trapezium.centre;
  const P = (p) => [(p[0] - O[0]) * f.radial[0] + (p[1] - O[1]) * f.radial[1] + (p[2] - O[2]) * f.radial[2],
    (p[0] - O[0]) * f.distal[0] + (p[1] - O[1]) * f.distal[1] + (p[2] - O[2]) * f.distal[2],
    (p[0] - O[0]) * f.palmar[0] + (p[1] - O[1]) * f.palmar[1] + (p[2] - O[2]) * f.palmar[2]];
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const p of pts) { const q = P(p); u0 = Math.min(u0, q[0]); u1 = Math.max(u1, q[0]); v0 = Math.min(v0, q[1]); v1 = Math.max(v1, q[1]); }
  u0 -= marginMm; u1 += marginMm; v0 -= marginMm; v1 += marginMm;
  const W = Math.ceil((u1 - u0) / mmPerPx), H = Math.ceil((v1 - v0) / mmPerPx);
  const depth = 40, step = 0.5;
  // where the posed thumb can be: its bounding box in (u, v, w), to skip the second lookup elsewhere
  let tb = null;
  if (pose && thumbPts) {
    tb = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
    for (const p0 of thumbPts) {
      const q = P(applyPose(pose, p0));
      for (let a = 0; a < 3; a++) { tb[2 * a] = Math.min(tb[2 * a], q[a] - 2); tb[2 * a + 1] = Math.max(tb[2 * a + 1], q[a] + 2); }
    }
  }
  const at = (p) => {
    const [fi, fj, fk] = worldToIndex(grid, p);
    const i = Math.round(fi), j = Math.round(fj), k = Math.round(fk);
    return i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz ? -1 : i + nx * j + plane * k;
  };
  const acc = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const v = v1 - y * mmPerPx; // image rows go proximal (bottom) to distal (top)
    for (let x = 0; x < W; x++) {
      const u = u0 + x * mmPerPx;
      let s = 0;
      for (let w = -depth; w <= depth; w += step) {
        const p = [O[0] + f.radial[0] * u + f.distal[0] * v + f.palmar[0] * w, O[1] + f.radial[1] * u + f.distal[1] * v + f.palmar[1] * w, O[2] + f.radial[2] * u + f.distal[2] * v + f.palmar[2] * w];
        const q = at(p);
        if (q >= 0) {
          const l = labels[q];
          if (l > 0 && !movSet.has(l)) s += Math.max(0, hu[q]);
          else if (l <= 0 && hu[q] > -300) s += 0.15 * (hu[q] + 300) * 0.1;
        }
        if (Rt && (!tb || (u >= tb[0] && u <= tb[1] && v >= tb[2] && v <= tb[3] && w >= tb[4] && w <= tb[5]))) { // the thumb, sampled where it was before the pose
          const d0 = p[0] - pose.t[0], d1 = p[1] - pose.t[1], d2 = p[2] - pose.t[2];
          const q2 = at([Rt[0] * d0 + Rt[1] * d1 + Rt[2] * d2, Rt[3] * d0 + Rt[4] * d1 + Rt[5] * d2, Rt[6] * d0 + Rt[7] * d1 + Rt[8] * d2]);
          if (q2 >= 0 && movSet.has(labels[q2])) s += Math.max(0, hu[q2]);
        }
      }
      acc[x + W * y] = s;
    }
  }
  let mx = 1;
  for (let i = 0; i < acc.length; i++) if (acc[i] > mx) mx = acc[i];
  const sorted = Float32Array.from(acc).sort();
  const hi = sorted[Math.floor(0.995 * (sorted.length - 1))] || mx;
  const gray = new Uint8ClampedArray(W * H);
  for (let i = 0; i < acc.length; i++) gray[i] = 255 * Math.pow(Math.min(1, acc[i] / hi), 0.7);
  return { w: W, h: H, gray, mmPerPx, origin: O, u0, v1, axes: { u: f.radial, v: f.distal, w: f.palmar }, pose: pose ? { R: pose.R, t: pose.t, from: pose.from, to: pose.to } : null };
}

/** World point -> DRR pixel. A point that moves with the thumb (M1-rigid) must be posed first: see apview.applyPose. */
export function drrPixel(d, p) {
  const O = d.origin, q = [p[0] - O[0], p[1] - O[1], p[2] - O[2]];
  const u = q[0] * d.axes.u[0] + q[1] * d.axes.u[1] + q[2] * d.axes.u[2];
  const v = q[0] * d.axes.v[0] + q[1] * d.axes.v[1] + q[2] * d.axes.v[2];
  return [(u - d.u0) / d.mmPerPx, (d.v1 - v) / d.mmPerPx];
}
