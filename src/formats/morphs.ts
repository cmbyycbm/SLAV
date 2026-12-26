/** Morph containers: BodySlide OSD/BSD and RaceMenu body TRI ("PIRT"). A morph is a sparse list of vertex offsets. */
import { Reader, Writer } from './binary';

export interface Morph { index: Uint16Array | Uint32Array; delta: Float32Array }

export function parseOsd(data: Uint8Array): Map<string, Morph> {
  const r = new Reader(data), magic = r.str(4); if (magic !== 'OSD\0' && magic !== '\0DSO') throw new Error('Not a BodySlide OSD file');
  r.u32(); const out = new Map<string, Morph>();
  for (let n = r.u32(); n > 0; n--) {
    const name = r.str8(), c = r.u16(), index = new Uint16Array(c), delta = new Float32Array(c * 3);
    for (let i = 0; i < c; i++) { index[i] = r.u16(); for (let k = 0; k < 3; k++) delta[i * 3 + k] = r.f32(); }
    out.set(name, { index, delta });
  }
  return out;
}
export function writeOsd(m: Map<string, Morph>): Uint8Array {
  const w = new Writer().str('\0DSO').u32(1).u32(m.size);
  for (const [name, { index, delta }] of m) { w.u8(name.length).str(name).u16(index.length); for (let i = 0; i < index.length; i++) w.u16(index[i]).floats(delta.subarray(i * 3, i * 3 + 3)); }
  return w.done();
}
export function parseBsd(data: Uint8Array): Morph {
  const r = new Reader(data), c = r.u32(); if (r.length < 4 + c * 16) throw new Error('Not a BodySlide BSD file');
  const index = new Uint32Array(c), delta = new Float32Array(c * 3);
  for (let i = 0; i < c; i++) { index[i] = r.u32(); for (let k = 0; k < 3; k++) delta[i * 3 + k] = r.f32(); }
  return { index, delta };
}
/** shape name → morph name → offsets */
export function parseBodyTri(data: Uint8Array): Map<string, Map<string, Morph>> {
  const r = new Reader(data), out = new Map<string, Map<string, Morph>>(); if (r.str(4) !== 'PIRT') throw new Error('Not a RaceMenu body TRI file');
  for (let s = r.u16(); s > 0; s--) {
    const morphs = new Map<string, Morph>(); out.set(r.str8(), morphs);
    for (let n = r.u16(); n > 0; n--) {
      const name = r.str8(), mul = r.f32(), c = r.u16(), index = new Uint16Array(c), delta = new Float32Array(c * 3);
      for (let i = 0; i < c; i++) { index[i] = r.u16(); for (let k = 0; k < 3; k++) delta[i * 3 + k] = r.i16() * mul; }
      morphs.set(name, { index, delta });
    }
  }
  return out;
}
