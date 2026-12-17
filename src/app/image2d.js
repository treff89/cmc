// 2D image editor: a radiograph (or the CT-derived radiograph) with draggable landmarks and drawn overlays.
// Wheel zooms at the cursor, right- or middle-drag pans, left click places the active landmark, left-drag moves one.

export class Image2D {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.points = {}; // key -> [x, y] in image pixels
    this.defs = []; // [{ key, label, color }]
    this.active = null;
    this.view = { s: 1, x: 0, y: 0 };
    this.overlay = null; // (ctx, P) => void, P maps image px -> screen px
    this.onChange = null;
    this.bright = 0; this.contrast = 1;
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect(), mx = (e.clientX - r.left) * this.dpr, my = (e.clientY - r.top) * this.dpr;
      const k = Math.exp(-e.deltaY * 0.0015);
      this.userView = true;
      this.view.x = mx - (mx - this.view.x) * k; this.view.y = my - (my - this.view.y) * k; this.view.s *= k;
      this.draw();
    }, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
  }

  get dpr() { return Math.min(2, window.devicePixelRatio || 1); }

  resize() {
    const el = this.canvas.parentElement;
    this.canvas.width = Math.max(1, el.clientWidth * this.dpr);
    this.canvas.height = Math.max(1, el.clientHeight * this.dpr);
    if ((this.needsFit || !this.userView) && el.clientWidth > 10) { this.needsFit = false; this.fit(null, true); }
    this.draw();
  }

  setImage(img) {
    this.img = img;
    const c = document.createElement('canvas');
    c.width = img.w; c.height = img.h;
    this.src = c;
    this.userView = false;
    this.renderImage();
    this.fit();
  }

  renderImage() {
    const img = this.img, c = this.src, cx = c.getContext('2d');
    const id = cx.createImageData(img.w, img.h);
    const g = img.gray, d = id.data, k = this.contrast, b = this.bright;
    for (let i = 0; i < g.length; i++) { const v = (g[i] - 128) * k + 128 + b; d[4 * i] = d[4 * i + 1] = d[4 * i + 2] = v; d[4 * i + 3] = 255; }
    cx.putImageData(id, 0, 0);
    this.draw();
  }

  fit(box = null, auto = false) {
    if (!this.img) return;
    if (!auto) this.userView = !!box;
    const W = this.canvas.width, H = this.canvas.height, el = this.canvas.parentElement;
    if (W < 20 || H < 20 || !el || el.clientWidth < 20) { this.needsFit = true; return; }
    const [x0, y0, x1, y1] = box || [0, 0, this.img.w, this.img.h];
    const s = Math.min(W / (x1 - x0), H / (y1 - y0)) * 0.95;
    this.view = { s, x: W / 2 - s * (x0 + x1) / 2, y: H / 2 - s * (y0 + y1) / 2 };
    this.draw();
  }

  toScreen(p) { return [this.view.x + p[0] * this.view.s, this.view.y + p[1] * this.view.s]; }
  toImage(e) {
    const r = this.canvas.getBoundingClientRect();
    const sx = (e.clientX - r.left) * this.dpr, sy = (e.clientY - r.top) * this.dpr;
    return [(sx - this.view.x) / this.view.s, (sy - this.view.y) / this.view.s];
  }

  nearest(e, maxPx = 12) {
    const r = this.canvas.getBoundingClientRect(), sx = (e.clientX - r.left) * this.dpr, sy = (e.clientY - r.top) * this.dpr;
    let best = null, bd = maxPx * this.dpr;
    for (const [k, p] of Object.entries(this.points)) {
      if (!this.defs.find((d) => d.key === k)) continue;
      const [x, y] = this.toScreen(p), d = Math.hypot(x - sx, y - sy);
      if (d < bd) { bd = d; best = k; }
    }
    return best;
  }

  down(e) {
    this.canvas.setPointerCapture(e.pointerId);
    if (e.button === 1 || e.button === 2 || e.shiftKey) { this.pan = [e.clientX, e.clientY, this.view.x, this.view.y]; return; }
    const k = this.nearest(e);
    if (k) { this.drag = k; return; }
    if (this.active) {
      this.points[this.active] = this.toImage(e);
      this.drag = this.active;
      this.changed(true);
      return;
    }
    this.pan = [e.clientX, e.clientY, this.view.x, this.view.y];
  }

  move(e) {
    if (this.pan) {
      this.userView = true;
      this.view.x = this.pan[2] + (e.clientX - this.pan[0]) * this.dpr;
      this.view.y = this.pan[3] + (e.clientY - this.pan[1]) * this.dpr;
      this.draw();
    } else if (this.drag) {
      this.points[this.drag] = this.toImage(e);
      this.changed(false);
    } else {
      this.canvas.style.cursor = this.nearest(e) ? 'grab' : this.active ? 'crosshair' : 'default';
    }
  }

  up() {
    const key = this.drag, placed = !!key && key === this.active;
    this.pan = null; this.drag = null;
    if (placed) this.advance();
    this.changed(true, key, placed);
  }

  /** Move to the next landmark that has not been placed. */
  advance() {
    const next = this.defs.find((d) => !this.points[d.key] && !d.optional);
    this.active = next ? next.key : null;
  }

  /** final: pointer released; key: the landmark placed or dragged (if any); placed: it was placed by a click. */
  changed(final, key = null, placed = false) {
    this.draw();
    if (this.onChange) this.onChange(final, key, placed);
  }

  draw() {
    const c = this.ctx, W = this.canvas.width, H = this.canvas.height;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#0b0e12'; c.fillRect(0, 0, W, H);
    if (!this.img) return;
    c.imageSmoothingEnabled = true;
    c.setTransform(this.view.s, 0, 0, this.view.s, this.view.x, this.view.y);
    c.drawImage(this.src, 0, 0);
    c.setTransform(1, 0, 0, 1, 0, 0);
    const P = (p) => this.toScreen(p);
    if (this.overlay) { c.save(); this.overlay(c, P, this.dpr); c.restore(); }
    // landmarks
    for (const d of this.defs) {
      const p = this.points[d.key];
      if (!p) continue;
      const [x, y] = P(p), r = 5 * this.dpr;
      c.beginPath(); c.arc(x, y, r, 0, 2 * Math.PI);
      c.fillStyle = d.key === this.active ? '#fff' : d.color || '#ffd54a'; c.fill();
      c.lineWidth = 1.5 * this.dpr; c.strokeStyle = '#000'; c.stroke();
      if (this.labelsOn) { c.font = `${11 * this.dpr}px system-ui`; c.fillStyle = '#fff'; c.fillText(d.short || d.key, x + 7 * this.dpr, y - 6 * this.dpr); }
    }
  }

  snapshot(box, maxW = 1100) {
    if (!this.img) return null;
    const [x0, y0, x1, y1] = box || [0, 0, this.img.w, this.img.h];
    const s = Math.min(1.5, maxW / (x1 - x0));
    const cv = document.createElement('canvas');
    cv.width = Math.round((x1 - x0) * s); cv.height = Math.round((y1 - y0) * s);
    const c = cv.getContext('2d');
    c.setTransform(s, 0, 0, s, -x0 * s, -y0 * s);
    c.drawImage(this.src, 0, 0);
    c.setTransform(1, 0, 0, 1, 0, 0);
    if (this.overlay) this.overlay(c, (p) => [(p[0] - x0) * s, (p[1] - y0) * s], 1.2);
    for (const d of this.defs) {
      const p = this.points[d.key]; if (!p) continue;
      c.beginPath(); c.arc((p[0] - x0) * s, (p[1] - y0) * s, 4, 0, 2 * Math.PI); c.fillStyle = d.color || '#ffd54a'; c.fill();
    }
    return cv.toDataURL('image/jpeg', 0.9);
  }
}
