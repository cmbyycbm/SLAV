/** NIF reader for Skyrim LE (stream 83) and SE/AE/VR (stream 100). Unknown blocks are skipped through the block size table. */
import { Reader, halfToFloat } from './binary';

export interface NifNode {
  id: number; name: string; parent: number; children: number[];
  t: Float32Array; /** row-major 3x3 */ r: Float32Array; s: number; hidden: boolean;
}
export interface NifBone { name: string; /** skin-to-bone (inverse bind), column-major 4x4 */ inverseBind: Float32Array }
export interface NifMaterial {
  textures: string[]; modelSpaceNormals: boolean; doubleSided: boolean; alpha: number; glossiness: number; specular: number; shaderType: number;
  tint?: [number, number, number]; emissive: [number, number, number]; blend: boolean; alphaTest: number; uvScale: [number, number]; uvOffset: [number, number]; vertexAlpha: boolean;
}
export interface NifShape {
  name: string; node: number; positions: Float32Array; normals?: Float32Array; uvs?: Float32Array; colors?: Float32Array; indices: Uint32Array;
  bones?: NifBone[]; /** 4 per vertex */ skinIndex?: Uint16Array; skinWeight?: Float32Array; material: NifMaterial;
}
export interface Nif { version: number; nodes: Map<number, NifNode>; roots: number[]; shapes: NifShape[]; /** NiStringExtraData name → value, e.g. BODYTRI */ extra: Record<string, string> }

const NODE_TYPES = /^(NiNode|BSFadeNode|BSLeafAnimNode|BSTreeNode|BSMultiBoundNode|BSOrderedNode|BSValueNode|BSBlastNode|BSDamageStage|BSMasterParticleSystem|NiSwitchNode|NiLODNode|NiBillboardNode|BSDebrisNode|BSRangeNode)$/;
const defaultMaterial = (): NifMaterial => ({ textures: [], modelSpaceNormals: false, doubleSided: false, alpha: 1, glossiness: 30, specular: 0.3, shaderType: 0, emissive: [0, 0, 0], blend: false, alphaTest: 0, uvScale: [1, 1], uvOffset: [0, 0], vertexAlpha: false });

export function parseNif(data: ArrayBuffer | Uint8Array): Nif {
  const r = new Reader(data);
  let line = ''; for (let c = r.u8(); c !== 10; c = r.u8()) { line += String.fromCharCode(c); if (line.length > 80) throw new Error('Not a NIF file'); }
  if (!/Gamebryo|NetImmerse/.test(line)) throw new Error('Not a NIF file');
  const version = r.u32();
  if (version !== 0x14020007) throw new Error(`Unsupported NIF version ${version.toString(16)} (Skyrim uses 20.2.0.7)`);
  if (r.u8() !== 1) throw new Error('Big-endian NIF files are not supported');
  const user = r.u32(), nBlocks = r.u32(), bs = r.u32();
  if (user !== 12 || bs < 83 || bs > 100) throw new Error(`This NIF is not from Skyrim (user ${user}, stream ${bs})`);
  r.str8(); r.str8(); r.str8();
  const types = Array.from({ length: r.u16() }, () => r.str32());
  const typeIdx = r.u16s(nBlocks), sizes = Array.from({ length: nBlocks }, () => r.u32());
  const nStr = r.u32(); r.u32();
  const strings = Array.from({ length: nStr }, () => r.str32());
  for (let n = r.u32(); n > 0; n--) r.u32();
  const offsets: number[] = []; let at = r.pos; for (const s of sizes) { offsets.push(at); at += s; }

  const str = (i: number) => strings[i] ?? '';
  const type = (i: number) => (i >= 0 && i < nBlocks ? types[typeIdx[i] & 0x7fff] : '');
  const seek = (i: number) => { r.pos = offsets[i]; };
  const objectNET = () => { const name = str(r.i32()), extras = r.u32(); r.pos += 4 * extras + 4; return name; };
  const avObject = () => {
    const name = objectNET(), flags = r.u32(), t = r.floats(3), rot = r.floats(9), s = r.f32(); r.i32();
    return { name, t, r: rot, s, hidden: !!(flags & 1) };
  };

  const nodes = new Map<number, NifNode>(), shapes: NifShape[] = [], extra: Record<string, string> = {}, shapeIds: number[] = [];
  for (let i = 0; i < nBlocks; i++) {
    const ty = type(i); seek(i);
    if (NODE_TYPES.test(ty)) {
      const av = avObject(), children = Array.from({ length: r.u32() }, () => r.i32()).filter(c => c >= 0);
      nodes.set(i, { id: i, parent: -1, children, ...av });
    } else if (ty === 'NiStringExtraData') { const n = str(r.i32()); extra[n] = str(r.i32()); }
    else if (/^(NiTriShape|NiTriStrips|BSLODTriShape|BSTriShape|BSDynamicTriShape|BSMeshLODTriShape|BSSubIndexTriShape)$/.test(ty)) shapeIds.push(i);
  }
  const shapeParent = new Map<number, number>();
  for (const n of nodes.values()) for (const c of n.children) { const k = nodes.get(c); if (k) k.parent = n.id; else shapeParent.set(c, n.id); }

  const material = (shader: number, alpha: number): NifMaterial => {
    const m = defaultMaterial();
    if (type(shader) === 'BSLightingShaderProperty') {
      seek(shader); m.shaderType = r.u32(); objectNET();
      const f1 = r.u32(), f2 = r.u32(); m.modelSpaceNormals = !!(f1 & 0x1000); m.vertexAlpha = !!(f1 & 8); m.doubleSided = !!(f2 & 0x10);
      m.uvOffset = [r.f32(), r.f32()]; m.uvScale = [r.f32(), r.f32()];
      const tex = r.i32(), e = r.floats(3), em = r.f32(); r.u32(); m.alpha = r.f32(); r.f32(); m.glossiness = r.f32(); const sc = r.floats(3); m.specular = r.f32() * Math.max(...sc);
      m.emissive = f1 & 0x400000 ? [e[0] * em, e[1] * em, e[2] * em] : [0, 0, 0];
      r.f32(); r.f32(); if (m.shaderType === 5 || m.shaderType === 6) m.tint = [r.f32(), r.f32(), r.f32()];
      if (type(tex) === 'BSShaderTextureSet') { seek(tex); m.textures = Array.from({ length: r.u32() }, () => r.str32().replace(/\0/g, '')); }
    } else if (type(shader) === 'BSEffectShaderProperty') {
      seek(shader); objectNET(); r.u32(); const f2 = r.u32(); m.doubleSided = !!(f2 & 0x10); m.uvOffset = [r.f32(), r.f32()]; m.uvScale = [r.f32(), r.f32()]; m.textures = [r.str32().replace(/\0/g, '')];
    }
    if (type(alpha) === 'NiAlphaProperty') { seek(alpha); objectNET(); const fl = r.u16(), th = r.u8(); m.blend = !!(fl & 1); if (fl & 0x200) m.alphaTest = Math.max(th / 255, 0.01); }
    return m;
  };

  /** Packed vertex buffer used by BSTriShape and SE skin partitions. */
  const packed = (descLo: number, descHi: number, count: number, base: number) => {
    const stride = (descLo & 15) * 4, off = (sh: number) => ((descLo >>> sh) & 15) * 4, flags = (descHi >>> 12) & 0xfff, v = r.view;
    const out: Pick<NifShape, 'normals' | 'uvs' | 'colors' | 'skinIndex' | 'skinWeight'> & { positions?: Float32Array } = {};
    if (base + stride * count > r.length) throw new Error('Vertex data runs past the end of the file');
    if (flags & 1) { const p = out.positions = new Float32Array(count * 3); for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) p[i * 3 + k] = v.getFloat32(base + i * stride + k * 4, true); }
    if (flags & 2) { const o = off(8), p = out.uvs = new Float32Array(count * 2); for (let i = 0; i < count * 2; i++) p[i] = halfToFloat(v.getUint16(base + (i >> 1) * stride + o + (i & 1) * 2, true)); }
    if (flags & 8) { const o = off(16), p = out.normals = new Float32Array(count * 3); for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) p[i * 3 + k] = v.getUint8(base + i * stride + o + k) / 127.5 - 1; }
    if (flags & 0x20) { const o = off(24), p = out.colors = new Float32Array(count * 4); for (let i = 0; i < count * 4; i++) p[i] = v.getUint8(base + (i >> 2) * stride + o + (i & 3)) / 255; }
    if (flags & 0x40) {
      const o = off(28), w = out.skinWeight = new Float32Array(count * 4), b = out.skinIndex = new Uint16Array(count * 4);
      for (let i = 0; i < count * 4; i++) { const q = base + (i >> 2) * stride + o; w[i] = halfToFloat(v.getUint16(q + (i & 3) * 2, true)); b[i] = v.getUint8(q + 8 + (i & 3)); }
    }
    return out;
  };

  const skin = (id: number, count: number) => {
    seek(id); const dataRef = r.i32(), partRef = r.i32(); r.i32();
    const boneIds = Array.from({ length: r.u32() }, () => r.i32());
    const bones: NifBone[] = boneIds.map(b => ({ name: nodes.get(b)?.name ?? '', inverseBind: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]) }));
    const weights: [number, number][][] = Array.from({ length: count }, () => []);
    if (type(dataRef) === 'NiSkinData') {
      seek(dataRef); r.pos += 52; const n = r.u32(), has = r.u8();
      for (let b = 0; b < n; b++) {
        const m = r.floats(9), t = r.floats(3), s = r.f32(); r.pos += 16; const nv = r.u16();
        if (bones[b]) bones[b].inverseBind.set([m[0] * s, m[3] * s, m[6] * s, 0, m[1] * s, m[4] * s, m[7] * s, 0, m[2] * s, m[5] * s, m[8] * s, 0, t[0], t[1], t[2], 1]);
        if (has) for (let k = 0; k < nv; k++) { const vi = r.u16(), w = r.f32(); if (w > 0) weights[vi]?.push([b, w]); }
      }
    }
    const tris: number[] = []; let vb: ReturnType<typeof packed> | undefined;
    if (type(partRef) === 'NiSkinPartition') {
      seek(partRef); const parts = r.u32();
      if (bs === 100) {
        const size = r.u32(), stride = r.u32(), lo = r.u32(), hi = r.u32(), base = r.pos;
        if (size && stride) vb = packed(lo, hi, size / stride, base); r.pos = base + size;
      }
      for (let p = 0; p < parts; p++) {
        const nv = r.u16(), nt = r.u16(), nb = r.u16(), ns = r.u16(), nw = r.u16(), palette = r.u16s(nb);
        const map = r.u8() ? r.u16s(nv) : undefined, pw = r.u8() ? r.floats(nv * nw) : undefined, strips = r.u16s(ns);
        let local: Uint16Array | number[] = [];
        if (r.u8()) { if (ns) { const o: number[] = []; for (const len of strips) destrip(r.u16s(len), o); local = o; } else local = r.u16s(nt * 3); }
        const pb = r.u8() ? r.bytes(nv * nw) : undefined; r.u16();
        if (bs === 100) { r.pos += 8; const g = r.u16s(nt * 3); for (const x of g) tris.push(x); }
        else for (const x of local) tris.push(map ? map[x] : x);
        // LE meshes can leave the weights out of NiSkinData and keep them only in the partition
        if (pw && pb && map) for (let i = 0; i < nv; i++) { const w = weights[map[i]]; if (w && !w.length) for (let k = 0; k < nw; k++) if (pw[i * nw + k] > 0) w.push([palette[pb[i * nw + k]], pw[i * nw + k]]); }
      }
    }
    let skinIndex = vb?.skinIndex, skinWeight = vb?.skinWeight;
    if (!skinIndex || !skinWeight) {
      skinIndex = new Uint16Array(count * 4); skinWeight = new Float32Array(count * 4);
      weights.forEach((w, i) => { w.sort((a, b) => b[1] - a[1]); w.length = Math.min(w.length, 4); w.forEach(([b, x], k) => { skinIndex![i * 4 + k] = b; skinWeight![i * 4 + k] = x; }); });
    }
    for (let i = 0; i < skinWeight.length; i += 4) {
      const s = skinWeight[i] + skinWeight[i + 1] + skinWeight[i + 2] + skinWeight[i + 3];
      if (s > 0) for (let k = 0; k < 4; k++) skinWeight[i + k] /= s; else skinWeight[i] = 1;
      for (let k = 0; k < 4; k++) if (skinIndex[i + k] >= bones.length) { skinIndex[i + k] = 0; skinWeight[i + k] = 0; }
    }
    return { bones, skinIndex, skinWeight, vb, tris };
  };

  for (const id of shapeIds) {
    seek(id); const av = avObject(), ty = type(id), node = shapeParent.get(id) ?? -1;
    if (av.hidden) continue;
    if (/^(NiTri|BSLOD)/.test(ty)) {
      const dataRef = r.i32(), skinRef = r.i32(), nm = r.u32(); r.pos += nm * 8 + 5; const shader = r.i32(), alpha = r.i32();
      if (!/^NiTri(Shape|Strips)Data$/.test(type(dataRef))) continue;
      seek(dataRef); r.i32(); const nv = r.u16(); r.u16();
      if (!r.u8() || !nv) continue;
      const positions = r.floats(nv * 3), flags = r.u16(); r.u32();
      let normals: Float32Array | undefined, colors: Float32Array | undefined, uvs: Float32Array | undefined;
      if (r.u8()) { normals = r.floats(nv * 3); if (flags & 0xf000) r.pos += nv * 24; }
      r.pos += 16; if (r.u8()) colors = r.floats(nv * 4);
      if (flags & 1) uvs = r.floats(nv * 2);
      r.u16(); r.i32(); const nt = r.u16(); let idx: number[] | Uint16Array = [];
      if (type(dataRef) === 'NiTriShapeData') { r.u32(); if (r.u8()) idx = r.u16s(nt * 3); }
      else { const lens = r.u16s(r.u16()), o: number[] = []; if (r.u8()) for (const l of lens) destrip(r.u16s(l), o); idx = o; }
      const sk = /SkinInstance$/.test(type(skinRef)) ? skin(skinRef, nv) : undefined;
      if (!idx.length && sk) idx = sk.tris;
      push({ name: av.name, node, positions, normals, uvs, colors, indices: Uint32Array.from(idx), bones: sk?.bones, skinIndex: sk?.skinIndex, skinWeight: sk?.skinWeight, material: material(shader, alpha) }, av, !!sk);
    } else {
      r.pos += 16; const skinRef = r.i32(), shader = r.i32(), alpha = r.i32(), lo = r.u32(), hi = r.u32(), nt = r.u16(), nv = r.u16(), size = r.u32();
      let vb: ReturnType<typeof packed> | undefined, idx: ArrayLike<number> = [];
      if (size) { vb = packed(lo, hi, nv, r.pos); r.pos += (lo & 15) * 4 * nv; idx = r.u16s(nt * 3); }
      const particles = r.u32(); r.pos += particles; // SE particle data
      let dyn: Float32Array | undefined;
      if (ty === 'BSDynamicTriShape') { const n = r.u32() / 16; dyn = new Float32Array(n * 3); for (let i = 0; i < n; i++) { dyn[i * 3] = r.f32(); dyn[i * 3 + 1] = r.f32(); dyn[i * 3 + 2] = r.f32(); r.f32(); } }
      const sk = /SkinInstance$/.test(type(skinRef)) ? skin(skinRef, nv) : undefined;
      const src = vb ?? sk?.vb, positions = dyn?.length ? dyn : src?.positions ?? sk?.vb?.positions;
      if (!positions) continue;
      if (!idx.length && sk) idx = sk.tris;
      push({ name: av.name, node, positions, normals: src?.normals ?? sk?.vb?.normals, uvs: src?.uvs ?? sk?.vb?.uvs, colors: src?.colors, indices: Uint32Array.from(idx), bones: sk?.bones, skinIndex: sk?.skinIndex, skinWeight: sk?.skinWeight, material: material(shader, alpha) }, av, !!sk);
    }
  }
  function push(s: NifShape, av: { t: Float32Array; r: Float32Array; s: number }, skinned: boolean) {
    const n = s.positions.length / 3; if (!s.indices.length) return;
    for (let i = 0; i < s.indices.length; i++) if (s.indices[i] >= n) throw new Error(`Shape "${s.name}" has a triangle that points at a missing vertex`);
    // static shapes carry their own transform; bake it so that a shape only depends on its parent node
    if (!skinned) for (const [a, tr] of [[s.positions, 1], [s.normals, 0]] as const) if (a) for (let i = 0; i < a.length; i += 3) {
      const [x, y, z] = [a[i], a[i + 1], a[i + 2]], k = tr ? av.s : 1;
      for (let q = 0; q < 3; q++) a[i + q] = (av.r[q * 3] * x + av.r[q * 3 + 1] * y + av.r[q * 3 + 2] * z) * k + (tr ? av.t[q] : 0);
    }
    shapes.push(s);
  }
  return { version: bs, nodes, roots: [...nodes.values()].filter(n => n.parent < 0).map(n => n.id), shapes, extra };
}

function destrip(s: ArrayLike<number>, out: number[]) {
  for (let i = 0; i + 2 < s.length; i++) { const [a, b, c] = [s[i], s[i + 1], s[i + 2]]; if (a !== b && b !== c && a !== c) out.push(a, i & 1 ? c : b, i & 1 ? b : c); }
}
