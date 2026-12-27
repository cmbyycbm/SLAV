// Bone physics (CBPC/HDT-style but with inter-actor collision + grabbing/pinning) and soft-flesh collision uniforms.
// Everything runs in "game space" (app.world local frame: Skyrim units, Z-up). Tune PHYS rules below.
import * as THREE from 'three';
import { SOFT } from './actor.js';

// helper/duplicate nodes of XPMSE/CBPC skeletons that must not get their own physics
export const PHYS_EXCLUDE = /^CME |^POS |^HDT |Pre(Breast|Butt|RearCalf|FrontThigh|RearThigh)|Scale|Devourment|Anchor|Lag$|Envelope|^Breast$|^Butt$|^Belly$|^Vagina2?$|^Pussy|^Anus$|Deep/i;
export const PHYS = [ // first match wins. type spring = translational jiggle, chain = rotational follow (genitals/tails/hair)
  { re: /^NPC [LR] (Breast|Pec)$/i, type: 'spring', k: 70, c: 6.5, g: 18, max: 5, r: 4 },
  { re: /^NPC [LR] Breast01$|^[LR] Breast0[1-3]$/i, type: 'spring', k: 110, c: 8, g: 6, max: 1.5, r: 3 },
  { re: /^NPC [LR] Butt$/i, type: 'spring', k: 85, c: 7, g: 10, max: 4, r: 5 },
  { re: /^NPC Belly$/i, type: 'spring', k: 90, c: 8, g: 8, max: 3, r: 5 },
  { re: /^NPC [LR] (FrontThigh|RearThigh|RearCalf)/i, type: 'spring', k: 120, c: 9, g: 5, max: 2, r: 4 },
  { re: /^NPC GenitalsScrotum|^NPC [LR] GenitalsScrotum/i, type: 'spring', k: 45, c: 4.5, g: 30, max: 4, r: 3 },
  { re: /Vagina|Labia|Pussy|Clit|Anus/i, type: 'spring', k: 160, c: 10, g: 2, max: 1.2, r: 1.2 },
  { re: /^NPC Genitals0[1-6]/i, type: 'chain', k: 22, c: 3.5, g: 6, r: 1.8 },
  { re: /^(NPC )?Tail ?Bone ?\d+|^Tail\d/i, type: 'chain', k: 4, c: 3.5, g: 45, r: 2 }, // human anims have no tail tracks: let it hang (droop ≈ g/k units)
  { re: /Hair\d|HairBone|Ponytail/i, type: 'chain', k: 6, c: 2, g: 14, r: 1.5 },
];
export const PHYS_GLOBAL = { enabled: true, scale: 1, gravity: 1, collide: true, substeps: 3 };

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4();
export class Physics {
  constructor(app) { this.app = app; this.state = new Map(); this.pins = new Map(); this.grab = null; this.tool = null; this.coll = []; }
  rebuild(actor) {
    const list = [], chains = new Map();
    // only simulate bones that actually drive a mesh (or are close ancestors of one)
    const used = new Set();
    for (const m of actor.meshes()) if (m.skeleton) for (const b of m.skeleton.bones) for (let x = b, i = 0; x && i < 3; x = x.parent, i++) used.add(x);
    for (const b of actor.allBones()) {
      if (PHYS_EXCLUDE.test(b.name) || !used.has(b)) continue;
      const rule = PHYS.find(r => r.re.test(b.name)); if (!rule) continue;
      if (rule.type === 'spring') list.push({ b, rule, p: null, v: new THREE.Vector3() });
      else { // chain: group by rule + name without digits (e.g. all "NPC Genitals0N [Gen0N]")
        const key = PHYS.indexOf(rule) + '|' + b.name.replace(/\d+/g, '#') + '|' + (b.name.match(/\b[LR]\b/) || [''])[0];
        if (!chains.has(key)) chains.set(key, { rule, bones: [] }); chains.get(key).bones.push(b);
      }
    }
    for (const ch of chains.values()) { ch.bones.sort((a, b) => depth(a) - depth(b)); ch.p = []; ch.v = ch.bones.map(() => new THREE.Vector3()); }
    this.state.set(actor, { springs: list, chains: [...chains.values()] });
  }
  // forget particle state (after a pose jump: stage/scene change, teleport) so nothing whips across the scene
  settle(actor) { for (const [a, st] of this.state) if (!actor || a === actor) { for (const s of st.springs) { s.p = null; s.v.set(0, 0, 0); } for (const ch of st.chains) ch.p = []; } }
  toGame(o, out) { return out.copy(o).applyMatrix4(this.inv); }
  boneGame(b, out) { return out.setFromMatrixPosition(b.matrixWorld).applyMatrix4(this.inv); }
  collect() { // collider spheres of all actors in game space
    this.coll = [];
    for (const a of this.app.actors) for (const c of a.colliders()) this.coll.push({ p: this.toGame(c.p, new THREE.Vector3()), r: c.r / this.app.unit, actor: a, bone: c.bone });
    if (this.tool) this.coll.push({ p: this.tool.p.clone(), r: this.tool.r, actor: null });
  }
  collide(p, r, actor, bone) {
    if (!PHYS_GLOBAL.collide) return;
    for (const c of this.coll) {
      if (c.actor === actor && (c.bone === bone?.parent || c.bone === bone || isNear(c.bone, bone))) continue;
      _v.subVectors(p, c.p); const L = _v.length(), R = c.r + r;
      if (L < R && L > 1e-4) p.addScaledVector(_v, (R - L) / L);
    }
  }
  step(dt) {
    this.inv = _m.copy(this.app.world.matrixWorld).invert().clone();
    this.collect();
    if (!PHYS_GLOBAL.enabled) return;
    const n = PHYS_GLOBAL.substeps, h = Math.min(dt, 1 / 30) / n, G = new THREE.Vector3(0, 0, -PHYS_GLOBAL.gravity);
    for (const [actor, st] of this.state) {
      if (!actor.root.parent) { this.state.delete(actor); continue; }
      // springs
      for (const s of st.springs) {
        const { b, rule } = s, tgt = this.boneGame(b, new THREE.Vector3());
        if (!s.p) s.p = tgt.clone();
        const pin = this.pins.get(b), grabbed = this.grab && this.grab.bone === b;
        for (let i = 0; i < n; i++) {
          const a = _w.subVectors(tgt, s.p).multiplyScalar(rule.k * PHYS_GLOBAL.scale).addScaledVector(s.v, -rule.c).addScaledVector(G, rule.g);
          s.v.addScaledVector(a, h); s.p.addScaledVector(s.v, h);
        }
        if (grabbed) s.p.lerp(this.grab.target, 0.6); else if (pin) s.p.copy(pin);
        this.collide(s.p, rule.r, actor, b);
        const off = _v.subVectors(s.p, tgt), max = (grabbed || pin) ? rule.max * 3 : rule.max;
        if (off.length() > max) { off.setLength(max); s.p.copy(tgt).add(off); s.v.multiplyScalar(0.5); }
        // apply offset in parent space
        const pm = new THREE.Matrix4().multiplyMatrices(this.inv, b.parent.matrixWorld), pq = new THREE.Quaternion(); pm.decompose(_w, pq, new THREE.Vector3());
        const ps = b.parent.getWorldScale(new THREE.Vector3()).x / this.app.unit || 1;
        b.position.add(off.applyQuaternion(pq.invert()).divideScalar(ps)); b.updateMatrixWorld(true);
      }
      // chains
      for (const ch of st.chains) {
        const { bones, rule } = ch; if (bones.length < 1) continue;
        const anim = bones.map(b => this.boneGame(b, new THREE.Vector3()));
        const tip = bones[bones.length - 1], tipChild = tip.children.find(x => x.isBone);
        const tipAnim = tipChild ? this.boneGame(tipChild, new THREE.Vector3()) : anim[anim.length - 1].clone().add(_v.subVectors(anim[anim.length - 1], anim[anim.length - 2] || anim[0]).multiplyScalar(0.8));
        const pts = [...anim, tipAnim];
        if (!ch.p.length || ch.p.length !== pts.length) { ch.p = pts.map(p => p.clone()); ch.v = pts.map(() => new THREE.Vector3()); }
        ch.p[0].copy(pts[0]);
        for (let i = 1; i < pts.length; i++) {
          const bone = bones[Math.min(i, bones.length - 1)];
          for (let k = 0; k < n; k++) {
            const a = _w.subVectors(pts[i], ch.p[i]).multiplyScalar(rule.k * PHYS_GLOBAL.scale).addScaledVector(ch.v[i], -rule.c).addScaledVector(G, rule.g);
            ch.v[i].addScaledVector(a, h); ch.p[i].addScaledVector(ch.v[i], h);
          }
          const pin = this.pins.get(bones[i] || tipChild);
          if (this.grab && (this.grab.bone === bones[i] || (i === pts.length - 1 && this.grab.bone === tip))) ch.p[i].lerp(this.grab.target, 0.5); else if (pin) ch.p[i].copy(pin);
          this.collide(ch.p[i], rule.r, actor, bone);
          const L = pts[i].distanceTo(pts[i - 1]); _v.subVectors(ch.p[i], ch.p[i - 1]); if (_v.lengthSq() > 1e-8) ch.p[i].copy(ch.p[i - 1]).addScaledVector(_v.normalize(), L);
        }
        // rotate bones to follow particles (top-down)
        for (let i = 0; i < bones.length; i++) {
          const b = bones[i], from = this.boneGame(b, new THREE.Vector3());
          const childNow = i + 1 < bones.length ? this.boneGame(bones[i + 1], new THREE.Vector3()) : (tipChild ? this.boneGame(tipChild, new THREE.Vector3()) : null);
          if (!childNow) continue;
          const d0 = childNow.sub(from).normalize(), d1 = _v.subVectors(ch.p[i + 1], from).normalize();
          if (d0.dot(d1) > 0.99999) continue;
          const qg = new THREE.Quaternion().setFromUnitVectors(d0, d1); // game-space delta
          const wq = new THREE.Quaternion(); this.app.world.getWorldQuaternion(wq);
          const qw = wq.clone().multiply(qg).multiply(wq.clone().invert()); // to three world
          const bw = b.getWorldQuaternion(new THREE.Quaternion()), pw = b.parent.getWorldQuaternion(new THREE.Quaternion());
          b.quaternion.copy(pw.invert().multiply(qw.multiply(bw))); b.updateMatrixWorld(true);
        }
      }
    }
  }
  // per-mesh soft collision spheres (called from onBeforeRender)
  softUniforms(actor, mesh) {
    const u = mesh.material.userData.soft; if (!u) return;
    u.uSoft.value = SOFT.enabled ? SOFT.strength : 0;
    const arr = u.uSph.value; let k = 0;
    if (SOFT.enabled && this.coll.length) {
      const inv = _m.copy(mesh.matrixWorld).invert(); const s = 1 / (actor.root.scale.x || 1);
      const toMesh = new THREE.Matrix4().multiplyMatrices(inv, this.app.world.matrixWorld);
      const center = actor.root.position;
      const cand = this.coll.filter(c => c.actor !== actor).map(c => ({ c, d: c.p.distanceToSquared(center) })).sort((a, b) => a.d - b.d);
      for (const { c } of cand) { if (k >= arr.length) break; _v.copy(c.p).applyMatrix4(toMesh); arr[k++].set(_v.x, _v.y, _v.z, c.r * s * 1.05); }
    }
    for (; k < arr.length; k++) arr[k].w = 0;
  }
}
const depth = b => { let d = 0; for (let x = b; x.parent; x = x.parent) d++; return d; };
const isNear = (a, b) => { if (!a || !b) return false; for (let x = b, i = 0; x && i < 3; x = x.parent, i++) if (x === a) return true; return false; };

// CCD IK: rotate up to n ancestors of `end` so it reaches `target` (three world space)
export function solveIK(end, target, n = 2, iters = 10) {
  const chain = []; for (let x = end.parent, i = 0; x && x.isBone && i < n; x = x.parent, i++) chain.push(x);
  const e = new THREE.Vector3(), j = new THREE.Vector3(), q = new THREE.Quaternion(), pw = new THREE.Quaternion(), bw = new THREE.Quaternion();
  for (let it = 0; it < iters; it++) {
    for (const b of chain) {
      end.getWorldPosition(e); b.getWorldPosition(j);
      const v1 = e.sub(j).normalize(), v2 = target.clone().sub(j).normalize(); if (v1.dot(v2) > 0.9999) continue;
      q.setFromUnitVectors(v1, v2); b.getWorldQuaternion(bw); b.parent.getWorldQuaternion(pw);
      b.quaternion.copy(pw.invert().multiply(q.multiply(bw))); b.updateMatrixWorld(true);
    }
    if (end.getWorldPosition(e).distanceTo(target) < 0.002) break;
  }
}
