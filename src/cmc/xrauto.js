// Automatic landmarks on a plain radiograph of the thumb base (AP/PA hand, Robert/Bett thumb views, obliques).
// Stage A finds the bone shafts (top-hat + Hessian ridges -> straight segments) and picks the thumb metacarpal (M1).
// Stage B straightens the image along M1 and reads the landmarks the X-ray planner needs from profiles.
import { mk, samp, rescale, gauss, openOct, ridge, quantile, profile, smooth1 } from './xrimg.js';
import { netLandmarks } from './xrnet.js';

const WORK_MM = 0.4; // working resolution for stage A

/** Float image in [0,1] from an 8-bit grey array + mask of usable pixels (scrubbed boxes, padding, collimation out). */
export function prepImage(img) {
  const { w, h, gray } = img, n = w * h, d = new Float32Array(n), valid = new Uint8Array(n);
  for (let i = 0; i < n; i++) d[i] = gray[i] / 255;
  // flat regions (exact constant over a 5x5 window at an extreme) are masks or padding
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, v = gray[i];
    let flat = v <= 3 || v >= 252;
    if (flat) {
      for (let dy = -2; dy <= 2 && flat; dy += 2) for (let dx = -2; dx <= 2 && flat; dx += 2) {
        const xx = Math.min(w - 1, Math.max(0, x + dx)), yy = Math.min(h - 1, Math.max(0, y + dy));
        if (Math.abs(gray[yy * w + xx] - v) > 1) flat = false;
      }
    }
    valid[i] = flat ? 0 : 1;
  }
  return { f: mk(w, h, d), valid };
}

/** Replace invalid pixels by the local mean of valid ones (so masks don't create edges). */
function fillInvalid(f, valid, s) {
  const m = mk(f.w, f.h), v = mk(f.w, f.h);
  for (let i = 0; i < f.d.length; i++) { m.d[i] = valid[i] ? f.d[i] : 0; v.d[i] = valid[i]; }
  const gm = gauss(m, s), gv = gauss(v, s), o = mk(f.w, f.h, f.d.slice());
  let mean = 0, c = 0;
  for (let i = 0; i < f.d.length; i++) if (valid[i]) { mean += f.d[i]; c++; }
  mean = c ? mean / c : 0.5;
  for (let i = 0; i < f.d.length; i++) if (!valid[i]) o.d[i] = gv.d[i] > 0.05 ? gm.d[i] / gv.d[i] : mean;
  return o;
}

/**
 * Stage A at one assumed scale: bone shaft segments on the working image (WORK_MM mm/px).
 * Returns { W (working image), k (source px per working px), segs[] } with segment geometry in working px.
 */
export function shaftSegments(f, valid, mmPerPx) {
  const k = WORK_MM / mmPerPx;
  const vm = mk(f.w, f.h); for (let i = 0; i < vm.d.length; i++) vm.d[i] = valid[i];
  const V = rescale(vm, k), W0 = rescale(f, k);
  const vb = new Uint8Array(V.d.length); for (let i = 0; i < vb.length; i++) vb[i] = V.d[i] > 0.95 ? 1 : 0;
  const W = fillInvalid(W0, vb, 6);
  const mmpx = (mm) => mm / WORK_MM;
  // soft tissue background: opening wider than a metacarpal shaft
  const bg = openOct(W, mmpx(8));
  const T = mk(W.w, W.h);
  for (let i = 0; i < T.d.length; i++) T.d[i] = Math.max(0, W.d[i] - bg.d[i]);
  // ridges at shaft scales
  const scales = [2.6, 3.4];
  const n = W.w * W.h, R = new Float32Array(n), UX = new Float32Array(n), UY = new Float32Array(n), S = new Float32Array(n);
  for (const smm of scales) {
    const r = ridge(T, mmpx(smm));
    for (let i = 0; i < n; i++) if (r.R[i] > R[i]) { R[i] = r.R[i]; UX[i] = r.ux[i]; UY[i] = r.uy[i]; S[i] = smm; }
  }
  // no ridges on or next to masked pixels (their filled edges are not anatomy)
  const vs = gauss(V, mmpx(2));
  for (let i = 0; i < n; i++) if (vs.d[i] < 0.97) R[i] = 0;
  // non-maximum suppression across the ridge
  const hi = quantile(R, 0.95, 2, (v) => v > 0), lo = 0.25 * hi;
  const nms = new Uint8Array(n), Ri = { w: W.w, h: W.h, d: R };
  for (let y = 2; y < W.h - 2; y++) for (let x = 2; x < W.w - 2; x++) {
    const i = y * W.w + x, r = R[i];
    if (r < lo) continue;
    const nx = -UY[i], ny = UX[i];
    if (r >= samp(Ri, x + nx, y + ny) && r >= samp(Ri, x - nx, y - ny)) nms[i] = 1;
  }
  // 8-connected ridge pieces, linked only between pixels of similar direction
  const comp = new Int32Array(n).fill(-1), paths = [];
  for (let i = 0; i < n; i++) {
    if (!nms[i] || comp[i] >= 0) continue;
    const st = [i], pix = []; comp[i] = paths.length; let peak = 0;
    while (st.length) {
      const j = st.pop(); pix.push(j); if (R[j] > peak) peak = R[j];
      const x = j % W.w, y = (j / W.w) | 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const q = (y + dy) * W.w + x + dx;
        if (nms[q] && comp[q] < 0 && Math.abs(UX[q] * UX[j] + UY[q] * UY[j]) > 0.87) { comp[q] = paths.length; st.push(q); }
      }
    }
    paths.push({ pix, peak });
  }
  const segs = [];
  for (const p of paths) {
    if (p.peak < hi * 0.6 || p.pix.length < mmpx(6)) continue;
    const pts = p.pix.map((j) => [j % W.w, (j / W.w) | 0]);
    for (const s of splitStraight(pts, mmpx(1.2))) {
      if (s.len < mmpx(7)) continue;
      let r = 0, sc = 0;
      for (const q of s.pts) { const i = q[1] * W.w + q[0]; r += R[i]; sc += S[i]; }
      segs.push({ ...s, strength: r / s.pts.length / hi, sigmaMm: sc / s.pts.length });
    }
  }
  return { W, T, k, segs, R, hi, V };
}

/** Recursively split a point set into straight pieces (PCA line, split at the worst residual). */
function splitStraight(pts, tol, depth = 0) {
  const n = pts.length;
  let mx = 0, my = 0; for (const p of pts) { mx += p[0]; my += p[1]; } mx /= n; my /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (const p of pts) { const dx = p[0] - mx, dy = p[1] - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), u = [Math.cos(th), Math.sin(th)];
  let t0 = Infinity, t1 = -Infinity, worst = 0, wt = 0;
  for (const p of pts) {
    const t = (p[0] - mx) * u[0] + (p[1] - my) * u[1], e = Math.abs(-(p[0] - mx) * u[1] + (p[1] - my) * u[0]);
    if (t < t0) t0 = t; if (t > t1) t1 = t;
    if (e > worst) { worst = e; wt = t; }
  }
  if (worst > tol && depth < 6 && n > 12) {
    const a = pts.filter((p) => (p[0] - mx) * u[0] + (p[1] - my) * u[1] < wt), b = pts.filter((p) => (p[0] - mx) * u[0] + (p[1] - my) * u[1] >= wt);
    if (a.length > 3 && b.length > 3) return [...splitStraight(a, tol, depth + 1), ...splitStraight(b, tol, depth + 1)];
  }
  // gaps along the line also split (two collinear bones)
  const ts = pts.map((p) => (p[0] - mx) * u[0] + (p[1] - my) * u[1]).sort((a, b) => a - b);
  for (let i = 1; i < ts.length; i++) if (ts[i] - ts[i - 1] > 4) {
    const cut = (ts[i] + ts[i - 1]) / 2;
    const a = pts.filter((p) => (p[0] - mx) * u[0] + (p[1] - my) * u[1] < cut), b = pts.filter((p) => (p[0] - mx) * u[0] + (p[1] - my) * u[1] >= cut);
    return [...splitStraight(a, tol, depth + 1), ...splitStraight(b, tol, depth + 1)];
  }
  return [{ pts, c: [mx, my], u, len: t1 - t0, a: [mx + u[0] * t0, my + u[1] * t0], b: [mx + u[0] * t1, my + u[1] * t1] }];
}

/**
 * Walk along a line through c (direction u) on the top-hat image and split it into bones at joint gaps.
 * Returns { t0, t1 (extent of the bone containing c, mm from c), prox/dist neighbours [{len}], prof } in mm.
 */
export function walkAxis(T, c, u, halfMm = 110) {
  const ds = 1, n = Math.round((2 * halfMm) / WORK_MM), off = -halfMm / WORK_MM;
  const nrm = [-u[1], u[0]], bandPx = Math.round(4.5 / WORK_MM);
  const prof = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = off + i * ds, px = c[0] + u[0] * t, py = c[1] + u[1] * t;
    // mean of the upper half of the values across a +-4.5 mm band (cortex-weighted, ignores the medulla dip)
    const vals = [];
    for (let v = -bandPx; v <= bandPx; v++) vals.push(samp(T, px + nrm[0] * v, py + nrm[1] * v));
    vals.sort((a, b) => b - a);
    let s = 0; const m = Math.ceil(vals.length * 0.35); for (let j = 0; j < m; j++) s += vals[j];
    prof[i] = s / m;
  }
  const p = smooth1(prof, 0.6 / WORK_MM);
  const i0 = Math.round(-off);
  return { p, i0, mmAt: (i) => (i - i0) * WORK_MM };
}

/** Bones along a profile: intervals separated by dips (joints) or low runs (ends). */
export function profileBones(p, ref) {
  const n = p.length, on = new Uint8Array(n);
  const hiT = 0.35 * ref;
  for (let i = 0; i < n; i++) on[i] = p[i] > hiT ? 1 : 0;
  // joints: local minima below 60% of both flanking maxima within 5 mm
  const r = Math.round(5 / WORK_MM), cuts = new Uint8Array(n);
  for (let i = 2; i < n - 2; i++) {
    if (!(p[i] <= p[i - 1] && p[i] <= p[i + 1])) continue;
    let a = 0, b = 0;
    for (let k = 1; k <= r; k++) { if (i - k >= 0) a = Math.max(a, p[i - k]); if (i + k < n) b = Math.max(b, p[i + k]); }
    if (p[i] < 0.62 * Math.min(a, b) && Math.min(a, b) > hiT) cuts[i] = 1;
  }
  const bones = []; let s = -1;
  for (let i = 0; i <= n; i++) {
    const inside = i < n && on[i] && !cuts[i];
    if (inside && s < 0) s = i;
    if (!inside && s >= 0) { if (i - s > 2) bones.push({ s, e: i - 1 }); s = -1; }
  }
  return bones;
}

/** Chamfer (3-4) distance to the nearest 0 pixel, in px. */
export function distT(mask, w, h) {
  const n = w * h, d = new Float32Array(n);
  for (let i = 0; i < n; i++) d[i] = mask[i] ? 1e9 : 0;
  const a = 1, b = Math.SQRT2;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; if (!d[i]) continue;
    let v = d[i];
    if (x > 0) v = Math.min(v, d[i - 1] + a); else v = Math.min(v, 1);
    if (y > 0) { v = Math.min(v, d[i - w] + a); if (x > 0) v = Math.min(v, d[i - w - 1] + b); if (x < w - 1) v = Math.min(v, d[i - w + 1] + b); } else v = Math.min(v, 1);
    d[i] = v;
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x; if (!d[i]) continue;
    let v = d[i];
    if (x < w - 1) v = Math.min(v, d[i + 1] + a); else v = Math.min(v, 1);
    if (y < h - 1) { v = Math.min(v, d[i + w] + a); if (x < w - 1) v = Math.min(v, d[i + w + 1] + b); if (x > 0) v = Math.min(v, d[i + w - 1] + b); } else v = Math.min(v, 1);
    d[i] = v;
  }
  return d;
}

/** Two-threshold Otsu (air | soft tissue | bone): returns [t1, t2] in [0,1]. */
function otsu3(vals) {
  const B = 64, H = new Float64Array(B); let n = 0;
  for (const v of vals) { H[Math.max(0, Math.min(B - 1, Math.floor(v * B)))]++; n++; }
  const P = new Float64Array(B + 1), S = new Float64Array(B + 1);
  for (let i = 0; i < B; i++) { P[i + 1] = P[i] + H[i]; S[i + 1] = S[i] + i * H[i]; }
  const cls = (a, b) => { const w = P[b] - P[a]; if (w <= 0) return 0; const m = (S[b] - S[a]) / w; return w * m * m; };
  let best = -1, t1 = 1, t2 = 2;
  for (let a = 1; a < B - 1; a++) for (let b = a + 1; b < B; b++) { const v = cls(0, a) + cls(a, b) + cls(b, B); if (v > best) { best = v; t1 = a; t2 = b; } }
  return [t1 / B, t2 / B];
}

function otsu(vals) {
  const H = new Float64Array(256); let n = 0;
  for (const v of vals) { H[Math.max(0, Math.min(255, Math.round(v * 255)))]++; n++; }
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * H[i];
  let sB = 0, wB = 0, best = 0, t = 128;
  for (let i = 0; i < 256; i++) { wB += H[i]; if (!wB) continue; const wF = n - wB; if (!wF) break; sB += i * H[i]; const mB = sB / wB, mF = (sum - sB) / wF, b = wB * wF * (mB - mF) ** 2; if (b > best) { best = b; t = i; } }
  return t / 255;
}

/**
 * Hand silhouette and digits on the working image. Returns { body, palm, digits[{tip, base, axis, len, wid, pix}] } (working px)
 * or null when the image has no usable air background (a tight crop).
 */
export function digits(W, V) {
  const { w, h } = W, n = w * h, px = (mm) => mm / WORK_MM;
  const G0 = gauss(W, px(1));
  // smooth air level (heel effect, uneven exposure): the local minimum over a wide window, smoothed
  const lowRes = rescale(G0, 8), mn = mk(lowRes.w, lowRes.h);
  const r8 = Math.max(2, Math.round(px(40) / 8));
  for (let y = 0; y < lowRes.h; y++) for (let x = 0; x < lowRes.w; x++) {
    let m = Infinity;
    for (let dy = -r8; dy <= r8; dy++) for (let dx = -r8; dx <= r8; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= lowRes.w || yy >= lowRes.h) continue; const v = lowRes.d[yy * lowRes.w + xx]; if (v < m) m = v; }
    mn.d[y * lowRes.w + x] = m;
  }
  const mnS = gauss(mn, r8 / 2), G = mk(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) G.d[y * w + x] = G0.d[y * w + x] - samp(mnS, (x + 0.5) / 8 - 0.5, (y + 0.5) / 8 - 0.5);
  const vals = []; for (let i = 0; i < n; i += 3) if (V.d[i] > 0.95) vals.push(Math.max(0, Math.min(1, G.d[i])));
  const [ta, tb] = otsu3(vals);
  // the air|tissue threshold sits low in the first gap: halfway between the air mode and Otsu's first cut
  const t = ta * 0.7;
  const body = new Uint8Array(n);
  let air = 0, tot = 0;
  for (let i = 0; i < n; i++) { if (V.d[i] <= 0.95) continue; tot++; if (G.d[i] > t) body[i] = 1; else air++; }
  if (air < 0.08 * tot) return null;
  // largest component(s) only, holes filled
  const lab = new Int32Array(n).fill(-1), sizes = [];
  for (let i = 0; i < n; i++) {
    if (!body[i] || lab[i] >= 0) continue;
    const st = [i], id = sizes.length; lab[i] = id; let c = 0;
    while (st.length) { const j = st.pop(); c++; const x = j % w, y = (j / w) | 0; for (const q of [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, y > 0 ? j - w : -1, y < h - 1 ? j + w : -1]) if (q >= 0 && body[q] && lab[q] < 0) { lab[q] = id; st.push(q); } }
    sizes.push(c);
  }
  const big = Math.max(...sizes);
  for (let i = 0; i < n; i++) if (body[i] && sizes[lab[i]] < 0.15 * big) body[i] = 0;
  // palm = opening by a disc wider than a digit
  const R = px(10.5);
  const dIn = distT(body, w, h), core = new Uint8Array(n);
  for (let i = 0; i < n; i++) core[i] = dIn[i] > R ? 0 : 1; // 1 = not core
  const dOut = distT(core, w, h), palm = new Uint8Array(n);
  for (let i = 0; i < n; i++) palm[i] = body[i] && dOut[i] <= R + 1 ? 1 : 0;
  // digits = body minus a slightly dilated palm
  const notPalm = new Uint8Array(n); for (let i = 0; i < n; i++) notPalm[i] = palm[i] ? 0 : 1;
  const dP = distT(notPalm, w, h);
  const dig = new Uint8Array(n); for (let i = 0; i < n; i++) dig[i] = body[i] && dP[i] > px(1.5) ? 1 : 0;
  const dl = new Int32Array(n).fill(-1), out = [];
  for (let i = 0; i < n; i++) {
    if (!dig[i] || dl[i] >= 0) continue;
    const st = [i], pix = []; dl[i] = out.length;
    while (st.length) { const j = st.pop(); pix.push(j); const x = j % w, y = (j / w) | 0; for (const q of [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, y > 0 ? j - w : -1, y < h - 1 ? j + w : -1]) if (q >= 0 && dig[q] && dl[q] < 0) { dl[q] = out.length; st.push(q); } }
    out.push(pix);
  }
  const res = [];
  for (const pix of out) {
    if (pix.length < px(12) * px(8)) continue;
    // base = pixels next to the palm; tip = farthest from the base
    let bx = 0, by = 0, bn = 0;
    for (const j of pix) if (dP[j] < px(3)) { bx += j % w; by += (j / w) | 0; bn++; }
    if (!bn) continue;
    const base = [bx / bn, by / bn];
    let tip = base, far = 0, edge = false;
    for (const j of pix) { const x = j % w, y = (j / w) | 0, d = Math.hypot(x - base[0], y - base[1]); if (d > far) { far = d; tip = [x, y]; } if (V.d[j] < 0.99 || x < 2 || y < 2 || x > w - 3 || y > h - 3) edge = true; }
    const len = far * WORK_MM;
    if (len < 15) continue;
    const axis = [(tip[0] - base[0]) / far, (tip[1] - base[1]) / far];
    res.push({ tip, base, axis, len, wid: (pix.length / far) * WORK_MM, area: pix.length, cut: edge, pix: null });
  }
  return { body, palm, digits: res, thr: t };
}

const ang = (u, v) => Math.acos(Math.min(1, Math.abs(u[0] * v[0] + u[1] * v[1]))) * 180 / Math.PI;

/** Merge collinear fragments (both cortices, pieces of one shaft) into shafts. */
export function mergeShafts(segs) {
  const px = (mm) => mm / WORK_MM, n = segs.length, par = segs.map((_, i) => i);
  const find = (i) => (par[i] === i ? i : (par[i] = find(par[i])));
  const lat = (p, s) => Math.abs(-(p[0] - s.c[0]) * s.u[1] + (p[1] - s.c[1]) * s.u[0]);
  const span = (s, o) => { const ta = (s.a[0] - o.c[0]) * o.u[0] + (s.a[1] - o.c[1]) * o.u[1], tb = (s.b[0] - o.c[0]) * o.u[0] + (s.b[1] - o.c[1]) * o.u[1]; return [Math.min(ta, tb), Math.max(ta, tb)]; };
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const A = segs[i], B = segs[j];
    if (ang(A.u, B.u) > 14) continue;
    if (lat(B.c, A) > px(3.5) || lat(A.c, B) > px(3.5)) continue;
    const [b0, b1] = span(B, A), a0 = -A.len / 2, a1 = A.len / 2;
    const gap = Math.max(b0 - a1, a0 - b1);
    if (gap > px(3)) continue;
    par[find(i)] = find(j);
  }
  const groups = new Map();
  for (let i = 0; i < n; i++) { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(segs[i]); }
  const out = [];
  for (const g of groups.values()) {
    // length-weighted direction (sign-aligned to the longest piece)
    g.sort((a, b) => b.len - a.len);
    const u0 = g[0].u; let ux = 0, uy = 0, cx = 0, cy = 0, W = 0, st = 0;
    for (const s of g) { const sg = s.u[0] * u0[0] + s.u[1] * u0[1] < 0 ? -1 : 1; ux += sg * s.u[0] * s.len; uy += sg * s.u[1] * s.len; cx += s.c[0] * s.len; cy += s.c[1] * s.len; W += s.len; st += s.strength * s.len; }
    const L = Math.hypot(ux, uy), u = [ux / L, uy / L], c = [cx / W, cy / W];
    let t0 = Infinity, t1 = -Infinity;
    for (const s of g) for (const p of [s.a, s.b]) { const t = (p[0] - c[0]) * u[0] + (p[1] - c[1]) * u[1]; if (t < t0) t0 = t; if (t > t1) t1 = t; }
    const cc = [c[0] + u[0] * (t0 + t1) / 2, c[1] + u[1] * (t0 + t1) / 2];
    out.push({ c: cc, u, len: t1 - t0, a: [cc[0] - u[0] * (t1 - t0) / 2, cc[1] - u[1] * (t1 - t0) / 2], b: [cc[0] + u[0] * (t1 - t0) / 2, cc[1] + u[1] * (t1 - t0) / 2], parts: g.length, strength: st / W, cover: W / Math.max(1, t1 - t0) });
  }
  return out;
}

/** Width (mm) of the bone across the shaft at its centre, from the top-hat cross profile. */
function shaftWidth(T, s, at = 0.5) {
  const px = (mm) => mm / WORK_MM, nrm = [-s.u[1], s.u[0]];
  const p = [s.a[0] + (s.b[0] - s.a[0]) * at, s.a[1] + (s.b[1] - s.a[1]) * at];
  const ws = [];
  for (const dt of [-px(3), 0, px(3)]) {
    const q = [p[0] + s.u[0] * dt, p[1] + s.u[1] * dt];
    const pr = smooth1(profile(T, q, nrm, 2 * Math.round(px(12)) + 1, 1, -Math.round(px(12))), 1);
    const mid = Math.round(px(12)), r3 = Math.round(px(3)); let pk = 0; for (let i = mid - r3; i <= mid + r3; i++) pk = Math.max(pk, pr[i]);
    let l = mid, r = mid;
    while (l > 0 && pr[l] > 0.3 * pk) l--;
    while (r < pr.length - 1 && pr[r] > 0.3 * pk) r++;
    ws.push((r - l) * WORK_MM);
  }
  ws.sort((a, b) => a - b);
  return ws[1];
}

/** Chain of collinear shafts beyond the end of s in direction d (array of shafts, nearest first). */
function chain(shafts, s, d, maxN = 4) {
  const px = (mm) => mm / WORK_MM, out = [];
  let cur = s, dir = d, used = new Set([s]);
  for (let k = 0; k < maxN; k++) {
    const end = [cur.c[0] + dir[0] * cur.len / 2, cur.c[1] + dir[1] * cur.len / 2];
    let best = null, bd = Infinity;
    for (const o of shafts) {
      if (used.has(o) || ang(o.u, dir) > 40 || o.len < px(6)) continue;
      const sg = o.u[0] * dir[0] + o.u[1] * dir[1] > 0 ? 1 : -1;
      const near = [o.c[0] - sg * o.u[0] * o.len / 2, o.c[1] - sg * o.u[1] * o.len / 2];
      const t = (near[0] - end[0]) * dir[0] + (near[1] - end[1]) * dir[1];
      const l = Math.abs(-(near[0] - end[0]) * dir[1] + (near[1] - end[1]) * dir[0]);
      if (t < -px(4) || t > px(26) || l > px(4) + 0.35 * Math.max(0, t)) continue;
      const cost = t + 2 * l;
      if (cost < bd) { bd = cost; best = { o, sg }; }
    }
    if (!best) break;
    out.push(best.o); used.add(best.o);
    cur = best.o; dir = [best.o.u[0] * best.sg, best.o.u[1] * best.sg];
  }
  return out;
}

/**
 * Stage A: candidate thumb metacarpals, best first. Each { s (shaft), d (distal direction), score, f (features) } in working px.
 */
export function findM1(r, D) {
  const px = (mm) => mm / WORK_MM;
  const shafts = mergeShafts(r.segs).filter((s) => s.len >= px(9));
  for (const s of shafts) s.wid = shaftWidth(r.T, s);
  // the finger direction: length-weighted dominant orientation of long shafts (mod 180)
  let cx = 0, cy = 0;
  for (const s of shafts) if (s.len > px(15)) { const th = 2 * Math.atan2(s.u[1], s.u[0]); cx += Math.cos(th) * s.len; cy += Math.sin(th) * s.len; }
  const dom = [Math.cos(Math.atan2(cy, cx) / 2), Math.sin(Math.atan2(cy, cx) / 2)];
  // thumb digit from the silhouette: the digit deviating most from the others (or the widest of one or two)
  let thumbDig = null;
  if (D && D.digits.length) {
    const ds = D.digits;
    let best = -Infinity;
    for (const d of ds) {
      const others = ds.filter((o) => o !== d);
      const dev = others.length ? Math.min(...others.map((o) => ang(o.axis, d.axis))) : 0;
      const sc = (others.length >= 2 ? dev : 0) + 1.2 * d.wid + (d.cut ? -8 : 0);
      if (sc > best) { best = sc; thumbDig = d; }
    }
  }
  const cands = [];
  for (const s of shafts) {
    for (const sg of [1, -1]) {
      const d = [s.u[0] * sg, s.u[1] * sg];
      const dist = chain(shafts, s, d), prox = chain(shafts, s, [-d[0], -d[1]]);
      const proxLong = prox.filter((o) => o.len > px(16)).length;
      const proxNear = prox.length && prox[0].len > px(16) ? 1 : 0;
      let par = 0;
      for (const o of shafts) {
        if (o === s || ang(o.u, s.u) > 18 || o.len < px(12)) continue;
        const l = Math.abs(-(o.c[0] - s.c[0]) * s.u[1] + (o.c[1] - s.c[1]) * s.u[0]), t = Math.abs((o.c[0] - s.c[0]) * s.u[0] + (o.c[1] - s.c[1]) * s.u[1]);
        if (l > px(7) && l < px(24) && t < px(25)) par++;
      }
      const f = { len: s.len * WORK_MM, wid: s.wid, nd: dist.length, np: prox.length, proxLong, proxNear, par, devDom: ang(s.u, dom), strength: s.strength, digit: 0 };
      if (thumbDig) {
        const tip = thumbDig.tip, ax = thumbDig.axis;
        const t = ((tip[0] - s.c[0]) * d[0] + (tip[1] - s.c[1]) * d[1]) * WORK_MM; // tip distance ahead of the shaft centre
        const l = Math.abs(-(tip[0] - s.c[0]) * d[1] + (tip[1] - s.c[1]) * d[0]) * WORK_MM;
        const al = d[0] * ax[0] + d[1] * ax[1];
        f.tipT = t; f.tipL = l; f.tipAlign = al;
        if (al > 0.6 && t > 45 && t < 115 && l < 30) f.digit = 1;
      }
      let score = 0;
      score += f.len > 14 && f.len < 50 ? 1 : -1;
      score += f.wid > 7.5 && f.wid < 17 ? 0.5 : -0.5;
      score += (f.wid - 9) * 0.15;
      score += f.nd === 1 || f.nd === 2 ? 1.5 : f.nd === 0 ? -0.3 : -1.2;
      score += f.proxNear ? -2.5 : 0;
      score -= 0.7 * Math.min(3, f.par);
      score += f.digit ? 3 : thumbDig ? -0.5 : 0;
      score += f.devDom > 15 ? 0.6 : 0;
      cands.push({ s, d, score, f, dist, prox });
    }
  }
  cands.sort((a, b) => b.score - a.score);
  return { cands, shafts, thumbDig, dom };
}

/** Plausibility of a stage-B result as the thumb metacarpal (higher = better) and its parts. */
export function m1Quality(rb, mmPerPx) {
  const m = rb.m1, q = {};
  q.len = m.lengthMm >= 30 && m.lengthMm <= 56 ? 1 : m.lengthMm >= 24 && m.lengthMm <= 62 ? 0 : -2;
  q.wid = m.widthMm >= 7 && m.widthMm <= 15 ? 0.5 : -1.5;
  q.mcp = m.mcp ? Math.min(1.5, m.mcp.depth * 25) : -1.5;
  q.cmc = m.cmc ? Math.min(1.5, m.cmc.depth * 25) : -1.5;
  q.canal = m.canalMm ? (m.canalMm / Math.max(1, m.widthMm) > 0.25 && m.canalMm / Math.max(1, m.widthMm) < 0.8 ? 0.6 : -0.3) : -0.6;
  q.dast = m.dastWidthMm >= 6 ? 0.5 : -0.3;
  q.axis = m.axisKept ? -0.8 : 0;
  q.sum = Object.values(q).reduce((a, b) => a + b, 0);
  return q;
}

/** Automatic landmarks for the X-ray planner. img = { w, h, gray, mmPerPx }; opts.seed = { head, base } skips stage A. */
export function autoLandmarks(img, opts = {}) {
  const warnings = [];
  const mm = img.mmPerPx || (Math.max(img.w, img.h) > 1500 ? 0.15 : 250 / Math.max(img.w, img.h));
  const { f, valid } = prepImage(img);
  let pick = null, A = null, r = null;
  const K = (p) => [p[0] * r.k, p[1] * r.k];
  if (opts.seed) {
    const rb = refineM1(f, opts.seed.head, opts.seed.base, mm);
    pick = { rb, q: m1Quality(rb, mm) };
  } else {
    r = shaftSegments(f, valid, mm);
    const D = digits(r.W, r.V);
    A = findM1(r, D);
    // stage-B verification of the best stage-A candidates
    const tried = [];
    for (const c of A.cands.slice(0, 14)) {
      const s = c.s, d = c.d, ext = 0.15 * s.len;
      const head = K([s.c[0] + d[0] * (s.len / 2 + ext), s.c[1] + d[1] * (s.len / 2 + ext)]);
      const base = K([s.c[0] - d[0] * (s.len / 2 + ext), s.c[1] - d[1] * (s.len / 2 + ext)]);
      const rb = refineM1(f, head, base, mm);
      const q = m1Quality(rb, mm);
      tried.push({ c, rb, q, total: 0.35 * q.sum + c.score });
    }
    tried.sort((a, b) => b.total - a.total);
    pick = tried[0] || null;
    if (opts.debug) A.tried = tried;
  }
  const out = { ok: !!pick, pts: {}, warnings, conf: pick ? (pick.total ?? pick.q.sum) : 0, mmPerPx: mm, scaleSource: img.mmPerPx ? 'dicom' : 'assumed' };
  if (pick) {
    Object.assign(out.pts, pick.rb.pts);
    warnings.push(...pick.rb.warnings);
    out.info = { m1: { ...pick.rb.m1, mcp: undefined, cmc: undefined }, q: pick.q };
  }
  if (opts.debug && A) out.debug = { cands: A.tried.slice(0, 6).map((t) => ({ a: t.rb.pts.m1base, b: t.rb.pts.m1head, score: t.total })) };
  return out;
}

// ───────────────────────── stage B: landmarks from a rough M1 axis ─────────────────────────

/** Straightened strip along the axis from p0 in direction u: rows = t (mm), cols = v (mm, + = left of u). */
function strip(f, p0, u, mmPerPx, t0, t1, vHalf, ds) {
  const nT = Math.round((t1 - t0) / ds) + 1, nV = Math.round((2 * vHalf) / ds) + 1, n = [-u[1], u[0]];
  const S = mk(nV, nT);
  for (let i = 0; i < nT; i++) {
    const t = (t0 + i * ds) / mmPerPx;
    for (let j = 0; j < nV; j++) {
      const v = (-vHalf + j * ds) / mmPerPx;
      S.d[i * nV + j] = samp(f, p0[0] + u[0] * t + n[0] * v, p0[1] + u[1] * t + n[1] * v);
    }
  }
  const toImg = (t, v) => [p0[0] + (u[0] * t + n[0] * v) / mmPerPx, p0[1] + (u[1] * t + n[1] * v) / mmPerPx];
  return { S, nT, nV, t0, ds, vHalf, toImg, row: (t) => (t - t0) / ds, col: (v) => (v + vHalf) / ds };
}

/** Outer cortical edges of a bone in a row profile around centre index c: [left, right] indices or null. */
function outerEdges(row, c, ds, maxHalfMm = 11, minHalfMm = 2.5) {
  const n = row.length, g = new Float32Array(n);
  for (let j = 1; j < n - 1; j++) g[j] = (row[j + 1] - row[j - 1]) / 2;
  const lo = Math.round(minHalfMm / ds), hi = Math.round(maxHalfMm / ds);
  let L = -1, gl = 0, R = -1, gr = 0;
  for (let k = lo; k <= hi; k++) {
    const a = Math.round(c - k), b = Math.round(c + k);
    if (a > 0 && g[a] > gl) { gl = g[a]; L = a; }
    if (b < n - 1 && -g[b] > gr) { gr = -g[b]; R = b; }
  }
  return L >= 0 && R >= 0 ? [L, R, gl, gr] : null;
}

/**
 * Endosteal edges between the outer edges [L, R]. Seen in projection, a cortical tube is brightest where the beam grazes
 * its inner surface (the longest chord through the cortex), so each cortical band's peak marks the endosteal radius.
 */
function canalEdges(row, L, R) {
  const c = (L + R) / 2, w = R - L;
  if (w < 8) return null;
  let pl = L + 1, pr = R - 1;
  for (let j = L + 1; j <= Math.round(L + 0.45 * w); j++) if (row[j] > row[pl]) pl = j;
  for (let j = R - 1; j >= Math.round(R - 0.45 * w); j--) if (row[j] > row[pr]) pr = j;
  let mn = Infinity; for (let j = pl; j <= pr; j++) mn = Math.min(mn, row[j]);
  if (row[pl] - mn < 0.01 || row[pr] - mn < 0.01 || pr - pl < 3) return null; // no visible medulla
  const sub = (j) => { const a = row[j - 1], b = row[j], d = row[j + 1], den = a - 2 * b + d; return den < 0 ? j + 0.5 * (a - d) / den : j; };
  return [sub(pl), sub(pr)];
}

const RADX = Math.PI / 180;
const median = (a) => { const b = a.filter(Number.isFinite).sort((x, y) => x - y); return b.length ? b[b.length >> 1] : NaN; };

/** Least-squares line v = a + b t through points [[t, v], ...] (robust: two passes trimming outliers). */
function fitLine(pts) {
  let P = pts;
  for (let pass = 0; pass < 3; pass++) {
    const n = P.length; if (n < 3) return null;
    let st = 0, sv = 0, stt = 0, stv = 0;
    for (const [t, v] of P) { st += t; sv += v; stt += t * t; stv += t * v; }
    const den = n * stt - st * st; if (Math.abs(den) < 1e-9) return null;
    const b = (n * stv - st * sv) / den, a = (sv - b * st) / n;
    const res = P.map(([t, v]) => Math.abs(v - a - b * t)), m = median(res);
    if (pass === 2) return { a, b, res: m };
    P = P.filter((_, i) => res[i] <= Math.max(2.5 * m, 1e-6));
  }
}

/** Robust centreline v = a + b t of the canal from its walls per level ({ t, w, l, r }), or null. */
export function canalLine(canals, tBase, L) {
  let P = canals.filter((c) => c.t <= tBase + Math.min(0.75 * L, 34)).map((c) => ({ t: c.t, v: (c.l + c.r) / 2, k: 1 / Math.max(2, c.w) ** 2 }));
  if (P.length < 8 || P[P.length - 1].t - P[0].t < 9) return null;
  let a = median(P.map((q) => q.v)), b = 0, res = 0;
  for (let it = 0; it < 8; it++) {
    let W = 0, st = 0, sv = 0, stt = 0, stv = 0;
    for (const q of P) { const r = q.v - a - b * q.t, k = q.k / (1 + (r / 0.6) ** 2); W += k; st += k * q.t; sv += k * q.v; stt += k * q.t * q.t; stv += k * q.t * q.v; }
    const den = stt - (st * st) / W; if (!(den > 1e-9)) return null;
    b = (stv - (st * sv) / W) / den; a = (sv - b * st) / W; res = median(P.map((q) => Math.abs(q.v - a - b * q.t)));
  }
  if (Math.abs(b) > Math.tan(12 * RADX) || res > 1.2) return null; // not a canal: a neighbour's cortex was followed
  return { a, b, n: P.length, res };
}

/** Bilinear value of a straightened strip at (t, v) in mm; NaN outside. */
const stripAt = (st, S) => (t, v) => {
  const r = (t - st.t0) / st.ds, c = (v + st.vHalf) / st.ds;
  return r < 0 || c < 0 || r > st.nT - 1 || c > st.nV - 1 ? NaN : samp(S, c, r);
};

/**
 * The straight joint gap that best explains the image near a point: position AND angle are searched together over the
 * full width of the surface. at(t, v): image in mm (t distal, v across); c: [t, v] search centre; ang0: central line
 * angle (deg, dt/dv = tan); offs: [from, to] along the normal (mm, + = distal); prior(angleDeg, off) in (0, 1].
 * A gap is dark with brighter bone within 3 mm on both sides; each column's depth is capped so that one strong column
 * (a sesamoid edge, an overlapping cortex) cannot tilt the line. Returns { ang, off, c, n, depth, cover } or null.
 */
export function gapLine(at, c, ang0, offs, { half = 6, spanDeg = 30, stepDeg = 3, prior = null, ds = 0.25 } = {}) {
  const D2R = Math.PI / 180, pad = Math.round(3 / ds), nW = Math.round((2 * half) / 0.75) + 1, nS = Math.round((offs[1] - offs[0]) / ds) + 1;
  const pass = (angs) => {
    let best = null;
    for (const a of angs) {
      const ca = Math.cos(a * D2R), sa = Math.sin(a * D2R); // line direction (t, v) = (sa, ca); normal, distal = (ca, -sa)
      const D = [];
      for (let k = 0; k < nW; k++) {
        const w = -half + k * 0.75, pr = new Float32Array(nS + 2 * pad), d = new Float32Array(nS);
        for (let i = 0; i < pr.length; i++) { const s = offs[0] + (i - pad) * ds; pr[i] = at(c[0] + sa * w + ca * s, c[1] + ca * w - sa * s); }
        for (let i = 0; i < nS; i++) {
          let p = -Infinity, q = -Infinity;
          for (let j = 1; j <= pad; j++) { const x = pr[i + pad - j], y = pr[i + pad + j]; if (x > p) p = x; if (y > q) q = y; }
          const v = Math.min(p, q) - pr[i + pad]; d[i] = Number.isFinite(v) ? Math.max(0, v) : 0;
        }
        D.push(d);
      }
      const col = new Float32Array(nW);
      for (let i = 0; i < nS; i++) {
        for (let k = 0; k < nW; k++) col[k] = D[k][i];
        const srt = Float32Array.from(col).sort(), p40 = srt[Math.floor(0.4 * nW)], cap = Math.max(2 * p40, 0.01);
        let m = 0, on = 0; for (let k = 0; k < nW; k++) { m += Math.min(col[k], cap); if (col[k] > 0.4 * p40 && col[k] > 0.004) on++; }
        const off = offs[0] + i * ds, sc = (0.5 * p40 + 0.5 * m / nW) * (prior ? prior(a, off) : 1);
        if (!best || sc > best.score) best = { score: sc, ang: a, off, depth: p40, cover: on / nW };
      }
    }
    return best;
  };
  const angs = []; for (let a = ang0 - spanDeg; a <= ang0 + spanDeg + 1e-6; a += stepDeg) angs.push(a);
  let b = pass(angs);
  if (!b) return null;
  const b2 = pass([-2, -1, 0, 1, 2].map((k) => b.ang + (k * stepDeg) / 3)); if (b2 && b2.score > b.score) b = b2;
  const ca = Math.cos(b.ang * D2R), sa = Math.sin(b.ang * D2R);
  return { ...b, c: [c[0] + ca * b.off, c[1] - sa * b.off], n: [ca, -sa], u: [sa, ca] };
}

/**
 * The bone edge on one side of a joint gap: per column the strongest brightening away from the gap (dir -1: proximal
 * bone, +1: distal), then a robust straight line through them, held close to the gap's own direction. Its ends are how
 * far the edge can be followed outward. Returns { ang, c, n, u, w: [from, to] (mm along u), g, res } or null.
 */
export function boneEdge(at, gap, dir, { maxHalf = 12, reach = 3, core = 6 } = {}) {
  const E = [];
  for (let w = -maxHalf; w <= maxHalf + 1e-6; w += 0.5) {
    let g = 0, sb = 0;
    for (let s = 0; s <= reach; s += 0.2) {
      const p = (q) => at(gap.c[0] + gap.u[0] * w + gap.n[0] * dir * q, gap.c[1] + gap.u[1] * w + gap.n[1] * dir * q);
      const d = p(s + 0.5) - p(s - 0.5); if (d > g) { g = d; sb = s; }
    }
    E.push({ w, g, s: sb });
  }
  const g0 = median(E.filter((e) => Math.abs(e.w) <= core / 2).map((e) => e.g));
  if (!(g0 > 0.008)) return null;
  // robust line s = a + b w over the core, weights by edge strength; the slope is shrunk toward the gap (0)
  let P = E.filter((e) => Math.abs(e.w) <= core && e.g > 0.3 * g0), a = 0, b = 0;
  if (P.length < 6) return null;
  for (let it = 0; it < 6; it++) {
    let W = 0, sw = 0, ss = 0, sww = 0, sws = 0;
    for (const e of P) { const r = e.s - a - b * e.w, k = Math.min(1, e.g / g0) * (it ? 1 / (1 + (r / 0.5) ** 2) : 1); W += k; sw += k * e.w; ss += k * e.s; sww += k * e.w * e.w; sws += k * e.w * e.s; }
    const lam = 4 * core, A = sww - (sw * sw) / W + lam; // ridge: ~4 columns' worth of "parallel to the gap"
    b = (sws - (sw * ss) / W) / A; a = (ss - b * sw) / W;
  }
  const follow = (sg) => { let last = 0, weak = 0; for (let w = 0.5; w <= maxHalf; w += 0.5) { const e = E.find((q) => Math.abs(q.w - sg * w) < 0.01); if (e && e.g > 0.35 * g0 && Math.abs(e.s - a - b * e.w) < 1.3) { last = w; weak = 0; } else if (++weak > 2) break; } return sg * last; };
  const w0 = follow(-1), w1 = follow(1), th = Math.atan(b * dir), ca = Math.cos(th), sa = Math.sin(th);
  // turn the gap frame by the fitted slope
  const u = [gap.u[0] * ca + gap.n[0] * sa, gap.u[1] * ca + gap.n[1] * sa], n = [gap.n[0] * ca - gap.u[0] * sa, gap.n[1] * ca - gap.u[1] * sa];
  const c = [gap.c[0] + gap.n[0] * dir * a, gap.c[1] + gap.n[1] * dir * a];
  return { c, n, u, w: [w0, w1], g: g0, ang: Math.atan2(u[0], u[1]) * 180 / Math.PI };
}

/**
 * Refine the M1 axis and read the planning landmarks. head0/base0: rough M1 distal/proximal ends (image px).
 * Returns { pts, m1: {...}, warnings, conf } with points in image px.
 */
export function refineM1(f, head0, base0, mmPerPx, opts = {}) {
  const warnings = [], ds = Math.max(0.12, Math.min(0.25, mmPerPx));
  let u = [head0[0] - base0[0], head0[1] - base0[1]];
  const L0 = Math.hypot(u[0], u[1]) * mmPerPx; u = [u[0] / (L0 / mmPerPx), u[1] / (L0 / mmPerPx)];
  let p0 = base0.slice();
  // 1. axis from the shaft edges (middle of the bone), two passes
  let wid = null, edgesRows = []; const out0 = {};
  for (let pass = 0; pass < 6; pass++) {
    const st = strip(f, p0, u, mmPerPx, -0.1 * L0, 1.1 * L0, 13, ds);
    const S = gauss(st.S, 0.35 / ds);
    const cen = [], widths = [];
    edgesRows = [];
    for (let t = 0.3 * L0; t <= 0.75 * L0; t += 0.5) {
      const i = Math.round(st.row(t)), row = S.d.subarray(i * st.nV, (i + 1) * st.nV);
      const e = outerEdges(row, st.col(0), ds);
      if (!e) continue;
      const v = ((e[0] + e[1]) / 2) * ds - st.vHalf, w = (e[1] - e[0]) * ds;
      if (w < 5 || w > 20) continue;
      cen.push([t, v]); widths.push(w); edgesRows.push({ t, L: e[0], R: e[1], row: Array.from(row) });
    }
    const ln = fitLine(cen);
    if (!ln) { warnings.push('M1 shaft edges not found: check the M1 axis.'); break; }
    wid = median(widths);
    // new axis: v = a + b t in the old frame
    // conservative: an overlapping neighbour (M2 base, sesamoid) can pull the edge fit; small corrections only
    // an overlapping neighbour (M2 base, sesamoid) can pull the edge fit: take clamped steps and require convergence
    const clamp = (x, m) => Math.max(-m, Math.min(m, x));
    ln.a = clamp(ln.a, 2.5); ln.b = clamp(ln.b, 0.11);
    out0.axisKept = pass === 5;
    const nOld = [-u[1], u[0]];
    const q0 = [p0[0] + nOld[0] * ln.a / mmPerPx, p0[1] + nOld[1] * ln.a / mmPerPx];
    const dir = [u[0] + nOld[0] * ln.b, u[1] + nOld[1] * ln.b], dl = Math.hypot(dir[0], dir[1]);
    u = [dir[0] / dl, dir[1] / dl]; p0 = q0;
    if (Math.abs(ln.a) < 0.2 && Math.abs(ln.b) < 0.005) break;
  }
  const out = { pts: {}, warnings, m1: { widthMm: wid, axisKept: !!out0.axisKept } };
  // 2. joints at both ends: dark gap along the axis inside the bone column
  const st = strip(f, p0, u, mmPerPx, -0.35 * L0 - 10, 1.25 * L0 + 6, 16, ds);
  const S = gauss(st.S, 0.3 / ds), nV = st.nV;
  const halfW = Math.max(2, 0.3 * (wid || 10));
  const colProfile = (v) => { const j = Math.round(st.col(v)), o = new Float32Array(st.nT); for (let i = 0; i < st.nT; i++) o[i] = S.d[i * nV + j]; return o; };
  // the gap: per column, a dark row flanked by brighter bone within 3 mm; the joint line is the (row, slope) whose
  // median depth across the bone is largest inside the search window (no pull toward the click: clicks a few mm off
  // must give the same joint)
  const r3 = Math.round(3 / ds);
  const jointLine = (tExp, win) => {
    const i0 = Math.max(r3, Math.round(st.row(tExp - win))), i1 = Math.min(st.nT - 1 - r3, Math.round(st.row(tExp + win)));
    if (i1 <= i0) return null;
    const vs = []; for (let v = -halfW; v <= halfW + 1e-6; v += 0.5) vs.push(v);
    const pad = Math.round(0.7 * halfW / ds) + 1, a0 = Math.max(r3, i0 - pad), a1 = Math.min(st.nT - 1 - r3, i1 + pad), nR = a1 - a0 + 1;
    const D = vs.map((v) => {
      const pr = colProfile(v), d = new Float32Array(nR);
      for (let i = a0; i <= a1; i++) {
        let a = 0, b = 0;
        for (let k = 1; k <= r3; k++) { if (pr[i - k] > a) a = pr[i - k]; if (pr[i + k] > b) b = pr[i + k]; }
        d[i - a0] = Math.min(a, b) - pr[i];
      }
      return d;
    });
    let best = { score: -1 };
    for (let slope = -0.6; slope <= 0.6 + 1e-6; slope += 0.1) {
      for (let i = i0; i <= i1; i++) {
        const ds_ = [];
        for (let k = 0; k < vs.length; k++) { const ii = Math.round(i + slope * vs[k] / ds) - a0; ds_.push(ii >= 0 && ii < nR ? D[k][ii] : 0); }
        ds_.sort((x, y) => x - y);
        const sc = ds_[Math.floor(ds_.length * 0.4)] - 0.002 * Math.abs(slope) * 10; // 40th percentile: most of the bone must show the gap
        if (sc > best.score) best = { score: sc, i, slope };
      }
    }
    if (best.score < 0.006) return null;
    return { t: st.t0 + best.i * ds, slope: best.slope * 1, n: vs.length, depth: best.score };
  };
  // wide windows, then re-centred on what was found (a fixed point: clicks a few mm apart give the same joint)
  const W = Math.max(7, 0.2 * L0);
  let distal = jointLine(L0, W), prox = jointLine(0, W);
  for (let it = 0; it < 2; it++) {
    if (distal) distal = jointLine(distal.t, W) || distal;
    if (prox) prox = jointLine(prox.t, W) || prox;
  }
  if (!distal) warnings.push('MCP joint not found: check the M1 head point.');
  if (!prox) warnings.push('CMC joint not found: check the M1 base point.');
  const tHead = distal ? distal.t : L0, tBase = prox ? prox.t : 0;
  out.pts.m1head = st.toImg(tHead, 0);
  out.pts.m1base = st.toImg(tBase, 0);
  const L = tHead - tBase;
  out.m1.lengthMm = L;
  out.m1.axis = u;
  out.m1.cmc = prox; out.m1.mcp = distal;
  // 3. canal: walls at every level from just above the base flare to the neck of the metacarpal
  let best = null;
  const canals = [];
  for (let t = tBase + 5; t <= tBase + 0.8 * L; t += 0.5) {
    const i = Math.round(st.row(t)); if (i < 0 || i >= st.nT) continue;
    const row = S.d.subarray(i * nV, (i + 1) * nV);
    const e = outerEdges(row, st.col(0), ds);
    if (!e) continue;
    const c = canalEdges(row, e[0], e[1]);
    if (!c) continue;
    const w = (c[1] - c[0]) * ds;
    if (w > 0.82 * (e[1] - e[0]) * ds || w < 1.2) continue; // a canal must sit inside its cortex
    canals.push({ t, w, l: c[0] * ds - st.vHalf, r: c[1] * ds - st.vHalf, ow: (e[1] - e[0]) * ds });
  }
  const shaft = canals.filter((c) => c.t >= tBase + 0.35 * L && c.t <= tBase + 0.65 * L);
  if (shaft.length >= 5) {
    // isthmus: smooth the width profile over 3 mm and take the minimum
    const sm = shaft.map((c) => { const near = shaft.filter((d) => Math.abs(d.t - c.t) <= 1.5); return { ...c, ws: median(near.map((d) => d.w)) }; });
    const lo = Math.min(...sm.map((c) => c.ws)), flat = sm.filter((c) => c.ws <= lo + 0.25);
    // an evenly wide canal has no single narrowest level: take the proximal end of the narrow stretch, where a tapering stem is
    // thickest and so limits the size, not whichever level wins by a hair
    const tm = flat[Math.floor(0.15 * flat.length)].t, near = flat.filter((c) => Math.abs(c.t - tm) <= 2.5), use = near.length ? near : flat;
    best = { t: tm, ws: lo, l: median(use.map((c) => c.l)), r: median(use.map((c) => c.r)) };
    out.pts.canalR = st.toImg(best.t, best.l); out.pts.canalU = st.toImg(best.t, best.r);
    out.m1.canalMm = best.ws; out.m1.isthmusFromBase = best.t - tBase;
  } else warnings.push('M1 canal walls not found: place the canal points by hand for stem sizing.');
  // the canal's centreline: a robust line through the midpoints between the walls, narrow levels weighing most (the snug
  // diaphysis steers a stem, the wide metaphysis barely does), as on CT
  const cl = canalLine(canals, tBase, L);
  if (cl) {
    const tp = tBase + 6, td = tBase + Math.min(0.75 * L, 32);
    out.pts.canalP = st.toImg(tp, cl.a + cl.b * tp); out.pts.canalD = st.toImg(td, cl.a + cl.b * td);
    out.m1.canalTiltDeg = Math.atan(cl.b) * 180 / Math.PI; out.m1.canalOffMm = cl.a + cl.b * (tBase + 0.5 * L); out.m1.canalLevels = cl.n; out.m1.canalResMm = cl.res;
  }
  // 4. DAST: the CMC gap as a straight line over the full width of the joint, then the trapezium's edge just proximal
  // of it. (Following the edge outward column by column drifted into the trapezium and tipped the surface by 20-40°.)
  const at = stripAt(st, S), gs = (x, m, sd) => Math.exp(-0.5 * ((x - m) / sd) ** 2);
  let gap = null;
  if (prox) {
    const a0 = Math.atan(prox.slope) * 180 / Math.PI;
    gap = gapLine(at, [prox.t, 0], 0, [-4, 4], { half: Math.max(5, Math.min(7, 0.6 * (wid || 10))), spanDeg: 36, prior: (a, o) => (0.35 + 0.65 * gs(a, 0, 18)) * (0.4 + 0.6 * gs(o, 0, 2.5)) });
    if (!gap) gap = { c: [prox.t, 0], ang: a0, u: [Math.sin(a0 * RADX), Math.cos(a0 * RADX)], n: [Math.cos(a0 * RADX), -Math.sin(a0 * RADX)], depth: prox.depth, cover: 0.4 };
    let e = boneEdge(at, gap, -1), ends = null;
    if (e && e.w[1] - e.w[0] >= 7) ends = e.w;
    else {
      // fall back to the M1 base width projected onto the joint line (congruent articular surfaces)
      const i = Math.round(st.row(tBase + 3)), row = S.d.subarray(i * nV, (i + 1) * nV), oe = outerEdges(row, st.col(0), ds, 13);
      if (oe) { e = { c: [gap.c[0] - 0.7 * gap.n[0], gap.c[1] - 0.7 * gap.n[1]], u: gap.u, n: gap.n, ang: gap.ang, g: 0 }; ends = [oe[0] * ds - st.vHalf, oe[1] * ds - st.vHalf]; }
      warnings.push('The trapezial surface edges were not clear: the DAST was taken from the M1 base width. Check both DAST points.');
    }
    const q = (w) => [e.c[0] + e.u[0] * w, e.c[1] + e.u[1] * w];
    const mid = ends && q((ends[0] + ends[1]) / 2);
    const sane = ends && Math.abs(mid[1]) < 8 && Math.abs(mid[0] - tBase) < 6 && ends[1] - ends[0] <= 24 && ends[1] - ends[0] >= 4;
    if (!sane) warnings.push('The distal trapezial surface was not found: place both DAST points by hand.');
    else {
      out.pts.dastR = st.toImg(...q(ends[1])); out.pts.dastU = st.toImg(...q(ends[0])); // which is radial does not matter to the plan
      out.m1.dastWidthMm = ends[1] - ends[0]; out.m1.dastAngDeg = e.ang; out.m1.cmcDepth = gap.depth; out.m1.cmcCover = gap.cover;
      // 5. PAST: the scaphotrapezial gap, a second line search one trapezium height (12.4 ± 1 mm on 37 wrists) proximal
      // of the DAST; it is tilted against the DAST by ±10° (SD), so its own angle has to be found, not assumed
      const g2 = gapLine(at, mid, e.ang, [-18, -7], { half: 4.5, spanDeg: 30, prior: (a, o) => (0.2 + 0.8 * gs(a, e.ang, 13)) * (0.15 + 0.85 * gs(o, -12.5, 2.4)) });
      const good = g2 && g2.depth > 0.012 && g2.cover >= 0.55;
      if (g2) { out.m1.sttDepth = g2.depth; out.m1.sttCover = g2.cover; }
      if (good) {
        const pe = boneEdge(at, g2, 1, { maxHalf: 8, core: 4.5 }) || { c: g2.c, u: g2.u, w: [-4, 4], ang: g2.ang };
        const w0 = Math.min(-3, Math.max(-7, pe.w[0])), w1 = Math.max(3, Math.min(7, pe.w[1])), pq = (w) => st.toImg(pe.c[0] + pe.u[0] * w, pe.c[1] + pe.u[1] * w);
        out.pts.pastR = pq(w1); out.pts.pastU = pq(w0);
        out.pts.stt = pq((w0 + w1) / 2);
        out.m1.trapHeightMm = -g2.off; out.m1.pastAngDeg = pe.ang;
      } else warnings.push('The scaphotrapezial joint (PAST) was not clear on this view: the cup is aligned to the distal surface for now. Place both PAST points by hand, or use a true AP (Robert) view of the thumb.');
    }
  }
  out.st = st; out.S = S;
  return out;
}

/**
 * True when bone looks darker than its surroundings along the rough M1 axis (inverted grey scale): compares the edge
 * strength of a bright shaft (intensity rising into it on both sides) with that of a dark one, row by row across M1.
 */
export function invertedVote(f, head, base, mmPerPx) {
  let u = [head[0] - base[0], head[1] - base[1]];
  const L = Math.hypot(u[0], u[1]) * mmPerPx; if (L < 5) return false;
  u = [u[0] * mmPerPx / L, u[1] * mmPerPx / L];
  const ds = 0.25, st = strip(f, base, u, mmPerPx, 0.3 * L, 0.7 * L, 13, ds), S = gauss(st.S, 0.35 / ds);
  let vote = 0, n = 0;
  for (let i = 0; i < st.nT; i += 4, n++) {
    const row = Array.from(S.d.subarray(i * st.nV, (i + 1) * st.nV)), inv = row.map((x) => 1 - x);
    const a = outerEdges(row, st.col(0), ds), b = outerEdges(inv, st.col(0), ds);
    const sa = a ? Math.min(a[2], a[3]) : 0, sb = b ? Math.min(b[2], b[3]) : 0;
    vote += sb > 1.3 * sa ? 1 : sa > 1.3 * sb ? -1 : 0;
  }
  return vote / Math.max(1, n);
}

/** Keys the assistant fills from the two M1 points. */
export const XR_AUTO_KEYS = ['canalR', 'canalU', 'canalP', 'canalD', 'dastR', 'dastU', 'pastR', 'pastU', 'stt'];

/**
 * Landmark assistant for the X-ray planner: from the user's rough M1 head and base clicks, place the canal, DAST and STT
 * points (and snap the M1 ends to the joint gaps when snap). f from prepImage; mmPerPx may be an estimate.
 * keep: keys the user placed by hand (left alone). net: the decoded landmark network (xrnet.js); it reads the two trapezial
 * surfaces and the canal, and the gap finder above is used only without it. Returns { pts, warnings, info }.
 */
export function xrAssist(f, pts, mmPerPx, { snap = true, keep = new Set(), inverted = null, net = null } = {}) {
  if (!pts.m1head || !pts.m1base) return { pts: {}, warnings: [], info: null };
  const attempt = (neg) => {
    let g = f;
    if (neg) { g = mk(f.w, f.h); for (let i = 0; i < f.d.length; i++) g.d[i] = 1 - f.d[i]; }
    const r = refineM1(g, pts.m1head, pts.m1base, mmPerPx), fr = net ? netFrame(net, g, r, pts, mmPerPx) : null;
    return { inv: neg, r, fr, doubt: fr ? fr.n.doubt : Infinity };
  };
  let t = attempt(inverted ?? invertedVote(f, pts.m1head, pts.m1base, mmPerPx) >= 0.55);
  // The vote only looks at the shaft and takes about one ordinary film in ten for a negative. The networks have only learned
  // positives, so when it says negative, or the reading is doubtful, the polarity they read better counts.
  if (net && inverted == null && (t.inv || t.doubt > 2 * NET_LIMITS.pastSd)) {
    const o = attempt(!t.inv);
    if (o.doubt + (o.inv ? 4 : 0) < t.doubt + (t.inv ? 4 : 0)) t = o;
  }
  const nl = t.fr ? useNet(t.r, t.fr, mmPerPx) : null;
  const { inv, r } = t;
  const out = {}, warnings = [...r.warnings];
  const moved = (k) => Math.hypot(r.pts[k][0] - pts[k][0], r.pts[k][1] - pts[k][1]) * mmPerPx;
  if (snap) for (const k of ['m1head', 'm1base']) if (r.pts[k] && !keep.has(k) && moved(k) < 12) out[k] = r.pts[k];
  for (const k of XR_AUTO_KEYS) if (r.pts[k] && !keep.has(k)) out[k] = r.pts[k];
  const m = r.m1;
  if (m.lengthMm < 25 || m.lengthMm > 70) warnings.push(`The M1 measures ${m.lengthMm.toFixed(0)} mm between the joint gaps: check the M1 points and the calibration.`);
  if (m.widthMm && (m.widthMm < 6 || m.widthMm > 18)) warnings.push(`The M1 shaft measures ${m.widthMm.toFixed(1)} mm wide: check the calibration.`);
  if (m.axisKept) warnings.push('The M1 axis could not be refined from the shaft edges: check the canal points.');
  if (inv) warnings.push('The image looks inverted (bone darker than soft tissue): the landmarks were found on the inverted grey scale.');
  return { pts: out, warnings, info: { lengthMm: m.lengthMm, widthMm: m.widthMm, canalMm: m.canalMm, dastWidthMm: m.dastWidthMm, trapHeightMm: m.trapHeightMm, cmcDepth: m.cmcDepth, cmcCover: m.cmcCover, sttDepth: m.sttDepth, sttCover: m.sttCover, net: nl, canalTiltDeg: m.canalTiltDeg, canalResMm: m.canalResMm, inverted: inv } };
}

export const NET_LIMITS = { pastSd: 5, dastSd: 6, pastDast: 40, canalApartMm: 1.5, canalWrongMm: 3, canalAxisMm: 8, strayMm: 6, strayDeg: 9, frameMm: 3, baseMm: 3.5 };

/** Where the networks should look: a quick reading from the refined M1 points, from the clicks, or from what they found there. */
function netFrame(net, g, r, pts, mmPerPx) {
  let head = r.pts.m1head || pts.m1head, base = r.pts.m1base || pts.m1base;
  const turn = (a, b, c, d) => { const u = [b[0] - a[0], b[1] - a[1]], v = [d[0] - c[0], d[1] - c[1]]; return Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1])) * 180 / Math.PI; };
  const off = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) * mmPerPx;
  const at = (x, y) => (x < 0 || y < 0 || x > g.w - 1 || y > g.h - 1 ? NaN : samp(g, x, y));
  const mid2 = ([a, b]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], base0 = base;
  const read = (h, b, o) => { const q = netLandmarks(net, at, h, b, mmPerPx, o); q.ok = q.mm.every((p) => p.every(Number.isFinite)); q.doubt = q.ok ? q.pastSd + q.dastSd : Infinity; q.h = h; q.b = b;
    // off the bone (or off the film) the networks agree with each other on nothing in particular: the trapezium must have its height,
    // and the joint must lie on the film near the M1 base
    if (q.ok) { const P = mid2(q.past), D = mid2(q.dast), t = off(P, D); if (t < 6 || t > 18 || Math.min(off(D, base0), off(D, pts.m1base)) > 15 || !Number.isFinite(at(D[0], D[1]))) q.doubt += 30; }
    return q; };
  // The refined M1 axis can slide onto a neighbour where bones overlap (thumb seen edge-on); but clicks can be well off too, and
  // the refinement then puts them right. When the two disagree, the reading on which the networks agree better among themselves counts.
  let n = read(head, base, { quick: true }), strayed = off(base, pts.m1base) > NET_LIMITS.strayMm || off(head, pts.m1head) > 2 * NET_LIMITS.strayMm || turn(base, head, pts.m1base, pts.m1head) > NET_LIMITS.strayDeg;
  if (strayed) {
    const c = read(pts.m1head, pts.m1base, { quick: true });
    if (n.doubt <= c.doubt + 1) strayed = false;
    else { n = c; head = pts.m1head; base = pts.m1base; }
  }
  // They read best with the joint in its usual place in the patch. When their own answer says it is not, read again from there.
  for (let k = 0; k < 2 && n.ok; k++) {
    const D = mid2(n.dast);
    if (off(D, n.b) <= NET_LIMITS.frameMm && n.doubt <= 2 * NET_LIMITS.pastSd) break;
    let u = [n.canal[2][0] - n.canal[0][0], n.canal[2][1] - n.canal[0][1]];
    if (turn([0, 0], u, n.b, n.h) > 25) u = [n.h[0] - D[0], n.h[1] - D[1]];
    const l = Math.hypot(...u) * mmPerPx, q = read([D[0] + u[0] / l * 44, D[1] + u[1] / l * 44], [D[0] + u[0] / l, D[1] + u[1] / l], { quick: true });
    if (!(q.doubt <= n.doubt + 1)) break;
    n = q;
  }
  return { n, head, base, clicks: pts, strayed, off, full: () => read(n.h, n.b, { first: n }) };
}

/** Replace the surfaces (and, where the wall finder has no answer, the canal) in r by the networks' full reading. */
function useNet(r, fr, mmPerPx) {
  const { head, strayed, off } = fr; let { base } = fr;
  if (strayed) { delete r.pts.m1head; delete r.pts.m1base; r.m1.lengthMm = off(head, base); }
  const n = fr.full();
  if (!n.ok) return null;
  const deg = (a, b) => { let d = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI; while (d > 90) d -= 180; while (d <= -90) d += 180; return d; };
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], mm = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) * mmPerPx;
  // the finder's remarks about the surfaces no longer apply
  r.warnings = r.warnings.filter((w) => !/trapezial surface|scaphotrapezial joint/.test(w));
  Object.assign(r.pts, { pastR: n.past[1], pastU: n.past[0], dastR: n.dast[1], dastU: n.dast[0], stt: mid(...n.past) });
  const pd = Math.abs(deg(n.mm[0], n.mm[1]) - deg(n.mm[2], n.mm[3])), h = mm(mid(...n.past), mid(...n.dast));
  r.m1.dastWidthMm = mm(...n.dast); r.m1.trapHeightMm = h;
  const doubt = [];
  if (n.pastSd > NET_LIMITS.pastSd) doubt.push(`the scaphotrapezial surface (PAST) reads differently by ±${n.pastSd.toFixed(0)}° between repeats`);
  if (pd > NET_LIMITS.pastDast) doubt.push(`the two trapezial surfaces differ by ${pd.toFixed(0)}°`);
  if (h < 6 || h > 18) doubt.push(`the trapezium measures ${h.toFixed(0)} mm between its surfaces (usually 8-14 mm)`);
  if (doubt.length) r.warnings.push(`Uncertain cup direction: ${doubt.join('; ')}. Check both PAST points before using this plan.`);
  if (n.dastSd > NET_LIMITS.dastSd) r.warnings.push('The distal trapezial surface is uncertain on this view: check both DAST points.');
  // M1 base: the finder takes the nearest dark gap for the joint line; a sure reading of the distal surface outranks it
  const D = mid(...n.dast), al = off(head, base) || 1, u = [(head[0] - base[0]) / al, (head[1] - base[1]) / al], along = ((D[0] - base[0]) * u[0] + (D[1] - base[1]) * u[1]) * mmPerPx * mmPerPx + 1;
  if (n.dastSd <= NET_LIMITS.dastSd && !doubt.length && Math.abs(along) > NET_LIMITS.baseMm) {
    base = [base[0] + u[0] * along, base[1] + u[1] * along]; r.pts.m1base = base; r.m1.lengthMm = off(head, base);
    r.warnings = r.warnings.filter((w) => !/CMC joint not found/.test(w));
  }
  // canal: the wall finder measures it over many levels; the network steps in when the walls were not found, and warns when they disagree
  // its canal line counts only when the reading is sure and the line runs inside the M1 (near the refined axis or the clicks);
  // otherwise the plan falls back on the M1 axis
  const wide = (a, b) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return Math.max(...n.canal.map((c) => Math.abs((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / L)) * mmPerPx; };
  const inside = !doubt.length && Math.min(wide(fr.base, head), wide(fr.clicks.m1base, fr.clicks.m1head)) < NET_LIMITS.canalAxisMm;
  let apart = null;
  if (r.pts.canalP && r.pts.canalD) {
    const a = r.pts.canalP, b = r.pts.canalD, L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    apart = Math.max(...n.canal.slice(1).map((c) => Math.abs(((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / L) * mmPerPx));
    if (inside && apart > (strayed ? NET_LIMITS.canalApartMm : NET_LIMITS.canalWrongMm)) {
      for (const k of ['canalR', 'canalU']) delete r.pts[k];
      r.pts.canalP = n.canal[0]; r.pts.canalD = n.canal[2]; r.m1.canalMm = null; r.m1.axisKept = false;
      r.warnings = r.warnings.filter((w) => !/canal walls|M1 shaft/.test(w));
      r.warnings.push('The outline of the thumb metacarpal is not clear on this view (overlap?), so the width of the canal was not read. Place the two canal wall points by hand for the stem size.');
    } else if (apart > NET_LIMITS.canalApartMm) r.warnings.push(`The middle of the canal is uncertain (two readings ${apart.toFixed(1)} mm apart): check the canal line on the film.`);
  } else if (inside) { r.pts.canalP = n.canal[0]; r.pts.canalD = n.canal[2]; }
  return { pastSd: n.pastSd, dastSd: n.dastSd, pastDastDeg: pd, trapHeightMm: h, canalApartMm: apart, strayed, spreadMm: n.spreadMm, canal: n.canal, uncertain: doubt.length > 0 };
}
