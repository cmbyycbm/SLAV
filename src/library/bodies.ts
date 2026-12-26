/** Finds skeletons, default meshes and BodySlide projects for any actor folder, so creatures need no hard-coded list. */
import { parseBodyTri, parseBsd, parseOsd, type Morph } from '../formats/morphs';
import { parseCategories, parseOsp, parsePresets, type SliderPreset, type SliderSet } from '../formats/bodyslide';
import { parseNif } from '../formats/nif';
import type { Vfs } from '../core/vfs';

export interface Profile { id: string; label: string; family: string; sex: 'male' | 'female' | 'any'; hkx: string; nif: string; parts: string[] }
export interface BodySet extends SliderSet { id: string; sex: 'male' | 'female' | 'any'; bodySlot: string }

const base = (p: string) => p.replace(/^.*\//, ''), dirOf = (p: string) => p.replace(/[^/]*$/, '');
const title = (s: string) => s.replace(/_/g, ' ').replace(/(^|[\s(])\w/g, c => c.toUpperCase());

export function discoverProfiles(vfs: Vfs): Profile[] {
  const out: Profile[] = [], all = vfs.find(/^meshes\/actors\/.*\.(nif|hkx)$/), nifs = all.filter(p => p.endsWith('.nif'));
  for (const hkx of all.filter(p => /\/skeleton[^/]*\.hkx$/.test(p) && !/\/(animations|behaviors?|characters?|_1stperson)\//.test(p.replace('actors/character/', '')) )) {
    const dir = dirOf(hkx), family = hkx.split('/')[2], nif = [hkx.replace(/hkx$/, 'nif'), dir + 'skeleton.nif', dir + 'skeleton_female.nif'].find(p => vfs.has(p));
    if (!nif) continue;
    if (family === 'character') {
      if (/beast|vampirelord/.test(hkx)) continue;
      const female = /female/.test(hkx), sex = female ? 'female' : 'male', root = 'meshes/actors/character/character assets/';
      const parts = ['body', 'hands', 'feet', 'head'].map(k => [`${sex}${k}_1.nif`, `${sex}${k}.nif`].map(f => root + f).find(p => vfs.has(p))).filter((p): p is string => !!p);
      out.push({ id: `human:${sex}`, label: female ? 'Human, female' : 'Human, male', family, sex, hkx, nif, parts }); continue;
    }
    const near = nifs.filter(p => p.startsWith(dir) && !/skeleton|_0\.nif$|marker|skull|ragdoll|\/fx/.test(base(p))), variant = base(dir.slice(0, -1)).replace(/character ?assets/, '').trim() || '';
    const key = (variant || family).replace(/\W/g, ''), score = (p: string) => { const b = base(p).replace(/\W|nif$/g, ''); return (b === key ? 100 : 0) + (b.includes(key) || key.includes(b) ? 50 : 0) + (/body/.test(b) ? 20 : 0) + (vfs.get(p)?.size ?? 0) / 1e8; };
    out.push({ id: `${family}:${variant}`, label: title(variant && !variant.includes(family) && !family.includes(variant) ? `${family} (${variant})` : variant || family), family, sex: 'any', hkx, nif, parts: near.sort((a, b) => score(b) - score(a)).slice(0, 1) });
  }
  const seen = new Set<string>(); return out.filter(p => !seen.has(p.id) && seen.add(p.id)).sort((a, b) => a.label.localeCompare(b.label));
}

/** Choose a body for a slot from its folder, race hint and declared sex. */
export function pickProfile(all: Profile[], slot: { family: string; race?: string; type: string }): Profile | undefined {
  const fam = all.filter(p => p.family === slot.family); if (!fam.length) return;
  if (slot.family === 'character') return fam.find(p => p.sex === (/^female/i.test(slot.type) ? 'female' : 'male')) ?? fam[0];
  const race = (slot.race ?? '').toLowerCase().replace(/(ves|s)$/, '').replace(/\W/g, '');
  return (race && fam.find(p => p.id.replace(/\W/g, '').includes(race))) || fam[0];
}

export interface BodyMesh { path: string; bones: number; /** skin bones the skeleton does not have */ extra: number }
/**
 * Meshes that fit a skeleton, wherever a mod keeps them. Creature mods often add variants in folders of their own,
 * so a mesh counts when most of the bones in its skin exist in the skeleton.
 */
export async function findBodies(vfs: Vfs, p: Profile): Promise<BodyMesh[]> {
  const race = [p.family, ...p.id.split(':').slice(1)].map(w => w.replace(/[\W_]/g, '')).filter(w => w.length > 2), dir = `meshes/actors/${p.family}/`, known = new Set([...parseNif(await vfs.read(p.nif)).nodes.values()].map(n => n.name));
  const list = vfs.find(/^meshes\/.*(?<!_0)\.nif$/).filter(f => !/skeleton|_1stperson|1stperson|\/animobjects?\/|\/(architecture|landscape|lod|clutter|furniture|dungeons|effects|magic|sky|terrain)\//.test(f) && (f.startsWith(dir) || (!f.startsWith('meshes/actors/character/') && race.some(w => f.replace(/[^\w/]|_/g, '').includes(w))))).slice(0, 600), out: BodyMesh[] = [];
  for (let i = 0; i < list.length; i += 8) out.push(...(await Promise.all(list.slice(i, i + 8).map(async path => {
    try { const names = new Set(parseNif(await vfs.read(path)).shapes.flatMap(s => s.bones?.map(b => b.name) ?? [])), hit = [...names].filter(n => known.has(n)).length; return names.size && hit / names.size >= 0.5 ? [{ path, bones: names.size, extra: names.size - hit }] : []; } catch { return []; }
  }))).flat());
  return out;
}

const bare = (x: string) => x.replace(/(_[01])?(\.nif)?$/, ''), HELPER = /do not build|1st ?person|\bref\b|reference|collision/i;
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/** BodySlide data. Files are parsed when first needed: large body mods ship hundreds of megabytes of slider data. */
export class BodySlide {
  sets: BodySet[] = []; presets: SliderPreset[] = []; categories = new Map<string, { category: string; label: string }>();
  private osd = new Map<string, Promise<Map<string, Morph>>>(); private root = '';
  constructor(private vfs: Vfs) {}

  async scan() {
    this.sets = []; this.presets = []; this.categories.clear(); this.osd.clear();
    const load = async (re: RegExp, f: (t: string, p: string) => void) => { for (const p of this.vfs.find(re).sort()) try { f(await this.vfs.text(p), p); } catch (e) { console.warn(p, e); } };
    await load(/(^|\/)slidersets\/.*\.osp$/, (t, p) => {
      this.root = p.replace(/slidersets\/.*$/, '');
      for (const s of parseOsp(t)) { const o = s.output || s.name.toLowerCase(), sex = /female|cbbe|bhunp|unp|3ba/.test(o) ? 'female' : /male|himbo|hot|sos|sam/.test(o) ? 'male' : 'any'; this.sets.push({ ...s, id: `${p}#${s.name}`, sex, bodySlot: s.output }); }
    });
    await load(/(^|\/)sliderpresets\/.*\.xml$/, t => this.presets.push(...parsePresets(t)));
    await load(/(^|\/)slidercategories\/.*\.xml$/, t => parseCategories(t).forEach((v, k) => this.categories.set(k, v)));
    this.sets.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** The body to use when nothing was chosen: a real, complete body whose output replaces one of the profile's meshes. */
  defaultFor(p: Profile): BodySet | undefined {
    const slots = new Set(p.parts.map(bare)); if (p.family === 'character') slots.add(`meshes/actors/character/character assets/${p.sex}body`);
    const n = (s: BodySet) => s.sliders.filter(x => !x.hidden).length;
    return this.sets.filter(s => /body/.test(s.bodySlot) && slots.has(bare(s.bodySlot)) && !HELPER.test(s.name) && this.vfs.has(this.sourcePath(s))).sort((a, b) => n(b) - n(a) || a.name.length - b.name.length)[0];
  }
  /** Hands and feet of the same body mod, so sliders that cross the seams move every part. */
  companions(main: BodySet, sex: Profile['sex']): BodySet[] {
    if (!/\/(fe)?malebody$/.test(bare(main.bodySlot))) return []; const w = words(main.name), names = new Set(main.sliders.map(s => s.name));
    return ['hands', 'feet'].flatMap(k => {
      const score = (s: BodySet) => { const o = words(s.name); let same = 0; while (same < w.length && o[same] === w[same]) same++; return same * 10 + s.sliders.filter(x => names.has(x.name)).length / Math.max(1, s.sliders.length); };
      return this.sets.filter(s => bare(s.bodySlot).endsWith(`/character assets/${sex}${k}`) && !HELPER.test(s.name) && words(s.name)[0] === w[0] && this.vfs.has(this.sourcePath(s))).sort((a, b) => score(b) - score(a)).slice(0, 1);
    });
  }

  sourcePath(s: SliderSet) { return this.file(s.dataFolder, s.sourceFile); }
  private file(folder: string, name: string) { return `${this.root}shapedata/${folder}/${name}`.replace(/\\/g, '/').replace(/\/+/g, '/').toLowerCase(); }

  /** Offsets for one slider, grouped by NIF shape name. Missing data files are skipped with a warning. */
  async slider(set: SliderSet, name: string): Promise<{ shape: string; morph: Morph }[]> {
    const def = set.sliders.find(s => s.name === name), out: { shape: string; morph: Morph }[] = []; if (!def) return out;
    for (const d of def.data) {
      const shape = set.shapes.find(s => s.target === d.target) ?? { name: d.target, dataFolder: '', target: d.target }, folders = [d.local ? set.dataFolder : shape.dataFolder || set.dataFolder, set.dataFolder, shape.dataFolder];
      const cut = /^(.*\.osd)\/(.+)$/i.exec(d.file), file = cut ? cut[1] : d.file, path = folders.map(f => this.file(f, file)).find(p => this.vfs.has(p));
      if (!path) { console.warn(`Slider "${name}": ${file} is missing`); continue; }
      try { const m = cut ? (await this.loadOsd(path)).get(cut[2]) : parseBsd(await this.vfs.read(path)); if (m) out.push({ shape: shape.name, morph: m }); } catch (e) { console.warn(path, e); }
    }
    return out;
  }
  private loadOsd(p: string) { let q = this.osd.get(p); if (!q) this.osd.set(p, (q = this.vfs.read(p).then(parseOsd))); return q; }
  async bodyTri(path: string) { const p = [path, `meshes/${path}`].find(x => this.vfs.has(x)); return p ? parseBodyTri(await this.vfs.read(p)) : undefined; }
}
