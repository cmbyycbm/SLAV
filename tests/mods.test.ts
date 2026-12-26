import { expect, it } from 'vitest';
import { runFomod, hasOptions } from '../src/core/fomod';
import { Vfs } from '../src/core/vfs';
import { parseHdt, boneGroup } from '../src/physics/hdt';
import { BodySlide, discoverProfiles } from '../src/library/bodies';
import { zipSync, strToU8 } from 'fflate';

const XML = `<config><requiredInstallFiles><folder source="Core" destination=""/></requiredInstallFiles>
<installSteps><installStep name="A"><optionalFileGroups><group name="Body" type="SelectExactlyOne"><plugins>
<plugin name="No"><typeDescriptor><type name="NotUsable"/></typeDescriptor></plugin>
<plugin name="One"><conditionFlags><flag name="f">1</flag></conditionFlags><typeDescriptor><type name="Optional"/></typeDescriptor></plugin>
<plugin name="Two"><conditionFlags><flag name="f">2</flag></conditionFlags><files><file source="opt\\b.nif" destination="meshes\\b.nif" priority="1"/></files><typeDescriptor><type name="Optional"/></typeDescriptor></plugin></plugins></group>
<group name="Presets" type="SelectAtMostOne"><plugins><plugin name="P"><files><file source="CalienteTools\\BodySlide\\SliderPresets\\x.xml"/></files><typeDescriptor><type name="Optional"/></typeDescriptor></plugin></plugins></group></optionalFileGroups></installStep>
<installStep name="B"><visible><flagDependency flag="f" value="2"/></visible><optionalFileGroups><group name="G" type="SelectAny"><plugins><plugin name="Q"><typeDescriptor><dependencyType><defaultType name="Optional"/><patterns><pattern><dependencies><fileDependency file="Some.esp" state="Active"/></dependencies><type name="Recommended"/></pattern></patterns></dependencyType></typeDescriptor></plugin></plugins></group></optionalFileGroups></installStep></installSteps>
<conditionalFileInstalls><patterns><pattern><dependencies><flagDependency flag="f" value="1"/></dependencies><files><folder source="Body One" destination="meshes\\actors\\character\\character assets"/></files></pattern></patterns></conditionalFileInstalls></config>`;
const NAMES = ['Core/meshes/b.nif', 'opt/b.nif', 'Body One/malebody_1.nif', 'CalienteTools/BodySlide/SliderPresets/x.xml', 'fomod/ModuleConfig.xml'];
it('maps FOMOD options to their destinations', () => {
  const r = runFomod(XML, NAMES), at = (f: typeof r) => Object.fromEntries(f.files.map(x => [x.to, x.from])); expect(hasOptions(r)).toBe(true); expect(r.steps).toHaveLength(1);
  expect(at(r)).toEqual({ 'meshes/b.nif': 'Core/meshes/b.nif', 'calientetools/bodyslide/sliderpresets/x.xml': NAMES[3], 'meshes/actors/character/character assets/malebody_1.nif': 'Body One/malebody_1.nif' });
  const two = runFomod(XML, NAMES, { '0/0': [2], '0/1': [] }, f => f === 'some.esp'); expect(at(two)).toEqual({ 'meshes/b.nif': 'opt/b.nif' }); expect(two.steps[1].groups[0].options[0].on).toBe(true);
});
it('installs a wrapped FOMOD archive and switches options without importing again', async () => {
  const v = new Vfs(), zip = zipSync(Object.fromEntries(NAMES.map(n => [`Mod 1.0/${n}`, strToU8(n.endsWith('Config.xml') ? XML : n)]))); const [m] = await v.import([{ path: 'm.zip', blob: new Blob([zip as BlobPart]) }]);
  expect(v.has('meshes/actors/character/character assets/malebody_1.nif')).toBe(true); expect(await v.text('meshes/b.nif')).toBe('Core/meshes/b.nif'); await v.choose(m, { '0/0': [2] }); expect(await v.text('meshes/b.nif')).toBe('opt/b.nif'); expect(v.has('meshes/actors/character/character assets/malebody_1.nif')).toBe(false);
});
it('reads simulated bones from HDT-SMP files', () => {
  const b = parseHdt('<?xml version="1.0"?><system><bone name="Fixed"/><bone-default><mass>2</mass><linearDamping>0.5</linearDamping></bone-default><bone name="NPC L Fin01"/><bone name="NPC L Fin02 [LF2]"><gravity-factor>0</gravity-factor></bone><bone-default name="k"><mass>0</mass></bone-default><bone name="K" template="k"/></system>');
  expect(b).toEqual([{ name: 'NPC L Fin01', damping: 0.5, gravity: 1 }, { name: 'NPC L Fin02 [LF2]', damping: 0.5, gravity: 0 }]); expect(b.map(x => boneGroup(x.name))).toEqual(['Fin', 'Fin']);
});
it('prefers the real body over reference projects and pairs it with hands and feet', async () => {
  const C = 'meshes/actors/character/character assets/', B = 'calientetools/bodyslide/', out = 'meshes\\actors\\character\\character assets', set = (n: string, f: string) => `<SliderSet name="${n}"><DataFolder>d</DataFolder><SourceFile>${n}.nif</SourceFile><OutputPath>${out}</OutputPath><OutputFile>${f}</OutputFile><Slider name="Arms"/></SliderSet>`;
  const sets: [string, string][] = [['Mod A Ref [DO NOT BUILD]', 'malebody'], ['Mod B Body', 'malebody'], ['Mod Hands - 1st Person', '1stpersonmalehands'], ['Mod Hands', 'malehands'], ['Other Hands', 'malehands'], ['Mod Feet', 'malefeet']];
  const files: Record<string, string> = { [`${C}skeleton.hkx`]: '', [`${C}skeleton.nif`]: '', [`${B}slidersets/x.osp`]: `<SliderSetInfo>${sets.map(s => set(...s)).join('')}</SliderSetInfo>`, ...Object.fromEntries(sets.map(s => [`${B}shapedata/d/${s[0]}.nif`, ''])) };
  const v = new Vfs(); v.addBuiltin('t', 't', Object.entries(files).map(([path, d]) => ({ path, size: 1, read: async () => strToU8(d) }))); v.rebuild(); const b = new BodySlide(v); await b.scan(); const p = discoverProfiles(v)[0], main = b.defaultFor(p)!;
  expect(main.name).toBe('Mod B Body'); expect(b.companions(main, 'male').map(s => s.name)).toEqual(['Mod Hands', 'Mod Feet']);
});

// ---- creature add-ons: replacement mesh in its own folder, bones the skeleton lacks, HDT-SMP file
import * as THREE from 'three';
import { demoFiles } from '../src/demo/demo';
import { parseNif } from '../src/formats/nif';
import { writeNif } from '../src/formats/nifWriter';
import { Actor, newActorState } from '../src/actors/actor';
import { findBodies } from '../src/library/bodies';
it('loads creature variants with their own bones and physics', async () => {
  const files = demoFiles(), hound = Object.keys(files).find(k => k.endsWith('/hound.nif'))!, src = files[hound] as () => Uint8Array, n = parseNif(src()), s = n.shapes[0], ids = [...n.nodes.keys()], bones = s.bones!, k = s.skinWeight!.length / 4;
  // two new bones: the skin of the last vertices is shared between a body bone, Fin01 and Fin02
  const host = 2, inv = new THREE.Matrix4().fromArray(bones[host].inverseBind), bind = inv.clone().invert(), nodes = [...n.nodes.values()].map(x => ({ name: x.name, parent: ids.indexOf(x.parent), t: x.t as ArrayLike<number>, r: x.r as ArrayLike<number> | undefined })), root = nodes.findIndex(x => x.parent < 0);
  const out = [...bones.map(b => ({ name: b.name, m: new THREE.Matrix4().fromArray(b.inverseBind) })), ...[5, 9].map((up, i) => ({ name: `Fin0${i + 1}`, m: bind.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, up)).invert() }))];
  nodes.push({ name: 'Fin01', parent: root, t: [0, 0, 0], r: undefined }, { name: 'Fin02', parent: root, t: [0, 0, 0], r: undefined });
  const si = Uint16Array.from(s.skinIndex!), sw = s.skinWeight!.slice(), F = bones.length; for (let v = k - 40; v < k; v++) { const far = v >= k - 20; si.set(far ? [F, F + 1, 0, 0] : [host, F, 0, 0], v * 4); sw.set([0.5, 0.5, 0, 0], v * 4); }
  const inverse = (m: THREE.Matrix4) => { const e = m.elements; return { r: [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]], t: [e[12], e[13], e[14]] }; };
  const nif = writeNif(nodes, [{ name: 'Beast', positions: s.positions, normals: s.normals!, uvs: s.uvs!, indices: s.indices as Uint32Array, bones: out.map(b => ({ node: nodes.findIndex(x => x.name === b.name), inverse: inverse(b.m) })), skinIndex: si, skinWeight: sw }], { 'HDT Skinned Mesh Physics Object': 'SKSE\\Plugins\\fin.xml' });
  const xml = '<system><bone name="Fin01"><mass>1</mass></bone><bone name="Fin02"><mass>1</mass></bone></system>', v = new Vfs(), add = (f: Record<string, any>) => v.addBuiltin(String(Math.random()), 't', Object.entries(f).map(([path, d]) => ({ path, size: 1, read: async () => (typeof d === 'function' ? d() : typeof d === 'string' ? strToU8(d) : d) })));
  add(files); add({ 'meshes/some addon/demo_hound_alt.nif': nif, 'meshes/some addon/table.nif': nif, 'Mod/SKSE/Plugins/fin.xml': xml }); v.rebuild();
  const p = discoverProfiles(v).find(x => x.family === 'demo_hound')!, found = await findBodies(v, p); expect(found.map(x => [x.path, x.extra])).toEqual(expect.arrayContaining([['meshes/some addon/demo_hound_alt.nif', 2]])); expect(found.some(x => x.path.includes('table'))).toBe(false);
  const bodies = new BodySlide(v); await bodies.scan(); const world = new THREE.Group(), a = await Actor.create(p, { ...newActorState(p.id), parts: ['meshes/some addon/demo_hound_alt.nif'] }, { vfs: v, bodies, textures: { load: async () => undefined } as any, world, skins: new THREE.Group() });
  const f1 = a.bones.get('Fin01')!, f2 = a.bones.get('Fin02')!; expect(a.warnings).toEqual([]); expect(f1.parent!.name).toBe(bones[host].name); expect(f2.parent).toBe(f1); expect(f1.position.z).toBeCloseTo(5); expect(f2.position.z).toBeCloseTo(4); expect(a.soft.springs.map(x => x.rule.id)).toContain('Fin');
});
