// Projection radiographs (DX/CR/DR/RF/XA, or any single-frame DICOM image) for the X-ray planning mode.
// Only the pixels and the calibration/view attributes are kept; no identifying attribute leaves this function.
import { parseDicomBytes, extractHeader } from './parse.js';
import { decodeFrame, buildLUT, applyLUT } from './pixels.js';

const XR = new Set(['DX', 'CR', 'DR', 'RF', 'XA', 'RG', 'PX', 'IO', 'MG', 'OT']);

const str = (ds, tag) => { try { const s = ds.string(tag); return s == null ? null : s.replace(/\0/g, '').trim(); } catch { return null; } };
const nums = (ds, tag) => { const s = str(ds, tag); if (!s) return null; const v = s.split('\\').map(Number); return v.every(Number.isFinite) ? v : null; };
const safe = (s, n = 16) => (s ? s.replace(/[^A-Za-z0-9 _-]/g, '').slice(0, n) : '');

/** Header-level check: is this DICOM a projection radiograph we can plan on? */
export function isXrayHeader(rec) {
  if (!rec || !rec.hasPixels || !rec.rows || !rec.cols) return false;
  if (rec.spp !== 1 || /RGB|YBR|PALETTE/.test(rec.photometric)) return false;
  if (rec.modality === 'CT' || rec.modality === 'MR') return false;
  return XR.has(rec.modality) || rec.numFrames === 1;
}

/**
 * Decode a radiograph to an 8-bit display image (windowed, MONOCHROME1 inverted) plus a 16-bit copy for re-windowing.
 * Returns { w, h, gray: Uint8ClampedArray, raw: Uint16Array, mmPerPx, spacingKind, view, laterality, modality, burnedIn }.
 */
export async function decodeXray(u8) {
  const ds = parseDicomBytes(u8, false);
  const { rec } = extractHeader(ds);
  if (!isXrayHeader(rec)) throw new Error('not a projection radiograph');
  const raw = await decodeFrame(ds, rec, 0);
  const lut = buildLUT({ ...rec, slope: Number(str(ds, 'x00281053')) || 1, intercept: Number(str(ds, 'x00281052')) || 0 });
  const n = rec.rows * rec.cols;
  const v = new Int16Array(n);
  applyLUT(raw, lut, v, 0, n);
  // robust window from the 0.5-99.5 percentiles
  let lo = 32767, hi = -32768;
  for (let i = 0; i < n; i += 7) { if (v[i] < lo) lo = v[i]; if (v[i] > hi) hi = v[i]; }
  const bins = 4096, hist = new Uint32Array(bins), span = Math.max(1, hi - lo);
  for (let i = 0; i < n; i += 3) hist[Math.min(bins - 1, Math.floor(((v[i] - lo) / span) * (bins - 1)))]++;
  let tot = 0; for (const c of hist) tot += c;
  let acc = 0, a = 0, b = bins - 1;
  for (let k = 0; k < bins; k++) { acc += hist[k]; if (acc < 0.005 * tot) a = k; if (acc < 0.995 * tot) b = k; }
  const L = lo + (a / (bins - 1)) * span, H = Math.max(L + 1, lo + (b / (bins - 1)) * span);
  const inv = rec.photometric === 'MONOCHROME1';
  const gray = new Uint8ClampedArray(n), raw16 = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    let g = ((v[i] - L) / (H - L)) * 255;
    if (inv) g = 255 - g;
    gray[i] = g;
    raw16[i] = Math.max(0, Math.min(65535, inv ? 32767 - v[i] : v[i] + 32768));
  }
  // calibration: ImagerPixelSpacing is at the detector (object magnified ~1.03 for a hand on the detector: see XR_MAGNIFICATION);
  // PixelSpacing may already be calibrated to the object plane
  const ips = nums(ds, 'x00181164'), ps = nums(ds, 'x00280030'), mag = Number(str(ds, 'x00181114'));
  let mmPerPx = null, spacingKind = 'none';
  if (ps && ps[0] > 0) { mmPerPx = ps[0]; spacingKind = 'pixel'; }
  if (ips && ips[0] > 0 && (!ps || Math.abs(ps[0] - ips[0]) < 1e-6)) { mmPerPx = ips[0] / (mag > 1 && mag < 2 ? mag : 1); spacingKind = mag > 1 && mag < 2 ? 'imager/mag' : 'imager'; }
  return {
    w: rec.cols, h: rec.rows, gray, raw: raw16, mmPerPx, spacingKind,
    view: safe(str(ds, 'x00185101'), 8), laterality: safe(str(ds, 'x00200062') || str(ds, 'x00200060'), 2),
    modality: rec.modality, burnedIn: rec.burnedIn,
  };
}
