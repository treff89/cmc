// Implant plan: automatic sizing/positioning and evaluation of a (possibly hand-adjusted) plan.
//
// A plan is a small JSON object (saved/loaded by the app) holding only the surgeon's choices; everything else is
// recomputed from the scan by evaluatePlan():
//   { v:1, system, cup:{id, incRU, incDP, shiftR, shiftP, depth, proud}, stem:{id, proud}, neck:{id, rot}, m1Cut:{t},
//     edits:[...] }
// cup.depth is the trapezial resection: the flat cut lies this far below the reference level of the distal surface.
// cup.proud is how far the cup rim stands above that cut (press-fit cups are usually left ~1 mm proud).
// stem.proud is how far the stem top (neck seat) stands above the M1 cut face (0 = flush; negative = countersunk).
// The stem axis is fitted to the canal centreline over the stem's length (narrow levels weigh most), so a centred
// stem follows the canal rather than the whole-bone axis. Optional hand adjustments, all relative to that fit:
// stem.offR / offP shift the stem radially / palmarly (mm), stem.tiltR / tiltP tilt its tip radially / palmarly
// (degrees, about the stem top) and stem.rot turns it about its own axis (degrees; the neck offset turns with it).
// Angles in degrees, distances in mm. Cup inclinations are relative to the proximal articular surface of the
// trapezium (PAST, scaphotrapezial facet): incRU > 0 tilts the cup to face radially, incDP > 0 dorsally.
// m1Cut.t is the resection level measured along the M1 shaft axis from the most proximal point of the M1 base.
//
// Post-operative M1 position: the head centre of the neck (rigid with M1) is placed at the cup's rotation centre with
// the M1 orientation unchanged from the scan ("pose as scanned"); the translation along the M1 axis is the lengthening.
import { SYSTEMS, cupOf, stemOf, neckOf, val, cupProfile, stemSection } from './implants.js';
import { sampler, solidBone } from './anatomy.js';
import { add, sub, mul, dot, cross, unit, len, perpTo, angle, rotAxis, mvec, RAD, DEG } from './vec.js';

export const PLAN_RULES = {
  neckLossMm: 0.8, // head centre sits this much short of the nominal neck length (measured on 2 post-op radiograph sets)
  stemFillMax: 0.91, // largest stem filling at most this fraction of the canal (width and depth) at every level. Calibrated on 2 cases with the ray-measured canal: size 0 fills 0.87 (implanted) vs its size 1 0.95; XS implanted vs its size 0 0.94. (0.94 with the older threshold canal.)
  cupLevelPct: 0.3, // reference rim level: this percentile of the distal articular surface heights ("flush with the worn area")
  maxRUdeg: 20, // Brauns 2019: radial/ulnar inclination beyond 20° destabilises
  lengthenWarnMm: 2, // lengthening beyond this (or beyond the target + this) is flagged (Decroix 2026: de Quervain; others found no link)
  archZeroMm: 1.5, // what the automatic arch reading shows on a joint that is not worn (healthy wrists: median +1 to +2)
  archPlausibleMm: [-5, 10], // a reading outside this is more likely a misplaced arch point than the thumb (7 of 20 public CT thumbs)
  archTargetMaxMm: 2, // the arch asks for a little length, not for all of it: healthy thumbs differ by +-3 mm, and of the two
  // operated reference cases the one with a 7 mm deficit was lengthened by 1.3 mm
  m1CutBeyondFacetMm: 2.5, // default M1 resection: this far distal to the centre of the M1 base articular surface (surgeon's
  // preference; 2.0 before 23 Dec 2026. The two operated reference cases were cut 0.6 and 3.6 mm deeper than 2.0)
  m1CutBeyondOsteotomyMm: 0.5, // fusion takedown: the M1 face is already a saw cut; only square it to the M1 axis
  cupAimPerDeg: 1.5, // score per degree away from the aim (vs 3 per % of cup outside the bone, 1 per % thin wall): bone cover is
  // found by moving the cup (radially / less deep, Van Royen 2025), not by tilting it off the PAST
  cupPastWeight: 1.0, // cup aim: the PAST normal (cup parallel to the PAST: Brauns 2019, Knappe 2024, Athlani 2026); the
  // distal-surface normal is used only when the PAST is not found
  cupProudMm: { conical: 1.0, spherical: 0.5, hemispherical: 0.5 }, // default height of the cup rim above the trapezial cut (surgeon's habit)
};

/**
 * Length target (mm) from the M1-M2 arch deficit: what the wear has taken, as far as the arch can tell, between 0 and
 * archTargetMaxMm, in steps of 0.5. `auto`: the arch points were placed automatically (they read archZeroMm too much).
 */
export function archTarget(deficitMm, { auto = true } = {}) {
  if (deficitMm == null || !Number.isFinite(deficitMm)) return 0;
  const d = deficitMm - (auto ? PLAN_RULES.archZeroMm : 0);
  return Math.round(2 * Math.max(0, Math.min(PLAN_RULES.archTargetMaxMm, d))) / 2;
}
/** Neck of the family (same offset) of `neckId` whose lengthening, given by lengthOf(neck), comes closest to the target. */
export function neckFor(sys, neckId, target, lengthOf) {
  let best = null;
  for (const n of sys.necks.filter((q) => q.offset === neckOf(sys, neckId).offset)) {
    const err = Math.abs(lengthOf(n) - target);
    if (!best || err < best.err - 1e-6) best = { n, err };
  }
  return best.n;
}

/** Default proud height for a cup. */
export const cupProudDefault = (cup) => (cup && PLAN_RULES.cupProudMm[cup.shape]) ?? 0;

/** Precompute everything a plan evaluation needs from the scan. */
export function planContext(seg, id, art, canal) {
  const S = sampler(seg);
  const f = id.frame;
  const nRef = art.past ? unit(art.past.n) : art.dast ? unit(art.dast.n) : f.distal; // points distally, toward M1
  const radialU = unit(perpTo(f.radial, nRef));
  const dorsalU = unit(cross(nRef, radialU)); // completes (radial, dorsal, nRef); check against palmar below
  const dU = dot(dorsalU, f.palmar) > 0 ? mul(dorsalU, -1) : dorsalU;
  const solid = { trapezium: solidBone(seg, id.ids.trapezium), m1: solidBone(seg, id.ids.m1, { tubeMm: 2 }) }; // tubeMm: canal of a hollow-labelled M1
  return { seg, id, art, canal, S, solid, frame: f, nRef, radialU, dorsalU: dU, pastFound: !!art.past };
}

const axisFromInc = (ctx, incRU, incDP) => unit(add(ctx.nRef, add(mul(ctx.radialU, Math.tan(incRU * RAD)), mul(ctx.dorsalU, Math.tan(incDP * RAD)))));
const incOf = (ctx, a) => ({
  ru: Math.atan2(dot(a, ctx.radialU), dot(a, ctx.nRef)) * DEG,
  dp: Math.atan2(dot(a, ctx.dorsalU), dot(a, ctx.nRef)) * DEG,
});

/** Automatic plan for a system. Defaults: TOUCH 9 mm conical cup, 15° offset neck (length chosen), stem by canal fill. */
export function autoPlan(ctx, systemKey = 'touch', { lengthTarget = null } = {}) {
  const sys = SYSTEMS[systemKey];
  const plan = { v: 1, system: systemKey, cup: { id: sys.defaults.cup, incRU: 0, incDP: 0, shiftR: 0, shiftP: 0, depth: 0, proud: cupProudDefault(cupOf(sys, sys.defaults.cup)) }, stem: { id: sys.stems[0].id, proud: 0 }, neck: { id: sys.defaults.neck, rot: 0 }, m1Cut: { t: 4 }, edits: [] };
  // cup: centred on the distal articular surface, as perpendicular to it as bone cover allows (K-wire technique),
  // within the Brauns limits relative to the PAST (no dorsal inclination, radial/ulnar ±20°) when the PAST is credible
  Object.assign(plan.cup, optimiseCup(ctx, sys, plan.cup.id));
  // M1 resection: just distal to the M1 base articular surface
  if (ctx.fusion && ctx.art.m1base) {
    // the osteotomy face is the M1 base: square it to the M1 axis just past its proximal-most point
    let tMax = 0;
    for (const p of ctx.art.m1base.pts || [ctx.art.m1base.c]) tMax = Math.max(tMax, dot(sub(p, ctx.id.M1.base), ctx.id.M1.axis));
    plan.m1Cut.t = round1(clamp(tMax + PLAN_RULES.m1CutBeyondOsteotomyMm, 0.5, 12));
    plan.beak = { on: false }; // no volar beak after a fusion: the base was cut flat
  } else if (ctx.art.m1base) {
    const tf = dot(sub(ctx.art.m1base.c, ctx.id.M1.base), ctx.id.M1.axis);
    plan.m1Cut.t = round1(clamp(tf + PLAN_RULES.m1CutBeyondFacetMm, 3, 9));
  } else plan.m1Cut.t = sys.defaults.resectionMm;
  // stem: largest that fits
  const fits = stemFits(ctx, sys, plan.m1Cut.t);
  let pick = sys.stems[0];
  for (const f of fits) if (f.fill <= PLAN_RULES.stemFillMax) pick = stemOf(sys, f.id);
  plan.stem.id = pick.id;
  // neck: same offset family as the default, length closest to the target lengthening
  const target = lengthTarget != null ? lengthTarget : 0;
  plan.lengthTarget = target;
  plan.neck.id = neckFor(sys, sys.defaults.neck, target, (n) => evaluatePlan(ctx, { ...plan, neck: { id: n.id, rot: 0 } }, { light: true }).length.lengtheningMm).id;
  plan.auto = { stemFits: fits, lengthTarget: target };
  return plan;
}

/** Search cup inclination, depth and shift for bone cover, closeness to the DAST normal and the Brauns limits. */
export function optimiseCup(ctx, sys, cupId) {
  const cup = cupOf(sys, cupId);
  const aD = ctx.art.dast ? unit(ctx.art.dast.n) : ctx.nRef;
  // aim at the PAST whenever it was found. (It used to need the distal face within 45° of the PAST; after a fusion
  // takedown that face is the saw cut, often 50-60° off, and the cup then followed the cut instead of the PAST.)
  const brauns = ctx.pastFound;
  // aim: the cup face close to parallel with the scaphotrapezial surface (PAST) when it was found, pulled a little
  // toward the distal surface normal; bone cover decides how far it may lean
  const w = brauns ? PLAN_RULES.cupPastWeight : 0;
  const a0 = unit(add(mul(ctx.nRef, w), mul(aD, 1 - w)));
  const inc0 = incOf(ctx, a0);
  let best = null;
  const score = (c) => {
    const g = cupGeometry(ctx, sys, cup, c);
    const cv = cupCover(ctx, g);
    const dev = angle(g.axis, a0);
    let sc = 3 * cv.outsidePct + cv.thinPct + PLAN_RULES.cupAimPerDeg * dev + 2 * Math.hypot(c.shiftR, c.shiftP) + 1.5 * c.depth;
    if (brauns) sc += 2 * Math.max(0, c.incDP) + 2 * Math.max(0, Math.abs(c.incRU) - PLAN_RULES.maxRUdeg);
    return { sc, cv };
  };
  const tryC = (c) => { const r = score(c); if (!best || r.sc < best.sc) best = { sc: r.sc, c: { ...c }, cv: r.cv }; };
  const base = { incRU: round1(inc0.ru), incDP: round1(inc0.dp), shiftR: 0, shiftP: 0, depth: 0, proud: cupProudDefault(cup) };
  for (let dr = -30; dr <= 30; dr += 6) for (let dd = -30; dd <= 30; dd += 6) tryC({ ...base, incRU: round1(inc0.ru + dr), incDP: round1(inc0.dp + dd) });
  for (let it = 0; it < 3; it++) {
    const c0 = { ...best.c }, st = [3, 1.5, 0.75][it], sh = [1, 0.5, 0.25][it];
    for (const [k, d] of [['incRU', st], ['incDP', st], ['shiftR', sh], ['shiftP', sh], ['depth', sh]]) for (const sgn of [-1, 1]) {
      const c = { ...c0, [k]: round1(c0[k] + sgn * d) };
      if (k === 'depth' && c.depth < 0) continue;
      tryC(c);
    }
  }
  return best.c;
}

function cupGeometry(ctx, sys, cup, c) {
  const { art, frame, id } = ctx;
  const a = axisFromInc(ctx, c.incRU || 0, c.incDP || 0);
  const cD = art.dast ? art.dast.c : add(id.M1.base, mul(id.M1.axis, -2));
  let hRef = 0;
  if (art.dast) {
    const hs = art.dast.pts.map((p) => dot(sub(p, cD), a)).sort((x, y) => x - y);
    hRef = hs[Math.floor(PLAN_RULES.cupLevelPct * (hs.length - 1))];
  }
  const sr = unit(perpTo(frame.radial, a)), sp = unit(cross(a, sr));
  const spP = dot(sp, frame.palmar) < 0 ? mul(sp, -1) : sp;
  const proud = c.proud ?? 0;
  const cut = add(add(cD, mul(a, hRef - (c.depth || 0))), add(mul(sr, c.shiftR || 0), mul(spP, c.shiftP || 0)));
  const rim = add(cut, mul(a, proud));
  const C = sub(rim, mul(a, val(sys.innerCentreDepth) || 0));
  return { centre: C, rim, cut, proud, axis: a, d: val(cup.d), h: val(cup.h), shape: cup.shape, profile: cupProfile(sys, cup), radialU: sr, palmarU: spP };
}

/** Fill ratio of every stem size at resection level tCut (max over levels of stem/canal width and depth). */
export function stemFits(ctx, sys, tCut) {
  // a section much narrower than the bone's median is a failed reading (the section left the bone), not a canal
  const ok0 = ctx.canal.sections.filter((s) => s.ok && s.outer);
  const med = (k) => { const v = ok0.map((s) => s.outer[k]).sort((a, b) => a - b); return v.length ? v[v.length >> 1] : 0; };
  const mw = med('w'), md = med('d');
  const kept = ok0.filter((s) => s.outer.w >= 0.5 * mw && s.outer.d >= 0.5 * md);
  // the canal at a level is the middle one of three neighbouring readings: near the base, where the canal opens into
  // spongy bone, single levels can read half the true width and would pick a stem two sizes too small
  const mid3 = (i, k) => { const v = [i - 1, i, i + 1].map((j) => kept[j]).filter((q) => q && q.canal && Math.abs(q.t - kept[i].t) < 2.5).map((q) => q.canal[k]).sort((a, b) => a - b); return v.length === 3 ? v[1] : kept[i].canal[k]; };
  const secs = kept.map((s, i) => (s.canal ? { t: s.t, outer: s.outer, canal: { w: mid3(i, 'w'), d: mid3(i, 'd') } } : s));
  const at = (t) => {
    let a = null, b = null;
    for (const s of secs) { if (s.t <= t) a = s; if (s.t >= t && !b) b = s; }
    return a && b ? (Math.abs(t - a.t) < Math.abs(t - b.t) ? a : b) : a || b;
  };
  const out = [];
  for (const st of sys.stems) {
    const L = val(st.length);
    let fill = 0, where = null, beyond = false;
    for (let s = 1; s <= L - 1; s += 1) {
      const sec = at(tCut + s);
      if (!sec || sec.t < tCut + s - 1.5) { beyond = true; break; }
      const ss = stemSection(st, s);
      // the canal closes (subchondral bone of the head) before the tip: the stem is too long here, not too wide
      if (s > L / 2 && sec.canal && (sec.canal.w < 2 || sec.canal.d < 2)) { beyond = true; break; }
      const cw = sec.canal ? sec.canal.w : Math.max(2, sec.outer.w - 3), cd = sec.canal ? sec.canal.d : Math.max(2, sec.outer.d - 3);
      const f = Math.max(ss.w / cw, ss.d / cd);
      if (f > fill) { fill = f; where = s; }
    }
    out.push({ id: st.id, fill: +fill.toFixed(3), atMm: where, beyond });
  }
  return out;
}

/** Geometry, measurements and warnings for a plan. */
export function evaluatePlan(ctx, plan, { light = false } = {}) {
  const sys = SYSTEMS[plan.system] || SYSTEMS.touch;
  const cup = cupOf(sys, plan.cup.id), stem = stemOf(sys, plan.stem.id), neck = neckOf(sys, plan.neck.id);
  const { id, art, frame } = ctx;
  const M1 = id.M1, ax = M1.axis;
  const warnings = [], notes = [];
  // ── cup ──
  const cupGeom = cupGeometry(ctx, sys, cup, plan.cup);
  const a = cupGeom.axis, rim = cupGeom.rim, C = cupGeom.centre;
  // ── stem ──
  const tCut = plan.m1Cut.t;
  const secs = ctx.canal.sections.filter((s) => s.ok);
  const near = (t) => secs.reduce((b, s) => (!b || Math.abs(s.t - t) < Math.abs(b.t - t) ? s : b), null);
  const ps = plan.stem || {};
  const fit = stemAxisFit(ctx, tCut, val(stem.length)) || (() => {
    const sc = near(tCut + 6) || near(tCut);
    return { p: sc ? sub(sc.centre, mul(ax, sc.t - tCut)) : add(M1.base, mul(ax, tCut)), dir: ax, n: 0 };
  })();
  const wDir = ctx.canal.wDir, dDir = ctx.canal.dDir;
  // stem frame: palmar and radial directions perpendicular to the fitted axis, then the hand adjustments
  const pal0 = unit(perpTo(dDir, fit.dir));
  let rad0 = unit(cross(fit.dir, pal0));
  if (dot(rad0, frame.radial) < 0) rad0 = mul(rad0, -1);
  const sax = unit(add(fit.dir, add(mul(rad0, Math.tan((ps.tiltR || 0) * RAD)), mul(pal0, Math.tan((ps.tiltP || 0) * RAD)))));
  const Rrot = rotAxis(sax, (ps.rot || 0) * RAD);
  const sPal = unit(mvec(Rrot, perpTo(pal0, sax))), sRad0 = unit(cross(sax, sPal));
  const sRad = dot(sRad0, rad0) < 0 ? mul(sRad0, -1) : sRad0;
  const cutP = add(M1.base, mul(ax, tCut)); // a point of the M1 cut plane (normal: the M1 axis)
  let Tc = add(fit.p, add(mul(rad0, ps.offR || 0), mul(pal0, ps.offP || 0)));
  Tc = sub(Tc, mul(sax, dot(sub(Tc, cutP), ax) / dot(sax, ax))); // back onto the cut plane, along the stem axis
  const stemProud = ps.proud || 0;
  const T = sub(Tc, mul(sax, stemProud)); // stem top (neck seat): proud = proximal of the cut face
  const stemGeom = { top: T, cut: Tc, cutN: ax, proud: stemProud, axis: sax, wDir: sRad, dDir: sPal, radialU: sRad, palmarU: sPal, fitRad: rad0, fitPal: pal0, fitAxis: fit.dir, fitTiltDeg: angle(fit.dir, ax), length: val(stem.length), id: stem.id };
  // oblique volar-beak cut (technique step 2): from `beak.offset` mm palmar of the stem axis on the cut face, rising
  // distally at `beak.angle` degrees from the cut face; removes the palmar-proximal corner of the M1 base
  const bk = { offset: 3.5, angle: 45, on: true, ...(plan.beak || {}) };
  let beak = null;
  if (bk.on) {
    const a = bk.angle * RAD;
    const n = unit(add(mul(dDir, Math.sin(a)), mul(ax, -Math.cos(a))));
    beak = { p: add(Tc, mul(dDir, bk.offset)), n, offset: bk.offset, angle: bk.angle };
  }
  // ── neck & head ──
  const off = (neck.offset || 0) * RAD;
  const u = mvec(rotAxis(sax, (plan.neck.rot || 0) * RAD), sPal); // offset direction: stem palmar, rotated by `rot`
  const z = mul(sax, -1);
  const nv = unit(add(mul(z, Math.cos(off)), mul(u, Math.sin(off))));
  const Leff = val(neck.length) - PLAN_RULES.neckLossMm;
  const H = add(T, mul(nv, Leff)); // head centre, pre-op M1 coordinates
  // ── post-op M1 pose: translate H -> C ──
  const shift = sub(C, H);
  // ax points base -> head (distal): a shift along +ax moves the M1 away from the trapezium = lengthening
  const lengtheningMm = dot(shift, ax);
  const lateral = perpTo(shift, ax);
  const length = {
    lengtheningMm,
    lateralMm: len(lateral),
    lateralDir: { radial: dot(lateral, frame.radial), palmar: dot(lateral, frame.palmar) },
    shift,
  };
  const res = { beak, system: sys.key, sysName: sys.name, ids: { cup: cup.id, stem: stem.id, neck: neck.id }, cup: cupGeom, stem: stemGeom, neck: { base: T, dir: nv, head: H, length: Leff, offset: neck.offset, label: neck.label }, length, warnings, notes, post: { translate: shift, centre: C } };
  if (light) return res;
  // ── length vs target (arch / iso-length) ──
  const target = plan.lengthTarget || 0;
  res.length.target = target;
  // a quarter of a millimetre is within the measuring error: just past the limit is a note, not a warning
  if (lengtheningMm > target + PLAN_RULES.lengthenWarnMm + 0.25) warnings.push(`Lengthening ${lengtheningMm.toFixed(1)} mm is more than ${PLAN_RULES.lengthenWarnMm} mm beyond the target (${target.toFixed(1)} mm): risk of over-tensioning (stiffness, de Quervain tenosynovitis, wear). Use a shorter neck or resect more of the M1 base.`);
  else if (lengtheningMm > PLAN_RULES.lengthenWarnMm + 0.05 && target <= 0.5) notes.push(`Lengthening ${lengtheningMm.toFixed(1)} mm: more than 2 mm went with more de Quervain tenosynovitis in one series (Decroix 2026; others found no link). Justified if the thumb column is short (M1–M2 arch).`);
  const shortest = !sys.necks.some((n) => n.offset === neck.offset && val(n.length) < val(neck.length) - 0.01);
  if (shortest && !ctx.fusion && lengtheningMm > target + 1.5) notes.push(`The shortest neck still lengthens ${(lengtheningMm - target).toFixed(1)} mm more than the target: ${(Math.round(2 * (lengtheningMm - target)) / 2).toFixed(1)} mm more M1 resection would meet it.`);
  if (lengtheningMm < target - 2) warnings.push(`The thumb column stays ${(target - lengtheningMm).toFixed(1)} mm short of the target: risk of a loose joint / dislocation. Consider a longer neck.`);
  // ── orientation vs references ──
  const inc = incOf(ctx, a);
  res.cupInc = { ru: inc.ru, dp: inc.dp, ref: ctx.pastFound ? (art.past.estimated ? 'PAST (estimated)' : 'PAST') : 'DAST' };
  if (ctx.pastFound) {
    if (inc.dp > 5) warnings.push(`Cup inclined ${inc.dp.toFixed(0)}° dorsally relative to the proximal articular surface of the trapezium${art.past.estimated ? ' (estimated)' : ''}: dorsal inclination raises the risk of dislocation in flexion and opposition (Brauns 2019).`);
    const off = Math.hypot(inc.ru, inc.dp);
    if (off > 20 && Math.abs(inc.ru) <= PLAN_RULES.maxRUdeg && inc.dp <= 5) warnings.push(`Cup ${off.toFixed(0)}° from parallel with the ${art.past.estimated ? 'estimated ' : ''}PAST (${Math.abs(inc.ru).toFixed(0)}° ${inc.ru > 0 ? 'radial' : 'ulnar'}, ${Math.abs(inc.dp).toFixed(0)}° ${inc.dp > 0 ? 'dorsal' : 'palmar'}): the trapezium${ctx.fusion ? ' piece left by this cut' : ''} gives no bed parallel to it.${ctx.fusion ? ' Turn osteotomy 1 toward the PAST or move it proximally so the cup can sit parallel.' : ' Consider a smaller cup or shifting it.'}`);
    else if (off > 5 && Math.abs(inc.ru) <= PLAN_RULES.maxRUdeg && inc.dp <= 5) notes.push(`Cup ${off.toFixed(0)}° from parallel with the ${art.past.estimated ? 'estimated ' : ''}PAST (${Math.abs(inc.ru).toFixed(0)}° ${inc.ru > 0 ? 'radial' : 'ulnar'}${Math.abs(inc.dp) >= 1 ? `, ${Math.abs(inc.dp).toFixed(0)}° ${inc.dp > 0 ? 'dorsal' : 'palmar'}` : ''}) to stay in bone${ctx.fusion ? '; turning osteotomy 1 further toward the PAST lets it sit parallel' : ''}.`);
    if (Math.abs(inc.ru) > PLAN_RULES.maxRUdeg) warnings.push(`Cup inclined ${Math.abs(inc.ru).toFixed(0)}° ${inc.ru > 0 ? 'radially' : 'ulnarly'} relative to the proximal articular surface${art.past.estimated ? ' (estimated)' : ''} (more than 20°: less stable, Brauns 2019).`);
  }
  if (art.dast) {
    const dc = len(perpTo(sub(rim, art.dast.c), a));
    res.cupToDastMm = dc;
    if (dc > 3) warnings.push(`Cup centre ${dc.toFixed(1)} mm from the centre of the distal trapezial surface (series mean 2.2 mm).`);
  }
  // ── bone cover around the cup ──
  res.cupCover = cupCover(ctx, cupGeom);
  const thin = res.cupCover.thin;
  if (res.cupCover.outsidePct > 5) warnings.push(`${res.cupCover.outsidePct.toFixed(0)}% of the cup surface lies outside the trapezium${thin.length ? ` (${thin.join(', ')})` : ''}: risk of perforation or a loose cup. Move, shrink or tilt the cup.`);
  else if (res.cupCover.thinPct > 15) warnings.push(`Bone wall under 1 mm around ${res.cupCover.thinPct.toFixed(0)}% of the cup${thin.length ? ` (${thin.join(', ')})` : ''}.`);
  // residual trapezium height under the cup (pole to the scaphotrapezial facet)
  if (art.past) {
    const pole = sub(rim, mul(a, val(cup.h)));
    res.poleToSttMm = dot(sub(pole, art.past.c), ctx.nRef);
    if (res.poleToSttMm < 2) warnings.push(`Only ${Math.max(0, res.poleToSttMm).toFixed(1)} mm of trapezium between the cup pole and the scaphotrapezial joint.`);
  } else if (ctx.solid && ctx.solid.trapezium) {
    // facet not found: bone left beyond the pole along the cup axis, up to where it leaves the trapezium
    const pole = sub(rim, mul(a, val(cup.h))), T = ctx.solid.trapezium;
    let t = 0;
    while (t < 25 && T.inside(sub(pole, mul(a, t + 0.25)))) t += 0.25;
    res.poleToSttMm = t;
    res.poleToSttAlongAxis = true;
    if (t < 2) warnings.push(`Only ${t.toFixed(1)} mm of trapezium beyond the cup pole along the cup axis.`);
  }
  // a steep trapezoid facet is common (27 of 35 healthy public wrists reach 35° in 3D), so it is worth a remark only when the
  // planned cup is short of bone; the angle itself is always listed under Checks
  if (art.trastAngle >= 35 && (res.cupCover.outsidePct > 2 || res.cupCover.thinPct > 10)) notes.push(`The trapezium narrows under the cup (TRAST angle ${art.trastAngle.toFixed(0)}°, risk of perforation towards the trapezoid from 35°; Van Royen 2024): a more radial or more distal cup gains bone.`);
  if (art.m2facetMm != null && art.m2facetMm < 5) notes.push(`Small M2 facet on the trapezium (${art.m2facetMm.toFixed(1)} mm < 5 mm): higher perforation risk (Van Royen 2024).`);
  // ── stem fit ──
  const fits = stemFits(ctx, sys, tCut);
  res.stemFits = fits;
  const mine = fits.find((f) => f.id === stem.id);
  res.stemFill = mine;
  if (mine && mine.beyond) warnings.push(`Stem ${stem.id} is longer than the measured canal at this resection level.`);
  if (mine && mine.fill > 1.08) warnings.push(`Stem ${stem.id} is larger than the canal (fills ${(100 * mine.fill).toFixed(0)}% at ${mine.atMm} mm below the cut): cortical contact or fracture risk; a smaller size is advised.`);
  else if (mine && mine.fill < 0.6) notes.push(`Stem ${stem.id} fills only ${(100 * mine.fill).toFixed(0)}% of the canal: check rotational stability; a larger size may fit.`);
  res.stemCover = stemCover(ctx, stemGeom, stem);
  res.stemCentre = stemCentring(ctx, stemGeom);
  if (res.stemCentre && res.stemCentre.meanMm > 1.5) warnings.push(`The stem runs ${res.stemCentre.meanMm.toFixed(1)} mm from the middle of the canal on average: use "Centre in canal", or check the canal on the sections.`);
  if (res.stemCover.outsidePct > 3) warnings.push(`${res.stemCover.outsidePct.toFixed(0)}% of the stem surface lies outside the metacarpal: cortical breach.`);
  // ── neck/cup alignment at the scan pose ──
  res.neckCupAngle = angle(mul(nv, 1), a);
  res.resection = { tCut, m1RemainingMm: M1.length - tCut };
  return res;
}

/** How far the stem's axis runs from the middle of the canal, over the levels the stem occupies (mean and worst, mm). */
export function stemCentring(ctx, g) {
  const off = [];
  for (const s of ctx.canal.sections) {
    const c = s.ok && s.canal && s.canalCentre; if (!c) continue;
    const d = sub(c, g.top), t = dot(d, g.axis);
    if (t < 2 || t > g.length) continue;
    off.push(len(sub(d, mul(g.axis, t))));
  }
  return off.length < 5 ? null : { meanMm: off.reduce((a, b) => a + b, 0) / off.length, maxMm: Math.max(...off), levels: off.length };
}

/**
 * Stem axis fitted to the canal: weighted least-squares line through the canal centres from 2 mm below the cut to
 * the stem tip, each level weighted by 1 / (canal width × depth) so the snug diaphysis governs and the wide
 * metaphysis barely counts. Returns { p: point on the M1 cut plane, dir: distal unit vector } or null.
 */
export function stemAxisFit(ctx, tCut, L) {
  const M1 = ctx.id.M1, ax = M1.axis;
  const pts = [];
  for (const s of ctx.canal.sections) {
    const c = s.ok && s.canal && (s.canalCentre || s.centre);
    if (!c) continue;
    const t = dot(sub(c, M1.base), ax);
    if (t < tCut + 2 || t > tCut + L) continue;
    pts.push({ t, c, w: 1 / Math.max(4, s.canal.w * s.canal.d) });
  }
  if (pts.length < 4) return null;
  let W = 0, tm = 0; const cm = [0, 0, 0];
  for (const q of pts) { W += q.w; tm += q.w * q.t; for (let i = 0; i < 3; i++) cm[i] += q.w * q.c[i]; }
  tm /= W; for (let i = 0; i < 3; i++) cm[i] /= W;
  let stt = 0; const g = [0, 0, 0];
  for (const q of pts) { const dt = q.t - tm; stt += q.w * dt * dt; for (let i = 0; i < 3; i++) g[i] += q.w * dt * (q.c[i] - cm[i]); }
  if (stt < 1e-6) return null;
  let dir = unit(g);
  if (dot(dir, ax) < 0) dir = mul(dir, -1);
  const maxDeg = 15; // a canal fit further than this from the bone axis is noise: limit it
  const ang = angle(dir, ax);
  if (ang > maxDeg) dir = unit(add(mul(ax, Math.cos(maxDeg * RAD)), mul(unit(perpTo(dir, ax)), Math.sin(maxDeg * RAD))));
  const P = add(M1.base, mul(ax, tCut));
  const lam = dot(sub(P, cm), ax) / dot(dir, ax);
  return { p: add(cm, mul(dir, lam)), dir, n: pts.length };
}

function cupCover(ctx, g) {
  const T = ctx.solid.trapezium;
  const a = g.axis, u = g.radialU, v = g.palmarU;
  let n = 0, out = 0, thin = 0;
  const dirs = { radial: 0, ulnar: 0, palmar: 0, dorsal: 0, proximal: 0 };
  for (let i = 1; i < g.profile.length; i++) {
    const [r, zz] = g.profile[i], [r0, z0] = g.profile[i - 1];
    const tz = [r - r0, zz - z0];
    for (let k = 0; k < 24; k++) {
      const ph = (k / 24) * 2 * Math.PI, c = Math.cos(ph), s = Math.sin(ph);
      const radial = add(mul(u, c), mul(v, s));
      if (zz > -(g.proud || 0) + 1e-6) continue; // the proud part stands above the cut, out of the bone by design
      const p = add(g.rim, add(mul(radial, r), mul(a, zz)));
      // outward normal of the profile (rotate tangent by -90° in the r-z plane)
      const nr = -tz[1], nz = tz[0];
      const nn = unit(add(mul(radial, nr), mul(a, nz)));
      const outward = dot(nn, sub(p, g.rim)) < 0 && r < 0.2 ? mul(a, -1) : nn;
      n++;
      const inside = T.inside(p);
      if (!inside) { out++; tally(); continue; }
      if (!T.inside(add(p, mul(outward, 1.0)))) { thin++; tally(); }
      function tally() {
        if (r < 0.5 * g.d / 2) dirs.proximal++;
        else if (Math.abs(c) > Math.abs(s)) dirs[c > 0 ? 'radial' : 'ulnar']++;
        else dirs[s > 0 ? 'palmar' : 'dorsal']++;
      }
    }
  }
  const tot = out + thin;
  const where = Object.entries(dirs).filter(([, k]) => tot && k / tot > 0.25).map(([d]) => d);
  return { outsidePct: (100 * out) / n, thinPct: (100 * thin) / n, thin: where, samples: n };
}

function stemCover(ctx, g, stem) {
  const M = ctx.solid.m1;
  let n = 0, out = 0;
  const L = val(stem.length);
  for (let s = 1; s < L; s += 1) {
    const sec = stemSection(stem, s);
    const c = add(g.top, mul(g.axis, s));
    for (let k = 0; k < 16; k++) {
      const ph = (k / 16) * 2 * Math.PI;
      const p = add(c, add(mul(g.wDir, (Math.cos(ph) * sec.w) / 2), mul(g.dDir, (Math.sin(ph) * sec.d) / 2)));
      n++;
      if (!M.inside(p)) out++;
    }
  }
  return { outsidePct: (100 * out) / n };
}

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const round1 = (x) => Math.round(x * 10) / 10;
