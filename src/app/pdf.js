// Minimal PDF writer (no dependencies, no network): A4 pages with text, lines, filled rectangles and JPEG images.
// Text uses the standard Helvetica fonts (WinAnsi); characters outside Latin-1 are transliterated.

const A4 = [595.28, 841.89];

function esc(s) {
  // WinAnsiEncoding positions for typographic characters outside Latin-1; others fall back to ASCII look-alikes
  const map = { '•': '\x95', '–': '\x96', '—': '\x97', '’': '\x92', '‘': '\x91', '“': '\x93', '”': '\x94', '…': '\x85', '≥': '>=', '≤': '<=', '→': '->', '−': '-', 'Ï': 'Ï', '€': '\x80' };
  let out = '';
  for (const ch of String(s)) {
    const c = map[ch] != null ? map[ch] : ch;
    for (const d of c) {
      const code = d.charCodeAt(0);
      if (d === '(' || d === ')' || d === '\\') out += '\\' + d;
      else if (code < 32) out += ' ';
      else if (code < 128) out += d;
      else if (code < 256) out += '\\' + code.toString(8).padStart(3, '0');
      else out += '?';
    }
  }
  return out;
}

/** Approximate Helvetica width (pt) of a string at size 1. */
function textWidth(s, bold = false) {
  let w = 0;
  for (const ch of String(s)) {
    if ('il.,:;|!\'`'.includes(ch)) w += 0.28; else if ('ftrI()[] -'.includes(ch)) w += 0.34;
    else if ('mwMW'.includes(ch)) w += 0.85; else if (ch >= 'A' && ch <= 'Z') w += 0.68; else if (ch >= '0' && ch <= '9') w += 0.556;
    else w += 0.52;
  }
  return w * (bold ? 1.06 : 1);
}

export class PdfDoc {
  constructor() { this.pages = []; this.images = []; this.page(); }

  page() { this.cur = { ops: [], images: new Set() }; this.pages.push(this.cur); this.y = A4[1] - 48; return this; }

  text(x, y, s, { size = 10, bold = false, color = [0, 0, 0] } = {}) {
    this.cur.ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${color.join(' ')} rg ${x.toFixed(2)} ${y.toFixed(2)} Td (${esc(s)}) Tj ET`);
  }

  /** Wrapped paragraph at the running cursor; returns the new cursor. */
  para(s, { x = 48, width = A4[0] - 96, size = 10, bold = false, color = [0, 0, 0], gap = 4 } = {}) {
    const words = String(s).split(/\s+/);
    let line = '';
    const lh = size * 1.3;
    const flush = () => { if (this.y < 60) this.page(); this.text(x, this.y, line, { size, bold, color }); this.y -= lh; line = ''; };
    for (const w of words) {
      const t = line ? `${line} ${w}` : w;
      if (textWidth(t, bold) * size > width && line) { flush(); line = w; } else line = t;
    }
    if (line) flush();
    this.y -= gap;
    return this.y;
  }

  /** Start a new page unless `h` points of space remain (keeps a heading with the image that follows). */
  ensure(h) { if (this.y - h < 60) this.page(); }

  heading(s, size = 14) { if (this.y < 90) this.page(); this.y -= 4; this.para(s, { size, bold: true, gap: 6 }); }

  rect(x, y, w, h, color) { this.cur.ops.push(`${color.join(' ')} rg ${x} ${y} ${w} ${h} re f`); }
  line(x1, y1, x2, y2, color = [0.7, 0.7, 0.7], w = 0.6) { this.cur.ops.push(`${color.join(' ')} RG ${w} w ${x1} ${y1} m ${x2} ${y2} l S`); }

  /** Table of [label, value, flag?] rows at the cursor. */
  table(rows, { x = 48, w1 = 230, size = 9.5 } = {}) {
    for (const [a, b, flag] of rows) {
      if (this.y < 60) this.page();
      if (flag) this.rect(x - 4, this.y - 3, A4[0] - 2 * x + 8, size + 5, flag === 'warn' ? [1, 0.93, 0.8] : [1, 0.85, 0.85]);
      this.text(x, this.y, a, { size, color: [0.25, 0.25, 0.3] });
      this.text(x + w1, this.y, b, { size, bold: true });
      this.y -= size * 1.55;
    }
    this.y -= 4;
  }

  /** JPEG from a data URL, fitted into width w at the cursor (or at x,y). */
  image(dataUrl, { x = 48, w = A4[0] - 96, maxH = 340, caption = null } = {}) {
    const b64 = dataUrl.split(',')[1];
    const bin = atob(b64), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const { width, height } = jpegSize(bytes);
    let dw = w, dh = (w * height) / width;
    if (dh > maxH) { dh = maxH; dw = (maxH * width) / height; }
    if (this.y - dh < 50) this.page();
    const name = `Im${this.images.length + 1}`;
    this.images.push({ name, bytes, width, height });
    this.cur.images.add(name);
    const yy = this.y - dh;
    this.cur.ops.push(`q ${dw.toFixed(2)} 0 0 ${dh.toFixed(2)} ${x.toFixed(2)} ${yy.toFixed(2)} cm /${name} Do Q`);
    this.y = yy - 6;
    if (caption) this.para(caption, { size: 8.5, color: [0.35, 0.35, 0.4] });
    return { w: dw, h: dh };
  }

  /** Two images side by side. */
  images2(a, b, { maxH = 260, captionA = null, captionB = null } = {}) {
    const W = (A4[0] - 96 - 12) / 2;
    const y0 = this.y;
    const ra = this.image(a, { x: 48, w: W, maxH });
    const yA = this.y;
    this.y = y0;
    const rb = this.image(b, { x: 48 + W + 12, w: W, maxH });
    this.y = Math.min(yA, this.y);
    if (captionA || captionB) this.para([captionA, captionB].filter(Boolean).join('   |   '), { size: 8.5, color: [0.35, 0.35, 0.4] });
    void ra; void rb;
  }

  build() {
    const objs = [];
    const add = (s) => { objs.push(s); return objs.length; };
    const enc = new TextEncoder();
    const catalog = add(null), pagesId = add(null);
    const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const imgIds = {};
    for (const im of this.images) imgIds[im.name] = add({ head: `<< /Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>`, bytes: im.bytes });
    const pageIds = [];
    this.pages.forEach((p, i) => {
      p.ops.push(`BT /F1 8 Tf 0.5 0.5 0.5 rg 48 24 Td (${esc(`CMC planner - page ${i + 1} of ${this.pages.length} - planning aid, not a medical device`)}) Tj ET`);
      const content = p.ops.join('\n');
      const cid = add({ head: `<< /Length ${enc.encode(content).length} >>`, bytes: enc.encode(content) });
      const xo = [...p.images].map((n) => `/${n} ${imgIds[n]} 0 R`).join(' ');
      pageIds.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${A4[0]} ${A4[1]}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> /XObject << ${xo} >> >> /Contents ${cid} 0 R >>`));
    });
    objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
    objs[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((i) => `${i} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
    const chunks = [enc.encode('%PDF-1.4\n%âã\n')];
    let off = chunks[0].length;
    const xref = [];
    objs.forEach((o, i) => {
      xref.push(off);
      let parts;
      if (typeof o === 'string') parts = [enc.encode(`${i + 1} 0 obj\n${o}\nendobj\n`)];
      else parts = [enc.encode(`${i + 1} 0 obj\n${o.head}\nstream\n`), o.bytes, enc.encode('\nendstream\nendobj\n')];
      for (const p of parts) { chunks.push(p); off += p.length; }
    });
    const xs = [`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`, ...xref.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`), `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${off}\n%%EOF\n`].join('');
    chunks.push(enc.encode(xs));
    return new Blob(chunks, { type: 'application/pdf' });
  }
}

function jpegSize(b) {
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8] };
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  throw new Error('bad JPEG');
}
