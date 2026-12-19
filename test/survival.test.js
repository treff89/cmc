import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { survAt, effN, poolProportion, ftInverse, pooledCurve, pooledRate, included } from '../src/survival/meta.js';

const DATA = JSON.parse(readFileSync(new URL('../src/survival/data.json', import.meta.url)));

test('double-arcsine pooling reproduces a single proportion and handles zero events', () => {
  const one = poolProportion([{ x: 10, n: 100 }]);
  assert.ok(Math.abs(one.p - 0.10) < 0.005, String(one.p));
  assert.ok(one.lo < 0.10 && one.hi > 0.10);
  const zero = poolProportion([{ x: 0, n: 40 }, { x: 0, n: 60 }]);
  assert.ok(zero.p < 0.01 && zero.hi > 0 && zero.hi < 0.06, JSON.stringify(zero));
  assert.equal(ftInverse(0, 50), 0);
  for (let i = 0; i <= 20; i++) { const p = poolProportion([{ x: i, n: 20 }]); assert.ok(Math.abs(p.p - i / 20) < 1e-6 && p.lo <= p.p && p.hi >= p.p, `${i}`); }
});

test('heterogeneous series widen the interval (random effects)', () => {
  const homo = poolProportion([{ x: 5, n: 100 }, { x: 5, n: 100 }, { x: 5, n: 100 }]);
  const het = poolProportion([{ x: 1, n: 100 }, { x: 5, n: 100 }, { x: 20, n: 100 }]);
  assert.ok(het.hi - het.lo > homo.hi - homo.lo);
  assert.ok(het.i2 > 0.5 && homo.i2 === 0);
});

test('study survival is interpolated from 100% at time 0 and stops at its follow-up', () => {
  const s = { n: 100, pts: [[2, 96, null, null], [10, 88, null, null]] };
  assert.equal(survAt(s, 0), 100);
  assert.equal(survAt(s, 1), 98);
  assert.equal(survAt(s, 6), 92);
  assert.equal(survAt(s, 10.2), 88);
  assert.equal(survAt(s, 11), null);
  assert.equal(effN(s, 5), 100);
  // a wide CI at 10 years means few were still at risk
  const w = { n: 191, pts: [[10, 88, 80, 96]] };
  assert.ok(effN(w, 10) < 191 && effN(w, 10) > 50);
});

test('pooled curve is monotonic and only drawn where at least two series reach', () => {
  const a = { id: 'a', n: 100, pts: [[5, 95, null, null]] }, b = { id: 'b', n: 50, pts: [[2, 98, null, null], [8, 90, null, null]] };
  const c = pooledCurve([a, b]);
  assert.deepEqual(c.map((p) => p.t), [0, 1, 2, 3, 4, 5]);
  for (let i = 1; i < c.length; i++) { assert.ok(c[i].s <= c[i - 1].s + 1e-9); assert.ok(c[i].lo <= c[i].s && c[i].hi >= c[i].s); }
  assert.equal(c.at(-1).k, 2);
});

test('data: one entry per cohort, every pooled study has points and a size, superseded ones point at a kept study', () => {
  const ids = new Set(DATA.studies.map((s) => s.id));
  assert.equal(ids.size, DATA.studies.length);
  const seen = new Set();
  for (const s of DATA.studies) {
    if (s.excluded) continue;
    if (s.supersededBy) { assert.ok(ids.has(s.supersededBy)); continue; }
    const key = `${s.im}|${s.co}`;
    assert.ok(!seen.has(key), key); seen.add(key);
    assert.ok(s.n > 0 && s.pts.length, s.id);
    for (const p of s.pts) assert.ok(p[0] > 0 && p[1] >= 0 && p[1] <= 100, s.id);
  }
  // the same group's longest report is kept: Montpellier MAÏA -> Chiche 2023 (to 11.7 years), Norwich de la Caffinière -> Johnston 2012
  assert.equal(included(DATA, 'maia').filter((s) => s.co === 'maia-montpellier')[0].pmid, '36329561');
  assert.equal(included(DATA, 'caffiniere').filter((s) => s.co === 'dlc-norwich')[0].pmid, '22190568');
  for (const im of DATA.implants) if (!im.none) assert.ok(im.k > 0, im.id);
});

test('pooled TOUCH and ARPE lines are plausible', () => {
  const touch = pooledCurve(included(DATA, 'touch'));
  assert.ok(touch.length >= 3);
  assert.ok(touch[2].s > 92 && touch[2].s < 100, JSON.stringify(touch[2]));
  const arpe = pooledCurve(included(DATA, 'arpe'));
  const a10 = arpe.find((p) => p.t === 10);
  assert.ok(a10 && a10.s > 80 && a10.s < 96, JSON.stringify(a10));
  const r = pooledRate(included(DATA, 'elektra'));
  assert.ok(r.rate > 2, JSON.stringify(r));
});
