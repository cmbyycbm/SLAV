// Virtual file system: loose Data files (via server) override BSA archive contents (SE v105 LZ4 / LE v104 zlib).
export class Reader {
  constructor(buf, o = 0) { this.buf = buf; this.dv = new DataView(buf); this.u8 = new Uint8Array(buf); this.o = o; }
  u8_() { return this.u8[this.o++]; } u16() { const v = this.dv.getUint16(this.o, true); this.o += 2; return v; }
  i16() { const v = this.dv.getInt16(this.o, true); this.o += 2; return v; } u32() { const v = this.dv.getUint32(this.o, true); this.o += 4; return v; }
  i32() { const v = this.dv.getInt32(this.o, true); this.o += 4; return v; } f32() { const v = this.dv.getFloat32(this.o, true); this.o += 4; return v; }
  f16() { const h = this.u16(), s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023;
    return e === 0 ? s * m * 5.960464477539063e-8 : e === 31 ? (m ? NaN : s * Infinity) : s * (1 + m / 1024) * Math.pow(2, e - 15); }
  fa(n) { const a = new Array(n); for (let i = 0; i < n; i++) a[i] = this.f32(); return a; }
  str(n) { let s = ''; for (let i = 0; i < n; i++) { const c = this.u8[this.o + i]; if (c) s += String.fromCharCode(c); } this.o += n; return s; }
  cstr() { let s = ''; while (this.u8[this.o]) s += String.fromCharCode(this.u8[this.o++]); this.o++; return s; }
  skip(n) { this.o += n; return this; }
}

export function lz4Frame(src) {
  const u8 = src, out = []; let o = 4; const flg = u8[o++]; o++; // BD
  if (flg & 8) o += 8; if (flg & 1) o += 4; o++; // HC
  const blocks = [];
  while (o + 4 <= u8.length) {
    const sz = u8[o] | (u8[o + 1] << 8) | (u8[o + 2] << 16) | (u8[o + 3] << 24); o += 4;
    if (sz === 0) break;
    const n = sz & 0x7FFFFFFF;
    blocks.push((sz & 0x80000000) ? u8.slice(o, o + n) : lz4Block(u8.subarray(o, o + n))); o += n;
    if (flg & 16) o += 4;
  }
  let len = 0; for (const b of blocks) len += b.length; const r = new Uint8Array(len); let p = 0;
  for (const b of blocks) { r.set(b, p); p += b.length; } return r;
}
function lz4Block(s) {
  let d = new Uint8Array(s.length * 4 + 64), dp = 0, i = 0;
  const grow = n => { if (dp + n > d.length) { const t = new Uint8Array(Math.max(d.length * 2, dp + n)); t.set(d); d = t; } };
  while (i < s.length) {
    const tok = s[i++]; let lit = tok >> 4;
    if (lit === 15) { let b; do { b = s[i++]; lit += b; } while (b === 255); }
    grow(lit); d.set(s.subarray(i, i + lit), dp); dp += lit; i += lit;
    if (i >= s.length) break;
    const off = s[i] | (s[i + 1] << 8); i += 2;
    let ml = tok & 15; if (ml === 15) { let b; do { b = s[i++]; ml += b; } while (b === 255); } ml += 4;
    grow(ml); let p = dp - off; for (let k = 0; k < ml; k++) d[dp++] = d[p++];
  }
  return d.subarray(0, dp);
}
async function inflate(u8) {
  const ds = new DecompressionStream('deflate');
  return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(ds)).arrayBuffer());
}
export { inflate };

const range = async (url, a, b) => new Uint8Array(await (await fetch(url, { headers: { Range: `bytes=${a}-${b - 1}` } })).arrayBuffer());
export const norm = p => p.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^data\//i, '').toLowerCase();

class BSA {
  constructor(name) { this.name = name; this.url = '/data/' + encodeURIComponent(name); }
  async open(index) {
    const h = new Reader((await range(this.url, 0, 36)).buffer);
    if (h.u32() !== 0x415342) return;
    const ver = h.u32(); h.u32(); this.flags = h.u32();
    const nF = h.u32(), nFiles = h.u32(), tFolder = h.u32(), tFile = h.u32();
    this.ver = ver;
    const frs = ver === 105 ? 24 : 16;
    const dirLen = 36 + nF * frs + tFolder + nF + nFiles * 16 + tFile;
    const r = new Reader((await range(this.url, 0, dirLen)).buffer, 36);
    const counts = []; for (let i = 0; i < nF; i++) { r.skip(8); counts.push(r.u32()); r.skip(frs - 12); }
    const files = [];
    for (let i = 0; i < nF; i++) {
      const folder = r.str(r.u8_());
      for (let k = 0; k < counts[i]; k++) { r.skip(8); const size = r.u32(), off = r.u32(); files.push({ folder, size, off }); }
    }
    for (const f of files) { const n = r.cstr(); index.set(norm(f.folder + '/' + n), { bsa: this, size: f.size, off: f.off }); }
  }
  async read(e) {
    const comp = !!(this.flags & 4) !== !!(e.size & 0x40000000), size = e.size & 0x3FFFFFFF;
    let d = await range(this.url, e.off, e.off + size), o = 0;
    if (this.flags & 0x100) o += 1 + d[0];
    if (!comp) return d.slice(o).buffer;
    o += 4; d = d.subarray(o);
    return (this.ver === 105 ? lz4Frame(d) : await inflate(d)).slice().buffer;
  }
}

export const vfs = {
  index: new Map(), loose: null, cache: new Map(),
  async init(log = () => {}) {
    while (window.SkyBridge) { const b = await (await fetch('/api/boot')).json(); if (b.done) break; log(b.msg); await new Promise(r => setTimeout(r, 300)); }
    const bsas = (await (await fetch('/api/ls?dir=&pattern=*.bsa')).json()).map(p => p.split('/').pop());
    bsas.sort((a, b) => (b.startsWith('Skyrim') - a.startsWith('Skyrim')) || a.localeCompare(b));
    await this.refreshLoose();
    for (const n of bsas) { if (/sounds|voices|interface|shaders/i.test(n)) continue; log('Indexing ' + n); try { await new BSA(n).open(this.index); } catch (e) { console.warn(n, e); } }
  },
  async refreshLoose() { const s = new Set(); await Promise.all(['meshes', 'textures'].map(async d => { for (const p of await this.listLoose(d, '*', 1)) s.add(norm(p)); })); this.loose = s; this.cache.clear();
    // Android: files built into the app, and packs that extend them, behave like a game archive
    if (window.SkyBridge) { const bsa = { read: async e => (await fetch('/base/' + e.p.split('/').map(encodeURIComponent).join('/'))).arrayBuffer() }; for (const [k, e] of this.index) if (e.bsa.app) this.index.delete(k); bsa.app = true; for (const p of await (await fetch('/api/base')).json()) this.index.set(p, { bsa, p }); } },
  async listLoose(dir, pattern = '*', rec = 1) {
    return (await (await fetch(`/api/ls?dir=${encodeURIComponent(dir)}&pattern=${encodeURIComponent(pattern)}&rec=${rec}`)).json());
  },
  // list all files under prefix (loose + archives) matching regex
  async list(prefix, re) {
    prefix = norm(prefix); const set = new Set();
    for (const k of this.index.keys()) if (k.startsWith(prefix) && re.test(k)) set.add(k);
    const src = this.loose && /^(meshes|textures)\//.test(prefix) ? this.loose : await this.listLoose(prefix);
    for (const p of src) { const k = norm(p); if (k.startsWith(prefix) && re.test(k)) set.add(k); }
    return [...set].sort();
  },
  async exists(p) { p = norm(p); if (this.index.has(p)) return true; const r = await fetch('/data/' + p, { headers: { Range: 'bytes=0-0' } }); return r.ok; },
  // ---- mod folders (Vortex/MO2 staging, see config.json modPaths). Paths look like "mods/<mod name>/meshes/..." ----
  modFiles: new Map(), // mod (lowercase) -> Set of its meshes/textures paths; consulted when a file is missing from Data
  async mods() { return this._mods ||= (await (await fetch('/api/mods')).json()); },
  async modFind(dir, pattern = '*', rec = 1) { return (await (await fetch(`/api/modfind?dir=${encodeURIComponent(dir)}&pattern=${encodeURIComponent(pattern)}&rec=${rec}`)).json()).map(norm); },
  async useMod(m) {
    m = m.toLowerCase(); if (this.modFiles.has(m)) return this.modFiles.get(m); const s = new Set(); this.modFiles.set(m, s);
    await Promise.all(['meshes', 'textures'].map(async d => { for (const p of await (await fetch(`/api/ls?root=${encodeURIComponent('mods/' + m)}&dir=${d}&rec=1`)).json()) s.add(norm(p)); }));
    return s;
  },
  async get(p) {
    p = norm(p);
    if (this.cache.has(p)) return this.cache.get(p);
    const url = q => q.split('/').map(encodeURIComponent).join('/');
    const pr = (async () => {
      if (p.startsWith('vanilla/')) { const e = this.index.get(p.slice(8)); return e ? await e.bsa.read(e) : this.get(p.slice(8)); } // original archive file, ignoring loose replacers
      const mm = p.match(/^mods\/([^/]+)\/(.*)$/);
      if (mm) { this.useMod(mm[1]); const r = await fetch('/' + url(p)); if (r.ok) return await r.arrayBuffer(); return this.get(mm[2]); }
      const looseKnown = this.loose && /^(meshes|textures)\//.test(p);
      if (!looseKnown || this.loose.has(p)) { const r = await fetch('/data/' + url(p)); if (r.ok) return await r.arrayBuffer(); }
      const e = this.index.get(p);
      if (e) return await e.bsa.read(e);
      for (const [m, s] of this.modFiles) if (s.has(p)) { const r = await fetch('/mods/' + url(m + '/' + p)); if (r.ok) return await r.arrayBuffer(); }
      return null;
    })();
    this.cache.set(p, pr);
    if (this.cache.size > (window.SkyBridge ? 80 : 400)) this.cache.delete(this.cache.keys().next().value);
    return pr;
  },
  async text(p) { const b = await this.get(p); return b ? new TextDecoder().decode(b) : null; },
};
