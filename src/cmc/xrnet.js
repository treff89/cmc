// Landmark network for plain radiographs of the thumb base: a small U-Net run in plain JavaScript (no library, nothing
// leaves the page). Input: a 48 x 56 mm patch in the frame of the two clicks (origin = M1 base, up = towards the M1
// head, 0.5 mm pixels). Output: the ends of the PAST and of the DAST and the canal centre 8, 16 and 24 mm up the M1.
// Trained on simulated radiographs projected from segmented hand CTs, where the surfaces are known in 3D
// (tools/validate/train.py on the `validation` branch). Weights: src/cmc/xrnet-weights.js.
export const PATCH = { w: 96, h: 112, mm: 0.5, up: 26 }; // columns v = -24..24 mm, rows from t = +26 mm down to -30 mm
const NK = 7;

/** The weight file holds several networks (trained on different patients); how much they disagree is the best sign of doubt. */
export const decodeNets = (file) => (Array.isArray(file) ? file : [file]).map(decodeNet);

/** Decode one network: { layers: [{ i, o, k, scale: [per output], bias: [per output] }], q: base64 int8 } -> layers with Float32 weights. */
export function decodeNet(file) {
  const bin = typeof atob === 'function' ? atob(file.q) : Buffer.from(file.q, 'base64').toString('latin1');
  let p = 0;
  return file.layers.map((l) => {
    const n = l.i * l.k * l.k, w = new Float32Array(l.o * n);
    for (let o = 0; o < l.o; o++) for (let j = 0; j < n; j++, p++) { const b = bin.charCodeAt(p); w[o * n + j] = (b > 127 ? b - 256 : b) * l.scale[o]; }
    return { ...l, w };
  });
}

/** Convolution (k = 1 or 3, zero padding) of x (channels first), optionally followed by ReLU. */
export function conv(x, W, H, L, relu) {
  const N = W * H, out = new Float32Array(L.o * N), w = L.w;
  if (L.k === 1) {
    for (let o = 0; o < L.o; o++) {
      const y = out.subarray(o * N, (o + 1) * N).fill(L.bias[o]);
      for (let i = 0; i < L.i; i++) { const a = w[o * L.i + i], s = i * N; for (let q = 0; q < N; q++) y[q] += a * x[s + q]; }
    }
  } else {
    // a border of zeros around every channel, then all nine taps of two input channels per pass
    const P = W + 2, M = P * (H + 2), z = new Float32Array((L.i + (L.i & 1)) * M);
    for (let i = 0; i < L.i; i++) for (let j = 0; j < H; j++) z.set(x.subarray(i * N + j * W, i * N + (j + 1) * W), i * M + (j + 1) * P + 1);
    for (let o = 0; o < L.o; o++) {
      const y = out.subarray(o * N, (o + 1) * N).fill(L.bias[o]);
      for (let i = 0; i < L.i; i += 2) {
        const c = (o * L.i + i) * 9, two = i + 1 < L.i, d = c + 9, z0 = z.subarray(i * M, (i + 1) * M), z1 = z.subarray((i + 1) * M, (i + 2) * M);
        const a0 = w[c], a1 = w[c + 1], a2 = w[c + 2], a3 = w[c + 3], a4 = w[c + 4], a5 = w[c + 5], a6 = w[c + 6], a7 = w[c + 7], a8 = w[c + 8];
        const b0 = two ? w[d] : 0, b1 = two ? w[d + 1] : 0, b2 = two ? w[d + 2] : 0, b3 = two ? w[d + 3] : 0, b4 = two ? w[d + 4] : 0, b5 = two ? w[d + 5] : 0, b6 = two ? w[d + 6] : 0, b7 = two ? w[d + 7] : 0, b8 = two ? w[d + 8] : 0;
        for (let j = 0, q = 0; j < H; j++) {
          for (let e = q + W, r = j * P; q < e; q++, r++) {
            const s = r + P, t = s + P;
            y[q] += a0 * z0[r] + a1 * z0[r + 1] + a2 * z0[r + 2] + a3 * z0[s] + a4 * z0[s + 1] + a5 * z0[s + 2] + a6 * z0[t] + a7 * z0[t + 1] + a8 * z0[t + 2]
              + b0 * z1[r] + b1 * z1[r + 1] + b2 * z1[r + 2] + b3 * z1[s] + b4 * z1[s + 1] + b5 * z1[s + 2] + b6 * z1[t] + b7 * z1[t + 1] + b8 * z1[t + 2];
          }
        }
      }
    }
  }
  if (relu) for (let q = 0; q < out.length; q++) if (out[q] < 0) out[q] = 0;
  return out;
}

const pool = (x, W, H, C) => {
  const w = W >> 1, h = H >> 1, o = new Float32Array(C * w * h);
  for (let c = 0, q = 0; c < C; c++) for (let j = 0; j < h; j++) for (let i = 0; i < w; i++, q++) { const p = c * W * H + 2 * j * W + 2 * i; o[q] = Math.max(x[p], x[p + 1], x[p + W], x[p + W + 1]); }
  return o;
};

/** Heat maps of a standardised patch (Float32Array w*h); returns [[col, row, spreadPx], ...] per landmark (soft-argmax). */
export function runNet(net, patch, W = PATCH.w, H = PATCH.h) {
  let x = patch, w = W, h = H, k = 0;
  const skip = [];
  for (let l = 0; l < 5; l++) {
    if (l) { x = pool(x, w, h, net[k - 1].o); w >>= 1; h >>= 1; }
    x = conv(x, w, h, net[k++], true); x = conv(x, w, h, net[k++], true); skip.push(x);
  }
  for (let l = 3; l >= 0; l--) {
    const r = conv(x, w, h, net[k++], false), C = net[k - 1].o, w2 = w * 2, h2 = h * 2, y = skip[l].slice();
    for (let c = 0; c < C; c++) for (let j = 0; j < h2; j++) for (let i = 0; i < w2; i++) y[c * w2 * h2 + j * w2 + i] += r[c * w * h + (j >> 1) * w + (i >> 1)];
    w = w2; h = h2; x = conv(y, w, h, net[k++], true);
  }
  const hm = conv(x, w, h, net[k], false), out = [];
  for (let c = 0; c < NK; c++) {
    const m = hm.subarray(c * w * h, (c + 1) * w * h); let mx = -Infinity; for (const v of m) if (v > mx) mx = v;
    let s = 0, sx = 0, sy = 0, sq = 0;
    for (let j = 0, q = 0; j < h; j++) for (let i = 0; i < w; i++, q++) { const e = Math.exp(m[q] - mx); s += e; sx += e * i; sy += e * j; sq += e * (i * i + j * j); }
    sx /= s; sy /= s; out.push([sx, sy, Math.sqrt(Math.max(0, sq / s - sx * sx - sy * sy))]);
  }
  return out;
}

const SWAP = [1, 0, 3, 2, 4, 5, 6];

/**
 * Landmarks near the M1 base. sample(x, y): image value at a source pixel (NaN outside); head, base: the two M1 points
 * (px); mmPerPx. net: one decoded network or a list. The patch is read several times with small shifts, turns, zooms and
 * mirrored, by the networks in turn; the answer is the median, and how much the readings disagree says how far to trust it.
 * quick: only the first half of the readings; pass its result as `first` to add the other half. Returns { past: [left, right],
 * dast: [left, right], canal: [3 points] (px), pastSd, dastSd (deg), spreadMm: [7] } with left/right as seen looking up the M1.
 */
export function netLandmarks(net, sample, head, base, mmPerPx, { views = null, quick = false, first = null } = {}) {
  const L = Math.hypot(head[0] - base[0], head[1] - base[1]) || 1, u = [(head[0] - base[0]) / L, (head[1] - base[1]) / L], v = [-u[1], u[0]];
  const { w, h, mm, up } = PATCH, acc = first ? [...first.readings] : [];
  const nets = Array.isArray(net[0]) ? net : [net], nn = nets.length;
  // one network reads all six views; several read two each, not the same two
  views = views || (nn === 1 ? VIEWS : Array.from({ length: 2 * nn }, (_, k) => VIEWS[((k % nn) + Math.floor(k / nn)) % VIEWS.length]));
  for (let k0 = acc.length, end = quick ? views.length >> 1 : views.length; k0 < end; k0++) {
    const [dv, dt, turn, zoom, flip] = views[k0];
    const c = Math.cos(turn) * zoom, s = Math.sin(turn) * zoom, x = new Float32Array(w * h), f = flip ? -1 : 1;
    const toMM = (i, j) => { const a = (i + 0.5 - w / 2) * mm * f, b = up - (j + 0.5) * mm; return [c * a - s * b + dv, s * a + c * b + dt]; };
    for (let j = 0, q = 0; j < h; j++) for (let i = 0; i < w; i++, q++) { const [a, b] = toMM(i, j); x[q] = sample(base[0] + (v[0] * a + u[0] * b) / mmPerPx, base[1] + (v[1] * a + u[1] * b) / mmPerPx); }
    standardise(x);
    const r = runNet(nets[k0 % nn], x), pts = r.map(([i, j]) => toMM(i, j));
    acc.push({ p: flip ? SWAP.map((k) => pts[k]) : pts, sp: flip ? SWAP.map((k) => r[k][2]) : r.map((q) => q[2]) });
  }
  const med = (a) => { const b = [...a].sort((p, q) => p - q), k = b.length >> 1; return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2; };
  const P = Array.from({ length: NK }, (_, k) => [med(acc.map((a) => a.p[k][0])), med(acc.map((a) => a.p[k][1]))]);
  const tilt = (p, k) => Math.atan2(p[k + 1][1] - p[k][1], p[k + 1][0] - p[k][0]) * 180 / Math.PI, wrap = (d) => ((d + 90) % 180 + 180) % 180 - 90;
  const sd = (k) => { const m = tilt(P, k); return Math.sqrt(acc.reduce((s, a) => s + wrap(tilt(a.p, k) - m) ** 2, 0) / acc.length); };
  const px = ([a, b]) => [base[0] + (v[0] * a + u[0] * b) / mmPerPx, base[1] + (v[1] * a + u[1] * b) / mmPerPx];
  return { past: [px(P[0]), px(P[1])], dast: [px(P[2]), px(P[3])], canal: [px(P[4]), px(P[5]), px(P[6])], mm: P, pastSd: sd(0), dastSd: sd(2), spreadMm: P.map((_, k) => med(acc.map((a) => a.sp[k])) * mm), readings: acc };
}

/** [shift v, shift t (mm), turn (rad), zoom, mirrored] */
export const VIEWS = [[0, 0, 0, 1, 0], [0, 0, 0, 1, 1], [1, 1, 0.05, 1.05, 0], [-1, -1, -0.05, 0.95, 1], [1, -1, -0.05, 1, 0], [-1, 1, 0.05, 1, 1]];

/** Percentile stretch (1..99.5 %) then zero mean, unit variance; pixels outside the film take the patch's low value. */
function standardise(x) {
  const ok = []; for (const q of x) if (Number.isFinite(q)) ok.push(q);
  if (ok.length < 50) { x.fill(0); return; }
  ok.sort((a, b) => a - b);
  const lo = ok[Math.floor(0.01 * (ok.length - 1))], hi = ok[Math.floor(0.995 * (ok.length - 1))], k = 1 / Math.max(1e-6, hi - lo);
  let m = 0, s = 0;
  for (let i = 0; i < x.length; i++) { x[i] = Number.isFinite(x[i]) ? Math.max(0, Math.min(1.15, (x[i] - lo) * k)) : 0; m += x[i]; }
  m /= x.length; for (const q of x) s += (q - m) ** 2; s = Math.sqrt(s / x.length) + 1e-3;
  for (let i = 0; i < x.length; i++) x[i] = (x[i] - m) / s;
}
