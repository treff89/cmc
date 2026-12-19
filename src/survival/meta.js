// Implant survival meta-analysis: pure functions over src/survival/data.json (built by tools/survival/build.py). No DOM.
//
// Each study is a list of survival points (t years, S %, lo, hi) — its Kaplan–Meier estimates, or the crude
// proportion unrevised at its mean follow-up. A pooled line is a random-effects meta-analysis of the proportion
// revised at each whole year: every study whose follow-up reaches that year contributes its survival there, read
// off its own points (linear from 100% at time 0 between them, the usual assumption when only an end point is
// published). Proportions use the Freeman–Tukey double-arcsine transform (zero-event series included without a
// continuity correction), DerSimonian–Laird between-study variance, back-transformed at the harmonic-mean size.

/** Study survival (%) at t years, or null beyond its last reported time (a small tolerance lets a 4.9-year series count at 5). */
export function survAt(study, t, tol = 0.25) {
  const pts = study.pts;
  if (!pts.length || t > pts.at(-1)[0] + tol) return null;
  if (t >= pts.at(-1)[0]) return pts.at(-1)[1];
  let t0 = 0, s0 = 100;
  for (const [ti, si] of pts) {
    if (t <= ti) return s0 + ((t - t0) / (ti - t0)) * (si - s0);
    t0 = ti; s0 = si;
  }
  return pts.at(-1)[1];
}

/** Thumbs effectively behind the estimate at t: the cohort size, or less when a published CI shows that
 *  attrition left fewer at risk (n = p(1−p)/SE², from the first reported point at or after t). */
export function effN(study, t) {
  const n = study.n;
  const p = study.pts.find((x) => x[0] >= t - 0.25) || study.pts.at(-1);
  if (!p || p[2] == null || p[3] == null) return n;
  const s = p[1] / 100, se = (p[3] - p[2]) / 392;
  if (se <= 0 || s >= 1 || s <= 0) return n;
  return Math.max(5, Math.min(n, (s * (1 - s)) / (se * se)));
}

/** Last reported time of a study (years). */
export const lastT = (study) => (study.pts.length ? study.pts.at(-1)[0] : 0);

const ft = (x, n) => 0.5 * (Math.asin(Math.sqrt(x / (n + 1))) + Math.asin(Math.sqrt((x + 1) / (n + 1))));

/** Inverse of the double-arcsine transform: the proportion p whose transform at sample size nh (the harmonic mean
 *  of the pooled series) equals y, found by bisection. Exact for a single series and monotonic everywhere, unlike
 *  Miller's closed form, which breaks down for proportions near 0. */
export function ftInverse(y, nh) {
  if (!(y > ft(0, nh))) return 0;
  if (y >= ft(nh, nh)) return 1;
  let a = 0, b = 1;
  for (let i = 0; i < 60; i++) { const m = (a + b) / 2; if (ft(m * nh, nh) < y) a = m; else b = m; }
  return (a + b) / 2;
}

/** Random-effects pooled proportion of events. items = [{ x: events, n }]. Returns { p, lo, hi, k, n, tau2, i2 }. */
export function poolProportion(items) {
  const k = items.length;
  if (!k) return null;
  const ys = items.map(({ x, n }) => ft(x, n)), vs = items.map(({ n }) => 1 / (4 * n + 2));
  const w = vs.map((v) => 1 / v), sw = w.reduce((a, b) => a + b, 0);
  const yf = w.reduce((a, wi, i) => a + wi * ys[i], 0) / sw;
  const q = w.reduce((a, wi, i) => a + wi * (ys[i] - yf) ** 2, 0);
  const c = sw - w.reduce((a, wi) => a + wi * wi, 0) / sw;
  const tau2 = k > 1 ? Math.max(0, (q - (k - 1)) / c) : 0;
  const wr = vs.map((v) => 1 / (v + tau2)), swr = wr.reduce((a, b) => a + b, 0);
  const y = wr.reduce((a, wi, i) => a + wi * ys[i], 0) / swr, se = Math.sqrt(1 / swr);
  const nh = k / items.reduce((a, { n }) => a + 1 / n, 0);
  return {
    p: ftInverse(y, nh), lo: ftInverse(Math.max(0, y - 1.96 * se), nh), hi: ftInverse(Math.min(Math.PI / 2, y + 1.96 * se), nh),
    k, n: Math.round(items.reduce((a, { n }) => a + n, 0)), tau2, i2: k > 1 && q > 0 ? Math.max(0, (q - (k - 1)) / q) : 0,
  };
}

/** Pooled survivorship line for a set of studies (one implant). Points at whole years where at least `minK` studies
 *  reach; survival kept non-increasing (a cumulative revision cannot fall), bounds likewise.
 *  Returns [{ t, s, lo, hi, k, n, i2, ids }], starting at { t: 0, s: 100 }. */
export function pooledCurve(studies, { minK = 2, step = 1 } = {}) {
  const usable = studies.filter((s) => s.n && s.pts.length);
  const tMax = Math.floor(Math.max(0, ...usable.map(lastT)) + 0.25);
  const out = [{ t: 0, s: 100, lo: 100, hi: 100, k: usable.length, n: usable.reduce((a, s) => a + s.n, 0), i2: 0, ids: [] }];
  let run = { p: 0, lo: 0, hi: 0 };
  for (let t = step; t <= tMax; t += step) {
    const items = [], ids = [];
    for (const s of usable) {
      const v = survAt(s, t);
      if (v == null) continue;
      const n = effN(s, t);
      items.push({ x: n * (1 - v / 100), n }); ids.push(s.id);
    }
    if (items.length < minK) break;
    const r = poolProportion(items);
    run = { p: Math.max(run.p, r.p), lo: Math.max(run.lo, r.lo), hi: Math.max(run.hi, r.hi) };
    out.push({ t, s: 100 * (1 - run.p), lo: 100 * (1 - run.hi), hi: 100 * (1 - run.lo), k: r.k, n: r.n, i2: r.i2, ids });
  }
  return out;
}

/** Revisions per 100 component-years, random effects on the log rate (0.5 added to zero-event series). Component-years
 *  per study ≈ n · t · (1 + S)/2 (revised thumbs contribute half their time on average), revisions = n · (1 − S). */
export function pooledRate(studies) {
  const items = studies.filter((s) => s.n && s.pts.length).map((s) => {
    const [t, sv] = s.pts.at(-1);
    const r = s.n * (1 - sv / 100), cy = s.n * t * (1 + sv / 100) / 2;
    const rc = r < 0.5 ? r + 0.5 : r;
    return { y: Math.log(rc / cy), v: 1 / rc, r, cy };
  }).filter((x) => x.cy > 0);
  const k = items.length;
  if (!k) return null;
  const w = items.map((x) => 1 / x.v), sw = w.reduce((a, b) => a + b, 0);
  const yf = w.reduce((a, wi, i) => a + wi * items[i].y, 0) / sw;
  const q = w.reduce((a, wi, i) => a + wi * (items[i].y - yf) ** 2, 0);
  const c = sw - w.reduce((a, wi) => a + wi * wi, 0) / sw;
  const tau2 = k > 1 ? Math.max(0, (q - (k - 1)) / c) : 0;
  const wr = items.map((x) => 1 / (x.v + tau2)), swr = wr.reduce((a, b) => a + b, 0);
  const y = wr.reduce((a, wi, i) => a + wi * items[i].y, 0) / swr, se = Math.sqrt(1 / swr);
  return {
    rate: 100 * Math.exp(y), lo: 100 * Math.exp(y - 1.96 * se), hi: 100 * Math.exp(y + 1.96 * se), k,
    revisions: Math.round(items.reduce((a, x) => a + x.r, 0)), cy: Math.round(items.reduce((a, x) => a + x.cy, 0)),
    i2: k > 1 && q > 0 ? Math.max(0, (q - (k - 1)) / q) : 0,
  };
}

/** Studies counted for an implant: neither excluded nor superseded by a longer report of the same cohort. */
export const included = (data, im) => data.studies.filter((s) => s.im === im && !s.excluded && !s.supersededBy);

/** Pooled survival at year t from a curve, or null when the line does not reach t. */
export const curveAt = (curve, t) => curve.find((p) => p.t === t) || null;
