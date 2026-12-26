import { zipSync, zlibSync, strToU8 } from 'fflate';
import { Quaternion } from 'three';
import { describe, expect, it } from 'vitest';
import { openBsa, openZip } from '../src/formats/archives';
import { parseFnis, parseSlal } from '../src/formats/animlists';
import { Writer, floatToHalf, halfToFloat } from '../src/formats/binary';
import { parseOsp, parsePresets, writePreset } from '../src/formats/bodyslide';
import { unlz4Frame } from '../src/formats/compress';
import { decodeMip, parseDds } from '../src/formats/dds';
import { parseHkx } from '../src/formats/hkx';
import { decodeSpline } from '../src/formats/hkxSpline';
import { writeHkx } from '../src/formats/hkxWriter';
import { parseBodyTri, parseOsd, writeOsd } from '../src/formats/morphs';
import { parseNif } from '../src/formats/nif';
import { demoFiles } from '../src/demo/demo';

const files = demoFiles();
describe('HKX', () => {
  for (const p of [4, 8] as const) it(`round-trips an animation with ${p * 8}-bit pointers`, () => {
    const data = Float32Array.from({ length: 3 * 2 * 10 }, (_, i) => i / 7), a = { duration: 1.5, frames: 3, tracks: 2, data, trackNames: ['NPC Root [Root]', 'Bone b'], trackToBone: Int16Array.of(0, 4), annotations: [{ time: 0.5, text: 'FootLeft' }] };
    const f = parseHkx(writeHkx({ animation: a }, p)); expect(f.pointerSize).toBe(p); expect(f.animations[0]).toMatchObject({ duration: 1.5, frames: 3, tracks: 2, trackNames: a.trackNames, annotations: a.annotations }); expect([...f.animations[0].trackToBone]).toEqual([0, 4]); expect(f.animations[0].data).toEqual(data);
  });
  it('reads skeletons', () => { const s = parseHkx(files['meshes/actors/demo_hound/character assets/skeleton.hkx']()).skeletons[0]; expect(s.bones).toHaveLength(18); expect(s.parents[0]).toBe(-1); expect(s.reference[12]).toBeCloseTo(40); });
  it('rejects other files', () => expect(() => parseHkx(new Uint8Array(100))).toThrow(/packfile/));
  it('decodes spline blocks: static, linear, quantized rotations, several blocks', () => {
    const want = new Quaternion(0.3, -0.2, 0.5, 0.7).normalize(), blocks: Uint8Array[] = [];
    for (let b = 0; b < 2; b++) {
      const w = new Writer(); w.bytes([1 | (1 << 2), 0x12, 0xf0, 0]); w.bytes([0 | (2 << 2), 0, 0x0f, 0]); // track 0: x spline, y static, THREECOMP40; track 1: static THREECOMP48
      w.u16(1).u8(1).bytes([0, 0, 4, 4]).align(4).f32(b * 4).f32(b * 4 + 4).f32(9).u16(0).u16(65535).align(4);
      w.u16(1).u8(1).bytes([0, 0, 4, 4]); for (let k = 0; k < 2; k++) three40(w, want); w.align(4); three48(w, want); w.align(4); blocks.push(w.done());
    }
    const data = new Uint8Array(blocks[0].length * 2); data.set(blocks[0]); data.set(blocks[1], blocks[0].length);
    const o = decodeSpline({ frames: 9, tracks: 2, floatTracks: 0, blocks: 2, maxFramesPerBlock: 5, maskSize: 8, blockOffsets: [0, blocks[0].length], data });
    for (let f = 0; f < 9; f++) { expect(o[f * 20]).toBeCloseTo(f, 3); expect(o[f * 20 + 1]).toBe(9); expect(o[f * 20 + 7]).toBe(1); for (const t of [0, 10]) { const q = new Quaternion().fromArray(o, f * 20 + t + 3); expect(Math.abs(q.dot(want))).toBeCloseTo(1, 5); } }
  });
});
const drop = (q: Quaternion) => { const v = q.toArray(), i = v.map(Math.abs).indexOf(Math.max(...v.map(Math.abs))); return { i, neg: v[i] < 0, s: v.filter((_, k) => k !== i) }; };
function three40(w: Writer, q: Quaternion) { const { i, neg, s } = drop(q), n = s.map(x => BigInt(Math.round(x * 2047 * Math.SQRT2) + 2047)); let v = n[0] | (n[1] << 12n) | (n[2] << 24n) | (BigInt(i) << 36n) | (BigInt(neg) << 38n); for (let k = 0; k < 5; k++, v >>= 8n) w.u8(Number(v & 255n)); }
function three48(w: Writer, q: Quaternion) { const { i, neg, s } = drop(q), n = s.map(x => Math.round(x * 16383 * Math.SQRT2) + 16383); w.u16(n[0] | ((i & 1) << 15)).u16(n[1] | ((i >> 1) << 15)).u16(n[2] | (+neg << 15)); }

describe('NIF', () => {
  it('reads SE skinned shapes', () => { const n = parseNif(files['meshes/actors/demo_mannequin/character assets/mannequin_body.nif']()), s = n.shapes[0]; expect(n.shapes).toHaveLength(1); expect(s.bones).toHaveLength(20); expect(s.indices.length % 3).toBe(0); expect(s.skinWeight!.slice(0, 4).reduce((a, b) => a + b)).toBeCloseTo(1); expect(s.bones![1].inverseBind[14]).toBeCloseTo(-68); expect([...n.nodes.values()][2]).toMatchObject({ name: 'NPC COM [COM ]', parent: 1 }); });
  it('reads LE shapes', () => {
    const str = ['Root', 'Tri'], b: [string, Uint8Array][] = [], av = (n: number, w = new Writer()) => w.i32(n).u32(0).i32(-1).u32(14).floats([1, 2, 3]).floats([1, 0, 0, 0, 1, 0, 0, 0, 1]).f32(2).i32(-1);
    b.push(['NiNode', av(0).u32(1).i32(1).u32(0).done()], ['NiTriShape', av(1).i32(2).i32(-1).u32(0).i32(0).u8(0).i32(-1).i32(-1).done()]);
    b.push(['NiTriShapeData', new Writer().i32(0).u16(3).u16(0).u8(1).floats([0, 0, 0, 1, 0, 0, 0, 1, 0]).u16(1).u32(0).u8(1).floats([0, 0, 1, 0, 0, 1, 0, 0, 1]).floats([0, 0, 0, 1]).u8(0).floats([0, 0, 1, 0, 0, 1]).u16(0).i32(-1).u16(1).u32(3).u8(1).u16(0).u16(1).u16(2).u16(0).done()]);
    const w = new Writer().str('Gamebryo File Format, Version 20.2.0.7\n').u32(0x14020007).u8(1).u32(12).u32(3).u32(83); for (let i = 0; i < 3; i++) w.u8(1).u8(0); w.u16(3); b.forEach(([t]) => w.u32(t.length).str(t)); [0, 1, 2].forEach(i => w.u16(i)); b.forEach(([, d]) => w.u32(d.length)); w.u32(2).u32(4); str.forEach(s => w.u32(s.length).str(s)); w.u32(0); b.forEach(([, d]) => w.bytes(d));
    const n = parseNif(w.done()); expect(n.shapes[0].name).toBe('Tri'); expect([...n.shapes[0].indices]).toEqual([0, 1, 2]); expect([...n.shapes[0].positions.slice(3, 6)]).toEqual([3, 2, 3]); expect([...n.shapes[0].uvs!]).toEqual([0, 0, 1, 0, 0, 1]);
  });
  it('rejects garbage', () => expect(() => parseNif(new Uint8Array(200))).toThrow());
});

describe('archives', () => {
  it('reads zip', async () => { const z = await openZip(new Blob([zipSync({ 'Data/Meshes/a.nif': strToU8('hello hello hello'), 'b.txt': [strToU8('x'), { level: 0 }] }) as BlobPart])); expect(z.map(e => e.path)).toEqual(['Data/Meshes/a.nif', 'b.txt']); expect(new TextDecoder().decode(await z[0].read())).toBe('hello hello hello'); });
  it('reads LZ4 frames with overlapping matches', () => { const body = [0x35, 97, 98, 99, 3, 0, 0x10, 33], w = new Writer().u32(0x184d2204).bytes([0x60, 0x40, 0]).u32(body.length).bytes(body).u32(0); expect(new TextDecoder().decode(unlz4Frame(w.done(), 13))).toBe('abcabcabcabc!'); });
  for (const ver of [104, 105]) it(`reads BSA v${ver}`, async () => {
    const text = strToU8('texture'), body = ver === 104 ? zlibSync(text) : new Writer().u32(0x184d2204).bytes([0x60, 0x40, 0]).u32((text.length | 0x80000000) >>> 0).bytes(text).u32(0).done(), packed = new Writer().u32(text.length).bytes(body).done(), folder = 'meshes\\x\0', name = 'a.nif\0', rec = ver === 105 ? 24 : 16, data = 36 + rec + 1 + folder.length + 16 + name.length;
    const w = new Writer().str('BSA\0').u32(ver).u32(36).u32(3 | 4).u32(1).u32(1).u32(folder.length).u32(name.length).u32(0).zeros(8).u32(1).zeros(rec - 12).u8(folder.length).str(folder).zeros(8).u32(packed.length).u32(data).str(name).bytes(packed);
    const e = await openBsa(new Blob([w.done() as BlobPart])); expect(e[0].path).toBe('meshes/x/a.nif'); expect(new TextDecoder().decode(await e[0].read())).toBe('texture');
  });
});

describe('body data', () => {
  it('round-trips OSD', () => { const m = new Map([['Arms', { index: Uint16Array.of(3, 9), delta: Float32Array.of(1, 2, 3, 4, 5, 6) }]]); expect(parseOsd(writeOsd(m))).toEqual(m); });
  it('reads RaceMenu TRI', () => { const w = new Writer().str('PIRT').u16(1).u8(4).str('Body').u16(1).u8(4).str('Arms').f32(0.5).u16(1).u16(7).i16(2).i16(-4).i16(6); expect([...parseBodyTri(w.done()).get('Body')!.get('Arms')!.delta]).toEqual([1, -2, 3]); });
  it('reads slider sets and presets', () => {
    const [s] = parseOsp('<SliderSetInfo version="1"><SliderSet name="A &amp; B"><DataFolder>F</DataFolder><SourceFile>b.nif</SourceFile><OutputPath>meshes\\x</OutputPath><OutputFile GenWeights="true">malebody</OutputFile><Shape target="T" DataFolder="Lib">Body</Shape><Slider name="Arms" invert="true" small="100" big="40"><Data name="d" target="T" local="true">b.osd\\Arms</Data></Slider></SliderSet></SliderSetInfo>');
    expect(s).toMatchObject({ name: 'A & B', output: 'meshes/x/malebody', shapes: [{ target: 'T', name: 'Body', dataFolder: 'Lib' }] }); expect(s.sliders[0]).toMatchObject({ invert: true, small: 100, big: 40, data: [{ file: 'b.osd/Arms', local: true }] });
    const p = { name: 'P', set: 'A & B', groups: ['g'], values: { Arms: { small: 10, big: 20 } } }; expect(parsePresets(writePreset(p))).toEqual([p]);
  });
  it('converts half floats', () => { for (const v of [0, 1, -2.5, 0.333, 1e-5, 65504]) expect(halfToFloat(floatToHalf(v))).toBeCloseTo(v, v > 100 ? 0 : 3); });
});
describe('animation lists', () => {
  it('tolerates trailing commas and keeps offsets', () => { const p = parseSlal('{"name":"P","animations":[{"id":"x","name":"X, ]","tags":"a, b,","actors":[{"type":"Male","stages":[{"id":"x_A1_S1","forward":12,"rotate":"180","silent":true},]}],"stages":[{"number":1,"timer":3.5}]},]}'); expect(p.animations[0]).toMatchObject({ name: 'X, ]', tags: ['a', 'b'], timers: { 0: 3.5 } }); expect(p.animations[0].actors[0].stages[0]).toMatchObject({ offset: [0, 12, 0, 180], flags: ['silent'] }); });
  it('reads FNIS lists', () => expect(parseFnis("Version V1\n' note\nb -o,a,Tn ev1 a.hkx AnimObjectCup\ns -a Seq_1 ..\\b\\s1.hkx\n+ Seq_2 s2.hkx")).toEqual([{ event: 'ev1', file: 'a.hkx', objects: ['AnimObjectCup'] }, { event: 'Seq_1', file: '../b/s1.hkx', objects: [] }, { event: 'Seq_2', file: 's2.hkx', objects: [] }]));
});
it('decodes BC1', () => { const h = new Writer().str('DDS ').u32(124).u32(0).u32(4).u32(4).u32(0).u32(0).u32(1).zeros(44).u32(32).u32(4).str('DXT1').zeros(40), d = h.u16(0xf800).u16(0x001f).u32(0b01).done(); const x = parseDds(d); expect(x.format).toBe('bc1'); expect([...decodeMip(x.format, x.mips[0]).slice(0, 8)]).toEqual([0, 0, 255, 255, 255, 0, 0, 255]); });
