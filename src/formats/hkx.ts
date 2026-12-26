/**
 * Havok packfile reader for Skyrim: LE (32-bit pointers) and SE (64-bit), content version hk_2010.2.0-r1.
 * Supports hkaSkeleton, spline-compressed and interleaved animations, bindings and annotations.
 */
import { Reader } from './binary';
import { decodeSpline } from './hkxSpline';

export interface HkSkeleton { name: string; bones: string[]; parents: Int16Array; /** 10 floats per bone: t3 q4 s3 */ reference: Float32Array }
export interface HkAnimation {
  duration: number; frames: number; tracks: number;
  /** frames × tracks × 10 floats: translation xyz, rotation xyzw, scale xyz */ data: Float32Array;
  trackNames: string[]; /** track → bone index; empty means identity */ trackToBone: Int16Array; annotations: { time: number; text: string }[];
}
export interface HkFile { skeletons: HkSkeleton[]; animations: HkAnimation[]; pointerSize: 4 | 8 }

class Packfile {
  r: Reader; ptr: 4 | 8; objects: { cls: string; at: number }[] = [];
  private local = new Map<number, number>(); private global = new Map<number, number>();
  constructor(data: ArrayBuffer | Uint8Array) {
    const r = this.r = new Reader(data);
    if (r.length < 64 || r.u32() !== 0x57e0e057 || r.u32() !== 0x10c0c010) {
      if (/^\s*<\?xml/.test(r.cstrAt(0).slice(0, 20))) throw new Error('This is an XML HKX file. Convert it to binary with hkxcmd first');
      throw new Error('Not a Havok packfile');
    }
    r.u32(); r.u32(); const p = r.u8(), little = r.u8(); r.u16();
    if ((p !== 4 && p !== 8) || little !== 1) throw new Error('Unsupported Havok platform (console file?)');
    this.ptr = p; const n = r.u32();
    const secs = Array.from({ length: n }, (_, i) => { r.pos = 64 + i * 48 + 20; const a = Array.from({ length: 7 }, () => r.u32()); return { start: a[0], local: a[1], global: a[2], virtual: a[3], exports: a[4] }; });
    for (const s of secs) {
      for (r.pos = s.start + s.local; r.pos + 8 <= s.start + s.global;) { const a = r.i32(), b = r.i32(); if (a >= 0) this.local.set(s.start + a, s.start + b); }
      for (r.pos = s.start + s.global; r.pos + 12 <= s.start + s.virtual;) { const a = r.i32(), k = r.i32(), b = r.i32(); if (a >= 0 && secs[k]) this.global.set(s.start + a, secs[k].start + b); }
      for (r.pos = s.start + s.virtual; r.pos + 12 <= s.start + s.exports;) { const a = r.i32(), k = r.i32(), b = r.i32(); if (a >= 0 && secs[k]) this.objects.push({ at: s.start + a, cls: r.cstrAt(secs[k].start + b) }); }
    }
  }
  deref(at: number) { return this.local.get(at) ?? this.global.get(at) ?? 0; }
  string(at: number) { const p = this.deref(at); return p ? this.r.cstrAt(p) : ''; }
  array(at: number) { const n = this.i32(at + this.ptr), p = this.deref(at); return p ? { at: p, n } : { at: 0, n: 0 }; }
  i32(at: number) { return this.r.view.getInt32(at, true); }
  f32(at: number) { return this.r.view.getFloat32(at, true); }
  i16s(at: number) { const a = this.array(at); return Int16Array.from({ length: a.n }, (_, i) => this.r.view.getInt16(a.at + i * 2, true)); }
  u32s(at: number) { const a = this.array(at); return Array.from({ length: a.n }, (_, i) => this.r.view.getUint32(a.at + i * 4, true)); }
  /** hkQsTransform[] → packed t3 q4 s3 */
  transforms(a: { at: number; n: number }) {
    const o = new Float32Array(a.n * 10);
    for (let i = 0; i < a.n; i++) { const b = a.at + i * 48; for (let k = 0; k < 3; k++) { o[i * 10 + k] = this.f32(b + k * 4); o[i * 10 + 7 + k] = this.f32(b + 32 + k * 4); } for (let k = 0; k < 4; k++) o[i * 10 + 3 + k] = this.f32(b + 16 + k * 4); }
    return o;
  }
}

export function parseHkx(data: ArrayBuffer | Uint8Array): HkFile {
  const f = new Packfile(data), P = f.ptr, A = P + 8, head = P * 2; // hkArray size; hkReferencedObject size
  const skeletons: HkSkeleton[] = [], anims = new Map<number, HkAnimation>(), bind = new Map<number, Int16Array>();
  for (const { cls, at } of f.objects) {
    if (cls === 'hkaSkeleton') {
      const b = f.array(at + head + P + A), step = P * 2;
      skeletons.push({ name: f.string(at + head), parents: f.i16s(at + head + P), bones: Array.from({ length: b.n }, (_, i) => f.string(b.at + i * step)), reference: f.transforms(f.array(at + head + P + A * 2)) });
    } else if (cls === 'hkaAnimationBinding') bind.set(f.deref(at + head + P), f.i16s(at + head + P * 2));
    else if (/^hka\w*Animation$/.test(cls)) {
      const duration = f.f32(at + head + 4), tracks = f.i32(at + head + 8), floats = f.i32(at + head + 12), ann = f.array(at + head + 16 + P);
      const trackNames: string[] = [], annotations: HkAnimation['annotations'] = [];
      for (let i = 0; i < ann.n; i++) {
        const q = ann.at + i * (P + A); trackNames.push(f.string(q)); const list = f.array(q + P);
        for (let k = 0; k < list.n; k++) annotations.push({ time: f.f32(list.at + k * P * 2), text: f.string(list.at + k * P * 2 + P) });
      }
      const o = at + head + 16 + P + A; let frames: number, out: Float32Array;
      if (cls === 'hkaSplineCompressedAnimation') {
        const c = P === 8 ? o + 32 : o + 28; frames = f.i32(o);
        const bytes = f.array(c + A * 4);
        out = decodeSpline({ frames, tracks, floatTracks: floats, blocks: f.i32(o + 4), maxFramesPerBlock: f.i32(o + 8), maskSize: f.i32(o + 12), blockOffsets: f.u32s(c), data: f.r.u8arr.subarray(bytes.at, bytes.at + bytes.n) });
      } else if (cls === 'hkaInterleavedUncompressedAnimation') { const t = f.array(o); frames = tracks ? t.n / tracks : 0; out = f.transforms(t); }
      else throw new Error(`Unsupported animation compression: ${cls}`);
      anims.set(at, { duration, frames, tracks, data: out, trackNames, trackToBone: new Int16Array(), annotations: annotations.sort((a, b) => a.time - b.time) });
    }
  }
  for (const [at, a] of anims) a.trackToBone = bind.get(at) ?? a.trackToBone;
  return { skeletons, animations: [...anims.values()], pointerSize: P };
}
