/**
 * Built-in demo pack: an original wooden mannequin and hound, generated in code and written out as real NIF, HKX, OSD and SLAL files.
 * It goes through exactly the same loaders as a mod, so it doubles as an example pack and as an end-to-end test.
 */
import { Euler, Quaternion } from 'three';
import { writeNif, type OutNode, type OutShape } from '../formats/nifWriter';
import { writeHkx } from '../formats/hkxWriter';
import { writeOsd, type Morph } from '../formats/morphs';
import { fromLatin1 } from '../formats/binary';
import type { HkSkeleton } from '../formats/hkx';
import type { VEntry, Vfs } from '../core/vfs';

type V3 = [number, number, number]; type Rig = [name: string, parent: string, at: V3][];
const HUMAN: Rig = [['NPC Root [Root]', '', [0, 0, 0]], ['NPC COM [COM ]', 'NPC Root [Root]', [0, 0, 68]], ['NPC Pelvis [Pelv]', 'NPC COM [COM ]', [0, 0, 0]], ['NPC Spine [Spn0]', 'NPC COM [COM ]', [0, 0, 6]], ['NPC Spine1 [Spn1]', 'NPC Spine [Spn0]', [0, 0, 9]], ['NPC Spine2 [Spn2]', 'NPC Spine1 [Spn1]', [0, 0, 10]], ['NPC Neck [Neck]', 'NPC Spine2 [Spn2]', [0, 0, 18]], ['NPC Head [Head]', 'NPC Neck [Neck]', [0, 1, 7]],
  ...(['L', 'R'] as const).flatMap((s): Rig => { const x = s === 'L' ? -1 : 1; return [[`NPC ${s} Thigh [${s}Thg]`, 'NPC Pelvis [Pelv]', [6.5 * x, 0, -3]], [`NPC ${s} Calf [${s}Clf]`, `NPC ${s} Thigh [${s}Thg]`, [0.5 * x, 0, -30]], [`NPC ${s} Foot [${s}Ft ]`, `NPC ${s} Calf [${s}Clf]`, [0, -1, -29]], [`NPC ${s} UpperArm [${s}Uar]`, 'NPC Spine2 [Spn2]', [12.5 * x, 0, 13]], [`NPC ${s} Forearm [${s}Lar]`, `NPC ${s} UpperArm [${s}Uar]`, [5 * x, 0, -19]], [`NPC ${s} Hand [${s}Hnd]`, `NPC ${s} Forearm [${s}Lar]`, [3 * x, 1, -17]]]; })];
const HOUND: Rig = [['NPC Root [Root]', '', [0, 0, 0]], ['Hound_COM', 'NPC Root [Root]', [0, 0, 40]], ['Hound_Pelvis', 'Hound_COM', [0, -14, 0]], ['Hound_Spine1', 'Hound_COM', [0, 0, 1]], ['Hound_Spine2', 'Hound_Spine1', [0, 16, 1]], ['Hound_Neck', 'Hound_Spine2', [0, 8, 5]], ['Hound_Head', 'Hound_Neck', [0, 9, 9]], ['Hound_Tail1', 'Hound_Pelvis', [0, -7, 4]], ['Hound_Tail2', 'Hound_Tail1', [0, -9, 3]], ['Hound_Tail3', 'Hound_Tail2', [0, -8, 4]],
  ...(['L', 'R'] as const).flatMap((s): Rig => { const x = s === 'L' ? -5.5 : 5.5; return [[`Hound_${s}BackLeg1`, 'Hound_Pelvis', [x, 0, -2]], [`Hound_${s}BackLeg2`, `Hound_${s}BackLeg1`, [0, -4, -19]], [`Hound_${s}FrontLeg1`, 'Hound_Spine2', [x, 1, -3]], [`Hound_${s}FrontLeg2`, `Hound_${s}FrontLeg1`, [0, 0, -20]]]; })];
const WORLD = (r: Rig) => { const m = new Map<string, V3>(); for (const [n, p, a] of r) { const q = m.get(p) ?? [0, 0, 0]; m.set(n, [q[0] + a[0], q[1] + a[1], q[2] + a[2]]); } return m; };

/** Lofted tubes: rings along a path, each with an elliptic radius and one or two bone weights. */
class Mesh {
  pos: number[] = []; nor: number[] = []; uv: number[] = []; idx: number[] = []; si: number[] = []; sw: number[] = [];
  constructor(private rig: Rig) {}
  tube(rings: { c: V3; rx: number; ry: number; w: [string, number][] }[], seg = 20) {
    const start = this.pos.length / 3, n = rings.length;
    rings.forEach(({ c, rx, ry, w }, i) => {
      const a = rings[Math.max(0, i - 1)].c, b = rings[Math.min(n - 1, i + 1)].c, d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d) || 1, t = d.map(x => x / l), up = Math.abs(t[1]) > 0.8 ? [0, 0, 1] : [0, 1, 0];
      let s = [t[1] * up[2] - t[2] * up[1], t[2] * up[0] - t[0] * up[2], t[0] * up[1] - t[1] * up[0]]; const sl = Math.hypot(...s); s = s.map(x => x / sl); const f = [s[1] * t[2] - s[2] * t[1], s[2] * t[0] - s[0] * t[2], s[0] * t[1] - s[1] * t[0]];
      for (let k = 0; k <= seg; k++) { const u = k / seg * Math.PI * 2, x = Math.cos(u), y = Math.sin(u); for (let q = 0; q < 3; q++) this.pos.push(c[q] + s[q] * x * rx + f[q] * y * ry); this.nor.push(0, 0, 0); this.uv.push(k / seg, i / n); for (let q = 0; q < 4; q++) { this.si.push(w[q] ? this.rig.findIndex(r => r[0] === w[q][0]) : 0); this.sw.push(w[q]?.[1] ?? 0); } }
    });
    const row = seg + 1; for (let i = 0; i < n - 1; i++) for (let k = 0; k < seg; k++) { const a = start + i * row + k, b = a + 1, c = a + row, d = c + 1; this.idx.push(a, b, c, b, d, c); }
  }
  /** Straight limb between joints, with smooth caps and blended ends. */
  limb(a: V3, b: V3, ra: number, rb: number, bone: string, before?: string, after?: string, flat = 1) {
    const N = 12, L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), rings = []; for (let i = -3; i <= N + 3; i++) { const e = i < 0 ? i / 3 : i > N ? (i - N) / 3 : 0, cap = Math.sqrt(Math.max(0, 1 - e * e)), u = Math.min(1, Math.max(0, i / N)), r = ra + (rb - ra) * u, t = u + e * (e < 0 ? ra : rb) / L * 0.9, mix = 0.5 * Math.max(0, 1 - (u < 0.5 ? u : 1 - u) * 6), o = u < 0.5 ? before : after; rings.push({ c: a.map((x, k) => x + (b[k] - x) * t) as V3, rx: Math.max(0.01, r * cap), ry: Math.max(0.01, r * cap * flat), w: (o ? [[bone, 1 - mix], [o, mix]] : [[bone, 1]]) as [string, number][] }); } this.tube(rings);
  }
  shape(name: string): OutShape {
    const { pos, idx, nor } = this; for (let i = 0; i < idx.length; i += 3) { const [a, b, c] = [idx[i] * 3, idx[i + 1] * 3, idx[i + 2] * 3], e = [0, 1, 2].map(k => pos[b + k] - pos[a + k]), f = [0, 1, 2].map(k => pos[c + k] - pos[a + k]), n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]]; for (const o of [a, b, c]) for (let k = 0; k < 3; k++) nor[o + k] += n[k]; }
    for (let i = 0; i < nor.length; i += 3) { const l = Math.hypot(nor[i], nor[i + 1], nor[i + 2]) || 1; for (let k = 0; k < 3; k++) nor[i + k] /= l; }
    const w = WORLD(this.rig); return { name, positions: Float32Array.from(pos), normals: Float32Array.from(nor), uvs: Float32Array.from(this.uv), indices: Uint32Array.from(idx), skinIndex: Uint16Array.from(this.si), skinWeight: Float32Array.from(this.sw), glossiness: 60, bones: this.rig.map(([n], i) => ({ node: i + 1, inverse: { r: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: w.get(n)!.map(x => -x) } })) };
  }
}
const nodes = (r: Rig): OutNode[] => [{ name: 'Scene Root', parent: -1, t: [0, 0, 0] }, ...r.map(([name, p, t]) => ({ name, parent: p ? r.findIndex(x => x[0] === p) + 1 : 0, t }))];
const skeleton = (r: Rig): HkSkeleton => ({ name: r[0][0], bones: r.map(b => b[0]), parents: Int16Array.from(r, b => r.findIndex(x => x[0] === b[1])), reference: Float32Array.from(r.flatMap(b => [...b[2], 0, 0, 0, 1, 1, 1, 1])) });

function mannequin() {
  const w = WORLD(HUMAN), m = new Mesh(HUMAN), P = 'NPC Pelvis [Pelv]', S0 = 'NPC Spine [Spn0]', S1 = 'NPC Spine1 [Spn1]', S2 = 'NPC Spine2 [Spn2]', N = 'NPC Neck [Neck]', H = 'NPC Head [Head]';
  const prof: [number, number, number, number, [string, number][]][] = [[60, 0.1, 0.1, 0, [[P, 1]]], [61, 8, 6, 0, [[P, 1]]], [64, 12, 8.4, -0.5, [[P, 1]]], [68, 13.2, 9, -0.8, [[P, 1]]], [72, 12.4, 8.4, -0.3, [[P, 0.6], [S0, 0.4]]], [76, 11.2, 7.6, 0, [[P, 0.2], [S0, 0.8]]], [80, 10.6, 7.3, 0.2, [[S0, 0.8], [S1, 0.2]]], [84, 11, 7.6, 0.4, [[S0, 0.3], [S1, 0.7]]], [88, 12.2, 8.3, 0.6, [[S1, 0.8], [S2, 0.2]]], [92, 13.4, 9, 0.8, [[S1, 0.4], [S2, 0.6]]], [97, 14.4, 9.3, 0.8, [[S2, 1]]], [102, 14.2, 8.8, 0.3, [[S2, 1]]], [106, 12, 7.4, 0, [[S2, 1]]], [109, 8, 5.6, 0, [[S2, 0.8], [N, 0.2]]], [111, 4.6, 4.5, 0.2, [[N, 0.7], [S2, 0.3]]], [115, 4.2, 4.2, 0.8, [[N, 0.8], [H, 0.2]]], [119, 4.2, 4.4, 1.2, [[H, 1]]]];
  m.tube(prof.map(([z, rx, ry, y, ww]) => ({ c: [0, y, z], rx, ry, w: ww })), 28);
  const head = w.get(H)!; m.tube(Array.from({ length: 13 }, (_, i) => { const u = i / 12 * Math.PI, r = Math.max(0.01, Math.sin(u)); return { c: [0, 1.6, head[2] + 7.5 - Math.cos(u) * 10.5] as V3, rx: r * (6.6 + Math.cos(u) * -0.5), ry: r * 7.8, w: [[H, 1]] as [string, number][] }; }), 24);
  for (const s of ['L', 'R']) {
    const T = `NPC ${s} Thigh [${s}Thg]`, C = `NPC ${s} Calf [${s}Clf]`, F = `NPC ${s} Foot [${s}Ft ]`, U = `NPC ${s} UpperArm [${s}Uar]`, A = `NPC ${s} Forearm [${s}Lar]`, D = `NPC ${s} Hand [${s}Hnd]`, g = (n: string) => w.get(n)!, h = g(D), f = g(F), x = s === 'L' ? -1 : 1;
    m.limb(g(T), g(C), 7.6, 5, T, P, C); m.limb(g(C), g(F), 5, 3.1, C, T, F); m.limb([f[0], f[1] - 1, f[2] - 2.6], [f[0] + x, f[1] + 12, f[2] - 3.6], 3.1, 3, F, undefined, undefined, 0.8);
    m.limb(g(U), g(A), 4.9, 3.6, U, S2, A); m.limb(g(A), h, 3.6, 2.5, A, U, D); m.limb([h[0], h[1], h[2] - 1], [h[0] + x, h[1] + 1.2, h[2] - 11], 2.7, 2, D, undefined, undefined, 1.5);
  }
  return m.shape('Mannequin');
}
function hound() {
  const w = WORLD(HOUND), m = new Mesh(HOUND), g = (n: string) => w.get(n)!, P = 'Hound_Pelvis', A = 'Hound_Spine1', B = 'Hound_Spine2';
  m.tube(([[-24, 0.1, 0.1, 41, [[P, 1]]], [-22, 5, 5, 41, [[P, 1]]], [-16, 7.4, 8, 40.5, [[P, 1]]], [-8, 7, 7.6, 40.5, [[P, 0.6], [A, 0.4]]], [0, 7, 7.8, 40.5, [[A, 1]]], [8, 8, 9.4, 40, [[A, 0.5], [B, 0.5]]], [16, 8.4, 10.4, 40, [[B, 1]]], [23, 6.4, 8.4, 42.5, [[B, 1]]], [27, 0.1, 0.1, 44, [[B, 1]]]] as [number, number, number, number, [string, number][]][]).map(([y, rx, ry, z, ww]) => ({ c: [0, y, z], rx, ry, w: ww })), 22);
  const n = g('Hound_Neck'), h = g('Hound_Head'); m.limb(n, h, 5.4, 4.2, 'Hound_Neck', B, 'Hound_Head'); m.limb([0, h[1] - 1, h[2] + 1], [0, h[1] + 5, h[2] + 1], 5.4, 4.6, 'Hound_Head'); m.limb([0, h[1] + 5, h[2] - 0.5], [0, h[1] + 15, h[2] - 2], 3.1, 2.1, 'Hound_Head');
  for (const x of [-3.6, 3.6]) m.limb([x, h[1] - 1, h[2] + 4], [x * 1.25, h[1] - 2.5, h[2] + 10.5], 1.9, 0.6, 'Hound_Head');
  const t = [1, 2, 3].map(i => g(`Hound_Tail${i}`)); m.limb(t[0], t[1], 2.4, 2, 'Hound_Tail1', P, 'Hound_Tail2'); m.limb(t[1], t[2], 2, 1.6, 'Hound_Tail2', 'Hound_Tail1', 'Hound_Tail3'); m.limb(t[2], [0, t[2][1] - 6, t[2][2] + 5], 1.6, 0.7, 'Hound_Tail3', 'Hound_Tail2');
  for (const s of ['L', 'R']) for (const [k, up, sp] of [['Back', 4.8, P], ['Front', 4, B]] as const) { const a = g(`Hound_${s}${k}Leg1`), b = g(`Hound_${s}${k}Leg2`); m.limb(a, b, up, 2.5, `Hound_${s}${k}Leg1`, sp, `Hound_${s}${k}Leg2`); m.limb(b, [b[0], b[1] + (k === 'Back' ? 3 : 0), 3], 2.5, 1.9, `Hound_${s}${k}Leg2`, `Hound_${s}${k}Leg1`); m.limb([b[0], b[1] + (k === 'Back' ? 2 : 0), 2], [b[0], b[1] + (k === 'Back' ? 6 : 4), 1.8], 2.2, 1.7, `Hound_${s}${k}Leg2`); }
  return m.shape('Hound');
}

/** Slider definitions as displacement fields over the rest pose. */
const SLIDERS: Record<string, { cat: string; f: (p: V3, n: V3) => V3 }> = {
  Chest: { cat: 'Torso', f: ([x, , z], n) => { const k = bell(z, 98, 9) * +(Math.abs(x) < 15); return [n[0] * 1.2 * k, n[1] * 3.2 * k, 0]; } }, Shoulders: { cat: 'Torso', f: ([x, , z]) => [Math.sign(x) * 3.2 * bell(z, 104, 9) * Math.min(1, Math.abs(x) / 9), 0, 0] },
  Waist: { cat: 'Torso', f: ([x, , z], n) => { const k = -2.6 * bell(z, 81, 8) * +(Math.abs(x) < 13); return [n[0] * k, n[1] * k * 0.6, 0]; } }, Belly: { cat: 'Torso', f: ([x, y, z], n) => (y > 0 && Math.abs(x) < 12 ? [n[0] * 2 * bell(z, 81, 10), n[1] * 7 * bell(z, 81, 10), 0] : [0, 0, 0]) },
  Arms: { cat: 'Limbs', f: ([x, , z], n) => limb(n, 1.9 * +(Math.abs(x) > 14) * bell(z, 90, 26)) }, Thighs: { cat: 'Limbs', f: ([x, , z], n) => limb(n, 2.4 * bell(z, 50, 17) * +(Math.abs(x) < 16)) }, Calves: { cat: 'Limbs', f: ([x, , z], n) => limb(n, 1.9 * bell(z, 24, 12) * +(Math.abs(x) < 16)) },
};
const bell = (x: number, c: number, w: number) => Math.exp(-(((x - c) / w) ** 2)), limb = (n: V3, k: number): V3 => [n[0] * k, n[1] * k, 0];
function morphs(s: OutShape) { const out = new Map<string, Morph>(); for (const [name, { f }] of Object.entries(SLIDERS)) { const ix: number[] = [], d: number[] = []; for (let i = 0; i < s.positions.length / 3; i++) { const v = f([...s.positions.subarray(i * 3, i * 3 + 3)] as V3, [...s.normals.subarray(i * 3, i * 3 + 3)] as V3); if (Math.hypot(...v) > 0.02) { ix.push(i); d.push(...v); } } out.set(`Mannequin${name}`, { index: Uint16Array.from(ix), delta: Float32Array.from(d) }); } return out; }

type Pose = Record<string, { r?: V3; p?: V3 }>;
const q = new Quaternion(), e = new Euler();
function clip(rig: Rig, seconds: number, f: (u: number) => Pose) {
  const frames = Math.round(seconds * 30) + 1, data = new Float32Array(frames * rig.length * 10);
  for (let k = 0; k < frames; k++) { const pose = f(k / (frames - 1) * Math.PI * 2); rig.forEach(([n, , t], i) => { const o = (k * rig.length + i) * 10, v = pose[n], r = v?.r ?? [0, 0, 0], p = v?.p ?? [0, 0, 0], D = Math.PI / 180; data.set([t[0] + p[0], t[1] + p[1], t[2] + p[2]], o); q.setFromEuler(e.set(r[0] * D, r[1] * D, r[2] * D)).toArray(data, o + 3); data.fill(1, o + 7, o + 10); }); }
  return writeHkx({ animation: { duration: seconds, frames, tracks: rig.length, data, trackNames: rig.map(b => b[0]), trackToBone: Int16Array.from(rig, (_, i) => i), annotations: [] } });
}
const { sin, cos, max } = Math, com = 'NPC COM [COM ]', sp = 'NPC Spine1 [Spn1]', hd = 'NPC Head [Head]', L = (n: string) => `NPC L ${n}`, R = (n: string) => `NPC R ${n}`;
const relaxed = (u: number, a = 1): Pose => ({ [com]: { p: [0, 0, -0.8 + 0.4 * sin(u) * a] }, [sp]: { r: [1.4 * sin(u) * a, 0, 0] }, [L('UpperArm [LUar]')]: { r: [2 * sin(u), 5, 0] }, [R('UpperArm [RUar]')]: { r: [2 * sin(u), -5, 0] }, [L('Forearm [LLar]')]: { r: [14, 0, 0] }, [R('Forearm [RLar]')]: { r: [14, 0, 0] } });
const dance = (u: number, k = 1): Pose => ({ ...relaxed(u), [com]: { p: [5 * sin(u), 0, -3 + 2.2 * cos(2 * u) * k], r: [0, 6 * sin(u), 10 * sin(u)] }, [sp]: { r: [0, -9 * sin(u), -12 * sin(u)] }, [hd]: { r: [6 * cos(2 * u), 0, 14 * sin(u)] }, [L('Thigh [LThg]')]: { r: [14 + 12 * max(0, sin(u)), -6 * sin(u), 0] }, [L('Calf [LClf]')]: { r: [-26 - 22 * max(0, sin(u)), 0, 0] }, [L('Foot [LFt ]')]: { r: [12, 0, 0] }, [R('Thigh [RThg]')]: { r: [14 + 12 * max(0, -sin(u)), -6 * sin(u), 0] }, [R('Calf [RClf]')]: { r: [-26 - 22 * max(0, -sin(u)), 0, 0] }, [R('Foot [RFt ]')]: { r: [12, 0, 0] }, [L('UpperArm [LUar]')]: { r: [35 + 30 * sin(2 * u) * k, 28, 0] }, [R('UpperArm [RUar]')]: { r: [35 - 30 * sin(2 * u) * k, -28, 0] }, [L('Forearm [LLar]')]: { r: [80, 0, 0] }, [R('Forearm [RLar]')]: { r: [80, 0, 0] } });
const poke = (u: number, side: 1 | -1): Pose => { const k = max(0, sin(u) * side), b = relaxed(u); return { ...b, [com]: { p: [0, 2.5 * k - 2 * max(0, -sin(u) * side), -0.8] }, [R('UpperArm [RUar]')]: { r: [20 + 58 * k, 24 * k, 0] }, [R('Forearm [RLar]')]: { r: [62 - 54 * k, 0, 0] }, [hd]: { r: [-6 * k, 0, 0] } }; };
const wave = (u: number, ph = 0): Pose => ({ ...relaxed(u + ph), [R('UpperArm [RUar]')]: { r: [0, -128, 0] }, [R('Forearm [RLar]')]: { r: [0, -26 + 24 * sin(3 * u + ph), 0] }, [hd]: { r: [0, 5 * sin(u + ph), 0] } });
const pet = (u: number): Pose => ({ ...relaxed(u), [com]: { p: [0, -4, -20] , r: [-18, 0, 0] }, [L('Thigh [LThg]')]: { r: [78, 0, 0] }, [R('Thigh [RThg]')]: { r: [66, 0, 0] }, [L('Calf [LClf]')]: { r: [-94, 0, 0] }, [R('Calf [RClf]')]: { r: [-86, 0, 0] }, [L('Foot [LFt ]')]: { r: [34, 0, 0] }, [R('Foot [RFt ]')]: { r: [38, 0, 0] }, [R('UpperArm [RUar]')]: { r: [64 + 6 * sin(2 * u), 0, 6 + 5 * cos(2 * u)] }, [R('Forearm [RLar]')]: { r: [22 - 8 * sin(2 * u), 0, 0] }, [hd]: { r: [8, 0, 0] } });
const stand = (u: number, k = 1): Pose => ({ Hound_Spine2: { r: [1.5 * sin(u), 0, 0] }, Hound_Head: { r: [5 * sin(u), 0, 8 * sin(u)] }, Hound_Tail1: { r: [0, 0, 24 * sin(4 * u) * k] }, Hound_Tail2: { r: [0, 0, 20 * sin(4 * u - 0.7) * k] }, Hound_Tail3: { r: [0, 0, 18 * sin(4 * u - 1.4) * k] } });
const trot = (u: number): Pose => { const o: Pose = { ...stand(u, 0.4), Hound_COM: { p: [0, 0, 1.6 * cos(4 * u)] } }; for (const [s, k, ph] of [['L', 'Front', 0], ['R', 'Back', 0], ['R', 'Front', Math.PI], ['L', 'Back', Math.PI]] as const) { const a = 2 * u + ph; o[`Hound_${s}${k}Leg1`] = { r: [24 * sin(a), 0, 0] }; o[`Hound_${s}${k}Leg2`] = { r: [-26 * max(0, cos(a)), 0, 0] }; } return o; };

export function demoFiles(): Record<string, () => Uint8Array> {
  const M = 'meshes/actors/demo_mannequin/', H = 'meshes/actors/demo_hound/', BS = 'calientetools/bodyslide/', body = lazy(mannequin), m: Record<string, Uint8Array | (() => Uint8Array)> = {
    [`${M}character assets/skeleton.nif`]: () => writeNif(nodes(HUMAN)), [`${M}character assets/skeleton.hkx`]: () => writeHkx({ skeleton: skeleton(HUMAN) }), [`${M}character assets/mannequin_body.nif`]: () => writeNif(nodes(HUMAN), [body()]),
    [`${H}character assets/skeleton.nif`]: () => writeNif(nodes(HOUND)), [`${H}character assets/skeleton.hkx`]: () => writeHkx({ skeleton: skeleton(HOUND) }), [`${H}character assets/hound.nif`]: () => writeNif(nodes(HOUND), [hound()]),
    [`${BS}shapedata/slav demo/mannequin.nif`]: () => writeNif(nodes(HUMAN), [body()]), [`${BS}shapedata/slav demo/mannequin.osd`]: () => writeOsd(morphs(body())),
    [`${BS}slidersets/slav demo.osp`]: fromLatin1(`<?xml version="1.0"?><SliderSetInfo version="1"><SliderSet name="SLAV Mannequin"><DataFolder>SLAV Demo</DataFolder><SourceFile>mannequin.nif</SourceFile><OutputPath>${M}character assets</OutputPath><OutputFile GenWeights="false">mannequin_body</OutputFile><Shape target="Mannequin">Mannequin</Shape>${Object.keys(SLIDERS).map(n => `<Slider name="${n}" invert="false" small="0" big="0"><Data name="Mannequin${n}" target="Mannequin">mannequin.osd\\Mannequin${n}</Data></Slider>`).join('')}</SliderSet></SliderSetInfo>`),
    [`${BS}slidercategories/slav demo.xml`]: fromLatin1(`<SliderCategories>${['Torso', 'Limbs'].map(c => `<Category name="${c}">${Object.entries(SLIDERS).filter(s => s[1].cat === c).map(s => `<Slider name="${s[0]}" displayname="${s[0]}"/>`).join('')}</Category>`).join('')}</SliderCategories>`),
    [`${BS}sliderpresets/slav demo.xml`]: fromLatin1(`<SliderPresets>${([['Athlete', { Chest: 90, Shoulders: 90, Waist: 60, Arms: 80, Thighs: 70, Calves: 60 }], ['Heavy', { Belly: 100, Waist: -80, Chest: 60, Arms: 70, Thighs: 90 }], ['Slim', { Waist: 60, Arms: -50, Thighs: -40, Shoulders: -30 }]] as [string, Record<string, number>][]).map(([n, v]) => `<Preset name="${n}" set="SLAV Mannequin">${Object.entries(v).map(([k, x]) => `<SetSlider name="${k}" size="big" value="${x}"/>`).join('')}</Preset>`).join('')}</SliderPresets>`),
  };
  const anims: { id: string; name: string; tags: string; cast: { beast?: boolean; at?: [number, number, number, number]; stages: [number, (u: number) => Pose][] }[] }[] = [
    { id: 'demo_idle', name: 'Idle', tags: 'solo,calm', cast: [{ stages: [[4, relaxed], [3, u => wave(u)]] }] }, { id: 'demo_dance', name: 'Dance', tags: 'solo,energetic', cast: [{ stages: [[2.4, u => dance(u, 0.6)], [1.6, dance], [1.1, dance]] }] },
    { id: 'demo_poke', name: 'Poke contest', tags: 'contact,funny', cast: [{ at: [0, -21.5, 0, 0], stages: [[2, u => poke(u, 1)], [1.2, u => poke(u, 1)]] }, { at: [0, 21.5, 0, 180], stages: [[2, u => poke(u, -1)], [1.2, u => poke(u, -1)]] }] },
    { id: 'demo_hound', name: 'Good hound', tags: 'creature,calm', cast: [{ at: [0, -42, 0, 0], stages: [[3, pet], [3, u => wave(u)]] }, { beast: true, at: [0, 24, 0, 180], stages: [[3, stand], [1.4, trot]] }] },
    { id: 'demo_crowd', name: 'Crowd', tags: 'group', cast: [-1, 0, 1].map(i => ({ at: [i * 52, Math.abs(i) * 14, 0, 0] as [number, number, number, number], stages: [[3, (u: number) => wave(u, i * 1.4)], [1.6, (u: number) => dance(u + i, 1)]] as [number, (u: number) => Pose][] })) },
  ];
  const json = { name: 'SLAV demo', animations: anims.map(a => ({ id: a.id, name: a.name, tags: a.tags, actors: a.cast.map((c, i) => ({ type: c.beast ? 'CreatureMale' : 'Male', race: 'Demo', stages: c.stages.map(([sec, f], s) => { const id = `${a.id}_A${i + 1}_S${s + 1}`, [side, forward, up, rotate] = c.at ?? [0, 0, 0, 0]; m[`${c.beast ? H : M}animations/slavdemo/${id}.hkx`] = () => clip(c.beast ? HOUND : HUMAN, sec, f); return { id, side, forward, up, rotate }; }) })), stages: a.cast[0].stages.map((_, i) => ({ number: i + 1, timer: 8 })) })) };
  m['slanims/json/slavdemo.json'] = fromLatin1(JSON.stringify(json));
  return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, typeof v === 'function' ? lazy(v) : () => v]));
}
function lazy<T>(f: () => T) { let v: T | undefined; return () => (v ??= f()); }
export function installDemo(v: Vfs) { v.addBuiltin('demo', 'SLAV demo', Object.entries(demoFiles()).map(([path, f]): VEntry => ({ path, size: 1, read: async () => f() }))); }
