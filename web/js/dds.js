import * as THREE from 'three';
export const GPU = { s3tc: true, s3tcSrgb: true, bptc: true, rgtc: true, maxSoft: 1024 }; // filled in by detectGPU
export function detectGPU(gl) { GPU.s3tc = !!gl.getExtension('WEBGL_compressed_texture_s3tc'); GPU.s3tcSrgb = !!gl.getExtension('WEBGL_compressed_texture_s3tc_srgb'); GPU.bptc = !!gl.getExtension('EXT_texture_compression_bptc'); GPU.rgtc = !!gl.getExtension('EXT_texture_compression_rgtc'); }

// ---- software block decoders: type 1/3/5 = BC1/2/3, 8 = BC4, 9 = BC5, 7 = BC7 ----
export function decodeBC(s, w, h, type) {
  const out = new Uint8Array(w * h * 4), px = new Uint8Array(64), bs = type === 1 || type === 8 ? 8 : 16; let o = 0;
  for (let y = 0; y < h; y += 4) for (let x = 0; x < w; x += 4, o += bs) {
    if (type === 7) bc7(s, o, px); else if (type === 8) { bc4(s, o, px, 0); for (let i = 0; i < 16; i++) { px[i * 4 + 1] = px[i * 4 + 2] = 0; px[i * 4 + 3] = 255; } }
    else if (type === 9) { bc4(s, o, px, 0); bc4(s, o + 8, px, 1); for (let i = 0; i < 16; i++) { px[i * 4 + 2] = 0; px[i * 4 + 3] = 255; } }
    else { bc1(s, type === 1 ? o : o + 8, px, type === 1); if (type === 5) bc4(s, o, px, 3); else if (type === 3) for (let i = 0; i < 16; i++) px[i * 4 + 3] = ((s[o + (i >> 1)] >> ((i & 1) * 4)) & 15) * 17; }
    for (let j = 0; j < 4 && y + j < h; j++) for (let i = 0; i < 4 && x + i < w; i++) { const a = ((y + j) * w + x + i) * 4, b = (j * 4 + i) * 4; out[a] = px[b]; out[a + 1] = px[b + 1]; out[a + 2] = px[b + 2]; out[a + 3] = px[b + 3]; }
  }
  return out;
}
const pal = new Uint8Array(16);
function bc1(s, o, d, punch) {
  const c0 = s[o] | s[o + 1] << 8, c1 = s[o + 2] | s[o + 3] << 8;
  for (let k = 0; k < 2; k++) { const c = k ? c1 : c0, r = c >> 11, g = (c >> 5) & 63, b = c & 31; pal[k * 4] = r << 3 | r >> 2; pal[k * 4 + 1] = g << 2 | g >> 4; pal[k * 4 + 2] = b << 3 | b >> 2; pal[k * 4 + 3] = 255; }
  const four = !punch || c0 > c1; for (let k = 0; k < 3; k++) { const a = pal[k], b = pal[4 + k]; pal[8 + k] = four ? (2 * a + b) / 3 : (a + b) / 2; pal[12 + k] = four ? (a + 2 * b) / 3 : 0; } pal[11] = 255; pal[15] = four ? 255 : 0;
  for (let i = 0; i < 16; i++) { const q = ((s[o + 4 + (i >> 2)] >> ((i & 3) * 2)) & 3) * 4; d[i * 4] = pal[q]; d[i * 4 + 1] = pal[q + 1]; d[i * 4 + 2] = pal[q + 2]; d[i * 4 + 3] = pal[q + 3]; }
}
const a8 = new Uint8Array(8);
function bc4(s, o, d, ch) {
  const a = a8[0] = s[o], b = a8[1] = s[o + 1]; if (a > b) for (let i = 1; i < 7; i++) a8[i + 1] = ((7 - i) * a + i * b) / 7; else { for (let i = 1; i < 5; i++) a8[i + 1] = ((5 - i) * a + i * b) / 5; a8[6] = 0; a8[7] = 255; }
  for (let k = 0; k < 2; k++) { const p = o + 2 + k * 3, v = s[p] | s[p + 1] << 8 | s[p + 2] << 16; for (let i = 0; i < 8; i++) d[(k * 8 + i) * 4 + ch] = a8[(v >> (i * 3)) & 7]; }
}
// BC7: [subsets, partition bits, rotation bits, index-select bits, colour bits, alpha bits, endpoint p-bits, shared p-bits, index bits, second index bits]
const M7 = [[3, 4, 0, 0, 4, 0, 1, 0, 3, 0], [2, 6, 0, 0, 6, 0, 0, 1, 3, 0], [3, 6, 0, 0, 5, 0, 0, 0, 2, 0], [2, 6, 0, 0, 7, 0, 1, 0, 2, 0], [1, 0, 2, 1, 5, 6, 0, 0, 2, 3], [1, 0, 2, 0, 7, 8, 0, 0, 2, 2], [1, 0, 0, 0, 7, 7, 1, 0, 4, 0], [2, 6, 0, 0, 5, 5, 1, 0, 2, 0]];
const W7 = { 2: [0, 21, 43, 64], 3: [0, 9, 18, 27, 37, 46, 55, 64], 4: [0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64] };
const P2 = [0xCCCC, 0x8888, 0xEEEE, 0xECC8, 0xC880, 0xFEEC, 0xFEC8, 0xEC80, 0xC800, 0xFFEC, 0xFE80, 0xE800, 0xFFE8, 0xFF00, 0xFFF0, 0xF000, 0xF710, 0x008E, 0x7100, 0x08CE, 0x008C, 0x7310, 0x3100, 0x8CCE, 0x088C, 0x3110, 0x6666, 0x366C, 0x17E8, 0x0FF0, 0x718E, 0x399C, 0xAAAA, 0xF0F0, 0x5A5A, 0x33CC, 0x3C3C, 0x55AA, 0x9696, 0xA55A, 0x73CE, 0x13C8, 0x324C, 0x3BDC, 0x6996, 0xC33C, 0x9966, 0x0660, 0x0272, 0x04E4, 0x4E40, 0x2720, 0xC936, 0x936C, 0x39C6, 0x639C, 0x9336, 0x9CC6, 0x817E, 0xE718, 0xCCF0, 0x0FCC, 0x7744, 0xEE22];
const P3 = [0xAA685050, 0x6A5A5040, 0x5A5A4200, 0x5450A0A8, 0xA5A50000, 0xA0A05050, 0x5555A0A0, 0x5A5A5050, 0xAA550000, 0xAA555500, 0xAAAA5500, 0x90909090, 0x94949494, 0xA4A4A4A4, 0xA9A59450, 0x2A0A4250, 0xA5945040, 0x0A425054, 0xA5A5A500, 0x55A0A0A0, 0xA8A85454, 0x6A6A4040, 0xA4A45000, 0x1A1A0500, 0x0050A4A4, 0xAAA59090, 0x14696914, 0x69691400, 0xA08585A0, 0xAA821414, 0x50A4A450, 0x6A5A0200, 0xA9A58000, 0x5090A0A8, 0xA8A09050, 0x24242424, 0x00AA5500, 0x24924924, 0x24499224, 0x50A50A50, 0x500AA550, 0xAAAA4444, 0x66660000, 0xA5A0A5A0, 0x50A050A0, 0x69286928, 0x44AAAA44, 0x66666600, 0xAA444444, 0x54A854A8, 0x95809580, 0x96969600, 0xA85454A8, 0x80959580, 0xAA141414, 0x96960000, 0xAAAA1414, 0xA05050A0, 0xA0A5A5A0, 0x96000000, 0x40804080, 0xA9A8A9A8, 0xAAAAAA44, 0x2A4A5254];
const A2 = [15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 2, 8, 2, 2, 8, 8, 15, 2, 8, 2, 2, 8, 8, 2, 2, 15, 15, 6, 8, 2, 8, 15, 15, 2, 8, 2, 2, 2, 15, 15, 6, 6, 2, 6, 8, 15, 15, 2, 2, 15, 15, 15, 15, 15, 2, 2, 15];
const A3a = [3, 3, 15, 15, 8, 3, 15, 15, 8, 8, 6, 6, 6, 5, 3, 3, 3, 3, 8, 15, 3, 3, 6, 10, 5, 8, 8, 6, 8, 5, 15, 15, 8, 15, 3, 5, 6, 10, 8, 15, 15, 3, 15, 5, 15, 15, 15, 15, 3, 15, 5, 5, 5, 8, 5, 10, 5, 10, 8, 13, 15, 12, 3, 3];
const A3b = [15, 8, 8, 3, 15, 15, 3, 8, 15, 15, 15, 15, 15, 15, 15, 8, 15, 8, 15, 3, 15, 8, 15, 8, 3, 15, 6, 10, 15, 15, 10, 8, 15, 3, 15, 10, 10, 8, 9, 10, 6, 15, 8, 15, 3, 6, 6, 8, 15, 3, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 3, 15, 15, 8];
const E7 = new Int32Array(24), I7 = new Uint8Array(16), J7 = new Uint8Array(16);
function bc7(s, o, d) {
  let pos = 0; const bits = n => { let v = 0; for (let i = 0; i < n; i++, pos++) v |= ((s[o + (pos >> 3)] >> (pos & 7)) & 1) << i; return v; };
  let m = 0; while (m < 8 && !bits(1)) m++; if (m === 8) { d.fill(0); return; }
  const [ns, pb, rb, isb, cb, ab, epb, spb, ib, ib2] = M7[m], part = bits(pb), rot = bits(rb), sel = bits(isb), ne = ns * 2;
  for (let c = 0; c < 3; c++) for (let e = 0; e < ne; e++) E7[e * 4 + c] = bits(cb); for (let e = 0; e < ne; e++) E7[e * 4 + 3] = ab ? bits(ab) : 255;
  let cw = cb, aw = ab; if (epb || spb) { cw++; if (ab) aw++; const P = []; for (let i = 0; i < (epb ? ne : ns); i++) P.push(bits(1)); for (let e = 0; e < ne; e++) { const p = P[epb ? e : e >> 1]; for (let c = 0; c < (ab ? 4 : 3); c++) E7[e * 4 + c] = E7[e * 4 + c] << 1 | p; } }
  for (let e = 0; e < ne; e++) { for (let c = 0; c < 3; c++) { const v = E7[e * 4 + c] << (8 - cw); E7[e * 4 + c] = v | v >> cw; } if (ab) { const v = E7[e * 4 + 3] << (8 - aw); E7[e * 4 + 3] = v | v >> aw; } }
  const sub = i => ns === 1 ? 0 : ns === 2 ? (P2[part] >> i) & 1 : (P3[part] >>> (i * 2)) & 3, anchor = i => i === 0 || (ns === 2 && i === A2[part]) || (ns === 3 && (i === A3a[part] || i === A3b[part]));
  for (let i = 0; i < 16; i++) I7[i] = bits(anchor(i) ? ib - 1 : ib); if (ib2) for (let i = 0; i < 16; i++) J7[i] = bits(i ? ib2 : ib2 - 1);
  for (let i = 0; i < 16; i++) { const e = sub(i) * 8, wc = sel ? W7[ib2][J7[i]] : W7[ib][I7[i]], wa = ib2 ? (sel ? W7[ib][I7[i]] : W7[ib2][J7[i]]) : wc;
    for (let c = 0; c < 4; c++) { const w = c === 3 ? wa : wc; d[i * 4 + c] = ((64 - w) * E7[e + c] + w * E7[e + 4 + c] + 32) >> 6; }
    if (rot) { const k = i * 4 + rot - 1, t = d[k]; d[k] = d[i * 4 + 3]; d[i * 4 + 3] = t; } }
}

// DDS -> THREE texture (BC1/2/3/5/7 compressed, or uncompressed 32/24-bit)
export function parseDDS(buf, srgb = true, max = GPU.maxSoft) {
  const dv = new DataView(buf), u = o => dv.getUint32(o, true);
  if (u(0) !== 0x20534444) return null;
  let h = u(12), w = u(16), mips = Math.max(1, u(28));
  const pfFlags = u(80), four = String.fromCharCode(...new Uint8Array(buf, 84, 4)), bits = u(88);
  let off = 128, fmt = null, bs = 16, raw = null;
  const dx = four === 'DX10' ? u(128) : 0; if (dx) off += 20;
  if (four === 'DXT1' || dx === 71 || dx === 72) { fmt = THREE.RGBA_S3TC_DXT1_Format; bs = 8; }
  else if (four === 'DXT3' || dx === 74 || dx === 75) fmt = THREE.RGBA_S3TC_DXT3_Format;
  else if (four === 'DXT5' || dx === 77 || dx === 78) fmt = THREE.RGBA_S3TC_DXT5_Format;
  else if (four === 'ATI2' || four === 'BC5U' || dx === 83) fmt = THREE.RED_GREEN_RGTC2_Format;
  else if (four === 'ATI1' || four === 'BC4U' || dx === 80) { fmt = THREE.RED_RGTC1_Format; bs = 8; }
  else if (dx === 98 || dx === 99) fmt = THREE.RGBA_BPTC_Format;
  else if (dx === 87 || dx === 88 || dx === 28 || dx === 29 || (pfFlags & 0x40 && (bits === 32 || bits === 24))) raw = dx ? (dx === 28 || dx === 29 ? 'rgba' : 'bgra') : (bits === 24 ? 'bgr' : (u(92) === 0xff ? 'rgba' : 'bgra'));
  else return null;
  if (raw) {
    const bpp = raw === 'bgr' ? 3 : 4, src = new Uint8Array(buf, off, w * h * bpp), d = new Uint8Array(w * h * 4);
    for (let i = 0, j = 0; i < w * h; i++, j += bpp) {
      if (raw === 'rgba') { d[i * 4] = src[j]; d[i * 4 + 1] = src[j + 1]; d[i * 4 + 2] = src[j + 2]; }
      else { d[i * 4] = src[j + 2]; d[i * 4 + 1] = src[j + 1]; d[i * 4 + 2] = src[j]; }
      d[i * 4 + 3] = bpp === 4 ? src[j + 3] : 255;
    }
    const t = new THREE.DataTexture(d, w, h, THREE.RGBAFormat); t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
    t.needsUpdate = true; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
  }
  const mm = [];
  for (let i = 0; i < mips && w > 0 && h > 0; i++) {
    const size = Math.max(4, w + 3 >> 2 << 2) * Math.max(4, h + 3 >> 2 << 2) / 16 * bs;
    if (off + size > buf.byteLength) break;
    mm.push({ data: new Uint8Array(buf, off, size), width: w, height: h }); off += size;
    w = Math.max(1, w >> 1); h = Math.max(1, h >> 1);
  }
  if (!mm.length) return null;
  const kind = fmt === THREE.RGBA_BPTC_Format ? 'bptc' : fmt === THREE.RED_GREEN_RGTC2_Format || fmt === THREE.RED_RGTC1_Format ? 'rgtc' : 's3tc';
  if (!GPU[kind] || (kind === 's3tc' && srgb && !GPU.s3tcSrgb)) { // decode on the CPU, from the first mip that fits
    const m = mm.find(x => Math.max(x.width, x.height) <= max) || mm[mm.length - 1], type = fmt === THREE.RGBA_S3TC_DXT1_Format ? 1 : fmt === THREE.RGBA_S3TC_DXT3_Format ? 3 : fmt === THREE.RGBA_S3TC_DXT5_Format ? 5 : kind === 'bptc' ? 7 : bs === 8 ? 8 : 9;
    // decoded only when it is uploaded for drawing; memory keeps just the compressed data
    const t = new THREE.DataTexture(null, m.width, m.height, THREE.RGBAFormat); t.image = { width: m.width, height: m.height, get data() { return decodeBC(m.data, m.width, m.height, type); } }; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; }
  const t = new THREE.CompressedTexture(mm, mm[0].width, mm[0].height, fmt);
  t.minFilter = mm.length > 1 ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter; t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.needsUpdate = true; if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
