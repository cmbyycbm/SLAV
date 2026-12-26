/** Minimal Skyrim SE NIF writer (nodes plus skinned or static BSTriShapes). Used by the demo pack and the tests. */
import { Writer, floatToHalf } from './binary';

export interface OutNode { name: string; parent: number; t: ArrayLike<number>; /** row-major */ r?: ArrayLike<number> }
export interface OutShape { name: string; positions: Float32Array; normals: Float32Array; uvs: Float32Array; indices: Uint32Array; bones?: { node: number; inverse: { r: ArrayLike<number>; t: ArrayLike<number> } }[]; skinIndex?: Uint16Array; skinWeight?: Float32Array; textures?: string[]; glossiness?: number }
const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function writeNif(nodes: OutNode[], shapes: OutShape[] = [], extra: Record<string, string> = {}): Uint8Array {
  const strings: string[] = [], types: string[] = [], blocks: { type: number; data: Uint8Array }[] = [];
  const str = (s: string) => { const i = strings.indexOf(s); return i >= 0 ? i : strings.push(s) - 1; };
  const N = nodes.length, exKeys = Object.keys(extra), shapeBase = N + exKeys.length, perShape = (s: OutShape) => (s.bones ? 6 : 3);
  const shapeAt: number[] = []; let next = shapeBase; for (const s of shapes) { shapeAt.push(next); next += perShape(s); }
  const add = (t: string, w: Writer) => { let i = types.indexOf(t); if (i < 0) i = types.push(t) - 1; blocks.push({ type: i, data: w.done() }); };
  const av = (w: Writer, name: string, t: ArrayLike<number> = [0, 0, 0], r: ArrayLike<number> = I3, ex: number[] = []) => { w.i32(str(name)).u32(ex.length); ex.forEach(e => w.i32(e)); return w.i32(-1).u32(14).floats(t).floats(r).f32(1).i32(-1); };
  nodes.forEach((n, i) => {
    const kids = nodes.flatMap((k, j) => (k.parent === i ? [j] : [])).concat(i ? [] : shapeAt), w = av(new Writer(), n.name, n.t, n.r, i ? [] : exKeys.map((_, k) => N + k));
    w.u32(kids.length); kids.forEach(k => w.i32(k)); add('NiNode', w.u32(0));
  });
  for (const k of exKeys) add('NiStringExtraData', new Writer().i32(str(k)).i32(str(extra[k])));
  shapes.forEach((s, si) => {
    const id = shapeAt[si], n = s.positions.length / 3, sk = !!s.bones, stride = sk ? 40 : 28, lo = (stride / 4) | (4 << 8) | (5 << 16) | (6 << 20) | (sk ? 7 << 28 : 0), flags = 1 | 2 | 8 | 16 | (sk ? 0x40 : 0);
    const vb = new Writer();
    for (let i = 0; i < n; i++) {
      vb.floats(s.positions.subarray(i * 3, i * 3 + 3)).f32(0).u16(floatToHalf(s.uvs[i * 2])).u16(floatToHalf(s.uvs[i * 2 + 1]));
      for (let k = 0; k < 3; k++) vb.u8(Math.round((s.normals[i * 3 + k] + 1) * 127.5)); vb.u8(128).u8(255).u8(128).u8(128).u8(128);
      if (sk) { for (let k = 0; k < 4; k++) vb.u16(floatToHalf(s.skinWeight![i * 4 + k])); for (let k = 0; k < 4; k++) vb.u8(s.skinIndex![i * 4 + k]); }
    }
    const verts = vb.done(), nt = s.indices.length / 3, desc = (w: Writer) => w.u32(lo >>> 0).u32((flags << 12) >>> 0), skinId = id + 3;
    const w = av(new Writer(), s.name).floats([0, 0, 0, 100]).i32(sk ? skinId : -1).i32(id + 1).i32(-1); desc(w).u16(nt).u16(n);
    if (sk) w.u32(0); else { w.u32(verts.length + nt * 6).bytes(verts); s.indices.forEach(i => w.u16(i)); }
    add('BSTriShape', w.u32(0));
    const m = new Writer().u32(0).i32(-1).u32(0).i32(-1).u32(sk ? 0x82400303 : 0x82400301).u32(0x8001).floats([0, 0, 1, 1]).i32(id + 2).floats([0, 0, 0]).f32(1).u32(3).f32(1).f32(0).f32(s.glossiness ?? 40).floats([1, 1, 1]).f32(0.4).f32(0.3).f32(2); add('BSLightingShaderProperty', m);
    const tx = new Writer().u32(9); for (let i = 0; i < 9; i++) { const t = s.textures?.[i] ?? ''; tx.u32(t.length).str(t); } add('BSShaderTextureSet', tx);
    if (!s.bones) return;
    const inst = new Writer().i32(id + 4).i32(id + 5).i32(0).u32(s.bones.length); s.bones.forEach(b => inst.i32(b.node)); add('NiSkinInstance', inst);
    const sd = new Writer().floats(I3).floats([0, 0, 0]).f32(1).u32(s.bones.length).u8(0); s.bones.forEach(b => sd.floats(b.inverse.r).floats(b.inverse.t).f32(1).floats([0, 0, 0, 0]).u16(0)); add('NiSkinData', sd);
    const p = new Writer().u32(1).u32(verts.length).u32(stride); desc(p).bytes(verts).u16(n).u16(nt).u16(s.bones.length).u16(0).u16(4); s.bones.forEach((_, i) => p.u16(i));
    p.u8(1); for (let i = 0; i < n; i++) p.u16(i); p.u8(1).floats(s.skinWeight!).u8(1); s.indices.forEach(i => p.u16(i)); p.u8(1); s.skinIndex!.forEach(i => p.u8(i)); p.u8(0).u8(1); desc(p); s.indices.forEach(i => p.u16(i)); add('NiSkinPartition', p);
  });
  const o = new Writer().str('Gamebryo File Format, Version 20.2.0.7\n').u32(0x14020007).u8(1).u32(12).u32(blocks.length).u32(100);
  for (let i = 0; i < 3; i++) o.u8(1).u8(0);
  o.u16(types.length); types.forEach(t => o.u32(t.length).str(t)); blocks.forEach(b => o.u16(b.type)); blocks.forEach(b => o.u32(b.data.length));
  o.u32(strings.length).u32(Math.max(0, ...strings.map(s => s.length))); strings.forEach(s => o.u32(s.length).str(s)); o.u32(0); blocks.forEach(b => o.bytes(b.data));
  return o.u32(1).i32(0).done();
}
