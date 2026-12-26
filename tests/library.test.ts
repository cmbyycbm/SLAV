import { expect, it } from 'vitest';
import { normalizePath, Vfs } from '../src/core/vfs';
import { demoFiles } from '../src/demo/demo';
import { BodySlide, discoverProfiles, pickProfile } from '../src/library/bodies';
import { buildLibrary, compileQuery } from '../src/library/library';
import { allowedPath, allowedText } from '../src/library/policy';
import { bake, sampleKeys, setKey } from '../src/anim/edits';
import { Quaternion } from 'three';

function vfs(files: Record<string, string | Uint8Array | (() => Uint8Array)>) { const v = new Vfs(); v.addBuiltin('t', 't', Object.entries(files).map(([path, d]) => ({ path, size: 1, read: async () => (typeof d === 'function' ? d() : typeof d === 'string' ? new TextEncoder().encode(d) : d) }))); v.rebuild(); return v; }
it('normalizes wrapper folders', () => { expect(normalizePath('00 Core\\Data\\Meshes\\A.nif')).toBe('meshes/a.nif'); expect(normalizePath('Data/x.esp')).toBe('x.esp'); });
it('builds the demo library with bodies and sliders', async () => {
  const v = vfs(demoFiles()), { scenes, problems } = await buildLibrary(v); expect(problems).toEqual([]); expect(scenes).toHaveLength(5); expect(scenes.every(s => !s.missing)).toBe(true);
  const h = scenes.find(s => s.name === 'Good hound')!, p = discoverProfiles(v); expect(h.slots.map(s => pickProfile(p, s)!.family)).toEqual(['demo_mannequin', 'demo_hound']);
  const b = new BodySlide(v); await b.scan(); expect(b.presets).toHaveLength(3); expect((await b.slider(b.sets[0], 'Chest'))[0].morph.index.length).toBeGreaterThan(50);
  const f = (q: string) => scenes.filter(compileQuery(q, () => false)).map(s => s.name); expect(f('actors:>1 -tag:creature')).toEqual(['Crowd', 'Poke contest']); expect(f('"good h"')).toEqual(['Good hound']);
});
it('resolves FNIS names, shared event names per species, and unlisted packs', async () => {
  const M = 'meshes/actors/character/animations/pk/', W = 'meshes/actors/canine/animations/pk/', x = '';
  const v = vfs({ 'SLAnims/json/pk.json': JSON.stringify({ name: 'PK', animations: [{ id: 'd', name: 'D', tags: '', actors: [{ type: 'Female', stages: [{ id: 'ev1' }] }, { type: 'CreatureMale', race: 'Wolves', stages: [{ id: 'd_A2_S1' }] }] }] }), [`${M}FNIS_pk_List.txt`]: 'b -a ev1 real.hkx', [`${M}real.hkx`]: x, [`${M}d_A2_S1.hkx`]: x, [`${W}d_A2_S1.hkx`]: x, [`${M}old_A1_S1.hkx`]: x, [`${M}old_A1_S2.hkx`]: x, [`${M}old_A2_S1.hkx`]: x });
  const { scenes } = await buildLibrary(v), d = scenes.find(s => s.name === 'D')!, o = scenes.find(s => s.name === 'old')!; expect(d.slots[0].stages[0].hkx).toBe(`${M}real.hkx`); expect(d.slots[1]).toMatchObject({ family: 'canine' }); expect(d.slots[1].stages[0].hkx).toBe(`${W}d_a2_s1.hkx`.toLowerCase()); expect(o.slots).toHaveLength(2); expect(o.stages).toBe(2);
});
it('never loads child assets', () => { expect(allowedPath('meshes/actors/character/character assets/childbody.nif')).toBe(false); expect(allowedPath('meshes/actors/character/character assets/malebody_1.nif')).toBe(true); expect(allowedText('a child')).toBe(false); expect(allowedText('Kiss', 'standing')).toBe(true); });
it('interpolates and bakes pose keys', () => {
  const q = new Quaternion(), p = { x: 0, y: 0, z: 0 }, r = new Quaternion().setFromAxisAngle({ x: 0, y: 0, z: 1 } as any, 1), l = {}; setKey(l, 'b', { t: 1, q: r.toArray() as any, p: [2, 0, 0] }); setKey(l, 'b', { t: 0, q: [0, 0, 0, 1], p: [0, 0, 0] }); sampleKeys((l as any).b, 0.5, q, p); expect(p.x).toBeCloseTo(1); expect(q.angleTo(new Quaternion())).toBeCloseTo(0.5);
  const c = bake({ path: '', duration: 1, frames: 2, bones: ['b'], data: Float32Array.of(0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1), annotations: [] }, l); expect(c.data[10]).toBeCloseTo(2); expect(c.data[16]).toBeCloseTo(Math.cos(0.5));
});
it('picks human skeletons, bodies and the BodySlide body', async () => {
  const C = 'meshes/actors/character/', x = '', v = vfs({ [`${C}_1stperson/skeleton.hkx`]: x, [`${C}_1stperson/skeleton.nif`]: x, [`${C}character assets/skeleton.hkx`]: x, [`${C}character assets/skeleton.nif`]: x, [`${C}character assets female/skeleton_female.hkx`]: x, [`${C}character assets female/skeleton_female.nif`]: x, [`${C}character assets/malebody_0.nif`]: x, [`${C}character assets/malebody_1.nif`]: x, [`${C}character assets/femalebody_1.nif`]: x, 'meshes/actors/canine/character assets wolf/skeleton.hkx': x, 'meshes/actors/canine/character assets wolf/skeleton.nif': x, 'meshes/actors/canine/character assets wolf/wolf.nif': x, 'meshes/actors/canine/character assets dog/skeleton.hkx': x, 'meshes/actors/canine/character assets dog/skeleton.nif': x, 'meshes/actors/canine/character assets dog/dog.nif': x });
  const p = discoverProfiles(v), pick = (family: string, type: string, race?: string) => pickProfile(p, { family, type, race })!; expect(p).toHaveLength(4); expect(pick('character', 'Male')).toMatchObject({ hkx: `${C}character assets/skeleton.hkx`, parts: [`${C}character assets/malebody_1.nif`] }); expect(pick('character', 'Female').parts[0]).toContain('femalebody_1'); expect(pick('canine', 'CreatureMale', 'Wolves').parts[0]).toContain('wolf.nif'); expect(pick('canine', 'CreatureMale', 'Dogs').parts[0]).toContain('dog.nif');
});
