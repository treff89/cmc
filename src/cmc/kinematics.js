// Range of motion and impingement with the definitive implant.
//
// The prosthesis is a ball joint: the M1 (with stem and neck) rotates about the cup centre C. Fixed obstacles are every
// other bone (the trapezium after its flat cut, reaming and any osteophyte removal, plus M2, trapezoid, scaphoid...),
// held as a distance field in a crop around C. The moving body is the resected M1 (surface and cut face) and the neck
// and collar of the implant. Inside the prosthesis, the neck meets the liner/cup rim when the neck leaves the
// mobility cone (TOUCH: 116°, i.e. 58° from the cup axis).
//
// Positions are described anatomically: radial abduction RA (angle of the M1 axis from the M2 axis in the plane of the
// palm, toward radial) and palmar abduction PA (elevation of the M1 axis out of that plane, toward palmar). Axial
// rotation follows a simple opposition coupling (pronation grows with flexion/abduction toward opposition).
import { add, sub, mul, dot, cross, unit, len, perpTo, rotAxis, mvec, mmul, rotBetween, angle, RAD, DEG } from './vec.js';
import { worldToIndex, indexToWorld } from '../core/affine.js';

export const ROM_DEFAULTS = {
  cropMm: 24, // half-size of the obstacle crop around the cup centre
  contactMm: 0.3, // clearance below this is a contact
  raRange: [-10, 70], paRange: [-10, 70], stepDeg: 5,
  functional: { ra: 35, pa: 30, rRa: 20, rPa: 20 }, // assumed functional envelope (ellipse), editable in the app
  pronationPerDeg: 0.25, // opposition coupling: pronation (deg) per degree of (PA + flexion beyond the rest RA)
};

/** 3D squared EDT of the background-to-mask distance (Felzenszwalb & Huttenlocher), voxel units. */
function edt3(mask, dims) {
  const [nx, ny, nz] = dims, INF = 1e20, N = nx * ny * nz;
  const f = new Float64Array(N);
  for (let i = 0; i < N; i++) f[i] = mask[i] ? 0 : INF;
  const n = Math.max(nx, ny, nz);
  const g = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), zb = new Float64Array(n + 1);
  const pass = (len0, idx) => {
    for (let q = 0; q < len0; q++) g[q] = f[idx(q)];
    let k = 0; v[0] = 0; zb[0] = -INF; zb[1] = INF;
    for (let q = 1; q < len0; q++) {
      let s;
      for (;;) {
        const r = v[k];
        s = ((g[q] + q * q) - (g[r] + r * r)) / (2 * q - 2 * r);
        if (s <= zb[k]) { k--; if (k < 0) { k = 0; break; } } else break;
      }
      k++; v[k] = q; zb[k] = s; zb[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len0; q++) { while (zb[k + 1] < q) k++; const r = v[k]; d[q] = (q - r) * (q - r) + g[r]; }
    for (let q = 0; q < len0; q++) f[idx(q)] = d[q];
  };
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) { const b = nx * (y + ny * z); pass(nx, (q) => b + q); }
  for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) { const b = x + nx * ny * z; pass(ny, (q) => b + nx * q); }
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) { const b = x + nx * y; pass(nz, (q) => b + nx * ny * q); }
  return f;
}

/**
 * Obstacle field around the cup. `edits` remove bone: [{type:'cut', label, p, n}] keeps label voxels with
 * dot(x - p, n) <= 0; [{type:'sphere', p, r}] removes all bone inside; [{type:'cavity', test(x)}] removes where test.
 */
export function buildObstacles(seg, movingLabels, centre, edits, o = {}) {
  const { labels, grid } = seg;
  const half = o.cropMm || ROM_DEFAULTS.cropMm, vox = grid.voxel;
  const [nx, ny, nz] = grid.dims, plane = nx * ny;
  const c = worldToIndex(grid, centre).map(Math.round), r = Math.ceil(half / vox);
  const lo = c.map((x) => x - r), dims = [2 * r + 1, 2 * r + 1, 2 * r + 1];
  const N = dims[0] * dims[1] * dims[2];
  const lab = new Int32Array(N), mask = new Uint8Array(N);
  const moving = new Set(movingLabels);
  for (let k = 0; k < dims[2]; k++) for (let j = 0; j < dims[1]; j++) for (let i = 0; i < dims[0]; i++) {
    const x = lo[0] + i, y = lo[1] + j, z = lo[2] + k;
    if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) continue;
    const l = labels[x + nx * y + plane * z];
    if (l <= 0 || moving.has(l)) continue;
    const v = i + dims[0] * (j + dims[1] * k);
    const p = indexToWorld(grid, x, y, z);
    let keep = true;
    for (const e of edits) {
      if (e.type === 'cut' && e.label === l && dot(sub(p, e.p), e.n) > 0) { keep = false; break; }
      if (e.type === 'sphere' && (e.label == null || e.label === l) && (p[0] - e.p[0]) ** 2 + (p[1] - e.p[1]) ** 2 + (p[2] - e.p[2]) ** 2 <= e.r * e.r) { keep = false; break; }
      if (e.type === 'cavity' && (e.label == null || e.label === l) && e.test(p)) { keep = false; break; }
    }
    if (keep) { lab[v] = l; mask[v] = 1; }
  }
  const d2 = edt3(mask, dims);
  const dist = new Float32Array(N);
  for (let i = 0; i < N; i++) dist[i] = Math.sqrt(d2[i]) * vox;
  return { lo, dims, lab, mask, dist, grid };
}

/** Clearance (mm) at a world point: trilinear distance to the nearest fixed bone (0 inside bone). */
function clearanceAt(ob, p) {
  const [fi, fj, fk] = worldToIndex(ob.grid, p);
  const i = fi - ob.lo[0], j = fj - ob.lo[1], k = fk - ob.lo[2];
  const [dx, dy, dz] = ob.dims;
  if (i < 0 || j < 0 || k < 0 || i >= dx - 1 || j >= dy - 1 || k >= dz - 1) return 99;
  const i0 = Math.floor(i), j0 = Math.floor(j), k0 = Math.floor(k), a = i - i0, b = j - j0, c = k - k0;
  const v = i0 + dx * (j0 + dy * k0), D = ob.dist, s = dx * dy;
  const l00 = D[v] * (1 - a) + D[v + 1] * a, l10 = D[v + dx] * (1 - a) + D[v + dx + 1] * a;
  const l01 = D[v + s] * (1 - a) + D[v + s + 1] * a, l11 = D[v + s + dx] * (1 - a) + D[v + s + dx + 1] * a;
  return (l00 * (1 - b) + l10 * b) * (1 - c) + (l01 * (1 - b) + l11 * b) * c;
}

function labelNear(ob, p) {
  const [fi, fj, fk] = worldToIndex(ob.grid, p).map(Math.round);
  const i = fi - ob.lo[0], j = fj - ob.lo[1], k = fk - ob.lo[2];
  const [dx, dy, dz] = ob.dims;
  let best = 0, bd = Infinity;
  for (let dk = -2; dk <= 2; dk++) for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
    const a = i + di, b = j + dj, c = k + dk;
    if (a < 0 || b < 0 || c < 0 || a >= dx || b >= dy || c >= dz) continue;
    const l = ob.lab[a + dx * (b + dy * c)];
    if (l > 0) { const d = di * di + dj * dj + dk * dk; if (d < bd) { bd = d; best = l; } }
  }
  return best;
}

/** Moving body sample points in pre-op M1 coordinates: resected M1 surface + cut face, neck shaft and collar. */
export function movingBody(seg, m1Label, ev, sys, edits = []) {
  const { labels, grid } = seg;
  const [nx, ny, nz] = grid.dims, plane = nx * ny;
  const T = ev.stem.cut || ev.stem.top, ax = ev.stem.cutN || ev.stem.axis, vox = grid.voxel; // bone ends at the cut face (normal: M1 axis)
  const beak = ev.beak; // oblique volar-beak cut: plane through `p` with normal `n` (points into the removed side)
  const m1edits = edits.filter((e) => e.label === m1Label);
  const pts = [], kind = [];
  for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
    const v = x + nx * y + plane * z;
    if (labels[v] !== m1Label) continue;
    const p = indexToWorld(grid, x, y, z);
    const h = dot(sub(p, T), ax);
    if (h < 0) continue; // resected
    if (beak && dot(sub(p, beak.p), beak.n) > 0) continue;
    if (m1edits.length && m1edits.some((e) => (e.type === 'sphere' && (p[0] - e.p[0]) ** 2 + (p[1] - e.p[1]) ** 2 + (p[2] - e.p[2]) ** 2 <= e.r * e.r))) continue;
    const surf = labels[v - 1] !== m1Label || labels[v + 1] !== m1Label || labels[v - nx] !== m1Label || labels[v + nx] !== m1Label || labels[v - plane] !== m1Label || labels[v + plane] !== m1Label;
    const nearCut = h < vox * 1.2 || (beak && dot(sub(p, beak.p), beak.n) > -vox * 1.2);
    if (surf || nearCut) {
      if (h > 22) continue; // the distal shaft and head cannot reach the carpus
      pts.push(p); kind.push(0);
    }
  }
  // neck shaft (from the collar to the head) and collar rim
  const hd = ev.neck.head, nd = ev.neck.dir, L = ev.neck.length, rs = 1.25;
  const u = unit(perpTo(Math.abs(nd[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], nd)), w = cross(nd, u);
  for (let s = 1.0; s <= L - 2.2; s += 0.5) for (let k = 0; k < 12; k++) {
    const ph = (k / 12) * 2 * Math.PI;
    pts.push(add(add(ev.stem.top, mul(nd, s)), add(mul(u, rs * Math.cos(ph)), mul(w, rs * Math.sin(ph))))); kind.push(1);
  }
  const collarR = 3.2;
  const sax = ev.stem.axis, cu = unit(perpTo(u, sax)), cw = cross(sax, cu);
  for (let k = 0; k < 24; k++) {
    const ph = (k / 24) * 2 * Math.PI;
    pts.push(add(ev.stem.top, add(mul(cu, collarR * Math.cos(ph)), mul(cw, collarR * Math.sin(ph))))); kind.push(2);
  }
  void hd; void sys;
  return { pts, kind };
}

/** Anatomical direction of the M1 axis for radial abduction ra and palmar abduction pa (degrees). */
export function dirFor(frame, ra, pa) {
  const inPlane = add(mul(frame.distal, Math.cos(ra * RAD)), mul(frame.radial, Math.sin(ra * RAD)));
  return unit(add(mul(inPlane, Math.cos(pa * RAD)), mul(frame.palmar, Math.sin(pa * RAD))));
}
export function anglesOf(frame, d) {
  const pa = Math.asin(Math.max(-1, Math.min(1, dot(d, frame.palmar)))) * DEG;
  const ip = perpTo(d, frame.palmar);
  const ra = Math.atan2(dot(ip, frame.radial), dot(ip, frame.distal)) * DEG;
  return { ra, pa };
}

/**
 * Rotation (3x3) about the cup centre taking the post-op M1 from its scan pose to (ra, pa), with the opposition coupling
 * applied as a pronation about the new M1 axis.
 */
export function poseRotation(ctx, ra, pa, o = ROM_DEFAULTS) {
  const m0 = ctx.m1Axis;
  const d = dirFor(ctx.frame, ra, pa);
  const R1 = rotBetween(m0, d);
  const a0 = anglesOf(ctx.frame, m0);
  const pron = o.pronationPerDeg * ((pa - a0.pa) + Math.max(0, a0.ra - ra));
  return mmul(rotAxis(d, -pron * RAD * (ctx.side === 'L' ? -1 : 1)), R1);
}

/**
 * Sweep the (RA, PA) grid. Returns cells with clearance/what, the free region around the scan pose, the functional
 * envelope coverage and impingement sites.
 */
export function romSweep(ctx, ob, body, o = {}) {
  const O = { ...ROM_DEFAULTS, ...o, functional: { ...ROM_DEFAULTS.functional, ...(o.functional || {}) } };
  const C = ctx.centre, shift = ctx.shift, cupAxis = ctx.cupAxis, halfCone = ctx.coneDeg / 2;
  const rel = body.pts.map((p) => sub(add(p, shift), C)); // post-op scan pose, relative to C
  const neckRel = ctx.neckDir; // direction (rotates with M1)
  const ras = [], pas = [];
  for (let a = O.raRange[0]; a <= O.raRange[1] + 1e-9; a += O.stepDeg) ras.push(a);
  for (let a = O.paRange[0]; a <= O.paRange[1] + 1e-9; a += O.stepDeg) pas.push(a);
  const cells = [];
  const sites = new Map();
  for (const pa of pas) for (const ra of ras) {
    const R = poseRotation(ctx, ra, pa, O);
    let minC = Infinity, minK = -1;
    const hits = [];
    for (let i = 0; i < rel.length; i++) {
      const p = add(C, mvec(R, rel[i]));
      const cl = clearanceAt(ob, p);
      if (cl < minC) { minC = cl; minK = i; }
      if (cl < O.contactMm) hits.push(i);
    }
    const nd = mvec(R, neckRel);
    const coneAng = angle(nd, cupAxis);
    const cone = coneAng > halfCone;
    let what = 'free', label = 0;
    if (hits.length) {
      const pk = add(C, mvec(R, rel[minK]));
      label = labelNear(ob, pk);
      what = body.kind[minK] === 0 ? 'bone' : 'implant';
      for (const i of hits.length > 40 ? hits.filter((_, k) => k % Math.ceil(hits.length / 40) === 0) : hits) {
        const key = `${label}:${body.kind[i]}:${i}`;
        const s = sites.get(key) || { label, kind: body.kind[i], moving: i, n: 0, at: add(C, mvec(R, rel[i])) };
        s.n++; sites.set(key, s);
      }
    }
    if (cone && what === 'free') what = 'cone';
    cells.push({ ra, pa, clearance: minC, what, label, cone, coneAng, nHits: hits.length });
  }
  // functional envelope
  const f = O.functional;
  const inEnv = (c) => ((c.ra - f.ra) / f.rRa) ** 2 + ((c.pa - f.pa) / f.rPa) ** 2 <= 1;
  const env = cells.filter(inEnv);
  const blocked = env.filter((c) => c.what !== 'free');
  // free region connected to the scan pose
  const a0 = anglesOf(ctx.frame, ctx.m1Axis);
  const idx = (ra, pa) => cells.findIndex((c) => c.ra === ra && c.pa === pa);
  const snap = (x, r) => Math.max(r[0], Math.min(r[1], r[0] + Math.round((x - r[0]) / O.stepDeg) * O.stepDeg));
  // free region: grown from the free cell nearest the centre of the functional envelope
  let start = -1, sd = Infinity;
  cells.forEach((c, k) => { if (c.what !== 'free') return; const d = (c.ra - f.ra) ** 2 + (c.pa - f.pa) ** 2; if (d < sd) { sd = d; start = k; } });
  void snap; void idx(0, 0);
  const reach = new Uint8Array(cells.length);
  if (start >= 0) {
    const st = [start]; reach[start] = 1;
    while (st.length) {
      const k = st.pop(), c = cells[k];
      for (const [dr, dp] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const j = idx(c.ra + dr * O.stepDeg, c.pa + dp * O.stepDeg);
        if (j >= 0 && !reach[j] && cells[j].what === 'free') { reach[j] = 1; st.push(j); }
      }
    }
  }
  cells.forEach((c, k) => { c.reach = !!reach[k]; });
  // aggregate impingement sites per obstacle and moving part
  const agg = new Map();
  for (const s of sites.values()) {
    const key = `${s.label}:${s.kind}`;
    const a = agg.get(key) || { label: s.label, kind: s.kind, n: 0, sum: [0, 0, 0], pts: [] };
    a.n += s.n; a.sum = add(a.sum, mul(s.at, s.n));
    if (a.pts.length < 400) a.pts.push(s.at);
    agg.set(key, a);
  }
  const siteList = [...agg.values()].map((a) => ({ label: a.label, kind: a.kind, n: a.n, centre: mul(a.sum, 1 / a.n), pts: a.pts })).sort((x, y) => y.n - x.n);
  return {
    ras, pas, cells, scanPose: a0, functional: f,
    envelopeCells: env.length, envelopeBlocked: blocked.length, envelopeFreePct: env.length ? (100 * (env.length - blocked.length)) / env.length : 0,
    blockedBy: summarise(blocked), sites: siteList,
  };
}

function summarise(cells) {
  const m = {};
  for (const c of cells) { const k = c.what === 'cone' ? 'cone' : `${c.what}:${c.label}`; m[k] = (m[k] || 0) + 1; }
  return m;
}

/**
 * Bone that the moving body sweeps through within the functional envelope: fixed-bone voxels (of `labels` only) within
 * `marginMm` of the moving M1 at any envelope pose. Returns world points (voxel centres) to remove.
 */
export function sweptTrim(ctx, ob, body, allowedLabels, o = {}) {
  const O = { ...ROM_DEFAULTS, ...o, functional: { ...ROM_DEFAULTS.functional, ...(o.functional || {}) } };
  const margin = o.marginMm ?? 0.6, f = O.functional;
  const C = ctx.centre, rel = body.pts.map((p) => sub(add(p, ctx.shift), C));
  const [dx, dy, dz] = ob.dims, vox = ob.grid.voxel, s = dx * dy;
  const mark = new Uint8Array(dx * dy * dz);
  const rv = Math.ceil(margin / vox) + 1;
  const allow = new Set(allowedLabels);
  for (let pa = f.pa - f.rPa; pa <= f.pa + f.rPa + 1e-9; pa += O.stepDeg) for (let ra = f.ra - f.rRa; ra <= f.ra + f.rRa + 1e-9; ra += O.stepDeg) {
    if (((ra - f.ra) / f.rRa) ** 2 + ((pa - f.pa) / f.rPa) ** 2 > 1) continue;
    const R = poseRotation(ctx, ra, pa, O);
    for (let i = 0; i < rel.length; i++) {
      if (body.kind[i] === 2) continue;
      const p = add(C, mvec(R, rel[i]));
      if (clearanceAt(ob, p) > margin + vox) continue;
      const [fi, fj, fk] = worldToIndex(ob.grid, p);
      const ci = Math.round(fi) - ob.lo[0], cj = Math.round(fj) - ob.lo[1], ck = Math.round(fk) - ob.lo[2];
      for (let k = -rv; k <= rv; k++) for (let j = -rv; j <= rv; j++) for (let ii = -rv; ii <= rv; ii++) {
        const a = ci + ii, b = cj + j, c = ck + k;
        if (a < 0 || b < 0 || c < 0 || a >= dx || b >= dy || c >= dz) continue;
        const v = a + dx * b + s * c;
        if (!ob.mask[v] || mark[v] || !allow.has(ob.lab[v])) continue;
        const q = indexToWorld(ob.grid, a + ob.lo[0], b + ob.lo[1], c + ob.lo[2]);
        if (len(sub(q, p)) <= margin) mark[v] = 1;
      }
    }
  }
  const out = [];
  for (let v = 0; v < mark.length; v++) if (mark[v]) {
    const a = v % dx, b = ((v / dx) | 0) % dy, c = (v / s) | 0;
    out.push(indexToWorld(ob.grid, a + ob.lo[0], b + ob.lo[1], c + ob.lo[2]));
  }
  return out;
}

/** Context for kinematics from a plan evaluation. */
export function kinContext(id, ev, sys) {
  return {
    frame: id.frame, side: id.side,
    centre: ev.post.centre, shift: ev.post.translate,
    m1Axis: id.M1.axis, cupAxis: ev.cup.axis,
    neckDir: mul(ev.neck.dir, -1), // from the head toward the stem: the shaft direction seen from the cup
    coneDeg: sys.mobilityConeDeg ? sys.mobilityConeDeg.v : 116,
  };
}

/** Contacts (posed world points) and status at one position. */
export function poseContacts(ctx, ob, body, ra, pa, o = {}) {
  const O = { ...ROM_DEFAULTS, ...o };
  const C = ctx.centre, R = poseRotation(ctx, ra, pa, O);
  const pts = [], labels = {};
  let minC = Infinity;
  for (let i = 0; i < body.pts.length; i++) {
    const p = add(C, mvec(R, sub(add(body.pts[i], ctx.shift), C)));
    const cl = clearanceAt(ob, p);
    if (cl < minC) minC = cl;
    if (cl < O.contactMm) { pts.push(p); const l = labelNear(ob, p); labels[l] = (labels[l] || 0) + 1; }
  }
  const coneAng = angle(mvec(R, ctx.neckDir), ctx.cupAxis);
  return { ra, pa, R, contacts: pts.length > 600 ? pts.filter((_, k) => k % Math.ceil(pts.length / 600) === 0) : pts, labels, clearance: minC, coneAng, cone: coneAng > ctx.coneDeg / 2 };
}
