// Implant catalogue: TOUCH (Keri Medical), TOUCH PLUS, MAÏA dual mobility (Groupe Lépine), ELiS (Beznoska/Osteotec).
//
// Every dimension carries its provenance:
//   'published'  - stated in a manufacturer document (IFU, EU SSCP, surgical technique, brochure), cited in `src`
//   'measured'   - measured on calibrated post-operative radiographs of known components in this project
//                  (cup Ø as the magnification reference; see research/implant-dimensions.md)
//   'estimated'  - not published; inferred (homothetic series, typical design). Shown as an estimate in the app.
// Geometry is expressed in an implant frame: z = component axis. Cup: z points out of the cup (toward the joint),
// rim plane at z = 0, bone side z < 0. Stem: z points proximally out of the metacarpal (toward the joint), stem top
// (resection level, neck seat) at z = 0, tip at z = -length. Neck: from the stem top (z = 0) to the head centre.

export const SOURCES = {
  ifu: 'TOUCH CMC 1 Prosthesis IFU 110-21B004.02 & US surgical technique 110-32E007.00 (FDA PMA P240020, labelling, 2025)',
  sscp: 'TOUCH CMC1 Summary of Safety and Clinical Performance (RCSPC 110-32C005.02, Keri Medical) §C.1.1',
  brochure: 'TOUCH brochure SB_110-002.02 (2025) and TOUCH Range CB 110_74.00 (2026)',
  xray: 'Measured on two calibrated post-operative radiograph sets of known TOUCH components (this project)',
  oaCase: 'Measured on the published post-operative radiographs of a known size-1 stem, scaled by the 9 mm cup: Arch Orthop Trauma Surg 2025, doi:10.1007/s00402-025-05751-w, Fig. 4 (CC BY 4.0)',
  maiaST: 'MAÏA surgical technique (Groupe Lépine; distributor copy)',
  raskin: 'Raskin et al., Acta Orthop Belg 2025;91:309 (theoretical ROM 137° dual mobility)',
  touchCone: 'Keri Medical product information: 116° mobility cone',
  osteotec: 'Osteotec ELiS product page (no dimensions published)',
};

const dim = (v, prov, src) => ({ v, prov, src });

// ── TOUCH ──────────────────────────────────────────────────────────────────────────────────────────────────────
const touchCups = [
  { id: 'C9', shape: 'conical', d: dim(9, 'published', 'sscp'), h: dim(5.0, 'published', 'sscp'), ref: 'CTO109' },
  { id: 'C10', shape: 'conical', d: dim(10, 'published', 'sscp'), h: dim(5.5, 'published', 'sscp'), ref: 'CTO110' },
  { id: 'S9', shape: 'spherical', d: dim(9, 'published', 'sscp'), h: dim(5.2, 'published', 'sscp'), ref: 'CTO09' },
  { id: 'S10', shape: 'spherical', d: dim(10, 'published', 'sscp'), h: dim(5.7, 'published', 'sscp'), ref: 'CTO10' },
];
// Stem lengths: size 0 and XS measured (24.7 / 23.1 mm after magnification correction), others by the 2 mm step
// typical of homothetic small-joint stems (MAÏA: 24/26/28/30 mm). Width = medio-lateral at the stem top.
const touchStems = [
  ['XS', 23.0, 6.9, 'measured'], ['0', 25.0, 7.1, 'measured'], ['1', 27.0, 7.5, 'measured', 'oaCase'],
  ['2', 29.0, 7.9, 'estimated'], ['3', 31.0, 8.3, 'estimated'], ['4', 33.0, 8.7, 'estimated'],
].map(([id, L, W, prov, src], k) => ({
  id, ref: `STO${id}`, rank: k,
  length: dim(L, prov, prov === 'measured' ? src || 'xray' : null),
  width: dim(W, prov === 'measured' && !src ? 'measured' : 'estimated', 'xray'), // medio-lateral at the top
  depth: dim(+(W * 0.78).toFixed(2), 'estimated', null), // dorso-palmar (trilobe section, flat dorsal side)
  tip: dim(2.4, 'measured', 'xray'),
}));
const touchNecks = [];
for (const [len, code] of [[6, 'S'], [8, 'M'], [10, 'L']]) {
  touchNecks.push({ id: `${code}0`, label: `${len} mm straight (${code})`, size: code, length: dim(len, 'published', 'ifu'), offset: 0, ref: `NTO0${len}` });
  touchNecks.push({ id: `${code}15`, label: `${len} mm 15° offset (${code})`, size: code, length: dim(len, 'published', 'ifu'), offset: 15, ref: `NTO15${len}` });
}

export const TOUCH = {
  key: 'touch', name: 'TOUCH®', maker: 'Keri Medical (Medartis)', mobility: 'dual',
  cups: touchCups, stems: touchStems, necks: touchNecks,
  head: dim(4, 'published', 'brochure'),
  liner: { od: dim(7, 'published', 'brochure'), id: dim(4, 'published', 'brochure') },
  cupInner: dim(7, 'published', 'brochure'), // liner articulates directly in the cup's inner sphere
  innerCentreDepth: dim(0, 'estimated', null), // inner sphere centre at the rim plane (hemispherical bearing)
  neckShaft: dim(2.5, 'measured', 'xray'), collar: { d: dim(6.5, 'measured', 'xray'), t: dim(1.0, 'measured', 'xray') },
  mobilityConeDeg: dim(116, 'published', 'touchCone'),
  defaults: { cup: 'C9', neck: 'M15', resectionMm: 4 },
  technique: [
    'Metacarpal base resected freehand perpendicular to the M1 axis (frontal and sagittal planes), then the volar beak resected obliquely.',
    'Broach from XS upward until rotationally stable while preserving a thin layer of cancellous bone (no cortical contact needed).',
    'Trapezium: remove osteophytes and horns, flat cut perpendicular to the M1 axis in neutral, flush with the worn area.',
    'K-wire centred and perpendicular to the trapezium surface; ream over the wire; cup seated to the coated part.',
    'Trial necks: avoid over-tensioning and impingement; aim ½–1 head-size piston under traction.',
  ],
  srcNote: 'Sizes and cup heights published (IFU, SSCP). Stem lengths XS/0/1 measured on radiographs of known implants; sizes 2–4 estimated.',
};

export const TOUCH_PLUS = {
  ...TOUCH, key: 'touchplus', name: 'TOUCH® PLUS',
  srcNote: 'Launched 2026 (EU). Same cup/stem/neck envelope assumed; liner carries ~35% more polyethylene (brochure). Liner geometry not published.',
  linerNote: '+35% polyethylene vs TOUCH STANDARD (Keri brochure CB 110_74.00, 2026).',
};

// ── MAÏA dual mobility ─────────────────────────────────────────────────────────────────────────────────────────
export const MAIA = {
  key: 'maia', name: 'MAÏA® dual mobility', maker: 'Groupe Lépine', mobility: 'dual',
  cups: [8, 9, 10].map((d) => ({ id: `H${d}`, shape: 'hemispherical', d: dim(d, 'published', 'maiaST'), h: dim(d / 2 + 0.5, 'estimated', null), ref: `Ø${d}` })),
  stems: [['7S', 24, 6.6], ['8S', 26, 7.2], ['9S', 28, 7.8], ['10', 30, 8.4]].map(([id, L, W], k) => ({
    id, ref: id, rank: k, length: dim(L, 'published', 'maiaST'), width: dim(W, 'estimated', null), depth: dim(+(W * 0.78).toFixed(2), 'estimated', null), tip: dim(2.4, 'estimated', null),
  })),
  necks: [['M', 7], ['L', 9], ['XL', 11]].map(([id, len]) => ({ id: `${id}15`, label: `${id} offset`, size: id, length: dim(len, 'estimated', null), offset: 15, ref: id })),
  head: dim(4, 'estimated', null), liner: { od: dim(7, 'estimated', null), id: dim(4, 'estimated', null) }, cupInner: dim(7, 'estimated', null),
  innerCentreDepth: dim(0, 'estimated', null), neckShaft: dim(2.6, 'estimated', null), collar: { d: dim(6.0, 'estimated', null), t: dim(1.0, 'estimated', null) },
  mobilityConeDeg: dim(137, 'published', 'raskin'),
  defaults: { cup: 'H9', neck: 'L15', resectionMm: 5 },
  technique: ['Resect 5 mm from the base of the metacarpal (MAÏA technique).', 'Cup at 30° to the axis of the 2nd metacarpal in the sagittal and frontal planes (recommended).'],
  srcNote: 'Cup Ø and stem lengths published (surgical technique). Neck lengths, head/liner diameters and widths estimated.',
};

// ── ELiS ───────────────────────────────────────────────────────────────────────────────────────────────────────
export const ELIS = {
  key: 'elis', name: 'ELiS', maker: 'Beznoska (Osteotec, UK/IE)', mobility: 'dual',
  cups: [
    { id: 'C9', shape: 'conical', d: dim(9, 'estimated', null), h: dim(5.5, 'estimated', null), ref: 'conical 9' },
    { id: 'C10', shape: 'conical', d: dim(10, 'estimated', null), h: dim(6, 'estimated', null), ref: 'conical 10' },
    { id: 'H9', shape: 'hemispherical', d: dim(9, 'estimated', null), h: dim(5, 'estimated', null), ref: 'hemispherical 9' },
    { id: 'H10', shape: 'hemispherical', d: dim(10, 'estimated', null), h: dim(5.5, 'estimated', null), ref: 'hemispherical 10' },
  ],
  stems: [['1', 24, 6.6], ['2', 26, 7.2], ['3', 28, 7.8], ['4', 30, 8.4], ['5', 32, 9.0]].map(([id, L, W], k) => ({
    id, ref: id, rank: k, length: dim(L, 'estimated', null), width: dim(W, 'estimated', null), depth: dim(+(W * 0.78).toFixed(2), 'estimated', null), tip: dim(2.4, 'estimated', null),
  })),
  necks: [['S', 6], ['M', 8], ['L', 10]].flatMap(([id, len]) => [
    { id: `${id}0`, label: `${id} straight`, size: id, length: dim(len, 'estimated', null), offset: 0, ref: `${id} straight` },
    { id: `${id}15`, label: `${id} offset`, size: id, length: dim(len, 'estimated', null), offset: 15, ref: `${id} offset` },
  ]),
  head: dim(4, 'estimated', null), liner: { od: dim(7, 'estimated', null), id: dim(4, 'estimated', null) }, cupInner: dim(7, 'estimated', null),
  innerCentreDepth: dim(0, 'estimated', null), neckShaft: dim(2.6, 'estimated', null), collar: { d: dim(6.2, 'estimated', null), t: dim(1.0, 'estimated', null) },
  mobilityConeDeg: dim(120, 'estimated', null),
  defaults: { cup: 'C9', neck: 'M15', resectionMm: 5 },
  technique: ['Single- and dual-mobility heads, hemispherical or conical cups, straight and offset necks (Osteotec).'],
  srcNote: 'No ELiS dimensions are published; generic geometry for orientation only — verify against the manufacturer templates.',
};

export const SYSTEMS = { touch: TOUCH, touchplus: TOUCH_PLUS, maia: MAIA, elis: ELIS };

export const cupOf = (sys, id) => sys.cups.find((c) => c.id === id) || sys.cups[0];
export const stemOf = (sys, id) => sys.stems.find((s) => s.id === id) || sys.stems[0];
export const neckOf = (sys, id) => sys.necks.find((n) => n.id === id) || sys.necks[0];
export const val = (x) => (x && typeof x === 'object' && 'v' in x ? x.v : x);

/** Axisymmetric outer profile of a cup: [r, z] points from rim (z = 0) to the pole (z = -h). */
export function cupProfile(sys, cup, n = 24) {
  const d = val(cup.d), h = val(cup.h), R = d / 2;
  const pts = [];
  if (cup.shape === 'conical') {
    // frustum to ~0.73 d at h - 0.6, then a rounded pole (measured outline of the Ø9 conical cup)
    const rb = R * 0.73, zb = -(h - 0.6);
    const steps = Math.max(4, n >> 1);
    for (let i = 0; i <= steps; i++) { const t = i / steps; pts.push([R + (rb - R) * t, zb * t]); }
    for (let i = 1; i <= 6; i++) { const a = (i / 6) * (Math.PI / 2); pts.push([rb * Math.cos(a), zb - 0.6 * Math.sin(a)]); }
  } else {
    const band = Math.max(0, h - R); // cylindrical band above a hemisphere
    pts.push([R, 0]);
    if (band > 0.01) pts.push([R, -band]);
    for (let i = 1; i <= n; i++) { const a = (i / n) * (Math.PI / 2); pts.push([R * Math.cos(a), -band - R * Math.sin(a)]); }
  }
  pts[pts.length - 1][0] = 0;
  return pts;
}

/** Stem envelope at distance t (mm) below the top: { w: medio-lateral width, d: dorso-palmar depth }. */
export function stemSection(stem, t) {
  const L = val(stem.length), W = val(stem.width), D = val(stem.depth), tip = val(stem.tip);
  if (t < 0 || t > L) return null;
  const f = Math.pow(1 - t / L, 0.85); // slightly convex taper (measured AP outline is near-linear)
  return { w: tip + (W - tip) * f, d: tip * 0.9 + (D - tip * 0.9) * f };
}

/** Head centre in the stem frame for a neck: straight up, or tilted `offset` degrees toward `dir` (unit, in xy). */
export function neckHead(neck, dir = [0, -1]) {
  const L = val(neck.length), a = (neck.offset || 0) * Math.PI / 180;
  return [Math.sin(a) * dir[0] * L, Math.sin(a) * dir[1] * L, Math.cos(a) * L];
}
