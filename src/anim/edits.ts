/** Non-destructive animation edits. Source HKX files are never changed; edits are layered on top and can be exported. */
import { Quaternion } from 'three';
import type { Clip } from './clip';
import type { Scene } from '../library/library';

/** Pose key: rotation (quaternion) and translation added in the bone's local space at time t (seconds). */
export interface PoseKey { t: number; q: [number, number, number, number]; p: [number, number, number] }
export type PoseLayer = Record<string, PoseKey[]>;
export interface SlotEdit { offset?: [number, number, number, number]; stageOffsets?: Record<number, [number, number, number, number]>; layers?: Record<number, PoseLayer> }
export interface AnimEdit { name?: string; tags?: string[]; notes?: string; timers?: Record<number, number>; speeds?: Record<number, number>; slots?: Record<number, SlotEdit> }

export const isEmpty = (e: AnimEdit) => !Object.values(e).some(v => v !== undefined && (typeof v !== 'object' || Object.keys(v).length));
export const timerOf = (s: Scene, e: AnimEdit, stage: number, fallback: number) => e.timers?.[stage] ?? s.timers[stage] ?? fallback;
/** side, forward, up, rotation */
export function offsetOf(s: Scene, e: AnimEdit, slot: number, stage: number): [number, number, number, number] {
  const a = s.slots[slot]?.stages[stage]?.offset ?? [0, 0, 0, 0], b = e.slots?.[slot]?.offset, c = e.slots?.[slot]?.stageOffsets?.[stage];
  return a.map((v, i) => v + (b?.[i] ?? 0) + (c?.[i] ?? 0)) as [number, number, number, number];
}
export function setKey(layer: PoseLayer, bone: string, key: PoseKey, snap = 1 / 60) {
  const l = layer[bone] ??= [], i = l.findIndex(k => Math.abs(k.t - key.t) < snap); if (i >= 0) l[i] = { ...key, t: l[i].t }; else { l.push(key); l.sort((a, b) => a.t - b.t); }
}
const A = new Quaternion(), B = new Quaternion();
export function sampleKeys(keys: PoseKey[], t: number, q: Quaternion, p: { x: number; y: number; z: number }) {
  let i = keys.findIndex(k => k.t > t); if (i < 0) i = keys.length; const a = keys[Math.max(0, i - 1)], b = keys[Math.min(keys.length - 1, i)], u = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0, s = u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u);
  q.copy(A.fromArray(a.q)).slerp(B.fromArray(b.q), s); p.x = a.p[0] + (b.p[0] - a.p[0]) * s; p.y = a.p[1] + (b.p[1] - a.p[1]) * s; p.z = a.p[2] + (b.p[2] - a.p[2]) * s;
}
/** Bake a pose layer into a new clip for export. */
export function bake(c: Clip, layer?: PoseLayer): Clip {
  const data = c.data.slice(), q = new Quaternion(), r = new Quaternion(), p = { x: 0, y: 0, z: 0 }, n = c.bones.length;
  for (const [bone, keys] of Object.entries(layer ?? {})) {
    const b = c.bones.indexOf(bone); if (b < 0 || !keys.length) continue;
    for (let f = 0; f < c.frames; f++) { const o = (f * n + b) * 10; sampleKeys(keys, c.frames > 1 ? f / (c.frames - 1) * c.duration : 0, q, p); r.fromArray(data, o + 3).multiply(q).toArray(data, o + 3); data[o] += p.x; data[o + 1] += p.y; data[o + 2] += p.z; }
  }
  return { ...c, data };
}
