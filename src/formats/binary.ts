/** Little-endian cursor over an ArrayBuffer. Shared by every binary format reader. */
export class Reader {
  readonly view: DataView; readonly u8arr: Uint8Array; pos = 0;
  constructor(data: ArrayBuffer | Uint8Array) {
    this.u8arr = data instanceof Uint8Array ? data : new Uint8Array(data);
    this.view = new DataView(this.u8arr.buffer, this.u8arr.byteOffset, this.u8arr.byteLength);
  }
  get length() { return this.u8arr.byteLength; }
  u8() { return this.view.getUint8(this.pos++); }
  u16() { const v = this.view.getUint16(this.pos, true); this.pos += 2; return v; }
  i16() { const v = this.view.getInt16(this.pos, true); this.pos += 2; return v; }
  u32() { const v = this.view.getUint32(this.pos, true); this.pos += 4; return v; }
  i32() { const v = this.view.getInt32(this.pos, true); this.pos += 4; return v; }
  f32() { const v = this.view.getFloat32(this.pos, true); this.pos += 4; return v; }
  floats(n: number) { const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = this.f32(); return a; }
  u16s(n: number) { const a = new Uint16Array(n); for (let i = 0; i < n; i++) a[i] = this.u16(); return a; }
  bytes(n: number) {
    if (n < 0 || this.pos + n > this.length) throw new RangeError(`read of ${n} bytes past the end of the file`);
    const a = this.u8arr.subarray(this.pos, this.pos + n); this.pos += n; return a;
  }
  str(n: number) { return latin1(this.bytes(n)); }
  /** u8 length-prefixed string */
  str8() { return this.str(this.u8()).replace(/\0+$/, ''); }
  /** u32 length-prefixed string */
  str32() { return this.str(this.u32()); }
  cstrAt(at: number) { let e = at; while (e < this.length && this.u8arr[e]) e++; return latin1(this.u8arr.subarray(at, e)); }
  align(n: number, base = 0) { const r = (this.pos - base) % n; if (r) this.pos += n - r; }
}

/** Growable little-endian writer. */
export class Writer {
  private buf = new Uint8Array(4096); private view = new DataView(this.buf.buffer); pos = 0; private end = 0;
  private need(n: number) {
    if (this.pos + n > this.buf.length) {
      const b = new Uint8Array(Math.max(this.buf.length * 2, this.pos + n)); b.set(this.buf); this.buf = b; this.view = new DataView(b.buffer);
    }
  }
  private put(n: number, f: (p: number) => void) { this.need(n); f(this.pos); this.pos += n; if (this.pos > this.end) this.end = this.pos; return this; }
  u8(v: number) { return this.put(1, p => this.view.setUint8(p, v)); }
  u16(v: number) { return this.put(2, p => this.view.setUint16(p, v, true)); }
  i16(v: number) { return this.put(2, p => this.view.setInt16(p, v, true)); }
  u32(v: number) { return this.put(4, p => this.view.setUint32(p, v, true)); }
  i32(v: number) { return this.put(4, p => this.view.setInt32(p, v, true)); }
  f32(v: number) { return this.put(4, p => this.view.setFloat32(p, v, true)); }
  floats(a: ArrayLike<number>) { for (let i = 0; i < a.length; i++) this.f32(a[i]); return this; }
  bytes(a: ArrayLike<number>) { return this.put(a.length, p => this.buf.set(a, p)); }
  str(s: string) { return this.bytes(fromLatin1(s)); }
  zeros(n: number) { return this.put(n, p => this.buf.fill(0, p, p + n)); }
  align(n: number) { const r = this.pos % n; return r ? this.zeros(n - r) : this; }
  done() { return this.buf.slice(0, this.end); }
}

const dec = new TextDecoder('windows-1252');
export const latin1 = (b: Uint8Array) => dec.decode(b);
export const fromLatin1 = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0) & 255);

/** Decode text files that may be UTF-8 (with or without BOM), UTF-16 or cp1252; mod authors use all of them. */
export function decodeText(b: Uint8Array) {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return latin1(b); }
}

export function halfToFloat(h: number) {
  const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, f = h & 1023;
  if (e === 0) return s * f * 2 ** -24;
  if (e === 31) return f ? NaN : s * Infinity;
  return s * (1 + f / 1024) * 2 ** (e - 15);
}
const f32 = new Float32Array(1), i32 = new Int32Array(f32.buffer);
export function floatToHalf(v: number) {
  f32[0] = v; const x = i32[0], s = (x >> 16) & 0x8000, e = ((x >> 23) & 255) - 112, m = x & 0x7fffff;
  if (e <= 0) return e < -10 ? s : s | (((m | 0x800000) >> (1 - e)) + 0x1000 >> 13);
  if (e >= 31) return s | 0x7c00;
  return s + (e << 10) + ((m + 0x1000) >> 13);
}
