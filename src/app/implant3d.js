// three.js geometry of the planned components, in world coordinates (mm).
import * as THREE from 'three';
import { SYSTEMS, cupOf, stemOf, neckOf, val, cupProfile, stemSection } from '../cmc/implants.js';

const METAL_TI = new THREE.MeshStandardMaterial({ color: 0xb9c2cc, metalness: 0.6, roughness: 0.35 });
const METAL_SS = new THREE.MeshStandardMaterial({ color: 0xd9dee4, metalness: 0.75, roughness: 0.25 });
const PE = new THREE.MeshStandardMaterial({ color: 0xf3f0e6, metalness: 0, roughness: 0.6 });
const HA = new THREE.MeshStandardMaterial({ color: 0x9aa6a0, metalness: 0.2, roughness: 0.8 });

const v3 = (p) => new THREE.Vector3(p[0], p[1], p[2]);

/** Orient an object whose local +Y is its axis so that +Y = `axis`, placed at `pos`. */
function place(obj, pos, axis) {
  obj.position.copy(v3(pos));
  obj.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v3(axis).normalize());
  return obj;
}

/** Cup (fixed with the trapezium): outer shell + liner. */
export function cupGroup(plan, ev) {
  const sys = SYSTEMS[plan.system] || SYSTEMS.touch;
  const cup = cupOf(sys, plan.cup.id);
  const prof = cupProfile(sys, cup, 32);
  const g = new THREE.Group();
  // outer shell (profile from rim to pole) + inner hemisphere (bearing) closing at the rim
  const R = val(cup.d) / 2, Ri = (val(sys.cupInner) || 7) / 2;
  const outline = [];
  // inner surface from the pole (0, -Ri) to the rim (Ri, 0), then the rim face to R, then outer down to the pole
  for (let i = 0; i <= 12; i++) { const a = (i / 12) * (Math.PI / 2); outline.push(new THREE.Vector2(Math.max(0.001, Ri * Math.sin(a)), -Ri * Math.cos(a))); }
  outline.push(new THREE.Vector2(R, 0));
  for (const [r, z] of prof) outline.push(new THREE.Vector2(Math.max(0.001, r), z));
  outline.reverse();
  const lathe = new THREE.Mesh(new THREE.LatheGeometry(outline, 48), METAL_SS.clone());
  lathe.material.side = THREE.DoubleSide;
  g.add(lathe);
  // coated band (titanium + HA) on the outer surface: a slightly larger translucent sleeve
  const sleeve = new THREE.Mesh(new THREE.LatheGeometry(prof.map(([r, z]) => new THREE.Vector2(Math.max(0.001, r + 0.05), z)), 48), HA.clone());
  sleeve.material.transparent = true; sleeve.material.opacity = 0.35;
  g.add(sleeve);
  // liner (dual mobility polyethylene): sphere of the liner OD, mostly inside the cup
  const lo = (val(sys.liner && sys.liner.od) || 7) / 2;
  const liner = new THREE.Mesh(new THREE.SphereGeometry(lo * 0.98, 32, 20), PE.clone());
  g.add(liner);
  place(g, ev.cup.rim, ev.cup.axis);
  g.userData = { kind: 'cup' };
  return g;
}

/** Stem + neck + head (move with the M1). Built at the pre-op M1 position; the caller applies the M1 pose. */
export function stemGroup(plan, ev) {
  const sys = SYSTEMS[plan.system] || SYSTEMS.touch;
  const stem = stemOf(sys, plan.stem.id), neck = neckOf(sys, plan.neck.id);
  const g = new THREE.Group();
  const st = ev.stem;
  // stem: lofted elliptic sections along +axis (into the M1) from the top
  const L = val(stem.length), nS = 26, nR = 20;
  const pos = [], idx = [];
  const T = st.top, ax = st.axis, w = st.wDir, d = st.dDir;
  for (let i = 0; i <= nS; i++) {
    const t = (i / nS) * L * 0.999;
    const sec = stemSection(stem, t) || { w: 1, d: 1 };
    for (let k = 0; k < nR; k++) {
      const ph = (k / nR) * 2 * Math.PI;
      // trilobe-ish: flatten the dorsal side a little
      const cw = Math.cos(ph) * sec.w / 2, cd = Math.sin(ph) * sec.d / 2 * (Math.sin(ph) < 0 ? 0.85 : 1);
      pos.push(T[0] + ax[0] * t + w[0] * cw + d[0] * cd, T[1] + ax[1] * t + w[1] * cw + d[1] * cd, T[2] + ax[2] * t + w[2] * cw + d[2] * cd);
    }
  }
  for (let i = 0; i < nS; i++) for (let k = 0; k < nR; k++) {
    const a = i * nR + k, b = i * nR + ((k + 1) % nR), c = a + nR, e = b + nR;
    idx.push(a, c, b, b, c, e);
  }
  // caps
  const tip = [T[0] + ax[0] * L, T[1] + ax[1] * L, T[2] + ax[2] * L];
  const ci = pos.length / 3; pos.push(...tip);
  const ct = pos.length / 3; pos.push(...T);
  for (let k = 0; k < nR; k++) { idx.push(nS * nR + k, ci, nS * nR + ((k + 1) % nR)); idx.push(k, (k + 1) % nR, ct); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx); geo.computeVertexNormals();
  const sm = new THREE.Mesh(geo, METAL_TI.clone()); sm.material.side = THREE.DoubleSide;
  g.add(sm);
  // collar
  const collar = place(new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, 1.0, 32), METAL_TI.clone()), [T[0] - ax[0] * 0.5, T[1] - ax[1] * 0.5, T[2] - ax[2] * 0.5], ax);
  g.add(collar);
  // neck shaft from the collar to the head centre
  const H = ev.neck.head, nd = ev.neck.dir, nl = ev.neck.length;
  const mid = [T[0] + nd[0] * nl / 2, T[1] + nd[1] * nl / 2, T[2] + nd[2] * nl / 2];
  const shaft = place(new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.4, nl, 20), METAL_SS.clone()), mid, nd);
  shaft.userData = { part: 'neck' };
  g.add(shaft);
  const head = new THREE.Mesh(new THREE.SphereGeometry((val(sys.head) || 4) / 2, 24, 16), METAL_SS.clone());
  head.position.copy(v3(H));
  head.userData = { part: 'neck' };
  g.add(head);
  g.userData = { kind: 'stem', neck: neck.label };
  return g;
}
