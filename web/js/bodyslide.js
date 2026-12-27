// BodySlide support: reads SliderSets (.osp), ShapeData source meshes and slider diffs (.osd/.bsd), SliderPresets (.xml)
// from Data and from every mod folder (config.json modPaths). Any body (CBBE, 3BA, UNP/BHUNP, SAM, HIMBO, HoT, TNG...) that
// ships BodySlide files can be loaded with all its sliders, no BodySlide build needed.
import { vfs, norm, Reader } from './vfs.js';

const BS = 'calientetools/bodyslide/';
// which actor slot a set's output file goes to (edit to taste)
export const SLOT_RULES = [
  [/genital|schlong|sos|penis|vagina|bodymann|pubes/i, 'genitals'],
  [/hands?(_|$)/i, 'hands'], [/feet|foot/i, 'feet'], [/head/i, 'head'],
  [/body/i, 'body'],
];
export const setSlot = s => (SLOT_RULES.find(([re]) => re.test(s.outputFile)) || [0, 'item'])[1];
export const setSex = s => /female|cbbe|3ba|3bbb|unp|bhunp|uunp|tbd|cotr|demoniac|ube|bhunp|vagina/i.test(s.name + ' ' + s.outputFile) && !/himbo|hot |hunks|sam |sos|tng|male(?!.*female)/i.test(s.name) ? 'Female' : /himbo|hunks|hot |sam\b|sos|tng|malebody|schlong/i.test(s.name + ' ' + s.outputFile) ? 'Male' : '';

let _sets = null, _presets = null;
const files = async (dir, pat) => { const [data, mods] = await Promise.all([vfs.listLoose(dir, pat, 1).catch(() => []), vfs.modFind(dir, pat, 1).catch(() => [])]); return [...data.map(norm), ...mods]; };
const srcOf = p => p.match(/^mods\/[^/]+\//)?.[0] || '';
const xml = async p => new DOMParser().parseFromString(await vfs.text(p) || '<x/>', 'text/xml');

// all slider sets [{name, src, file, dataFolder, sourceFile, outputFile, shapes:{name:{target,dataFolder}}, sliders:[{name, invert, small, big, hidden, data:[{name,target,local,file}]}]}]
export async function sliderSets() {
  if (_sets) return _sets;
  const list = await files(BS + 'sliderSets', '*.osp'), out = [];
  await Promise.all(list.map(async f => {
    try { const d = await xml(f), src = srcOf(f);
      for (const s of d.querySelectorAll('SliderSet')) {
        const t = n => s.querySelector(n)?.textContent.trim() || '';
        const set = { name: s.getAttribute('name'), src, file: f, mod: src ? src.split('/')[1] : '', dataFolder: t('DataFolder'), sourceFile: t('SourceFile'), outputPath: t('OutputPath'), outputFile: t('OutputFile'), shapes: {}, sliders: [] };
        for (const sh of s.querySelectorAll('Shape')) set.shapes[sh.textContent.trim()] = { target: sh.getAttribute('target') || sh.textContent.trim(), dataFolder: sh.getAttribute('DataFolder') || set.dataFolder };
        for (const sl of s.querySelectorAll('Slider')) set.sliders.push({ name: sl.getAttribute('name'), invert: sl.getAttribute('invert') === 'true', small: +(sl.getAttribute('small') || 0), big: +(sl.getAttribute('big') || 0), hidden: sl.getAttribute('hidden') === 'true', zap: sl.getAttribute('zap') === 'true',
          data: [...sl.querySelectorAll('Data')].map(x => ({ name: x.getAttribute('name'), target: x.getAttribute('target'), local: x.getAttribute('local') === 'true', file: x.textContent.trim() })) });
        set.slot = setSlot(set); set.sex = setSex(set); out.push(set);
      }
    } catch (e) { console.warn('osp', f, e); }
  }));
  // dedupe: deployed Data copy wins over identical staging copy
  const seen = new Set(); _sets = out.sort((a, b) => (a.src > b.src) - (a.src < b.src) || a.name.localeCompare(b.name)).filter(s => { const k = s.name + '|' + s.sourceFile; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => a.name.localeCompare(b.name));
  return _sets;
}
export async function presets() {
  if (_presets) return _presets; _presets = [];
  for (const f of await files(BS + 'sliderPresets', '*.xml')) try {
    for (const p of (await xml(f)).querySelectorAll('Preset')) { const v = {}; for (const s of p.querySelectorAll('SetSlider')) { const n = s.getAttribute('name'); (v[n] ||= {})[s.getAttribute('size')] = +s.getAttribute('value'); }
      _presets.push({ name: p.getAttribute('name'), groups: [...p.querySelectorAll('Group')].map(g => g.getAttribute('name')), sliders: v }); }
  } catch (e) { }
  return _presets;
}
export const shapePath = set => set.src + BS + 'shapedata/' + set.dataFolder + '/' + set.sourceFile;

// .osd: 'OSD\0' u32 version u32 count {u8 len name, u16 n, n*(u16 idx, f32 xyz)};  .bsd: u32 n, n*(u32 idx, f32 xyz)
const diffCache = new Map();
function loadDiffs(path) {
  path = norm(path); if (diffCache.has(path)) return diffCache.get(path);
  const pr = vfs.get(path).then(b => {
    if (!b) return null; const r = new Reader(b), out = new Map();
    const pack = (n, wide) => { const idx = new Uint32Array(n), d = new Float32Array(n * 3); for (let i = 0; i < n; i++) { idx[i] = wide ? r.u32() : r.u16(); d[i * 3] = r.f32(); d[i * 3 + 1] = r.f32(); d[i * 3 + 2] = r.f32(); } return { idx, d }; };
    if (path.endsWith('.osd')) { r.u32(); r.u32(); const c = r.u32(); for (let k = 0; k < c; k++) { const name = r.str(r.u8_()); out.set(name, pack(r.u16(), false)); } }
    else out.set('', pack(r.u32(), true));
    return out;
  }).catch(() => null);
  diffCache.set(path, pr); return pr;
}

// attach slider morphs to the meshes of a loaded set: mesh.userData.tri = [{name, idx, d, invert}]; returns default slider values
export async function bindSliders(set, cont) {
  const meshes = []; cont.traverse(o => o.isMesh && meshes.push(o));
  const byName = new Map(meshes.map(m => [m.name, m])), defaults = {};
  for (const sl of set.sliders) {
    if (sl.zap) continue;
    defaults[sl.name] = sl.big / 100; // UI value; inverted sliders apply (1 - value)
    for (const d of sl.data) {
      const [file, dn] = d.file.split('\\'); const shapeName = Object.keys(set.shapes).find(k => set.shapes[k].target === d.target) || d.target;
      const folder = set.shapes[shapeName]?.dataFolder || set.dataFolder;
      const m = byName.get(shapeName) || byName.get(d.target) || (meshes.length === 1 ? meshes[0] : null); if (!m) continue;
      const base = set.src + BS + 'shapedata/' + folder + '/';
      const map = d.local || /\.osd$/i.test(file) ? await loadDiffs(base + file) : await loadDiffs(base + d.name + '.bsd');
      const df = map && (map.get(dn ?? d.name) || map.get(d.name) || map.get('')); if (!df) continue;
      const nv = m.geometry.attributes.position.count; if (df.idx.some(i => i >= nv)) continue;
      const L = m.userData.tri ||= [], e = { name: sl.name, idx: df.idx, d: df.d, invert: sl.invert, key: base + d.file };
      if (!L.some(x => x.key === e.key)) L.push(e); // never bind the same diff twice
    }
  }
  // BodySlide data replaces the nif's own .tri morph of the same name (else the slider would apply twice)
  for (const m of meshes) { const L = m.userData.tri; if (!L) continue; const bs = new Set(L.filter(x => x.key).map(x => x.name)); m.userData.tri = L.filter(x => x.key || !bs.has(x.name)); }
  return defaults;
}
