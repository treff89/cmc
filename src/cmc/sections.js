// CT planning sections: two oblique CT slices through the planned components, the way a surgeon templates on a
// film. One slice holds the stem axis and the radio-ulnar direction (an AP view), the other the stem axis and the
// dorso-palmar direction (a lateral view); both pass between the cup rim and the stem top, so the cup and the stem
// lie in (or within a few mm of) each. The worker samples the CT; the page draws the cuts and components over it.
//
// Also the cutting guide of a fusion takedown: where an osteotomy plane leaves the bone on its dorsal, palmar, radial
// and ulnar sides, measured along the M1 axis from the tip of the M1 head (the MP joint), which can be found in
// theatre when the old joint line cannot.
import { sampler } from './anatomy.js';
import { add, sub, mul, dot, unit, perpTo } from './vec.js';

export const SECTION = { mmPerPx: 0.2 };

/**
 * seg: the segmentation (grid.hu), ev: evaluatePlan result, frame: { radial, palmar, distal }.
 * Four sections: the cup in the trapezium (along the cup axis) and the stem in the M1 (along the stem axis), each
 * seen AP (with the radio-ulnar direction) and lateral (with the dorso-palmar direction). In a fused thumb the cup
 * axis can be 60° from the M1, so one slice cannot hold both.
 * Returns [{ kind: 'cup' | 'stem', view: 'ap' | 'lat', w, h, gray: Uint8Array, o, ex, ey, mmPerPx }]; a world point
 * P falls on pixel (dot(P - o, ex), dot(P - o, ey)) / mmPerPx. ey points against the component axis (the axis is up),
 * ex radially (AP) or palmarly (lat).
 */
export function planSections(seg, ev, frame) {
  const S = sampler(seg), st = ev.stem, cup = ev.cup;
  if (!st || !cup) return [];
  const out = [];
  const slice = (kind, view, axis, centre, up, down, half) => {
    const a = unit(axis), mm = SECTION.mmPerPx;
    const ex = unit(perpTo(view === 'ap' ? frame.radial : frame.palmar, a)), ey = mul(a, -1);
    const w = Math.round((2 * half) / mm), h = Math.round((up + down) / mm);
    const o = add(add(centre, mul(a, up)), mul(ex, -half));
    const gray = new Uint8Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const v = (S.hu(add(o, add(mul(ex, i * mm), mul(ey, j * mm)))) + 250) / 2050; // bone window
      gray[i + w * j] = Math.max(0, Math.min(255, Math.round(255 * v)));
    }
    out.push({ kind, view, w, h, gray, o, ex, ey, mmPerPx: mm });
  };
  // cup: from above the rim down through the trapezium to the scaphoid
  for (const v of ['ap', 'lat']) slice('cup', v, cup.axis, cup.rim, 9, (cup.h || 5) + 15, 14);
  // stem: from below the M1 cut to beyond the tip
  for (const v of ['ap', 'lat']) slice('stem', v, st.axis, st.top, st.length + 7, 9, 12);
  return out;
}

/**
 * Where the plane (p, n) leaves the bone `inBone(point)` going out from its centre (the point of the plane on the
 * line base + s*axis) in the dorsal, palmar, radial and ulnar directions; distances along `axis` from `headTip`.
 */
export function cortexExits(inBone, { p, n }, base, axis, headTip, frame, maxMm = 30) {
  const den = dot(axis, n);
  if (Math.abs(den) < 0.2) return null;
  const c = add(base, mul(axis, dot(sub(p, base), n) / den));
  const dirs = { dorsal: mul(frame.palmar, -1), palmar: frame.palmar, radial: frame.radial, ulnar: mul(frame.radial, -1) };
  const out = {};
  for (const [k, d0] of Object.entries(dirs)) {
    const d = unit(perpTo(d0, n));
    let last = null, outside = 0;
    for (let r = 0; r <= maxMm; r += 0.25) {
      const q = add(c, mul(d, r));
      if (inBone(q)) { last = q; outside = 0; } else if (last && (outside += 0.25) > 2) break;
    }
    out[k] = last ? dot(sub(headTip, last), axis) : null;
  }
  return out;
}

