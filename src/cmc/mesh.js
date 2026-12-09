// Bone surfaces for the viewer: one mesh per bone from its solid crop, with surgical edits applied as CSG on a smooth
// field so that saw cuts and reamed cavities come out flat and sharp:
//   planes  [{p, n}]           keep the side where dot(x - p, n) <= 0
//   cavity  {rim, axis, profile, radialU, palmarU}   remove the revolved cup volume (z in [-h, 0], r < R(z))
//   spheres [{p, r}]           remove (osteophyte brush)
//   voxels  [x, y, z, ...]     remove (auto-trim), world coordinates of voxel centres
import { marchingCubes } from '../core/mcubes.js';
import { taubinSmooth } from '../core/meshops.js';
import { gaussianBlurInt16 } from '../core/morph.js';
import { worldToIndex } from '../core/affine.js';
import { solidBone } from './anatomy.js';

const SCALE = 100; // field units per mm for analytic edits

export function boneMesh(seg, label, edits = {}, o = {}) {
  const solid = o.solid || solidBone(seg, label, { closeVox: o.closeVox ?? 2 });
  if (!solid) return null;
  const { grid } = seg;
  const [cx, cy, cz] = solid.dims, cp = cx * cy, n = cp * cz;
  const [x0, y0, z0] = solid.o;
  const stride = o.stride || 1;
  // binary mask with voxel/sphere removals, then a smooth field
  const m = solid.mask.slice();
  const vw = (i, j, k) => world(grid, i + x0, j + y0, k + z0);
  if (edits.voxels && edits.voxels.length) {
    const V = edits.voxels;
    for (let q = 0; q < V.length; q += 3) {
      const [fi, fj, fk] = worldToIndex(grid, [V[q], V[q + 1], V[q + 2]]);
      const i = Math.round(fi) - x0, j = Math.round(fj) - y0, k = Math.round(fk) - z0;
      if (i >= 0 && j >= 0 && k >= 0 && i < cx && j < cy && k < cz) m[i + cx * j + cp * k] = 0;
    }
  }
  if (edits.spheres && edits.spheres.length) {
    for (const s of edits.spheres) {
      const [ci, cj, ck] = worldToIndex(grid, s.p).map((x, a) => Math.round(x) - solid.o[a]);
      const r = Math.ceil(s.r / grid.voxel) + 1;
      for (let k = Math.max(0, ck - r); k <= Math.min(cz - 1, ck + r); k++) for (let j = Math.max(0, cj - r); j <= Math.min(cy - 1, cj + r); j++) for (let i = Math.max(0, ci - r); i <= Math.min(cx - 1, ci + r); i++) {
        const p = vw(i, j, k);
        if ((p[0] - s.p[0]) ** 2 + (p[1] - s.p[1]) ** 2 + (p[2] - s.p[2]) ** 2 <= s.r * s.r) m[i + cx * j + cp * k] = 0;
      }
    }
  }
  let F = new Int16Array(n);
  for (let v = 0; v < n; v++) F[v] = m[v] ? 100 : -100;
  F = gaussianBlurInt16(F, solid.dims, o.sigma ?? 0.7);
  // analytic edits
  const planes = edits.planes || [], cav = edits.cavity || null;
  if (planes.length || cav) {
    for (let k = 0; k < cz; k++) for (let j = 0; j < cy; j++) for (let i = 0; i < cx; i++) {
      const v = i + cx * j + cp * k;
      if (F[v] < -60) continue;
      const p = vw(i, j, k);
      let f = F[v];
      for (const pl of planes) {
        const d = -((p[0] - pl.p[0]) * pl.n[0] + (p[1] - pl.p[1]) * pl.n[1] + (p[2] - pl.p[2]) * pl.n[2]);
        f = Math.min(f, clamp16(d * SCALE));
      }
      if (cav) f = Math.min(f, clamp16(cavityDistance(cav, p) * SCALE));
      F[v] = f === 0 ? -1 : f;
    }
  }
  for (let v = 0; v < n; v++) if (F[v] === 0) F[v] = -1;
  let field = F, dims = solid.dims;
  if (stride > 1) {
    const dx = Math.ceil(cx / stride), dy = Math.ceil(cy / stride), dz = Math.ceil(cz / stride);
    field = new Int16Array(dx * dy * dz);
    for (let k = 0; k < dz; k++) for (let j = 0; j < dy; j++) for (let i = 0; i < dx; i++) {
      const s = F[Math.min(cx - 1, i * stride) + cx * Math.min(cy - 1, j * stride) + cp * Math.min(cz - 1, k * stride)];
      field[i + dx * (j + dy * k)] = s === 0 ? -1 : s;
    }
    dims = [dx, dy, dz];
  }
  const mc = marchingCubes(field, dims, null);
  if (!mc.indices.length) return null;
  const pos = mc.positions;
  const nv = pos.length / 3;
  for (let q = 0; q < nv; q++) {
    const i = pos[3 * q] * stride, j = pos[3 * q + 1] * stride, k = pos[3 * q + 2] * stride;
    const w = world(grid, i + x0, j + y0, k + z0);
    pos[3 * q] = w[0]; pos[3 * q + 1] = w[1]; pos[3 * q + 2] = w[2];
  }
  const positions = new Float32Array(pos), indices = new Uint32Array(mc.indices);
  if (o.smooth !== 0) taubinSmooth(positions, indices, o.smooth ?? 6);
  // keep outward winding when the patient frame is left-handed
  if (det(grid) < 0) for (let t = 0; t < indices.length; t += 3) { const a = indices[t + 1]; indices[t + 1] = indices[t + 2]; indices[t + 2] = a; }
  return { label, positions, indices };
}

/** Signed distance (mm, + outside) to the revolved cup body (approximate, exact on the axis-aligned faces). */
export function cavityDistance(cav, p) {
  const d = [p[0] - cav.rim[0], p[1] - cav.rim[1], p[2] - cav.rim[2]];
  const z = d[0] * cav.axis[0] + d[1] * cav.axis[1] + d[2] * cav.axis[2];
  const rx = d[0] - z * cav.axis[0], ry = d[1] - z * cav.axis[1], rz = d[2] - z * cav.axis[2];
  const r = Math.hypot(rx, ry, rz);
  const prof = cav.profile, h = -prof[prof.length - 1][1];
  if (z > 0.6) return z - 0.6 + Math.max(0, r - prof[0][0]); // above the rim (the flat cut removes this anyway)
  if (z < -h) return -h - z + Math.max(0, r - prof[0][0]);
  // radius of the profile at height z
  let R = 0;
  for (let i = 1; i < prof.length; i++) {
    const [r0, z0] = prof[i - 1], [r1, z1] = prof[i];
    if ((z <= z0 && z >= z1) || (z >= z0 && z <= z1)) { const t = z1 === z0 ? 0 : (z - z0) / (z1 - z0); R = r0 + (r1 - r0) * t; break; }
  }
  if (z > 0) R = prof[0][0];
  const radial = r - R, bottom = -h - z;
  return Math.max(radial, bottom);
}

function world(g, i, j, k) {
  const o = g.origin, a = g.stepX, b = g.stepY, c = g.stepZ;
  return [o[0] + i * a[0] + j * b[0] + k * c[0], o[1] + i * a[1] + j * b[1] + k * c[1], o[2] + i * a[2] + j * b[2] + k * c[2]];
}
const clamp16 = (x) => Math.max(-30000, Math.min(30000, Math.round(x)));
function det(g) {
  const a = g.stepX, b = g.stepY, c = g.stepZ;
  return a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
}
