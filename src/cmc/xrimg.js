// Small image-processing kit for the radiograph auto-landmarking (Float32 single-channel images, row-major).
// An image is { w, h, d: Float32Array }.

export const mk = (w, h, d = new Float32Array(w * h)) => ({ w, h, d });

/** Bilinear sample with edge clamp. */
export function samp(im, x, y) {
  const { w, h, d } = im;
  if (x < 0) x = 0; else if (x > w - 1) x = w - 1;
  if (y < 0) y = 0; else if (y > h - 1) y = h - 1;
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
  const fx = x - x0, fy = y - y0;
  const a = d[y0 * w + x0], b = d[y0 * w + x1], c = d[y1 * w + x0], e = d[y1 * w + x1];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + e * fx) * fy;
}

/** Resample by factor k (output px = k input px), area-averaged when shrinking. */
export function rescale(im, k) {
  const W = Math.max(1, Math.round(im.w / k)), H = Math.max(1, Math.round(im.h / k));
  const src = k > 1.5 ? gauss(im, 0.42 * k) : im;
  const o = mk(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) o.d[y * W + x] = samp(src, (x + 0.5) * k - 0.5, (y + 0.5) * k - 0.5);
  return o;
}

/** Separable Gaussian blur (reflecting edges). */
export function gauss(im, s) {
  if (s < 0.3) return mk(im.w, im.h, im.d.slice());
  const r = Math.ceil(3 * s), k = new Float32Array(2 * r + 1);
  let t = 0;
  for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * s * s)); t += k[i + r]; }
  for (let i = 0; i < k.length; i++) k[i] /= t;
  const { w, h } = im, tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  const rx = (x, n) => (x < 0 ? Math.min(n - 1, -x) : x >= n ? Math.max(0, 2 * n - 2 - x) : x);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let a = 0;
      for (let i = -r; i <= r; i++) a += k[i + r] * im.d[row + rx(x + i, w)];
      tmp[row + x] = a;
    }
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let a = 0;
    for (let i = -r; i <= r; i++) a += k[i + r] * tmp[rx(y + i, h) * w + x];
    out[y * w + x] = a;
  }
  return mk(w, h, out);
}

/** Grey erosion (min) or dilation (max) along a line direction (dx,dy) of half-length r. */
function lineMorph(im, dx, dy, r, isMax) {
  const { w, h, d } = im, o = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = d[y * w + x];
    for (let i = 1; i <= r; i++) {
      for (const sgn of [1, -1]) {
        const xx = x + sgn * i * dx, yy = y + sgn * i * dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const q = d[yy * w + xx];
        if (isMax ? q > v : q < v) v = q;
      }
    }
    o[y * w + x] = v;
  }
  return mk(w, h, o);
}

/** Opening with an octagon of radius ~r px (square then diamond decomposition). */
export function openOct(im, r) {
  const a = Math.max(1, Math.round(r * 0.59)), b = Math.max(1, Math.round(r * 0.41));
  let e = lineMorph(im, 1, 0, a, false); e = lineMorph(e, 0, 1, a, false);
  e = lineMorph(e, 1, 1, b, false); e = lineMorph(e, 1, -1, b, false);
  let o = lineMorph(e, 1, 0, a, true); o = lineMorph(o, 0, 1, a, true);
  o = lineMorph(o, 1, 1, b, true); o = lineMorph(o, 1, -1, b, true);
  return o;
}

/** Hessian ridge detector for bright line structures at scale s (px). Returns { R, ux, uy } (u = along the ridge). */
export function ridge(im, s) {
  const g = gauss(im, s), { w, h, d } = g, n = w * h;
  const R = new Float32Array(n), ux = new Float32Array(n), uy = new Float32Array(n);
  const s2 = s * s;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const dxx = d[i + 1] - 2 * d[i] + d[i - 1], dyy = d[i + w] - 2 * d[i] + d[i - w];
    const dxy = (d[i + w + 1] - d[i + w - 1] - d[i - w + 1] + d[i - w - 1]) / 4;
    const tr = (dxx + dyy) / 2, df = Math.sqrt(((dxx - dyy) / 2) ** 2 + dxy * dxy);
    const l1 = tr - df, l2 = tr + df; // l1 most negative
    if (l1 >= 0) continue;
    // eigenvector of l2 (along the ridge)
    let vx = dxy, vy = l2 - dxx;
    if (Math.abs(vx) + Math.abs(vy) < 1e-12) { vx = dxx > dyy ? 0 : 1; vy = dxx > dyy ? 1 : 0; }
    const L = Math.hypot(vx, vy); vx /= L; vy /= L;
    const elong = Math.max(0, 1 - Math.abs(l2 / l1) * 1.5);
    R[i] = s2 * -l1 * elong; ux[i] = vx; uy[i] = vy;
  }
  return { R, ux, uy };
}

/** Quantile of a typed array (sampled). */
export function quantile(arr, q, step = 1, pred = null) {
  const v = [];
  for (let i = 0; i < arr.length; i += step) if (!pred || pred(arr[i], i)) v.push(arr[i]);
  if (!v.length) return 0;
  v.sort((a, b) => a - b);
  return v[Math.min(v.length - 1, Math.max(0, Math.floor(q * (v.length - 1))))];
}

/** Profile along a line from p in direction u: n samples at step ds (image px). */
export function profile(im, p, u, n, ds, off = 0) {
  const o = new Float32Array(n);
  for (let i = 0; i < n; i++) { const t = off + i * ds; o[i] = samp(im, p[0] + u[0] * t, p[1] + u[1] * t); }
  return o;
}

export function smooth1(a, s) {
  if (s < 0.3) return a.slice();
  const r = Math.ceil(3 * s), o = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) {
    let t = 0, wsum = 0;
    for (let k = -r; k <= r; k++) { const j = i + k; if (j < 0 || j >= a.length) continue; const wt = Math.exp(-(k * k) / (2 * s * s)); t += wt * a[j]; wsum += wt; }
    o[i] = t / wsum;
  }
  return o;
}
