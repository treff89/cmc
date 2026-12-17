// X-ray (2D) planning on an anteroposterior radiograph of the thumb base, from hand-placed landmarks.
// Same model as the CT planner, in the image plane: the cup sits on the distal trapezial surface, the stem follows the
// M1 axis from the resection level, the head centre (rigid with M1) is brought to the cup centre and the M1 translation
// along its axis is the lengthening. Units: landmark coordinates in image pixels, results in mm.
import { SYSTEMS, cupOf, stemOf, neckOf, val, cupProfile, stemSection } from './implants.js';
import { PLAN_RULES, cupProudDefault } from './plan.js';

export const XR_LANDMARKS = [
  { key: 'm1head', label: 'M1 head — distal end, on the MCP joint line', short: 'M1 head', color: '#7fb4ff' },
  { key: 'm1base', label: 'M1 base — centre of the articular surface (CMC joint line)', short: 'M1 base', color: '#7fb4ff' },
  { key: 'canalR', label: 'M1 canal — one endosteal border at the narrowest point (isthmus)', short: 'canal', color: '#9ad0ff' },
  { key: 'canalU', label: 'M1 canal — the opposite endosteal border, same level', short: 'canal', color: '#9ad0ff' },
  { key: 'dastR', label: 'Trapezium distal surface — radial edge', short: 'DAST', color: '#f0c27a' },
  { key: 'dastU', label: 'Trapezium distal surface — ulnar edge', short: 'DAST', color: '#f0c27a' },
  { key: 'stt', label: 'Scaphotrapezial joint — centre (proximal surface of the trapezium)', short: 'STT', color: '#d6d38a' },
  { key: 'm2base', label: 'M2 base — proximal end', short: 'M2 base', color: '#b8d9a8', optional: true },
  { key: 'm2head', label: 'M2 head — distal end', short: 'M2 head', color: '#b8d9a8', optional: true },
  { key: 'arch1', label: 'Arch: M2 radial border, mid-shaft', short: 'arch', color: '#ff9bd2', optional: true },
  { key: 'arch2', label: 'Arch: M2 radial border at the base', short: 'arch', color: '#ff9bd2', optional: true },
  { key: 'arch3', label: 'Arch: M1 ulnar border, mid-shaft', short: 'arch', color: '#ff9bd2', optional: true },
  { key: 'beak', label: 'Arch: M1 base, ulnar (volar) beak', short: 'beak', color: '#ff9bd2', optional: true },
];

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul = (a, s) => [a[0] * s, a[1] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const len = (a) => Math.hypot(a[0], a[1]);
const unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };
const perp = (a) => [-a[1], a[0]];
const rot = (a, deg) => { const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180); return [a[0] * c - a[1] * s, a[0] * s + a[1] * c]; };

/** Circle through three points (null if collinear). */
export function circle3(a, b, c) {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-9) return null;
  const a2 = dot(a, a), b2 = dot(b, b), c2 = dot(c, c);
  const x = (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d;
  const y = (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d;
  return { c: [x, y], r: Math.hypot(a[0] - x, a[1] - y) };
}

/**
 * Radiographic magnification of the hand on the detector (object-plane mm = detector mm / magnification). Measured on
 * post-operative films of known 9 mm cups: the rim projects at 9.2-9.5 mm (1.02-1.05); hand-on-detector geometry with
 * ~100 cm source distance gives ~1.03. Images of a thumb held away from the detector magnify more.
 */
export const XR_MAGNIFICATION = 1.03;
/** M1 resection from the base joint line: about 5 mm (TOUCH technique, the reamer then countersinks 0.5-1 mm). */
export const XR_CUT_MM = 5;

/** Default settings for a system. */
export function xrDefaults(system = 'touch') {
  const sys = SYSTEMS[system];
  return { system, cup: sys.defaults.cup, stem: sys.stems[0].id, neck: sys.defaults.neck, neckInView: 0, cutMm: XR_CUT_MM, cupDepth: 2.0, cupProud: cupProudDefault(cupOf(sys, sys.defaults.cup)), stemProud: 0, cupTilt: 0, cupShift: 0, autoStem: true, lengthTarget: 0, magnification: XR_MAGNIFICATION };
}

/**
 * pts: landmark map (image px), mmPerPx: object-plane calibration, st: settings.
 * Returns { ok, missing[], mm (numbers), shapes (polylines in px), warnings[], stemFits[] }.
 */
/** Length measures that need no implant landmarks: Ledoux ratio and the M1-M2 arch. */
export function xrLength(pts, mmPerPx, lengthening = 0) {
  if (!mmPerPx || !pts.m1head || !pts.m1base) return { ledoux: null, arch: null };
  const k = mmPerPx, P = (key) => pts[key] && mul(pts[key], k), toPx = (p) => mul(p, 1 / k);
  const B = P('m1base'), Hd = P('m1head'), u = unit(sub(Hd, B));
  // Ledoux ratio and the M1-M2 arch
  let ledoux = null;
  if (pts.stt && pts.m2base && pts.m2head) {
    const col = len(sub(Hd, P('stt'))), m2 = len(sub(P('m2head'), P('m2base')));
    ledoux = { columnMm: col, m2Mm: m2, ratio: col / m2, ratioPost: (col + lengthening) / m2 };
  }
  let arch = null;
  if (pts.arch1 && pts.arch2 && pts.arch3 && pts.beak) {
    const ci = circle3(P('arch1'), P('arch2'), P('arch3'));
    if (ci) {
      const K = P('beak');
      // move K along u by s until it lies on the circle: |K + s u - c| = r
      const q = sub(K, ci.c), b = dot(q, u), cc = dot(q, q) - ci.r * ci.r, disc = b * b - cc;
      let s = null;
      if (disc >= 0) { const s1 = -b + Math.sqrt(disc), s2 = -b - Math.sqrt(disc); s = Math.abs(s1) < Math.abs(s2) ? s1 : s2; }
      arch = { circle: { c: toPx(ci.c), r: ci.r / k }, deficitMm: s, broken: s != null && Math.abs(s) >= 1.5 };
    }
  }
  return { ledoux, arch };
}

export function xrPlan(pts, mmPerPx, st) {
  const sys = SYSTEMS[st.system] || SYSTEMS.touch;
  const need = ['m1head', 'm1base', 'dastR', 'dastU'];
  const missing = need.filter((k) => !pts[k]);
  if (missing.length || !mmPerPx) return { ok: false, missing, warnings: mmPerPx ? [] : ['Calibrate the image first (pixel size).'], ...xrLength(pts, mmPerPx) };
  const k = mmPerPx, P = (key) => pts[key] && mul(pts[key], k), toPx = (p) => mul(p, 1 / k);
  const B = P('m1base'), Hd = P('m1head');
  const u = unit(sub(Hd, B)); // distal along M1
  const Dr = P('dastR'), Du = P('dastU'), D = mul(add(Dr, Du), 0.5);
  let n = unit(perp(sub(Du, Dr)));
  if (dot(n, sub(B, D)) < 0) n = mul(n, -1); // out of the trapezium toward M1
  const a = unit(rot(n, st.cupTilt || 0));
  const ta = perp(a);
  const cup = cupOf(sys, st.cup), stemSel = stemOf(sys, st.stem), neck = neckOf(sys, st.neck);
  // trapezial cut `cupDepth` below the distal surface line; the cup rim stands `cupProud` above the cut
  const cut = add(add(D, mul(a, -(st.cupDepth || 0))), mul(ta, st.cupShift || 0));
  const rim = add(cut, mul(a, st.cupProud || 0));
  const C = sub(rim, mul(a, val(sys.innerCentreDepth) || 0));
  const prof = cupProfile(sys, cup);
  const cupPoly = [...prof.map(([r, z]) => add(add(rim, mul(ta, r)), mul(a, z))), ...prof.slice().reverse().map(([r, z]) => add(add(rim, mul(ta, -r)), mul(a, z)))];
  // stem sizing from the canal width at the isthmus
  const Tc = add(B, mul(u, st.cutMm)); // M1 cut face
  const T = sub(Tc, mul(u, st.stemProud || 0)); // stem top (neck seat), proud of the cut
  const fits = [];
  let canal = null;
  if (pts.canalR && pts.canalU) {
    const c1 = P('canalR'), c2 = P('canalU'), mid = mul(add(c1, c2), 0.5);
    const width = Math.abs(dot(sub(c1, c2), perp(u)));
    const depth = dot(sub(mid, T), u);
    canal = { width, depth };
    for (const s of sys.stems) {
      const L = val(s.length);
      const sec = depth > 0 && depth < L ? stemSection(s, depth) : null;
      const reach = depth < L; // stem reaches the isthmus
      fits.push({ id: s.id, fill: sec ? sec.w / width : depth >= L ? 0 : Infinity, reach });
    }
  }
  let stem = stemSel;
  if (st.autoStem && fits.length) {
    let pick = sys.stems[0];
    for (const f of fits) if (f.fill <= XR_FILL_MAX) pick = stemOf(sys, f.id);
    stem = pick;
  }
  const L = val(stem.length), outlineL = [], outlineR = [];
  for (let s = 0; s <= L; s += 0.5) {
    const sec = stemSection(stem, Math.min(s, L - 0.01));
    const c = add(T, mul(u, s)), w = perp(u);
    outlineL.push(add(c, mul(w, sec.w / 2))); outlineR.push(add(c, mul(w, -sec.w / 2)));
  }
  const stemPoly = [...outlineL, ...outlineR.reverse()];
  // neck: from the stem top proximally, offset seen in this view by `neckInView` degrees (0 = offset out of plane)
  const off = (neck.offset || 0) * (st.neckInView || 0) / 90;
  const nv = unit(rot(mul(u, -1), off));
  const Leff = val(neck.length) - PLAN_RULES.neckLossMm;
  const H = add(T, mul(nv, Leff));
  const shift = sub(C, H);
  const lengthening = dot(shift, u);
  const lateral = Math.abs(dot(shift, perp(u)));
  const warnings = [];
  // residual trapezium under the cup and trapezium height
  let trapHeight = null, poleToStt = null;
  if (pts.stt) {
    const S = P('stt');
    trapHeight = dot(sub(D, S), a);
    const pole = sub(rim, mul(a, val(cup.h)));
    poleToStt = dot(sub(pole, S), a);
    if (poleToStt < 2) warnings.push(`Only ${Math.max(0, poleToStt).toFixed(1)} mm of trapezium between the cup pole and the scaphotrapezial joint.`);
  }
  const { ledoux, arch } = xrLength(pts, mmPerPx, lengthening);
  const target = st.lengthTarget || 0;
  if (lengthening > target + PLAN_RULES.lengthenWarnMm) warnings.push(`Lengthening ${lengthening.toFixed(1)} mm is more than ${PLAN_RULES.lengthenWarnMm} mm beyond the target (${target.toFixed(1)} mm): risk of over-tensioning (stiffness, de Quervain tenosynovitis, wear). Use a shorter neck or resect more of the M1 base.`);
  if (lengthening < target - 2) warnings.push(`The thumb column is ${(target - lengthening).toFixed(1)} mm short of the target: risk of instability/dislocation. Consider a longer neck.`);
  if (fits.length) {
    const f = fits.find((x) => x.id === stem.id);
    if (f && f.fill > 1.0) warnings.push(`Stem ${stem.id} is wider than the measured canal at the isthmus (${(100 * f.fill).toFixed(0)}%).`);
  }
  return {
    ok: true, missing: [], warnings,
    ids: { cup: cup.id, stem: stem.id, neck: neck.id }, stemFits: fits, canal,
    mm: { lengthening, lateral, trapHeight, poleToStt, cutMm: st.cutMm, m1Length: len(sub(Hd, B)) },
    ledoux, arch,
    shapes: {
      cup: cupPoly.map(toPx), stem: stemPoly.map(toPx), neck: [toPx(T), toPx(H)], head: toPx(H), centre: toPx(C),
      cut: [toPx(add(T, mul(perp(u), 9))), toPx(add(T, mul(perp(u), -9)))],
      dastLine: [toPx(add(D, mul(ta, -8))), toPx(add(D, mul(ta, 8)))], axis: [toPx(B), toPx(Hd)],
      headPost: toPx(add(H, shift)), m1HeadPost: toPx(add(Hd, shift)),
    },
  };
}

/** Stem fill threshold on the AP width at the isthmus (CT rule, applied to the radiographic width). */
export const XR_FILL_MAX = 0.79;
