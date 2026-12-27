// Actor = Havok skeleton (THREE.Bone tree, game units, Z-up) + NIF parts/outfits bound by bone name + morphs + expressions.
import * as THREE from 'three';
import { vfs, norm } from './vfs.js';
import { parseHKX } from './hkx.js';
import { loadNIF, parseNIF, buildNIF } from './nif.js';
import { parseTRI } from './tri.js';


const CA = 'meshes/actors/character/character assets/';
export const HUMAN = {
  skeleton: { Male: CA + 'skeleton.hkx', Female: 'meshes/actors/character/character assets female/skeleton_female.hkx' },
  skelNif: { Male: CA + 'skeleton.nif', Female: 'meshes/actors/character/character assets female/skeleton_female.nif' },
  parts: {
    Male: { body: CA + 'malebody_1.nif', hands: CA + 'malehands_1.nif', feet: CA + 'malefeet_1.nif', head: CA + 'malehead.nif', eyes: CA + 'eyesmale.nif', hair: CA + 'hair/male/hair01.nif', genitals: CA + 'TNG/m_genitals_1.nif', tail: '' },
    Female: { body: CA + 'femalebody_1.nif', hands: CA + 'femalehands_1.nif', feet: CA + 'femalefeet_1.nif', head: CA + 'femalehead.nif', eyes: CA + 'eyesfemale.nif', hair: CA + 'hair/female/hair01.nif', genitals: '', tail: '' },
  },
};
// Face morph channels (SexLab expression layout: 0-13 modifiers, 14-29 phonemes, 30 mood id, 31 mood strength)
export const MODIFIERS = ['BlinkLeft', 'BlinkRight', 'BrowDownLeft', 'BrowDownRight', 'BrowInLeft', 'BrowInRight', 'BrowUpLeft', 'BrowUpRight', 'LookDown', 'LookLeft', 'LookRight', 'LookUp', 'SquintLeft', 'SquintRight'];
// RaceMenu-style body proportions: slider -> bones scaled (children follow, like NiOverride node scales)
export const BONE_SLIDERS = {
  Head: ['NPC Head [Head]'], Neck: ['NPC Neck [Neck]'], Shoulders: ['NPC L Clavicle [LClv]', 'NPC R Clavicle [RClv]'],
  Arms: ['NPC L UpperArm [LUar]', 'NPC R UpperArm [RUar]'], Forearms: ['NPC L Forearm [LLar]', 'NPC R Forearm [RLar]'], Hands: ['NPC L Hand [LHnd]', 'NPC R Hand [RHnd]'],
  Breasts: ['NPC L Breast', 'NPC R Breast'], Belly: ['NPC Belly'], Butt: ['NPC L Butt', 'NPC R Butt'],
  Thighs: ['NPC L Thigh [LThg]', 'NPC R Thigh [RThg]'], Calves: ['NPC L Calf [LClf]', 'NPC R Calf [RClf]'], Feet: ['NPC L Foot [Lft ]', 'NPC R Foot [Rft ]'],
  Genitals: ['NPC GenitalsBase [GenBase]'],
};
export const PHONEMES =['Aah', 'BigAah', 'BMP', 'ChJSh', 'DST', 'Eee', 'Eh', 'FV', 'I', 'K', 'N', 'Oh', 'OohQ', 'R', 'Th', 'W'];
export const MOODS = ['DialogueAnger', 'DialogueFear', 'DialogueHappy', 'DialogueSad', 'DialogueSurprise', 'DialoguePuzzled', 'DialogueDisgusted', 'MoodNeutral', 'MoodAnger', 'MoodFear', 'MoodHappy', 'MoodSad', 'MoodSurprise', 'MoodPuzzled', 'MoodDisgusted', 'CombatAnger', 'CombatShout'];

// bone-name orders of big authoring skeletons by track count (user/refnames.json), for animations saved without track names
export const REFNAMES = {};
const hkxCache = new Map();
export function loadHKX(path) {
  path = norm(path);
  if (!hkxCache.has(path)) hkxCache.set(path, vfs.get(path).then(b => { if (!b) throw new Error('Missing ' + path); return parseHKX(b); }));
  return hkxCache.get(path);
}
const triCache = new Map();
function loadTRI(path) { path = norm(path); if (!triCache.has(path)) triCache.set(path, vfs.get(path).then(b => b ? parseTRI(b) : null).catch(() => null)); return triCache.get(path); }

// soft-flesh collision: vertices pushed out of other bodies' collider spheres (in vertex shader, after skinning)
export const SOFT = { strength: 0.9, enabled: true };
export const SKIN = { gain: 2.3, target: 0.22, sss: 0.22, ...JSON.parse(localStorage.sv_skin || '{}') };
const NSPH = 16;
function patchSoft(mat) {
  if (mat.userData.soft) return; const u = { uSph: { value: Array.from({ length: NSPH }, () => new THREE.Vector4()) }, uSoft: { value: SOFT.strength } };
  mat.userData.soft = u;
  mat.onBeforeCompile = sh => {
    mat.userData.patch?.(sh);
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\nuniform vec4 uSph[${NSPH}];uniform float uSoft;`)
      .replace('#include <skinning_vertex>', `#include <skinning_vertex>
      for (int i = 0; i < ${NSPH}; i++) { vec4 s = uSph[i]; if (s.w <= 0.0) continue; vec3 d = transformed - s.xyz; float L = length(d);
        if (L < s.w) { float k = 1.0 - L / s.w; transformed += d / max(L, 1e-4) * (s.w - L) * uSoft * (0.6 + 0.4 * k); } }`);
  };
}

// brightness normaliser: skin textures vary a lot between mods; scale each so its average albedo hits SKIN.target (linear)
const _gainRT = new THREE.WebGLRenderTarget(16, 16), _gainScene = new THREE.Scene(), _gainCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const _gainQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ toneMapped: false })); _gainScene.add(_gainQuad);
function texGain(r, t) {
  if (t.userData.gain === undefined) { try {
    _gainQuad.material.map = t; _gainQuad.material.needsUpdate = true; const prev = r.getRenderTarget(); r.setRenderTarget(_gainRT); r.render(_gainScene, _gainCam);
    const px = new Uint8Array(16 * 16 * 4); r.readRenderTargetPixels(_gainRT, 0, 0, 16, 16, px); r.setRenderTarget(prev);
    let s = 0, n = 0; for (let i = 0; i < px.length; i += 4) { const l = (px[i] * 0.3 + px[i + 1] * 0.55 + px[i + 2] * 0.15) / 255; if (l > 0.03) { s += l; n++; } }
    t.userData.gain = n ? THREE.MathUtils.clamp(SKIN.target / (s / n), 1, 4.5) : SKIN.gain; } catch { t.userData.gain = SKIN.gain; } }
  return t.userData.gain;
}
export class Actor {
  constructor(app, o) {
    this.app = app; this.kind = o.kind || 'Human'; this.sex = o.sex || 'Male'; this.name = o.name || this.sex;
    this.skeletonPath = o.skeleton || HUMAN.skeleton[this.sex]; this.skelNif = o.skelNif ?? (this.kind === 'Human' ? HUMAN.skelNif[this.sex] : o.skeleton.replace(/skeleton\w*\.hkx$/i, 'skeleton.nif'));
    this.creatureFolder = o.creatureFolder;
    this.root = new THREE.Group(); this.root.name = 'actor:' + this.name; this.root.userData.actor = this;
    this.bones = []; this.byName = new Map(); this.parts = new Map(); this.items = []; this.extraBones = [];
    this.morphs = {}; this.chargen = {}; this.boneScale = {}; this.weight = 1; this.expr = {}; this.poseOffsets = new Map(); this.skinColor = new THREE.Color(1, 1, 1);
    this.offset = { x: 0, y: 0, z: 0, rot: 0 }; // user placement (game units/deg)
    this.animOffset = [0, 0, 0, 0]; this.clip = null; this.visible = true;
  }
  async init() {
    const sk = (await loadHKX(this.skeletonPath)).skeletons[0];
    sk.bones.forEach(b => {
      const bone = new THREE.Bone(); bone.name = b.name; bone.position.set(...b.t); bone.quaternion.set(...b.r); bone.scale.setScalar(b.s || 1);
      this.bones.push(bone); this.byName.set(b.name, bone); (b.parent >= 0 ? this.bones[b.parent] : this.root).add(bone);
    });
    if (this.skelNif) try { this.mergeNodes(await loadNIF(this.skelNif)); } catch (e) { }
    for (const b of this.allBones()) b.userData.rest = [b.position.clone(), b.quaternion.clone(), b.scale.clone()];
    this.root.updateMatrixWorld(true);
  }
  allBones() { return [...this.bones, ...this.extraBones]; }
  mergeNodes(g) {
    const walk = (node, parentBone) => {
      for (const c of node.children) {
        if (c.isMesh) continue;
        let b = this.byName.get(c.name);
        if (!b && parentBone && c.name) { b = new THREE.Bone(); b.name = c.name; b.position.copy(c.position); b.quaternion.copy(c.quaternion); b.scale.copy(c.scale); parentBone.add(b); this.byName.set(c.name, b); this.extraBones.push(b); }
        walk(c, b || parentBone);
      }
    };
    walk(g, null);
  }
  restWorld(b) { const m = new THREE.Matrix4(); const chain = []; for (let x = b; x && x !== this.root; x = x.parent) chain.unshift(x);
    for (const x of chain) { const r = x.userData.rest || [x.position, x.quaternion, x.scale]; m.multiply(new THREE.Matrix4().compose(r[0], r[1], r[2])); } return m; }
  ensureBone(name, inv) {
    let b = this.byName.get(name); if (b) return b;
    const pname = /Gen|Scrot|Vag|Clit|Labia|Anus/i.test(name) ? 'NPC Pelvis [Pelv]' : /Breast|Pec|Spine/i.test(name) ? 'NPC Spine2 [Spn2]' : /Butt|Thigh|Belly/i.test(name) ? 'NPC Pelvis [Pelv]' : 'NPC Spine2 [Spn2]';
    const parent = this.byName.get(pname) || this.bones[0];
    const world = inv.clone().invert(), local = this.restWorld(parent).invert().multiply(world);
    b = new THREE.Bone(); b.name = name; local.decompose(b.position, b.quaternion, b.scale); b.userData.rest = [b.position.clone(), b.quaternion.clone(), b.scale.clone()];
    parent.add(b); this.byName.set(name, b); this.extraBones.push(b); return b;
  }

  // ---- parts & items ----
  async setPart(slot, path) {
    const old = this.parts.get(slot); if (old) { this.root.remove(old); for (const m of old.userData.loose || []) m.removeFromParent(); dispose(old); this.parts.delete(slot); }
    if (!path) return;
    try { const g = await this.loadAttach(path); g.userData.slot = slot; this.parts.set(slot, g); await this.applyRaceTex(slot); }
    catch (e) { console.warn('part', slot, e.message); }
    this.refreshVisibility();
  }
  // load a BodySlide slider set (any body/addon with BodySlide files) into its slot, with all its sliders
  async loadBodySlide(set, slot = set.slot) {
    const { shapePath, bindSliders } = await import('./bodyslide.js');
    const asItem = slot === 'item'; let g;
    if (asItem) g = await this.addItem(shapePath(set)); else { await this.setPart(slot, shapePath(set)); g = this.parts.get(slot); }
    if (!g) throw new Error('Could not load ' + shapePath(set));
    g.userData.bodyslide = set;
    const def = await bindSliders(set, g); for (const [k, v] of Object.entries(def)) if (!(k in this.morphs)) this.morphs[k] = v;
    this.applyMorphs(g); return g;
  }
  bodySlideList() { return [...[...this.parts].map(([k, g]) => [k, g]), ...this.items.map(g => ['item', g])].filter(([, g]) => g.userData.bodyslide).map(([slot, g]) => ({ slot, name: g.userData.bodyslide.name, file: g.userData.bodyslide.file })); }
  bodySlideSliders() { const r = []; for (const g of [...this.parts.values(), ...this.items]) if (g.userData.bodyslide) for (const s of g.userData.bodyslide.sliders) if (!s.zap && !r.some(x => x.name === s.name)) r.push(s); return r; }
  // RaceMenu-style skin overlay (pubes, body hair, blush, tattoos): transparent layer sharing the part's skinned geometry (follows morphs)
  async addOverlay(tex, slot = 'body', color = '#ffffff') {
    const { loadTexture } = await import('./nif.js'); const t = await loadTexture(tex); if (!t) throw new Error('Missing ' + tex);
    const part = this.parts.get(slot); if (!part) throw new Error('No ' + slot);
    const ov = { tex: norm(tex), slot, color, meshes: [] };
    part.traverse(m => { if (!m.isSkinnedMesh || m.userData.overlay || !m.material.userData.isSkin) return;
      const mat = new THREE.MeshStandardMaterial({ map: t, color, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, roughness: 0.8 });
      const o = new THREE.SkinnedMesh(m.geometry, mat); o.bind(m.skeleton, m.bindMatrix); o.frustumCulled = false; o.userData.overlay = true; o.renderOrder = 1;
      m.parent.add(o); ov.meshes.push(o); });
    (this.overlays ||= []).push(ov); return ov;
  }
  removeOverlay(ov) { for (const o of ov.meshes) { o.removeFromParent(); o.material.dispose(); } this.overlays = this.overlays.filter(x => x !== ov); }
  async addItem(path) { const g = await this.loadAttach(path); g.userData.slot = 'item'; this.items.push(g); this.refreshVisibility(); return g; }
  removeItem(g) { this.items = this.items.filter(x => x !== g); this.root.remove(g); dispose(g); this.refreshVisibility(); }
  async loadAttach(path) {
    const file = typeof path !== 'string' ? path : null; if (file) path = file.name;
    const src = !file && norm(path).match(/^mods\/[^/]+\//)?.[0] || ''; if (src) await vfs.useMod(src.split('/')[1]);
    const g = file ?buildNIF(parseNIF(await file.arrayBuffer())) : await loadNIF(path), cont = new THREE.Group(); cont.name = path; cont.userData.path = norm(path);
    // does it cover the body? Skyrim meshes list their body slots (32 = body); files without slots count when they follow both spine and thighs
    cont.userData.covers = g.userData.skinned.some(s => s.mesh.visible && (s.slots?.length ? s.slots.includes(32) : s.boneNames.some(n => /Spine1/.test(n)) && s.boneNames.some(n => /L Thigh/.test(n))));
    const tri = g.userData.extra.BODYTRI;
    for (const s of g.userData.skinned) {
      const bones = s.boneNames.map((n, i) => this.ensureBone(n, s.boneInv[i]));
      s.mesh.removeFromParent(); s.mesh.position.set(0, 0, 0); s.mesh.quaternion.identity(); s.mesh.scale.set(1, 1, 1);
      cont.add(s.mesh); s.mesh.bind(new THREE.Skeleton(bones, s.boneInv), new THREE.Matrix4()); s.mesh.frustumCulled = false;
      s.mesh.userData.base = s.mesh.geometry.attributes.position.array.slice();
      if (/^mods\/hunks of tamriel\/.*body/.test(norm(path))) closeHoles(s.mesh); // the app's copy ships without the separate groin pieces
      this.prepMesh(s.mesh);
    }
    // rigid (non-skinned) shapes: attach to Prn bone or root
    const rigid = g.userData.shapes.filter(m => !m.isSkinnedMesh);
    if (rigid.length) { const prn = g.userData.extra.Prn; const bone = prn && this.byName.get(prn); g.userData.rigid = true;
      for (const m of rigid) this.prepMesh(m);
      if (this.kind === 'Creature' && !prn) { // rigid pieces parented to a bone-named node follow that bone (dwarven machines, atronachs)
        const ms = rigid.filter(m => { for (let n = m.parent; n && n !== g; n = n.parent) if (this.byName.has(n.name)) { m.userData.follow = n; return true; } });
        g.updateMatrixWorld(true); cont.userData.loose = ms;
        for (const m of ms) { const n = m.userData.follow; delete m.userData.follow; const M = n.matrixWorld.clone().invert().multiply(m.matrixWorld); this.byName.get(n.name).add(m); M.decompose(m.position, m.quaternion, m.scale); } }
      (bone || cont).add(g); cont.userData.rigidRoot = g; }
    this.root.add(cont);
    // weight (_0/_1) variants + body tri morphs
    if (/_1\.nif$/i.test(path)) try { const g0 = await loadNIF(path.replace(/_1\.nif$/i, '_0.nif'));
      for (const s of g.userData.skinned) { const m0 = g0.userData.shapes.find(x => x.name === s.mesh.name); const p0 = m0 && m0.geometry.attributes.position.array;
        if (p0 && p0.length === s.mesh.userData.base.length) { s.mesh.userData.base0 = p0.slice(); } } dispose(g0); } catch (e) { }
    if (tri) { const t = (src && await loadTRI(src + 'meshes/' + tri)) || await loadTRI('meshes/' + tri); if (t && t.shapes) for (const s of g.userData.skinned) s.mesh.userData.tri = [...(t.shapes.get(s.mesh.name) || [])]; } // copy: the tri is cached and shared
    if (/head/i.test(path)) { const t = await loadTRI(path.replace(/\.nif$/i, '.tri')); if (t && t.face) for (const s of g.userData.shapes) if (s.geometry.attributes.position.count === t.nv) { s.userData.face = t.face; s.userData.base ||= s.geometry.attributes.position.array.slice(); }
      // RaceMenu face sculpt morphs (…headchargen.tri / maleheadcustomizations.tri), matched by vertex count
      const b = norm(path).replace(/\.nif$/i, ''), fn = b.split('/').pop();
      for (const c of [b + 'chargen.tri', b.replace(/head$/, 'headcustomizations') + '.tri', CA + fn + 'chargen.tri', CA + fn.replace(/head$/, 'headcustomizations') + '.tri']) {
        const t = await loadTRI(c); if (!t?.face) continue; let ok = false;
        for (const s of g.userData.shapes) if (s.geometry.attributes.position.count === t.nv) { s.userData.chargen = t.face; s.userData.base ||= s.geometry.attributes.position.array.slice(); ok = true; }
        if (ok) break; } }
    this.applyMorphs(cont);
    return cont;
  }
  prepMesh(m) {
    const mat = m.material; m.userData.actor = this; patchSoft(mat);
    if (mat.userData.isSkin) this.skinMat(mat);
    if (mat.userData.isHair) this.hairMat(mat);
    m.onBeforeRender = () => this.app.physics && this.app.physics.softUniforms(this, m);
  }
  meshes() { const r = []; for (const g of [...this.parts.values(), ...this.items]) g.traverse(o => o.isMesh && r.push(o)); return r; }
  refreshVisibility() {
    // the body is hidden only under items that cover the body slot (outfits bring their own skin); masks, gloves, jewelry leave it alone
    const cover = this.items.some(i => i.visible !== false && i.userData.covers);
    const b = this.parts.get('body'); if (b) b.visible = !cover || !!this.forceBody;
  }
  // Skyrim skin albedo is dark (the game brightens it with its skin shader): gain + a soft subsurface glow from the diffuse map
  skinMat(mat) { const g = (mat.map ? texGain(this.app.renderer, mat.map) : SKIN.gain) * (this.skinGain ?? 1); mat.color.copy(this.skinColor).multiplyScalar(g);
    const glow = () => { mat.emissiveMap = mat.map; mat.emissive.copy(this.skinColor).multiplyScalar(SKIN.sss * g); mat.needsUpdate = true; };
    mat.userData.onMap = glow; if (mat.map) glow(); }
  // race: head race morph (…headraces.tri), beast skin textures; parts are swapped by App.createActor
  async applyRace(race, spec) {
    this.race = race; this.raceMorph = spec.morph;
    const head = this.parts.get('head');
    if (head) { const t = spec.morph && /(fe)?malehead\.nif$/i.test(head.userData.path) ? await loadTRI(head.userData.path.replace(/head\.nif$/i, 'headraces.tri')) : null;
      head.traverse(m => { if (!m.isMesh || !m.userData.base) return; const f = (m.userData.face || []).filter(x => !x.race);
        if (t?.face && m.geometry.attributes.position.count === t.nv) f.push(...t.face.map(x => ({ ...x, race: true }))); m.userData.face = f; }); }
    this._race = { ...spec, key: spec.beast }; for (const slot of this.parts.keys()) await this.applyRaceTex(slot);
    this.applyMorphs();
  }
  // race skin for one part: beast body/hands textures, and race variants of genital textures (malegenitals_argonian_1.dds next to malegenitals_1.dds)
  async applyRaceTex(slot) {
    const r = this._race; if (!r) return; if (r.tex?.[slot]) await this.retexture(slot, r.tex[slot]);
    const g = this.parts.get(slot); if (!g || !r.key) return; const { loadTexture } = await import('./nif.js'); const jobs = [];
    g.traverse(m => { const t0 = m.isMesh && m.material.userData.texSet?.[0]; if (!t0 || !/genital|schlong|penis/i.test(t0)) return;
      jobs.push(loadTexture(norm(t0).replace(/(_\d)?\.dds$/, '_' + r.key + '$1.dds')).then(t => { if (t) { m.material.userData.forceMap = t; m.material.map = t; m.material.userData.onMap?.(); m.material.needsUpdate = true; } })); });
    await Promise.all(jobs);
  }
  async retexture(slot, tex) {
    const { loadTexture } = await import('./nif.js'); const t = await loadTexture(tex), g = this.parts.get(slot); if (!t || !g) return;
    g.traverse(m => { if (m.isMesh && !m.userData.overlay && m.material.userData.isSkin && !/anus|genital|vagina/i.test(m.name)) { m.material.userData.forceMap = t; m.material.map = t; m.material.userData.onMap?.(); m.material.needsUpdate = true; } });
  }
  // hair colour (HairTint shader): null = the mesh's own tint
  hairMat(mat) { const b = mat.userData.baseTint ||= mat.color.clone();
    if (mat.alphaTest && !mat.userData.hairAlpha) { mat.userData.hairAlpha = true; mat.alphaTest = 0.12; mat.alphaToCoverage = true; mat.needsUpdate = true; }
    mat.roughness = Math.max(mat.roughness, 0.62); // fuller strands, soft edges (MSAA)
    if (this.hairColor) mat.color.set(this.hairColor); else mat.color.copy(b); mat.color.multiplyScalar(1.7); }
  setHairColor(c) { this.hairColor = c || null; for (const m of this.meshes()) if (m.material.userData.isHair) this.hairMat(m.material); }
  setSkinColor(c) { if (c) this.skinColor.set(c); for (const m of this.meshes()) if (m.material.userData.isSkin) this.skinMat(m.material); }

  // ---- morphs (BodySlide/RaceMenu tri sliders, weight, face) ----
  morphNames() { const s = new Set(); for (const m of this.meshes()) if (m.userData.tri) for (const t of m.userData.tri) s.add(t.name); return [...s].sort(); }
  applyMorphs(only) {
    const list = only ? [] : this.meshes(); if (only) only.traverse(o => o.isMesh && list.push(o));
    for (const m of list) {
      const u = m.userData; if (!u.base) continue;
      const pos = m.geometry.attributes.position.array;
      if (u.base0) for (let i = 0; i < pos.length; i++) pos[i] = u.base0[i] + (u.base[i] - u.base0[i]) * this.weight; else pos.set(u.base);
      if (u.tri) for (const t of u.tri) { let w = this.morphs[t.name] || 0; if (t.invert) w = 1 - w; if (!w) continue; const { idx, d } = t;
        for (let i = 0; i < idx.length; i++) { const k = idx[i] * 3; pos[k] += d[i * 3] * w; pos[k + 1] += d[i * 3 + 1] * w; pos[k + 2] += d[i * 3 + 2] * w; } }
      if (u.chargen) for (const f of u.chargen) { const w = this.chargen[f.name]; if (!w) continue; for (let i = 0; i < pos.length; i++) pos[i] += f.d[i] * w; }
      if (u.face) for (const f of u.face) { const w = f.race ? +(f.name === this.raceMorph) : this.faceWeight(f.name); if (!w) continue; for (let i = 0; i < pos.length; i++) pos[i] += f.d[i] * w; }
      m.geometry.attributes.position.needsUpdate = true;
    }
    if (this.kind === 'Human') this.weldSeams();
  }
  // close wrist/ankle gaps: open edges of hands/feet snap to the nearest open edge of the body, easing out over a few units
  weldSeams() {
    const body = this.parts.get('body'); if (!body) return; const rim = [];
    body.traverse(m => { if (!m.isSkinnedMesh || m.userData.overlay || !m.visible || !m.material.userData.isSkin) return; const g = m.geometry, p = g.attributes.position.array;
      for (const i of openEdge(m)) rim.push({ x: p[i * 3], y: p[i * 3 + 1], z: p[i * 3 + 2], m, i }); });
    if (!rim.length) return;
    for (const slot of ['hands', 'feet']) this.parts.get(slot)?.traverse(m => { if (!m.isSkinnedMesh || m.userData.overlay || !m.material.userData.isSkin) return;
      const g = m.geometry, pos = g.attributes.position, p = pos.array, e = openEdge(m), mv = [];
      for (const i of e) { let best = null, bd = 16; for (const r of rim) { const dx = r.x - p[i * 3], dy = r.y - p[i * 3 + 1], dz = r.z - p[i * 3 + 2], q = dx * dx + dy * dy + dz * dz; if (q < bd) { bd = q; best = r; } }
        if (best) mv.push({ i, x: p[i * 3], y: p[i * 3 + 1], z: p[i * 3 + 2], dx: best.x - p[i * 3], dy: best.y - p[i * 3 + 1], dz: best.z - p[i * 3 + 2], r: best }); }
      if (mv.length < 6) return; const edge = new Set(mv.map(v => v.i)), R = 4, n = pos.count;
      for (let i = 0; i < n; i++) { if (edge.has(i)) continue; let w = 0, x = 0, y = 0, z = 0, near = R * R;
        for (const v of mv) { const q = (v.x - p[i * 3]) ** 2 + (v.y - p[i * 3 + 1]) ** 2 + (v.z - p[i * 3 + 2]) ** 2; if (q > R * R) continue; if (q < near) near = q; const k = 1 / (q + 0.05); w += k; x += v.dx * k; y += v.dy * k; z += v.dz * k; }
        if (w) { const f = (1 - Math.sqrt(near) / R) ** 2 / w; p[i * 3] += x * f; p[i * 3 + 1] += y * f; p[i * 3 + 2] += z * f; } }
      for (const v of mv) { p[v.i * 3] += v.dx; p[v.i * 3 + 1] += v.dy; p[v.i * 3 + 2] += v.dz; this.copySkin(v.r.m, v.r.i, m, v.i); }
      pos.needsUpdate = true; g.attributes.skinIndex.needsUpdate = g.attributes.skinWeight.needsUpdate = true; if (g.attributes.normal) g.attributes.normal.needsUpdate = true; });
  }
  // give vertex j of mesh b the bone weights and normal of vertex i of mesh a, so both sides of a seam move and shade alike
  copySkin(a, i, b, j) {
    const A = a.geometry.attributes, B = b.geometry.attributes, sk = b.skeleton;
    for (let k = 0; k < 4; k++) { const w = A.skinWeight.array[i * 4 + k], ai = A.skinIndex.array[i * 4 + k]; let bi = 0;
      if (w > 0) { const bone = a.skeleton.bones[ai]; bi = sk.bones.indexOf(bone);
        if (bi < 0) { bi = sk.bones.length; sk.bones.push(bone); sk.boneInverses.push(a.skeleton.boneInverses[ai].clone()); sk.boneTexture?.dispose(); sk.boneTexture = null; sk.boneMatrices = new Float32Array(sk.bones.length * 16); } }
      B.skinWeight.array[j * 4 + k] = w; B.skinIndex.array[j * 4 + k] = bi; }
    if (A.normal && B.normal) for (let k = 0; k < 3; k++) B.normal.array[j * 3 + k] = A.normal.array[i * 3 + k];
  }
  faceWeight(n) { const k = n.toLowerCase().replace(/[^a-z]/g, ''); return this.exprKeyed?.[k] || 0; }
  setExpression(e) { // e: {name: weight 0..1}
    this.expr = { ...e }; this.exprKeyed = {};
    for (const [k, v] of Object.entries(e)) this.exprKeyed[k.toLowerCase().replace(/[^a-z]/g, '')] = v;
    for (const m of this.meshes()) if (m.userData.face) this.applyMorphs(wrap(m));
  }
  setExpressionArray(a) { // SexLab 32 float phase
    const e = {}; MODIFIERS.forEach((n, i) => e[n] = a[i] || 0); PHONEMES.forEach((n, i) => e[n] = a[14 + i] || 0);
    const mood = MOODS[a[30] | 0]; if (mood) e[mood] = (a[31] || 0) > 1 ? a[31] / 100 : (a[31] || 0);
    for (const k in e) if (e[k] > 1) e[k] /= 100; this.setExpression(e);
  }

  // ---- animation ----
  applyClip(clip, t) {
    for (const b of this.allBones()) { const r = b.userData.rest; b.position.copy(r[0]); b.quaternion.copy(r[1]); b.scale.copy(r[2]); }
    if (clip) {
      const nf = clip.numFrames, dt = clip.duration / Math.max(1, nf - 1), d = clip.data, nt = clip.numTracks;
      let f = clip.duration > 0 ? (t % clip.duration) / dt : 0; if (f < 0) f += nf - 1;
      const f0 = Math.min(nf - 1, Math.floor(f)), f1 = Math.min(nf - 1, f0 + 1), a = f - f0;
      const TB = this.trackBones(clip);
      for (let k = 0; k < nt; k++) {
        const b = TB[k]; if (!b) continue;
        const i = (f0 * nt + k) * 10, j = (f1 * nt + k) * 10;
        b.position.set(d[i] + (d[j] - d[i]) * a, d[i + 1] + (d[j + 1] - d[i + 1]) * a, d[i + 2] + (d[j + 2] - d[i + 2]) * a);
        _q0.set(d[i + 3], d[i + 4], d[i + 5], d[i + 6]); _q1.set(d[j + 3], d[j + 4], d[j + 5], d[j + 6]);
        b.quaternion.slerpQuaternions(_q0, _q1, a);
        // bone scale stays at the skeleton's rest scale (animation scale channels are unreliable)
      }
    }
    for (const b of this.bones) (b.userData.animQ ||= new THREE.Quaternion()).copy(b.quaternion);
    for (const [b, q] of this.poseOffsets) b.quaternion.multiply(q);
    for (const n in this.boneScale) { const v = this.boneScale[n]; if (v !== 1) for (const bn of BONE_SLIDERS[n] || []) this.byName.get(bn)?.scale.multiplyScalar(v); }
  }
  chargenNames() { const s = new Set(); for (const m of this.meshes()) for (const f of m.userData.chargen || []) s.add(f.name); return s; }
  // track -> bone: by annotated bone name when the file has names (anims authored on other/bigger skeletons), else by index
  trackBones(clip) { const c = this._tb ||= new WeakMap(); let m = c.get(clip);
    if (!m) { const nm = clip.names || (clip.numTracks > this.bones.length && REFNAMES[clip.numTracks]?.some(n => this.byName.has(n)) ? REFNAMES[clip.numTracks] : null);
      m = clip.tracks.map((bi, k) => nm?.[k] ? this.byName.get(nm[k]) || null : this.bones[bi] || null); c.set(clip, m); } return m; }
  placeRoot() {
    const [f, s, u, r] = this.animOffset, o = this.offset, rot = THREE.MathUtils.degToRad(o.rot + r);
    this.root.position.set(o.x + s, o.y + f, o.z + u);
    this.root.rotation.set(0, 0, rot);
  }
  // collider spheres (world space) for soft collision / physics
  colliders() {
    if (!this._coll) {
      const spec = this.kind === 'Human' ? HUMAN_COLL : null; this._coll = [];
      if (spec) for (const [n, r, toChild] of spec) { const b = this.byName.get(n); if (b) this._coll.push({ b, r, c: toChild ? this.byName.get(toChild) : null }); }
      else for (const b of this.bones) { if (/^x_|camera|weapon|shield|look|root|translate|rotate/i.test(b.name)) continue; const c = b.children.find(x => x.isBone);
        if (c) { const len = c.position.length(); if (len > 4) this._coll.push({ b, r: Math.min(14, Math.max(3, len * 0.3)), c }); } }
    }
    const out = [];
    for (const k of this._coll) { const p = k.b.getWorldPosition(new THREE.Vector3()); if (k.c) p.lerp(k.c.getWorldPosition(_v), 0.5); out.push({ p, r: k.r * this.app.unit, bone: k.b, actor: this }); }
    return out;
  }
  dispose() { this.root.removeFromParent(); dispose(this.root); }
}
const _q0 = new THREE.Quaternion(), _q1 = new THREE.Quaternion(), _v = new THREE.Vector3();
// vertices on open (single-triangle) edges, with UV-split duplicates merged by rest position; cached per mesh
function openEdge(m) {
  if (m.userData.openEdge) return m.userData.openEdge; const g = m.geometry, p = m.userData.base || g.attributes.position.array, ix = g.index.array, id = new Map(), v = new Int32Array(g.attributes.position.count);
  for (let i = 0; i < v.length; i++) { const k = `${Math.round(p[i * 3] * 200)},${Math.round(p[i * 3 + 1] * 200)},${Math.round(p[i * 3 + 2] * 200)}`; let q = id.get(k); if (q === undefined) id.set(k, q = id.size); v[i] = q; }
  const E = new Map(), key = (a, b) => a < b ? a * 1e6 + b : b * 1e6 + a;
  for (let t = 0; t < ix.length; t += 3) for (let e = 0; e < 3; e++) { const a = v[ix[t + e]], b = v[ix[t + (e + 1) % 3]]; if (a !== b) E.set(key(a, b), (E.get(key(a, b)) || 0) + 1); }
  const open = new Set(); for (const [k, n] of E) if (n === 1) { open.add(Math.floor(k / 1e6)); open.add(k % 1e6); }
  const out = []; for (let i = 0; i < v.length; i++) if (open.has(v[i])) out.push(i); return m.userData.openEdge = out;
}
// fill openings around the pelvis with the surrounding skin (no new vertices, so sliders and bones keep working)
function closeHoles(m) {
  const g = m.geometry, p = m.userData.base, ix = g.index.array, id = new Map(), v = [], rep = [];
  for (let i = 0; i < p.length / 3; i++) { const k = `${Math.round(p[i * 3] * 200)},${Math.round(p[i * 3 + 1] * 200)},${Math.round(p[i * 3 + 2] * 200)}`; if (!id.has(k)) { id.set(k, id.size); rep.push(i); } v.push(id.get(k)); }
  const E = new Set(), next = new Map(), add = []; for (let t = 0; t < ix.length; t += 3) for (let e = 0; e < 3; e++) E.add(v[ix[t + e]] + '_' + v[ix[t + (e + 1) % 3]]);
  for (const k of E) { const [a, b] = k.split('_').map(Number); if (a !== b && !E.has(b + '_' + a)) next.set(a, b); }
  while (next.size) { const loop = [], s = next.keys().next().value; for (let a = s; next.has(a);) { loop.push(a); const b = next.get(a); next.delete(a); a = b; }
    let x = 0, z = 0; for (const a of loop) { x += p[rep[a] * 3] / loop.length; z += p[rep[a] * 3 + 2] / loop.length; } if (loop.length < 3 || Math.abs(x) > 4 || z < 50 || z > 85) continue;
    for (let i = 1; i < loop.length - 1; i++) add.push(rep[loop[0]], rep[loop[i + 1]], rep[loop[i]]); }
  if (add.length) g.setIndex([...ix, ...add]);
}
const wrap = m => ({ traverse: f => f(m) });
const HUMAN_COLL = [
  ['NPC Head [Head]', 9], ['NPC Spine2 [Spn2]', 12], ['NPC Spine1 [Spn1]', 11], ['NPC Pelvis [Pelv]', 11],
  ['NPC L Thigh [LThg]', 7.5, 'NPC L Calf [LClf]'], ['NPC R Thigh [RThg]', 7.5, 'NPC R Calf [RClf]'],
  ['NPC L Calf [LClf]', 5, 'NPC L Foot [Lft ]'], ['NPC R Calf [RClf]', 5, 'NPC R Foot [Rft ]'],
  ['NPC L Forearm [LLar]', 3.6, 'NPC L Hand [LHnd]'], ['NPC R Forearm [RLar]', 3.6, 'NPC R Hand [RHnd]'],
  ['NPC L UpperArm [LUar]', 4.2, 'NPC L Forearm [LLar]'], ['NPC R UpperArm [RUar]', 4.2, 'NPC R Forearm [RLar]'],
  ['NPC L Hand [LHnd]', 3.5], ['NPC R Hand [RHnd]', 3.5], ['NPC L Finger12 [LF12]', 1.6], ['NPC R Finger12 [RF12]', 1.6],
  ['NPC L Foot [Lft ]', 3.5], ['NPC R Foot [Rft ]', 3.5], ['NPC L Butt', 6], ['NPC R Butt', 6],
  ['NPC Genitals03 [Gen03]', 1.6], ['NPC Genitals05 [Gen05]', 1.6], ['NPC Genitals06 [Gen06]', 1.5],
];
export function dispose(o) { o.traverse(x => { if (x.geometry) x.geometry.dispose(); if (x.isLight) x.dispose?.(); if (x.material) x.material.dispose?.(); }); }
