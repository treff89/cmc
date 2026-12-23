// CMC Planner — page logic. All analysis runs in a Web Worker started from an inlined Blob; nothing is fetched.
import workerSource from 'worker-source';
import { PlanViewer } from './viewer.js';
import { Image2D } from './image2d.js';
import { RomMap, ROM_COLORS } from './romview.js';
import { PdfDoc } from './pdf.js';
import { SYSTEMS, SOURCES, val, neckOf } from '../cmc/implants.js';
import { poseRotation, ROM_DEFAULTS } from '../cmc/kinematics.js';
import { XR_LANDMARKS, xrPlan, xrDefaults, XR_FILL_MAX } from '../cmc/xrayplan.js';
import { XR_AUTO_KEYS } from '../cmc/xrauto.js';
import { drrPixel } from '../cmc/drr.js';
import { applyPose as poseThumb } from '../cmc/apview.js';
import { stemSection, cupProfile, cupOf, stemOf } from '../cmc/implants.js';
import { cupProudDefault, PLAN_RULES, archTarget } from '../cmc/plan.js';
import { rotAxis, mvec, unit as vunit } from '../cmc/vec.js';
import { mountSurvival } from './survival.js';

const $ = (s) => document.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return e;
};
const fmt = (v, d = 1, unit = '') => (Number.isFinite(v) ? `${(Math.round(v * 10 ** d) / 10 ** d + 0).toFixed(d)}${unit}` : '—'); // + 0: no "-0"
const sgn = (v, d = 1, unit = ' mm') => (Number.isFinite(v) ? `${v > 0 ? '+' : ''}${v.toFixed(d)}${unit}` : '—');

const worker = new Worker(URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' })));
const st = {
  mode: null, a: null, plan: null, ev: null, rom: null, pose: null, seq: 0, romSeq: 0, poseSeq: 0,
  functional: { ...ROM_DEFAULTS.functional }, view: 'plan', tool: null, brushR: 2, pickBones: false,
  xr: null, pendingPlan: null, scan: null,
};

// ───────────────────────── implant survival page ─────────────────────────
let survival = null, survivalFrom = null;
function showSurvival(on) {
  const page = $('#survival');
  if (on && page.hidden) {
    if (!survival) survival = mountSurvival($('#survival-root'));
    survivalFrom = !$('#app').hidden ? 'app' : 'intro';
    $('#intro').hidden = true; $('#app').hidden = true; document.body.classList.remove('app');
    page.hidden = false; $('#btn-survival').setAttribute('aria-pressed', 'true');
    if (location.hash !== '#survival') history.replaceState(null, '', '#survival');
    scrollTo(0, 0);
  } else if (!on && !page.hidden) {
    survival?.hide();
    page.hidden = true; $('#btn-survival').setAttribute('aria-pressed', 'false');
    if (survivalFrom === 'app') { $('#app').hidden = false; document.body.classList.add('app'); } else $('#intro').hidden = false;
    if (location.hash === '#survival') history.replaceState(null, '', location.pathname + location.search);
  }
}
$('#btn-survival').addEventListener('click', () => showSurvival($('#survival').hidden));
$('#btn-survival-back').addEventListener('click', () => showSurvival(false));
addEventListener('hashchange', () => showSurvival(location.hash === '#survival'));
if (location.hash === '#survival') showSurvival(true);

// ───────────────────────── intro: files ─────────────────────────
const drop = $('#drop');
$('#btn-files').addEventListener('click', (e) => { e.stopPropagation(); $('#in-files').click(); });
$('#btn-folder').addEventListener('click', (e) => { e.stopPropagation(); $('#in-folder').click(); });
$('#btn-plan').addEventListener('click', (e) => { e.stopPropagation(); $('#in-plan').click(); });
drop.addEventListener('click', () => $('#in-files').click());
$('#in-files').addEventListener('change', (e) => takeFiles([...e.target.files]));
$('#in-folder').addEventListener('change', (e) => takeFiles([...e.target.files]));
$('#in-plan').addEventListener('change', (e) => e.target.files[0] && loadPlanFile(e.target.files[0]));
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', async (e) => {
  e.preventDefault(); drop.classList.remove('over');
  const files = await filesFromDrop(e.dataTransfer);
  if (files.length) takeFiles(files);
});

async function filesFromDrop(dt) {
  const items = [...(dt.items || [])].map((i) => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
  if (!items.length) return [...dt.files];
  const out = [];
  const walk = (entry) => new Promise((res) => {
    if (entry.isFile) entry.file((f) => { out.push(f); res(); }, () => res());
    else if (entry.isDirectory) {
      const r = entry.createReader(), all = [];
      const read = () => r.readEntries(async (es) => { if (!es.length) { for (const x of all) await walk(x); res(); } else { all.push(...es); read(); } }, () => res());
      read();
    } else res();
  });
  for (const it of items) await walk(it);
  return out;
}

function showError(msg) { const e = $('#intro-error'); e.textContent = msg; e.hidden = !msg; }
function progress(f, label) {
  $('#progress').hidden = false;
  $('#bar').style.width = `${Math.round(100 * Math.max(0, Math.min(1, f)))}%`;
  $('#progress-label').textContent = label || 'Working…';
}

async function takeFiles(files) {
  showError('');
  const images = files.filter((f) => /\.(png|jpe?g)$/i.test(f.name) || /^image\/(png|jpeg)$/.test(f.type));
  if (images.length && images.length === files.length) { await openImageFile(images[0]); return; }
  progress(0, 'Reading files…');
  worker.postMessage({ type: 'scan', files });
}

async function openImageFile(f) {
  const bmp = await createImageBitmap(f);
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
  const cx = c.getContext('2d'); cx.drawImage(bmp, 0, 0);
  const d = cx.getImageData(0, 0, c.width, c.height).data;
  const gray = new Uint8ClampedArray(c.width * c.height);
  for (let i = 0; i < gray.length; i++) gray[i] = 0.299 * d[4 * i] + 0.587 * d[4 * i + 1] + 0.114 * d[4 * i + 2];
  startXray({ w: c.width, h: c.height, gray, mmPerPx: null, spacingKind: 'none', view: '', laterality: '', modality: 'image' });
}

function showSeries(result, message) {
  st.scan = result;
  const list = $('#series-list'); list.innerHTML = '';
  const opts = [];
  for (const s of result.series || []) opts.push({ kind: 'ct', id: s.id, label: s.label, tag: s.modality || 'CT', ok: s.supported !== false && s.modality === 'CT' });
  for (const x of result.xrays || []) opts.push({ kind: 'xray', id: x.id, label: x.label, tag: 'X-ray', ok: true });
  if (!opts.length) { $('#progress').hidden = true; showError(message || 'No CT series or radiograph was found in these files.'); return; }
  const best = opts.find((o) => o.kind === 'ct' && o.id === result.recommendedId) || opts.find((o) => o.ok) || opts[0];
  for (const o of opts) {
    const inp = el('input', { type: 'radio', name: 'series', value: `${o.kind}:${o.id}`, checked: o === best, disabled: !o.ok });
    list.append(el('label', {}, inp, el('span', { class: 'tag' }, o.tag), o.label));
  }
  const rej = (result.rejected || []).length;
  $('#series-rejected').textContent = rej ? `${rej} other series skipped (${[...new Set(result.rejected.map((r) => r.reason))].slice(0, 2).join('; ')}).` : '';
  $('#series').hidden = false; $('#progress').hidden = true;
}

// a fused joint nearly always still holds its plate or screws
$('#opt-fusion').addEventListener('change', (e) => { if (e.target.checked) $('#opt-metal').checked = true; });
$('#btn-analyze').addEventListener('click', () => {
  const v = (document.querySelector('input[name=series]:checked') || {}).value;
  if (!v) return;
  const [kind, id] = v.split(':');
  showError('');
  const pf = st.pendingPlan && st.pendingPlan.plan && st.pendingPlan.plan.fusion;
  const opts = { fusion: $('#opt-fusion').checked, removeMetal: $('#opt-metal').checked, ost: $('#opt-fusion').checked && pf ? pf : null };
  if (kind === 'ct') { st.lastSeries = id; progress(0, 'Decoding images'); worker.postMessage({ type: 'analyze', seriesId: id, opts }); } else { progress(0.2, 'Decoding the radiograph'); worker.postMessage({ type: 'xray', id }); }
});

// Large scans (both hands, whole arm, PET/CT): the user clicks the thumb base on a bone projection first.
function showThumbPicker(m) {
  // from the plan view (m.again): over the current plan, which stays until the new thumb is ready
  $('#progress').hidden = true;
  let box = $('#thumb-pick');
  if (box) box.remove();
  const { w, h, gray } = m.image;
  const cv = el('canvas', { id: 'thumb-pick-canvas', width: w, height: h, title: 'Click the base of the thumb to plan' });
  const ctx = cv.getContext('2d'), id = ctx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) { id.data[4 * i] = id.data[4 * i + 1] = id.data[4 * i + 2] = gray[i]; id.data[4 * i + 3] = 255; }
  ctx.putImageData(id, 0, 0);
  if (m.last) { ctx.strokeStyle = '#ffb347'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(m.last[0], m.last[1], 9, 0, 2 * Math.PI); ctx.stroke(); ctx.font = '12px system-ui'; ctx.fillStyle = '#ffb347'; ctx.fillText('current', m.last[0] + 13, m.last[1] + 4); }
  cv.style.maxWidth = '100%'; cv.style.maxHeight = '70vh'; cv.style.objectFit = 'contain'; cv.style.cursor = 'crosshair'; cv.style.display = 'block'; cv.style.margin = '8px auto';
  cv.addEventListener('click', (e) => {
    const r = cv.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * w, y = ((e.clientY - r.top) / r.height) * h;
    box.remove();
    if (m.again) { if (st.impSel) closeImplantPop(); stopMotion(); hud('Analysing the region around the thumb'); } else progress(0.15, 'Analysing the region around the thumb');
    worker.postMessage({ type: 'analyze', seriesId: m.seriesId, pick: [x, y] });
  });
  box = el('div', { class: 'card', id: 'thumb-pick' },
    el('h3', {}, m.again ? 'Which thumb?' : 'Where is the thumb?', el('span', { class: 'spacer' }), m.again ? el('button', { class: 'btn small ghost', onclick: () => box.remove() }, 'Cancel') : null),
    m.again ? el('p', { class: 'small' }, 'Click the base of the thumb to plan. The new plan replaces the one on screen: save that one first if you want to keep it.') : el('p', { class: 'small' }, `This scan covers ${m.extentMm.join(' × ')} mm of bone, more than a single hand or wrist. Click the base of the thumb you want to plan (the joint between the thumb metacarpal and the trapezium); a ${150} mm region around it is analysed.`),
    cv);
  if (m.again) { box.classList.add('pick-over'); $('#app').append(box); return; }
  $('#progress').before(box);
  box.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

// ───────────────────────── worker messages ─────────────────────────
worker.onmessage = (ev) => {
  const m = ev.data;
  if (m.type === 'progress') { if (!$('#intro').hidden) progress(m.fraction, m.label); else hud(m.label); return; }
  if (m.type === 'error') {
    if (st.ostBusy) { st.ostBusy = false; st.ostQueued = false; ostStatus(); }
    if (!$('#intro').hidden) { $('#progress').hidden = true; showError(m.message); } else toast(m.message, 'bad');
    return;
  }
  if (m.type === 'scanned') showSeries(m.result, m.message);
  else if (m.type === 'analyzed') { if (!(m.payload && m.payload.keep)) { st.ostBusy = false; st.ostQueued = false; } onAnalyzed(m.payload); }
  else if (m.type === 'evaluated') { if (m.seq === st.seq) onEvaluated(m.payload); }
  else if (m.type === 'rom') { if (m.seq === st.romSeq) onRom(m.payload); }
  else if (m.type === 'pose') { if (m.seq === st.poseSeq) onPose(m.payload); }
  else if (m.type === 'trimmed') onTrimmed(m.payload);
  else if (m.type === 'auto') { st.plan = { ...m.plan, lengthTarget: st.plan ? st.plan.lengthTarget : 0, edits: st.plan ? st.plan.edits : [], ...(st.plan && st.plan.fusion ? { fusion: st.plan.fusion } : {}) }; renderPanel(); requestEval(); }
  else if (m.type === 'xray') startXray(m.payload);
  else if (m.type === 'xrassist') onXrAssist(m);
  else if (m.type === 'pickThumb') showThumbPicker(m);
  else if (m.type === 'apview') onApView(m);
};

// ───────────────────────── app shell ─────────────────────────
let viewer = null, img2d = null, romMap = null;
function enterApp() {
  $('#intro').hidden = true; $('#app').hidden = false; document.body.classList.add('app');
  if (!viewer) {
    viewer = new PlanViewer($('#gl'));
    viewer.onPick = onPick3d;
    viewer.onPickImplant = (h) => { if (st.mode === 'ct' && st.plan && !st.pickBones && st.tool !== 'brush') { st.impSel = h.kind; renderImplantPop(); } };
    viewer.onPickNothing = () => { if (st.impSel) closeImplantPop(); };
    viewer.onGizmoStart = () => { if (anim) stopMotion(); };
    viewer.onGizmoDrag = (h, v) => hud(gizmoText(h.id, v));
    viewer.onGizmoCommit = (h, v) => {
      hud(null);
      if (h.id.startsWith('ost.')) { applyOstGizmo(h.id, v); return; }
      applyGizmo(h.id, v); st.rom = null; requestEval(); if (st.view === 'motion') requestRom(400);
    };
    viewer.pickImplants = true;
    img2d = new Image2D($('#xr'));
    img2d.labelsOn = true;
  }
}
for (const b of document.querySelectorAll('.vbtn')) b.addEventListener('click', () => setView(b.dataset.view));

function setView(v) {
  st.view = v;
  for (const b of document.querySelectorAll('.vbtn')) b.classList.toggle('on', b.dataset.view === v);
  const is2d = v === 'xray';
  $('#viewer3d').hidden = is2d; $('#viewer2d').hidden = !is2d;
  if (is2d) { img2d.resize(); } else { viewer.resize(); viewer.setMode(v === 'motion' ? 'plan' : st.preop ? 'preop' : 'plan'); }
  if (v !== 'motion' && viewer) { viewer.setM1Matrix(null); viewer.setContacts(null); }
  if (v === 'motion' && st.mode === 'ct' && !st.rom) requestRom();
  if (v === 'motion' && st.mode === 'ct' && st.rom && !anim) startMotion();
  if (v !== 'motion' && anim) stopMotion();
  renderImplantPop();
  renderPanel();
  renderTools();
}

function hud(text) { const h = $('#hud'); if (!h) return; h.hidden = !text; h.innerHTML = ''; if (text) h.append(text instanceof Node ? text : document.createTextNode(text)); }
let toastT = 0;
function toast(msg, kind = '') { const h = $('#hud'); h.hidden = false; h.innerHTML = ''; h.append(el('div', { class: `w ${kind}` }, msg)); clearTimeout(toastT); toastT = setTimeout(() => { if (st.view !== 'motion') h.hidden = true; }, 6000); }

// ───────────────────────── CT case ─────────────────────────
function onAnalyzed(a) {
  if (a.keep && st.a && st.a.ok && a.ok) { onRecut(a); return; }
  enterApp();
  st.mode = 'ct'; st.a = a; st.rom = null; st.pose = null;
  viewer.setCase(a);
  viewer.setFusion(a.fusion ? a : null);
  $('#case-title').textContent = a.ok ? `${a.side === 'L' ? 'Left' : a.side === 'R' ? 'Right' : ''} thumb · CT` : 'CT — bones not identified';
  for (const b of document.querySelectorAll('.vbtn')) b.hidden = !a.ok && b.dataset.view !== 'plan';
  $('#btn-pdf').disabled = $('#btn-json').disabled = !a.ok;
  if (!a.ok) {
    st.pickBones = true; st.plan = null; st.ev = null;
    setView('plan'); // sizes the 3D view so the bones can be clicked
    viewer.fitAll();
    toast(a.warnings.join(' '), 'bad');
    return;
  }
  st.pickBones = false;
  renderTools();
  const pend = st.pendingPlan;
  st.plan = pend && pend.plan ? { ...pend.plan } : { ...a.plan };
  if (pend && pend.functional) st.functional = { ...pend.functional };
  st.pendingPlan = null;
  // X-ray view: CT-derived radiograph (thumb moved to the radiographic position) with the length landmarks placed
  st.apView = (pend && pend.apView) || { ...AP_VIEW_DEFAULT };
  const otherView = !!(pend && pend.apView && (pend.apView.scan || pend.apView.ra !== AP_VIEW_DEFAULT.ra || pend.apView.pa !== AP_VIEW_DEFAULT.pa));
  if (a.drr) setCtRadiograph(a, !otherView && pend ? pend.xrPts : null);
  if (otherView) { st.pendingXrPts = pend.xrPts || null; worker.postMessage({ type: 'apview', view: st.apView }); }
  setView('plan');
  requestEval();
  metalToast(a);
}
function metalToast(a) {
  const m = a.metal;
  if (a.fusionHint && !a.fusion) return; // the fusion card says it all
  if (m && m.mm3 > 5 && !m.removed) toast(`Metal in the scan (${Math.round(m.mm3)} mm³: plates or screws). Its bright halo may be counted as bone; plan again with "Remove metal" ticked on the first page.`, 'warn');
}
/** Hardware at the thumb base of a joint planned as native: offer the takedown (re-runs the analysis). */
function renderFusionHint(P) {
  const h = st.a && st.a.fusionHint;
  if (!h || st.a.fusion) return;
  P.append(el('div', { class: 'card hint' },
    el('h3', {}, 'Fused or previously fixed CMC1?'),
    el('p', { class: 'small' }, h.unidentified
      ? `The thumb could not be recognised and the scan holds ${Math.round(h.mm3)} mm³ of metal. If the thumb CMC joint is fused, plan a takedown: the fused block is split by an osteotomy and the metal is left out of the bone.`
      : `There is ${Math.round(h.mm3)} mm³ of metal within 15 mm of the M1 base. If this CMC1 is fused, plan a takedown: the fused block is split by an osteotomy and the metal is left out of the bone.`),
    el('div', { class: 'row gap' }, el('button', { class: 'btn primary small', onclick: replanAsFusion }, 'Plan as a fusion takedown'),
      el('span', { class: 'small muted' }, 'Re-runs the analysis (about as long as the first).'))));
}
/** Red / amber card when the CT suggests osteoporosis or osteopenia (capitate HU, second metacarpal cortex). */
function renderBoneQuality(P) {
  const q = st.a && st.a.boneQuality;
  if (!q || !q.level || q.level === 'ok') return;
  const bad = q.level === 'osteoporosis';
  P.append(el('div', { class: `card ${bad ? 'alert' : 'hint'}` },
    el('h3', {}, bad ? 'Osteoporosis likely' : 'Osteopenia possible'),
    el('p', { class: 'small' }, `From this CT: ${q.reasons.join('; ')}.`),
    el('p', { class: 'small' }, 'Poor bone stock may compromise press-fit fixation of the cup and stem. This is an opportunistic screen, not a diagnosis: HU depend on the scanner, tube voltage and kernel. Consider DXA.'),
    bonesQualityKv(q)));
}
function bonesQualityKv(q) {
  return el('div', { class: 'kv small' },
    q.capitateHU != null ? el('span', { class: 'k', title: 'Median HU at least 2 mm inside the capitate (Johnson 2016: osteoporosis below 307 HU)' }, 'Capitate cancellous bone') : null, q.capitateHU != null ? el('span', { class: 'v' }, `${Math.round(q.capitateHU)} HU`) : null,
    q.trapeziumHU != null ? el('span', { class: 'k', title: 'Median HU at least 2 mm inside the trapezium: the bed of the cup' }, 'Trapezium cancellous bone') : null, q.trapeziumHU != null ? el('span', { class: 'v' }, `${Math.round(q.trapeziumHU)} HU`) : null,
    q.m2 ? el('span', { class: 'k', title: 'Second metacarpal cortical percentage at mid-diaphysis, across the radio-ulnar width (Schreiber 2017: osteopenia below 60%, osteoporosis below 50%)' }, 'M2 cortex (2MCP)') : null, q.m2 ? el('span', { class: 'v' }, `${Math.round(100 * q.m2.mcp)}% · ${q.m2.cortexMm.toFixed(1)} of ${q.m2.outerMm.toFixed(1)} mm`) : null);
}
function replanAsFusion() {
  if (!st.lastSeries) return;
  $('#opt-fusion').checked = true; $('#opt-metal').checked = true;
  if (st.impSel) closeImplantPop();
  hud('Re-planning as a fusion takedown…');
  worker.postMessage({ type: 'analyze', seriesId: st.lastSeries, opts: { fusion: true, removeMetal: true } });
}

// ── CMC1 fusion takedown: the osteotomy splitting the fused block ──
/** The cut moved: the worker re-split the block and rebuilt the two pieces; the user's implant choices are kept. */
function onRecut(a) {
  st.ostBusy = false;
  // the surgeon kept adjusting while this cut was being made: show these pieces, then cut again with the latest
  const newer = st.ostQueued ? st.plan.fusion : null;
  st.ostQueued = false;
  if (!a.hardwareMesh && st.a && st.a.hardwareMesh) a.hardwareMesh = st.a.hardwareMesh; // not re-sent on a re-cut
  st.a = a; st.rom = null;
  viewer.setCase(a, { keepCamera: true });
  if (newer) a = { ...a, fusion: { ...a.fusion, ost: newer } };
  viewer.setFusion(a);
  st.plan = { ...a.plan, lengthTarget: st.plan ? st.plan.lengthTarget || 0 : 0, edits: st.plan ? st.plan.edits : [] };
  if (newer) { st.plan.fusion = newer; hud(null); requestEval(); if (!st.ostT) recutNow(newer, false); return; }
  if (a.drr) setCtRadiograph(a, null);
  hud(null);
  requestEval();
}
/** In-plane directions of the cut: u toward radial, v toward palmar. */
function ostAxes(o) {
  const n = o.n, fr = st.a.frame || {}, rad = fr.radial || [1, 0, 0];
  const u = vunit(rad.map((x, i) => x - n[i] * dot3(rad, n)));
  let v = cross3(n, u);
  if (fr.palmar && dot3(v, fr.palmar) < 0) v = v.map((x) => -x);
  return { n, u, v };
}
/** Ask the worker for a re-cut; one at a time: changes made meanwhile are sent as one follow-up when it is back. */
function recutNow(o, reset) {
  if (st.ostBusy) { st.ostQueued = true; ostStatus(); return; }
  st.ostBusy = true;
  ostStatus();
  worker.postMessage({ type: 'osteotomy', ost: reset ? null : o, reset, plan: st.plan });
}
/** Non-blocking status of the re-cut in the osteotomy controls. */
function ostStatus() {
  for (const e of document.querySelectorAll('.ost-status')) e.textContent = st.ostBusy ? (st.ostQueued ? 'Re-cutting… your latest change follows' : 'Re-cutting the bone… keep adjusting') : st.ostT ? 'Re-cut when you pause…' : '';
}
function sendOst(o, reset = false) {
  st.plan.fusion = o;
  viewer.setFusion({ ...st.a, fusion: { ...st.a.fusion, ost: o } }); // the plane moves at once; the bone follows
  if (st.impSel === 'osteotomy') renderImplantPop();
  clearTimeout(st.ostT);
  if (st.ostBusy) st.ostQueued = true;
  // wait for a pause in the clicking, so several nudges cost one re-cut
  st.ostT = setTimeout(() => { st.ostT = null; recutNow(st.plan.fusion, reset); }, reset ? 0 : 800);
  ostStatus();
}
function moveOst(fn) { const o = st.plan.fusion; if (!o) return; sendOst(fn({ ...o, p: [...o.p], n: [...o.n] })); }
/** 15, 'radial', 'ulnar' -> "15° radial"; -15 -> "15° ulnar". */
const tiltWords = (v, pos, neg) => (Number.isFinite(v) ? `${Math.abs(Math.round(v))}° ${v >= 0 ? pos : neg}` : '—');
const ostTilt = (o, k, deg) => ({ ...o, n: vunit(mvec(rotAxis(k, (deg * Math.PI) / 180), o.n)), pastW: null });
const ostLevel = (o, d) => ({ ...o, p: o.p.map((x, i) => x + o.n[i] * d) });
function applyOstGizmo(id, v) {
  moveOst((o) => {
    const A = ostAxes(o);
    if (id === 'ost.a') return ostLevel(o, v);
    return ostTilt(o, id === 'ost.tr' ? A.v : A.u, v);
  });
}
/** Controls shared by the side-panel card and the popover. */
function ostControls() {
  const F = st.a.fusion, o = st.plan.fusion || F.ost, ev = st.ev;
  const b = (label, fn, title = '') => el('button', { class: 'btn small', title, onclick: () => moveOst(fn) }, label);
  const sw = (c) => { const e = el('span', { class: 'sw' }); e.dataset.c = hex(c); return e; };
  const row = (c, name, minus, value, plus) => el('div', { class: 'nrow' }, el('span', { class: 'k' }, c != null ? sw(c) : null, name), minus, el('span', { class: 'v' }, value), plus);
  const lvl = dot3(o.p.map((x, i) => x - F.def.p[i]), F.def.n);
  const A = ostAxes(o), d = F.def.n;
  const tiltR = (Math.asin(Math.max(-1, Math.min(1, dot3(o.n, A.u) - dot3(d, A.u)))) * 180) / Math.PI;
  const tiltP = (Math.asin(Math.max(-1, Math.min(1, dot3(o.n, A.v) - dot3(d, A.v)))) * 180) / Math.PI;
  const fromSquare = (Math.acos(Math.max(-1, Math.min(1, dot3(o.n, d)))) * 180) / Math.PI;
  const L = ev && ev.length ? ev.length.lengtheningMm : NaN;
  return [
    row(GIZMO.axis, 'Level', b('proximal', (q) => ostLevel(q, -0.5)), `${sgn(lvl, 1)}`, b('distal', (q) => ostLevel(q, 0.5))),
    row(GIZMO.radial, 'Tilt', b('ulnar', (q) => ostTilt(q, ostAxes(q).v, -2)), tiltWords(tiltR, 'radial', 'ulnar'), b('radial', (q) => ostTilt(q, ostAxes(q).v, 2))),
    row(GIZMO.palmar, 'Tilt', b('dorsal', (q) => ostTilt(q, ostAxes(q).u, 2)), tiltWords(tiltP, 'palmar', 'dorsal'), b('palmar', (q) => ostTilt(q, ostAxes(q).u, -2))),
    row(null, 'Wafer removed', b('−', (q) => ({ ...q, gap: Math.max(0, Math.round(((q.gap || 0) - 0.5) * 10) / 10) })), `${fmt(o.gap || 0, 1)} mm`, b('+', (q) => ({ ...q, gap: Math.round(((q.gap || 0) + 0.5) * 10) / 10 }))),
    el('div', { class: 'row gap wrap' },
      el('button', { class: 'btn small', title: 'Cut square to the M1 shaft at the current level', onclick: () => moveOst((q) => ({ ...q, n: [...F.def.n], pastW: 0 })) }, 'Square to M1 shaft'),
      el('button', { class: 'btn small', title: 'Back to the automatic osteotomy: the old joint line, turned halfway toward parallel with the PAST', onclick: () => sendOst(F.ost, true) }, 'Default'),
      el('span', { class: 'small muted ost-status' }, '')),
    el('div', { class: 'kv' },
      el('span', { class: 'k' }, 'Cut from square to the M1 shaft'), el('span', { class: 'v' }, `${fmt(fromSquare, 0)}°${o.pastW ? ` (${Math.round(o.pastW * 100)}% to PAST)` : ''}`),
      ...(ev && ev.cutGuide && ev.cutGuide.ost1 ? [el('span', { class: 'k', title: 'Where osteotomy 1 leaves the cortex, measured along the M1 from the tip of its head (the MP joint): marks the cut in theatre' }, 'Cut 1 at the cortex, from the MP joint'),
        el('span', { class: 'v' }, ['dorsal', 'palmar', 'radial', 'ulnar'].map((k2) => `${k2[0].toUpperCase()} ${fmt(ev.cutGuide.ost1[k2], 0)}`).join(' · ')),
        el('span', { class: 'k' }, 'Cut 2: M1 left from the MP joint'), el('span', { class: 'v' }, `${fmt(ev.cutGuide.m1LeftMm, 1)} mm`)] : []),
      el('span', { class: 'k' }, 'Trapezium left (PAST to cut)'), el('span', { class: 'v' }, `${fmt(F.trapHeightMm, 1)} mm`),
      el('span', { class: 'k' }, 'M1 piece · squaring cut'), el('span', { class: 'v' }, `${fmt(F.m1LengthMm, 1)} · ${fmt(st.plan.m1Cut.t, 1)} mm`),
      F.waferMm3 > 1 ? el('span', { class: 'k' }, 'Wafer of fusion mass') : null, F.waferMm3 > 1 ? el('span', { class: 'v' }, `${Math.round(F.waferMm3)} mm³`) : null,
      el('span', { class: 'k' }, 'Net lengthening vs. the fused thumb'), el('span', { class: `v ${L > (st.plan.lengthTarget || 0) + 2 ? 'bad' : ''}` }, sgn(L))),
  ];
}
// ── CT planning sections: the cuts and components drawn on two CT slices (AP and lateral) ──
/** A canvas with section `sec` (from the worker) and the plan drawn over it; scale = screen px per image px. */
function drawSection(sec, ev, plan, scale = 2) {
  const W = sec.w * scale, H = sec.h * scale, cv = el('canvas', { width: W, height: H });
  const c = cv.getContext('2d'), img = c.createImageData(sec.w, sec.h);
  for (let i = 0; i < sec.gray.length; i++) { const g = sec.gray[i]; img.data[4 * i] = img.data[4 * i + 1] = img.data[4 * i + 2] = g; img.data[4 * i + 3] = 255; }
  const tmp = el('canvas', { width: sec.w, height: sec.h }); tmp.getContext('2d').putImageData(img, 0, 0);
  c.imageSmoothingEnabled = true; c.drawImage(tmp, 0, 0, W, H);
  const k = scale / sec.mmPerPx;
  const px = (P) => { const d = [P[0] - sec.o[0], P[1] - sec.o[1], P[2] - sec.o[2]]; return [dot3(d, sec.ex) * k, dot3(d, sec.ey) * k]; };
  const nrm = cross3(sec.ex, sec.ey);
  // a plane (point P0, normal N) meets the section in a line: s*(ex.N) + t*(ey.N) = (P0 - o).N
  const planeLine = (P0, N, color, label, dash = [8, 5]) => {
    const a = dot3(sec.ex, N), b = dot3(sec.ey, N), r = dot3([P0[0] - sec.o[0], P0[1] - sec.o[1], P0[2] - sec.o[2]], N);
    if (Math.hypot(a, b) < 0.15) return; // plane nearly parallel to the section
    const pts = [];
    const S = W / k, T = H / k;
    if (Math.abs(b) > 1e-6) for (const s0 of [0, S]) { const t = (r - a * s0) / b; if (t >= 0 && t <= T) pts.push([s0 * k, t * k]); }
    if (Math.abs(a) > 1e-6) for (const t0 of [0, T]) { const s0 = (r - b * t0) / a; if (s0 >= 0 && s0 <= S) pts.push([s0 * k, t0 * k]); }
    if (pts.length < 2) return;
    c.save(); c.strokeStyle = color; c.lineWidth = 2; c.setLineDash(dash);
    c.beginPath(); c.moveTo(...pts[0]); c.lineTo(...pts[1]); c.stroke(); c.restore();
    if (label) { const q = pts[0][0] < pts[1][0] ? pts[1] : pts[0]; c.fillStyle = color; c.font = `${11 * Math.min(1.4, scale / 1.6)}px system-ui, sans-serif`; c.textAlign = 'right'; c.fillText(label, Math.min(W - 4, q[0] - 4), Math.max(14, Math.min(H - 6, q[1] - 6))); }
  };
  const poly = (pts, stroke, fill) => { c.save(); c.beginPath(); pts.forEach((p, i) => (i ? c.lineTo(...p) : c.moveTo(...p))); c.closePath(); if (fill) { c.fillStyle = fill; c.fill(); } c.strokeStyle = stroke; c.lineWidth = 2; c.stroke(); c.restore(); };
  const inPlane = (axis) => { const u = sec.ex.map((x, i) => x - axis[i] * dot3(sec.ex, axis)); const L = Math.hypot(...u) || 1; return u.map((x) => x / L); };
  // cuts
  if (plan.fusion) planeLine(plan.fusion.p, plan.fusion.n, '#4dd0e1', 'osteotomy 1');
  if (plan.fusion && plan.fusion.gap > 0.05) planeLine(plan.fusion.p.map((x, i) => x + plan.fusion.n[i] * plan.fusion.gap), plan.fusion.n, '#4dd0e1', 'wafer');
  if (sec.kind !== 'stem' && ev.cup) planeLine(ev.cup.cut, ev.cup.axis, '#ffb74d', 'trapezial cut');
  if (sec.kind !== 'cup' && ev.stem && ev.stem.cut) planeLine(ev.stem.cut, ev.stem.cutN || ev.stem.axis, '#ff8a65', plan.fusion ? 'osteotomy 2 (M1)' : 'M1 cut');
  // cup: its profile turned into the section plane
  if (sec.kind !== 'stem' && ev.cup && ev.cup.profile) {
    const u = inPlane(ev.cup.axis), side = (sg) => ev.cup.profile.map(([r, z]) => px(ev.cup.rim.map((x, i) => x + ev.cup.axis[i] * z + u[i] * r * sg)));
    poly([...side(1), ...side(-1).reverse()], '#fff59d', 'rgba(255,245,157,0.25)');
  }
  // stem: tapered outline along its axis (width in the AP view, depth in the lateral)
  const sys = SYSTEMS[plan.system] || SYSTEMS.touch, stem = stemOf(sys, plan.stem.id), sg = ev.stem;
  if (sec.kind !== 'cup' && sg && stem) {
    const L = val(stem.length), u = inPlane(sg.axis), useW = Math.abs(dot3(u, sg.wDir || u)) >= Math.abs(dot3(u, sg.dDir || u));
    const edge = (sgn1) => { const out = []; for (let t = 0; t <= L; t += 1) { const ss = stemSection(stem, t), hw = (useW ? ss.w : ss.d) / 2; out.push(px(sg.top.map((x, i) => x + sg.axis[i] * t + u[i] * hw * sgn1))); } return out; };
    poly([...edge(1), ...edge(-1).reverse()], '#90caf9', 'rgba(144,202,249,0.25)');
  }
  // orientation and scale
  c.fillStyle = '#fff'; c.font = `${11 * Math.min(1.4, scale / 1.6)}px system-ui, sans-serif`; c.textAlign = 'center';
  c.fillText(sec.kind === 'cup' ? 'cup axis ↑' : 'distal', W / 2, 14); c.fillText(sec.kind === 'cup' ? 'toward the scaphoid' : 'proximal', W / 2, H - 6);
  c.textAlign = 'left'; c.fillText(sec.view === 'ap' ? 'ulnar' : 'dorsal', 4, H / 2); c.textAlign = 'right'; c.fillText(sec.view === 'ap' ? 'radial' : 'palmar', W - 4, H / 2);
  c.fillRect(8, H - 26, 10 * k, 3); c.textAlign = 'left'; c.fillText('10 mm', 8, H - 31);
  void nrm;
  return cv;
}
function renderSectionsCard(P) {
  const ev = st.ev;
  if (!ev || !ev.sections || !ev.sections.length) return;
  const box = el('div', { class: 'sections' });
  for (const sec of ev.sections) {
    const cv = drawSection(sec, ev, st.plan, 1.6);
    cv.className = 'section-img';
    box.append(el('figure', {}, cv, el('figcaption', { class: 'small muted' }, `${sec.kind === 'cup' ? 'Cup in the trapezium' : 'Stem in the M1'} · ${sec.view === 'ap' ? 'AP' : 'lateral'}`)));
  }
  P.append(el('div', { class: 'card' }, el('h3', {}, 'CT sections through the implant'), box,
    el('p', { class: 'small muted' }, `Oblique CT slices along the cup axis and along the stem${st.a.fusion ? ', on the fused bones' : ''}: the cup (yellow) and stem (blue) in their bones with the planned cuts (dashed). AP = radial to the right; lateral = palmar to the right. Metal shows bright white.`)));
}

function renderFusionCard(P) {
  const F = st.a && st.a.fusion;
  if (!F || !st.plan || !st.plan.fusion) return;
  const m = st.a.metal;
  P.append(el('div', { class: 'card' },
    el('h3', {}, 'Takedown osteotomy', el('span', { class: 'spacer' }), el('button', { class: 'btn small', onclick: () => { st.impSel = 'osteotomy'; renderImplantPop(); } }, 'Place in 3D')),
    el('p', { class: 'small muted' }, `The fused block is split at the old joint line (${F.def.why}); the trapezium cut is turned toward the proximal trapezial surface so the cup can sit parallel to it, and the M1 is then squared to its shaft (the second cut, "M1 resection"). Add a wafer to take out more fusion mass when the thumb would be too long.`),
    ...ostControls(),
    m && m.mm3 > 5 ? el('div', { class: 'row gap' }, el('span', { class: 'small muted' }, `Hardware ${Math.round(m.mm3)} mm³${m.removed ? `, halo cut ${Math.round(m.haloMm3)} mm³` : ' (not removed)'}`), el('span', { class: 'spacer' }),
      el('button', { class: `chip ${viewer.showHardware !== false ? 'on' : ''}`, onclick: () => { viewer.setShowHardware(viewer.showHardware === false); renderPanel(); } }, 'Show hardware')) : null));
}

const AP_VIEW_DEFAULT = { ra: 45, pa: 0 };
function setCtRadiograph(a, savedPts = null) {
  st.xr = { img: a.drr, mmPerPx: a.drr.mmPerPx, pts: savedPts ? { ...savedPts } : autoDrrLandmarks(a), settings: { ...xrDefaults('touch') }, fromCT: true };
  img2d.setImage({ w: a.drr.w, h: a.drr.h, gray: a.drr.gray });
  img2d.defs = XR_LANDMARKS.filter((d) => ['m1head', 'm1base', 'stt', 'm2base', 'm2head', 'arch1', 'arch2', 'arch3', 'beak'].includes(d.key));
  img2d.points = st.xr.pts;
  img2d.active = null;
  img2d.overlay = drawCtOverlay;
  img2d.handles = null; img2d.onUndo = null; img2d.onRemember = null; img2d.auto = new Set(); img2d.focus = null; img2d.history = [];
  img2d.onChange = () => { renderPanel(); };
}
function onApView(m) {
  if (!st.a || !m.drr) { toast('Could not render the X-ray view.', 'bad'); return; }
  st.a.drr = m.drr; st.a.arch = m.arch;
  const keep = st.pendingXrPts; st.pendingXrPts = null;
  setCtRadiograph(st.a, keep);
  if (st.view === 'xray') img2d.resize();
  renderPanel();
}

/** The four arch points are where the app put them (nobody has corrected them). */
function archUntouched() {
  const x = st.xr; if (!x || !x.fromCT || !st.a) return false;
  const a = autoDrrLandmarks(st.a);
  return ['arch1', 'arch2', 'arch3', 'beak'].every((k) => a[k] && x.pts[k] && Math.hypot(a[k][0] - x.pts[k][0], a[k][1] - x.pts[k][1]) < 0.5);
}

function autoDrrLandmarks(a) {
  const d = a.drr, P = (p) => drrPixel(d, p), T = (p) => P(poseThumb(d.pose, p)), pts = {};
  pts.m1head = T(a.M1.head); pts.m1base = T(a.M1.base);
  if (a.anatomy && a.anatomy.stt) pts.stt = P(a.anatomy.stt);
  if (a.M2) { pts.m2base = P(a.M2.base); pts.m2head = P(a.M2.head); }
  // M1-M2 arch points: placed only when the thumb was moved to the radiographic position (they are already posed)
  const L = a.arch && a.arch.landmarks;
  if (d.pose && L) for (const k of ['arch1', 'arch2', 'arch3', 'beak']) if (L[k]) pts[k] = P(L[k]);
  return pts;
}

let evalTimer = 0;
function requestEval() {
  clearTimeout(evalTimer);
  evalTimer = setTimeout(() => {
    st.seq++;
    worker.postMessage({ type: 'evaluate', plan: st.plan, seq: st.seq });
    if (st.view === 'motion') requestRom(400);
    else st.rom = null;
  }, 120);
}

function onEvaluated(p) {
  st.ev = p.ev;
  viewer.setPlan(st.plan, p.ev, p.meshes);
  if (st.view === 'motion' && st.pose) applyPose(st.pose.ra, st.pose.pa, false);
  renderImplantPop();
  renderPanel();
  renderLegend();
  if (st.view !== 'motion') hud(null);
}

let romTimer = 0;
function requestRom(delay = 0) {
  clearTimeout(romTimer);
  romTimer = setTimeout(() => { st.romSeq++; hud('Analysing the range of motion…'); worker.postMessage({ type: 'rom', plan: st.plan, functional: st.functional, seq: st.romSeq }); }, delay);
}

function onRom(r) {
  st.rom = r;
  if (romMap) romMap.set(r);
  hud(null);
  renderPanel();
  if (!st.pose) applyPose(st.functional.ra, st.functional.pa); // the centre of the functional envelope
  if (st.view === 'motion' && !anim) startMotion();
}

function applyPose(ra, pa, fetchContacts = true) {
  if (!st.a || !st.a.ok || !st.ev) return;
  st.pose = { ra, pa };
  const ctx = { m1Axis: st.a.M1.axis, frame: st.a.frame, side: st.a.side };
  const R = poseRotation(ctx, ra, pa, ROM_DEFAULTS);
  viewer.setM1Matrix(R);
  if (romMap) romMap.setPose(st.pose);
  if (fetchContacts) { st.poseSeq++; worker.postMessage({ type: 'pose', plan: st.plan, ra, pa, seq: st.poseSeq }); }
}

function onPose(r) {
  viewer.setContacts(r.contacts);
  const names = Object.entries(r.labels).map(([l, n]) => `${boneName(+l)} (${n})`).join(', ');
  const status = r.contacts.length ? `Impingement: thumb against ${names || 'bone'}` : r.cone ? 'Neck outside the mobility cone (neck–cup contact)' : 'Free';
  hud(el('div', {}, el('b', {}, `RA ${r.ra.toFixed(0)}° · PA ${r.pa.toFixed(0)}°`), el('div', { class: r.contacts.length || r.cone ? 'w bad' : 'w note' }, status), el('div', { class: 'small muted' }, `clearance ${fmt(r.clearance, 1)} mm · neck ${r.coneAng.toFixed(0)}° from the cup axis (limit ${(st.rom ? st.rom.kin.coneDeg / 2 : 58).toFixed(0)}°)`)));
}

function boneName(l) {
  if (!st.a) return `bone ${l}`;
  const names = { m1: 'M1', trapezium: 'trapezium', m2: 'M2', m3: 'M3', trapezoid: 'trapezoid', scaphoid: 'scaphoid' };
  for (const [k, v] of Object.entries(st.a.ids || {})) if (v === l) return names[k] || k;
  return `bone #${l}`;
}

// Motion: the thumb plays automatically and continuously through the functional envelope, then a wider loop that
// reaches the limits; contacts are refreshed a few times per second. Clicking the map or "Pause" stops it.
let anim = null;
function stopMotion() { if (anim) cancelAnimationFrame(anim); anim = null; renderTools(); }
function startMotion() {
  if (anim || !st.a || !st.a.ok || !st.ev) return;
  const t0 = performance.now();
  let lastFetch = 0;
  const step = (t) => {
    if (st.view !== 'motion') { anim = null; return; }
    const f = st.functional, loop = 7000, k = (t - t0) / loop, wide = Math.floor(k) % 2 === 1, a = (k % 1) * 2 * Math.PI;
    const sc = wide ? 1.6 : 1; // every other loop goes 60% beyond the functional envelope, toward the limits
    const ra = f.ra + sc * f.rRa * Math.cos(a), pa = f.pa + sc * f.rPa * Math.sin(a);
    const fetchNow = t - lastFetch > 280;
    if (fetchNow) lastFetch = t;
    applyPose(ra, pa, fetchNow);
    anim = requestAnimationFrame(step);
  };
  anim = requestAnimationFrame(step);
  renderTools();
}
function playCircumduction() { if (anim) stopMotion(); else startMotion(); }

// ── implant adjustment popover: click a component in the 3D view ──
const GIZMO = { radial: 0xff6b6b, palmar: 0x5fd38d, axis: 0x6aa9ff };
const hex = (c) => `#${c.toString(16).padStart(6, '0')}`;
const GIZMO_TEXT = {
  'cup.r': ['Cup shift', 'mm', 'radial', 'ulnar'], 'cup.p': ['Cup shift', 'mm', 'palmar', 'dorsal'], 'cup.a': ['Cup (with the trapezial cut)', 'mm', 'out', 'deeper'],
  'cup.tr': ['Cup tilt', '°'], 'cup.tp': ['Cup tilt', '°'],
  'stem.r': ['Stem shift', 'mm', 'radial', 'ulnar'], 'stem.p': ['Stem shift', 'mm', 'palmar', 'dorsal'], 'stem.a': ['Stem', 'mm', 'proud', 'deeper'],
  'stem.tr': ['Stem tip tilt', '°'], 'stem.tp': ['Stem tip tilt', '°'], 'stem.rot': ['Stem rotation', '°'], 'neck.rot': ['Neck offset turned', '°'],
  'ost.a': ['Osteotomy', 'mm', 'distal', 'proximal'], 'ost.tr': ['Osteotomy tilt', '°'], 'ost.tp': ['Osteotomy tilt', '°'],
};
function gizmoText(id, v) {
  const [name, unit, pos, neg] = GIZMO_TEXT[id] || [id, ''];
  return `${name} ${v > 0 ? '+' : ''}${unit === 'mm' ? v.toFixed(1) : v.toFixed(0)}${unit === '°' ? '°' : ` ${unit}`}${pos ? ` ${v >= 0 ? pos : neg}` : ''}`;
}
/** A finished gizmo drag -> the plan (tilts follow the motion of the axis the ring turns). */
function applyGizmo(id, v) {
  const plan = st.plan, ev = st.ev, c = plan.cup, ps = plan.stem;
  const r2 = (x) => Math.round(x * 100) / 100, r1d = (x) => Math.round(x * 10) / 10;
  const tilt = (k, a, R, P) => { const m = cross3(k, a); return [v * dot3(m, R), v * dot3(m, P)]; };
  if (id.startsWith('cup.')) plan.cupEdited = true;
  switch (id) {
    case 'cup.r': c.shiftR = r2((c.shiftR || 0) + v); break;
    case 'cup.p': c.shiftP = r2((c.shiftP || 0) + v); break;
    case 'cup.a': c.depth = r2((c.depth || 0) - v); break;
    case 'cup.tr': case 'cup.tp': {
      const k = id === 'cup.tr' ? ev.cup.palmarU : ev.cup.radialU;
      const [dr, dp] = tilt(k, ev.cup.axis, ev.cup.radialU, ev.cup.palmarU);
      c.incRU = r1d((c.incRU || 0) + dr); c.incDP = r1d((c.incDP || 0) - dp); break; // incDP > 0 = dorsal
    }
    case 'stem.r': ps.offR = r2((ps.offR || 0) + v); break;
    case 'stem.p': ps.offP = r2((ps.offP || 0) + v); break;
    case 'stem.a': ps.proud = r2((ps.proud || 0) + v); break;
    case 'stem.tr': case 'stem.tp': {
      const k = id === 'stem.tr' ? ev.stem.fitPal : ev.stem.fitRad;
      const [dr, dp] = tilt(k, ev.stem.axis, ev.stem.fitRad, ev.stem.fitPal);
      ps.tiltR = r1d((ps.tiltR || 0) + dr); ps.tiltP = r1d((ps.tiltP || 0) + dp); break;
    }
    case 'stem.rot': ps.rot = Math.round((ps.rot || 0) + v); break;
    case 'neck.rot': plan.neck.rot = Math.round((plan.neck.rot || 0) + v); break;
  }
}
function closeImplantPop() { st.impSel = null; $('#imp-pop').hidden = true; viewer.setGizmo(null); viewer.setIsolate(null); }
function renderImplantPop() {
  const box = $('#imp-pop'), k = st.impSel;
  if (!k || !st.plan || !st.ev || st.mode !== 'ct' || st.view === 'xray') { box.hidden = true; if (viewer) { viewer.setGizmo(null); viewer.setIsolate(null); } return; }
  if (anim) stopMotion();
  const plan = st.plan, ev = st.ev, sys = SYSTEMS[plan.system] || SYSTEMS.touch;
  const upd = (fn) => { const was = JSON.stringify(plan.cup); fn(); if (JSON.stringify(plan.cup) !== was) plan.cupEdited = true; st.rom = null; requestEval(); if (st.view === 'motion') requestRom(400); };
  const r1 = (x) => Math.round(x * 100) / 100;
  const btn = (label, fn, title = '') => el('button', { class: 'btn small', title, onclick: () => upd(fn) }, label);
  const sw = (c) => { const e = el('span', { class: 'sw' }); e.dataset.c = hex(c); return e; };
  const row = (c, name, minus, value, plus) => el('div', { class: 'nrow' }, el('span', { class: 'k' }, c != null ? sw(c) : null, name), minus, el('span', { class: 'v' }, value), plus);
  const cycle = (list, cur, d) => { const i = list.findIndex((x) => x.id === cur); return list[Math.max(0, Math.min(list.length - 1, i + d))].id; };
  const rows = [];
  let title = '', spec = null, note = '';
  if (k === 'osteotomy') {
    if (!plan.fusion) { closeImplantPop(); return; }
    title = 'Takedown osteotomy';
    rows.push(...ostControls());
    const A = ostAxes(plan.fusion);
    spec = { pivot: plan.fusion.p, handles: [
      { id: 'ost.a', type: 'move', dir: A.n, color: GIZMO.axis },
      { id: 'ost.tr', type: 'turn', dir: A.v, color: GIZMO.radial }, // turns the cut to face radially/ulnarly
      { id: 'ost.tp', type: 'turn', dir: A.u, color: GIZMO.palmar, r: 0.98 },
    ] };
    note = 'Shown on the fused (pre-op) bones with the old hardware. The plane moves at once; the bone is re-cut when you pause, and you can keep adjusting meanwhile.';
  } else if (k === 'cup') {
    const cup = cupOf(sys, plan.cup.id), c = plan.cup;
    title = `Cup · ${cup.shape} Ø${val(cup.d)} mm`;
    rows.push(row(null, 'Size', btn('−', () => { c.id = cycle(sys.cups, c.id, -1); }), `${cup.shape} Ø${val(cup.d)}`, btn('+', () => { c.id = cycle(sys.cups, c.id, 1); })));
    rows.push(row(GIZMO.radial, 'Shift', btn('ulnar', () => { c.shiftR = r1(c.shiftR - 0.5); }), `${fmt(c.shiftR, 1)} mm`, btn('radial', () => { c.shiftR = r1(c.shiftR + 0.5); })));
    rows.push(row(GIZMO.palmar, 'Shift', btn('dorsal', () => { c.shiftP = r1(c.shiftP - 0.5); }), `${fmt(c.shiftP, 1)} mm`, btn('palmar', () => { c.shiftP = r1(c.shiftP + 0.5); })));
    rows.push(row(GIZMO.radial, 'Tilt', btn('ulnar', () => { c.incRU = r1(c.incRU - 2); }), `${fmt(c.incRU, 0)}°`, btn('radial', () => { c.incRU = r1(c.incRU + 2); })));
    rows.push(row(GIZMO.palmar, 'Tilt', btn('palmar', () => { c.incDP = r1(c.incDP - 2); }), `${fmt(c.incDP, 0)}°`, btn('dorsal', () => { c.incDP = r1(c.incDP + 2); })));
    rows.push(row(GIZMO.axis, 'Trapezial cut', btn('less', () => { c.depth = r1(c.depth - 0.5); }), `${fmt(c.depth, 1)} mm`, btn('deeper', () => { c.depth = r1(c.depth + 0.5); })));
    rows.push(row(GIZMO.axis, 'Cup proud', btn('−', () => { c.proud = r1((c.proud ?? 0) - 0.25); }), `${fmt(c.proud ?? 0, 2)} mm`, btn('+', () => { c.proud = r1((c.proud ?? 0) + 0.25); })));
    spec = { pivot: ev.cup.rim, handles: [
      { id: 'cup.r', type: 'move', dir: ev.cup.radialU, color: GIZMO.radial },
      { id: 'cup.p', type: 'move', dir: ev.cup.palmarU, color: GIZMO.palmar },
      { id: 'cup.a', type: 'move', dir: ev.cup.axis, color: GIZMO.axis },
      { id: 'cup.tr', type: 'turn', dir: ev.cup.palmarU, color: GIZMO.radial }, // turns the cup to face radially/ulnarly
      { id: 'cup.tp', type: 'turn', dir: ev.cup.radialU, color: GIZMO.palmar, r: 0.98 }, // ... palmarly/dorsally
    ] };
    note = 'The cup is symmetric about its axis, so it has five adjustments (turning it about its own axis changes nothing).';
  } else if (k === 'stem') {
    const stem = stemOf(sys, plan.stem.id);
    title = `Stem · size ${stem.id} (${val(stem.length)} mm${stem.length.prov === 'estimated' ? ', est.' : ''})`;
    rows.push(row(null, 'Size', btn('−', () => { plan.stem.id = cycle(sys.stems, plan.stem.id, -1); }), stem.id, btn('+', () => { plan.stem.id = cycle(sys.stems, plan.stem.id, 1); })));
    const ps = plan.stem, nb = (k, d) => () => { ps[k] = r1((ps[k] || 0) + d); };
    rows.push(row(GIZMO.radial, 'Shift', btn('ulnar', nb('offR', -0.25)), `${fmt(ps.offR || 0, 2)} mm`, btn('radial', nb('offR', 0.25))));
    rows.push(row(GIZMO.palmar, 'Shift', btn('dorsal', nb('offP', -0.25)), `${fmt(ps.offP || 0, 2)} mm`, btn('palmar', nb('offP', 0.25))));
    rows.push(row(GIZMO.radial, 'Tip tilt', btn('ulnar', nb('tiltR', -1)), `${fmt(ps.tiltR || 0, 0)}°`, btn('radial', nb('tiltR', 1))));
    rows.push(row(GIZMO.palmar, 'Tip tilt', btn('dorsal', nb('tiltP', -1)), `${fmt(ps.tiltP || 0, 0)}°`, btn('palmar', nb('tiltP', 1))));
    rows.push(row(GIZMO.axis, 'Rotation', btn('−5°', nb('rot', -5)), `${fmt(ps.rot || 0, 0)}°`, btn('+5°', nb('rot', 5))));
    rows.push(row(GIZMO.axis, 'Stem proud', btn('−', nb('proud', -0.25)), `${fmt(ps.proud || 0, 2)} mm`, btn('+', nb('proud', 0.25))));
    rows.push(row(null, 'M1 cut', btn('less', () => { plan.m1Cut.t = r1(plan.m1Cut.t - 0.5); }), `${fmt(plan.m1Cut.t, 1)} mm`, btn('more', () => { plan.m1Cut.t = r1(plan.m1Cut.t + 0.5); })));
    const fit = (ev.stemFits || []).find((f) => f.id === stem.id);
    const moved = ['offR', 'offP', 'tiltR', 'tiltP', 'rot'].some((k2) => ps[k2]);
    rows.push(el('div', { class: 'row gap' }, fit ? el('span', { class: 'small muted' }, `canal fill ${Math.round(100 * fit.fill)}%${ev.stemCover && ev.stemCover.outsidePct > 0.5 ? ` · ${ev.stemCover.outsidePct.toFixed(0)}% outside the bone` : ''}`) : null, el('span', { class: 'spacer' }),
      el('button', { class: 'btn small', disabled: !moved, title: 'Back on the fitted canal axis', onclick: () => upd(() => { for (const k2 of ['offR', 'offP', 'tiltR', 'tiltP', 'rot']) delete ps[k2]; }) }, 'Centre in canal')));
    const sg = ev.stem;
    spec = { pivot: sg.top, followM1: true, handles: [
      { id: 'stem.r', type: 'move', dir: sg.fitRad, color: GIZMO.radial },
      { id: 'stem.p', type: 'move', dir: sg.fitPal, color: GIZMO.palmar },
      { id: 'stem.a', type: 'move', dir: sg.axis.map((x) => -x), color: GIZMO.axis },
      { id: 'stem.tr', type: 'turn', dir: sg.fitPal, color: GIZMO.radial }, // tip moves radially/ulnarly
      { id: 'stem.tp', type: 'turn', dir: sg.fitRad, color: GIZMO.palmar, r: 0.98 }, // tip moves palmarly/dorsally
      { id: 'stem.rot', type: 'turn', dir: sg.axis, color: GIZMO.axis, r: 0.55 },
    ] };
  } else {
    const neck = neckOf(sys, plan.neck.id), fam = sys.necks.filter((n) => n.offset === neck.offset), alt = sys.necks.find((n) => n.size === neck.size && n.offset !== neck.offset);
    title = `Neck · ${neck.label}`;
    rows.push(row(null, 'Length', btn('shorter', () => { plan.neck.id = cycle(fam, plan.neck.id, -1); }), neck.size || neck.id, btn('longer', () => { plan.neck.id = cycle(fam, plan.neck.id, 1); })));
    if (alt) rows.push(el('div', { class: 'nrow' }, el('span', { class: 'k' }, 'Offset'), el('span', { class: 'v' }, `${neck.offset || 0}°`), btn(alt.offset ? `${alt.offset}° offset` : 'straight', () => { plan.neck.id = alt.id; })));
    rows.push(row(null, 'Offset turned', btn('−15°', () => { plan.neck.rot = (plan.neck.rot || 0) - 15; }), `${plan.neck.rot || 0}°`, btn('+15°', () => { plan.neck.rot = (plan.neck.rot || 0) + 15; })));
    spec = { pivot: ev.neck.base, followM1: true, handles: [{ id: 'neck.rot', type: 'turn', dir: ev.stem.axis, color: GIZMO.axis, r: 0.55 }] };
    note = 'Drag the ring to turn the offset about the stem.';
  }
  const L = ev.length.lengtheningMm, tgt = plan.lengthTarget || 0;
  box.innerHTML = '';
  box.append(...[
    el('div', { class: 'row' }, el('b', {}, title), el('span', { class: 'spacer' }), el('button', { class: 'btn small ghost', title: 'Close', onclick: closeImplantPop }, '✕')),
    ...rows,
    k === 'osteotomy' ? null : el('div', { class: 'nrow' }, el('span', { class: 'k' }, 'Lengthening'), el('span', { class: `v ${L > tgt + 2 ? 'bad' : L > tgt + 1 || L < tgt - 2 ? 'warn' : 'good'}` }, sgn(L))),
    el('p', { class: 'small muted' }, `${note ? `${note} ` : ''}In the view, drag an arrow to move it or a ring to turn it (colours match the rows). Click another component, or empty space, to close.`)].filter(Boolean));
  paintSwatches(box);
  box.hidden = false;
  viewer.setIsolate(k);
  viewer.setGizmo(k, spec);
}

function onPick3d(h, e) {
  if (st.pickBones) { pickBone(h); return; }
  if (st.tool === 'brush' && st.mode === 'ct' && st.plan) {
    const p = h.local.map((x) => +x.toFixed(2));
    st.plan.edits = [...(st.plan.edits || []), { type: 'sphere', label: h.label, p, r: st.brushR }];
    st.rom = null;
    requestEval();
    return;
  }
  void e;
}

function pickBone(h) {
  // fusion takedown: the fused M1 + trapezium block is one bone; choosing it re-cuts the osteotomy in it
  const fused = !!(st.a && st.a.fusion);
  const box = el('div', { class: 'card' }, el('h3', {}, `Bone #${h.label}`), el('p', { class: 'small muted' }, h.role ? `Currently: ${h.role}` : 'Not identified'),
    el('div', { class: 'toolbar' },
      el('button', { class: 'btn small', onclick: () => reid({ m1: h.label }) }, fused ? 'This is the fused thumb (M1 + trapezium)' : 'This is the thumb metacarpal (M1)'),
      fused ? null : el('button', { class: 'btn small', onclick: () => reid({ extraTrapezium: [...(st.ids2 || []), h.label] }) }, 'Part of the trapezium')));
  hud(box);
  $('#hud').style.pointerEvents = 'auto';
}
function reid(ids) {
  st.ids2 = ids.extraTrapezium || st.ids2 || [];
  $('#hud').style.pointerEvents = '';
  hud('Re-identifying the bones…');
  worker.postMessage({ type: 'reidentify', ids: { m1: ids.m1 || (st.a && st.a.ids && st.a.ids.m1) || null, extraTrapezium: st.ids2 } });
  st.pickBones = false;
}

function onTrimmed(p) {
  if (!p.edits.length) { toast('Nothing to trim: no bone blocks the functional envelope.', 'note'); return; }
  st.plan.edits = [...(st.plan.edits || []).filter((e) => !e.auto), ...p.edits];
  toast(`Removed ${p.volumeMm3.toFixed(0)} mm³ of bone (osteophytes / rim) that blocked the functional range.`, 'note');
  st.rom = null;
  requestEval();
  requestRom(200);
}

// ───────────────────────── panel ─────────────────────────
function field(label, input, extra = null) { return el('label', { class: 'fld' }, el('span', {}, label, extra), input); }
function num(value, step, onInput, { min = null, max = null } = {}) {
  return el('input', { type: 'number', value: Number.isFinite(value) ? value : 0, step, min, max, oninput: (e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) onInput(v); } });
}
function select(options, value, onChange) {
  const s = el('select', { onchange: (e) => onChange(e.target.value) });
  for (const o of options) s.append(el('option', { value: o.value, selected: o.value === value }, o.label));
  return s;
}
const estTag = (prov) => (prov === 'estimated' ? el('span', { class: 'est', title: 'Not published by the manufacturer: estimated' }, 'est.') : prov === 'measured' ? el('span', { class: 'est', title: 'Measured on calibrated radiographs (not published)' }, 'meas.') : null);

function renderPanel() {
  const P = $('#panel');
  P.innerHTML = '';
  if (st.mode === 'xray') { renderXrayPanel(P); return; }
  if (!st.a) return;
  if (!st.a.ok || st.pickBones) {
    renderFusionHint(P);
    P.append(el('div', { class: 'card' }, el('h3', {}, 'Identify the bones'), el('p', { class: 'small' }, 'Click the thumb metacarpal, then its trapezium piece(s), in the 3D view and choose what they are.'), st.a.canRepick ? el('p', { class: 'small' }, 'Wrong region? ', el('button', { class: 'btn small', onclick: repickThumb }, 'Click the thumb base again')) : null, ...(st.a.warnings || []).map((w) => el('div', { class: 'w' }, w))));
    return;
  }
  const plan = st.plan, ev = st.ev, sys = SYSTEMS[plan.system] || SYSTEMS.touch;
  const upd = (fn) => { const was = JSON.stringify(plan.cup); fn(); if (JSON.stringify(plan.cup) !== was) plan.cupEdited = true; st.rom = null; requestEval(); }; // a cup the surgeon set is kept when the osteotomy is re-cut
  if (st.view === 'xray') { renderApViewCard(P); renderLengthCard(P); renderWarnings(P); return; }
  if (st.view === 'motion') { renderMotion(P); renderWarnings(P); return; }
  renderFusionHint(P);
  renderGlance(P);
  renderBoneQuality(P);
  renderFusionCard(P);
  // implant
  const cupSel = select(sys.cups.map((c) => ({ value: c.id, label: `${c.shape} Ø${val(c.d)} mm (h ${val(c.h)} mm)${c.ref ? ' · ' + c.ref : ''}` })), plan.cup.id, (v) => upd(() => { const was = cupProudDefault(cupOf(sys, plan.cup.id)); plan.cup.id = v; if ((plan.cup.proud ?? was) === was) plan.cup.proud = cupProudDefault(cupOf(sys, v)); }));
  const stemSel = select(sys.stems.map((s) => ({ value: s.id, label: `${s.id} · ${val(s.length)} mm${s.length.prov === 'estimated' ? ' (est.)' : ''}` })), plan.stem.id, (v) => upd(() => { plan.stem.id = v; }));
  const neckSel = select(sys.necks.map((n) => ({ value: n.id, label: `${n.label}${n.length.prov === 'estimated' ? ' (est.)' : ''}` })), plan.neck.id, (v) => upd(() => { plan.neck.id = v; }));
  const sysSel = select(Object.values(SYSTEMS).map((s) => ({ value: s.key, label: `${s.name} — ${s.maker}` })), plan.system, (v) => { worker.postMessage({ type: 'auto', system: v, lengthTarget: plan.lengthTarget || 0 }); });
  const fits = ev && ev.stemFits ? el('table', { class: 'fits' }, el('tr', {}, el('th', {}, 'stem'), ...ev.stemFits.map((f) => el('th', {}, f.id))),
    el('tr', {}, el('td', {}, 'canal fill'), ...ev.stemFits.map((f) => f.beyond
      ? el('td', { class: 'bad', title: 'The stem reaches past the end of the measured canal at this M1 cut' }, 'too long')
      : el('td', { class: f.fill > 1 ? 'bad' : f.fill <= PLAN_RULES.stemFillMax ? 'ok' : '' }, f.fill > 1.5 ? '>150%' : `${Math.round(100 * f.fill)}%`)))) : null;
  P.append(el('div', { class: 'card' },
    el('h3', {}, 'Implant', el('span', { class: 'spacer' }), el('button', { class: 'btn small', title: 'Recompute the automatic plan (cup position, stem size, neck length)', onclick: () => worker.postMessage({ type: 'auto', system: plan.system, lengthTarget: plan.lengthTarget || 0 }) }, 'Auto plan')),
    field('System', sysSel),
    el('div', { class: 'grid2' }, field('Cup', cupSel), field('Stem', stemSel, estTag(stemOf(sys, plan.stem.id).length.prov))),
    fits,
    el('div', { class: 'grid2' }, field('Neck', neckSel), field('Neck offset rotation (°)', num(plan.neck.rot || 0, 15, (v) => upd(() => { plan.neck.rot = v; })))),
    el('p', { class: 'src' }, sys.srcNote)));
  renderSectionsCard(P);
  // position
  P.append(el('div', { class: 'card' },
    el('h3', {}, 'Position and resection'),
    el('div', { class: 'grid2' },
      field('Cup radial(+)/ulnar tilt °', num(plan.cup.incRU, 1, (v) => upd(() => { plan.cup.incRU = v; }))),
      field('Cup dorsal(+)/palmar tilt °', num(plan.cup.incDP, 1, (v) => upd(() => { plan.cup.incDP = v; }))),
      field('Cup shift radial (mm)', num(plan.cup.shiftR, 0.5, (v) => upd(() => { plan.cup.shiftR = v; }))),
      field('Cup shift palmar (mm)', num(plan.cup.shiftP, 0.5, (v) => upd(() => { plan.cup.shiftP = v; }))),
      field('Trapezial resection below the surface (mm)', num(plan.cup.depth, 0.5, (v) => upd(() => { plan.cup.depth = v; }))),
      field('Cup proud above the cut (mm)', num(plan.cup.proud ?? 0, 0.25, (v) => upd(() => { plan.cup.proud = v; }))),
      field('M1 resection from base (mm)', num(plan.m1Cut.t, 0.5, (v) => upd(() => { plan.m1Cut.t = v; }))),
      field('Stem proud above the M1 cut (mm)', num((plan.stem && plan.stem.proud) || 0, 0.25, (v) => upd(() => { plan.stem.proud = v; })))),
    el('div', { class: 'grid2' },
      field('Volar beak cut', select([{ value: 'on', label: 'yes (oblique, technique)' }, { value: 'off', label: 'no' }], (plan.beak && plan.beak.on === false) ? 'off' : 'on', (v) => upd(() => { plan.beak = { ...(plan.beak || {}), on: v === 'on' }; }))),
      field('Beak cut offset palmar (mm)', num((plan.beak && plan.beak.offset) ?? 3.5, 0.5, (v) => upd(() => { plan.beak = { ...(plan.beak || {}), offset: v }; })))),
    el('p', { class: 'src' }, `Cup tilts relative to the ${ev && ev.cupInc ? (ev.cupInc.ref === 'PAST' ? 'proximal (scaphotrapezial) articular surface of the trapezium' : ev.cupInc.ref === 'PAST (estimated)' ? 'proximal articular surface of the trapezium, estimated from its shape (scaphoid not identified)' : 'distal trapezial surface') : 'trapezium'}; Brauns 2019: no dorsal tilt, radial/ulnar ≤ 20°.`)));
  renderLengthCard(P);
  renderChecks(P);
}

function renderApViewCard(P) {
  const v = st.apView || AP_VIEW_DEFAULT, d = st.a.drr;
  const send = (nv) => { st.apView = nv; worker.postMessage({ type: 'apview', view: nv }); hud('Rendering the X-ray view'); };
  P.append(el('div', { class: 'card' },
    el('h3', {}, 'Simulated radiograph'),
    el('div', { class: 'grid2' },
      field('Thumb position', select([{ value: 'ap', label: 'radiographic (moved)' }, { value: 'scan', label: 'as scanned' }], v.scan ? 'scan' : 'ap', (x) => send(x === 'scan' ? { scan: true } : { ...AP_VIEW_DEFAULT, ra: v.ra ?? 45, pa: v.pa ?? 0 }))),
      v.scan ? el('span') : field('Radial abduction M1–M2 (°)', num(v.ra ?? 45, 5, (x) => send({ ra: Math.max(0, Math.min(70, x)), pa: v.pa ?? 0 }))),
      v.scan ? el('span') : field('Palmar abduction (°)', num(v.pa ?? 0, 5, (x) => send({ ra: v.ra ?? 45, pa: Math.max(-10, Math.min(60, x)) })))),
    el('p', { class: 'small muted' }, d && d.pose ? `Thumb in the scan: ${fmt(d.pose.from.ra, 0, '°')} radial, ${fmt(d.pose.from.pa, 0, '°')} palmar abduction; moved rigidly about the trapeziometacarpal joint (the M1 base stays where the CT shows it, so a collapse or subluxation is kept).` : 'Thumb shown where the scan has it.'),
    el('p', { class: 'src' }, 'Standard AP view for the M1–M2 arch: thumb in about 45° of abduction (Duché & Trabelsi 2022). Rotation axes after Hollister 1992: flexion-extension through the trapezium, abduction-adduction through the M1 base.')));
}

/** The first card: is this plan sound? Four lines and whatever needs a look, before the settings. */
function renderGlance(P) {
  const ev = st.ev; if (!ev || !ev.cupCover) return;
  const an = st.a.anatomy || {}, inc = ev.cupInc, tilt = inc ? Math.hypot(inc.ru, inc.dp) : NaN, past = inc && inc.ref.startsWith('PAST'), c = ev.cupCover, sc = ev.stemCentre, L = ev.length.lengtheningMm, tgt = st.plan.lengthTarget || 0;
  const row = (cls, k, v, title) => el('div', { class: `gl ${cls}`, title }, el('span', { class: 'dot', 'aria-label': { good: 'fine', warn: 'check', bad: 'problem' }[cls] }), el('span', { class: 'k' }, k), el('span', { class: 'v' }, v));
  const ws = [...(st.a.warnings || []).map((w) => ['note', w]), ...(ev.warnings || []).map((w) => ['bad', w]), ...(ev.notes || []).map((w) => ['note', w])], main = ws.filter(([k]) => k === 'bad').length + (st.a.warnings || []).length;
  P.append(el('div', { class: 'card glance' },
    el('h3', {}, 'Plan at a glance'),
    row(!past || tilt > 10 ? 'bad' : tilt > 5 || an.pastEstimated ? 'warn' : 'good', 'Cup against the PAST', !past ? 'PAST not found' : `${tilt < 1 ? 'parallel' : `${fmt(tilt, 0, '°')} off parallel`}${an.pastEstimated ? ' (PAST estimated)' : ''}`, 'PAST: the proximal (scaphotrapezial) surface of the trapezium. 0° = parallel.'),
    row(c.outsidePct > 5 ? 'bad' : c.outsidePct > 1 || c.thinPct > 15 ? 'warn' : 'good', 'Cup in bone', `${fmt(100 - (c.outsidePct || 0), 0, '%')} · ${fmt(ev.poleToSttMm, 1, ' mm')} below it`, 'Share of the cup surface inside the trapezium, and the bone left between the cup and the scaphotrapezial joint.'),
    row(!sc || sc.meanMm > 1.5 || (ev.stemFill && ev.stemFill.fill > 1.08) ? 'bad' : sc.meanMm > 1 ? 'warn' : 'good', 'Stem in the canal', sc ? `${sc.meanMm.toFixed(1)} mm off centre · ${ev.stemFill ? fmt(100 * ev.stemFill.fill, 0, '%') : '—'} fill` : 'canal not measured', 'Mean distance of the stem axis from the middle of the canal over the length of the stem, and how much of the canal it fills at its tightest level.'),
    row(L > tgt + 2.25 || L < tgt - 2 ? 'bad' : L > tgt + 2.05 ? 'warn' : 'good', 'Thumb length', `${sgn(L)}${tgt ? ` (target ${sgn(tgt)})` : ''}`, 'Lengthening of the thumb column.'),
    ws.length ? el('details', { class: 'glw', open: main > 0 || st.glOpen || undefined, ontoggle: (e) => { st.glOpen = e.target.open; } }, el('summary', {}, main ? `${main} to check${ws.length > main ? `, ${ws.length - main} note${ws.length - main > 1 ? 's' : ''}` : ''}` : `${ws.length} note${ws.length > 1 ? 's' : ''}`), el('div', { class: 'warnings' }, ws.map(([k, w]) => el('div', { class: `w ${k}` }, w)))) : null));
}

function renderLengthCard(P) {
  const ev = st.ev, plan = st.plan;
  const L = ev ? ev.length.lengtheningMm : NaN, target = plan.lengthTarget || 0;
  const cls = !Number.isFinite(L) ? '' : L > target + 2.25 ? 'bad' : L > target + 1 || L < target - 2 ? 'warn' : 'good';
  const x = st.xr && st.xr.fromCT ? xrPlan(st.xr.pts, st.xr.mmPerPx, { ...xrDefaults(plan.system) }) : null;
  const arch = x && x.arch, led = x && x.ledoux;
  P.append(el('div', { class: 'card' },
    el('h3', {}, 'Length'),
    el('div', { class: 'kv' },
      el('span', { class: 'k' }, 'Lengthening of the thumb column'), el('span', { class: `v ${cls}` }, sgn(L)),
      el('span', { class: 'k' }, 'Translation across the M1 axis (reduction)'), el('span', { class: 'v' }, ev ? fmt(ev.length.lateralMm, 1, ' mm') : '—'),
      el('span', { class: 'k' }, 'M1 left after resection'), el('span', { class: 'v' }, ev ? fmt(ev.resection && ev.resection.m1RemainingMm, 1, ' mm') : '—'),
      el('span', { class: 'k' }, 'M1–M2 arch: M1 shortening'), el('span', { class: 'v' }, arch && Number.isFinite(arch.deficitMm) ? sgn(arch.deficitMm) : '—'),
      el('span', { class: 'k' }, 'Ledoux M1/M2 ratio (pre → post)'), el('span', { class: 'v' }, led ? `${led.ratio.toFixed(2)} → ${((led.columnMm + (L || 0)) / led.m2Mm).toFixed(2)}` : '—')),
    field('Target lengthening (mm)', num(target, 0.5, (v) => { plan.lengthTarget = v; requestEval(); }), el('span', { class: 'faint' }, ' — 0 = iso-length')),
    el('div', { class: 'toolbar' },
      el('button', { class: 'btn small', disabled: !(arch && Number.isFinite(arch.deficitMm)), onclick: () => { plan.lengthTarget = archTarget(arch.deficitMm, { auto: archUntouched() }); worker.postMessage({ type: 'auto', system: plan.system, lengthTarget: plan.lengthTarget }); } }, 'Use the arch as target'),
      el('button', { class: 'btn small ghost', onclick: () => setView('xray') }, 'Adjust the arch on the X-ray view')),
    st.xr && st.xr.fromCT ? el('div', { class: 'w note' }, st.a.drr && st.a.drr.pose
      ? `Arch measured on the CT seen as an AP radiograph with the thumb moved to ${fmt(st.a.drr.pose.to.ra, 0, '°')} radial abduction (scan position ${fmt(st.a.drr.pose.from.ra, 0, '°')} radial, ${fmt(st.a.drr.pose.from.pa, 0, '°')} palmar). The four arch points were placed automatically: check them on the X-ray view.`
      : 'The X-ray view shows the thumb where the scan has it, not in the radiographic position: place the four arch points by hand, or switch the view to the simulated radiograph.') : null,
    !(st.a && st.a.fusion) && arch && (arch.deficitMm < PLAN_RULES.archPlausibleMm[0] || arch.deficitMm > PLAN_RULES.archPlausibleMm[1]) ? el('div', { class: 'w bad' }, `The arch reads ${sgn(arch.deficitMm)}, which is hardly possible: one of its four points is probably in the wrong place. Correct them on the X-ray view, then use the arch as target again.`) : null,
    !(st.a && st.a.fusion) && arch && Number.isFinite(arch.deficitMm) ? el('div', { class: 'w note' }, `The target comes from the arch: how far the M1 has sunk below it${archUntouched() ? `, less the ${PLAN_RULES.archZeroMm} mm that joints without wear show` : ''}, but never more than ${PLAN_RULES.archTargetMaxMm} mm, because healthy thumbs differ by about ±3 mm. The neck that comes closest is chosen. Type another target if you want more or less length.`) : null,
    st.a && st.a.fusion ? el('div', { class: 'w note' }, 'Fusion takedown: the arch and the Ledoux ratio read the fused thumb, with the M1 base at the cut, so they are only a rough guide here. Lengthening is measured against the fused thumb: 0 keeps its present length.') : null,
    el('p', { class: 'src' }, 'Arch: Duché & Trabelsi, Hand Surg Rehabil 2022 (arch broken by M1 collapse → lengthen; conserved → iso-length). Lengthening > 2 mm beyond the target is flagged (over-tension; de Quervain in Decroix 2026).')));
}

function renderChecks(P) {
  const ev = st.ev, an = st.a.anatomy || {};
  if (!ev) return;
  const cov = ev.cupCover || {};
  P.append(el('div', { class: 'card' },
    el('h3', {}, 'Checks'),
    el('div', { class: 'kv' },
      el('span', { class: 'k' }, 'Cup inside the trapezium'), el('span', { class: `v ${cov.outsidePct > 5 ? 'bad' : cov.outsidePct > 1 ? 'warn' : 'good'}` }, fmt(100 - (cov.outsidePct || 0), 0, '%')),
      el('span', { class: 'k' }, 'Bone wall < 1 mm'), el('span', { class: `v ${cov.thinPct > 15 ? 'warn' : ''}` }, fmt(cov.thinPct, 0, '%')),
      el('span', { class: 'k' }, 'Cup centre to distal-surface centre'), el('span', { class: `v ${ev.cupToDastMm > 3 ? 'warn' : ''}` }, fmt(ev.cupToDastMm, 1, ' mm')),
      el('span', { class: 'k' }, 'Cup tilt (radial / dorsal)'), el('span', { class: 'v' }, ev.cupInc ? `${fmt(ev.cupInc.ru, 0, '°')} / ${fmt(ev.cupInc.dp, 0, '°')} vs ${ev.cupInc.ref}` : '—'),
      el('span', { class: 'k' }, ev.poleToSttAlongAxis ? 'Trapezium beyond the cup pole (along its axis)' : 'Trapezium under the cup pole (to the STT joint)'), el('span', { class: `v ${ev.poleToSttMm < 2 ? 'bad' : ''}` }, fmt(ev.poleToSttMm, 1, ' mm')),
      el('span', { class: 'k' }, `Stem ${ev.ids.stem}: canal fill`), el('span', { class: `v ${ev.stemFill && ev.stemFill.fill > 1.08 ? 'bad' : ''}` }, ev.stemFill ? fmt(100 * ev.stemFill.fill, 0, '%') : '—'),
      el('span', { class: 'k' }, 'Stem from the middle of the canal (mean / worst)'), el('span', { class: `v ${ev.stemCentre && ev.stemCentre.meanMm > 1.5 ? 'bad' : ''}` }, ev.stemCentre ? `${ev.stemCentre.meanMm.toFixed(1)} / ${ev.stemCentre.maxMm.toFixed(1)} mm` : '—'),
      el('span', { class: 'k' }, 'TRAST angle / M2 facet'), el('span', { class: 'v', title: 'TRAST angle: how far the trapezoid facet leans in under the cup, from the normal of the proximal surface. Perforation towards the trapezoid is likelier from 35° and with an M2 facet under 5 mm (Van Royen 2024).' }, `${fmt(an.trastAngle, 0, '°')} / ${fmt(an.m2facetMm, 1, ' mm')}`),
      el('span', { class: 'k' }, 'Pre-op subluxation of M1'), el('span', { class: 'v' }, fmt(an.subluxationMm, 1, ' mm')))));
}

function renderWarnings(P) {
  const ev = st.ev;
  const ws = [...(st.a.warnings || []).map((w) => ['note', w]), ...((ev && ev.warnings) || []).map((w) => ['bad', w]), ...((ev && ev.notes) || []).map((w) => ['note', w])];
  if (!ws.length) return;
  P.append(el('div', { class: 'card' }, el('h3', {}, 'Warnings and notes'), el('div', { class: 'warnings' }, ws.map(([k, w]) => el('div', { class: `w ${k}` }, w)))));
}

function renderMotion(P) {
  const card = el('div', { class: 'card' }, el('h3', {}, 'Impingement map', el('span', { class: 'spacer' }), el('button', { class: 'btn small', onclick: () => requestRom() }, 'Recompute')));
  const cv = el('canvas', { id: 'rom' });
  card.append(cv);
  romMap = new RomMap(cv);
  romMap.onPick = (c) => { stopMotion(); applyPose(c.ra, c.pa); };
  if (st.rom) romMap.set(st.rom);
  if (st.pose) romMap.setPose(st.pose);
  const r = st.rom;
  card.append(el('div', { class: 'legend-inline small' }, ...[['reach', 'free (reachable)'], ['bone', 'bone impingement'], ['implant', 'implant on bone'], ['cone', 'neck–cup (mobility cone)']].map(([k, t]) => el('span', {}, el('span', { class: 'sw', 'data-c': k }), ` ${t}   `))));
  if (r) {
    const blocked = Object.entries(r.blockedBy).map(([k, n]) => { const [what, l] = k.split(':'); return `${what === 'cone' ? 'neck–cup contact' : `${what === 'implant' ? 'implant vs ' : ''}${boneName(+l)}`}: ${n}`; });
    card.append(...[el('div', { class: 'kv' },
      el('span', { class: 'k' }, 'Functional envelope free of impingement'), el('span', { class: `v ${r.envelopeFreePct < 70 ? 'bad' : r.envelopeFreePct < 90 ? 'warn' : 'good'}` }, fmt(r.envelopeFreePct, 0, '%')),
      el('span', { class: 'k' }, 'Blocked positions in the envelope'), el('span', { class: 'v' }, `${r.envelopeBlocked} / ${r.envelopeCells}`)),
    blocked.length ? el('p', { class: 'small muted' }, `Blocked by — ${blocked.join(' · ')}`) : null,
    el('ul', { class: 'sites' }, r.sites.slice(0, 5).map((s) => el('li', {}, `${s.kind === 0 ? 'M1' : s.kind === 1 ? 'Neck' : 'Collar'} against ${boneName(s.label)} (${s.n} contact points)`)))].filter(Boolean));
  }
  const f = st.functional;
  const setF = (k) => (v) => { st.functional = { ...st.functional, [k]: v }; requestRom(250); };
  card.append(el('div', { class: 'grid2' },
    field('Envelope centre: radial abd. °', num(f.ra, 5, setF('ra'))), field('± radial °', num(f.rRa, 5, setF('rRa'))),
    field('Envelope centre: palmar abd. °', num(f.pa, 5, setF('pa'))), field('± palmar °', num(f.rPa, 5, setF('rPa')))));
  paintSwatches(card);
  card.append(el('p', { class: 'src' }, 'Angles of the M1 axis relative to M2: radial abduction in the plane of the palm, palmar abduction out of it; pronation follows opposition. The dashed ellipse is an assumed functional range (edit it). Click the map to pose the thumb.'));
  P.append(card);
  // tools
  const edits = st.plan.edits || [];
  P.append(el('div', { class: 'card' }, el('h3', {}, 'Osteophytes'),
    el('div', { class: 'toolbar' },
      el('button', { class: `btn small ${st.tool === 'brush' ? 'primary' : ''}`, onclick: () => { st.tool = st.tool === 'brush' ? null : 'brush'; renderPanel(); renderTools(); } }, st.tool === 'brush' ? 'Brush on — click bone' : 'Remove bone (brush)'),
      field('radius (mm)', num(st.brushR, 0.5, (v) => { st.brushR = v; })),
      el('button', { class: 'btn small', onclick: () => worker.postMessage({ type: 'trim', plan: st.plan, functional: st.functional }) }, 'Auto-trim what blocks the envelope'),
      el('button', { class: 'btn small ghost', disabled: !edits.length, onclick: () => { st.plan.edits = edits.slice(0, -1); st.rom = null; requestEval(); requestRom(300); } }, 'Undo last'),
      el('button', { class: 'btn small ghost', disabled: !edits.length, onclick: () => { st.plan.edits = []; st.rom = null; requestEval(); requestRom(300); } }, 'Clear')),
    el('p', { class: 'small muted' }, `${edits.length} edit${edits.length === 1 ? '' : 's'}: ${edits.filter((e) => e.type === 'sphere').length} brush, ${edits.filter((e) => e.auto).length} automatic. Auto-trim removes trapezium bone swept by the thumb in the functional envelope (+0.6 mm).`)));
}

function seeThroughChip() {
  const on = viewer.boneOpacity < 1;
  return el('button', { class: `chip ${on ? 'on' : ''}`, title: 'Semi-transparent bones: see the implant against the cortices', onclick: () => { viewer.setBoneOpacity(on ? 1 : 0.5); renderTools(); } }, 'See-through bones');
}

/** Large scans: choose the other thumb, or a better spot, without opening the files again. */
function repickThumb() { worker.postMessage({ type: 'repick' }); }

function renderTools() {
  const t = $('#view-tools'); t.innerHTML = '';
  if (st.mode === 'xray' && st.xr) {
    const x = st.xr;
    t.append(el('div', { class: 'chips' },
      el('button', { class: 'chip', title: 'Zoom out', onclick: () => img2d.zoom(1 / 1.3) }, '−'),
      el('button', { class: 'chip', title: 'Zoom in', onclick: () => img2d.zoom(1.3) }, '+'),
      el('button', { class: 'chip', onclick: () => img2d.fit() }, 'Whole image'),
      el('button', { class: 'chip', onclick: () => xrZoom(null, 8) }, 'Thumb base'),
      el('button', { class: 'chip', title: 'Ctrl+Z', onclick: xrUndo }, 'Undo'),
      el('button', { class: `chip ${x.hideImplant ? '' : 'on'}`, onclick: () => { x.hideImplant = !x.hideImplant; img2d.draw(); renderTools(); } }, 'Implant'),
      el('button', { class: `chip ${img2d.labelsOn ? 'on' : ''}`, onclick: () => { img2d.labelsOn = !img2d.labelsOn; img2d.draw(); renderTools(); } }, 'Labels'),
      el('label', { class: 'small tool-range' }, 'Contrast', el('input', { type: 'range', min: 0.6, max: 3, step: 0.1, value: img2d.contrast, oninput: (e) => { img2d.contrast = +e.target.value; img2d.renderImage(); } })),
      el('label', { class: 'small tool-range' }, 'Brightness', el('input', { type: 'range', min: -90, max: 90, step: 5, value: img2d.bright, oninput: (e) => { img2d.bright = +e.target.value; img2d.renderImage(); } }))));
    return;
  }
  if (st.mode !== 'ct' || !st.a) return;
  const other = st.a.canRepick ? el('button', { class: 'chip', title: 'Plan the other thumb in this scan, or click the thumb base again', onclick: repickThumb }, 'Other thumb') : null;
  if (!st.a.ok) { if (other) t.append(el('div', { class: 'chips' }, other)); return; }
  if (st.view === 'plan') {
    t.append(el('div', { class: 'chips' },
      el('button', { class: `chip ${!st.preop ? 'on' : ''}`, onclick: () => { st.preop = false; viewer.setMode('plan'); renderTools(); } }, 'Planned'),
      el('button', { class: `chip ${st.preop ? 'on' : ''}`, onclick: () => { st.preop = true; viewer.setMode('preop'); renderTools(); } }, 'Pre-op'),
      el('button', { class: `chip ${viewer.ghost ? 'on' : ''}`, onclick: () => { viewer.setGhost(!viewer.ghost); renderTools(); } }, 'Removed bone'),
      seeThroughChip(),
      el('button', { class: 'chip', onclick: () => viewer.frameView('palmar') }, 'Palmar'),
      el('button', { class: 'chip', onclick: () => viewer.frameView('radial') }, 'Radial'),
      el('button', { class: 'chip', onclick: () => viewer.frameView('dorsal') }, 'Dorsal'),
      el('button', { class: 'chip', onclick: () => viewer.frameView('distal') }, 'Axial'),
      el('button', { class: `chip ${st.pickBones ? 'on' : ''}`, onclick: () => { st.pickBones = !st.pickBones; renderTools(); if (st.pickBones) toast('Click a bone to re-assign it (M1 or trapezium).', 'note'); } }, 'Fix bones'), other));
  } else if (st.view === 'motion') {
    t.append(el('div', { class: 'chips' },
      el('button', { class: `chip ${anim ? 'on' : ''}`, onclick: playCircumduction }, anim ? 'Pause motion' : 'Play motion'),
      seeThroughChip(),
      el('button', { class: 'chip', onclick: () => viewer.frameView('palmar') }, 'Palmar'),
      el('button', { class: 'chip', onclick: () => viewer.frameView('radial') }, 'Radial'),
      el('button', { class: 'chip', onclick: () => viewer.frameView('distal') }, 'Axial')));
  }
}

function renderLegend() {
  const L = $('#legend'); L.innerHTML = '';
  const items = [['#7fb4ff', 'M1'], ['#f0c27a', 'trapezium'], ['#b8d9a8', 'M2'], ['#e0a0c8', 'trapezoid'], ['#d6d38a', 'scaphoid'], ['#ff8a65', 'removed bone'], ['#ff2d2d', 'contact']];
  for (const [c, t] of items) { const sw = el('span', { class: 'sw' }); sw.dataset.c = c; L.append(el('div', {}, sw, t)); }
  paintSwatches(L);
}
function paintSwatches(root) { for (const s of root.querySelectorAll('.sw')) { const c = s.dataset.c; s.style.background = ROM_COLORS[c] || c; } }

// CT X-ray view overlay: projected implant outlines + arch circle + Ledoux column
function drawCtOverlay(c, P, dpr) {
  if (!st.ev || !st.a || !st.a.drr) return;
  const d = st.a.drr, ev = st.ev, sh = ev.post.translate;
  const proj = (p) => P(drrPixel(d, p));
  const projM1 = (p) => P(drrPixel(d, poseThumb(d.pose, p))); // points that move with the thumb
  const sys = SYSTEMS[st.plan.system] || SYSTEMS.touch;
  // cup silhouette (fixed)
  const cup = cupOf(sys, st.plan.cup.id), prof = cupProfile(sys, cup), a = ev.cup.axis, u = ev.cup.radialU, v = ev.cup.palmarU;
  const pts = [];
  for (let k = 0; k < 24; k++) { const ph = (k / 24) * 2 * Math.PI; for (const [r, z] of prof) pts.push(proj(add3(ev.cup.rim, add3(mul3(add3(mul3(u, Math.cos(ph)), mul3(v, Math.sin(ph))), r), mul3(a, z))))); }
  fillHull(c, pts, 'rgba(220,230,240,0.85)');
  // stem inside the pre-op M1 (this is the pre-op image, thumb in the radiographic position); the dashed line shows
  // where the head goes (the cup centre, fixed in the trapezium)
  const stem = stemOf(sys, st.plan.stem.id), sp = [];
  for (let t = 0; t <= val(stem.length); t += 1) { const sec = stemSection(stem, Math.min(t, val(stem.length) - 0.01)); for (let k = 0; k < 12; k++) { const ph = (k / 12) * 2 * Math.PI; sp.push(projM1(add3(ev.stem.top, add3(mul3(ev.stem.axis, t), add3(mul3(ev.stem.wDir, Math.cos(ph) * sec.w / 2), mul3(ev.stem.dDir, Math.sin(ph) * sec.d / 2)))))); } }
  fillHull(c, sp, 'rgba(190,200,210,0.75)');
  const T = projM1(ev.stem.top), H = projM1(ev.neck.head), Hp = proj(add3(ev.neck.head, sh));
  c.strokeStyle = 'rgba(230,236,242,0.95)'; c.lineWidth = 2.5 * dpr; c.beginPath(); c.moveTo(...T); c.lineTo(...H); c.stroke();
  c.beginPath(); c.arc(H[0], H[1], 3 * dpr, 0, 2 * Math.PI); c.fillStyle = '#fff'; c.fill();
  c.beginPath(); c.moveTo(...H); c.lineTo(...Hp); c.setLineDash([3 * dpr, 3 * dpr]); c.strokeStyle = '#ffd54a'; c.lineWidth = 1.5 * dpr; c.stroke(); c.setLineDash([]);
  // arch
  const x = xrPlan(st.xr.pts, st.xr.mmPerPx, { ...xrDefaults(st.plan.system) });
  if (x.arch) { const ci = x.arch.circle, cc = P(ci.c), r = ci.r * (P([1, 0])[0] - P([0, 0])[0]); c.beginPath(); c.arc(cc[0], cc[1], r, 0, 2 * Math.PI); c.setLineDash([6 * dpr, 4 * dpr]); c.strokeStyle = '#ff9bd2'; c.lineWidth = 1.5 * dpr; c.stroke(); c.setLineDash([]); }
}
const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mul3 = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
function fillHull(c, pts, color) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (hi.length >= 2 && cr(hi[hi.length - 2], hi[hi.length - 1], q) <= 0) hi.pop(); hi.push(q); }
  const h = lo.slice(0, -1).concat(hi.slice(0, -1));
  if (h.length < 3) return;
  c.beginPath(); c.moveTo(...h[0]); for (const q of h.slice(1)) c.lineTo(...q); c.closePath(); c.fillStyle = color; c.fill();
}

// ───────────────────────── X-ray mode ─────────────────────────
function startXray(img) {
  enterApp();
  st.mode = 'xray';
  $('#btn-pdf').disabled = $('#btn-json').disabled = false;
  st.a = null; st.ev = null;
  const settings = { ...xrDefaults('touch') };
  const mm = img.mmPerPx ? img.mmPerPx / (img.spacingKind === 'imager' ? settings.magnification : 1) : null;
  st.xr = { img, mmPerPx: mm, pts: {}, settings, calib: null, fromCT: false };
  if (st.pendingPlan && st.pendingPlan.xr) { loadXrPlan(st.pendingPlan.xr); st.pendingPlan = null; }
  $('#case-title').textContent = `X-ray${/^[LR]$/.test(img.laterality || '') ? ` · ${img.laterality === 'L' ? 'left' : img.laterality === 'R' ? 'right' : img.laterality}` : ''}${img.view ? ` · ${img.view}` : ''}`;
  for (const b of document.querySelectorAll('.vbtn')) b.hidden = b.dataset.view !== 'xray';
  setView('xray');
  img2d.setImage(img);
  // calibration points are optional: an image without pixel spacing can also be scaled from the M2 length
  img2d.defs = [{ key: 'cal1', label: 'Calibration: first end of a known length', short: 'cal', color: '#4ecb8f', optional: true }, { key: 'cal2', label: 'Calibration: second end', short: 'cal', color: '#4ecb8f', optional: true }, ...XR_LANDMARKS];
  img2d.points = st.xr.pts;
  img2d.history = []; img2d.last = null; img2d.focus = null;
  img2d.advance();
  img2d.overlay = drawXrOverlay;
  img2d.handles = xrHandles; img2d.onHandle = xrDragImplant; img2d.onUndo = xrUndo; img2d.onRemember = xrRemember;
  let queued = 0;
  img2d.onChange = (final, key, placed) => {
    if (final && key) xrAfterEdit(key, placed);
    if (final) renderPanel(); else if (!queued) queued = requestAnimationFrame(() => { queued = 0; renderPanel(); });
  };
  xrMarks();
  renderPanel(); renderTools();
}

/** A saved X-ray plan. Plans from before 2026-12-23 have no PAST edges and no stem shift: they open as they were (cup on the distal surface). */
function loadXrPlan(d) { const x = st.xr; Object.assign(x, d, { settings: { ...xrDefaults((d.settings && d.settings.system) || 'touch'), ...(d.settings ? { autoNeck: false, lengthAuto: false, ...d.settings } : {}) }, check: null, checked: d.checked || (d.pts && !d.pts.pastR ? [...XR_AUTO_KEYS] : []) }); }

/** Points found automatically and not yet confirmed are drawn hollow. */
const xrUnchecked = () => { const x = st.xr; return (x.auto || []).filter((k) => x.pts[k] && !(x.checked || []).includes(k)); };
function xrMarks() { img2d.auto = new Set(st.xr.fromCT ? [] : xrUnchecked()); const c = XR_CHECKS[st.xr.check]; img2d.focus = c ? new Set(c.keys) : null; img2d.draw(); xrHint(); }

// The guided check of the automatic points, in the order they matter for the plan.
const XR_CHECKS = [
  { keys: ['pastR', 'pastU'], title: 'Scaphotrapezial surface (PAST)', text: 'The orange line must lie on the proximal surface of the trapezium, facing the scaphoid. The cup is set parallel to it, so its direction matters most.' },
  { keys: ['dastR', 'dastU'], title: 'Distal surface of the trapezium', text: 'The two yellow points mark the radial and ulnar edges of the surface facing the metacarpal. They set where the cup sits and how deep, not its tilt. Leave osteophytes out.' },
  { keys: ['canalP', 'canalD', 'canalR', 'canalU'], title: 'Metacarpal canal', text: 'The dashed line must run down the middle of the dark canal. The two wall points sit on the inner borders of the cortex at the narrowest level: they choose the stem size.' },
];
function xrCheck(i) {
  const x = st.xr;
  if (i != null && i > 0 && x.check != null) { x.checked = [...new Set([...(x.checked || []), ...XR_CHECKS[Math.min(i, XR_CHECKS.length) - 1].keys, ...(i === 1 ? ['stt'] : [])])]; }
  x.check = i != null && i < XR_CHECKS.length ? i : null;
  img2d.active = null;
  if (x.check != null) { xrZoom(XR_CHECKS[x.check].keys, 14); xrNextMissing(); }
  else if (i != null) xrZoom(null, 8);
  xrMarks(); renderPanel();
}
/** During the check: the next point of this step that was not found has to be placed by hand. */
function xrNextMissing() { const c = XR_CHECKS[st.xr.check]; if (c) img2d.active = c.keys.find((k) => !st.xr.pts[k] && !(XR_LANDMARKS.find((d) => d.key === k) || {}).optional) || null; }
/** Zoom to some landmarks (all of the thumb base by default) with a margin in mm. */
function xrZoom(keys, padMm) {
  const x = st.xr, all = ['m1head', 'm1base', ...XR_AUTO_KEYS], ps = (keys || all).map((k) => x.pts[k]).filter(Boolean), r = keys ? null : xrResult();
  if (r && r.ok) ps.push(r.shapes.stemLine[1]); // the stem tip and its handle too
  if (ps.length < 2) { if (keys) xrZoom(null, 8); else img2d.fit(); return; }
  const L = Math.hypot(...[0, 1].map((k) => (x.pts.m1head && x.pts.m1base ? x.pts.m1head[k] - x.pts.m1base[k] : 0))), mm = x.mmPerPx || M1_ASSIST_LEN_MM / Math.max(1, L), m = padMm / mm;
  img2d.fit([Math.min(...ps.map((p) => p[0])) - m, Math.min(...ps.map((p) => p[1])) - m, Math.max(...ps.map((p) => p[0])) + m, Math.max(...ps.map((p) => p[1])) + m]);
}

/** The networks' own readings of the PAST disagree, or make no anatomical sense. */
const xrDoubt = () => { const n = st.xr.assist && st.xr.assist.info && st.xr.assist.info.net; return !!(n && n.uncertain) && (st.xr.auto || []).includes('pastR'); };
/** One line on the image that says what to do next. */
function xrHint() {
  const h = $('#xr-hud'), x = st.xr; if (!h) return;
  h.innerHTML = '';
  if (!x || x.fromCT || st.mode !== 'xray') return;
  const n = xrUnchecked().length, c = XR_CHECKS[x.check];
  const miss = c && img2d.active && !x.pts[img2d.active] ? XR_LANDMARKS.find((d) => d.key === img2d.active) : null;
  if (c) h.append(el('b', {}, `${x.check + 1} of ${XR_CHECKS.length} · ${c.title}`), el('div', {}, c.text), x.check === 0 && xrDoubt() ? el('div', { class: 'w bad' }, 'The computer is unsure of this line on this film. Judge it yourself, or use a true AP (Robert) view.') : '', miss ? el('div', { class: 'w warn' }, `Not found automatically. Click: ${miss.label}.`) : '', el('div', { class: 'row gap' }, el('button', { class: 'btn small primary', disabled: !!miss, onclick: () => xrCheck(x.check + 1) }, 'This is right'), el('span', { class: 'small muted' }, 'or drag a point to correct it'), el('span', { class: 'spacer' }), el('button', { class: 'btn small ghost', onclick: () => xrCheck(null) }, 'Stop')));
  else if (!x.pts.m1head) h.append(el('b', {}, 'Click the head of the thumb metacarpal'), el('div', {}, 'Its far end, at the MCP joint.'));
  else if (!x.pts.m1base) h.append(el('b', {}, 'Now click its base'), el('div', {}, 'The middle of the joint surface facing the trapezium. The rest is found automatically.'));
  else if (x.busy) h.append(el('b', {}, 'Finding the joint surfaces and the canal…'), el('div', {}, 'This takes a few seconds.'));
  else if (n) h.append(el('b', {}, `${n} automatic points to check`), el('div', { class: 'row gap' }, el('button', { class: 'btn small primary', onclick: () => xrCheck(0) }, 'Check them'), el('span', { class: 'small muted' }, 'three quick steps')));
}

// Undo covers the landmarks and the implant settings together.
function xrRemember() { const x = st.xr; img2d.history[img2d.history.length - 1] = JSON.stringify({ pts: x.pts, settings: x.settings, manual: x.manual, auto: x.auto, checked: x.checked, assist: x.assist }); }
function xrUndo() {
  const x = st.xr, h = img2d.history.pop();
  if (!h || !x || x.fromCT) { toast('Nothing to undo.', 'note'); return; }
  const was = JSON.parse(h);
  x.busy = 0; // a search still running belongs to the undone step
  Object.assign(x, { settings: was.settings, manual: was.manual, auto: was.auto, checked: was.checked, assist: was.assist });
  for (const k of Object.keys(x.pts)) delete x.pts[k];
  Object.assign(x.pts, was.pts);
  img2d.advance(); if (x.check != null) xrNextMissing(); xrMarks(); renderPanel(); renderTools();
}

/** The cup and the stem can be dragged on the film: along the joint line for the cup, across the canal for the stem, by its tip to turn it. */
function xrHandles() {
  const x = st.xr; if (!x || x.fromCT || x.check != null || img2d.active || x.hideImplant) return [];
  const r = xrResult(); if (!r.ok) return [];
  const [a, b] = r.shapes.stemLine;
  return [{ key: 'cup', p: r.shapes.cupMid, color: '#5fd7a0' }, { key: 'stem', p: [a[0] * 0.6 + b[0] * 0.4, a[1] * 0.6 + b[1] * 0.4], color: '#5fd7a0' }, { key: 'tip', p: b, color: '#5fd7d7' }];
}
let xrGrab = null;
function xrDragImplant(key, dx, dy, phase) {
  const x = st.xr, s = x.settings;
  if (phase === 'start') { img2d.remember(); xrGrab = { s: { ...s }, r: xrResult() }; return; }
  if (phase === 'end' || !xrGrab) { xrGrab = null; hud(null); renderPanel(); renderTools(); return; }
  const k = x.mmPerPx, { s: s0, r } = xrGrab, q = (v, st) => Math.round(v / st) * st, d = [dx * k, dy * k];
  const [c0, c1] = r.shapes.cupLine, [t0, t1] = r.shapes.stemLine, un = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  if (key === 'cup') { const e = un(c0, c1); s.cupShift = q((s0.cupShift || 0) + d[0] * e[0] + d[1] * e[1], 0.25); hud(`Cup moved ${sgn(s.cupShift, 2)} along the joint`); }
  const u = un(t0, t1), w = [-u[1], u[0]], side = d[0] * w[0] + d[1] * w[1];
  if (key === 'stem') { s.stemShift = q((s0.stemShift || 0) + side, 0.25); hud(`Stem moved ${sgn(s.stemShift, 2)} across the canal`); }
  if (key === 'tip') { s.stemTilt = q((s0.stemTilt || 0) + Math.atan2(side, Math.hypot(t1[0] - t0[0], t1[1] - t0[1]) * k) * 180 / Math.PI, 0.5); hud(`Stem turned ${fmt(s.stemTilt, 1)}°`); }
  img2d.draw();
}

// Landmark assistant: once both M1 points are down, the canal, DAST and STT points are found along the M1 axis.
// Points the user placed or moved by hand are kept; the others follow when an M1 point is moved.
const M1_ASSIST_LEN_MM = 45;
const M2_LEN_MM = 66; // mean adult second metacarpal length, for an anatomical scale estimate // assumed M1 length, used only to size the search when the image is not calibrated
function xrAfterEdit(key, placed) {
  const x = st.xr;
  if (x.fromCT) return;
  x.manual = x.manual || [];
  if (XR_AUTO_KEYS.includes(key)) { if (!x.manual.includes(key)) x.manual.push(key); x.auto = (x.auto || []).filter((k) => k !== key); if (x.check != null) xrNextMissing(); xrMarks(); return; }
  if ((key === 'm1head' || key === 'm1base') && x.pts.m1head && x.pts.m1base) { if (placed) x.zoomAfter = true; runXrAssist({ snap: placed }); }
  xrMarks(); renderTools();
}

// The landmarks are found in the worker, so the page stays responsive (a second on a computer, a few on a phone or a small board).
let xrSeq = 0, xrSent = null;
function runXrAssist({ snap = false, reset = false } = {}) {
  const x = st.xr, p = x.pts;
  if (!p.m1head || !p.m1base) { toast('Place the M1 head and base first.', 'bad'); return; }
  if (reset) { img2d.remember(); x.manual = []; }
  const mm = x.mmPerPx || M1_ASSIST_LEN_MM / Math.max(1, Math.hypot(p.m1head[0] - p.m1base[0], p.m1head[1] - p.m1base[1]));
  const image = xrSent === x.img ? null : { w: x.img.w, h: x.img.h, gray: x.img.gray.slice() }; xrSent = x.img;
  x.busy = ++xrSeq;
  worker.postMessage({ type: 'xrassist', seq: x.busy, image, pts: { m1head: [...p.m1head], m1base: [...p.m1base] }, mm, snap, keep: [...(x.manual || [])], inverted: x.inverted ?? null }, image ? [image.gray.buffer] : []);
  xrMarks(); renderPanel();
}

function onXrAssist(m) {
  const x = st.xr; if (!x || x.busy !== m.seq) return; // superseded by a later edit or another image
  x.busy = 0;
  if (m.error) x.assist = { warnings: [`Automatic landmarks failed (${m.error}): place them by hand.`], info: null };
  else {
    const mine = new Set(x.manual || []), pts = Object.fromEntries(Object.entries(m.result.pts).filter(([k]) => !mine.has(k))); // points placed meanwhile stay
    Object.assign(x.pts, pts);
    x.auto = Object.keys(pts).filter((k) => XR_AUTO_KEYS.includes(k)); x.checked = []; x.check = null;
    x.assist = { warnings: m.result.warnings, info: m.result.info };
    img2d.advance();
  }
  if (x.zoomAfter) { x.zoomAfter = false; xrZoom(null, 8); }
  xrMarks(); renderPanel(); renderTools();
}

function xrResult() {
  const x = st.xr;
  if (x.calib && x.pts.cal1 && x.pts.cal2) { const dpx = Math.hypot(x.pts.cal1[0] - x.pts.cal2[0], x.pts.cal1[1] - x.pts.cal2[1]); if (dpx > 5) { x.mmPerPx = x.calib / dpx; x.scaleEst = null; } }
  return xrPlan(x.pts, x.mmPerPx, x.settings);
}

function drawXrOverlay(c, P, dpr) {
  const r = st.xr && xrResult(), hide = st.xr && st.xr.hideImplant;
  if (!r) return;
  const poly = (pts, fill, stroke) => { c.beginPath(); pts.forEach((p, i) => (i ? c.lineTo(...P(p)) : c.moveTo(...P(p)))); c.closePath(); if (fill) { c.fillStyle = fill; c.fill(); } if (stroke) { c.strokeStyle = stroke; c.lineWidth = 1.5 * dpr; c.stroke(); } };
  const line = (a, b, col, w = 1.5, dash = null) => { c.beginPath(); c.moveTo(...P(a)); c.lineTo(...P(b)); c.strokeStyle = col; c.lineWidth = w * dpr; if (dash) c.setLineDash(dash.map((x) => x * dpr)); c.stroke(); c.setLineDash([]); };
  if (!r.ok) return;
  const s = r.shapes, chk = st.xr.check;
  line(s.dastLine[0], s.dastLine[1], 'rgba(240,194,122,0.9)', chk === 1 ? 2 : 1, chk === 1 ? null : [4, 3]);
  if (s.pastLine) line(s.pastLine[0], s.pastLine[1], '#ff9f43', 2);
  line(s.stemLine[0], s.stemLine[1], 'rgba(95,215,215,0.9)', 1, [5, 4]);
  if (hide || chk != null) return; // the films alone, or while the points are checked
  line(s.axis[0], s.axis[1], 'rgba(127,180,255,0.5)', 1, [2, 4]);
  line(s.cut[0], s.cut[1], '#ff8a65', 2);
  line(s.cupLine[0], s.cupLine[1], '#5fd7a0', 1.5);
  poly(s.cup, 'rgba(220,230,240,0.55)', '#e6edf3');
  poly(s.stem, 'rgba(190,200,210,0.45)', '#cfd8e0');
  line(s.neck[0], s.neck[1], '#e6edf3', 3);
  const hp = P(s.head); c.beginPath(); c.arc(hp[0], hp[1], 3.5 * dpr, 0, 2 * Math.PI); c.fillStyle = '#fff'; c.fill();
  const cp = P(s.centre); c.beginPath(); c.arc(cp[0], cp[1], 4 * dpr, 0, 2 * Math.PI); c.strokeStyle = '#ff5252'; c.lineWidth = 2 * dpr; c.stroke();
  line(s.head, s.headPost, '#ffd54a', 1.5, [3, 3]);
  if (r.arch) { const cc = P(r.arch.circle.c), rr = r.arch.circle.r * (P([1, 0])[0] - P([0, 0])[0]); c.beginPath(); c.arc(cc[0], cc[1], rr, 0, 2 * Math.PI); c.setLineDash([6 * dpr, 4 * dpr]); c.strokeStyle = '#ff9bd2'; c.lineWidth = 1.5 * dpr; c.stroke(); c.setLineDash([]); }
}

function renderXrayPanel(P) {
  const x = st.xr, r = xrResult(), sysKey = x.settings.system, sys = SYSTEMS[sysKey];
  const upd = (fn) => { fn(); img2d.draw(); renderPanel(); };
  // calibration
  const calib = el('details', { class: 'card fold', open: !x.mmPerPx || !!x.openCal, ontoggle: (e) => { x.openCal = e.target.open; } }, el('summary', {}, el('h3', {}, 'Calibration'), el('span', { class: 'small muted' }, x.mmPerPx ? `${x.mmPerPx.toFixed(3)} mm per pixel${x.scaleEst ? ' (estimated)' : ''}` : 'needed')),
    el('p', { class: 'small' }, x.mmPerPx ? `${x.mmPerPx.toFixed(4)} mm per pixel ${x.calib ? '(from your known length)' : x.img.spacingKind === 'imager' ? `(detector spacing ÷ magnification ${x.settings.magnification})` : x.img.spacingKind === 'pixel' ? '(DICOM pixel spacing)' : ''}` : 'Not calibrated: place the two calibration points on an object of known size (marker ball, ruler) and enter its length.'),
    el('div', { class: 'grid2' },
      field('Known length (mm)', num(x.calib || 0, 0.5, (v) => upd(() => { x.calib = v > 0 ? v : null; }))),
      x.img.spacingKind === 'imager' ? field('Magnification', num(x.settings.magnification, 0.01, (v) => upd(() => { x.settings.magnification = v; x.mmPerPx = x.img.mmPerPx / v; }))) : el('span')),
    !x.img.mmPerPx && !x.calib ? el('div', { class: 'assist' },
      el('p', { class: 'small muted' }, 'No ruler or marker? Estimate the scale from the second metacarpal (place M2 base and head): an adult M2 is about 66 mm long (SD ≈ 4 mm), so the estimate is within about ±7%. A post-operative film can instead be calibrated on the cup rim with the known cup diameter.'),
      el('button', { class: 'btn small', disabled: !(x.pts.m2base && x.pts.m2head), onclick: () => upd(() => { const d = Math.hypot(x.pts.m2head[0] - x.pts.m2base[0], x.pts.m2head[1] - x.pts.m2base[1]); if (d > 5) { x.mmPerPx = M2_LEN_MM / d; x.scaleEst = 'm2'; } }) }, `Estimate from M2 (${M2_LEN_MM} mm)`),
      x.scaleEst === 'm2' ? el('div', { class: 'w warn' }, `Scale estimated from an assumed M2 length of ${M2_LEN_MM} mm: sizes and lengths are approximate (±7%).`) : null) : null);
  // landmarks
  const need = !!img2d.active || !r.ok, steps = el('details', { class: 'fold', open: need || !!x.openPts, ontoggle: (e) => { if (!need) x.openPts = e.target.open; } }, el('summary', {}, el('span', { class: 'small' }, `All points (${Object.keys(x.pts).filter((k) => !k.startsWith('cal')).length} placed)`)), el('div', { class: 'steps' }, img2d.defs.map((d) => el('button', { class: `${x.pts[d.key] ? 'done' : ''} ${img2d.active === d.key ? 'on' : ''}`, onclick: () => { img2d.active = img2d.active === d.key ? null : d.key; img2d.last = x.pts[d.key] ? d.key : img2d.last; img2d.draw(); renderPanel(); } }, `${d.label}${d.optional ? ' (optional)' : ''}${xrUnchecked().includes(d.key) ? ' · auto, check' : ''}`))));
  const asst = !x.fromCT && x.pts.m1head && x.pts.m1base ? el('div', { class: 'assist' },
    el('div', { class: 'row' },
      el('button', { class: 'btn small', disabled: !!x.busy, onclick: () => runXrAssist({ reset: true }) }, 'Find the points again'),
      el('label', { class: 'small' }, el('input', { type: 'checkbox', checked: !!(x.assist && x.assist.info && x.assist.info.inverted), onchange: (e) => { x.inverted = e.target.checked; runXrAssist(); } }), ' bone is dark (inverted image)')),
    x.assist && x.assist.warnings.length ? el('div', { class: 'warnings' }, x.assist.warnings.map((w) => el('div', { class: 'w warn' }, w))) : null,
    xrUnchecked().length ? el('div', { class: 'w note' }, `${xrUnchecked().length} points were found automatically (hollow on the image) and are not checked yet. `, el('button', { class: 'btn small', onclick: () => xrCheck(0) }, 'Check them')) : el('p', { class: 'small muted' }, 'All automatic points checked or placed by hand.'),
    el('p', { class: 'small muted' }, 'Drag a point to move it; the arrow keys nudge the last one. A point you move stays where you put it. Ctrl+Z undoes.')) : null;
  const cards = {}; // shown in this order: what to do, what comes out, the implant, the scale
  if (!x.mmPerPx) P.append(calib);
  cards.pts = (el('div', { class: 'card' }, el('h3', {}, 'Landmarks', el('span', { class: 'spacer' }), el('button', { class: 'btn small ghost', onclick: () => { img2d.remember(); for (const k of Object.keys(x.pts)) delete x.pts[k]; x.manual = []; x.auto = []; x.checked = []; x.check = null; x.assist = null; x.busy = 0; img2d.advance(); xrMarks(); renderPanel(); } }, 'Clear')), el('p', { class: 'small muted' }, img2d.active ? `Click: ${img2d.defs.find((d) => d.key === img2d.active).label}` : 'All required landmarks placed. Click a step to re-place it, or drag points.'), asst, steps));
  // implant
  const s = x.settings;
  cards.implant = (el('div', { class: 'card' }, el('h3', {}, 'Implant'),
    field('System', select(Object.values(SYSTEMS).map((q) => ({ value: q.key, label: `${q.name} — ${q.maker}` })), sysKey, (v) => upd(() => { Object.assign(s, xrDefaults(v), { magnification: s.magnification, lengthTarget: s.lengthTarget, lengthAuto: s.lengthAuto }); }))),
    el('div', { class: 'grid2' },
      field('Cup', select(sys.cups.map((c) => ({ value: c.id, label: `${c.shape} Ø${val(c.d)}` })), s.cup, (v) => upd(() => { const was = cupProudDefault(cupOf(sys, s.cup)); s.cup = v; if ((s.cupProud ?? was) === was) s.cupProud = cupProudDefault(cupOf(sys, v)); }))),
      field('Stem', select([{ value: 'auto', label: `auto${r.ok && s.autoStem ? ` (${r.ids.stem})` : ''}` }, ...sys.stems.map((q) => ({ value: q.id, label: `${q.id} · ${val(q.length)} mm` }))], s.autoStem ? 'auto' : s.stem, (v) => upd(() => { s.autoStem = v === 'auto'; if (v !== 'auto') s.stem = v; }))),
      field('Neck', select([{ value: 'auto', label: `auto${r.ok && s.autoNeck ? ` (${r.ids.neck})` : ''}` }, ...sys.necks.map((n) => ({ value: n.id, label: n.label }))], s.autoNeck ? 'auto' : s.neck, (v) => upd(() => { s.autoNeck = v === 'auto'; if (v !== 'auto') s.neck = v; }))),
      field('Neck offset seen in this view (°)', num(s.neckInView, 15, (v) => upd(() => { s.neckInView = v; }))),
      field('M1 resection from base (mm)', num(s.cutMm, 0.5, (v) => upd(() => { s.cutMm = v; }))),
      field('Trapezial resection below the surface (mm)', num(s.cupDepth, 0.5, (v) => upd(() => { s.cupDepth = v; }))),
      field('Cup proud above the cut (mm)', num(s.cupProud ?? 0, 0.25, (v) => upd(() => { s.cupProud = v; }))),
      field('Stem proud above the M1 cut (mm)', num(s.stemProud ?? 0, 0.25, (v) => upd(() => { s.stemProud = v; }))),
      field('Cup tilt from parallel to the PAST (°)', num(s.cupTilt, 1, (v) => upd(() => { s.cupTilt = v; }))),
      field('Cup shift along the joint (mm)', num(s.cupShift || 0, 0.5, (v) => upd(() => { s.cupShift = v; }))),
      field('Stem shift across the canal (mm)', num(s.stemShift || 0, 0.25, (v) => upd(() => { s.stemShift = v; }))),
      field('Stem tilt from the canal axis (°)', num(s.stemTilt || 0, 0.5, (v) => upd(() => { s.stemTilt = v; }))),
      field('Target lengthening (mm)', num(r.ok ? r.target : s.lengthTarget, 0.5, (v) => upd(() => { s.lengthTarget = v; s.lengthAuto = false; })))),
    s.cupTilt || s.cupShift || s.stemShift || s.stemTilt ? el('button', { class: 'btn small', onclick: () => { img2d.remember(); upd(() => { s.cupTilt = s.cupShift = s.stemShift = s.stemTilt = 0; }); } }, 'Back to automatic position') : el('p', { class: 'small muted' }, 'Drag the green squares on the image to move the cup or stem, the blue one to turn the stem.'),
    r.stemFits && r.stemFits.length ? el('table', { class: 'fits' }, el('tr', {}, el('th', {}, 'stem'), ...r.stemFits.map((f) => el('th', {}, f.id))), el('tr', {}, el('td', {}, 'canal fill'), ...r.stemFits.map((f) => el('td', { class: f.fill > 1 ? 'bad' : f.fill <= XR_FILL_MAX ? 'ok' : '' }, Number.isFinite(f.fill) ? `${Math.round(100 * f.fill)}%` : '—')))) : null,
    el('p', { class: 'src' }, `${sys.srcNote} Neck offset: a 15° neck turned toward the palm is seen almost end-on on an AP view (0°) and fully on a lateral view (±90° → ±15°).`)));
  if (r.ok) {
    const L = r.mm.lengthening, tgt = r.target;
    cards.result = (el('div', { class: 'card' }, el('h3', {}, 'Result'),
      xrUnchecked().length ? el('div', { class: 'w note' }, 'Provisional: the automatic points have not been checked yet.') : null,
      el('div', { class: 'kv' },
        el('span', { class: 'k' }, r.cupRef === 'PAST' ? 'Cup angle to the PAST (0° = parallel)' : 'Cup reference'), el('span', { class: `v ${r.cupRef !== 'PAST' ? 'warn' : r.deg.cupPast > 10 ? 'bad' : r.deg.cupPast > 5 ? 'warn' : 'good'}` }, r.cupRef === 'PAST' ? fmt(r.deg.cupPast, 0, '°') : 'distal surface'),
        el('span', { class: 'k' }, 'Stem from the middle of the canal (isthmus)'), el('span', { class: `v ${r.mm.stemOff == null ? '' : r.mm.stemOff > 1.5 ? 'bad' : r.mm.stemOff > 1 ? 'warn' : 'good'}` }, r.mm.stemOff == null ? '—' : fmt(r.mm.stemOff, 1, ' mm')),
        el('span', { class: 'k' }, 'Lengthening'), el('span', { class: `v ${L > tgt + 2 ? 'bad' : L > tgt + 1 || L < tgt - 2 ? 'warn' : 'good'}` }, sgn(L)),
        el('span', { class: 'k' }, 'Lateral translation of M1'), el('span', { class: 'v' }, fmt(r.mm.lateral, 1, ' mm')),
        r.deg.pastDast != null ? [el('span', { class: 'k' }, 'Distal surface against the PAST'), el('span', { class: `v ${r.deg.pastDast > 35 ? 'warn' : ''}` }, fmt(r.deg.pastDast, 0, '°'))] : null,
        el('span', { class: 'k' }, 'Trapezium height (DAST–PAST)'), el('span', { class: 'v' }, fmt(r.mm.trapHeight, 1, ' mm')),
        el('span', { class: 'k' }, 'Trapezium under the cup pole'), el('span', { class: `v ${r.mm.poleToStt < 2 ? 'bad' : ''}` }, fmt(r.mm.poleToStt, 1, ' mm')),
        el('span', { class: 'k' }, 'M1 length (base–head)'), el('span', { class: 'v' }, fmt(r.mm.m1Length, 1, ' mm')),
        el('span', { class: 'k' }, 'Ledoux M1/M2 ratio (pre → post)'), el('span', { class: 'v' }, r.ledoux ? `${r.ledoux.ratio.toFixed(2)} → ${r.ledoux.ratioPost.toFixed(2)}` : '—'),
        el('span', { class: 'k' }, 'M1–M2 arch: M1 shortening'), el('span', { class: 'v' }, r.arch && Number.isFinite(r.arch.deficitMm) ? sgn(r.arch.deficitMm) : '—')),
      r.arch && Number.isFinite(r.arch.deficitMm)
        ? s.lengthAuto ? el('p', { class: 'small muted' }, `Target ${sgn(tgt)}: from the arch, never more than ${PLAN_RULES.archTargetMaxMm} mm because healthy thumbs differ by about ±3 mm.`) : el('button', { class: 'btn small', onclick: () => upd(() => { s.lengthAuto = true; }) }, 'Use the arch as target')
        : s.lengthAuto ? el('p', { class: 'small muted' }, 'Target 0 (same length). To make up for length lost to wear, place the four optional arch points: the target and the neck follow.') : null,
      el('div', { class: 'warnings' }, r.warnings.map((w) => el('div', { class: 'w bad' }, w)))));
  } else if (r.missing && r.missing.length) cards.result = (el('div', { class: 'w note' }, `Place: ${r.missing.map((k) => (XR_LANDMARKS.find((d) => d.key === k) || {}).short || k).join(', ')}`));
  else if (!x.mmPerPx) P.append(el('div', { class: 'w bad' }, 'The image has no pixel size: calibrate it (two points on a known length, or the M2 estimate) to see the plan.'));
  for (const k of ['pts', 'result', 'implant']) if (cards[k]) P.append(cards[k]);
  if (x.mmPerPx) P.append(calib);
}

// ───────────────────────── save / load / report ─────────────────────────
$('#btn-json').addEventListener('click', () => {
  const data = { app: 'cmc-planner', v: 1, savedAt: new Date().toISOString(), mode: st.mode };
  if (st.mode === 'ct') Object.assign(data, { plan: st.plan, functional: st.functional, fingerprint: fingerprint(), apView: st.apView, xrPts: st.xr && st.xr.fromCT ? st.xr.pts : undefined, options: { fusion: !!(st.a && st.a.fusion), removeMetal: !!(st.a && st.a.metal && st.a.metal.removed) } });
  if (st.mode === 'xray') data.xr = { pts: st.xr.pts, settings: st.xr.settings, mmPerPx: st.xr.mmPerPx, calib: st.xr.calib, scaleEst: st.xr.scaleEst, manual: st.xr.manual, auto: st.xr.auto, checked: st.xr.checked };
  download(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }), `cmc-plan-${new Date().toISOString().slice(0, 10)}.json`);
});

function fingerprint() { return st.a && st.a.ok ? { m1LengthMm: +st.a.M1.length.toFixed(1), voxel: st.a.voxel, side: st.a.side } : null; }

async function loadPlanFile(f) {
  try {
    const data = JSON.parse(await f.text());
    if (data.app !== 'cmc-planner') throw new Error('Not a CMC Planner file.');
    if (st.mode === 'ct' && data.plan) {
      const fp = fingerprint();
      if (data.fingerprint && fp && Math.abs(data.fingerprint.m1LengthMm - fp.m1LengthMm) > 2) toast('This plan was made on a different scan (M1 length differs); positions may not match.', 'bad');
      st.plan = data.plan; if (data.functional) st.functional = data.functional; st.rom = null;
      if (data.plan.fusion && st.a.fusion) worker.postMessage({ type: 'osteotomy', ost: data.plan.fusion, plan: data.plan }); // re-cut where it was saved
      if (data.apView) { st.apView = data.apView; st.pendingXrPts = data.xrPts || null; worker.postMessage({ type: 'apview', view: data.apView }); }
      renderPanel(); requestEval();
    } else if (st.mode === 'xray' && data.xr) { loadXrPlan(data.xr); img2d.points = st.xr.pts; img2d.advance(); xrMarks(); renderPanel(); renderTools(); }
    else {
      // a fusion plan: the same options are needed to rebuild the pieces
      if (data.options) { $('#opt-fusion').checked = !!data.options.fusion; $('#opt-metal').checked = !!data.options.removeMetal; }
      st.pendingPlan = data; showError(''); progress(0, `Plan loaded (${data.mode === 'xray' ? 'X-ray' : 'CT'}). Now open the same ${data.mode === 'xray' ? 'radiograph' : 'CT'}; the plan will be applied.`); $('#bar').style.width = '0'; }
  } catch (e) { (st.mode ? toast : showError)(`Could not read the plan: ${e.message}`, 'bad'); }
}

function download(blob, name) {
  const a = el('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

$('#btn-pdf').addEventListener('click', async () => {
  try { download(await buildReport(), `cmc-plan-${new Date().toISOString().slice(0, 10)}.pdf`); } catch (e) { console.error(e); toast(`PDF failed: ${e.message}`, 'bad'); }
});

async function buildReport() {
  const doc = new PdfDoc();
  doc.heading('Thumb CMC arthroplasty plan', 18);
  doc.para(`Generated ${new Date().toLocaleString()} by CMC Planner (in-browser, offline). Planning aid only — not a medical device; verify against the images and the manufacturer's templates.`, { size: 9, color: [0.4, 0.4, 0.45] });
  if (st.mode === 'ct' && st.ev) {
    const ev = st.ev, plan = st.plan, sys = SYSTEMS[plan.system];
    const cup = cupOf(sys, plan.cup.id), stem = stemOf(sys, plan.stem.id), neck = sys.necks.find((n) => n.id === plan.neck.id);
    doc.para(`Source: CT${st.a.series && st.a.series.label ? ` (${st.a.series.label})` : ''}. ${st.a.side === 'L' ? 'Left' : st.a.side === 'R' ? 'Right' : ''} thumb.`, { size: 10 });
    const F = st.a.fusion, o = plan.fusion;
    if (F && o) {
      doc.heading('CMC1 fusion takedown', 13);
      const A = ostAxes(o), d = F.def.n;
      const lvl = dot3(o.p.map((x, i) => x - F.def.p[i]), d);
      const deg = (x) => (Math.asin(Math.max(-1, Math.min(1, x))) * 180) / Math.PI;
      const fromSq = (Math.acos(Math.max(-1, Math.min(1, dot3(o.n, d)))) * 180) / Math.PI;
      const m = st.a.metal || {};
      doc.table([
        ['Osteotomy 1 (trapezium side)', `${fmt(fromSq, 0)}° from square to the M1: ${tiltWords(deg(dot3(o.n, A.u) - dot3(d, A.u)), 'radial', 'ulnar')}, ${tiltWords(deg(dot3(o.n, A.v) - dot3(d, A.v)), 'palmar', 'dorsal')}`],
        ['  at the cortex, from the MP joint', ev.cutGuide && ev.cutGuide.ost1 ? ['dorsal', 'palmar', 'radial', 'ulnar'].map((k2) => `${k2} ${fmt(ev.cutGuide.ost1[k2], 0)}`).join(' · ') + ' mm' : '—'],
        ['  level vs the old joint line', `${sgn(lvl, 1)}${o.pastW ? ` · turned ${Math.round(o.pastW * 100)}% toward the PAST` : ''}`],
        ['Osteotomy 2 (M1 side)', `square to the shaft; M1 left ${ev.cutGuide ? fmt(ev.cutGuide.m1LeftMm, 1) : '—'} mm from the MP joint`],
        o.gap ? ['Wafer of fusion mass', `${o.gap} mm (${Math.round(F.waferMm3)} mm³)`] : null,
        ['Trapezium left (PAST to cut)', `${fmt(F.trapHeightMm, 1)} mm`],
        ['M1 piece before the squaring cut', `${fmt(F.m1LengthMm, 1)} mm`],
        ['Hardware in the scan', m.mm3 > 5 ? `${Math.round(m.mm3)} mm³${m.removed ? `; halo ${Math.round(m.haloMm3)} mm³ cut away` : '; not removed'}` : 'none seen'],
        ev.hardware && (ev.hardware.cupPct >= 2 || ev.hardware.stemPct >= 2) ? ['Old screw tracks within 1 mm', `${fmt(ev.hardware.cupPct, 0)}% of the cup bed · ${fmt(ev.hardware.stemPct, 0)}% of the stem`, ev.hardware.cupPct >= 2 ? 'warn' : null] : null,
      ].filter(Boolean));
      doc.para('The fused block is split through the old joint; the trapezium cut is turned toward the proximal trapezial surface so the cup sits close to parallel with it, and the M1 piece is squared to its shaft. Lengths and the lengthening below are measured against the fused thumb.', { size: 9, color: [0.35, 0.35, 0.4] });
    }
    doc.heading('Implant', 13);
    doc.table([
      ['System', `${sys.name} (${sys.maker})`],
      ['Cup', `${cup.shape} ${val(cup.d)} mm (height ${val(cup.h)} mm) ${cup.ref || ''}`],
      ['Stem', `size ${stem.id} (length ${val(stem.length)} mm${stem.length.prov !== 'published' ? ', ' + stem.length.prov : ''})`],
      ['Neck', `${neck.label}, offset rotation ${plan.neck.rot || 0}°`],
      ['M1 resection', `${plan.m1Cut.t.toFixed(1)} mm from the base, perpendicular to the M1 axis; volar beak cut ${plan.beak && plan.beak.on === false ? 'no' : 'yes'}`],
      ['Cup tilt', ev.cupInc ? `${fmt(ev.cupInc.ru, 0)}° radial, ${fmt(ev.cupInc.dp, 0)}° dorsal (vs ${ev.cupInc.ref})` : '—'],
      ['Cup shift', `${plan.cup.shiftR} mm radial, ${plan.cup.shiftP} mm palmar`],
      ['Trapezial resection', `${plan.cup.depth} mm below the reference surface; cup rim ${plan.cup.proud ?? 0} mm proud of the cut`],
      ['Stem seating', (() => { const ps = plan.stem || {}, adj = [ps.offR && `${ps.offR} mm radial`, ps.offP && `${ps.offP} mm palmar`, ps.tiltR && `tip ${ps.tiltR}° radial`, ps.tiltP && `tip ${ps.tiltP}° palmar`, ps.rot && `rotated ${ps.rot}°`].filter(Boolean); return `${ps.proud || 0} mm proud of the M1 cut; ${adj.length ? `moved from the canal axis: ${adj.join(', ')}` : 'centred on the fitted canal axis'}`; })()],
    ]);
    doc.heading('Length and checks', 13);
    const L = ev.length.lengtheningMm, t = plan.lengthTarget || 0;
    doc.table([
      ['Lengthening of the thumb column', sgn(L), L > t + 2 ? 'bad' : L > t + 1 ? 'warn' : null],
      ['Target lengthening', sgn(t)],
      ['Lateral translation (reduction)', fmt(ev.length.lateralMm, 1, ' mm')],
      ['Cup inside the trapezium', fmt(100 - ev.cupCover.outsidePct, 0, '%'), ev.cupCover.outsidePct > 5 ? 'bad' : null],
      ['Cup centre to distal-surface centre', fmt(ev.cupToDastMm, 1, ' mm')],
      [ev.poleToSttAlongAxis ? 'Trapezium beyond the cup pole (cup axis)' : 'Trapezium under the cup pole (to STT)', fmt(ev.poleToSttMm, 1, ' mm'), ev.poleToSttMm < 2 ? 'bad' : null],
      ['Stem canal fill', ev.stemFill ? fmt(100 * ev.stemFill.fill, 0, '%') : '—'],
      ...(st.rom ? [['Functional envelope free of impingement', fmt(st.rom.envelopeFreePct, 0, '%'), st.rom.envelopeFreePct < 70 ? 'bad' : st.rom.envelopeFreePct < 90 ? 'warn' : null]] : []),
    ]);
    { // bone quality screen
      const q = st.a.boneQuality;
      if (q && q.level) {
        doc.heading('Bone quality (CT screen)', 12);
        if (q.level !== 'ok') doc.para(`${q.level === 'osteoporosis' ? 'OSTEOPOROSIS LIKELY' : 'Osteopenia possible'}: ${q.reasons.join('; ')}. Opportunistic screen (HU depend on scanner and kernel); consider DXA.`, { size: 9.5, color: q.level === 'osteoporosis' ? [0.75, 0.05, 0.05] : [0.6, 0.4, 0.0] });
        doc.para(`Capitate cancellous ${q.capitateHU != null ? Math.round(q.capitateHU) + ' HU' : 'n/a'} (osteoporosis < 307, Johnson 2016) · trapezium ${q.trapeziumHU != null ? Math.round(q.trapeziumHU) + ' HU' : 'n/a'} · M2 cortex ${q.m2 ? Math.round(100 * q.m2.mcp) + '%' : 'n/a'} (osteopenia < 60%, osteoporosis < 50%, Schreiber 2017)`, { size: 9 });
      }
    }
    if (ev.warnings.length || ev.notes.length) { doc.heading('Warnings', 12); for (const w of ev.warnings) doc.para(`• ${w}`, { size: 9.5, color: [0.6, 0.1, 0.1] }); for (const w of ev.notes) doc.para(`• ${w}`, { size: 9.5 }); }
    const was = st.view;
    if (st.view === 'xray') setView('plan');
    viewer.setMode('plan'); viewer.setM1Matrix(null); viewer.setContacts(null);
    const iso0 = viewer.isolate;
    viewer.setIsolate(null, false);
    viewer.frameView('palmar', 150); await frame();
    const a = viewer.snapshot(900, 800);
    viewer.frameView('radial', 150); await frame();
    const b = viewer.snapshot(900, 800);
    let fa = null, fb = null;
    if (st.a.fusion && plan.fusion) {
      // the fused bones with the old hardware and the osteotomy plane, as found at surgery
      viewer.setIsolate('osteotomy', false); await frame();
      viewer.frameView('palmar', 150); await frame(); fa = viewer.snapshot(900, 800);
      viewer.frameView('radial', 150); await frame(); fb = viewer.snapshot(900, 800);
      viewer.setIsolate(null, false);
    }
    viewer.setIsolate(iso0, false);
    viewer.frameView('palmar');
    doc.page();
    if (fa) { doc.heading('Fused thumb with the osteotomy and the old hardware', 13); doc.images2(fa, fb, { captionA: 'Palmar view', captionB: 'Radial view' }); }
    doc.heading('3D plan', 13);
    doc.images2(a, b, { captionA: 'Palmar view', captionB: 'Radial view' });
    if (ev.sections && ev.sections.length === 4) {
      const im = ev.sections.map((x) => jpegOf(drawSection(x, ev, plan, 3)));
      doc.page(); doc.heading('CT sections: cup in the trapezium', 13);
      doc.images2(im[0], im[1], { captionA: 'AP, along the cup axis (radial to the right)', captionB: 'Lateral, along the cup axis (palmar to the right)' });
      doc.heading('CT sections: stem in the M1', 13);
      doc.images2(im[2], im[3], { captionA: 'AP, along the stem (radial to the right)', captionB: 'Lateral, along the stem (palmar to the right)' });
      doc.para(`Pre-op CT${st.a.fusion ? ' of the fused thumb' : ''}: each component in its own bone with the planned cuts (dashed). Metal shows bright white. Scale bar 10 mm.`, { size: 9, color: [0.35, 0.35, 0.4] });
    }
    if (st.rom) { const rm = jpegOf(RomMap.render(st.rom, st.pose)); doc.ensure(300); doc.heading('Range of motion and impingement', 13); doc.image(rm, { maxH: 260, w: 330, caption: 'Green: free; red: bone impingement; orange: implant on bone; purple: neck–cup contact. Dashed: assumed functional envelope.' }); }
    if (st.xr && st.xr.fromCT) { img2d.draw(); doc.ensure(330); doc.heading('CT-derived radiograph', 13); doc.image(img2d.snapshot(), { maxH: 300, w: 260 }); }
    if (was !== st.view) setView(was);
    doc.page();
    if (st.a.fusion && plan.fusion && ev.cutGuide) {
      const g = ev.cutGuide.ost1 || {}, mm = (v) => (Number.isFinite(v) ? `${v.toFixed(0)} mm` : '—');
      const sideMost = ['dorsal', 'palmar', 'radial', 'ulnar'].filter((k) => Number.isFinite(g[k])).sort((x, y) => g[y] - g[x]);
      doc.heading('Takedown sequence (from this plan)', 12);
      for (const t of [
        'Take out the plate and screws first; check the levels below on fluoroscopy before cutting.',
        `Osteotomy 1 (trapezium side): mark it on the cortex measured from the MP joint (tip of the M1 head) — dorsal ${mm(g.dorsal)}, palmar ${mm(g.palmar)}, radial ${mm(g.radial)}, ulnar ${mm(g.ulnar)}${sideMost.length ? `; it is most proximal on the ${sideMost[0]} side` : ''}. This turns the cut toward parallel with the scaphotrapezial surface for the cup.`,
        `Osteotomy 2 (M1 side): square the M1 base to its shaft, leaving ${fmt(ev.cutGuide.m1LeftMm, 1)} mm of M1 from the MP joint${plan.fusion.gap ? ` (a ${plan.fusion.gap} mm wafer of fusion mass comes out between the cuts)` : ''}. No volar beak cut.`,
        ev.hardware && ev.hardware.cupPct >= 2 ? `Old screw tracks reach ${fmt(ev.hardware.cupPct, 0)}% of the cup bed: graft them (the resected bone is available) before reaming.` : null,
        'Then as a primary arthroplasty on the cut faces: guide wire centred and perpendicular to the trapezial cut, ream, cup; broach the M1 from XS; trial necks for length and stability.',
      ].filter(Boolean)) doc.para(`• ${t}`, { size: 9.5 });
      doc.heading(`${sys.name} technique reminders`, 12);
    } else doc.heading('Technique reminders', 12);
    for (const t of sys.technique) doc.para(`• ${t}`, { size: 9.5 });
  } else if (st.mode === 'xray') {
    const r = xrResult(), s = st.xr.settings, sys = SYSTEMS[s.system];
    doc.para('Source: radiograph (2D templating).', { size: 10 });
    if (r.ok) {
      doc.table([['System', sys.name], ['Cup', r.ids.cup], ['Stem', r.ids.stem], ['Neck', (sys.necks.find((n) => n.id === r.ids.neck) || {}).label || r.ids.neck], ['M1 resection', `${s.cutMm} mm`], ['Cup axis', r.cupRef === 'PAST' ? `${fmt(r.deg.cupPast, 0)}° from parallel to the PAST` : 'set to the distal surface (PAST not marked)', r.cupRef === 'PAST' && r.deg.cupPast <= 5 ? null : 'bad'], ['Stem from canal centre (isthmus)', r.mm.stemOff == null ? '—' : fmt(r.mm.stemOff, 1, ' mm')], ['Automatic points', xrUnchecked().length ? `${xrUnchecked().length} not checked` : 'checked', xrUnchecked().length ? 'bad' : null], ['Lengthening', sgn(r.mm.lengthening), r.mm.lengthening > (s.lengthTarget || 0) + 2 ? 'bad' : null], ['Target', sgn(s.lengthTarget || 0)], ['Ledoux ratio', r.ledoux ? `${r.ledoux.ratio.toFixed(2)} -> ${r.ledoux.ratioPost.toFixed(2)}` : '—'], ['Arch: M1 shortening', r.arch && Number.isFinite(r.arch.deficitMm) ? sgn(r.arch.deficitMm) : '—']]);
      for (const w of r.warnings) doc.para(`• ${w}`, { size: 9.5, color: [0.6, 0.1, 0.1] });
      // crop around the landmarks only (burned-in labels usually sit in the corners)
      const ps = Object.values(st.xr.pts); const xs = ps.map((p) => p[0]), ys = ps.map((p) => p[1]);
      const m = 60 / (st.xr.mmPerPx || 0.15) * 0.15;
      const box = [Math.max(0, Math.min(...xs) - m), Math.max(0, Math.min(...ys) - m), Math.min(st.xr.img.w, Math.max(...xs) + m), Math.min(st.xr.img.h, Math.max(...ys) + m)];
      doc.image(img2d.snapshot(box), { maxH: 430 });
    }
  }
  doc.page(); doc.heading('Sources', 12);
  for (const s of Object.values(SOURCES)) doc.para(`• ${s}`, { size: 9 });
  return doc.build();
}
window.__cmc = { st, worker, buildReport, loadPlanFile, get img2d() { return img2d; }, get viewer() { return viewer; } };
const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
function jpegOf(canvas) { const c = document.createElement('canvas'); c.width = canvas.width; c.height = canvas.height; const x = c.getContext('2d'); x.fillStyle = '#151a21'; x.fillRect(0, 0, c.width, c.height); x.drawImage(canvas, 0, 0); return c.toDataURL('image/jpeg', 0.92); }
