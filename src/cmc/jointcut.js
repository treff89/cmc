// Joint-valley detector: marks voxels inside the bone mask that sit in a thin dark sheet between two bright plates.
//
// A joint between two bones that touch at the bone threshold (narrow or arthritic joint space, partial volume) is
// still visible in the CT as a valley: along some direction, the HU rises on BOTH sides within ~1.5 mm to
// subchondral-plate density. Marrow inside one bone has no such plates (or much weaker ones). The marked voxels are
// handed to split.js as connectivity blockers for its seed stage; its verification stage still decides which
// meeting surfaces are real joints, so a spurious valley inside one bone is merged again.
const DIRS = [];
for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
  if (dz > 0 || (dz === 0 && dy > 0) || (dz === 0 && dy === 0 && dx > 0)) DIRS.push([dx, dy, dz]);
}

/**
 * Hysteresis valley cut: depth map J (HU) = max over 13 directions of min(peak ahead, peak behind) - centre, where
 * the peaks are taken within reachMm; voxels with J >= depthHU (strong) seed the cut, which then extends through
 * 26-connected voxels with J >= lowHU (weak), so partial sheets along a joint close up into a full cut.
 * @param hu Int16Array (work grid HU, unsmoothed is best)
 * @param inMask (i) => boolean, voxel belongs to bone
 * @returns {{cut:Uint8Array, count:number}}
 */
export function jointValleys(hu, dims, voxel, thr, inMask, { reachMm = 1.4, depthHU = 160, lowHU = 70, plateHU = 260, lowPlateHU = 150, capHU = null, sheetRatio = 0.6 } = {}) {
  const [nx, ny, nz] = dims, plane = nx * ny, N = plane * nz;
  const J = new Int16Array(N); // 0 = not a valley candidate
  const cap = capHU ?? thr + 500;
  const plate = thr + plateHU, lowPlate = thr + lowPlateHU;
  const steps = DIRS.map(([dx, dy, dz]) => {
    const L = Math.hypot(dx, dy, dz) * voxel;
    const T = Math.max(1, Math.round(reachMm / L));
    return { off: dx + dy * nx + dz * plane, T, dx, dy, dz };
  });
  const cut = new Uint8Array(N);
  const stack = [];
  const depth = new Float64Array(13);
  const cosT = new Float64Array(169);
  for (let a = 0; a < 13; a++) for (let b = 0; b < 13; b++) {
    const [ax, ay, az] = DIRS[a], [bx, by, bz] = DIRS[b];
    cosT[a * 13 + b] = (ax * bx + ay * by + az * bz) / (Math.hypot(ax, ay, az) * Math.hypot(bx, by, bz));
  }
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const v = x + y * nx + z * plane;
    const c = hu[v];
    if (c > cap || !inMask(v)) continue;
    let best = 0, bestK = -1, nd = 0;
    for (let k = 0; k < steps.length; k++) {
      const s = steps[k];
      const T = s.T;
      depth[k] = 0;
      if (x + s.dx * T < 0 || x + s.dx * T >= nx || x - s.dx * T < 0 || x - s.dx * T >= nx) continue;
      if (y + s.dy * T < 0 || y + s.dy * T >= ny || y - s.dy * T < 0 || y - s.dy * T >= ny) continue;
      if (z + s.dz * T < 0 || z + s.dz * T >= nz || z - s.dz * T < 0 || z - s.dz * T >= nz) continue;
      let A = -32768, B = -32768;
      for (let t = 1; t <= T; t++) {
        const a = hu[v + t * s.off], b = hu[v - t * s.off];
        if (a > A) A = a;
        if (b > B) B = b;
      }
      const m = A < B ? A : B;
      if (m < lowPlate) continue;
      const d = m - c;
      depth[k] = m >= plate ? d : 0;
      if (d > best) best = d;
      if (m >= plate && d > (bestK < 0 ? 0 : depth[bestK])) bestK = k;
    }
    let strong = false;
    if (bestK >= 0 && depth[bestK] >= depthHU) {
      // sheet test: a joint is a valley along its normal only; a medullary canal (tube) or marrow between
      // trabeculae is also a valley across the best direction. Reject if a near-perpendicular direction is deep too.
      strong = true;
      const db = depth[bestK];
      for (let k = 0; k < steps.length; k++) if (k !== bestK && Math.abs(cosT[bestK * 13 + k]) < 0.5 && depth[k] >= sheetRatio * db) { strong = false; break; }
    }
    if (best >= lowHU) J[v] = best > 32767 ? 32767 : best;
    if (strong) { cut[v] = 1; stack.push(v); }
  }
  // strong valleys dilated by one voxel: evidence for split.js's joint verification
  const near = new Uint8Array(N);
  for (const v of stack) {
    const x = v % nx, t = (v / nx) | 0, y = t % ny, z = (t / ny) | 0;
    for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy, zz = z + dz;
      if (xx < 0 || yy < 0 || zz < 0 || xx >= nx || yy >= ny || zz >= nz) continue;
      near[xx + yy * nx + zz * plane] = 1;
    }
  }
  let n = stack.length;
  while (stack.length) {
    const v = stack.pop();
    const x = v % nx, t = (v / nx) | 0, y = t % ny, z = (t / ny) | 0;
    for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy, zz = z + dz;
      if (xx < 0 || yy < 0 || zz < 0 || xx >= nx || yy >= ny || zz >= nz) continue;
      const u = xx + yy * nx + zz * plane;
      if (cut[u] || !J[u]) continue;
      cut[u] = 1; n++; stack.push(u);
    }
  }
  return { cut, near, count: n };
}
