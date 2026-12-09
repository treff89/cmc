// Simulated radiographic position of the thumb on a CT.
//
// The M1-M2 arch and the Ledoux ratio are defined on an anteroposterior radiograph with the thumb in about 45° of
// abduction. On a CT the thumb lies wherever the patient put it, so the arch read in the scan position means little.
// Here the M1 (with the phalanges and sesamoids) is moved rigidly to the radiographic position before projecting:
//   1. palmar abduction is brought to `pa` (default 0: the thumb in the plane of the palm) by a rotation about an
//      axis through the M1 base (the abduction-adduction axis of the trapeziometacarpal joint lies in the M1 base);
//   2. radial abduction (the angle between the M1 and M2 axes in the plane of the palm) is brought to `ra` (default
//      45°) by a rotation about the palmar axis through the trapezium (the flexion-extension axis lies in the
//      trapezium). Hollister et al., Clin Orthop 1992;283:84 (two fixed, offset axes of rotation).
// The joint surfaces stay where the CT shows them: a subluxed or collapsed M1 base stays subluxed or collapsed, which
// is what the arch is meant to show. The axis offsets (`offT`, `offM`, mm from the joint centre) are approximations;
// they move the M1 base by a fraction of a millimetre for the usual corrections.
import { add, sub, mul, cross, unit, perpTo, rotAxis, mvec, mmul, RAD } from './vec.js';
import { anglesOf } from './kinematics.js';

export const AP_DEFAULTS = { ra: 45, pa: 0, offT: 5, offM: 5 };

/** Rigid transform { R (3x3 row-major), t } with p' = R p + t. */
const compose = (A, B) => ({ R: mmul(A.R, B.R), t: add(mvec(A.R, B.t), A.t) }); // A after B
const about = (axis, ang, pivot) => { const R = rotAxis(axis, ang); return { R, t: sub(pivot, mvec(R, pivot)) }; };
export const applyPose = (T, p) => (T ? add(mvec(T.R, p), T.t) : p);
export const applyPoseDir = (T, d) => (T ? mvec(T.R, d) : d);

/**
 * Transform taking the scan-position M1 to the radiographic position. Returns { R, t, from:{ra,pa}, to:{ra,pa},
 * pivot } or null when the frame is missing.
 */
export function apPose(id, art, o = {}) {
  const O = { ...AP_DEFAULTS, ...o };
  if (!id || !id.frame || !id.M1) return null;
  const f = id.frame, a0 = id.M1.axis;
  const from = anglesOf(f, a0);
  const J = art && art.m1base ? art.m1base.c : id.M1.base; // joint centre on the M1 side
  // 1. palmar abduction about an axis in the M1 base, perpendicular to the M1 axis and to the palmar direction
  const inPlane = unit(perpTo(a0, f.palmar));
  const k = unit(cross(inPlane, f.palmar)); // the rotation sign is chosen below by which variant reaches the target
  const pM = add(J, mul(a0, O.offM));
  let d = (O.pa - from.pa) * RAD;
  let T1 = about(k, d, pM);
  const paOf = (T) => anglesOf(f, applyPoseDir(T, a0)).pa;
  const T1b = about(k, -d, pM);
  if (Math.abs(paOf(T1b) - O.pa) < Math.abs(paOf(T1) - O.pa)) T1 = T1b;
  // 2. radial abduction about the palmar axis through a point in the trapezium
  const a1 = applyPoseDir(T1, a0), r1 = anglesOf(f, a1).ra;
  const J1 = applyPose(T1, J);
  const pT = sub(J1, mul(a1, O.offT));
  d = (O.ra - r1) * RAD;
  let T2 = about(f.palmar, d, pT);
  const raOf = (T) => anglesOf(f, applyPoseDir(T, a1)).ra;
  const T2b = about(f.palmar, -d, pT);
  if (Math.abs(raOf(T2b) - O.ra) < Math.abs(raOf(T2) - O.ra)) T2 = T2b;
  const T = compose(T2, T1);
  const to = anglesOf(f, applyPoseDir(T, a0));
  return { R: T.R, t: T.t, from, to, pivot: J, baseShiftMm: Math.hypot(...sub(applyPose(T, J), J)) };
}

/** Pose-transformed copy of a long-bone record (base, head, centre, axis). */
export function posedBone(T, b) {
  if (!T || !b) return b;
  return { ...b, base: applyPose(T, b.base), head: applyPose(T, b.head), centre: applyPose(T, b.centre), axis: applyPoseDir(T, b.axis) };
}
