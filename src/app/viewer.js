// three.js viewer: bones, resections, implants, and the thumb taken through its range of motion.
// Mouse: left-drag rotates, right-drag pans, wheel zooms, double-click re-centres on the point under the cursor.
// Click an implant component to adjust it (onPickImplant). OrbitControls fixes its "up" direction when it is created,
// so the controls are re-created whenever the view's up direction changes (otherwise dragging turns the model in
// unexpected directions once the camera has been re-oriented).
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { cupGroup, stemGroup } from './implant3d.js';

const ROLE_COLOR = {
  m1: 0x7fb4ff, trapezium: 0xf0c27a, m2: 0xb8d9a8, m3: 0xa3c49a, trapezoid: 0xe0a0c8, scaphoid: 0xd6d38a,
};
const BONE = 0xd9d2c4;
const v3 = (p) => new THREE.Vector3(p[0], p[1], p[2]);

function geometry(m) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
  g.setIndex(new THREE.BufferAttribute(m.indices, 1));
  g.computeVertexNormals();
  return g;
}

export class PlanViewer {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(28, 1, 1, 5000);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x3a4250, 1.5));
    this.key = new THREE.DirectionalLight(0xffffff, 1.7);
    this.scene.add(this.key);
    this.scene.add(this.key.target);
    this.controls = null;
    this._controlsFor(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), 300);
    this.boneOpacity = 0.5; // see-through by default: the implant is visible against the cortices
    this.isolate = null; // 'cup' hides the metacarpal side; 'stem' / 'neck' hide the trapezium side and part the joint
    this._m1Anim = null;
    this.gizmo = new THREE.Group();
    this.gizmo.matrixAutoUpdate = false;
    this._giz = null; // { spec, inner, picks, drag }
    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.bones = new Map(); // label -> { mesh, role, orig geometry }
    this.m1Group = new THREE.Group(); // moves with the thumb
    this.fixedImplant = new THREE.Group();
    this.overlay = new THREE.Group();
    this.root.add(this.m1Group, this.fixedImplant, this.overlay);
    this.scene.add(this.gizmo);
    this.mode = 'plan';
    this.ghost = true;
    this.onPick = null;
    this.needsRender = true;
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    canvas.addEventListener('dblclick', (e) => { const h = this.hit(e); if (h && this.controls) { this.controls.target.copy(h.point); this.requestRender(); } });
    // gizmo handles take the drag before the orbit controls see it (capture listeners run first at the target)
    canvas.addEventListener('pointerdown', (e) => this._gizDown(e), { capture: true });
    canvas.addEventListener('pointermove', (e) => this._gizMove(e));
    canvas.addEventListener('pointerup', (e) => this._gizUp(e), { capture: true });
    canvas.addEventListener('pointercancel', (e) => this._gizUp(e, true), { capture: true });
    canvas.addEventListener('pointerdown', (e) => { this._down = [e.clientX, e.clientY]; });
    canvas.addEventListener('pointerup', (e) => {
      if (!this._down || e.button !== 0) return;
      const moved = Math.hypot(e.clientX - this._down[0], e.clientY - this._down[1]);
      this._down = null;
      if (moved >= 4) return;
      const imp = this.pickImplants && this.hitImplant(e);
      if (imp && this.onPickImplant) { this.onPickImplant(imp, e); return; }
      if (this.onPick) { const h = this.hit(e); if (h) this.onPick(h, e); else if (this.onPickNothing) this.onPickNothing(e); }
    });
    const loop = () => {
      requestAnimationFrame(loop);
      const moved = this.controls ? this.controls.update() : false;
      this._stepM1Anim();
      if (moved || this.needsRender) { this.needsRender = false; this.render(); }
    };
    requestAnimationFrame(loop);
  }

  requestRender() { this.needsRender = true; }

  /** (Re)create the orbit controls looking at `target` from `target + dir * dist` with `up` (THREE vectors). */
  _controlsFor(target, dir, up, dist) {
    if (this.controls) this.controls.dispose();
    const cam = this.camera;
    cam.up.copy(up).normalize();
    cam.position.copy(target.clone().add(dir.clone().normalize().multiplyScalar(dist)));
    cam.lookAt(target);
    const c = new OrbitControls(cam, this.canvas);
    c.enableDamping = true; c.dampingFactor = 0.15;
    c.rotateSpeed = 0.9; c.zoomSpeed = 1.1; c.panSpeed = 0.9;
    c.screenSpacePanning = true; c.zoomToCursor = true;
    c.target.copy(target);
    c.addEventListener('change', () => this.requestRender());
    c.update();
    this.controls = c;
    this.requestRender();
  }

  resize() {
    const el = this.canvas.parentElement, w = el.clientWidth, h = el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.requestRender();
  }

  render() {
    this._gizSync();
    this.key.position.copy(this.camera.position);
    if (this.controls) this.key.target.position.copy(this.controls.target);
    this.renderer.render(this.scene, this.camera);
  }

  clear() {
    this.setFusion(null);
    for (const o of [this.m1Group, this.fixedImplant, this.overlay]) dispose(o, true);
    for (const b of this.bones.values()) { this.root.remove(b.mesh); b.mesh.geometry.dispose(); if (b.ghost) { this.root.remove(b.ghost); } }
    this.bones.clear();
    this.m1Group.position.set(0, 0, 0); this.m1Group.quaternion.identity(); this.m1Group.updateMatrix();
  }

  /** a: analysis payload from the worker. */
  setCase(a, { keepCamera = false } = {}) {
    this.clear();
    this.case = a;
    const roles = {};
    if (a.ids) for (const [k, l] of Object.entries(a.ids)) if (l) roles[l] = k;
    this.thumb = new Set([a.ids && a.ids.m1, ...(a.thumbChain || [])].filter(Boolean));
    for (const m of a.meshes) {
      const role = roles[m.label] || null;
      const mat = new THREE.MeshStandardMaterial({ color: ROLE_COLOR[role] || BONE, roughness: 0.75, metalness: 0.02 });
      if (!role) { mat.transparent = true; mat.opacity = 0.55; mat.depthWrite = false; }
      const mesh = new THREE.Mesh(geometry(m), mat);
      mesh.userData = { label: m.label, role };
      const entry = { mesh, role, origGeo: mesh.geometry };
      this.bones.set(m.label, entry);
      if (this.thumb.has(m.label)) this.m1Group.add(mesh); else this.root.add(mesh);
    }
    this.setBoneOpacity(this.boneOpacity);
    if (!keepCamera) this.frameView();
  }

  /** Point the camera from the palmar side with distal up, framing M1 and the trapezium. */
  frameView(dir = 'palmar', dist = 260) {
    const a = this.case;
    if (!a || !a.frame) { this.fitAll(); return; }
    const f = a.frame;
    const c = a.M1 ? v3(a.M1.base).lerp(v3(a.M1.head), 0.25) : new THREE.Vector3();
    const look = dir === 'radial' ? v3(f.radial) : dir === 'dorsal' ? v3(f.palmar).negate() : dir === 'distal' ? v3(f.distal) : v3(f.palmar);
    this._controlsFor(c, look, dir === 'distal' ? v3(f.palmar) : v3(f.distal), dist);
  }

  fitAll() {
    const box = new THREE.Box3().setFromObject(this.root);
    if (box.isEmpty()) return;
    const c = box.getCenter(new THREE.Vector3()), r = box.getSize(new THREE.Vector3()).length() / 2;
    this._controlsFor(c, new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), Math.max(60, r * 3));
  }

  /** See-through bones: opacity < 1 shows the implants inside them. */
  setBoneOpacity(op) {
    this.boneOpacity = op;
    for (const b of this.bones.values()) {
      const m = b.mesh.material, base = b.role ? 1 : 0.55;
      const o = Math.min(base, op);
      m.transparent = o < 0.999; m.opacity = o; m.depthWrite = o >= 0.999; m.needsUpdate = true;
      b.mesh.renderOrder = o < 0.999 ? 2 : 0;
    }
    this.requestRender();
  }

  /** Implant component under the cursor: { kind: 'cup' | 'stem' | 'neck', point } or null. */
  hitImplant(e) {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, this.camera);
    const groups = [...this.fixedImplant.children, ...this.m1Group.children.filter((c) => c.userData && c.userData.kind === 'stem')].filter((g) => g.visible);
    let h = rc.intersectObjects(groups, true)[0];
    // the osteotomy plane only when no component is under the cursor (it is large and see-through)
    if (!h && this.ostGroup && this.ostGroup.visible) h = rc.intersectObjects(this.ostGroup.children, true)[0];
    if (!h) return null;
    // the bone in front hides the implant unless the bones are see-through
    if (this.boneOpacity >= 0.999) {
      const hb = rc.intersectObjects([...this.bones.values()].map((b) => b.mesh).filter((m) => m.visible && m.material.opacity >= 0.999), false)[0];
      if (hb && hb.distance < h.distance - 0.5) return null;
    }
    let o = h.object, part = null;
    while (o && !(o.userData && o.userData.kind)) { if (o.userData && o.userData.part) part = o.userData.part; o = o.parent; }
    if (!o) return null;
    return { kind: part || o.userData.kind, point: h.point };
  }

  /**
   * Select a component and show its adjustment handles.
   * spec: { pivot: [x,y,z], followM1: bool, handles: [{ id, type: 'move' | 'turn', dir: [x,y,z], color }] }
   * in pre-op coordinates (the M1 pose is applied when followM1). Dragging an arrow moves the component along `dir`,
   * dragging a ring turns it about `dir` through the pivot; the component follows the pointer at once and
   * onGizmoCommit(id, value) reports the result on release (mm for arrows, degrees for rings).
   */
  setGizmo(kind, spec = null) {
    this._gizCancelPreview();
    dispose(this.gizmo, true);
    this._giz = null;
    const tint = (g, on) => g && g.traverse((o) => { if (o.material && o.material.emissive) o.material.emissive.setHex(on ? 0x203a5a : 0x000000); });
    for (const g of this.fixedImplant.children) tint(g, kind === 'cup');
    for (const g of this.m1Group.children) if (g.userData && g.userData.kind === 'stem') tint(g, kind === 'stem' || kind === 'neck');
    if (kind && spec && spec.handles && spec.handles.length) {
      const inner = new THREE.Group();
      inner.matrixAutoUpdate = false;
      const picks = [];
      const mat = (c) => new THREE.MeshBasicMaterial({ color: c, depthTest: false, transparent: true, opacity: 0.95 });
      const pickMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthTest: false, depthWrite: false });
      for (const h of spec.handles) {
        const g = new THREE.Group();
        const m = mat(h.color);
        if (h.type === 'move') {
          // double-ended arrow along +Y, unit length 1 (scaled to the screen in _gizSync)
          const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.7, 10), m);
          const c1 = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.28, 16), m); c1.position.y = 0.95;
          const c2 = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.28, 16), m); c2.position.y = -0.95; c2.rotation.x = Math.PI;
          const pick = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 2.2, 8), pickMat);
          g.add(shaft, c1, c2, pick);
          g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v3(h.dir).normalize());
          pick.userData.handle = h; picks.push(pick);
        } else {
          const ring = new THREE.Mesh(new THREE.TorusGeometry(h.r || 0.78, 0.025, 8, 64), m);
          const pick = new THREE.Mesh(new THREE.TorusGeometry(h.r || 0.78, 0.11, 6, 48), pickMat);
          g.add(ring, pick);
          g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), v3(h.dir).normalize());
          pick.userData.handle = h; picks.push(pick);
        }
        g.traverse((o) => { o.renderOrder = 40; });
        g.userData.handle = h;
        inner.add(g);
      }
      this.gizmo.add(inner);
      this._giz = { kind, spec, inner, picks, drag: null, D: new THREE.Matrix4() };
    }
    this.requestRender();
  }

  /** Keep the gizmo on its component (M1 pose) and at a constant size on screen. */
  _gizSync() {
    const G = this._giz;
    if (!G) return;
    // the M1 group is positioned through its matrix (setM1Matrix): never updateMatrix() it here
    if (G.spec.followM1) this.gizmo.matrix.copy(this.m1Group.matrix); else this.gizmo.matrix.identity();
    this.gizmo.matrixWorldNeedsUpdate = true;
    const P = v3(G.spec.pivot);
    const Pw = P.clone().applyMatrix4(this.gizmo.matrix);
    const s = Math.max(3, this.camera.position.distanceTo(Pw) * 0.055); // ~10% of the view height
    const M = new THREE.Matrix4().makeTranslation(P.x, P.y, P.z).multiply(new THREE.Matrix4().makeScale(s, s, s));
    G.inner.matrix.copy(G.D).multiply(M);
    G.inner.matrixWorldNeedsUpdate = true;
    // an arrow pointing at the viewer collapses to a dot over the other handles: hide it until the view turns
    const view = Pw.clone().sub(this.camera.position).normalize();
    for (const g of G.inner.children) {
      const h = g.userData.handle;
      if (!h || h.type !== 'move') continue;
      const k = v3(h.dir).normalize().transformDirection(this.gizmo.matrix);
      g.visible = Math.abs(k.dot(view)) < 0.95;
    }
  }

  _gizRay(e) {
    const G = this._giz;
    if (!G || !this.gizmo.visible) return null;
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, this.camera);
    this._gizSync();
    this.gizmo.updateMatrixWorld(true);
    return rc.intersectObjects(G.picks.filter((p) => p.parent.visible), false)[0] || null;
  }

  _px(v) { // world point -> canvas pixels
    const rect = this.canvas.getBoundingClientRect();
    const p = v.clone().project(this.camera);
    return new THREE.Vector2(((p.x + 1) / 2) * rect.width, ((1 - p.y) / 2) * rect.height);
  }

  _gizDown(e) {
    if (e.button !== 0) return;
    const h = this._gizRay(e);
    if (!h) return;
    const G = this._giz, hd = h.object.userData.handle;
    e.stopImmediatePropagation(); e.preventDefault();
    this._down = null;
    if (this.controls) this.controls.enabled = false;
    this.canvas.setPointerCapture(e.pointerId);
    const Mw = this.gizmo.matrix;
    const P = v3(G.spec.pivot), Pw = P.clone().applyMatrix4(Mw);
    const kW = v3(hd.dir).normalize().transformDirection(Mw);
    // pixels per unit of the handle's motion: per mm along an arrow, per radian round a ring
    let rate;
    if (hd.type === 'move') rate = this._px(Pw.clone().add(kW)).sub(this._px(Pw));
    else {
      const q = h.point.clone(), r = q.clone().sub(Pw);
      const tang = kW.clone().cross(r);
      rate = this._px(q.clone().addScaledVector(tang, 0.01)).sub(this._px(q)).multiplyScalar(100);
    }
    // a handle seen end-on would turn a few pixels into a large move: limit the gain to ~3x the face-on rate
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
    const faceOn = this._px(Pw.clone().add(right)).sub(this._px(Pw)).length() * (hd.type === 'move' ? 1 : h.point.distanceTo(Pw));
    // and keep it fine enough for implant work when zoomed out: >= 12 px per mm, >= 4 px per degree
    const minRate = Math.max(0.35 * faceOn, hd.type === 'move' ? 12 : 4 * (180 / Math.PI));
    if (rate.length() > 1e-6 && rate.length() < minRate) rate.setLength(minRate);
    G.drag = { hd, x0: e.clientX, y0: e.clientY, rate, value: 0, P, pointerId: e.pointerId };
    this._gizPreviewTargets();
    if (this.onGizmoStart) this.onGizmoStart(hd);
  }

  _gizMove(e) {
    const G = this._giz;
    if (!G) return;
    if (!G.drag) { // hover feedback
      const h = this._down ? null : this._gizRay(e);
      this.canvas.style.cursor = h ? 'grab' : '';
      return;
    }
    const d = G.drag, r = d.rate, rr = r.lengthSq();
    if (rr < 0.04) return; // the handle points at the viewer: no usable screen direction
    const dm = new THREE.Vector2(e.clientX - d.x0, e.clientY - d.y0);
    let v = dm.dot(r) / rr; // mm, or radians for a ring
    if (d.hd.type === 'turn') v *= 180 / Math.PI;
    if (e.shiftKey) v *= 0.2; // fine adjustment
    const step = d.hd.type === 'turn' ? 1 : 0.1;
    v = Math.round(v / step) * step;
    if (v === d.value) return;
    d.value = v;
    const k = v3(d.hd.dir).normalize();
    if (d.hd.type === 'move') G.D.makeTranslation(k.x * v, k.y * v, k.z * v);
    else {
      const R = new THREE.Matrix4().makeRotationAxis(k, (v * Math.PI) / 180);
      G.D.makeTranslation(d.P.x, d.P.y, d.P.z).multiply(R).multiply(new THREE.Matrix4().makeTranslation(-d.P.x, -d.P.y, -d.P.z));
    }
    for (const t of G.preview || []) { t.obj.matrix.multiplyMatrices(G.D, t.orig); t.obj.matrixWorldNeedsUpdate = true; }
    this.canvas.style.cursor = 'grabbing';
    if (this.onGizmoDrag) this.onGizmoDrag(d.hd, v);
    this.requestRender();
  }

  _gizUp(e, cancel = false) {
    const G = this._giz;
    if (!G || !G.drag) return;
    e.stopImmediatePropagation();
    const d = G.drag;
    G.drag = null;
    try { this.canvas.releasePointerCapture(d.pointerId); } catch { /* already released */ }
    if (this.controls) this.controls.enabled = true;
    this.canvas.style.cursor = '';
    this._down = null;
    if (cancel || !d.value) {
      this._gizCancelPreview(); this.requestRender();
      // a press on a handle without moving is a click: select the component under the pointer (handles can cover it)
      if (!cancel && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 4 && this.pickImplants) {
        const imp = this.hitImplant(e);
        if (imp && this.onPickImplant) this.onPickImplant(imp, e);
      }
      return;
    }
    // keep the preview until the re-evaluated plan replaces the meshes
    if (this.onGizmoCommit) this.onGizmoCommit(d.hd, d.value);
  }

  /** Objects that follow a drag: the selected component (the neck alone when the neck is selected). */
  _gizPreviewTargets() {
    const G = this._giz, out = [];
    const stem = this.m1Group.children.find((c) => c.userData && c.userData.kind === 'stem');
    const objs = G.kind === 'osteotomy' ? (this.ostGroup ? this.ostGroup.children : []) : G.kind === 'cup' ? this.fixedImplant.children : G.kind === 'neck' ? (stem ? stem.children.filter((c) => c.userData && c.userData.part === 'neck') : []) : stem ? [stem] : [];
    for (const o of objs) { o.updateMatrix(); o.matrixAutoUpdate = false; out.push({ obj: o, orig: o.matrix.clone() }); }
    G.preview = out;
  }

  _gizCancelPreview() {
    const G = this._giz;
    if (!G) return;
    for (const t of G.preview || []) { t.obj.matrix.copy(t.orig); t.obj.matrixWorldNeedsUpdate = true; }
    G.preview = null;
    G.D.identity();
  }

  /** Show the plan: resected bones, components, ghosts of the removed bone. */
  setPlan(plan, ev, resected) {
    this.plan = plan; this.ev = ev;
    dispose(this.fixedImplant, true);
    for (const c of [...this.m1Group.children]) if (c.userData && c.userData.kind === 'stem') { this.m1Group.remove(c); dispose(c, true); }
    for (const b of this.bones.values()) {
      if (b.resectedGeo) { b.resectedGeo.dispose(); b.resectedGeo = null; }
      if (b.ghost) { b.ghost.parent && b.ghost.parent.remove(b.ghost); b.ghost.geometry = null; b.ghost = null; }
    }
    for (const m of resected || []) {
      const b = this.bones.get(m.label);
      if (!b) continue;
      b.resectedGeo = geometry(m);
      const gm = new THREE.MeshBasicMaterial({ color: 0xff8a65, wireframe: false, transparent: true, opacity: 0.16, depthWrite: false });
      b.ghost = new THREE.Mesh(b.origGeo, gm);
      b.ghost.userData = { ghost: true };
      (b.mesh.parent || this.root).add(b.ghost);
    }
    this.fixedImplant.add(cupGroup(plan, ev));
    this.m1Group.add(stemGroup(plan, ev));
    this.applyMode();
  }

  setMode(mode) { this.mode = mode; this.applyMode(); }

  /**
   * CMC1 fusion takedown: a = analysis payload with .fusion { ost: { p, n, gap } }, .waferMesh (fusion mass removed
   * between the cuts, shown as a ghost) and .hardwareMesh (plates/screws). null removes them.
   */
  setFusion(a) {
    for (const o of [this.ostGroup, this.hardware, ...(this.extraGhosts || [])]) if (o) { if (o.parent) o.parent.remove(o); dispose(o, true); }
    this.ostGroup = null; this.hardware = null; this.extraGhosts = [];
    const f = a && a.fusion;
    if (f && f.ost) {
      const g = new THREE.Group();
      g.userData = { kind: 'osteotomy' };
      const z = new THREE.Vector3(0, 0, 1);
      const disc = (p, n, r) => {
        const m = new THREE.Mesh(new THREE.CircleGeometry(r, 56), new THREE.MeshBasicMaterial({ color: 0x4dd0e1, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }));
        const pts = [];
        for (let i = 0; i < 64; i++) pts.push(new THREE.Vector3(Math.cos((i / 64) * 2 * Math.PI) * r, Math.sin((i / 64) * 2 * Math.PI) * r, 0));
        m.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x4dd0e1 })));
        m.position.set(p[0], p[1], p[2]);
        m.quaternion.setFromUnitVectors(z, new THREE.Vector3(n[0], n[1], n[2]).normalize());
        m.renderOrder = 4;
        return m;
      };
      const { p, n } = f.ost, gap = f.ost.gap || 0;
      g.add(disc(p, n, 14));
      if (gap > 0.05) g.add(disc([p[0] + n[0] * gap, p[1] + n[1] * gap, p[2] + n[2] * gap], n, 14));
      this.root.add(g);
      this.ostGroup = g;
    }
    if (a && a.waferMesh) {
      const m = new THREE.Mesh(geometry(a.waferMesh), new THREE.MeshBasicMaterial({ color: 0xff8a65, transparent: true, opacity: 0.28, depthWrite: false }));
      m.userData = { ghost: true };
      this.root.add(m);
      this.extraGhosts = [m];
    }
    if (a && a.hardwareMesh) {
      const m = new THREE.Mesh(geometry(a.hardwareMesh), new THREE.MeshStandardMaterial({ color: 0x9fb8d0, emissive: 0x2a4a66, metalness: 0.5, roughness: 0.3 }));
      m.renderOrder = 2;
      m.userData = { hardware: true };
      this.root.add(m);
      this.hardware = m;
    }
    this.applyMode();
  }
  setShowHardware(on) { this.showHardware = on; this.applyMode(); }
  setGhost(on) { this.ghost = on; this.applyMode(); }

  /**
   * Show one side of the joint while a component is being adjusted: the cup alone with the trapezium (metacarpal side
   * hidden), or the stem/neck with the metacarpal moved apart to its pre-op place (trapezium side hidden). null shows
   * everything and reduces the joint again.
   */
  setIsolate(kind, animate = true) {
    const k = kind || null;
    if (k === this.isolate) return;
    this.isolate = k;
    this.applyMode(animate);
  }

  applyMode(animate = false) {
    const pre = this.mode === 'preop';
    const iso = pre ? null : this.isolate, hideTrap = iso === 'stem' || iso === 'neck';
    // placing a fusion osteotomy: on the pre-op (fused) bones, with the hardware, implants hidden
    const preLike = pre || iso === 'osteotomy';
    for (const b of this.bones.values()) {
      b.mesh.geometry = !preLike && b.resectedGeo ? b.resectedGeo : b.origGeo;
      const show = !(hideTrap && b.role === 'trapezium');
      if (b.ghost) b.ghost.visible = !preLike && this.ghost && show;
      b.mesh.visible = show;
    }
    for (const o of this.extraGhosts || []) o.visible = !pre && this.ghost && !hideTrap;
    if (this.hardware) this.hardware.visible = this.showHardware !== false && preLike;
    if (this.ostGroup) this.ostGroup.visible = this.mode !== 'motion' && (iso == null || iso === 'osteotomy');
    this.fixedImplant.visible = !preLike && !hideTrap;
    this.m1Group.visible = iso !== 'cup';
    for (const c of this.m1Group.children) if (c.userData && c.userData.kind === 'stem') c.visible = !preLike;
    if (preLike || !this.ev || hideTrap) this.setM1Matrix(null, true, animate, true);
    else this.setM1Matrix(this.poseMatrix || null, true, animate);
    this.requestRender();
  }

  /** Move the M1 group smoothly to matrix M (the joint parting or reducing). */
  _animateM1To(M, ms = 450) {
    const g = this.m1Group;
    const from = { p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3() };
    const to = { p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3() };
    g.matrix.decompose(from.p, from.q, from.s); M.decompose(to.p, to.q, to.s);
    this._m1Anim = { from, to, t0: performance.now(), ms };
    this.requestRender();
  }

  _stepM1Anim() {
    const A = this._m1Anim;
    if (!A) return;
    const u = Math.min(1, (performance.now() - A.t0) / A.ms), e = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2;
    const p = A.from.p.clone().lerp(A.to.p, e), q = A.from.q.clone().slerp(A.to.q, e);
    this.m1Group.matrix.compose(p, q, new THREE.Vector3(1, 1, 1));
    this.m1Group.matrixWorldNeedsUpdate = true;
    if (u >= 1) this._m1Anim = null;
    this.needsRender = true;
  }

  /**
   * Thumb pose: rotation R (3x3 row-major, about the cup centre) after the post-operative translation.
   * R = null -> post-operative pose as scanned.
   */
  setM1Matrix(R, keep = false, animate = false, preop = false) {
    if (!keep) this.poseMatrix = R;
    const g = this.m1Group;
    g.matrixAutoUpdate = false;
    if (!preop && !keep && (this.isolate === 'stem' || this.isolate === 'neck' || this.isolate === 'osteotomy')) return; // parted for adjustment: stay apart
    if (preop || this.mode === 'preop' || !this.ev) {
      if (animate) this._animateM1To(new THREE.Matrix4()); else { this._m1Anim = null; g.matrix.identity(); }
      this.requestRender(); return;
    }
    const s = this.ev.post.translate, C = this.ev.post.centre;
    const T = new THREE.Matrix4().makeTranslation(s[0], s[1], s[2]);
    let M = T;
    if (R) {
      const Rm = new THREE.Matrix4().set(R[0], R[1], R[2], 0, R[3], R[4], R[5], 0, R[6], R[7], R[8], 0, 0, 0, 0, 1);
      const toC = new THREE.Matrix4().makeTranslation(C[0], C[1], C[2]);
      const fromC = new THREE.Matrix4().makeTranslation(-C[0], -C[1], -C[2]);
      M = toC.multiply(Rm).multiply(fromC).multiply(T);
    }
    if (animate) { this._animateM1To(M); return; }
    this._m1Anim = null;
    g.matrix.copy(M);
    g.matrixWorldNeedsUpdate = true;
    this.requestRender();
  }

  /** Contact markers (world points, already in the posed frame). */
  setContacts(points, color = 0xff2d2d) {
    dispose(this.overlay, true);
    if (!points || !points.length) { this.requestRender(); return; }
    const geo = new THREE.SphereGeometry(0.45, 10, 8);
    const mat = new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.9 });
    const inst = new THREE.InstancedMesh(geo, mat, points.length);
    const m = new THREE.Matrix4();
    points.forEach((p, i) => { m.makeTranslation(p[0], p[1], p[2]); inst.setMatrixAt(i, m); });
    inst.renderOrder = 20;
    this.overlay.add(inst);
    this.requestRender();
  }

  /** Brush cursor sphere. */
  setBrush(p, r) {
    if (!this.brush) {
      this.brush = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), new THREE.MeshBasicMaterial({ color: 0xff5252, transparent: true, opacity: 0.3, depthWrite: false }));
      this.scene.add(this.brush);
    }
    this.brush.visible = !!p;
    if (p) { this.brush.position.copy(v3(p)); this.brush.scale.setScalar(r); }
    this.requestRender();
  }

  hit(e) {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, this.camera);
    const targets = [...this.bones.values()].map((b) => b.mesh).filter((m) => m.visible);
    const h = rc.intersectObjects(targets, false)[0];
    if (!h) return null;
    // a hit on the moving thumb is reported in pre-op coordinates too (edits are stored pre-op)
    const inv = new THREE.Matrix4().copy(h.object.matrixWorld).invert();
    const local = h.point.clone().applyMatrix4(inv);
    return { label: h.object.userData.label, role: h.object.userData.role, point: h.point, local: [local.x, local.y, local.z] };
  }

  setBoneHighlight(label) {
    for (const b of this.bones.values()) b.mesh.material.emissive && b.mesh.material.emissive.setHex(b.mesh.userData.label === label ? 0x553300 : 0x000000);
    this.requestRender();
  }

  setBoneVisible(fn) { for (const b of this.bones.values()) b.mesh.visible = fn(b); this.requestRender(); }

  snapshot(w = 1200, h = 900) {
    const old = this.renderer.getSize(new THREE.Vector2());
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    const gv = this.gizmo.visible; this.gizmo.visible = false; // no handles in the report
    this.render();
    const url = this.canvas.toDataURL('image/jpeg', 0.9);
    this.gizmo.visible = gv;
    this.renderer.setSize(old.x, old.y, false);
    this.camera.aspect = old.x / old.y; this.camera.updateProjectionMatrix();
    this.render();
    return url;
  }
}

function dispose(obj, childrenOnly = false) {
  const kids = [...obj.children];
  for (const c of kids) {
    obj.remove(c);
    c.traverse((o) => { if (o.geometry && !o.userData.ghost) o.geometry.dispose(); if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose()); });
  }
  if (!childrenOnly && obj.parent) obj.parent.remove(obj);
}
