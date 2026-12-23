// The landmark network on a simulated film whose surfaces are known in 3D.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { conv, decodeNet, decodeNets, runNet, netLandmarks, PATCH } from '../src/cmc/xrnet.js';
import { prepImage, xrAssist } from '../src/cmc/xrauto.js';
import { xrPlan, xrDefaults } from '../src/cmc/xrayplan.js';
import WEIGHTS from '../src/cmc/xrnet-weights.js';

const net = decodeNets(WEIGHTS), F = JSON.parse(fs.readFileSync(new URL('./film.json', import.meta.url)));
const gray = new Uint8ClampedArray(Buffer.from(F.gray, 'base64')), film = { w: F.w, h: F.h, gray };
const lineDeg = (a, b, n) => { let d = (Math.atan2(b[1] - a[1], b[0] - a[0]) - Math.atan2(n[0], -n[1])) * 180 / Math.PI; while (d > 90) d -= 180; while (d <= -90) d += 180; return Math.abs(d); }; // line a-b against the line with normal n

test('convolution against a plain reference', () => {
  const W = 6, H = 5, L = { i: 3, o: 2, k: 3, w: Float32Array.from({ length: 54 }, (_, q) => Math.sin(q * 1.7)), bias: [0.3, -0.2] };
  const x = Float32Array.from({ length: 3 * W * H }, (_, q) => Math.cos(q * 0.9)), one = decodeNet({ layers: [{ i: 1, o: 1, k: 1, scale: [1 / 127], bias: [0] }], q: Buffer.from([127]).toString('base64') });
  assert.ok(Math.abs(one[0].w[0] - 1) < 1e-6);
  const ref = (o, r, c) => { let s = L.bias[o]; for (let i = 0; i < 3; i++) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (r + a >= 0 && r + a < H && c + b >= 0 && c + b < W) s += L.w[(o * 3 + i) * 9 + (a + 1) * 3 + b + 1] * x[i * W * H + (r + a) * W + c + b]; return s; };
  const y = conv(x, W, H, L, false);
  for (let o = 0; o < 2; o++) for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) assert.ok(Math.abs(y[o * W * H + r * W + c] - ref(o, r, c)) < 1e-4);
});

test('landmarks near the thumb base: PAST and DAST directions, canal centre, stable against the clicks', () => {
  assert.equal(runNet(net[0], new Float32Array(PATCH.w * PATCH.h)).length, 7);
  const at = (x, y) => (x < 0 || y < 0 || x > F.w - 1 || y > F.h - 1 ? NaN : gray[Math.round(y) * F.w + Math.round(x)]);
  const a = netLandmarks(net, at, F.head, F.base, F.mm), b = netLandmarks(net, at, [F.head[0] + 5, F.head[1] - 3], [F.base[0] - 4, F.base[1] + 3], F.mm);
  for (const r of [a, b]) { assert.ok(lineDeg(...r.past, F.pastN) < 8, `PAST ${lineDeg(...r.past, F.pastN)}`); assert.ok(lineDeg(...r.dast, F.dastN) < 8, `DAST ${lineDeg(...r.dast, F.dastN)}`); }
  for (const c of a.canal) assert.ok(Math.min(...F.canal.map((q) => Math.hypot(q[0] - c[0], q[1] - c[1]))) * F.mm < 3);
});

test('assistant with the network: the planned cup is parallel to the true PAST', () => {
  const r = xrAssist(prepImage(film).f, { m1head: F.head, m1base: F.base }, F.mm, { net }), p = xrPlan({ m1head: F.head, m1base: F.base, ...r.pts }, F.mm, xrDefaults('touch'));
  assert.ok(p.ok && p.cupRef === 'PAST'); assert.ok(lineDeg(...p.shapes.cupLine, F.pastN) < 8); assert.ok(r.info.net && !r.info.net.uncertain, JSON.stringify(r.warnings));
});
