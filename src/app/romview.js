// Impingement map: radial abduction (x) × palmar abduction (y) of the M1 relative to M2, one cell per tested position.
export const ROM_COLORS = { free: '#2f9e6a', reach: '#3fcf7f', bone: '#e0443a', implant: '#f29a38', cone: '#a46ee8' };

export class RomMap {
  constructor(canvas, fixed = null) {
    this.canvas = canvas;
    this.fixed = fixed; // [w, h] CSS px for off-screen rendering
    this.ctx = canvas.getContext('2d');
    this.data = null;
    this.pose = null;
    this.onPick = null;
    this.onHover = null;
    if (!fixed) new ResizeObserver(() => this.draw()).observe(canvas);
    canvas.addEventListener('click', (e) => { const c = this.cellAt(e); if (c && this.onPick) this.onPick(c); });
    canvas.addEventListener('mousemove', (e) => { const c = this.cellAt(e); if (this.onHover) this.onHover(c); });
  }

  set(data) { this.data = data; this.draw(); }
  setPose(p) { this.pose = p; this.draw(); }

  layout() {
    const d = this.data, W = this.canvas.width, H = this.canvas.height, m = 34 * this.dpr;
    const nx = d.ras.length, ny = d.pas.length;
    const cs = Math.min((W - m - 10) / nx, (H - m - 10) / ny);
    return { m, cs, x0: m, y0: 8, nx, ny };
  }

  get dpr() { return this.fixed ? 2 : Math.min(2, window.devicePixelRatio || 1); }

  cellAt(e) {
    if (!this.data) return null;
    const r = this.canvas.getBoundingClientRect(), x = (e.clientX - r.left) * this.dpr, y = (e.clientY - r.top) * this.dpr;
    const L = this.layout();
    const i = Math.floor((x - L.x0) / L.cs), j = Math.floor((y - L.y0) / L.cs);
    if (i < 0 || j < 0 || i >= L.nx || j >= L.ny) return null;
    const ra = this.data.ras[i], pa = this.data.pas[L.ny - 1 - j];
    return this.data.cells.find((c) => c.ra === ra && c.pa === pa) || null;
  }

  draw() {
    const cv = this.canvas, dpr = this.dpr;
    const [w, h] = this.fixed || [cv.clientWidth, cv.clientHeight];
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const c = this.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, cv.width, cv.height);
    if (!this.data) {
      c.fillStyle = '#6f7b8a'; c.font = `${13 * dpr}px system-ui`; c.fillText('Run the motion analysis to see the impingement map.', 10 * dpr, 24 * dpr);
      return;
    }
    const d = this.data, L = this.layout();
    if (!(L.cs > 1)) return;
    for (const cell of d.cells) {
      const i = d.ras.indexOf(cell.ra), j = L.ny - 1 - d.pas.indexOf(cell.pa);
      c.fillStyle = cell.what === 'free' ? (cell.reach ? ROM_COLORS.reach : ROM_COLORS.free) : ROM_COLORS[cell.what] || '#888';
      c.globalAlpha = cell.what === 'free' && !cell.reach ? 0.5 : 1;
      c.fillRect(L.x0 + i * L.cs + 0.5, L.y0 + j * L.cs + 0.5, L.cs - 1, L.cs - 1);
    }
    c.globalAlpha = 1;
    // functional envelope
    const f = d.functional, step = d.ras[1] - d.ras[0];
    const X = (ra) => L.x0 + ((ra - d.ras[0]) / step + 0.5) * L.cs, Y = (pa) => L.y0 + (L.ny - 1 - (pa - d.pas[0]) / step + 0.5) * L.cs;
    c.beginPath();
    c.ellipse(X(f.ra), Y(f.pa), (f.rRa / step) * L.cs, (f.rPa / step) * L.cs, 0, 0, 2 * Math.PI);
    c.setLineDash([5 * dpr, 4 * dpr]); c.lineWidth = 2 * dpr; c.strokeStyle = '#ffffff'; c.stroke(); c.setLineDash([]);
    // scan position and current pose
    const mark = (p, col, r) => { c.beginPath(); c.arc(X(p.ra), Y(p.pa), r * dpr, 0, 2 * Math.PI); c.strokeStyle = col; c.lineWidth = 2.5 * dpr; c.stroke(); };
    if (d.scanPose) mark(d.scanPose, '#9aa6b4', 5);
    if (this.pose) mark(this.pose, '#ffd54a', 7);
    // axes
    c.fillStyle = '#9aa6b4'; c.font = `${11 * dpr}px system-ui`;
    c.textAlign = 'center';
    for (const ra of d.ras) if (ra % 20 === 0) c.fillText(`${ra}°`, X(ra), L.y0 + L.ny * L.cs + 13 * dpr);
    c.textAlign = 'right';
    for (const pa of d.pas) if (pa % 20 === 0) c.fillText(`${pa}°`, L.x0 - 4 * dpr, Y(pa) + 4 * dpr);
    c.textAlign = 'center';
    c.fillText('radial abduction (M1 vs M2, palm plane) →', L.x0 + (L.nx * L.cs) / 2, L.y0 + L.ny * L.cs + 26 * dpr);
    c.save(); c.translate(11 * dpr, L.y0 + (L.ny * L.cs) / 2); c.rotate(-Math.PI / 2); c.fillText('palmar abduction →', 0, 0); c.restore();
  }

  snapshot() { return this.canvas.toDataURL('image/png'); }

  /** Render a map off-screen (for reports), whether or not it is on the page. */
  static render(data, pose, w = 520, h = 420) {
    const m = new RomMap(document.createElement('canvas'), [w, h]);
    m.data = data; m.pose = pose; m.draw();
    return m.canvas;
  }
}
