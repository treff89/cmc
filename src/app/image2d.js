// 2D image editor: a radiograph (or the CT-derived radiograph) with draggable landmarks and drawn overlays.
// Wheel or pinch zooms, right-, middle- or two-finger drag pans, left click places the active landmark, left-drag moves
// one (with a magnifier) or an implant handle. Arrow keys nudge the last point, Ctrl/Cmd+Z undoes.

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
    this.handles = null; // () => [{ key, p, color }]: implant parts that can be dragged on the image
    this.onHandle = null; // (key, dx, dy in image px since the grab, 'start' | 'move' | 'end')
    this.auto = new Set(); // points placed automatically and not yet checked: drawn hollow
    this.focus = null; // Set of keys being checked: the other points are dimmed
    this.history = []; this.last = null; this.touches = new Map();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect(), mx = (e.clientX - r.left) * this.dpr, my = (e.clientY - r.top) * this.dpr;
      this.zoom(Math.exp(-e.deltaY * 0.0015), mx, my);
    }, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointercancel', (e) => this.up(e));
    canvas.tabIndex = 0; canvas.style.outline = 'none';
    canvas.addEventListener('keydown', (e) => this.key(e));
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

  /** Zoom by k about a screen point (device px); the middle of the view when none is given. */
  zoom(k, mx = this.canvas.width / 2, my = this.canvas.height / 2) {
    this.userView = true;
    this.view.x = mx - (mx - this.view.x) * k; this.view.y = my - (my - this.view.y) * k; this.view.s *= k;
    this.draw();
  }

  /** Remember the points before a change, for undo. */
  remember() {
    this.history.push(JSON.stringify(this.points)); if (this.history.length > 60) this.history.shift();
    if (this.onRemember) this.onRemember();
  }

  key(e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (this.onUndo) this.onUndo(); return; }
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d || !this.last || !this.points[this.last]) return;
    e.preventDefault();
    if (!e.repeat) this.remember();
    const q = (e.shiftKey ? 5 : 1) * Math.max(0.5, 1 / (this.view.s / this.dpr)), p = this.points[this.last]; // one screen pixel
    this.points[this.last] = [p[0] + d[0] * q, p[1] + d[1] * q];
    this.changed(true, this.last, false);
  }

  handleAt(e, maxPx = 14) {
    if (!this.handles) return null;
    const r = this.canvas.getBoundingClientRect(), sx = (e.clientX - r.left) * this.dpr, sy = (e.clientY - r.top) * this.dpr;
    let best = null, bd = maxPx * this.dpr;
    for (const h of this.handles()) { const [x, y] = this.toScreen(h.p), d = Math.hypot(x - sx, y - sy); if (d < bd) { bd = d; best = h; } }
    return best;
  }

  down(e) {
    this.canvas.setPointerCapture(e.pointerId);
    this.canvas.focus({ preventScroll: true });
    if (e.pointerType === 'touch') {
      this.touches.set(e.pointerId, [e.clientX, e.clientY]);
      if (this.touches.size === 2) { // a second finger: pinch, and take back what the first one started
        if (this.drag && this.grab) { const was = this.history.pop(); if (was) { const q = JSON.parse(was); for (const k of Object.keys(this.points)) if (!(k in q)) delete this.points[k]; Object.assign(this.points, q); } }
        if (this.dragHandle) this.onHandle(this.dragHandle.key, 0, 0, 'end');
        this.drag = this.pan = this.grab = this.dragHandle = null; this.pinch = this.pinchState(); this.draw(); return;
      }
    }
    if (e.button === 1 || e.button === 2 || e.shiftKey) { this.pan = [e.clientX, e.clientY, this.view.x, this.view.y]; return; }
    const reach = e.pointerType === 'touch' ? 22 : 12, k = this.nearest(e, reach);
    if (k) { const q = this.toImage(e), p = this.points[k]; this.remember(); this.drag = k; this.grab = [p[0] - q[0], p[1] - q[1]]; this.last = k; this.draw(); return; }
    if (this.active) {
      this.remember();
      this.points[this.active] = this.toImage(e);
      this.drag = this.last = this.active; this.grab = [0, 0];
      this.changed(false);
      return;
    }
    const h = this.handleAt(e, reach + 2);
    if (h) { this.dragHandle = { key: h.key, from: this.toImage(e) }; this.onHandle(h.key, 0, 0, 'start'); return; }
    this.pan = [e.clientX, e.clientY, this.view.x, this.view.y];
  }

  pinchState() { const [a, b] = [...this.touches.values()], r = this.canvas.getBoundingClientRect(); return { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, x: ((a[0] + b[0]) / 2 - r.left) * this.dpr, y: ((a[1] + b[1]) / 2 - r.top) * this.dpr }; }

  move(e) {
    if (this.touches.has(e.pointerId)) this.touches.set(e.pointerId, [e.clientX, e.clientY]);
    if (this.pinch) {
      if (this.touches.size < 2) return;
      const n = this.pinchState(), o = this.pinch;
      this.view.x += n.x - o.x; this.view.y += n.y - o.y; this.pinch = n;
      this.zoom(n.d / o.d, n.x, n.y);
    } else if (this.pan) {
      this.userView = true;
      this.view.x = this.pan[2] + (e.clientX - this.pan[0]) * this.dpr;
      this.view.y = this.pan[3] + (e.clientY - this.pan[1]) * this.dpr;
      this.draw();
    } else if (this.drag) {
      const q = this.toImage(e), g = this.grab || [0, 0];
      this.points[this.drag] = [q[0] + g[0], q[1] + g[1]];
      this.changed(false);
    } else if (this.dragHandle) {
      const q = this.toImage(e), f = this.dragHandle.from;
      this.onHandle(this.dragHandle.key, q[0] - f[0], q[1] - f[1], 'move');
    } else {
      this.canvas.style.cursor = this.nearest(e) ? 'grab' : this.active ? 'crosshair' : this.handleAt(e) ? 'move' : 'default';
    }
  }

  up(e) {
    if (e) this.touches.delete(e.pointerId);
    if (this.pinch) { if (!this.touches.size) this.pinch = null; return; }
    if (this.dragHandle) { const k = this.dragHandle.key; this.dragHandle = null; this.onHandle(k, null, null, 'end'); return; }
    const key = this.drag, placed = !!key && key === this.active, was = this.pan;
    this.pan = null; this.drag = null; this.grab = null;
    if (placed) this.advance();
    if (key || !was) this.changed(true, key, placed);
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
      const col = d.key === this.active ? '#fff' : d.color || '#ffd54a', off = this.focus && !this.focus.has(d.key);
      c.globalAlpha = off ? 0.3 : 1;
      c.beginPath(); c.arc(x, y, r, 0, 2 * Math.PI);
      if (this.auto.has(d.key)) { // hollow: found automatically, not checked yet; the bone under it stays visible
        c.lineWidth = 4 * this.dpr; c.strokeStyle = 'rgba(0,0,0,0.6)'; c.stroke(); c.lineWidth = 2 * this.dpr; c.strokeStyle = col; c.stroke();
        c.beginPath(); c.arc(x, y, 1.2 * this.dpr, 0, 2 * Math.PI); c.fillStyle = col; c.fill();
      } else { c.fillStyle = col; c.fill(); c.lineWidth = 1.5 * this.dpr; c.strokeStyle = '#000'; c.stroke(); }
      if (this.focus && !off) { c.beginPath(); c.arc(x, y, 10 * this.dpr, 0, 2 * Math.PI); c.lineWidth = 1.5 * this.dpr; c.strokeStyle = '#fff'; c.stroke(); }
      if (this.labelsOn && !off && !this.drag) { c.font = `${11 * this.dpr}px system-ui`; c.lineWidth = 3 * this.dpr; c.strokeStyle = 'rgba(0,0,0,0.65)'; const t = d.short || d.key, tx = x + 8 * this.dpr, ty = y - 6 * this.dpr; c.strokeText(t, tx, ty); c.fillStyle = '#fff'; c.fillText(t, tx, ty); }
      c.globalAlpha = 1;
    }
    if (this.handles && !this.drag) for (const h of this.handles()) {
      const [x, y] = P(h.p), q = 5 * this.dpr;
      c.save(); c.translate(x, y); c.rotate(Math.PI / 4); c.fillStyle = h.color || '#5fd7a0'; c.strokeStyle = '#000'; c.lineWidth = 1.5 * this.dpr; c.fillRect(-q, -q, 2 * q, 2 * q); c.strokeRect(-q, -q, 2 * q, 2 * q); c.restore();
    }
    if (this.drag && this.points[this.drag]) this.loupe(c, this.points[this.drag]);
  }

  /** Magnifier while a point is dragged: 3x the current zoom, in the upper corner away from the point. */
  loupe(c, p) {
    const R = Math.min(75 * this.dpr, this.canvas.width / 5), [px, py] = this.toScreen(p), m = 12 * this.dpr, k = this.view.s * 3;
    const cx = px < this.canvas.width / 2 && py < 3 * R ? this.canvas.width - R - m : R + m, cy = R + m;
    c.save(); c.beginPath(); c.arc(cx, cy, R, 0, 2 * Math.PI); c.clip();
    c.fillStyle = '#0b0e12'; c.fillRect(cx - R, cy - R, 2 * R, 2 * R);
    c.setTransform(k, 0, 0, k, cx - k * p[0], cy - k * p[1]); c.drawImage(this.src, 0, 0); c.setTransform(1, 0, 0, 1, 0, 0);
    c.strokeStyle = 'rgba(255,213,74,0.9)'; c.lineWidth = this.dpr; const g = 5 * this.dpr;
    for (const [a, b, d, e] of [[-R, 0, -g, 0], [g, 0, R, 0], [0, -R, 0, -g], [0, g, 0, R]]) { c.beginPath(); c.moveTo(cx + a, cy + b); c.lineTo(cx + d, cy + e); c.stroke(); }
    c.restore(); c.beginPath(); c.arc(cx, cy, R, 0, 2 * Math.PI); c.strokeStyle = '#9aa7b5'; c.lineWidth = 1.5 * this.dpr; c.stroke();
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
