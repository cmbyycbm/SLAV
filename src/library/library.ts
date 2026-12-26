/** Builds the searchable animation library out of the mounted files. */
import { parseFnis, parseSlal } from '../formats/animlists';
import type { Vfs } from '../core/vfs';
import { allowedText } from './policy';

export interface StageRef { event: string; /** resolved path, '' when missing */ hkx: string; offset: [number, number, number, number]; objects: string[]; flags: string[] }
export interface SlotDef { type: string; race?: string; /** folder under meshes/actors */ family: string; stages: StageRef[] }
export interface Scene { id: string; name: string; pack: string; tags: string[]; slots: SlotDef[]; stages: number; timers: Record<number, number>; missing: number; search: string }

const familyOf = (p: string) => /^meshes\/actors\/([^/]+)\//.exec(p)?.[1] ?? '';
const isCreature = (t: string) => /creature/i.test(t);

export async function buildLibrary(vfs: Vfs): Promise<{ scenes: Scene[]; problems: string[] }> {
  const problems: string[] = [], events = new Map<string, { path: string; objects: string[] }[]>(), used = new Set<string>(), scenes: Scene[] = [];
  const add = (e: string, path: string, objects: string[]) => { const k = e.toLowerCase(), l = events.get(k); if (!l) events.set(k, [{ path, objects }]); else if (!l.some(x => x.path === path)) l.push({ path, objects }); };
  await Promise.all(vfs.find(/\/fnis_[^/]*list\.txt$/).map(async p => {
    try { const dir = p.replace(/[^/]*$/, ''); for (const a of parseFnis(await vfs.text(p))) { const h = resolve(dir + a.file); if (vfs.has(h)) add(a.event, h, a.objects); } } catch (e) { problems.push(`${p}: ${(e as Error).message}`); }
  }));
  const loose = vfs.find(/^meshes\/actors\/.*\/animations\/.*\.hkx$/); // also reachable by file name
  for (const p of loose) add(p.replace(/^.*\/|\.hkx$/g, ''), p, []);

  for (const p of vfs.find(/(^|\/)slanims\/json\/[^/]*\.json$|(^|\/)slav\/scenes\/[^/]*\.json$/).sort()) {
    try {
      const pack = parseSlal(await vfs.text(p));
      for (const a of pack.animations) {
        if (!a.actors.length || !allowedText(a.name, ...a.tags)) continue;
        const slots = a.actors.map((s): SlotDef => {
          const wantBeast = isCreature(s.type) || !!s.race, votes = new Map<string, number>();
          const cands = s.stages.map(st => events.get(st.id.toLowerCase()) ?? []);
          for (const c of cands) for (const f of new Set(c.map(x => familyOf(x.path)))) votes.set(f, (votes.get(f) ?? 0) + (wantBeast === (f !== 'character') ? 1000 : 1));
          const family = [...votes].sort((x, y) => y[1] - x[1])[0]?.[0] ?? (wantBeast ? '' : 'character');
          return { type: s.type, race: s.race, family, stages: s.stages.map((st, i) => { const hit = cands[i].find(c => familyOf(c.path) === family) ?? cands[i][0]; if (hit) used.add(hit.path); return { event: st.id, hkx: hit?.path ?? '', offset: st.offset, objects: hit?.objects ?? [], flags: st.flags }; }) };
        });
        push({ id: `${pack.name}/${a.id}`, name: a.name, pack: pack.name, tags: a.tags, slots, timers: a.timers });
      }
    } catch (e) { problems.push(`${p}: ${(e as Error).message}`); }
  }
  // Packs without a registry: group by the usual Name_A1_S1 naming, everything else becomes a one-actor scene.
  const groups = new Map<string, { name: string; dir: string; cells: { a: number; s: number; path: string }[] }>();
  for (const p of loose) if (!used.has(p)) {
    const dir = /\/animations\/(?:(.+)\/)?[^/]+$/.exec(p)?.[1] ?? '', file = p.replace(/^.*\/|\.hkx$/g, ''), m = /^(.*?)[_\-\s]*a(\d+)[_\-\s]*s(\d+)$/.exec(file) ?? undefined;
    const key = m ? `${dir}|${m[1]}` : p, g = groups.get(key) ?? { name: (m ? m[1] : file).replace(/_/g, ' '), dir, cells: [] };
    g.cells.push({ a: m ? +m[2] : 1, s: m ? +m[3] : 1, path: p }); groups.set(key, g);
  }
  for (const [key, g] of groups) {
    if (!allowedText(g.name, g.dir)) continue;
    const slots = [...new Set(g.cells.map(c => `${c.a}|${familyOf(c.path)}`))].sort().map((k): SlotDef => {
      const [a, family] = k.split('|');
      return { type: family === 'character' ? 'Any' : 'Creature', family, stages: g.cells.filter(c => c.a === +a && familyOf(c.path) === family).sort((x, y) => x.s - y.s).map(c => ({ event: c.path.replace(/^.*\/|\.hkx$/g, ''), hkx: c.path, offset: [0, 0, 0, 0], objects: [], flags: [] })) };
    });
    push({ id: `loose/${key}`, name: g.name, pack: g.dir || 'Loose animations', tags: ['unlisted'], slots, timers: {} });
  }
  function push(s: Omit<Scene, 'stages' | 'missing' | 'search'>) {
    const stages = Math.max(0, ...s.slots.map(x => x.stages.length)); if (!stages) return;
    const kinds = s.slots.some(x => x.family !== 'character') ? 'creature' : 'human';
    scenes.push({ ...s, stages, missing: s.slots.flatMap(x => x.stages).filter(x => !x.hkx).length, search: [s.name, s.pack, kinds, ...s.tags, ...s.slots.flatMap(x => [x.type, x.race ?? '', x.family])].join('\n').toLowerCase() });
  }
  scenes.sort((a, b) => a.pack.localeCompare(b.pack) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  return { scenes, problems };
}

function resolve(p: string) { const o: string[] = []; for (const s of p.toLowerCase().split('/')) if (s === '..') o.pop(); else if (s && s !== '.') o.push(s); return o.join('/'); }

/**
 * Query language: plain words match anything. `tag:x pack:x name:x race:x actors:2 stages:>3 is:fav is:creature is:human is:complete`, quotes for phrases, leading - to exclude.
 */
export function compileQuery(q: string, isFav: (id: string) => boolean): (s: Scene) => boolean {
  const tests = [...q.toLowerCase().matchAll(/(-?)(?:(\w+):)?(?:"([^"]*)"|(\S+))/g)].map(([, neg, key, quoted, word]) => {
    const v = quoted ?? word, num = (n: number) => { const m = /^([<>]=?|=)?(\d+)$/.exec(v); if (!m) return false; const k = +m[2]; return m[1] === '>' ? n > k : m[1] === '<' ? n < k : m[1] === '>=' ? n >= k : m[1] === '<=' ? n <= k : n === k; };
    const f = (s: Scene): boolean => {
      switch (key) {
        case undefined: return s.search.includes(v);
        case 'tag': return s.tags.some(t => t.toLowerCase().includes(v));
        case 'pack': return s.pack.toLowerCase().includes(v);
        case 'name': return s.name.toLowerCase().includes(v);
        case 'race': case 'creature': return s.slots.some(x => `${x.family} ${x.race ?? ''}`.toLowerCase().includes(v));
        case 'actors': return num(s.slots.length);
        case 'stages': return num(s.stages);
        case 'is': return v.startsWith('fav') ? isFav(s.id) : v === 'creature' ? s.slots.some(x => x.family !== 'character') : v === 'human' ? s.slots.every(x => x.family === 'character') : v === 'complete' ? !s.missing : false;
        default: return s.search.includes(`${key}:${v}`);
      }
    };
    return neg ? (s: Scene) => !f(s) : f;
  });
  return s => tests.every(t => t(s));
}
