// Implant survival page: published series and register data per thumb CMC1 implant, drawn as a scatter of studies
// (bubble = one cohort at its longest follow-up, sized by thumbs) with an optional pooled random-effects line + 95% CI.
// Data are bundled (the page allows no fetches); the statistics live in ../survival/meta.js.
import DATA from '../survival/data.json' with { type: 'json' };
import { included, pooledCurve, pooledRate, curveAt, lastT } from '../survival/meta.js';

// First three categorical slots of the validated dark palette: the most that stay distinguishable (all pairs, incl.
// colour-vision deficiency) in a scatter. Each also gets its own marker shape, so identity never rests on colour alone.
const SLOTS = [
  { color: '#338ced', shape: 'circle' },
  { color: '#e76624', shape: 'square' },
  { color: '#00a888', shape: 'triangle' },
];
const MAX_SEL = SLOTS.length;
const SURFACE = '#151a21';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const f1 = (v) => (v == null ? '—' : (Math.round(v * 10) / 10).toFixed(1));
const yrs = (t) => (t == null ? '—' : `${t >= 10 ? Math.round(t) : f1(t)} yr`);
const nfmt = (n) => Number(n).toLocaleString('en-GB');
const pubmed = (pmid) => `https://pubmed.ncbi.nlm.nih.gov/${encodeURIComponent(pmid)}/`;

const byIm = Object.fromEntries(DATA.implants.map((im) => [im.id, im]));
const byStudy = Object.fromEntries(DATA.studies.map((s) => [s.id, s]));
const maxN = Math.max(...DATA.studies.filter((s) => s.n).map((s) => s.n));
const cache = {};
function summary(imId) {
  if (cache[imId]) return cache[imId];
  const studies = included(DATA, imId);
  const curve = studies.length >= 2 ? pooledCurve(studies) : null;
  const rate = studies.length ? pooledRate(studies) : null;
  const n = studies.reduce((a, s) => a + s.n, 0);
  const longest = studies.length ? Math.max(...studies.map(lastT)) : null;
  return (cache[imId] = { studies, curve, rate, n, longest });
}

/** Marker path for a shape centred on (x, y) with "radius" r (equal-area-ish across shapes). */
function marker(shape, x, y, r) {
  if (shape === 'square') { const h = r * 0.89; return `<rect x="${(x - h).toFixed(1)}" y="${(y - h).toFixed(1)}" width="${(2 * h).toFixed(1)}" height="${(2 * h).toFixed(1)}" rx="1.5"`; }
  if (shape === 'triangle') { const h = r * 1.25; return `<path d="M${x.toFixed(1)},${(y - h).toFixed(1)}L${(x + h * 0.95).toFixed(1)},${(y + h * 0.65).toFixed(1)}L${(x - h * 0.95).toFixed(1)},${(y + h * 0.65).toFixed(1)}Z"`; }
  return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}"`;
}
const swatch = (slot, size = 12) => `<svg class="sv-sw" width="${size}" height="${size}" viewBox="0 0 12 12" aria-hidden="true">${marker(slot.shape, 6, 6, 4.4)} fill="${slot.color}"/></svg>`;

export function mountSurvival(root) {
  const st = { sel: [], pool: false, tip: null, msg: '' };

  // ── left: implant list ──
  function listHtml() {
    return DATA.groups.map((g) => {
      const rows = DATA.implants.filter((im) => im.group === g.id).map((im) => {
        const s = summary(im.id), i = st.sel.indexOf(im.id);
        const five = s.curve && curveAt(s.curve, 5);
        const chip = five ? `${f1(five.s)}% at 5 yr` : s.studies.length === 1 ? `${f1(s.studies[0].pts.at(-1)[1])}% at ${yrs(lastT(s.studies[0]))}` : '';
        const meta = im.none ? 'no usable series' : `${s.studies.length} ${s.studies.length === 1 ? 'series' : 'series'} · ${nfmt(s.n)} thumbs · to ${yrs(s.longest)}`;
        return `<li><button class="sv-im${i >= 0 ? ' on' : ''}${im.none ? ' none' : ''}" data-im="${im.id}" aria-pressed="${i >= 0}"${im.none ? ' disabled' : ''}>`
          + `<span class="sv-mark">${i >= 0 ? swatch(SLOTS[i]) : ''}</span>`
          + `<span class="sv-name">${esc(im.name)}${im.planner ? ' <span class="sv-tag" title="Templated by the planner">planner</span>' : ''}<span class="sv-maker">${esc(im.maker)}${im.note ? ` · ${esc(im.note)}` : ''}</span></span>`
          + `<span class="sv-meta">${esc(meta)}${chip ? `<b>${esc(chip)}</b>` : ''}</span></button></li>`;
      }).join('');
      return `<div class="sv-grp"><h3>${esc(g.label)}</h3><ul>${rows}</ul></div>`;
    }).join('');
  }

  // ── the plot ──
  function plotHtml() {
    if (!st.sel.length) {
      return '<div class="sv-empty"><p>Pick an implant on the left to see every published series as a point: survival free of revision at that series\' longest follow-up, sized by the number of thumbs. Up to three implants can be compared at once.</p><p><b>Combine studies</b> then pools each implant\'s series into one line with its 95% confidence band.</p></div>';
    }
    const W = 760, H = 400, L = 50, R = 132, T = 14, B = 42;
    const sets = st.sel.map((id, i) => ({ id, slot: SLOTS[i], im: byIm[id], ...summary(id) }));
    const allPts = sets.flatMap((s) => s.studies.flatMap((x) => x.pts));
    const tTop = Math.max(5, ...allPts.map((p) => p[0]));
    const xmax = tTop <= 6 ? Math.ceil(tTop) : Math.ceil(tTop / 5) * 5;
    let low = Math.min(...allPts.map((p) => p[1]));
    if (st.pool) for (const s of sets) if (s.curve) low = Math.min(low, ...s.curve.map((p) => p.lo));
    const ymin = Math.max(0, Math.min(90, Math.floor((low - 2) / 10) * 10));
    const x = (t) => L + (t / xmax) * (W - L - R), y = (v) => T + ((100 - v) / (100 - ymin)) * (H - T - B);
    const rOf = (n) => 4 + 9 * Math.sqrt(n / maxN);

    let g = '';
    const ystep = 100 - ymin > 40 ? 10 : 5;
    for (let v = ymin; v <= 100; v += ystep) g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="sv-gl"/><text x="${L - 7}" y="${y(v) + 4}" class="sv-ax" text-anchor="end">${v}%</text>`;
    const xstep = xmax <= 6 ? 1 : xmax <= 15 ? 2 : 5;
    for (let t = 0; t <= xmax; t += xstep) g += `<text x="${x(t)}" y="${H - B + 17}" class="sv-ax" text-anchor="middle">${t}</text>`;
    g += `<line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" class="sv-base"/>`;
    g += `<text x="${(L + W - R) / 2}" y="${H - 5}" class="sv-ax" text-anchor="middle">Years after implantation</text>`;
    g += `<text x="13" y="${(T + H - B) / 2}" class="sv-ax" text-anchor="middle" transform="rotate(-90 13 ${(T + H - B) / 2})">Free of revision</text>`;

    let bands = '', lines = '', dots = '', hits = '';
    const ends = [];
    for (const s of sets) {
      const { color, shape } = s.slot;
      const faded = st.pool && s.curve;
      for (const stu of s.studies) {
        const pts = stu.pts;
        if (pts.length > 1) lines += `<polyline points="${[[0, 100], ...pts].map((p) => `${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(' ')}" fill="none" stroke="${color}" stroke-width="1.25" opacity="${faded ? 0.18 : 0.4}"/>`;
        for (const p of pts.slice(0, -1)) dots += `<circle cx="${x(p[0]).toFixed(1)}" cy="${y(p[1]).toFixed(1)}" r="2.5" fill="${color}" opacity="${faded ? 0.3 : 0.7}"/>`;
        const last = pts.at(-1), r = rOf(stu.n);
        dots += `${marker(shape, x(last[0]), y(last[1]), r)} fill="${color}" fill-opacity="${faded ? 0.25 : 0.62}" stroke="${SURFACE}" stroke-width="2"/>`;
        hits += `${marker('circle', x(last[0]), y(last[1]), Math.max(r + 4, 9))} class="sv-hit" data-study="${stu.id}" tabindex="0" role="img" aria-label="${esc(`${stu.au} ${stu.yr}: ${f1(last[1])}% at ${yrs(last[0])}, ${stu.n} thumbs`)}"/>`;
      }
      if (st.pool) {
        if (s.curve && s.curve.length > 1) {
          const c = s.curve;
          bands += `<polygon points="${[...c.map((p) => `${x(p.t).toFixed(1)},${y(p.hi).toFixed(1)}`), ...c.slice().reverse().map((p) => `${x(p.t).toFixed(1)},${y(p.lo).toFixed(1)}`)].join(' ')}" fill="${color}" opacity="0.16"/>`;
          lines += `<polyline points="${c.map((p) => `${x(p.t).toFixed(1)},${y(p.s).toFixed(1)}`).join(' ')}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round"/>`;
          const every = c.at(-1).t > 12 ? 5 : c.at(-1).t > 6 ? 2 : 1;
          for (const p of c.slice(1)) {
            if (p.t % every === 0 || p === c.at(-1)) dots += `${marker(shape, x(p.t), y(p.s), 4)} fill="${color}" stroke="${SURFACE}" stroke-width="1.5"/>`;
            hits += `<circle cx="${x(p.t).toFixed(1)}" cy="${y(p.s).toFixed(1)}" r="9" class="sv-hit" data-pool="${s.id}" data-t="${p.t}" tabindex="0" role="img" aria-label="${esc(`${s.im.name} pooled: ${f1(p.s)}% at ${p.t} years`)}"/>`;
          }
          ends.push({ s, t: c.at(-1).t, v: c.at(-1).s, label: s.im.name });
        } else if (s.studies.length === 1) {
          const stu = s.studies[0];
          lines += `<polyline points="${[[0, 100], ...stu.pts].map((p) => `${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(' ')}" fill="none" stroke="${color}" stroke-width="2" stroke-dasharray="6 4"/>`;
          ends.push({ s, t: lastT(stu), v: stu.pts.at(-1)[1], label: `${s.im.name} (one series)` });
        }
      }
    }
    // direct labels at line ends, nudged apart vertically
    ends.sort((a, b) => y(a.v) - y(b.v));
    let prev = -1e9, labels = '';
    for (const e of ends) {
      const ly = Math.max(y(e.v) + 4, prev + 15); prev = ly;
      const lx = Math.min(x(e.t) + 8, W - R + 6);
      labels += `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" class="sv-lab">${esc(e.label)}</text>`;
    }
    const legend = sets.map((s) => {
      const five = s.curve && curveAt(s.curve, 5);
      return `<li>${swatch(s.slot)} <b>${esc(s.im.name)}</b> <span class="faint">${s.studies.length} series, ${nfmt(s.n)} thumbs${five && st.pool ? `, pooled 5 yr ${f1(five.s)}%` : ''}</span> <button class="link" data-drop="${s.id}" aria-label="Remove ${esc(s.im.name)}">×</button></li>`;
    }).join('');
    return `<svg viewBox="0 0 ${W} ${H}" class="sv-svg" role="group" aria-label="Implant survival: published series${st.pool ? ' and pooled lines' : ''}">${g}${bands}${lines}${dots}${labels}${hits}</svg>`
      + `<ul class="sv-legend">${legend}<li class="faint">Marker size: number of thumbs (largest ${nfmt(maxN)}).${st.pool ? ' Line: random-effects pooled survival, band: 95% CI; drawn while at least two series reach that year.' : ' Small dots: a series\' earlier Kaplan–Meier points.'}</li></ul>`;
  }

  // ── per-implant summary and study tables (the table view of the plot) ──
  function detailHtml() {
    return st.sel.map((id, i) => {
      const im = byIm[id], s = summary(id);
      const at = (t) => {
        const p = s.curve && curveAt(s.curve, t);
        return p ? `<b>${f1(p.s)}%</b> <span class="faint">(${f1(p.lo)}–${f1(p.hi)}; ${p.k} series, I² ${Math.round(p.i2 * 100)}%)</span>` : '<span class="faint">—</span>';
      };
      const rate = s.rate ? `${s.rate.rate.toFixed(2)} <span class="faint">(${s.rate.lo.toFixed(2)}–${s.rate.hi.toFixed(2)}; ≈${nfmt(s.rate.revisions)} revisions in ≈${nfmt(s.rate.cy)} component-years)</span>` : '—';
      const all = DATA.studies.filter((x) => x.im === id).sort((a, b) => !!a.supersededBy - !!b.supersededBy || !!a.excluded - !!b.excluded || lastT(b) - lastT(a));
      const rows = all.map((x) => {
        const last = x.pts.at(-1);
        const surv = last ? `${f1(last[1])}%${last[2] != null ? ` (${f1(last[2])}–${f1(last[3])})` : ''} at ${yrs(last[0])}` : '—';
        const kind = x.kind === 'km' ? 'Kaplan–Meier' : `${x.rev ?? '?'} of ${x.n} revised`;
        const why = x.supersededBy ? `Same cohort as ${esc(byStudy[x.supersededBy].au)} ${byStudy[x.supersededBy].yr}: not counted again` : x.excluded ? `Not used: ${esc(x.excluded)}` : '';
        const fu = x.fu != null ? `${f1(x.fu)} yr${x.mn ? ` (min ${f1(x.mn)})` : ''}` : x.mn ? `min ${f1(x.mn)} yr` : '—';
        return `<tr class="${x.supersededBy || x.excluded ? 'sv-off' : ''}"><td><a href="${pubmed(x.pmid)}" target="_blank" rel="noopener noreferrer">${esc(x.au)} ${x.yr}</a>${x.also ? `<span class="faint sv-also">also ${esc(x.also.join(', '))}</span>` : ''}</td>`
          + `<td>${esc(x.ds)}${x.dx !== 'OA' ? ` · ${esc(x.dx)}` : ''}</td><td class="num">${x.n ?? '—'}</td><td>${fu}</td><td class="sv-surv">${surv}<span class="faint"> · ${kind}</span></td>`
          + `<td class="sv-note">${why ? `<b>${why}.</b> ` : ''}${esc(x.note)}${x.src === 'full text' ? ' <span class="faint">(full text)</span>' : ''}</td></tr>`;
      }).join('');
      return `<section class="sv-card"><h3>${swatch(SLOTS[i], 14)} ${esc(im.name)} <span class="faint">${esc(im.maker)}</span></h3>`
        + `<dl class="sv-dl"><dt>Series pooled</dt><dd>${s.studies.length} cohorts, ${nfmt(s.n)} thumbs, longest ${yrs(s.longest)}</dd>`
        + `<dt>Pooled survival</dt><dd>2 yr ${at(2)}<br>5 yr ${at(5)}<br>10 yr ${at(10)}</dd>`
        + `<dt>Revisions / 100 component-years</dt><dd>${rate}</dd></dl>`
        + `<div class="sv-tw"><table class="sv-t"><thead><tr><th>Study</th><th>Design</th><th class="num">Thumbs</th><th>Follow-up</th><th>Survival</th><th>Notes</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
    }).join('');
  }

  function overviewHtml() {
    const rows = DATA.groups.map((g) => {
      const ims = DATA.implants.filter((im) => im.group === g.id && !im.none);
      return `<tr class="sv-gh"><th colspan="7">${esc(g.label)}</th></tr>` + ims.map((im) => {
        const s = summary(im.id);
        const at = (t) => { const p = s.curve && curveAt(s.curve, t); return p ? `${f1(p.s)}% <span class="faint">(${f1(p.lo)}–${f1(p.hi)}, k ${p.k})</span>` : '—'; };
        return `<tr><td>${esc(im.name)}</td><td class="num">${s.studies.length}</td><td class="num">${nfmt(s.n)}</td><td>${at(2)}</td><td>${at(5)}</td><td>${at(10)}</td><td class="num">${s.rate ? s.rate.rate.toFixed(2) : '—'}</td></tr>`;
      }).join('');
    }).join('');
    return `<div class="sv-tw"><table class="sv-t sv-ov"><thead><tr><th>Implant</th><th class="num">Series</th><th class="num">Thumbs</th><th>Pooled 2 yr</th><th>Pooled 5 yr</th><th>Pooled 10 yr</th><th class="num">Rev./100 cy</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function methodsHtml() {
    const s = DATA.search;
    const nPub = DATA.studies.length, inc = DATA.studies.filter((x) => !x.excluded && !x.supersededBy);
    return `<details class="sv-src"><summary>How the data were collected and pooled</summary>
      <ul>
        <li><b>Search</b> (${esc(s.date)}): ${esc(s.database)}. Query: <code>${esc(s.query)}</code>; ${nfmt(s.hits)} records screened. Every series reporting implant survival or a revision count with its follow-up was extracted: ${nPub} publications, ${inc.length} independent cohorts, ${nfmt(inc.reduce((a, x) => a + x.n, 0))} thumbs.</li>
        <li><b>Registers.</b> ${esc(s.registers)} The literature therefore dominates, with its known biases: designer and high-volume centres, single-surgeon series and publication of good results.</li>
        <li><b>One cohort counts once.</b> When the same group reports the same patients more than once (or a later paper extends an earlier one), only the report with the longest follow-up is pooled; earlier reports are listed under it, greyed. Overlap between a register and a single centre is resolved the same way.</li>
        <li><b>End point:</b> revision (removal or exchange of a component, or conversion to another procedure), as each paper defines it. Where a Kaplan–Meier estimate is published it is used; otherwise the crude proportion unrevised at the mean (or minimum) follow-up.</li>
        <li><b>Pooling</b> (Combine studies): at each whole year, every series whose follow-up reaches that year contributes its survival there (read off its own points, linear from 100% at implantation). Proportions revised are pooled with the Freeman–Tukey double-arcsine transform and a DerSimonian–Laird random-effects model; I² is the share of variation due to real between-series differences. The line is kept non-increasing and is drawn only while two or more series reach the year. Late years rest on the few long series, which tend to come from experienced centres. Revisions per 100 component-years are pooled the same way on the log scale as a single comparable rate.</li>
        <li><b>Not a substitute for registers.</b> Series differ in case mix, surgeon experience, era, loss to follow-up and what counts as a revision. Compare the size and direction of differences and read the confidence bands, not small gaps.</li>
      </ul>
      <details class="sv-ex"><summary>Read but not used (${DATA.excluded.length})</summary><ul>${DATA.excluded.map(([p, who, why]) => `<li><a href="${pubmed(p)}" target="_blank" rel="noopener noreferrer">${esc(who)}</a>: ${esc(why)}</li>`).join('')}</ul></details>
    </details>`;
  }

  function render() {
    root.innerHTML = `<div class="sv">
      <p class="sv-lede">Survival free of revision for thumb CMC1 implants, from every published series and register report found (${DATA.studies.filter((x) => !x.excluded && !x.supersededBy).length} independent cohorts). Click an implant to see its studies; <b>Combine studies</b> pools them into one line with a 95% confidence band.</p>
      <div class="sv-body">
        <nav class="sv-list" aria-label="Implants">${listHtml()}</nav>
        <div class="sv-main">
          <div class="sv-ctl">
            <button class="btn small${st.pool ? ' primary' : ''}" data-pool aria-pressed="${st.pool}" ${st.sel.length ? '' : 'disabled'}>${st.pool ? 'Combined: showing pooled lines' : 'Combine studies'}</button>
            ${st.sel.length ? '<button class="link" data-clear>Clear</button>' : ''}
            <span class="faint small" role="status">${esc(st.msg)}</span>
          </div>
          <div class="sv-plot">${plotHtml()}</div>
          ${detailHtml()}
          <details class="sv-src"><summary>All implants at a glance (pooled)</summary>${overviewHtml()}</details>
          ${methodsHtml()}
        </div>
      </div></div>`;
  }

  // ── tooltips ──
  function hideTip() { if (st.tip) { st.tip.remove(); st.tip = null; } }
  function showTip(node, ev) {
    hideTip();
    let html = '';
    if (node.dataset.study) {
      const x = byStudy[node.dataset.study], last = x.pts.at(-1), im = byIm[x.im];
      html = `<b>${esc(x.au)} ${x.yr}</b> <span class="faint">${esc(im.name)}</span><dl>`
        + `<dt>Survival</dt><dd>${f1(last[1])}%${last[2] != null ? ` (95% CI ${f1(last[2])}–${f1(last[3])})` : ''} at ${yrs(last[0])}${x.kind === 'km' ? ' · Kaplan–Meier' : ` · ${x.rev} of ${x.n} revised`}</dd>`
        + `<dt>Thumbs</dt><dd>${x.n}</dd><dt>Follow-up</dt><dd>${x.fu != null ? `mean ${f1(x.fu)} yr` : ''}${x.mn ? `${x.fu != null ? ', ' : ''}min ${f1(x.mn)} yr` : ''}${x.fu == null && !x.mn ? '—' : ''}</dd>`
        + `<dt>Design</dt><dd>${esc(x.ds)}${x.dx !== 'OA' ? ` · ${esc(x.dx)}` : ''}</dd>`
        + (x.also ? `<dt>Earlier reports</dt><dd>${esc(x.also.join(', '))}</dd>` : '')
        + (x.note ? `<dt>Note</dt><dd>${esc(x.note)}</dd>` : '') + `<dt>PubMed</dt><dd>${esc(x.pmid)}</dd></dl>`;
    } else if (node.dataset.pool) {
      const s = summary(node.dataset.pool), p = curveAt(s.curve, Number(node.dataset.t));
      html = `<b>${esc(byIm[node.dataset.pool].name)}</b> <span class="faint">pooled, ${p.t} years</span><dl><dt>Free of revision</dt><dd>${f1(p.s)}% (95% CI ${f1(p.lo)}–${f1(p.hi)})</dd>`
        + `<dt>Series</dt><dd>${p.k} (≈${nfmt(p.n)} thumbs behind the estimate)</dd><dt>Heterogeneity</dt><dd>I² ${Math.round(p.i2 * 100)}%</dd>`
        + `<dt>From</dt><dd>${esc(p.ids.map((id) => `${byStudy[id].au} ${byStudy[id].yr}`).join(', '))}</dd></dl>`;
    }
    if (!html) return;
    const tip = document.createElement('div');
    tip.className = 'sv-tip'; tip.innerHTML = html;
    document.body.appendChild(tip); st.tip = tip;
    const r = node.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
    const cx = ev?.clientX ?? r.right, cy = ev?.clientY ?? r.top;
    let left = cx + 14, top = cy + 14;
    if (left + w > innerWidth - 8) left = Math.max(8, cx - w - 14);
    if (top + h > innerHeight - 8) top = Math.max(8, cy - h - 14);
    tip.style.left = `${left}px`; tip.style.top = `${top}px`;
  }

  root.addEventListener('click', (ev) => {
    const t = ev.target;
    const b = t.closest('button.sv-im[data-im]');
    if (b) {
      const id = b.dataset.im, i = st.sel.indexOf(id);
      st.msg = '';
      if (i >= 0) st.sel.splice(i, 1);
      else {
        if (st.sel.length >= MAX_SEL) { st.msg = `Up to ${MAX_SEL} implants at once: ${byIm[st.sel[0]].name} was replaced.`; st.sel.shift(); }
        st.sel.push(id);
      }
      hideTip(); render(); return;
    }
    if (t.closest('[data-pool]')) { st.pool = !st.pool; render(); return; }
    if (t.closest('[data-clear]')) { st.sel = []; st.msg = ''; render(); return; }
    const d = t.closest('[data-drop]');
    if (d) { st.sel = st.sel.filter((x) => x !== d.dataset.drop); render(); }
  });
  root.addEventListener('mouseover', (ev) => { const n = ev.target.closest?.('.sv-hit'); if (n) showTip(n, ev); });
  root.addEventListener('mousemove', (ev) => { const n = ev.target.closest?.('.sv-hit'); if (n && st.tip) showTip(n, ev); });
  root.addEventListener('mouseout', (ev) => { if (ev.target.closest?.('.sv-hit') && !ev.relatedTarget?.closest?.('.sv-hit')) hideTip(); });
  root.addEventListener('focusin', (ev) => { const n = ev.target.closest?.('.sv-hit'); if (n) showTip(n); });
  root.addEventListener('focusout', hideTip);
  render();
  return {
    select(ids) { st.sel = ids.filter((id) => byIm[id] && !byIm[id].none).slice(0, MAX_SEL); render(); },
    hide: hideTip,
  };
}
