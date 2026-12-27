// Minimal ESM/ESP reader: interior cell index + base object models, anim objects (ANIO). Cached to /user/esm_index.json.
import { Reader, inflate } from './vfs.js';

const enc = encodeURIComponent;
const range = async (f, a, b) => (await (await fetch('/data/' + enc(f), { headers: { Range: `bytes=${a}-${b - 1}` } })).arrayBuffer());
const BASES = ['STAT', 'FURN', 'CONT', 'DOOR', 'LIGH', 'MSTT', 'ACTI', 'MISC', 'FLOR', 'TREE', 'BOOK', 'ALCH', 'INGR', 'WEAP', 'KEYM', 'SLGM', 'AMMO', 'IDLM', 'TACT', 'SCRL', 'ANIO', 'APPA', 'MOVS', 'ADDN', 'BNDS'];

async function topGroups(file) {
  const h = new Reader(await range(file, 0, 24)); h.skip(4); let o = 24 + h.u32(); const gs = [];
  for (; ;) {
    const b = await range(file, o, o + 24); if (b.byteLength < 24) break;
    const r = new Reader(b); if (r.str(4) !== 'GRUP') break; const size = r.u32(); gs.push({ label: r.str(4), o, size }); o += size;
  }
  return gs;
}
async function recData(r, o, size, flags) {
  if (flags & 0x40000) return new Reader((await inflate(new Uint8Array(r.buf, o + 4, size - 4))).buffer);
  return new Reader(r.buf.slice(o, o + size));
}
function fields(r) { const f = []; let big = 0;
  while (r.o + 6 <= r.buf.byteLength) { const t = r.str(4); let n = r.u16(); if (big) { n = big; big = 0; } if (t === 'XXXX') { big = r.u32(); continue; } f.push([t, r.o, n]); r.o += n; }
  return f; }
const fstr = (r, o, n) => { let s = ''; for (let i = 0; i < n && r.u8[o + i]; i++) s += String.fromCharCode(r.u8[o + i]); return s; };

// walk a group buffer, calling fn(type, flags, formId, dataOffset, size, groupStack)
async function walk(buf, start, end, fn, stack = []) {
  const r = new Reader(buf); let o = start;
  while (o + 24 <= end) {
    r.o = o; const t = r.str(4), size = r.u32();
    if (t === 'GRUP') { r.o = o + 8; const label = r.u32(), gt = r.i32(); await fn('GRUP', gt, label, o, size, stack); await walk(buf, o + 24, o + size, fn, [...stack, { gt, label, o, size }]); o += size; }
    else { const flags = r.u32(), id = r.u32(); await fn(t, flags, id, o + 24, size, stack); o += 24 + size; }
  }
}

export async function buildIndex(files = ['Skyrim.esm'], log = () => { }) {
  const idx = { cells: [], bases: {}, anio: {} };
  for (const file of files) {
    let gs; try { gs = await topGroups(file); } catch (e) { continue; }
    for (const g of gs) {
      if (g.label === 'CELL' && file === 'Skyrim.esm') {
        log('Indexing cells of ' + file);
        const buf = await range(file, g.o, g.o + g.size); let cur = null;
        await walk(buf, 24, g.size, async (t, flags, id, o, size, stack) => {
          if (t === 'CELL') { const d = await recData(new Reader(buf), o, size, flags); cur = { id, e: '', f: file };
            for (const [ft, fo, n] of fields(d)) { if (ft === 'EDID') cur.e = fstr(d, fo, n); if (ft === 'XCLL') { const c = k => [d.u8[fo + k], d.u8[fo + k + 1], d.u8[fo + k + 2]]; cur.l = [c(0), c(4), c(8)]; } }
            idx.cells.push(cur); }
          else if (t === 'GRUP' && flags === 6 && cur && id === cur.id) { cur.o = g.o + o; cur.s = size; }
        });
      } else if (g.label === 'ANIO' || (file === 'Skyrim.esm' && BASES.includes(g.label))) {
        log(`Indexing ${g.label} in ${file}`);
        const buf = await range(file, g.o, g.o + g.size), R = new Reader(buf);
        await walk(buf, 24, g.size, async (t, flags, id, o, size) => {
          if (t === 'GRUP') return; const d = await recData(R, o, size, flags); let m = '', e = '', L = null;
          for (const [ft, fo, n] of fields(d)) { if (ft === 'MODL') m = fstr(d, fo, n); else if (ft === 'EDID') e = fstr(d, fo, n);
            else if (ft === 'DATA' && t === 'LIGH') { d.o = fo; d.skip(4); const rad = d.u32(), col = [d.u8_(), d.u8_(), d.u8_()]; d.skip(1); const fl = d.u32(); L = [rad, col, fl]; } }
          if (t === 'ANIO' && e) idx.anio[e.toLowerCase()] = m;
          if ((m || L) && file === 'Skyrim.esm') idx.bases[id] = L ? [t, m, L] : [t, m];
        });
      }
    }
  }
  return idx;
}

// Load refs of a cell: [{base, model, pos:[x,y,z], rot:[rx,ry,rz], scale, light}]
export async function cellRefs(idx, cell) {
  const buf = await range(cell.f, cell.o, cell.o + cell.s), R = new Reader(buf), out = [];
  await walk(buf, 24, cell.s, async (t, flags, id, o, size) => {
    if (t !== 'REFR' || flags & 0x820) return;
    const d = await recData(R, o, size, flags); const ref = { scale: 1 };
    for (const [ft, fo, n] of fields(d)) { d.o = fo;
      if (ft === 'NAME') ref.base = d.u32(); else if (ft === 'XSCL') ref.scale = d.f32(); else if (ft === 'DATA') { ref.pos = d.fa(3); ref.rot = d.fa(3); } }
    const b = idx.bases[ref.base]; if (!b || !ref.pos) return;
    ref.type = b[0]; ref.model = b[1]; ref.light = b[2]; out.push(ref);
  });
  return out;
}

let cached = null;
// prop records (ANIO) from plugins inside installed packs
export async function addPackPlugins() {
  if (!cached) return; let P = []; try { P = await (await fetch('/api/packs', { cache: 'no-store' })).json(); } catch { return; }
  const seen = cached.packPlugins ||= {}, todo = P.flatMap(p => (p.plugins || []).map(x => [p.name + '/' + x, x])).filter(([k]) => !seen[k]);
  for (const [k, x] of todo) { try { Object.assign(cached.anio, (await buildIndex([x])).anio); } catch (e) { console.warn(x, e); } seen[k] = 1; }
  if (todo.length) await fetch('/api/save?name=esm_index.json', { method: 'POST', body: JSON.stringify(cached) });
}
export async function getIndex(log) {
  if (cached) return cached;
  const r = await fetch('/user/esm_index.json'); if (r.ok) { cached = await r.json(); await addPackPlugins(); return cached; }
  const plugins = (await (await fetch('/api/ls?dir=&pattern=*.es*')).json()).filter(p => /\.es[mp]$/i.test(p) && !/^cc/i.test(p));
  plugins.sort((a, b) => (b === 'Skyrim.esm') - (a === 'Skyrim.esm'));
  cached = await buildIndex(plugins, log);
  await fetch('/api/save?name=esm_index.json', { method: 'POST', body: JSON.stringify(cached) });
  return cached;
}
