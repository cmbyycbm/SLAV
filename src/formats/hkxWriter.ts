/** Writes Havok 2010.2 packfiles Skyrim can read: interleaved (uncompressed) animations and skeletons. */
import { Writer } from './binary';
import type { HkAnimation, HkSkeleton } from './hkx';

const SIG: Record<string, number> = { hkClass: 0x75585ef6, hkClassMember: 0x5c7ea4c0, hkClassEnum: 0x8a3609cf, hkClassEnumItem: 0xce6f8a6c, hkRootLevelContainer: 0x2772c11e, hkaAnimationContainer: 0x8dc20333, hkaInterleavedUncompressedAnimation: 0x930af031, hkaAnimationBinding: 0x66eac971, hkaSkeleton: 0x366e8220 };

class Builder {
  w = new Writer(); local: [number, number][] = []; global: [number, number][] = []; virtual: [number, string][] = [];
  private later: (() => void)[] = [];
  constructor(public p: 4 | 8) {}
  obj(cls: string) { this.w.align(16); this.virtual.push([this.w.pos, cls]); const at = this.w.pos; this.w.zeros(this.p * 2); return at; }
  ptr() { this.w.align(this.p); const at = this.w.pos; this.w.zeros(this.p); return at; }
  /** Pointer field whose payload is emitted after the current object */
  data(write: () => void, align = 16) { const at = this.ptr(); this.later.push(() => { this.w.align(align); this.local.push([at, this.w.pos]); write(); }); }
  str(s: string) { this.data(() => this.w.str(s + '\0'), 2); }
  arr(n: number, write?: () => void) { if (n && write) this.data(write); else this.ptr(); this.w.u32(n).u32((n | 0x80000000) >>> 0); }
  flush() { while (this.later.length) this.later.shift()!(); }
}

export function writeHkx(content: { skeleton?: HkSkeleton; animation?: HkAnimation }, pointerSize: 4 | 8 = 8): Uint8Array {
  const b = new Builder(pointerSize), w = b.w, link = (from: number, to: number) => b.global.push([from, to]);
  w.zeros(0); b.virtual.push([0, 'hkRootLevelContainer']);
  let variant = 0; b.arr(1, () => { b.str('Merged Animation Container'); b.str('hkaAnimationContainer'); variant = b.ptr(); }); b.flush();
  link(variant, b.obj('hkaAnimationContainer')); const slots: Record<string, number> = {};
  for (const [k, on] of [['sk', content.skeleton], ['an', content.animation], ['bi', content.animation], ['at', 0], ['skins', 0]] as const) b.arr(on ? 1 : 0, on ? () => { slots[k] = b.ptr(); } : undefined);
  b.flush();
  if (content.skeleton) {
    const s = content.skeleton; link(slots.sk, b.obj('hkaSkeleton')); b.str(s.name);
    b.arr(s.parents.length, () => s.parents.forEach(p => w.i16(p)));
    b.arr(s.bones.length, () => s.bones.forEach(n => { b.str(n); w.u8(0); w.align(b.p); }));
    b.arr(s.bones.length, () => transforms(w, s.reference)); b.arr(0); b.arr(0); b.arr(0); b.flush();
  }
  if (content.animation) {
    const a = content.animation, at = b.obj('hkaInterleavedUncompressedAnimation'); link(slots.an, at);
    w.i32(1).f32(a.duration).i32(a.tracks).i32(0); b.ptr();
    b.arr(a.tracks, () => { for (let i = 0; i < a.tracks; i++) { b.str(a.trackNames[i] ?? ''); const notes = i ? [] : a.annotations; b.arr(notes.length, () => notes.forEach(n => { w.f32(n.time); w.align(b.p); b.str(n.text); })); } });
    b.arr(a.frames * a.tracks, () => transforms(w, a.data)); b.arr(0); b.flush();
    const bind = b.obj('hkaAnimationBinding'); link(slots.bi, bind); b.str('NPC Root [Root]'); link(b.ptr(), at);
    b.arr(a.tracks, () => { for (let i = 0; i < a.tracks; i++) w.i16(a.trackToBone[i] ?? i); }); b.arr(0); w.u8(0); w.align(b.p); b.flush();
  }
  const names = new Writer(), nameAt: Record<string, number> = {};
  for (const n of ['hkClass', 'hkClassMember', 'hkClassEnum', 'hkClassEnumItem', ...new Set(b.virtual.map(v => v[1]))]) { names.u32(SIG[n]).u8(9); nameAt[n] = names.pos; names.str(n + '\0'); }
  while (names.pos % 16) names.u8(0xff);
  w.align(16); const len = w.pos, o = new Writer();
  o.u32(0x57e0e057).u32(0x10c0c010).u32(0).u32(8).bytes([pointerSize, 1, 0, 1]).u32(3).u32(2).u32(0).u32(0).u32(nameAt.hkRootLevelContainer);
  const v = 'hk_2010.2.0-r1'; o.str(v).u8(0).u8(0xff).u32(0).u32(0xffffffff);
  const pad16 = (n: number) => Math.ceil(n / 16) * 16, L = pad16(b.local.length * 8), G = pad16(b.global.length * 12), V = pad16(b.virtual.length * 12), nStart = 64 + 144, dStart = nStart + names.pos;
  const section = (tag: string, start: number, a: number[]) => { o.str(tag.padEnd(19, '\0')).u8(0xff).u32(start); a.forEach(x => o.u32(x)); };
  section('__classnames__', nStart, Array(6).fill(names.pos)); section('__types__', dStart, Array(6).fill(0));
  section('__data__', dStart, [len, len + L, len + L + G, len + L + G + V, len + L + G + V, len + L + G + V]);
  o.bytes(names.done()).bytes(w.done()); const fill = () => { while (o.pos % 16) o.u8(0xff); };
  b.local.sort((x, y) => x[0] - y[0]).forEach(([s, d]) => o.u32(s).u32(d)); fill();
  b.global.sort((x, y) => x[0] - y[0]).forEach(([s, d]) => o.u32(s).u32(2).u32(d)); fill();
  b.virtual.forEach(([s, c]) => o.u32(s).u32(0).u32(nameAt[c])); fill();
  return o.done();
}
function transforms(w: Writer, a: Float32Array) { for (let i = 0; i < a.length; i += 10) w.f32(a[i]).f32(a[i + 1]).f32(a[i + 2]).f32(0).floats(a.subarray(i + 3, i + 7)).f32(a[i + 7]).f32(a[i + 8]).f32(a[i + 9]).f32(0); }
