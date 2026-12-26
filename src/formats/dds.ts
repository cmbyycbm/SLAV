/** DDS reader. Returns GPU-ready blocks plus a CPU decoder, because phones rarely support BC formats natively. */
export type DdsFormat = 'bc1' | 'bc2' | 'bc3' | 'bc4' | 'bc5' | 'bc7' | 'rgba';
export interface DdsMip { width: number; height: number; data: Uint8Array }
export interface Dds { format: DdsFormat; mips: DdsMip[] }

export function parseDds(buf: Uint8Array): Dds {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (buf.length < 128 || v.getUint32(0, true) !== 0x20534444) throw new Error('Not a DDS texture');
  const height = v.getUint32(12, true), width = v.getUint32(16, true), count = Math.max(1, v.getUint32(28, true)), pf = v.getUint32(80, true);
  const cc = String.fromCharCode(...buf.subarray(84, 88)), bits = v.getUint32(88, true), masks = [92, 96, 100, 104].map(o => v.getUint32(o, true));
  let at = 128, format: DdsFormat | undefined, dx = 0;
  if (pf & 4) {
    if (cc === 'DX10') { dx = v.getUint32(128, true); at = 148; format = dx >= 70 && dx <= 72 ? 'bc1' : dx >= 73 && dx <= 75 ? 'bc2' : dx >= 76 && dx <= 78 ? 'bc3' : dx >= 79 && dx <= 81 ? 'bc4' : dx >= 82 && dx <= 84 ? 'bc5' : dx >= 97 && dx <= 99 ? 'bc7' : [28, 29, 87, 88, 91, 93].includes(dx) ? 'rgba' : undefined; }
    else format = ({ DXT1: 'bc1', DXT2: 'bc2', DXT3: 'bc2', DXT4: 'bc3', DXT5: 'bc3', ATI1: 'bc4', BC4U: 'bc4', ATI2: 'bc5', BC5U: 'bc5' } as Record<string, DdsFormat>)[cc];
  } else format = 'rgba';
  if (!format) throw new Error(`Unsupported DDS format ${cc.trim()}${dx ? ' ' + dx : ''}`);
  const px = dx ? 32 : bits, block = format === 'bc1' || format === 'bc4' ? 8 : 16, mips: DdsMip[] = [];
  const m = dx ? (dx === 28 || dx === 29 ? [0xff, 0xff00, 0xff0000, 0xff000000] : [0xff0000, 0xff00, 0xff, 0xff000000]) : masks;
  for (let i = 0, w = width, h = height; i < count; i++, w = Math.max(1, w >> 1), h = Math.max(1, h >> 1)) {
    const n = format === 'rgba' ? w * h * px / 8 : Math.ceil(w / 4) * Math.ceil(h / 4) * block;
    if (at + n > buf.length) break;
    const raw = buf.subarray(at, at + n); at += n;
    mips.push({ width: w, height: h, data: format === 'rgba' ? unpack(raw, px / 8, m, w * h, pf) : raw });
  }
  if (!mips.length) throw new Error('Truncated DDS texture');
  return { format, mips };
}

function unpack(src: Uint8Array, bpp: number, masks: number[], n: number, pf: number) {
  const out = new Uint8Array(n * 4), ch = masks.map(m => { if (!m) return null; const s = Math.clz32(m & -m) ^ 31; return { m, s, max: (m >>> s) }; }), grey = !!(pf & 0x20000);
  for (let i = 0; i < n; i++) {
    let p = 0; for (let b = 0; b < bpp; b++) p |= src[i * bpp + b] << (b * 8); p >>>= 0;
    for (let k = 0; k < 4; k++) { const c = ch[grey && k < 3 ? 0 : k]; out[i * 4 + k] = c ? ((p & c.m) >>> c.s) * 255 / c.max : k === 3 ? 255 : 0; }
  }
  return out;
}

export function decodeMip(format: DdsFormat, mip: DdsMip): Uint8Array {
  if (format === 'rgba') return mip.data;
  const { width: w, height: h, data } = mip, out = new Uint8Array(w * h * 4), px = new Uint8Array(64), size = format === 'bc1' || format === 'bc4' ? 8 : 16;
  let o = 0;
  for (let y = 0; y < h; y += 4) for (let x = 0; x < w; x += 4, o += size) {
    if (format === 'bc7') bc7(data, o, px);
    else if (format === 'bc4' || format === 'bc5') {
      channel(data, o, px, 0); if (format === 'bc5') channel(data, o + 8, px, 1);
      for (let i = 0; i < 64; i += 4) { if (format === 'bc4') { px[i + 1] = px[i + 2] = px[i]; } else { const a = px[i] / 127.5 - 1, b = px[i + 1] / 127.5 - 1; px[i + 2] = (Math.sqrt(Math.max(0, 1 - a * a - b * b)) + 1) * 127.5; } px[i + 3] = 255; }
    } else {
      color(data, o + size - 8, px, format === 'bc1');
      if (format === 'bc3') channel(data, o, px, 3);
      if (format === 'bc2') for (let i = 0; i < 16; i++) px[i * 4 + 3] = ((data[o + (i >> 1)] >> ((i & 1) * 4)) & 15) * 17;
    }
    for (let j = 0; j < 4 && y + j < h; j++) for (let i = 0; i < 4 && x + i < w; i++) { const d = ((y + j) * w + x + i) * 4, s = (j * 4 + i) * 4; out[d] = px[s]; out[d + 1] = px[s + 1]; out[d + 2] = px[s + 2]; out[d + 3] = px[s + 3]; }
  }
  return out;
}
const C = new Uint8Array(16);
function color(d: Uint8Array, o: number, px: Uint8Array, punch: boolean) {
  const a = d[o] | (d[o + 1] << 8), b = d[o + 2] | (d[o + 3] << 8);
  [a, b].forEach((c, i) => { C[i * 4] = ((c >> 11) * 527 + 23) >> 6; C[i * 4 + 1] = (((c >> 5) & 63) * 259 + 33) >> 6; C[i * 4 + 2] = ((c & 31) * 527 + 23) >> 6; C[i * 4 + 3] = 255; });
  const four = a > b || !punch;
  for (let k = 0; k < 3; k++) { C[8 + k] = four ? (2 * C[k] + C[4 + k]) / 3 : (C[k] + C[4 + k]) / 2; C[12 + k] = four ? (C[k] + 2 * C[4 + k]) / 3 : 0; }
  C[11] = 255; C[15] = four ? 255 : 0;
  for (let i = 0; i < 16; i++) { const s = ((d[o + 4 + (i >> 2)] >> ((i & 3) * 2)) & 3) * 4; for (let k = 0; k < 4; k++) px[i * 4 + k] = C[s + k]; }
}
const A = new Uint8Array(8);
function channel(d: Uint8Array, o: number, px: Uint8Array, k: number) {
  const a = A[0] = d[o], b = A[1] = d[o + 1];
  if (a > b) for (let i = 1; i < 7; i++) A[i + 1] = ((7 - i) * a + i * b) / 7; else { for (let i = 1; i < 5; i++) A[i + 1] = ((5 - i) * a + i * b) / 5; A[6] = 0; A[7] = 255; }
  for (let i = 0; i < 16; i++) { const bit = i * 3, q = o + 2 + (bit >> 3), v = d[q] | ((bit >> 3) < 5 ? d[q + 1] << 8 : 0); px[i * 4 + k] = A[(v >> (bit & 7)) & 7]; }
}

// ---- BC7. Mode table: subsets, partition bits, rotation bits, index selection, colour bits, alpha bits, p-bits (1 endpoint / 2 shared), index bits, secondary index bits
const MODES = [[3, 4, 0, 0, 4, 0, 1, 3, 0], [2, 6, 0, 0, 6, 0, 2, 3, 0], [3, 6, 0, 0, 5, 0, 0, 2, 0], [2, 6, 0, 0, 7, 0, 1, 2, 0], [1, 0, 2, 1, 5, 6, 0, 2, 3], [1, 0, 2, 0, 7, 8, 0, 2, 2], [1, 0, 0, 0, 7, 7, 1, 4, 0], [2, 6, 0, 0, 5, 5, 1, 2, 0]];
const W: Record<number, number[]> = { 2: [0, 21, 43, 64], 3: [0, 9, 18, 27, 37, 46, 55, 64], 4: [0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64] };
/** 2-subset shapes, one bit per texel (bit 0 = texel 0). */
const P2 = [0xcccc, 0x8888, 0xeeee, 0xecc8, 0xc880, 0xfeec, 0xfec8, 0xec80, 0xc800, 0xffec, 0xfe80, 0xe800, 0xffe8, 0xff00, 0xfff0, 0xf000, 0xf710, 0x008e, 0x7100, 0x08ce, 0x008c, 0x7310, 0x3100, 0x8cce, 0x088c, 0x3110, 0x6666, 0x366c, 0x17e8, 0x0ff0, 0x718e, 0x399c, 0xaaaa, 0xf0f0, 0x5a5a, 0x33cc, 0x3c3c, 0x55aa, 0x9696, 0xa55a, 0x73ce, 0x13c8, 0x324c, 0x3bdc, 0x6996, 0xc33c, 0x9966, 0x0660, 0x0272, 0x04e4, 0x4e40, 0x2720, 0xc936, 0x936c, 0x39c6, 0x639c, 0x9336, 0x9cc6, 0x817e, 0xe718, 0xccf0, 0x0fcc, 0x7744, 0xee22];
/** 3-subset shapes, two bits per texel. */
const P3 = [0xaa685050, 0x6a5a5040, 0x5a5a4200, 0x5450a0a8, 0xa5a50000, 0xa0a05050, 0x5555a0a0, 0x5a5a5050, 0xaa550000, 0xaa555500, 0xaaaa5500, 0x90909090, 0x94949494, 0xa4a4a4a4, 0xa9a59450, 0x2a0a4250, 0xa5945040, 0x0a425054, 0xa5a5a500, 0x55a0a0a0, 0xa8a85454, 0x6a6a4040, 0xa4a45000, 0x1a1a0500, 0x0050a4a4, 0xaaa59090, 0x14696914, 0x69691400, 0xa08585a0, 0xaa821414, 0x50a4a450, 0x6a5a0200, 0xa9a58000, 0x5090a0a8, 0xa8a09050, 0x24242424, 0x00aa5500, 0x24924924, 0x24499224, 0x50a50a50, 0x500aa550, 0xaaaa4444, 0x66660000, 0xa5a0a5a0, 0x50a050a0, 0x69286928, 0x44aaaa44, 0x66666600, 0xaa444444, 0x54a854a8, 0x95809580, 0x96969600, 0xa85454a8, 0x80959580, 0xaa141414, 0x96960000, 0xaaaa1414, 0xa05050a0, 0xa0a5a5a0, 0x96000000, 0x40804080, 0xa9a8a9a8, 0xaaaaaa44, 0x2a4a5254];
const A2 = [15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 2, 8, 2, 2, 8, 8, 15, 2, 8, 2, 2, 8, 8, 2, 2, 15, 15, 6, 8, 2, 8, 15, 15, 2, 8, 2, 2, 2, 15, 15, 6, 6, 2, 6, 8, 15, 15, 2, 2, 15, 15, 15, 15, 15, 2, 2, 15];
const A3a = [3, 3, 15, 15, 8, 3, 15, 15, 8, 8, 6, 6, 6, 5, 3, 3, 3, 3, 8, 15, 3, 3, 6, 10, 5, 8, 8, 6, 8, 5, 15, 15, 8, 15, 3, 5, 6, 10, 8, 15, 15, 3, 15, 5, 15, 15, 15, 15, 3, 15, 5, 5, 5, 8, 5, 10, 5, 10, 8, 13, 15, 12, 3, 3];
const A3b = [15, 8, 8, 3, 15, 15, 3, 8, 15, 15, 15, 15, 15, 15, 15, 8, 15, 8, 15, 3, 15, 8, 15, 8, 3, 15, 6, 10, 15, 15, 10, 8, 15, 3, 15, 10, 10, 8, 9, 10, 6, 15, 8, 15, 3, 6, 6, 8, 15, 3, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 3, 15, 15, 8];
const E = new Uint8Array(24);
function bc7(d: Uint8Array, o: number, px: Uint8Array) {
  let bit = 0; const get = (n: number) => { let v = 0; for (let i = 0; i < n; i++, bit++) v |= ((d[o + (bit >> 3)] >> (bit & 7)) & 1) << i; return v; };
  let mode = 0; while (mode < 8 && !get(1)) mode++;
  if (mode > 7) { px.fill(0); return; }
  const [ns, pb, rb, sb, cb, ab, pk, ib, ib2] = MODES[mode], part = get(pb), rot = get(rb), sel = get(sb), ne = ns * 2;
  for (let k = 0; k < 3; k++) for (let e = 0; e < ne; e++) E[e * 4 + k] = get(cb);
  for (let e = 0; e < ne; e++) E[e * 4 + 3] = ab ? get(ab) : 255;
  if (pk) { const p = Array.from({ length: pk === 1 ? ne : ns }, () => get(1)); for (let e = 0; e < ne; e++) for (let k = 0; k < (ab ? 4 : 3); k++) E[e * 4 + k] = (E[e * 4 + k] << 1) | p[pk === 1 ? e : e >> 1]; }
  const ex = (v: number, n: number) => (v << (8 - n)) | (v >> (2 * n - 8)), extra = pk ? 1 : 0;
  for (let e = 0; e < ne; e++) { for (let k = 0; k < 3; k++) E[e * 4 + k] = ex(E[e * 4 + k], cb + extra); if (ab) E[e * 4 + 3] = ex(E[e * 4 + 3], ab + extra); }
  const sub = (i: number) => ns === 1 ? 0 : ns === 2 ? (P2[part] >> i) & 1 : (P3[part] >>> (i * 2)) & 3;
  const anchor = (i: number) => i === 0 || (ns === 2 && i === A2[part]) || (ns === 3 && (i === A3a[part] || i === A3b[part]));
  const i1 = Array.from({ length: 16 }, (_, i) => get(anchor(i) ? ib - 1 : ib)), i2 = ib2 ? Array.from({ length: 16 }, (_, i) => get(i ? ib2 : ib2 - 1)) : i1;
  for (let i = 0; i < 16; i++) {
    const s = sub(i) * 8, wa = W[ib][i1[i]], wb = ib2 ? W[ib2][i2[i]] : wa, wc = sel ? wb : wa, wd = ib2 ? (sel ? wa : wb) : wa;
    for (let k = 0; k < 4; k++) { const w = k < 3 ? wc : wd; px[i * 4 + k] = ((64 - w) * E[s + k] + w * E[s + 4 + k] + 32) >> 6; }
    if (rot) { const t = px[i * 4 + 3]; px[i * 4 + 3] = px[i * 4 + rot - 1]; px[i * 4 + rot - 1] = t; }
  }
}
