import test from 'node:test';
import assert from 'node:assert/strict';
import { stemCentring } from '../src/cmc/plan.js';

const canalAt = (x) => ({ canal: { sections: Array.from({ length: 30 }, (_, k) => ({ ok: true, t: k, canal: { w: 7, d: 7 }, canalCentre: [x(k), 0, k] })) } });
const stem = { top: [0, 0, 0], axis: [0, 0, 1], length: 24 };

test('stem centring: distance of the stem axis from the middle of the canal, over the stem only', () => {
  const a = stemCentring(canalAt(() => 0), stem); assert.equal(a.meanMm, 0); assert.equal(a.levels, 23); // 2..24 mm
  const b = stemCentring(canalAt(() => 1.2), stem); assert.ok(Math.abs(b.meanMm - 1.2) < 1e-9 && Math.abs(b.maxMm - 1.2) < 1e-9);
  const c = stemCentring(canalAt((k) => (k > 24 ? 50 : 0)), stem); assert.equal(c.maxMm, 0); // levels past the tip do not count
  assert.equal(stemCentring({ canal: { sections: [] } }, stem), null);
});
