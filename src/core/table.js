// Scanner table removal. A table, arm board or cradle runs through the whole scan with the same cross-section in every
// slice, so along the slice direction its density is constant; a bone's never is (cortex, marrow, joints, ends). Dense
// table shells (up to ~700 HU) were otherwise segmented as bone, upset the bone threshold and, on a large scan, could be
// hit instead of the thumb by a click on the preview.
import { len3 } from './affine.js';

export const TABLE = { minLengthMm: 60, minMeanHU: 90, maxSdHU: 110, airHU: -150, maxAirShare: 0.02, minWidthMm: 50, growMm: 2 };

/**
 * Erase the table from vol.data in place (set to air). Returns { voxels, columns } (0 when none was found).
 * Only columns that stay dense and even over the full scan, in a connected piece at least minWidthMm wide, are removed.
 */
export function removeTable(vol, P = TABLE) {
  const [nx, ny, nz] = vol.dims, d = vol.data, plane = nx * ny, sx = len3(vol.stepX), sy = len3(vol.stepY), sz = len3(vol.stepZ);
  if (nz < 20 || nz * sz < P.minLengthMm) return { voxels: 0, columns: 0 };
  const step = Math.max(1, Math.floor(nz / 160)), sum = new Float32Array(plane), sq = new Float32Array(plane), air = new Uint16Array(plane);
  let n = 0;
  for (let z = 0; z < nz; z += step, n++) for (let q = 0, o = z * plane; q < plane; q++, o++) { const v = d[o]; sum[q] += v; sq[q] += v * v; if (v < P.airHU) air[q]++; }
  const on = new Uint8Array(plane);
  for (let q = 0; q < plane; q++) { const m = sum[q] / n; if (m >= P.minMeanHU && air[q] <= P.maxAirShare * n && Math.sqrt(Math.max(0, sq[q] / n - m * m)) <= P.maxSdHU) on[q] = 1; }
  // connected pieces (8-neighbours, bridging one pixel): keep those as wide as a table
  const lab = new Int32Array(plane), keep = new Uint8Array(plane), stack = [];
  let columns = 0;
  for (let s = 0; s < plane; s++) {
    if (!on[s] || lab[s]) continue;
    const piece = [s]; lab[s] = 1; stack.push(s);
    let x0 = nx, x1 = 0, y0 = ny, y1 = 0;
    while (stack.length) {
      const q = stack.pop(), x = q % nx, y = (q / nx) | 0;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const xx = x + a, yy = y + b; if (xx < 0 || yy < 0 || xx >= nx || yy >= ny) continue; const r = xx + nx * yy; if (on[r] && !lab[r]) { lab[r] = 1; stack.push(r); piece.push(r); } }
    }
    if (Math.hypot((x1 - x0) * sx, (y1 - y0) * sy) < P.minWidthMm) continue;
    for (const q of piece) keep[q] = 1; columns += piece.length;
  }
  if (!columns) return { voxels: 0, columns: 0 };
  // its blurred rim goes too
  const gx = Math.ceil(P.growMm / sx), gy = Math.ceil(P.growMm / sy), cols = [];
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    let hit = false;
    for (let b = -gy; b <= gy && !hit; b++) for (let a = -gx; a <= gx; a++) { const xx = x + a, yy = y + b; if (xx >= 0 && yy >= 0 && xx < nx && yy < ny && keep[xx + nx * yy]) { hit = true; break; } }
    if (hit) cols.push(x + nx * y);
  }
  for (let z = 0; z < nz; z++) { const o = z * plane; for (const q of cols) d[o + q] = -1000; }
  return { voxels: cols.length * nz, columns };
}
