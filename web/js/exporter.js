// Builds the Android app's built-in asset set from the installed game. Dev tool, run from the console on a server started with
//   server.ps1 -Port 8791 -Export <folder>      ->  (await import('/js/exporter.js')).run(m => console.log(m))
// Contents: people, races, hair, game armour and clothes, creatures with their own animations, furniture and a set of rooms.
import { vfs, norm } from './vfs.js';
import { parseNIF } from './nif.js';
import { HUMAN } from './actor.js';
import { RACES, raceSpec } from './races.js';
import { CREATURE_FOLDERS, creatureMesh } from './creatures.js';
import { resolveCreature } from './sexlab.js';
import { getIndex, cellRefs } from './esm.js';

export const ROOMS = ['WhiterunBanneredMare', 'RiverwoodSleepingGiantInn', 'WhiterunDragonsreach', 'SolitudeWinkingSkeever', 'WindhelmCandlehearthHall', 'RiftenBeeandBarb', 'MarkarthSilverBloodInn', 'WhiterunJorrvaskr', 'HighHrothgar', 'SolitudeBluePalace', 'RiftenRaggedFlagon', 'WhiterunBreezehome'];
const BODY = 1024, REST = 512; // largest texture size
const CA = 'meshes/actors/character/character assets/';

// keep only the mips up to `max` pixels
export function trimDDS(buf, max) {
  const dv = new DataView(buf); if (dv.getUint32(0, true) !== 0x20534444) return buf; let h = dv.getUint32(12, true), w = dv.getUint32(16, true), mips = Math.max(1, dv.getUint32(28, true));
  const four = String.fromCharCode(...new Uint8Array(buf, 84, 4)), dx = four === 'DX10' ? dv.getUint32(128, true) : 0, head = dx ? 148 : 128;
  const bs = four === 'DXT1' || dx === 71 || dx === 72 || dx === 80 || four === 'ATI1' || four === 'BC4U' ? 8 : /DXT|ATI|BC5/.test(four) || [74, 75, 77, 78, 83, 98, 99].includes(dx) ? 16 : 0;
  const bpp = bs ? 0 : dv.getUint32(88, true) / 8 || 4; let off = head;
  while (Math.max(w, h) > max && mips > 1) { off += bs ? Math.ceil(w / 4) * Math.ceil(h / 4) * bs : w * h * bpp; w = Math.max(1, w >> 1); h = Math.max(1, h >> 1); mips--; }
  if (off === head) return buf; const out = new Uint8Array(head + buf.byteLength - off); out.set(new Uint8Array(buf, 0, head)); out.set(new Uint8Array(buf, off), head);
  const o = new DataView(out.buffer); o.setUint32(12, h, true); o.setUint32(16, w, true); o.setUint32(28, mips, true); if (bs) o.setUint32(20, Math.ceil(w / 4) * Math.ceil(h / 4) * bs, true); return out.buffer;
}
// Hunks of Tamriel body for the app: body, hands, feet and their shape sliders from the installed BodySlide files, without the anus shape and its sliders
export async function exportBody() {
  const BS = 'calientetools/bodyslide/', all = await vfs.modFind(BS + 'slidersets', 'hunks of tamriel.osp'), osp = all.find(p => /hunks of tamriel[^/]*0\.2\.0/.test(p)) || all[0]; if (!osp) return [];
  const src = osp.match(/^mods\/[^/]+\//)[0], out = 'mods/hunks of tamriel/', done = [], NO = /anus|anal/i;
  const put = async (p, b) => { const r = await fetch('/api/export?path=' + encodeURIComponent('base/' + p), { method: 'POST', body: b }); if (!r.ok) throw new Error(p); done.push(p); };
  const clean = (doc, sel, attr) => { for (const e of [...doc.querySelectorAll(sel)]) if (NO.test(e.getAttribute(attr) || '') || (sel === 'Shape' && NO.test(e.textContent))) e.remove(); };
  const d = new DOMParser().parseFromString(await vfs.text(osp), 'text/xml'); for (const s of [...d.querySelectorAll('SliderSet')]) if (/1st Person/i.test(s.getAttribute('name'))) s.remove(); else s.setAttribute('name', s.getAttribute('name').replace(/ 3BBB - SOS/, ''));
  clean(d, 'Slider', 'name'); clean(d, 'Data', 'target'); clean(d, 'Shape', 'target'); await put(out + BS + 'slidersets/hunks of tamriel.osp', new XMLSerializer().serializeToString(d));
  for (const s of d.querySelectorAll('SliderSet')) { const dir = BS + 'shapedata/' + s.querySelector('DataFolder').textContent.trim().toLowerCase() + '/', f = s.querySelector('SourceFile').textContent.trim().toLowerCase();
    const nb = (await vfs.get(src + dir + f)).slice(0), N = parseNIF(nb), u8 = new Uint8Array(nb), dv = new DataView(nb); // unlink unwanted shapes: their child reference becomes -1
    for (const b of N.blocks) if (b.children?.some(i => i >= 0 && NO.test(N.blocks[i]?.name || ''))) { const n = b.children.length; for (let o = 0; o + 4 + n * 4 <= u8.length; o++) if (dv.getInt32(o, true) === n && b.children.every((c, k) => dv.getInt32(o + 4 + k * 4, true) === c)) { b.children.forEach((c, k) => { if (NO.test(N.blocks[c]?.name || '')) dv.setInt32(o + 4 + k * 4, -1, true); }); break; } }
    await put(out + dir + f, nb);
    const of = f.replace(/\.nif$/, '.osd'), ob = await vfs.get(src + dir + of); if (!ob) continue; const v = new DataView(ob), parts = []; let o = 12, c = 0; // copy the slider data entry by entry
    for (let k = v.getUint32(8, true); k > 0; k--) { const a = o, l = v.getUint8(o), nm = String.fromCharCode(...new Uint8Array(ob, o + 1, l)); o += 1 + l; o += 2 + v.getUint16(o, true) * 14; if (!NO.test(nm)) { parts.push(ob.slice(a, o)); c++; } }
    const h = ob.slice(0, 12); new DataView(h).setUint32(8, c, true); await put(out + dir + of, new Blob([h, ...parts])); }
  for (const p of (await vfs.modFind(BS + 'sliderpresets', 'sam-like*.xml')).filter(p => p.includes('hunks of tamriel'))) { const x = new DOMParser().parseFromString(await vfs.text(p), 'text/xml'); clean(x, 'SetSlider', 'name'); await put(out + p.replace(/^mods\/[^/]+\//, ''), new XMLSerializer().serializeToString(x)); }
  return done;
}
export async function run(log = () => { }) {
  const done = new Map(), missing = [], stat = {}; let group = '';
  const put = async (path, data) => { const n = data.byteLength ?? data.length; stat[group] = (stat[group] || 0) + n; const r = await fetch('/api/export?path=' + encodeURIComponent(path), { method: 'POST', body: data }); if (!r.ok) throw new Error('export ' + path + ' ' + r.status); };
  const pool = async (list, f, n = 6) => { list = [...list]; let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) { const k = i++; await f(list[k]); if (k % 200 === 0) log(`${group} ${k}/${list.length}`); } })); };
  const add = async (p, { vanilla = false, max = REST } = {}) => { p = norm(p); if (done.has(p)) return done.get(p); const pr = (async () => {
    let b = await vfs.get(vanilla && vfs.index.has(p) ? 'vanilla/' + p : p); if (!b) { missing.push(p); return null; }
    if (p.endsWith('.dds')) b = trimDDS(b, max); await put('base/' + p, b); return b; })(); done.set(p, pr); return pr; };
  const tex = (t, o) => { t = norm(t); return add(/^(textures|mods)\//.test(t) ? t : 'textures/' + t, { max: o?.max }); };
  const nif = async (p, o = {}) => { const b = await add(p, o); if (!b) return; let n; try { n = parseNIF(b); } catch { return; }
    for (const x of n.blocks) { if (x.type === 'BSShaderTextureSet') for (const i of [0, 2]) if (x.tex?.[i]) await tex(x.tex[i], o); if (x.type === 'BSEffectShaderProperty') for (const t of [x.tex, x.pal]) if (t) await tex(t, o); }
    if (/_1\.nif$/i.test(p)) { const q = norm(p).replace(/_1\.nif$/, '_0.nif'); if (vfs.index.has(q) || vfs.loose.has(q)) await add(q, o); } };
  const I = [...vfs.index.keys()], body = { vanilla: true, max: BODY };

  group = 'people';
  for (const s of ['Male', 'Female']) { await add(HUMAN.skeleton[s]); await add(HUMAN.skelNif[s]); for (const [k, p] of Object.entries(HUMAN.parts[s])) if (p && k !== 'genitals') await nif(p, body);
    for (const race of Object.keys(RACES)) for (const br of [true, false]) { const rs = raceSpec(race, s, br); if (rs.skelNif) await add(rs.skelNif); for (const p of Object.values(rs.parts)) if (p) await nif(p, body); for (const t of Object.values(rs.tex)) await tex(t, body); } }
  await pool(I.filter(p => p.startsWith(CA) && /\.tri$/.test(p)), p => add(p));
  await pool([...vfs.loose].filter(p => /^mods\/brutish argonian male\/.*\.tri$/.test(p)), p => add(p));
  await pool(I.filter(p => p.startsWith(CA + 'hair/') && p.endsWith('.nif')), p => nif(p, { vanilla: true }));
  group = 'outfits';
  await pool(I.filter(p => /^meshes\/(armor|clothes|dlc0[12]\/(armor|clothes))\//.test(p) && p.endsWith('.nif') && !/_0\.nif$|1stperson|_?gnd\.nif$|\/gnd|ground|inventory/.test(p)), p => nif(p, { vanilla: true }));
  group = 'animations';
  await pool(I.filter(p => /^meshes\/actors\/character\/(animations|character assets[^/]*)\/.*\.hkx$/.test(p)), p => add(p, { vanilla: true }));
  group = 'creatures';
  for (const [f, r] of [...CREATURE_FOLDERS.map(f => [f, '']), ['canine', 'dog'], ['canine', 'fox'], ['dlc02/boarriekling', 'boarsmounted']]) {
    log('creature ' + f + ' ' + r); const c = await resolveCreature(f, r), m = await creatureMesh(f, r); if (c.skel) { await add(c.skel, { vanilla: true }); await add(c.skelNif, { vanilla: true }); }
    if (m) await nif(m.mesh.replace(/^vanilla\//, ''), { vanilla: true, max: BODY }); await pool(I.filter(p => p.startsWith(`meshes/actors/${f}/animations`) && p.endsWith('.hkx')), p => add(p, { vanilla: true })); }
  group = 'furniture'; await pool(I.filter(p => /^meshes\/furniture\/.*\.nif$/.test(p)), p => nif(p, { vanilla: true }));
  group = 'rooms'; const idx = await getIndex(), cells = [];
  for (const id of ROOMS) { const c = idx.cells.find(x => x.e.toLowerCase() === id.toLowerCase()); if (!c?.o) { missing.push('room ' + id); continue; }
    log('room ' + c.e); const refs = await cellRefs(idx, c), j = 'cell_' + c.e.toLowerCase() + '.json'; await put('user/' + j, JSON.stringify(refs)); cells.push({ e: c.e, id: c.id, l: c.l, o: 1, j });
    await pool(new Set(refs.map(x => x.model).filter(m => m && !/marker|fx\/|effects\/fx/i.test(m))), m => nif('meshes/' + m, { vanilla: true })); }
  await put('user/esm_index.json', JSON.stringify({ cells, bases: {}, anio: {} })); await put('user/refnames.json', await (await fetch('/user/refnames.json')).text());
  const ok = (await Promise.all([...done].map(async ([p, b]) => await b ? p : null))).filter(Boolean).concat(await exportBody()).sort(); await put('index.json', JSON.stringify(ok));
  return { files: ok.length, mb: Object.fromEntries(Object.entries(stat).map(([k, v]) => [k, +(v / 1048576).toFixed(1)])), missing: missing.length, sample: missing.slice(0, 25) };
}