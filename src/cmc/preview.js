// Preview of a scan that covers more than one hand: the user clicks the thumb base on it and only a box around the click is segmented.
import { focusVolume } from '../core/focus.js';
import { findROI } from '../core/resample.js';
import { indexToWorld, len3 } from '../core/affine.js';

// A bony region longer than BIG_LONG_MM, or wider than BIG_WIDE_MM in a second direction, is more than one hand/wrist
// (a hand with spread fingers reaches ~210 x 60 x 120 mm): ask where the thumb is.
const BIG_LONG_MM = 260, BIG_WIDE_MM = 190;
export const CROP_MM = 150;
const unit3 = (a) => { const l = len3(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/**
 * Scans covering much more than one hand (both hands, a whole arm, a PET/CT) are slow to segment and can hold two
 * thumbs. Returns a bone projection along the thinnest axis of the bony region for the user to click the thumb base on,
 * or null when the scan is hand-sized.
 */
export function largeScanPreview(vol) {
  const sp = [len3(vol.stepX), len3(vol.stepY), len3(vol.stepZ)];
  let roi;
  try { const f = focusVolume(vol, { focus: false }); roi = f.active ? f.roi : findROI(vol, 200, 3); } catch { roi = findROI(vol, 200, 3); }
  if (!roi || !roi.min) return null;
  const ext = [0, 1, 2].map((a) => (roi.max[a] - roi.min[a] + 1) * sp[a]);
  const srt = [...ext].sort((a, b) => b - a);
  if (srt[0] <= BIG_LONG_MM && srt[1] <= BIG_WIDE_MM) return null;
  const ax = ext.indexOf(Math.min(...ext)), [ia, ib] = [0, 1, 2].filter((a) => a !== ax);
  const lenA = roi.max[ia] - roi.min[ia] + 1, lenB = roi.max[ib] - roi.min[ib] + 1;
  const mmA = lenA * sp[ia], mmB = lenB * sp[ib], px = Math.max(mmA, mmB) / 600; // ~600 px on the long side
  const w = Math.max(1, Math.round(mmA / px)), h = Math.max(1, Math.round(mmB / px));
  const gray = new Uint8ClampedArray(w * h), depth = new Int32Array(w * h);
  const [nx, ny] = vol.dims, data = vol.data;
  const idx = [0, 0, 0];
  for (let y = 0; y < h; y++) {
    idx[ib] = roi.min[ib] + Math.min(lenB - 1, Math.floor(((h - 1 - y) + 0.5) * px / sp[ib])); // larger index at the top
    for (let x = 0; x < w; x++) {
      idx[ia] = roi.min[ia] + Math.min(lenA - 1, Math.floor((x + 0.5) * px / sp[ia]));
      let best = -32768, at = roi.min[ax];
      for (let k = roi.min[ax]; k <= roi.max[ax]; k++) {
        idx[ax] = k;
        const v = data[idx[0] + nx * (idx[1] + ny * idx[2])];
        if (v > best) { best = v; at = k; }
      }
      gray[y * w + x] = Math.max(0, Math.min(255, ((best - 100) / 1200) * 255));
      depth[y * w + x] = at;
    }
  }
  const toWorld = (x, y) => {
    const xi = Math.max(0, Math.min(w - 1, Math.round(x))), yi = Math.max(0, Math.min(h - 1, Math.round(y)));
    const q = [0, 0, 0];
    q[ia] = roi.min[ia] + (xi + 0.5) * px / sp[ia];
    q[ib] = roi.min[ib] + ((h - 1 - yi) + 0.5) * px / sp[ib];
    q[ax] = depth[yi * w + xi];
    return indexToWorld(vol, q[0], q[1], q[2]);
  };
  const dir = unit3([vol.stepX, vol.stepY, vol.stepZ][ax]); // viewing direction: the depth of a click is only a guess
  return { w, h, gray, toWorld, dir, extentMm: ext.map((e) => Math.round(e)) };
}

/** Box to segment around a click on the preview; `near` tells identifyBones where the thumb base is. */
export function cropAt(preview, x, y) {
  const c = preview.toWorld(x, y);
  return { min: c.map((v) => v - CROP_MM / 2), max: c.map((v) => v + CROP_MM / 2), near: { p: c, dir: preview.dir } };
}
