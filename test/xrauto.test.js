// X-ray landmark assistant on a synthetic radiograph: a tubular M1 (cortex + canal) between a proximal phalanx and a
// trapezium, separated by joint gaps, on soft tissue. Ground truth is known exactly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepImage, refineM1, xrAssist, invertedVote } from '../src/cmc/xrauto.js';

const MM = 0.15; // mm per pixel
function phantom({ angle = 25, invert = false } = {}) {
  const w = 900, h = 900, gray = new Uint8ClampedArray(w * h);
  const a = angle * Math.PI / 180, u = [Math.sin(a), -Math.cos(a)], n = [-u[1], u[0]]; // u: distal (up, tilted)
  const B = [450 - u[0] * 150, 520 - u[1] * 150]; // M1 base joint line centre (px)
  const L = 44, R = 5, Rc = 2.6; // M1 length, outer and canal radius (mm)
  const tube = (v) => { // projected thickness of a tube at lateral offset v (mm): cortex chord minus canal chord
    const o = Math.abs(v) < R ? 2 * Math.sqrt(R * R - v * v) : 0, c = Math.abs(v) < Rc ? 2 * Math.sqrt(Rc * Rc - v * v) : 0;
    return o - 0.85 * c;
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = (x - B[0]) * MM, dy = (y - B[1]) * MM, t = dx * u[0] + dy * u[1], v = dx * n[0] + dy * n[1];
    let I = 0.18 + 0.12 * Math.exp(-(v * v) / 900); // soft tissue
    if (t > 0.6 && t < L - 0.6) I += 0.07 * tube(v); // M1 shaft
    if (t > L + 0.9 && t < L + 30) I += 0.07 * tube(v * 0.95); // proximal phalanx beyond the MCP gap
    if (t < -0.9 && t > -12 && Math.abs(v) < 8) I += 0.45; // trapezium (distal surface 16 mm wide, 11 mm high)
    if (t < -13.5 && t > -30 && Math.abs(v) < 10) I += 0.4; // scaphoid beyond the STT gap
    let g = Math.round(255 * Math.min(1, I) * 0.9 + 10 * Math.sin(x * 0.7 + y * 1.3));
    if (invert) g = 255 - g;
    gray[y * w + x] = g;
  }
  const P = (t, v) => [B[0] + (u[0] * t + n[0] * v) / MM, B[1] + (u[1] * t + n[1] * v) / MM];
  return { img: { w, h, gray }, P, L, u, n };
}
const d = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) * MM;

test('stage B finds the joints, canal and trapezial surface from rough M1 clicks', () => {
  const ph = phantom();
  const { f } = prepImage(ph.img);
  // clicks 2-3 mm off the true ends, 1.5 mm off the axis
  const r = refineM1(f, ph.P(ph.L - 2.5, 1.5), ph.P(2, -1.5), MM);
  assert.ok(d(r.pts.m1head, ph.P(ph.L, 0)) < 1.2, `head ${d(r.pts.m1head, ph.P(ph.L, 0))}`);
  assert.ok(d(r.pts.m1base, ph.P(0, 0)) < 1.2, `base ${d(r.pts.m1base, ph.P(0, 0))}`);
  assert.ok(Math.abs(r.m1.widthMm - 10) < 1.2, `width ${r.m1.widthMm}`);
  assert.ok(Math.abs(r.m1.canalMm - 5.2) < 1.3, `canal ${r.m1.canalMm}`);
  assert.ok(r.pts.dastR && r.pts.dastU, 'DAST placed');
  assert.ok(Math.abs(r.m1.dastWidthMm - 16) < 3, `DAST width ${r.m1.dastWidthMm}`);
  assert.ok(Math.abs(r.m1.trapHeightMm - 12) < 2.5, `trapezium height ${r.m1.trapHeightMm}`);
});

test('the result does not depend on where exactly the M1 was clicked', () => {
  const ph = phantom({ angle: -10 });
  const { f } = prepImage(ph.img);
  const a = xrAssist(f, { m1head: ph.P(ph.L + 2, -2), m1base: ph.P(-1.5, 2) }, MM).pts;
  const b = xrAssist(f, { m1head: ph.P(ph.L - 3, 2), m1base: ph.P(3, -1) }, MM).pts;
  for (const k of ['m1head', 'm1base', 'canalR', 'canalU', 'dastR', 'dastU']) assert.ok(a[k] && b[k] && d(a[k], b[k]) < 1, `${k} ${a[k] && b[k] && d(a[k], b[k])}`);
});

test('inverted grey scale is detected and handled; hand-placed points are kept', () => {
  const ph = phantom({ invert: true });
  const { f } = prepImage(ph.img);
  const head = ph.P(ph.L - 1, 0), base = ph.P(1, 0);
  assert.ok(invertedVote(f, head, base, MM) >= 0.55);
  const mine = ph.P(-1, 3);
  const r = xrAssist(f, { m1head: head, m1base: base, dastR: mine }, MM, { keep: new Set(['dastR']) });
  assert.equal(r.info.inverted, true);
  assert.equal(r.pts.dastR, undefined, 'kept key not overwritten');
  assert.ok(r.pts.canalR && d(r.pts.m1base || base, ph.P(0, 0)) < 1.5);
  const normal = phantom();
  assert.ok(invertedVote(prepImage(normal.img).f, normal.P(ph.L - 1, 0), normal.P(1, 0), MM) < 0.55);
});

test('clicks on empty soft tissue give warnings, not landmarks on nothing', () => {
  const ph = phantom();
  const { f } = prepImage(ph.img);
  const r = xrAssist(f, { m1head: ph.P(30, 35), m1base: ph.P(-5, 35) }, MM);
  assert.ok(r.warnings.length > 0);
  assert.ok(!r.pts.canalR || !r.pts.dastR);
});
