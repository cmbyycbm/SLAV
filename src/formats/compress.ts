import { inflateSync, unzlibSync } from 'fflate';

export const inflateRaw = (b: Uint8Array, size: number) => inflateSync(b, { out: new Uint8Array(size) });
export const inflateZlib = (b: Uint8Array, size: number) => unzlibSync(b, { out: new Uint8Array(size) });

/** LZ4 frame format (used by Skyrim SE archives). */
export function unlz4Frame(src: Uint8Array, size: number): Uint8Array {
  const v = new DataView(src.buffer, src.byteOffset, src.byteLength), out = new Uint8Array(size);
  if (v.getUint32(0, true) !== 0x184d2204) throw new Error('Bad LZ4 frame');
  const flg = src[4]; let i = 7 + (flg & 8 ? 8 : 0) + (flg & 1 ? 4 : 0), o = 0;
  for (;;) {
    const n = v.getUint32(i, true); i += 4; if (!n) break;
    const len = n & 0x7fffffff, end = i + len;
    if (end > src.length) throw new Error('Truncated LZ4 block');
    if (n & 0x80000000) { out.set(src.subarray(i, end), o); o += len; i = end; }
    else while (i < end) {
      const tok = src[i++]; let lit = tok >> 4; if (lit === 15) for (let b = 255; b === 255;) { b = src[i++]; lit += b; }
      out.set(src.subarray(i, i + lit), o); i += lit; o += lit; if (i >= end) break;
      const back = src[i] | (src[i + 1] << 8); i += 2; let m = tok & 15; if (m === 15) for (let b = 255; b === 255;) { b = src[i++]; m += b; } m += 4;
      if (!back || back > o) throw new Error('Corrupt LZ4 data');
      for (let p = o - back; m > 0 && o < size; m--) out[o++] = out[p++];
    }
    if (flg & 16) i += 4;
  }
  return out;
}
