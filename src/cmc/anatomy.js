// Anatomy: name the bones around the thumb CMC joint and measure their axes and articular surfaces.
//
// Bones come from segment.js as labels with PCA statistics. Naming uses contacts and shape only (no atlas):
//   * long bones (metacarpals, phalanges, radius/ulna) are elongated; metacarpals have a compact (carpal) bone at one
//     end; the forearm bones are wider and usually cut by the edge of the scan;
//   * M1 is the metacarpal that diverges most from the others and is short and stout; if only one metacarpal is
//     found it is taken as M1 (thumb-centred scans);
//   * the trapezium is the compact bone with the largest contact at the M1 base; M2 is the metacarpal whose base is
//     nearest the trapezium; the trapezoid touches both; the scaphoid is the remaining compact bone in contact with
//     the trapezium on its proximal side.
// Frames: distal = M2 axis (base -> head), palmar = side of the M2/M3 plane on which the thumb lies, radial = toward
// M1. Articular surfaces are the voxels of one bone within `gapMm` of its partner, fitted with a plane.
import { indexToWorld } from '../core/affine.js';
import { add, sub, mul, dot, cross, unit, len, dist, pca3, fitPlane, angle, perpTo, DEG } from './vec.js';

const LONG_RATIO = 1.75;

/** Contacts between labelled bones (including gaps up to maxGap voxels along the grid axes). */
export function boneContacts(labels, dims, maxGap = 3) {
  const [nx, ny, nz] = dims, plane = nx * ny;
  const map = new Map();
  const offs = [1, nx, plane];
  for (let z = 0, v = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, v++) {
    const a = labels[v];
    if (a <= 0) continue;
    const c3 = [x, y, z];
    for (let ax = 0; ax < 3; ax++) {
      const lim = dims[ax];
      for (let g = 1; g <= maxGap; g++) {
        if (c3[ax] + g >= lim) break;
        const b = labels[v + g * offs[ax]];
        if (b === a) break;
        if (b <= 0) continue;
        const lo = Math.min(a, b), hi = Math.max(a, b), key = lo * 65536 + hi;
        let e = map.get(key);
        if (!e) { e = { a: lo, b: hi, n: 0, sx: 0, sy: 0, sz: 0 }; map.set(key, e); }
        e.n++; e.sx += x + 0.5 * g * (ax === 0); e.sy += y + 0.5 * g * (ax === 1); e.sz += z + 0.5 * g * (ax === 2);
        break;
      }
    }
  }
  return [...map.values()].map((e) => ({ a: e.a, b: e.b, n: e.n, ijk: [e.sx / e.n, e.sy / e.n, e.sz / e.n] }));
}

/** World-space points of one label (every `step`-th voxel). */
export function labelPoints(labels, grid, label, step = 1) {
  const [nx, ny, nz] = grid.dims;
  const pts = [];
  for (let z = 0; z < nz; z += step) for (let y = 0; y < ny; y += step) for (let x = 0; x < nx; x += step) {
    if (labels[x + nx * (y + ny * z)] === label) pts.push(indexToWorld(grid, x, y, z));
  }
  return pts;
}

/** Voxels of label `a` within `gapMm` of label `b` (world points) - an articular facing surface. */
export function facingSurface(labels, grid, a, b, gapMm = 2.0) {
  const [nx, ny, nz] = grid.dims, plane = nx * ny;
  const r = Math.max(1, Math.round(gapMm / grid.voxel));
  // mark b's voxels, dilate by r with a cheap separable box (Chebyshev) - fine for a contact patch
  const N = plane * nz;
  const out = [];
  // bounding box of b
  let x0 = nx, y0 = ny, z0 = nz, x1 = -1, y1 = -1, z1 = -1;
  for (let z = 0, v = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, v++) if (labels[v] === b) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  if (x1 < 0) return out;
  const bx0 = Math.max(0, x0 - r), by0 = Math.max(0, y0 - r), bz0 = Math.max(0, z0 - r);
  const bx1 = Math.min(nx - 1, x1 + r), by1 = Math.min(ny - 1, y1 + r), bz1 = Math.min(nz - 1, z1 + r);
  const r2 = r * r;
  const offs = [];
  for (let dz = -r; dz <= r; dz++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy + dz * dz <= r2) offs.push([dx, dy, dz]);
  for (let z = bz0; z <= bz1; z++) for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) {
    const v = x + nx * y + plane * z;
    if (labels[v] !== a) continue;
    // surface voxel of a?
    let surf = false;
    if (x === 0 || y === 0 || z === 0 || x === nx - 1 || y === ny - 1 || z === nz - 1) surf = true;
    else if (labels[v - 1] !== a || labels[v + 1] !== a || labels[v - nx] !== a || labels[v + nx] !== a || labels[v - plane] !== a || labels[v + plane] !== a) surf = true;
    if (!surf) continue;
    for (const [dx, dy, dz] of offs) {
      const xx = x + dx, yy = y + dy, zz = z + dz;
      if (xx < 0 || yy < 0 || zz < 0 || xx >= nx || yy >= ny || zz >= nz) continue;
      if (labels[xx + nx * yy + plane * zz] === b) { out.push(indexToWorld(grid, x, y, z)); break; }
    }
  }
  return out;
}

function bboxOfLabel(labels, dims, l) {
  const [nx, ny, nz] = dims;
  let x0 = nx, y0 = ny, z0 = nz, x1 = -1, y1 = -1, z1 = -1;
  for (let z = 0, v = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, v++) if (labels[v] === l) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  return x1 < 0 ? null : { min: [x0, y0, z0], max: [x1, y1, z1] };
}

/** Long-bone description: axis through the shaft, base/head ends. `toward` = point the base should face. */
export function longBone(pts, toward = null) {
  const p = pca3(pts);
  let a = unit(p.vecs[0]);
  let lo = Infinity, hi = -Infinity;
  for (const q of pts) { const d = dot(sub(q, p.c), a); if (d < lo) lo = d; if (d > hi) hi = d; }
  let endA = add(p.c, mul(a, hi)), endB = add(p.c, mul(a, lo));
  if (toward && dist(endB, toward) > dist(endA, toward)) { a = mul(a, -1); [endA, endB] = [endB, endA]; [lo, hi] = [-hi, -lo]; }
  // shaft axis: PCA of the middle 50% (excludes base and head flare)
  const L = hi - lo;
  const mid = pts.filter((q) => { const d = dot(sub(q, p.c), a); return d > lo + 0.25 * L && d < hi - 0.25 * L; });
  let axis = a, c = p.c;
  if (mid.length > 50) {
    const m = pca3(mid);
    axis = unit(m.vecs[0]);
    if (dot(axis, a) < 0) axis = mul(axis, -1);
    c = m.c;
  }
  // recompute ends along the shaft axis; base = most proximal point (B end, along -axis)
  let lo2 = Infinity, hi2 = -Infinity;
  for (const q of pts) { const d = dot(sub(q, c), axis); if (d < lo2) lo2 = d; if (d > hi2) hi2 = d; }
  return { centre: c, axis, length: hi2 - lo2, base: add(c, mul(axis, lo2)), head: add(c, mul(axis, hi2)) }; // axis points base -> head
}

/**
 * Identify the thumb-CMC bones.
 * @returns {object} { ok, warnings[], ids: {m1, trapezium, m2, trapezoid, scaphoid, m3}, bones:{...}, frame:{distal,palmar,radial}, side }
 */
export function identifyBones(seg, opts = {}) {
  const { labels, grid, bones } = seg;
  const warnings = [];
  const contacts = boneContacts(labels, grid.dims, Math.max(2, Math.round(1.2 / grid.voxel)));
  const byLabel = new Map(bones.map((b) => [b.label, b]));
  const partners = (l) => contacts.filter((c) => c.a === l || c.b === l).map((c) => ({ other: c.a === l ? c.b : c.a, n: c.n, at: indexToWorld(grid, ...c.ijk) }));
  for (const b of bones) {
    const [e0, e1, e2] = b.extents;
    b.long = e0 >= LONG_RATIO * e1 && e0 >= 18;
    b.compact = !b.long && b.volumeMm3 >= 500 && e0 < 40; // carpals (sesamoids are < ~300 mm³)
  }
  // metacarpal candidates: long, 30-80 mm, not too wide (forearm bones are wider and longer), one end on a compact bone
  const cands = [];
  for (const b of bones) {
    if (!b.long) continue;
    const L = b.extents[0];
    if (L < 28 || L > 85 || b.extents[1] > 24) continue;
    const ends = [add(b.centroid, mul(b.axes[0], L / 2)), add(b.centroid, mul(b.axes[0], -L / 2))];
    const ps = partners(b.label).filter((p) => p.n >= 15);
    let carpalEnd = -1, carpalN = 0;
    const longEnds = [0, 0], compactEnds = [0, 0];
    for (const p of ps) {
      const o = byLabel.get(p.other);
      if (!o) continue;
      const e = dist(p.at, ends[0]) < dist(p.at, ends[1]) ? 0 : 1;
      if (o.compact) { compactEnds[e] += p.n; if (p.n > carpalN) { carpalN = p.n; carpalEnd = e; } } else if (o.long) longEnds[e] += p.n;
    }
    if (carpalEnd < 0) continue;
    // a metacarpal head meets a phalanx (or nothing, if the scan stops); carpal bones have carpals all round
    if (compactEnds[1 - carpalEnd] > 0.35 * compactEnds[carpalEnd]) continue;
    cands.push({ b, base0: ends[carpalEnd], head0: ends[1 - carpalEnd], carpalN, distalLong: longEnds[1 - carpalEnd] });
  }
  if (!cands.length) return { ok: false, warnings: ['No metacarpal found next to a carpal bone. Is this a hand/wrist CT that includes the thumb base?'], contacts };
  for (const c of cands) c.dir = unit(sub(c.head0, c.base0));
  let m1;
  if (opts.m1Label) m1 = cands.find((c) => c.b.label === opts.m1Label) || null;
  if (!m1) {
    if (cands.length === 1) { m1 = cands[0]; warnings.push('Only one metacarpal found; taken as the thumb metacarpal.'); } else {
      const maxL = Math.max(...cands.map((c) => c.b.extents[0]));
      let best = -Infinity;
      for (const c of cands) {
        const others = cands.filter((o) => o !== c);
        const ang = others.reduce((s, o) => s + angle(c.dir, o.dir), 0) / others.length;
        const baseGap = Math.min(...others.map((o) => dist(c.base0, o.base0)));
        const stout = c.b.extents[1] / c.b.extents[0];
        // a metacarpal base sits in the carpal row next to the other bases; a phalanx resting on a sesamoid does not
        const score = ang / 25 + (1 - c.b.extents[0] / maxL) * 2 + stout * 2 - Math.max(0, baseGap - 22) / 4;
        c.m1score = score;
        if (score > best) { best = score; m1 = c; }
      }
    }
  }
  const m1Pts = labelPoints(labels, grid, m1.b.label);
  const M1 = longBone(m1Pts, m1.base0);
  // trapezium: compact bone with the largest contact near the M1 base
  const tps = partners(m1.b.label).map((p) => ({ ...p, o: byLabel.get(p.other) })).filter((p) => p.o && !p.o.long && dist(p.at, M1.base) < 0.45 * M1.length + 6);
  tps.sort((a, b) => b.n - a.n);
  const trap = tps[0] ? tps[0].o : null;
  if (!trap) return { ok: false, warnings: [...warnings, 'No trapezium found at the base of the thumb metacarpal.'], contacts, ids: { m1: m1.b.label } };
  if (trap.volumeMm3 > 4500) warnings.push(`The bone taken as the trapezium is large (${(trap.volumeMm3 / 1000).toFixed(1)} cm³); it may be merged with a neighbouring carpal. Check the 3D view.`);
  const trapPts = labelPoints(labels, grid, trap.label);
  const trapC = pca3(trapPts).c;
  // M2: other metacarpal with base nearest the trapezium
  let m2 = null, m2d = Infinity;
  for (const c of cands) if (c !== m1) { const d = dist(c.base0, trapC); if (d < m2d) { m2d = d; m2 = c; } }
  let M2 = null;
  if (m2 && m2d < 30) M2 = longBone(labelPoints(labels, grid, m2.b.label, 1), m2.base0);
  else { m2 = null; warnings.push('Second metacarpal not identified: arch and M1/M2 measurements unavailable.'); }
  // M3: metacarpal with base nearest M2's base
  let m3 = null;
  if (m2) { let d3 = Infinity; for (const c of cands) if (c !== m1 && c !== m2) { const d = dist(c.base0, m2.base0); if (d < d3 && d < 25) { d3 = d; m3 = c; } } }
  // trapezoid & scaphoid
  const trapPartners = partners(trap.label).map((p) => ({ ...p, o: byLabel.get(p.other) })).filter((p) => p.o && p.other !== m1.b.label);
  let trapezoid = null, scaphoid = null;
  if (m2) {
    const m2p = new Set(partners(m2.b.label).map((p) => p.other));
    const tz = trapPartners.filter((p) => p.o.compact && m2p.has(p.other)).sort((a, b) => b.n - a.n)[0];
    if (tz) trapezoid = tz.o;
  }
  {
    const prox = trapPartners.filter((p) => p.o.compact && (!trapezoid || p.other !== trapezoid.label) && (!m2 || p.other !== m2.b.label))
      .map((p) => ({ ...p, side: dot(sub(p.at, trapC), M1.axis) }))
      .filter((p) => p.side < 0)
      .sort((a, b) => b.n - a.n);
    if (prox[0]) scaphoid = prox[0].o;
  }
  // frame
  const distal = M2 ? M2.axis : M1.axis;
  let palmar, radial;
  if (M2) {
    let lat = m3 ? perpTo(sub(m3.base0, m2.base0), distal) : perpTo(sub(M2.base, M1.base), distal); // ulnar-ish
    lat = unit(lat);
    if (!m3) { // without M3: the ulnar direction is away from M1, measured at the heads (less palmar offset there)
      lat = unit(perpTo(sub(M2.head, M1.head), distal));
    }
    palmar = unit(cross(distal, lat));
    const m1side = dot(sub(M1.centre, M2.centre), palmar);
    if (m1side < 0) palmar = mul(palmar, -1); // the thumb lies palmar to the plane of the index and middle rays
    radial = unit(perpTo(sub(M1.centre, M2.centre), distal));
    radial = unit(perpTo(radial, palmar));
    if (dot(radial, sub(M1.centre, M2.centre)) < 0) radial = mul(radial, -1);
  } else {
    palmar = unit(perpTo(sub(trapC, M1.centre), distal));
    radial = unit(cross(palmar, distal));
  }
  // handedness: right hand has (distal x radial) . palmar < 0 in a right-handed world frame?
  // distal x radial points dorsal for a right hand and palmar for a left hand (palm facing the viewer).
  const side = dot(cross(distal, radial), palmar) > 0 ? 'L' : 'R';
  const out = {
    ok: true, warnings, contacts, side,
    ids: { m1: m1.b.label, trapezium: trap.label, m2: m2 ? m2.b.label : null, m3: m3 ? m3.b.label : null, trapezoid: trapezoid ? trapezoid.label : null, scaphoid: scaphoid ? scaphoid.label : null },
    M1, M2, frame: { distal, palmar, radial },
    trapezium: { centre: trapC, volumeMm3: trap.volumeMm3, pts: null },
    candidates: cands.map((c) => ({ label: c.b.label, score: c.m1score, length: c.b.extents[0] })),
  };
  return out;
}

/** Articular surfaces and derived trapezium measures. */
export function articularAnatomy(seg, id) {
  const { labels, grid } = seg;
  const r = { warnings: [] };
  const plane = (pts, towardPt) => {
    if (pts.length < 12) return null;
    const f = fitPlane(pts);
    let n = f.n;
    if (towardPt && dot(sub(towardPt, f.c), n) < 0) n = mul(n, -1);
    let ext = 0;
    for (const p of pts) ext = Math.max(ext, len(perpTo(sub(p, f.c), n)));
    return { c: f.c, n, n0: pts.length, radius: ext, axes: f.axes, pts };
  };
  const { m1, trapezium: tr, m2, trapezoid: tz, scaphoid: sc } = id.ids;
  // distal articular surface of the trapezium (facing M1) and the M1 base surface
  r.dast = plane(facingSurface(labels, grid, tr, m1, 2.2), id.M1.centre);
  r.m1base = plane(facingSurface(labels, grid, m1, tr, 2.2), id.trapezium.centre);
  if (!r.dast) r.warnings.push('Trapezio-metacarpal articular surface not found.');
  r.past = sc ? plane(facingSurface(labels, grid, tr, sc, 2.2), r.dast ? r.dast.c : id.M1.centre) : null; // normal points distally (into trapezium)
  if (r.past) r.past.n = mul(r.past.n, 1); // n points from the scaphoid facet into the trapezium (toward DAST)
  if (!r.past) r.warnings.push('Scaphotrapezial (proximal) articular surface not found; cup orientation falls back to the trapezium facet normal.');
  r.trast = tz ? plane(facingSurface(labels, grid, tr, tz, 2.2), null) : null;
  r.m2facet = m2 ? plane(facingSurface(labels, grid, tr, m2, 2.2), null) : null;
  // trapezium dimensions along the frame
  const tp = labelPoints(labels, grid, tr);
  id.trapezium.pts = tp;
  const span = (dir) => { let lo = Infinity, hi = -Infinity; for (const p of tp) { const d = dot(p, dir); if (d < lo) lo = d; if (d > hi) hi = d; } return hi - lo; };
  r.trapeziumSize = { distal: span(id.frame.distal), radial: span(id.frame.radial), palmar: span(id.frame.palmar) };
  // TRAST angle (Van Royen 2024): angle between the trapezoid facet and the proximal articular surface
  if (r.trast && r.past) r.trastAngle = 180 - angle(r.trast.n, r.past.n);
  if (r.m2facet) r.m2facetMm = 2 * r.m2facet.radius;
  // joint space and subluxation at the CMC: gap between facing surfaces; M1 base centre offset in the facet plane
  if (r.dast && r.m1base) {
    const n = r.dast.n;
    r.jointGapMm = Math.max(0, dot(sub(r.m1base.c, r.dast.c), n));
    const off = perpTo(sub(r.m1base.c, r.dast.c), n);
    r.subluxationMm = len(off);
    r.subluxationDir = { radial: dot(off, id.frame.radial), palmar: dot(off, id.frame.palmar) };
    r.subluxationPct = (100 * r.subluxationMm) / Math.max(8, 2 * r.m1base.radius);
  }
  return r;
}

export { DEG };
