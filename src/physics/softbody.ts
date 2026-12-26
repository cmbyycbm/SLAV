import * as THREE from 'three';
import type { Actor } from '../actors/actor';
import { UNIT } from '../core/units';
import { MAX_CONTACTS, MAX_REGIONS } from './shader';
import builtin from './rules.json';
import { boneGroup } from './hdt';

export interface SpringRule { id: string; stiffness: number; damping: number; gravity: number; max: number }
export interface BoneRule extends SpringRule { match: string }
export interface RegionRule extends SpringRule { bone: string; offset: number[]; radius: number; unless?: string }
export interface PhysicsRules { families: string; softness?: { match: string; value: number }[]; bones?: BoneRule[]; regions?: RegionRule[] }
export interface PhysicsTweak { amount?: number; stiffness?: number; damping?: number }

const rules: PhysicsRules[] = [...(builtin as PhysicsRules[])]; let extra: PhysicsRules[] = [];
/** Rules from mods are checked first, so they override built-in ones with the same id. */
export const setModRules = (r: PhysicsRules[]) => { extra = r.filter(x => { try { new RegExp(x.families); return true; } catch { return false; } }); };
const forFamily = (f: string) => [...extra, ...rules].filter(r => new RegExp(r.families, 'i').test(f));
export function softnessOf(family: string, bone: string) { for (const r of forFamily(family)) for (const s of r.softness ?? []) if (new RegExp(s.match, 'i').test(bone)) return s.value; return 0.7; }

export interface Capsule { bone: THREE.Bone; a: THREE.Vector3; b: THREE.Vector3; r: number; /** world */ wa: THREE.Vector3; wb: THREE.Vector3; wr: number }
export interface Spring { rule: SpringRule & Partial<RegionRule>; bone: THREE.Bone; local?: THREE.Vector3; pos: THREE.Vector3; vel: THREE.Vector3; target: THREE.Vector3; prev: THREE.Vector3; live: boolean }

const STEP = 1 / 120, T = new THREE.Vector3(), U = new THREE.Vector3(), C = new THREE.Vector3();
export function closest(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3, out: THREE.Vector3) { out.subVectors(b, a); const l = out.lengthSq(), t = l ? THREE.MathUtils.clamp(T.subVectors(p, a).dot(out) / l, 0, 1) : 0; return out.multiplyScalar(t).add(a); }

export class SoftBody {
  springs: Spring[] = []; capsules: Capsule[] = []; private acc = 0;
  constructor(private actor: Actor) {
    const names = [...actor.bones.keys()], seen = new Set<string>(), bones = [...actor.bones.values()], add = (rule: Spring['rule'], bone: THREE.Bone, local?: THREE.Vector3) => { this.springs.push({ rule, bone, local, pos: new THREE.Vector3(), vel: new THREE.Vector3(), target: new THREE.Vector3(), prev: new THREE.Vector3(), live: false }); };
    for (const set of forFamily(actor.profile.family)) {
      // only bones that move skin are worth simulating; without them the matching soft region takes over
      for (const r of set.bones ?? []) for (const b of bones) if (!seen.has(b.name) && new RegExp(r.match, 'i').test(b.name) && actor.weighted.has(b.name)) { seen.add(b.name); add(r, b); }
      for (const r of set.regions ?? []) {
        if (seen.has('#' + r.id) || (r.unless && names.some(n => actor.weighted.has(n) && new RegExp(r.unless!, 'i').test(n)))) continue;
        const m = /^\/(.*)\/i$/.exec(r.bone), hits = m ? names.filter(n => new RegExp(m[1], 'i').test(n) && actor.weighted.has(n)) : [], bone = actor.bones.get(m ? hits[hits.length >> 1] : r.bone); if (!bone) continue;
        // offsets are given in model space (x right, y forward, z up) and stored relative to the bone's rest pose
        seen.add('#' + r.id); const rest = actor.restWorld.get(bone.name)!; add(r, bone, new THREE.Vector3().setFromMatrixPosition(rest).add(U.fromArray(r.offset)).applyMatrix4(rest.clone().invert()));
      }
    }
    // bones named by the mesh's own physics file and not covered by a rule
    for (const h of actor.hdt.values()) { const b = actor.bones.get(h.name); if (b && !seen.has(b.name) && actor.weighted.has(b.name)) { seen.add(b.name); add({ id: boneGroup(b.name), stiffness: 280, damping: 6 + 8 * Math.min(1, h.damping), gravity: 0.15 * Math.min(2, Math.max(0, h.gravity)), max: 2.5 }, b); } }
  }
  reset() { for (const s of this.springs) s.live = false; }

  updateCapsules() { for (const c of this.capsules) { c.wa.copy(c.a).applyMatrix4(c.bone.matrixWorld); c.wb.copy(c.b).applyMatrix4(c.bone.matrixWorld); c.wr = c.r * c.bone.matrixWorld.getMaxScaleOnAxis(); } }

  /** Moves springs toward their animated position. Call after the pose is applied and every actor's capsules are updated. */
  step(dt: number, others: Capsule[], tweaks: Record<string, PhysicsTweak>, jiggle: number, dent: number, enabled: boolean) {
    const u = this.actor.uniforms; let n = 0;
    for (const s of this.springs) { s.target.copy(s.local ?? U.set(0, 0, 0)).applyMatrix4(s.bone.matrixWorld); if (!s.live || s.pos.distanceTo(s.target) > 0.6) { s.pos.copy(s.target); s.prev.copy(s.target); s.vel.set(0, 0, 0); s.live = true; } }
    if (enabled) {
      this.acc = Math.min(this.acc + dt, STEP * 8); const steps = Math.floor(this.acc / STEP); this.acc -= steps * STEP;
      for (let i = 1; i <= steps; i++) for (const s of this.springs) {
        const tw = tweaks[s.rule.id], k = s.rule.stiffness * (tw?.stiffness ?? 1), c = s.rule.damping * (tw?.damping ?? 1), max = s.rule.max * UNIT * (tw?.amount ?? 1) * jiggle, aim = U.lerpVectors(s.prev, s.target, i / steps);
        s.vel.addScaledVector(T.subVectors(aim, s.pos), k * STEP); s.vel.y -= 9.8 * s.rule.gravity * STEP; s.vel.multiplyScalar(Math.max(0, 1 - c * STEP)); s.pos.addScaledVector(s.vel, STEP);
        const reach = s.rule.radius ? s.rule.radius * UNIT * 0.35 : 2 * UNIT;
        for (const o of others) { closest(s.pos, o.wa, o.wb, C); const d = s.pos.distanceTo(C), min = o.wr + reach; if (d < min && d > 1e-6) { T.subVectors(s.pos, C).divideScalar(d); s.pos.addScaledVector(T, (min - d) * 0.5); const v = s.vel.dot(T); if (v < 0) s.vel.addScaledVector(T, -v); } }
        T.subVectors(s.pos, aim); const d = T.length(); if (d > max) { s.pos.copy(aim).addScaledVector(T, max / d); s.vel.multiplyScalar(0.8); }
      }
      if (steps) for (const s of this.springs) s.prev.copy(s.target);
      for (const s of this.springs) {
        if (s.local) { if (n < MAX_REGIONS) { u.uRegion.value[n].set(s.target.x, s.target.y, s.target.z, s.rule.radius! * UNIT * this.actor.scale); u.uRegionD.value[n++].subVectors(s.pos, s.target); } }
        else if (s.bone.parent) { s.bone.position.copy(s.bone.parent.worldToLocal(U.copy(s.pos))); s.bone.updateMatrixWorld(true); }
      }
    } else this.reset();
    u.uRegionN.value = n; u.uDent.value = dent;
    // broad phase: only send capsules that can touch this body
    let k = 0;
    if (dent > 0) for (const o of others) { if (k >= MAX_CONTACTS) break; if (this.capsules.some(c => segDist(c, o) < c.wr + o.wr * 1.3)) { u.uCapA.value[k].set(o.wa.x, o.wa.y, o.wa.z, o.wr); u.uCapB.value[k++].set(o.wb.x, o.wb.y, o.wb.z, 0); } }
    u.uCapN.value = k;
  }
}
const P = new THREE.Vector3(), Q = new THREE.Vector3();
/** Cheap upper bound of the distance between two capsules' axes, sampled along each segment. */
function segDist(a: Capsule, b: Capsule) { let m = Infinity; for (let i = 0; i <= 2; i++) { P.lerpVectors(a.wa, a.wb, i / 2); m = Math.min(m, closest(P, b.wa, b.wb, Q).distanceTo(P)); P.lerpVectors(b.wa, b.wb, i / 2); m = Math.min(m, closest(P, a.wa, a.wb, Q).distanceTo(P)); } return m; }
