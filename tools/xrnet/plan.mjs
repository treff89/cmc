// plan.mjs DIR name OUTDIR DATADIR side:x:y... : what the app does after "click the thumb base" (preview pixel x,y), run headless:
// crop -> segment -> identify -> anatomy -> automatic TOUCH plan. Writes measurements, section pictures and the segmented volume.
import fs from 'node:fs'; import zlib from 'node:zlib';
import { loadDicomDir, writePNG } from './lib.mjs';
import { removeTable } from '../../src/core/table.js';
import { largeScanPreview, cropAt } from '../../src/cmc/preview.js';
import { segmentHand } from '../../src/cmc/segment.js';
import { identifyBones, articularAnatomy, canalProfile, sampler } from '../../src/cmc/anatomy.js';
import { planContext, autoPlan, evaluatePlan } from '../../src/cmc/plan.js';
import { planSections } from '../../src/cmc/sections.js';
import { add, sub, mul, dot, cross, unit, perpTo, len } from '../../src/cmc/vec.js';
const [DIR, name, OUT, DATA, ...clicks] = process.argv.slice(2);
const DEG = 180 / Math.PI, ang = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(a, b) / len(a) / len(b)))) * DEG, r1 = (x) => (Number.isFinite(x) ? +x.toFixed(2) : null);
const FONT = ['757', '262', '717', '717', '571', '747', '747', '711', '777', '757'].map((_, d) => [[7, 5, 5, 5, 7], [2, 6, 2, 2, 7], [7, 1, 7, 4, 7], [7, 1, 7, 1, 7], [5, 5, 7, 1, 1], [7, 4, 7, 1, 7], [7, 4, 7, 5, 7], [7, 1, 1, 1, 1], [7, 5, 7, 5, 7], [7, 5, 7, 1, 7]][d]);
/** Bones in colour seen along the preview direction (left), and three slices through the thumb base with bone outlines; +-55 mm. */
function labelPicture(seg, c, dir, file, R) {
  const S = sampler(seg), mm = 0.4, n = Math.round(110 / mm), z = [Math.abs(dir[0]), Math.abs(dir[1]), Math.abs(dir[2])], k = z.indexOf(Math.max(...z)), e = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [i1, i2] = [0, 1, 2].filter((q) => q !== k), px = new Uint8Array(n * 4 * n * 3);
  const col = (l) => { const h = (l * 0.618034) % 1 * 6, f = h - Math.floor(h), v = [[1, f, 0], [1 - f, 1, 0], [0, 1, f], [0, 1 - f, 1], [f, 0, 1], [1, 0, 1 - f]][Math.floor(h)]; return v; };
  const cen = new Map(), P = (a, b, d) => { const p = c.slice(); p[i1] += a; p[i2] += b; p[k] += d; return p; }, set = (x, y, v) => { const q = 3 * (x + 4 * n * y); px[q] = v[0]; px[q + 1] = v[1]; px[q + 2] = v[2]; };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = -55 + i * mm, b = 55 - j * mm; let best = -1e9, l = 0; for (let d = -45; d <= 45; d += 0.9) { const p = P(a, b, d), L = S.label(p); if (!L) continue; const h = S.hu(p); if (h > best) { best = h; l = L; } }
    if (l) { const v = Math.max(0.15, Math.min(1, (best - 100) / 1100)), g = col(l); set(i, j, g.map((q) => 255 * v * (0.25 + 0.75 * q))); const m = cen.get(l) || [0, 0, 0]; m[0] += i; m[1] += j; m[2]++; cen.set(l, m); }
    const pl = [P(a, b, 0), P(a, 0, b), (() => { const p = c.slice(); p[i2] += a; p[k] += b; return p; })()];
    pl.forEach((p, w) => { const v = Math.max(0, Math.min(255, (S.hu(p) + 200) / 1500 * 255)), L = S.label(p); let ed = false; if (L) for (const [x, y] of [[mm, 0], [0, mm]]) { const q = p.slice(); const [ax, ay] = [[i1, i2], [i1, k], [i2, k]][w]; q[ax] += x; q[ay] += y; if (S.label(q) !== L) ed = true; } set((w + 1) * n + i, j, ed ? col(L).map((q) => 255 * q) : [v, v, v]); });
  }
  for (const [l, m] of cen) if (m[2] > 60) { let x = Math.round(m[0] / m[2]) - 3 * String(l).length, y = Math.round(m[1] / m[2]) - 5; for (const ch of String(l)) { FONT[+ch].forEach((row, r) => { for (let q = 0; q < 3; q++) if (row & (4 >> q)) for (let u = 0; u < 2; u++) for (let w = 0; w < 2; w++) if (x + 2 * q + u >= 0 && y + 2 * r + w >= 0 && x + 2 * q + u < n && y + 2 * r + w < n) set(x + 2 * q + u, y + 2 * r + w, [255, 255, 255]); }); x += 8; } }
  for (let q = -6; q <= 6; q++) { set((n >> 1) + q, n >> 1, [255, 255, 255]); set(n >> 1, (n >> 1) + q, [255, 255, 255]); }
  writePNG(file, 4 * n, n, px, 3); R.near = seg.bones.map((b) => [b.label, Math.round(b.volumeMm3), b.extents.map((q) => Math.round(q)), Math.round(len(sub(b.centroid, c)))]).filter((b) => b[3] < 45);
}
const { vol } = await loadDicomDir(DIR, (s) => s.modality === 'CT' && /Mixed/i.test(s.description || ''));
const pv0 = largeScanPreview(vol); // the clicks were made on the preview that still showed the scanner table
const tb = removeTable(vol), pv = largeScanPreview(vol) || pv0;
console.log('table', JSON.stringify(tb), 'preview', pv0.w, pv0.h, '->', pv.w, pv.h, pv.extentMm.join('x'));
fs.mkdirSync(OUT, { recursive: true }); writePNG(`${OUT}/${name}_preview.png`, pv.w, pv.h, new Uint8Array(pv.gray.buffer));
/** The same spot on the new preview (seen along the same direction). */
const moved = (x, y) => { const p = pv0.toWorld(x, y); let b = null; for (let j = 0; j < pv.h; j++) for (let i = 0; i < pv.w; i++) { const q = pv.toWorld(i, j), e = len(perpTo(sub(q, p), pv0.dir)); if (!b || e < b[2]) b = [i, j, e]; } return b; };
fs.mkdirSync(OUT, { recursive: true }); fs.mkdirSync(DATA, { recursive: true });
for (const c of clicks) {
  const [side, x, y] = c.split(':'), id0 = name + side, t0 = Date.now(), R = { id: id0 };
  try {
    const crop = cropAt(pv, ...moved(+x, +y)), seg = await segmentHand(vol, { crop }, () => {}); if (!process.env.NOHINT) seg.near0 = crop.near;
    R.thr = seg.thr; R.shafts = seg.split && seg.split.shaftMerged;
    R.secs = Math.round((Date.now() - t0) / 1000); R.bones = seg.bones.length; R.voxel = seg.grid.voxel;
    const dbg = [], keepLog = console.log; console.log = (...a) => dbg.push(a.join(' ')); const id = identifyBones(seg, { debugScaphoid: true }); console.log = keepLog; R.dbg = dbg; R.ok = !!id.ok; R.idsRaw = id.ids; labelPicture(seg, crop.near.p, crop.near.dir, `${OUT}/${id0}_seg.png`, R); R.warn = [...(id.warnings || [])];
    if (id.ok) {
      const art = articularAnatomy(seg, id), canal = canalProfile(seg, id), ctx = planContext(seg, id, art, canal), plan = autoPlan(ctx, 'touch'), ev = evaluatePlan(ctx, plan);
      R.warn.push(...art.warnings); R.planWarn = ev.warnings; R.notes = ev.notes || [];
      Object.assign(R, { ids: id.ids, side: id.side, palmar: id.frame.palmar.map(r1), distal: id.frame.distal.map(r1), m1Len: r1(id.M1.length), trap: Object.fromEntries(Object.entries(art.trapeziumSize).map(([k, v]) => [k, r1(v)])), implant: ev.ids, scaphoid: !!id.ids.scaphoid, pastEst: !!(art.past && art.past.estimated),
        cupVsPast: art.past && r1(Math.min(ang(ev.cup.axis, art.past.n), 180 - ang(ev.cup.axis, art.past.n))), cupInc: ev.cupInc, pastVsDast: art.past && art.dast && r1(Math.min(ang(art.dast.n, art.past.n), 180 - ang(art.dast.n, art.past.n))),
        cupOutPct: r1(ev.cupCover.outsidePct), cupThinPct: r1(ev.cupCover.thinPct), cupToDast: r1(ev.cupToDastMm), poleToStt: r1(ev.poleToSttMm), lengthening: r1(ev.length.lengtheningMm), stemOutPct: r1(ev.stemCover.outsidePct), stemFill: ev.stemFill && r1(ev.stemFill.fill), trapH: r1(art.trapHeightMm), stemTilt: r1(ang(ev.stem.axis, id.M1.axis)) });
      // independent look at the stem in its canal: from the stem axis, walk out in 36 directions through the raw HU to where the
      // cortex rises to half of its peak, every 1 mm; the canal centre there is the middle of opposite walls
      const S = sampler(seg), st = ev.stem, L = st.length, U = st.radialU, V = st.palmarU, lev = [];
      for (let t = 2; t <= L; t += 1) {
        const o = add(st.top, mul(st.axis, t)), w = [];
        for (let k = 0; k < 36; k++) {
          const a = k * Math.PI / 18, d = add(mul(U, Math.cos(a)), mul(V, Math.sin(a))), pr = []; for (let r = 0; r <= 12; r += 0.2) pr.push(S.hu(add(o, mul(d, r))));
          let pk = 0; for (let i = 0; i < pr.length; i++) { if (pr[i] > pr[pk]) pk = i; if (pr[pk] > 700 && pr[i] < 100 && i > pk) break; }
          const lo = Math.min(...pr.slice(0, pk + 1)), h = (pr[pk] + lo) / 2; let i = pk; while (i > 0 && pr[i] > h) i--;
          w.push(pr[pk] > 450 && pk > 2 ? i * 0.2 : NaN);
        }
        const off = []; for (let k = 0; k < 18; k++) { const p = w[k], q = w[k + 18]; if (Number.isFinite(p + q)) off.push([k, (p - q) / 2, p + q]); }
        if (off.length < 10) continue;
        let sx = 0, sy = 0, a11 = 0, a12 = 0, a22 = 0; for (const [k, m] of off) { const a = k * Math.PI / 18, c = Math.cos(a), s = Math.sin(a); a11 += c * c; a12 += c * s; a22 += s * s; sx += m * c; sy += m * s; }
        const dt = a11 * a22 - a12 * a12, cx = (a22 * sx - a12 * sy) / dt, cy = (a11 * sy - a12 * sx) / dt, ww = off.map((q) => q[2]).sort((p, q) => p - q);
        lev.push({ t, off: Math.hypot(cx, cy), u: cx, v: cy, wMin: ww[0], wMed: ww[ww.length >> 1] });
      }
      const diaph = lev.filter((q) => q.t >= 0.4 * L), mean = (a) => a.reduce((s, q) => s + q, 0) / (a.length || 1);
      R.canalLevels = lev.length; R.stemOffMean = r1(mean(lev.map((q) => q.off))); R.stemOffDiaph = r1(mean(diaph.map((q) => q.off))); R.stemOffDiaphMax = r1(Math.max(...diaph.map((q) => q.off))); R.isthmus = r1(Math.min(...lev.map((q) => q.wMin)));
      R.stemLen = L; R.canalOk = canal.sections.filter((s) => s.ok && s.canal).length + '/' + canal.sections.length;
      // pictures: the four planning sections with the cup rim + axis (green), PAST (orange), DAST (yellow), stem axis (cyan)
      const secs = planSections(seg, ev, id.frame), gap = 6, W = secs.reduce((s, q) => s + q.w + gap, 0), H = Math.max(...secs.map((q) => q.h)), px = new Uint8Array(W * H * 3); let x0 = 0;
      for (const s of secs) {
        for (let j = 0; j < s.h; j++) for (let i = 0; i < s.w; i++) { const q = 3 * (x0 + i + W * j), v = s.gray[i + s.w * j]; px[q] = px[q + 1] = px[q + 2] = v; }
        const P = (p) => [dot(sub(p, s.o), s.ex) / s.mmPerPx, dot(sub(p, s.o), s.ey) / s.mmPerPx], line = (a, b, col, dash = 0) => { const [A, B] = [P(a), P(b)], n = Math.ceil(Math.hypot(B[0] - A[0], B[1] - A[1])); for (let k = 0; k <= n; k++) { if (dash && (k / dash | 0) % 2) continue; const i = Math.round(A[0] + (B[0] - A[0]) * k / n), j = Math.round(A[1] + (B[1] - A[1]) * k / n); if (i >= 0 && j >= 0 && i < s.w && j < s.h) for (let e = 0; e < 3; e++) px[3 * (x0 + i + W * j) + e] = col[e]; } };
        const nrm = cross(s.ex, s.ey), inPl = (n) => unit(cross(nrm, n)), ft = (f, col, h) => { if (!f) return; const d = inPl(f.n); line(add(f.c, mul(d, -h)), add(f.c, mul(d, h)), col); };
        if (s.kind === 'cup') { const g = ev.cup, d = inPl(g.axis), rr = Math.max(...g.profile.map((q) => q[0])), hh = Math.max(...g.profile.map((q) => Math.abs(q[1]))); ft(art.past, [255, 140, 0], 7); ft(art.dast, [255, 230, 0], 7); line(add(g.rim, mul(d, -rr)), add(g.rim, mul(d, rr)), [0, 255, 90]); for (const e of [-1, 1]) line(add(g.rim, mul(d, e * rr)), add(add(g.rim, mul(d, e * rr)), mul(g.axis, -hh)), [0, 255, 90]); line(add(add(g.rim, mul(d, -rr)), mul(g.axis, -hh)), add(add(g.rim, mul(d, rr)), mul(g.axis, -hh)), [0, 255, 90]); } else {
          line(st.top, add(st.top, mul(st.axis, L)), [0, 220, 255], 4); for (const q of canal.sections) if (q.canalCentre) { const e = P(q.canalCentre), i = Math.round(e[0]), j = Math.round(e[1]); if (i > 0 && j > 0 && i < s.w - 1 && j < s.h) { for (const di of [-1, 0, 1]) { const k = 3 * (x0 + i + di + W * j); px[k] = 255; px[k + 1] = 60; px[k + 2] = 200; } } }
        }
        x0 += s.w + gap;
      }
      writePNG(`${OUT}/${id0}.png`, W, H, px, 3);
      // training volume (0.3-0.6 mm grid as segmented): HU, labels and the 3D reference geometry
      const g = seg.grid, meta = { id: id0, dims: g.dims, voxel: g.voxel, origin: g.origin, stepX: g.stepX, stepY: g.stepY, stepZ: g.stepZ, ids: id.ids, side: id.side, M1: { base: id.M1.base, head: id.M1.head, axis: id.M1.axis, length: id.M1.length }, trapC: id.trapezium.centre, frame: id.frame, wDir: canal.wDir, dDir: canal.dDir, m1base: art.m1base && art.m1base.c, pastEst: R.pastEst,
        dast: art.dast && { c: art.dast.c, n: art.dast.n, pts: art.dast.pts.filter((_, i) => i % 3 === 0).map((p) => p.map(r1)) }, past: art.past && { c: art.past.c, n: art.past.n, pts: (art.past.pts || []).filter((_, i) => i % 3 === 0).map((p) => p.map(r1)) }, canal: canal.sections.filter((s) => s.ok && s.canalCentre).map((s) => ({ t: s.t, c: s.canalCentre, w: s.canal.w, d: s.canal.d })) };
      fs.writeFileSync(`${DATA}/${id0}.json`, JSON.stringify(meta)); const gz = (f, b) => fs.writeFileSync(`${DATA}/${id0}.${f}.gz`, zlib.gzipSync(Buffer.from(b.buffer, b.byteOffset, b.byteLength), { level: 1 })); gz('hu', g.hu); gz('lab', Uint8Array.from(seg.labels));
    } else R.boneList = seg.bones.slice(0, 14).map((b) => [b.label, Math.round(b.volumeMm3), b.centre && b.centre.map((v) => Math.round(v))]);
  } catch (e) { R.ok = false; R.error = String(e && e.stack || e).slice(0, 400); }
  fs.writeFileSync(`${OUT}/${id0}.json`, JSON.stringify(R)); console.log(JSON.stringify(R).slice(0, 700));
}
