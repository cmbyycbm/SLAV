// TRI morph files: RaceMenu/BodySlide body morphs ("PIRT") and FaceGen expression tris ("FRTRI003").
import { Reader } from './vfs.js';

// -> { shapes: Map(shapeName -> [{name, idx:Uint16Array|Uint32Array, d:Float32Array(n*3)}]) } or { face: [{name, d:Float32Array(nv*3)}], nv }
export function parseTRI(buf) {
  const r = new Reader(buf), magic = r.str(4);
  if (magic === 'PIRT') {
    const shapes = new Map();
    for (let s = r.u16(); s > 0; s--) {
      const shape = r.str(r.u8_()), list = [];
      for (let m = r.u16(); m > 0; m--) {
        const name = r.str(r.u8_()), mult = r.f32(), n = r.u16();
        const idx = new Uint16Array(n), d = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) { idx[i] = r.u16(); d[i * 3] = r.i16() * mult; d[i * 3 + 1] = r.i16() * mult; d[i * 3 + 2] = r.i16() * mult; }
        list.push({ name, idx, d });
      }
      shapes.set(shape, list);
    }
    return { shapes };
  }
  r.o = 0;
  if (r.str(8) !== 'FRTRI003') return null;
  const nv = r.u32(), nt = r.u32(), nq = r.u32(); r.u32(); r.u32(); const nuv = r.u32(); const flags = r.u32();
  const nm = r.u32(), nmod = r.u32(), nmv = r.u32(); r.skip(16);
  r.skip(nv * 12 + nmv * 12 + nt * 12 + nq * 16);
  if (nuv) r.skip(nuv * 8 + nt * 12 + nq * 16);
  const face = [];
  for (let m = 0; m < nm; m++) {
    const name = r.str(r.u32()), mult = r.f32(), d = new Float32Array(nv * 3);
    for (let i = 0; i < nv * 3; i++) d[i] = r.i16() * mult;
    face.push({ name, d });
  }
  return { face, nv };
}
