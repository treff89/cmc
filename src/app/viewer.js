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
    this.boneOpacity = 1;
    this.gizmo = new THREE.Group();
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
    this.key.position.copy(this.camera.position);
    if (this.controls) this.key.target.position.copy(this.controls.target);
    this.renderer.render(this.scene, this.camera);
  }

  clear() {
    for (const o of [this.m1Group, this.fixedImplant, this.overlay]) dispose(o, true);
    for (const b of this.bones.values()) { this.root.remove(b.mesh); b.mesh.geometry.dispose(); if (b.ghost) { this.root.remove(b.ghost); } }
    this.bones.clear();
    this.m1Group.position.set(0, 0, 0); this.m1Group.quaternion.identity(); this.m1Group.updateMatrix();
  }

  /** a: analysis payload from the worker. */
  setCase(a) {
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
    this.frameView();
  }

  /** Point the camera from the palmar side with distal up, framing M1 and the trapezium. */
  frameView(dir = 'palmar') {
    const a = this.case;
    if (!a || !a.frame) { this.fitAll(); return; }
    const f = a.frame;
    const c = a.M1 ? v3(a.M1.base).lerp(v3(a.M1.head), 0.25) : new THREE.Vector3();
    const look = dir === 'radial' ? v3(f.radial) : dir === 'dorsal' ? v3(f.palmar).negate() : dir === 'distal' ? v3(f.distal) : v3(f.palmar);
    this._controlsFor(c, look, dir === 'distal' ? v3(f.palmar) : v3(f.distal), 260);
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
    const h = rc.intersectObjects(groups, true)[0];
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

  /** Highlight a component and draw its adjustment directions (arrows: world-space unit vectors with labels). */
  setGizmo(kind, arrows = []) {
    dispose(this.gizmo, true);
    const tint = (g, on) => g && g.traverse((o) => { if (o.material && o.material.emissive) o.material.emissive.setHex(on ? 0x203a5a : 0x000000); });
    for (const g of this.fixedImplant.children) tint(g, kind === 'cup');
    for (const g of this.m1Group.children) if (g.userData && g.userData.kind === 'stem') tint(g, kind === 'stem' || kind === 'neck');
    for (const a of arrows) {
      const ar = new THREE.ArrowHelper(v3(a.dir).normalize(), v3(a.at), a.len || 9, a.color, 2.2, 1.4);
      ar.traverse((o) => { if (o.material) { o.material.depthTest = false; o.material.transparent = true; } o.renderOrder = 30; });
      if (a.followM1) { ar.matrixAutoUpdate = true; this.m1Group.updateMatrixWorld(); ar.applyMatrix4(this.m1Group.matrix); }
      this.gizmo.add(ar);
    }
    this.requestRender();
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
  setGhost(on) { this.ghost = on; this.applyMode(); }

  applyMode() {
    const pre = this.mode === 'preop';
    for (const b of this.bones.values()) {
      b.mesh.geometry = !pre && b.resectedGeo ? b.resectedGeo : b.origGeo;
      if (b.ghost) b.ghost.visible = !pre && this.ghost;
      b.mesh.visible = true;
    }
    this.fixedImplant.visible = !pre;
    for (const c of this.m1Group.children) if (c.userData && c.userData.kind === 'stem') c.visible = !pre;
    if (pre || !this.ev) this.setM1Matrix(null);
    else this.setM1Matrix(this.poseMatrix || null, true);
    this.requestRender();
  }

  /**
   * Thumb pose: rotation R (3x3 row-major, about the cup centre) after the post-operative translation.
   * R = null -> post-operative pose as scanned.
   */
  setM1Matrix(R, keep = false) {
    if (!keep) this.poseMatrix = R;
    const g = this.m1Group;
    g.matrixAutoUpdate = false;
    if (this.mode === 'preop' || !this.ev) { g.matrix.identity(); this.requestRender(); return; }
    const s = this.ev.post.translate, C = this.ev.post.centre;
    const T = new THREE.Matrix4().makeTranslation(s[0], s[1], s[2]);
    let M = T;
    if (R) {
      const Rm = new THREE.Matrix4().set(R[0], R[1], R[2], 0, R[3], R[4], R[5], 0, R[6], R[7], R[8], 0, 0, 0, 0, 1);
      const toC = new THREE.Matrix4().makeTranslation(C[0], C[1], C[2]);
      const fromC = new THREE.Matrix4().makeTranslation(-C[0], -C[1], -C[2]);
      M = toC.multiply(Rm).multiply(fromC).multiply(T);
    }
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
    this.render();
    const url = this.canvas.toDataURL('image/jpeg', 0.9);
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
