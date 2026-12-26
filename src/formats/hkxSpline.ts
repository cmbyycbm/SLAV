/** Decoder for hkaSplineCompressedAnimation blocks. Output is frames × tracks × 10 (t3 q4 s3). */
import { Reader } from './binary';

export interface SplineInput { frames: number; tracks: number; floatTracks: number; blocks: number; maxFramesPerBlock: number; maskSize: number; blockOffsets: number[]; data: Uint8Array }
/** A curve of `dim` channels. Static curves have one control point. */
interface Curve { dim: number; degree: number; knots?: Uint8Array; points: Float32Array }
const QUAT_BYTES = [4, 5, 6, 3, 2, 16], QUAT_ALIGN = [4, 1, 2, 1, 2, 4];

export function decodeSpline(s: SplineInput): Float32Array {
  const out = new Float32Array(s.frames * s.tracks * 10), r = new Reader(s.data), perBlock = Math.max(1, s.maxFramesPerBlock - 1);
  for (let b = 0; b < s.blocks; b++) {
    const start = s.blockOffsets[b], first = b * perBlock, last = b === s.blocks - 1 ? s.frames : Math.min(s.frames, first + perBlock);
    r.pos = start; const masks = r.bytes(s.tracks * 4); r.pos = start + s.maskSize;
    for (let t = 0; t < s.tracks; t++) {
      const q = masks[t * 4], pos = vector(r, start, masks[t * 4 + 1], q & 3, 0), rot = rotation(r, start, masks[t * 4 + 2], (q >> 2) & 15), scl = vector(r, start, masks[t * 4 + 3], q >> 6, 1);
      for (let f = first; f < last; f++) { const o = (f * s.tracks + t) * 10; evaluate(pos, f - first, out, o); evaluate(rot, f - first, out, o + 3); normalize(out, o + 3); evaluate(scl, f - first, out, o + 7); }
    }
  }
  return out;
}

function vector(r: Reader, base: number, mask: number, quant: number, identity: number): Curve {
  const spline = (mask >> 4) & 7;
  if (!spline) { const p = new Float32Array([identity, identity, identity]); for (let i = 0; i < 3; i++) if (mask & (1 << i)) p[i] = r.f32(); return { dim: 3, degree: 0, points: p }; }
  if (quant > 1) throw new Error('Unsupported vector quantization');
  const n = r.u16() + 1, degree = r.u8(), knots = r.bytes(n + degree + 1); r.align(4, base);
  const lo = [identity, identity, identity], span = [0, 0, 0];
  for (let i = 0; i < 3; i++) if (spline & (1 << i)) { lo[i] = r.f32(); span[i] = r.f32() - lo[i]; } else if (mask & (1 << i)) lo[i] = r.f32();
  const points = new Float32Array(n * 3);
  for (let c = 0; c < n; c++) for (let i = 0; i < 3; i++) points[c * 3 + i] = spline & (1 << i) ? lo[i] + span[i] * (quant ? r.u16() / 65535 : r.u8() / 255) : lo[i];
  r.align(4, base); return { dim: 3, degree, knots, points };
}

function rotation(r: Reader, base: number, mask: number, quant: number): Curve {
  if (mask & 0xf0) {
    if (!(quant in QUAT_BYTES)) throw new Error('Unsupported rotation quantization');
    const n = r.u16() + 1, degree = r.u8(), knots = r.bytes(n + degree + 1); r.align(QUAT_ALIGN[quant], base);
    const points = new Float32Array(n * 4);
    for (let c = 0; c < n; c++) {
      quat(r, quant, points, c * 4);
      if (c) { let d = 0; for (let k = 0; k < 4; k++) d += points[c * 4 + k] * points[c * 4 - 4 + k]; if (d < 0) for (let k = 0; k < 4; k++) points[c * 4 + k] *= -1; }
    }
    r.align(4, base); return { dim: 4, degree, knots, points };
  }
  const p = new Float32Array([0, 0, 0, 1]);
  if (mask & 0x0f) { r.align(QUAT_ALIGN[quant] ?? 1, base); quat(r, quant, p, 0); r.align(4, base); }
  return { dim: 4, degree: 0, points: p };
}

/** Smallest-three layouts store the dropped component's index and sign beside three fixed-point values. */
function threeComp(v: number[], shift: number, neg: boolean, scale: number, o: Float32Array, at: number) {
  const s = v.map(x => x * scale), w = Math.sqrt(Math.max(0, 1 - s[0] ** 2 - s[1] ** 2 - s[2] ** 2));
  for (let i = 0, k = 0; i < 4; i++) o[at + i] = i === shift ? (neg ? -w : w) : s[k++];
}
function quat(r: Reader, kind: number, o: Float32Array, at: number) {
  switch (kind) {
    case 0: {
      const c = r.u32(), R0 = ((c >>> 18) & 1023) / 1023, R = 1 - R0 * R0, pt = c & 0x3ffff; let phi = Math.floor(Math.sqrt(pt)), theta = 0;
      if (phi > 0) { theta = (Math.PI / 4) * (pt - phi * phi) / phi; phi *= Math.PI / 2 / 511; }
      const m = Math.sqrt(Math.max(0, 1 - R * R));
      const v = [Math.sin(phi) * Math.cos(theta) * m, Math.sin(phi) * Math.sin(theta) * m, Math.cos(phi) * m, R];
      for (let i = 0; i < 4; i++) o[at + i] = c & (0x10000000 << i) ? -v[i] : v[i]; return;
    }
    case 1: { const lo = r.u32(), hi = r.u8(); threeComp([(lo & 4095) - 2047, ((lo >>> 12) & 4095) - 2047, ((lo >>> 24) | ((hi & 15) << 8)) - 2047], (hi >> 4) & 3, !!((hi >> 6) & 1), 1 / (2047 * Math.SQRT2), o, at); return; }
    case 2: { const x = r.u16(), y = r.u16(), z = r.u16(); threeComp([x, y, z].map(v => (v & 0x7fff) - 16383), ((y >> 14) & 2) | (x >> 15), !!(z >> 15), 1 / (16383 * Math.SQRT2), o, at); return; }
    case 5: for (let i = 0; i < 4; i++) o[at + i] = r.f32(); return;
    default: throw new Error(`Unsupported rotation quantization ${kind}`);
  }
}
function normalize(a: Float32Array, i: number) { const l = Math.hypot(a[i], a[i + 1], a[i + 2], a[i + 3]) || 1; for (let k = 0; k < 4; k++) a[i + k] /= l; }

const N = new Float64Array(16), L = new Float64Array(16), R = new Float64Array(16);
/** Evaluate a B-spline at frame u (The NURBS Book, algorithms A2.1 to A3.1). */
function evaluate(c: Curve, u: number, out: Float32Array, at: number) {
  const { dim, degree: p, knots: K, points: P } = c;
  if (!K) { for (let k = 0; k < dim; k++) out[at + k] = P[k]; return; }
  const n = P.length / dim - 1; let span: number;
  if (u >= K[n + 1]) { span = n; u = K[n + 1]; } else { let lo = p, hi = n + 1; span = (lo + hi) >> 1; while (u < K[span] || u >= K[span + 1]) { if (hi - lo <= 1) break; if (u < K[span]) hi = span; else lo = span; span = (lo + hi) >> 1; } }
  N[0] = 1;
  for (let j = 1; j <= p; j++) { L[j] = u - K[span + 1 - j]; R[j] = K[span + j] - u; let saved = 0; for (let k = 0; k < j; k++) { const d = R[k + 1] + L[j - k], t = d ? N[k] / d : 0; N[k] = saved + R[k + 1] * t; saved = L[j - k] * t; } N[j] = saved; }
  for (let k = 0; k < dim; k++) { let v = 0; for (let j = 0; j <= p; j++) v += N[j] * P[(span - p + j) * dim + k]; out[at + k] = v; }
}
