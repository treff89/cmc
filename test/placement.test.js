// Rules behind the automatic placement: bones identified from a clicked thumb, split shafts re-joined, cup parallel to the
// PAST and stem on the canal axis in the X-ray planner.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeShafts, boneStats } from '../src/cmc/segment.js';
import { identifyBones, articularAnatomy } from '../src/cmc/anatomy.js';
import { cropAt } from '../src/cmc/preview.js';
import { xrPlan, xrDefaults } from '../src/cmc/xrayplan.js';

const DIM = [60, 60, 80], V = 0.9, at = (x, y, z) => x + DIM[0] * (y + DIM[1] * z);
/** Volume from a labelling function; `hu(label, x, y, z)` gives the intensity. */
function make(label, hu) {
  const labels = new Int32Array(DIM[0] * DIM[1] * DIM[2]), H = new Int16Array(labels.length);
  for (let z = 0; z < DIM[2]; z++) for (let y = 0; y < DIM[1]; y++) for (let x = 0; x < DIM[0]; x++) { const l = label(x, y, z); labels[at(x, y, z)] = l; H[at(x, y, z)] = l ? hu(l, x, y, z) : 40; }
  return { labels, grid: { dims: DIM, voxel: V, hu: H, origin: [0, 0, 0], stepX: [V, 0, 0], stepY: [0, V, 0], stepZ: [0, 0, V] } };
}
const tube = (x, y, r = 7) => Math.hypot(x - 30, y - 30) <= r;

test('a shaft split lengthwise is one bone again', () => {
  const m = make((x, y, z) => (tube(x, y) && z > 10 && z < 66 ? (x < 30 ? 1 : 2) : 0), (l, x, y) => (Math.hypot(x - 30, y - 30) > 4.5 ? 1500 : 60));
  assert.equal(mergeShafts(m.labels, m.grid, 2), 1);
  assert.equal(new Set(m.labels.filter((l) => l)).size, 1);
});

test('two bones end to end across a joint, and neighbours side by side, stay apart', () => {
  // trapezium-like block on the end of a shaft: contact across the axis, joint surface not cortex-bright
  const a = make((x, y, z) => (tube(x, y) && z > 24 && z < 74 ? 1 : tube(x, y, 9) && z > 8 && z <= 24 ? 2 : 0), (l, x, y, z) => (Math.abs(z - 24) < 3 ? 400 : 1200));
  assert.equal(mergeShafts(a.labels, a.grid, 2), 0);
  // two metacarpals touching along their shafts: together twice as wide as one
  const b = make((x, y, z) => (z > 8 && z < 70 ? (Math.hypot(x - 22, y - 30) <= 8 ? 1 : Math.hypot(x - 38, y - 30) <= 8 ? 2 : 0) : 0), () => 1200);
  assert.equal(mergeShafts(b.labels, b.grid, 2), 0);
});

test('bone sizes: a rod reports its length and width', () => {
  const m = make((x, y, z) => (tube(x, y) && z > 10 && z < 66 ? 1 : 0), () => 900), [b] = boneStats(m.labels, 1, m.grid, m.grid.hu, 0);
  assert.ok(Math.abs(b.extents[0] - 55 * V) < 3 && Math.abs(b.extents[1] - 14 * V) < 2.5, b.extents.join());
});

// X-ray: M1 straight up from (0, 0) mm, trapezium below; 0.1 mm pixels
const MM = 0.1, px = (x, y) => [500 + x / MM, 500 - y / MM];
const film = (pastDeg, o = {}) => { const t = Math.tan(pastDeg * Math.PI / 180); return { m1head: px(0, 46), m1base: px(0, 0), dastR: px(8, -1.5), dastU: px(-8, -1.5), pastR: px(6, -13.5 + 6 * t), pastU: px(-6, -13.5 - 6 * t), canalR: px(4, 22), canalU: px(-4, 22), canalP: px(0, 6), canalD: px(0, 32), ...o }; };
const S = () => xrDefaults('touch');

test('X-ray: the cup is set parallel to the PAST, not to a sloping distal surface', () => {
  for (const a of [-20, -8, 0, 12, 25]) {
    const r = xrPlan(film(a), MM, S());
    assert.equal(r.cupRef, 'PAST'); assert.ok(r.deg.cupPast < 0.01); assert.ok(Math.abs(r.deg.pastDast - Math.abs(a)) < 0.1);
    const [p, q] = r.shapes.cupLine, tilt = Math.atan(-(q[1] - p[1]) / (q[0] - p[0])) * 180 / Math.PI; assert.ok(Math.abs(tilt - a) < 0.1, `${tilt} for ${a}`);
  }
  const t = xrPlan(film(10), MM, { ...S(), cupTilt: 9 }); assert.ok(Math.abs(t.deg.cupPast - 9) < 0.01 && t.warnings.some((w) => /tilted 9°/.test(w)));
  const n = film(10); delete n.pastR; delete n.pastU; const f = xrPlan(n, MM, S()); assert.equal(f.cupRef, 'DAST'); assert.ok(f.warnings.some((w) => /PAST not marked/.test(w)));
});

test('X-ray: the stem runs down the middle of the canal, and a shift is measured', () => {
  // canal turned 5° against the line from head to base, walls 1.5 mm to the side at the isthmus
  const k = Math.tan(5 * Math.PI / 180), o = { canalP: px(-0.4 + 6 * k, 6), canalD: px(-0.4 + 32 * k, 32), canalR: px(-0.4 + 22 * k + 4, 22), canalU: px(-0.4 + 22 * k - 4, 22) };
  const r = xrPlan(film(0, o), MM, S()); assert.equal(r.stemRef, 'canal'); assert.ok(Math.abs(r.deg.stemM1 - 5) < 0.05); assert.ok(r.mm.stemOff < 0.05, `${r.mm.stemOff}`);
  const s = xrPlan(film(0, o), MM, { ...S(), stemShift: 1.5 }); assert.ok(Math.abs(s.mm.stemOff - 1.5) < 0.05); assert.ok(s.warnings.some((w) => /off the middle of the canal/.test(w)));
  const old = film(0, o); delete old.canalP; delete old.canalD; const w = xrPlan(old, MM, S()); assert.equal(w.stemRef, 'walls'); assert.ok(w.mm.stemOff < 0.1);
});

test('the clicked point on the preview gives a crop and a pointer into the hand', () => {
  const pv = { w: 100, h: 100, dir: [0, 1, 0], toWorld: (x, y) => [x * 3, 50, y * 3] }, c = cropAt(pv, 40, 60);
  assert.deepEqual(c.near.p, [120, 50, 180]); assert.deepEqual(c.near.dir, [0, 1, 0]);
  for (let k = 0; k < 3; k++) assert.ok(c.min[k] < c.near.p[k] && c.max[k] > c.near.p[k]);
});

test('fusion takedown: the scaphoid still gives the PAST although the distal face is an oblique saw cut', () => {
  const D = [80, 40, 112], labels = new Int32Array(D[0] * D[1] * D[2]), hu = new Int16Array(labels.length).fill(20), c = [40, 20, 52], a = 62 * Math.PI / 180, u = [Math.sin(a), 0, Math.cos(a)];
  for (let z = 0, q = 0; z < D[2]; z++) for (let y = 0; y < D[1]; y++) for (let x = 0; x < D[0]; x++, q++) {
    const p = [x - c[0], y - c[1], z - c[2]], t = p[0] * u[0] + p[2] * u[2], r = Math.hypot(p[0] - t * u[0], p[1], p[2] - t * u[2]);
    const l = z < 25 && Math.abs(p[0]) < 14 && Math.abs(p[1]) < 13 ? 1 // radius
      : z >= 26 && z < 42 && Math.abs(p[0]) < 9 && Math.abs(p[1]) < 7 ? 2 // scaphoid
        : z >= 43 && z < 62 && Math.abs(p[0]) < 9 && Math.abs(p[1]) < 8 && t < 0 ? 3 // trapezium below the cut
          : t >= 1 && t < 46 && r < 7 ? 4 // M1, standing 62 degrees off the hand
            : z > 48 && z < 110 && Math.hypot(x - 22, y - 20) < 6 ? 5 : 0; // M2
    labels[q] = l; if (l) hu[q] = 900;
  }
  const grid = { dims: D, voxel: 1, origin: [0, 0, 0], stepX: [1, 0, 0], stepY: [0, 1, 0], stepZ: [0, 0, 1], hu }, seg = { grid, S: hu, labels, thr: 300, bones: boneStats(labels, 5, grid, hu, 30) };
  const id = identifyBones(seg, { m1Label: 4, trapLabel: 3, fusion: true });
  assert.equal(id.ids.scaphoid, 2);
  const art = articularAnatomy(seg, id, { fusion: true });
  assert.ok(!art.past.estimated && Math.abs(art.past.n[2]) > 0.98, JSON.stringify(art.past.n));
  assert.ok(!art.warnings.some((w) => /outlined wrongly|wrong bone/.test(w)), art.warnings.join('\n'));
});
