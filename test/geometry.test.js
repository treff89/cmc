import test from 'node:test';
import assert from 'node:assert/strict';
import { xrPlan, xrDefaults, circle3 } from '../src/cmc/xrayplan.js';
import { dirFor, anglesOf } from '../src/cmc/kinematics.js';
import { cavityDistance } from '../src/cmc/mesh.js';
import { archDeficit } from '../src/cmc/length.js';
import { TOUCH, cupProfile } from '../src/cmc/implants.js';
import { archTarget, PLAN_RULES } from '../src/cmc/plan.js';

test('anatomical angles round-trip', () => {
  const frame = { distal: [0, 1, 0], radial: [1, 0, 0], palmar: [0, 0, 1] };
  for (const [ra, pa] of [[0, 0], [30, 20], [-10, 45], [60, -5]]) {
    const a = anglesOf(frame, dirFor(frame, ra, pa));
    assert.ok(Math.abs(a.ra - ra) < 1e-9 && Math.abs(a.pa - pa) < 1e-9);
  }
});

test('length target from the arch: a little, never all of a big deficit', () => {
  assert.equal(archTarget(null), 0); assert.equal(archTarget(NaN), 0); assert.equal(archTarget(-4), 0);
  assert.equal(archTarget(PLAN_RULES.archZeroMm), 0); // what a joint without wear reads
  assert.equal(archTarget(PLAN_RULES.archZeroMm + 1.1), 1);
  assert.equal(archTarget(9), PLAN_RULES.archTargetMaxMm);
  assert.equal(archTarget(1.5, { auto: false }), 1.5); // points placed by hand are taken as they are
});

test('X-ray plan: the neck follows the target, and the target the arch', () => {
  // M1 along +y, M2 beside it; the arch: a circle of radius 200 px (20 mm) through the first three points, the beak on it or 40 px (4 mm) short of it
  const pts = { m1base: [100, 100], m1head: [100, 500], dastR: [80, 90], dastU: [120, 90] };
  const st = { ...xrDefaults('touch'), cupDepth: 0, cupProud: 0, cutMm: 4.5, neckInView: 0 };
  const none = xrPlan(pts, 0.1, st);
  assert.equal(none.target, 0); assert.equal(none.ids.neck, 'S15'); // 1 + 4.5 - 5.2 = -0.3 mm: same length
  const c = [300, 300], on = (deg) => [c[0] + 200 * Math.cos(deg * Math.PI / 180), c[1] + 200 * Math.sin(deg * Math.PI / 180)];
  const arch = { arch1: on(300), arch2: on(250), arch3: on(170), beak: on(210) }, broken = { ...arch, beak: [arch.beak[0], arch.beak[1] - 40] };
  const kept = xrPlan({ ...pts, ...arch }, 0.1, st), sunk = xrPlan({ ...pts, ...broken }, 0.1, st);
  assert.ok(Math.abs(kept.arch.deficitMm) < 0.05 && kept.target === 0 && kept.ids.neck === 'S15');
  assert.ok(Math.abs(sunk.arch.deficitMm - 4) < 0.05, String(sunk.arch.deficitMm));
  assert.equal(sunk.target, PLAN_RULES.archTargetMaxMm); assert.equal(sunk.ids.neck, 'M15');
  // a typed target and a neck picked by hand both win over the arch
  assert.equal(xrPlan({ ...pts, ...broken }, 0.1, { ...st, lengthAuto: false, lengthTarget: 0 }).ids.neck, 'S15');
  assert.equal(xrPlan({ ...pts, ...broken }, 0.1, { ...st, autoNeck: false, neck: 'L15' }).ids.neck, 'L15');
});

test('X-ray plan: lengthening follows the neck length', () => {
  // M1 along +y (image down = distal? here head below base), trapezium surface 2 mm proximal to the base
  const pts = { m1base: [100, 100], m1head: [100, 400], dastR: [80, 90], dastU: [120, 90] };
  const st = { ...xrDefaults('touch'), autoNeck: false, cupDepth: 0, cupProud: 0, cutMm: 6, neckInView: 0 };
  const L = {};
  for (const n of ['S15', 'M15', 'L15']) L[n] = xrPlan(pts, 0.1, { ...st, neck: n }).mm.lengthening;
  assert.ok(Math.abs(L.M15 - L.S15 - 2) < 1e-6 && Math.abs(L.L15 - L.M15 - 2) < 1e-6);
  // base 1 mm from the surface, 6 mm resected, S neck 6 - 0.8 = 5.2 mm, head centre at the rim plane: the column moves 1 + 6 - 5.2 = 1.8 mm proximally
  assert.ok(Math.abs(L.S15 + 1.8) < 1e-6, String(L.S15));
  // a cup left 1 mm proud and a stem left 0.5 mm proud each lengthen by that much; the cut levels are unchanged
  const P = xrPlan(pts, 0.1, { ...st, neck: 'S15', cupProud: 1, stemProud: 0.5 }).mm.lengthening;
  assert.ok(Math.abs(P - (L.S15 + 1.5)) < 1e-6, String(P));
});

test('circle through three points', () => {
  const c = circle3([1, 0], [0, 1], [-1, 0]);
  assert.ok(Math.abs(c.c[0]) < 1e-12 && Math.abs(c.c[1]) < 1e-12 && Math.abs(c.r - 1) < 1e-12);
  assert.equal(circle3([0, 0], [1, 1], [2, 2]), null);
});

test('arch deficit recovers a known M1 shift', () => {
  const R = 30, pt = (a) => [R * Math.cos(a), R * Math.sin(a)];
  const m2 = [], m1 = [];
  for (let a = 3.6; a < 4.4; a += 0.05) m2.push(pt(a));
  for (let a = 4.7; a < 5.6; a += 0.05) m1.push(pt(a));
  // move the M1 border 3 mm along a chord direction to break the arch
  const u = [Math.cos(5.15 + Math.PI / 2), Math.sin(5.15 + Math.PI / 2)];
  const broken = m1.map((p) => [p[0] - 3 * u[0], p[1] - 3 * u[1]]);
  const r = archDeficit({ m1Ulnar: broken, m2Radial: m2, m1Axis: u });
  assert.ok(Math.abs(r.deficitMm - 3) <= 0.5, String(r.deficitMm));
});

test('cup cavity distance: inside negative, outside positive', () => {
  const cav = { rim: [0, 0, 0], axis: [0, 0, 1], profile: cupProfile(TOUCH, TOUCH.cups[0]) };
  assert.ok(cavityDistance(cav, [0, 0, -2]) < 0);
  assert.ok(cavityDistance(cav, [0, 0, -7]) > 0);
  assert.ok(cavityDistance(cav, [8, 0, -2]) > 0);
});

test('stem axis follows the canal centreline, weighted to the narrow diaphysis', async () => {
  const { stemAxisFit } = await import('../src/cmc/plan.js');
  // M1 along +z from the origin; canal centre drifts 0.1 mm/mm in +x (5.7°) with a wide metaphysis offset at the top
  const sections = [];
  for (let t = 0; t <= 40; t++) {
    const wide = t < 9;
    const c = [0.1 * t + (wide ? 3 : 0), 0, t];
    sections.push({ t, ok: true, canal: { w: wide ? 15 : 7, d: wide ? 15 : 6 }, centre: [0, 0, t], canalCentre: c });
  }
  const ctx = { id: { M1: { axis: [0, 0, 1], base: [0, 0, 0] } }, canal: { sections } };
  const f = stemAxisFit(ctx, 6, 24);
  const tilt = Math.atan2(f.dir[0], f.dir[2]) * 180 / Math.PI;
  assert.ok(Math.abs(tilt - 5.71) < 1.0, `tilt ${tilt}`);
  assert.ok(Math.abs(f.p[2] - 6) < 1e-6, 'point on the cut plane');
  assert.ok(Math.abs(f.p[0] - 0.6) < 0.5, `centre at the cut ${f.p[0]}`);
});
