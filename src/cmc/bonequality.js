// Bone quality screen from the planning CT: cancellous HU of the capitate (and trapezium) and the second metacarpal
// cortical percentage (2MCP). Opportunistic screening only: thresholds come from studies against DXA.
//  - Capitate cancellous HU < 307: osteoporosis (sens 86%, spec 94%; Johnson et al., J Hand Surg Am 2016,
//    doi:10.1016/j.jhsa.2016.04.016); 323 HU in Pérez-Úbeda et al. 2022.
//  - 2MCP (mid-diaphysis, cortical / total width) < 50%: osteoporosis (sens 100%, spec 91%); < 60%: osteopenia
//    (sens 88%, spec 60%) (Schreiber et al., J Hand Surg Am 2017, doi:10.1016/j.jhsa.2017.01.012). Measured there on
//    radiographs; here on CT at the half-maximum of the cortical peak.
import { labelBox, edt3, canalProfile } from './anatomy.js';

export const BONE_QUALITY = { capitateHU: 307, mcpOsteoporosis: 0.5, mcpOsteopenia: 0.6, coreMm: 2 };

/** Median HU of the voxels of `label` at least `coreMm` inside its surface (the cancellous core). */
export function cancellousHU(seg, label, coreMm = BONE_QUALITY.coreMm) {
  const { labels, grid } = seg, hu = grid.hu, [nx, ny] = grid.dims;
  const bb = labelBox(labels, grid.dims, label, 1);
  if (!bb) return null;
  const cx = bb[3] - bb[0] + 1, cy = bb[4] - bb[1] + 1, cz = bb[5] - bb[2] + 1, cp = cx * cy;
  const D = new Float64Array(cx * cy * cz);
  for (let z = 0; z < cz; z++) for (let y = 0; y < cy; y++) for (let x = 0; x < cx; x++) D[x + cx * y + cp * z] = labels[x + bb[0] + nx * (y + bb[1] + ny * (z + bb[2]))] === label ? 1e9 : 0;
  edt3(D, cx, cy, cz); // squared distance (voxels) to the nearest voxel outside the bone
  // the label can be hollow (porotic marrow below the bone threshold left out): measure the filled core instead
  const r2 = (coreMm / grid.voxel) ** 2, vals = [];
  for (let z = 0; z < cz; z++) for (let y = 0; y < cy; y++) for (let x = 0; x < cx; x++) if (D[x + cx * y + cp * z] >= r2) vals.push(hu[x + bb[0] + nx * (y + bb[1] + ny * (z + bb[2]))]);
  if (vals.length < 30) return null;
  vals.sort((a, b) => a - b);
  return { hu: vals[vals.length >> 1], voxels: vals.length };
}

/** The capitate: the compact carpal with the largest contact with the third metacarpal base (not the trapezoid). */
export function findCapitate(seg, id) {
  if (!id.ids.m3 || !id.contacts) return null;
  const byLabel = new Map(seg.bones.map((b) => [b.label, b]));
  const skip = new Set(Object.values(id.ids).filter(Boolean));
  let best = null;
  for (const c of id.contacts) {
    if (c.a !== id.ids.m3 && c.b !== id.ids.m3) continue;
    const o = c.a === id.ids.m3 ? c.b : c.a, b = byLabel.get(o);
    if (!b || skip.has(o) || b.volumeMm3 < 1200 || b.volumeMm3 > 6000 || b.extents[0] > 40) continue;
    if (!best || c.n > best.n) best = { label: o, n: c.n };
  }
  return best ? best.label : null;
}

/** 2MCP of the second metacarpal from its ray-measured cortex, sections across the middle fifth of the shaft. */
export function secondMetacarpalCortex(seg, id) {
  if (!id.M2 || !id.ids.m2) return null;
  const L = id.M2.length, cp = canalProfile(seg, id, { bone: 'm2', to: 0.6 * L });
  if (!cp) return null;
  // across the radio-ulnar direction, as on a PA radiograph
  const rad = id.frame.radial, useW = Math.abs(rad[0] * cp.wDir[0] + rad[1] * cp.wDir[1] + rad[2] * cp.wDir[2]) >= Math.abs(rad[0] * cp.dDir[0] + rad[1] * cp.dDir[1] + rad[2] * cp.dDir[2]);
  const vals = [];
  for (const s of cp.sections) {
    if (!s.ok || s.t < 0.4 * L || s.t > 0.6 * L || !s.cortex || !s.canal || !s.canal.rays) continue;
    const canalW = useW ? s.canal.w : s.canal.d, t = s.cortex.thick;
    const side = useW && s.cortex.thickW && s.cortex.thickW[0] != null && s.cortex.thickW[1] != null ? s.cortex.thickW[0] + s.cortex.thickW[1] : 2 * t;
    vals.push({ t: s.t, mcp: side / (canalW + side), outer: canalW + side, cortex: side / 2 });
  }
  if (vals.length < 3) return null;
  const med = (k) => { const a = vals.map((v) => v[k]).sort((x, y) => x - y); return a[a.length >> 1]; };
  return { mcp: med('mcp'), outerMm: med('outer'), cortexMm: med('cortex'), sections: vals.length };
}

/** The screen: { capitateHU, trapeziumHU, m2, level: 'ok' | 'osteopenia' | 'osteoporosis' | null, reasons[] }. */
export function boneQuality(seg, id) {
  const cap = findCapitate(seg, id);
  const capitate = cap ? cancellousHU(seg, cap) : null;
  const trapezium = id.ids.trapezium ? cancellousHU(seg, id.ids.trapezium) : null;
  let m2 = null;
  try { m2 = secondMetacarpalCortex(seg, id); } catch { m2 = null; }
  const T = BONE_QUALITY, reasons = [];
  let level = capitate || m2 ? 'ok' : null;
  if (capitate && capitate.hu < T.capitateHU) { level = 'osteoporosis'; reasons.push(`capitate cancellous bone ${Math.round(capitate.hu)} HU (osteoporosis below ${T.capitateHU} HU)`); }
  if (m2 && m2.mcp < T.mcpOsteoporosis) { level = 'osteoporosis'; reasons.push(`second metacarpal cortex ${Math.round(100 * m2.mcp)}% of its width (osteoporosis below ${Math.round(100 * T.mcpOsteoporosis)}%)`); } else if (m2 && m2.mcp < T.mcpOsteopenia) { if (level !== 'osteoporosis') level = 'osteopenia'; reasons.push(`second metacarpal cortex ${Math.round(100 * m2.mcp)}% of its width (osteopenia below ${Math.round(100 * T.mcpOsteopenia)}%)`); }
  return { capitateLabel: cap, capitateHU: capitate && capitate.hu, trapeziumHU: trapezium && trapezium.hu, m2, level, reasons };
}
