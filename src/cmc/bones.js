// Bone separation by shape: persistence watershed on the distance transform of the bone mask with joint valleys
// removed.
//
// Hand bones touch across narrow (often arthritic) joints, so at the bone threshold the carpus, metacarpal bases and
// trapezium come out as one solid piece. Intensity seeds alone are unreliable there (thin osteopenic cortex, sharp
// kernels), but two signals are robust together:
//   * joint valleys (jointcut.js): thin dark sheets between two bright plates. Removing them leaves a neck - or a
//     clean break - wherever a joint is;
//   * shape: each bone is a compact blob; its distance-to-surface field has one dominant peak, and two bones joined by
//     a neck give two peaks separated by a deep saddle.
// The watershed floods the distance field from the highest values down; when two basins meet, the younger one is
// merged unless its peak stands more than `persistMm` above the saddle (elder rule). Basins that still meet across a
// surface carrying no valley evidence are merged afterwards; tiny basins are absorbed by their biggest neighbour.
import { edtSquared } from '../core/morph.js';

export const BONES_DEFAULTS = {
  persistMm: 1.2, // a basin survives only if its peak stands this far above the saddle where it meets an older basin
  minPeakMm: 1.0, // peaks thinner than this cannot start a basin (cortical slivers, osteophyte tips)
  tubeNearShare: 0.75, // a long bone split across its shaft is re-joined if its contact carries less valley than this
  nearShare: 0.22, // two basins stay separate only if at least this share of their contact carries valley evidence
  minBoneMm3: 25,
};

/**
 * @param solid Uint8Array|Int32Array  >0 = bone (solid, marrow filled)
 * @param near Uint8Array  voxels on / next to a strong joint valley
 * @returns {{labels:Int32Array, count:number, basins:number, merged:number}}
 */
export function separateBones(solid, near, dims, voxel, opts = {}) {
  const o = { ...BONES_DEFAULTS, ...opts };
  const [nx, ny, nz] = dims, plane = nx * ny, N = plane * nz;
  // 1. mask without valleys, distance transform inside it
  const codes = new Uint8Array(N);
  let M = 0;
  for (let i = 0; i < N; i++) if (solid[i] > 0 && !near[i]) { codes[i] = 1; M++; }
  const lut = new Uint8Array(256); lut[0] = 1;
  const D2 = new Float32Array(N);
  edtSquared(codes, lut, dims, D2);
  // 2. bucket voxels by distance (0.05 mm bins), highest first
  const BIN = 0.05 / voxel; // in voxel units
  let maxD = 0;
  for (let i = 0; i < N; i++) if (codes[i]) { const d = Math.sqrt(D2[i]); D2[i] = d; if (d > maxD) maxD = d; } else D2[i] = 0;
  const NB = Math.ceil(maxD / BIN) + 2;
  const count = new Int32Array(NB + 1);
  for (let i = 0; i < N; i++) if (codes[i]) count[Math.min(NB - 1, (D2[i] / BIN) | 0)]++;
  const start = new Int32Array(NB + 1);
  for (let b = NB - 1, acc = 0; b >= 0; b--) { start[b] = acc; acc += count[b]; }
  const order = new Int32Array(M);
  const fill = start.slice();
  for (let i = 0; i < N; i++) if (codes[i]) order[fill[Math.min(NB - 1, (D2[i] / BIN) | 0)]++] = i;
  // 3. flood with union-find over basins (elder rule)
  const basin = new Int32Array(N); // 0 = unvisited
  const par = [0], peak = [0];
  const find = (a) => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
  const persist = o.persistMm / voxel, minPeak = o.minPeakMm / voxel;
  let merged = 0;
  const nb = new Int32Array(26);
  for (let k = 0; k < M; k++) {
    const v = order[k];
    const d = D2[v];
    const x = v % nx, t = (v / nx) | 0, y = t % ny, z = (t / ny) | 0;
    let nn = 0, up = 0, upD = -1;
    for (let dz = -1; dz <= 1; dz++) {
      const zz = z + dz; if (zz < 0 || zz >= nz) continue;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy; if (yy < 0 || yy >= ny) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx; if (xx < 0 || xx >= nx || (dx === 0 && dy === 0 && dz === 0)) continue;
          const u = xx + yy * nx + zz * plane;
          const b = basin[u];
          if (!b) continue;
          const r = find(b);
          // steepest ascent: the voxel belongs to the basin of its highest already-flooded neighbour
          const du = D2[u] / Math.hypot(dx, dy, dz);
          if (du > upD) { upD = du; up = r; }
          let seen = false; for (let q = 0; q < nn; q++) if (nb[q] === r) { seen = true; break; } if (!seen) nb[nn++] = r;
        }
      }
    }
    if (nn === 0) {
      const id = par.length; par.push(id); peak.push(d);
      basin[v] = id;
      continue;
    }
    // where basins meet, the younger merges into the older unless its peak stands persistMm above this saddle
    let eldest = nb[0];
    for (let q = 1; q < nn; q++) if (peak[nb[q]] > peak[eldest]) eldest = nb[q];
    for (let q = 0; q < nn; q++) {
      const r = nb[q];
      if (r === eldest) continue;
      if (peak[r] - d < persist || peak[r] < minPeak) { par[r] = eldest; merged++; }
    }
    basin[v] = find(up);
  }
  // 4. hand the removed valley voxels (and anything else in the solid mask) to neighbouring basins, nearest first
  let frontier = [];
  for (let i = 0; i < N; i++) if (basin[i]) { basin[i] = find(basin[i]); }
  for (let i = 0; i < N; i++) if (solid[i] > 0 && !basin[i]) frontier.push(i);
  for (let pass = 0; pass < 60 && frontier.length; pass++) {
    const assign = [];
    const rest = [];
    for (const v of frontier) {
      const x = v % nx, t = (v / nx) | 0, y = t % ny, z = (t / ny) | 0;
      let r = 0;
      if (x > 0 && basin[v - 1]) r = basin[v - 1];
      else if (x < nx - 1 && basin[v + 1]) r = basin[v + 1];
      else if (y > 0 && basin[v - nx]) r = basin[v - nx];
      else if (y < ny - 1 && basin[v + nx]) r = basin[v + nx];
      else if (z > 0 && basin[v - plane]) r = basin[v - plane];
      else if (z < nz - 1 && basin[v + plane]) r = basin[v + plane];
      if (r) assign.push(v, r); else rest.push(v);
    }
    for (let q = 0; q < assign.length; q += 2) basin[assign[q]] = assign[q + 1];
    if (!assign.length) break;
    frontier = rest;
  }
  const stat = { afterWatershed: 0, afterFlat: 0 };
  { const seen = new Set(); for (let i = 0; i < N; i++) if (basin[i]) seen.add(basin[i]); stat.afterWatershed = seen.size; }
  if (o.stage === 'watershed') { const L2 = new Int32Array(N); for (let i = 0; i < N; i++) L2[i] = basin[i] ? find(basin[i]) : 0; return { labels: L2, count: par.length - 1, ...stat }; }
  // 5. contact statistics between basins: total faces and faces with valley evidence
  const contact = new Map();
  const R = par.length;
  const size = new Float64Array(R);
  const mom = new Float64Array(R * 9); // sx sy sz sxx syy szz sxy sxz syz
  for (let v = 0; v < N; v++) {
    const a = basin[v];
    if (!a) continue;
    size[a]++;
    const x = v % nx, t = (v / nx) | 0, y = t % ny, z = (t / ny) | 0;
    const m9 = a * 9;
    mom[m9] += x; mom[m9 + 1] += y; mom[m9 + 2] += z; mom[m9 + 3] += x * x; mom[m9 + 4] += y * y; mom[m9 + 5] += z * z;
    mom[m9 + 6] += x * y; mom[m9 + 7] += x * z; mom[m9 + 8] += y * z;
    const test = (u) => {
      const b = basin[u];
      if (!b || b === a) return;
      const lo = a < b ? a : b, hi = a < b ? b : a;
      const key = lo * R + hi;
      let e = contact.get(key);
      if (!e) { e = { a: lo, b: hi, n: 0, near: 0, sx: 0, sy: 0, sz: 0 }; contact.set(key, e); }
      e.n++; e.sx += x; e.sy += y; e.sz += z;
      if (near[v] || near[u]) e.near++;
    };
    if (x < nx - 1) test(v + 1);
    if (y < ny - 1) test(v + nx);
    if (z < nz - 1) test(v + plane);
  }
  if (o.debugContacts) stat.contacts = [...contact.values()].filter((e) => e.n > 80).map((e) => [e.a, e.b, e.n, Math.round(100 * e.near / e.n), Math.round(size[e.a] * voxel ** 3), Math.round(size[e.b] * voxel ** 3)]);
  const p2 = new Int32Array(R);
  for (let r = 0; r < R; r++) p2[r] = r;
  const f2 = (a) => { while (p2[a] !== a) { p2[a] = p2[p2[a]]; a = p2[a]; } return a; };
  // merge across surfaces without valley evidence (largest flat contact first), weighing all surfaces between groups
  for (;;) {
    const acc = new Map();
    for (const e of contact.values()) {
      const a = f2(e.a), b = f2(e.b);
      if (a === b) continue;
      const key = a < b ? a * R + b : b * R + a;
      let g = acc.get(key);
      if (!g) { g = { a, b, n: 0, near: 0 }; acc.set(key, g); }
      g.n += e.n; g.near += e.near;
    }
    let pick = null;
    for (const g of acc.values()) {
      if (g.near >= o.nearShare * g.n) continue;
      const flat = g.n - g.near;
      if (!pick || flat > pick.flat) pick = { ...g, flat };
    }
    if (!pick) break;
    const big = size[pick.a] >= size[pick.b] ? pick.a : pick.b, small = big === pick.a ? pick.b : pick.a;
    p2[small] = big; size[big] += size[small]; for (let q = 0; q < 9; q++) mom[big * 9 + q] += mom[small * 9 + q]; merged++;
  }
  // long bones split across the shaft: the two pieces together form a straight rod and meet in its middle
  for (;;) {
    const acc = new Map();
    for (const e of contact.values()) {
      const a = f2(e.a), b = f2(e.b);
      if (a === b) continue;
      const key = a < b ? a * R + b : b * R + a;
      let g = acc.get(key);
      if (!g) { g = { a, b, n: 0, near: 0, sx: 0, sy: 0, sz: 0 }; acc.set(key, g); }
      g.n += e.n; g.near += e.near; g.sx += e.sx; g.sy += e.sy; g.sz += e.sz;
    }
    let pick = null;
    for (const g of acc.values()) {
      if (g.near >= o.tubeNearShare * g.n || g.n < 30) continue;
      const shape = rodShape(mom, size, g.a, g.b);
      if (!shape) continue;
      const L = shape.L * voxel, Dm = shape.D * voxel;
      if (L > 90 || L < 20 || L < 2.8 * Dm) continue;
      const cpos = shape.along([g.sx / g.n, g.sy / g.n, g.sz / g.n]); // -0.5..0.5 along the rod
      if (Math.abs(cpos) > 0.35) continue;
      if (!pick || g.n > pick.n) pick = g;
    }
    if (!pick) break;
    const big = size[pick.a] >= size[pick.b] ? pick.a : pick.b, small = big === pick.a ? pick.b : pick.a;
    p2[small] = big; size[big] += size[small]; for (let q = 0; q < 9; q++) mom[big * 9 + q] += mom[small * 9 + q]; merged++;
    stat.tubeMerges = (stat.tubeMerges || 0) + 1;
  }
  { const seen = new Set(); for (let r = 1; r < R; r++) if (size[f2(r)] > 0) seen.add(f2(r)); stat.afterFlat = seen.size; }
  // tiny basins into their biggest neighbour
  const minVox = o.minBoneMm3 / voxel ** 3;
  const byN = [...contact.values()].sort((a, b) => b.n - a.n);
  for (let pass = 0; pass < 3; pass++) for (const e of byN) {
    const a = f2(e.a), b = f2(e.b);
    if (a === b) continue;
    if (size[a] < minVox || size[b] < minVox) {
      const big = size[a] >= size[b] ? a : b, small = big === a ? b : a;
      p2[small] = big; size[big] += size[small]; for (let q = 0; q < 9; q++) mom[big * 9 + q] += mom[small * 9 + q]; merged++;
    }
  }
  // 6. relabel 1..n by size
  const roots = new Map();
  for (let r = 1; r < R; r++) { const q = f2(r); if (size[q] >= minVox || !roots.has(q)) roots.set(q, size[q]); }
  const sorted = [...roots.entries()].filter(([, s]) => s >= minVox).sort((a, b) => b[1] - a[1]);
  const id = new Int32Array(R);
  sorted.forEach(([q], k) => { id[q] = k + 1; });
  const labels = new Int32Array(N);
  for (let v = 0; v < N; v++) if (basin[v]) labels[v] = id[f2(basin[v])];
  return { labels, count: sorted.length, basins: R - 1, merged, ...stat };
}

/** PCA of the union of two basins from their moment sums: length/diameter (voxels) and a position mapper. */
function rodShape(mom, size, a, b) {
  const n = size[a] + size[b];
  if (n < 50) return null;
  const m = new Float64Array(9);
  for (let q = 0; q < 9; q++) m[q] = mom[a * 9 + q] + mom[b * 9 + q];
  const cx = m[0] / n, cy = m[1] / n, cz = m[2] / n;
  const C = [m[3] / n - cx * cx, m[6] / n - cx * cy, m[7] / n - cx * cz, m[6] / n - cx * cy, m[4] / n - cy * cy, m[8] / n - cy * cz, m[7] / n - cx * cz, m[8] / n - cy * cz, m[5] / n - cz * cz];
  // power iteration for the largest eigenvector, then the 2x2 remainder for the second eigenvalue
  let v = [1, 0.7, 0.3];
  for (let it = 0; it < 60; it++) {
    const w = [C[0] * v[0] + C[1] * v[1] + C[2] * v[2], C[3] * v[0] + C[4] * v[1] + C[5] * v[2], C[6] * v[0] + C[7] * v[1] + C[8] * v[2]];
    const l = Math.hypot(...w) || 1; v = [w[0] / l, w[1] / l, w[2] / l];
  }
  const l0 = v[0] * (C[0] * v[0] + C[1] * v[1] + C[2] * v[2]) + v[1] * (C[3] * v[0] + C[4] * v[1] + C[5] * v[2]) + v[2] * (C[6] * v[0] + C[7] * v[1] + C[8] * v[2]);
  const tr = C[0] + C[4] + C[8];
  const l1 = Math.max(1e-6, (tr - l0) / 2); // mean of the two smaller eigenvalues (cross-section)
  const L = Math.sqrt(12 * l0), D = 4 * Math.sqrt(l1);
  return { L, D, along: (p) => ((p[0] - cx) * v[0] + (p[1] - cy) * v[1] + (p[2] - cz) * v[2]) / L };
}
