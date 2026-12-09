import test from 'node:test';
import assert from 'node:assert/strict';
import { SYSTEMS, TOUCH, cupProfile, stemSection, neckHead, val } from '../src/cmc/implants.js';

test('TOUCH catalogue matches the published IFU/SSCP values', () => {
  const c9 = TOUCH.cups.find((c) => c.id === 'C9'), s10 = TOUCH.cups.find((c) => c.id === 'S10');
  assert.equal(val(c9.d), 9); assert.equal(val(c9.h), 5.0); assert.equal(c9.d.prov, 'published');
  assert.equal(val(s10.h), 5.7);
  assert.deepEqual(TOUCH.stems.map((s) => s.id), ['XS', '0', '1', '2', '3', '4']);
  assert.deepEqual(TOUCH.necks.map((n) => val(n.length)), [6, 6, 8, 8, 10, 10]);
  assert.equal(TOUCH.defaults.cup, 'C9');
  assert.equal(TOUCH.defaults.neck.endsWith('15'), true);
});

test('every dimension carries a provenance', () => {
  for (const sys of Object.values(SYSTEMS)) {
    for (const c of sys.cups) for (const k of ['d', 'h']) assert.ok(['published', 'measured', 'estimated'].includes(c[k].prov), `${sys.key} cup ${c.id} ${k}`);
    for (const s of sys.stems) assert.ok(['published', 'measured', 'estimated'].includes(s.length.prov), `${sys.key} stem ${s.id}`);
  }
});

test('cup profile runs from the rim to the pole', () => {
  for (const c of TOUCH.cups) {
    const p = cupProfile(TOUCH, c);
    assert.equal(p[0][1] + 0, 0);
    assert.ok(Math.abs(p[p.length - 1][1] + val(c.h)) < 0.05, `${c.id} pole at -h`);
    assert.equal(p[p.length - 1][0] + 0, 0);
    assert.ok(Math.abs(p[0][0] - val(c.d) / 2) < 1e-9);
  }
});

test('stem sections taper and grow with size', () => {
  const xs = TOUCH.stems[0], s4 = TOUCH.stems[5];
  assert.ok(stemSection(xs, 1).w > stemSection(xs, 15).w);
  assert.ok(stemSection(s4, 5).w > stemSection(xs, 5).w);
  assert.equal(stemSection(xs, val(xs.length) + 1), null);
});

test('15° neck tilts the head off the stem axis', () => {
  const n = TOUCH.necks.find((x) => x.id === 'M15');
  const h = neckHead(n, [0, -1]);
  assert.ok(Math.abs(Math.hypot(...h) - 8) < 1e-9);
  assert.ok(Math.abs(Math.atan2(-h[1], h[2]) * 180 / Math.PI - 15) < 1e-9);
});
