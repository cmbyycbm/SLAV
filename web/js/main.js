// SkyViewer app core. Scene graph: scene > world (Skyrim units, Z-up) > stage (actors + furniture) / environment / lights
import * as THREE from 'three';
import { vfs } from './vfs.js';
import { Actor, HUMAN, loadHKX, REFNAMES, SOFT } from './actor.js';
import { PHYS_GLOBAL } from './physics.js';
import { loadNIF, sweepTextures } from './nif.js';
import { FlyCam } from './camera.js';
import { Environment, LightManager } from './scene.js';
import { Physics } from './physics.js';
import { Interact } from './interact.js';
import { scanAnimations, Player, resolveCreature, guessCreatureMesh } from './sexlab.js';
import { getIndex } from './esm.js';
import { UI } from './ui.js';
import { sliderSets } from './bodyslide.js';
import { raceSpec } from './races.js';
import { creatureMesh, creatureIdle } from './creatures.js';
import { AO, AOPass } from './ao.js';
import { detectGPU } from './dds.js';


class App {
  constructor() {
    this.unit = 0.0142875; // metres per Skyrim unit
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(devicePixelRatio, 1.5)); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.0; r.outputColorSpace = THREE.SRGBColorSpace;
    detectGPU(r.getContext());
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.03, 400);
    this.world = new THREE.Group(); this.world.rotation.x = -Math.PI / 2; this.world.scale.setScalar(this.unit); this.scene.add(this.world);
    this.stage = new THREE.Group(); this.stage.name = 'stage'; this.world.add(this.stage);
    this.actors = []; this.props = []; this.furnitureUp = 0; this.clock = new THREE.Clock();
    this.prefs = { sex: 'Auto', race: {}, ...JSON.parse(localStorage.sv_prefs || '{}') };
    this.ui = new UI(this);
    document.getElementById('viewport').appendChild(r.domElement);
    this.cam = new FlyCam(this.camera, r.domElement); this.cam.setView(new THREE.Vector3(0.8, 1.5, -3.4), new THREE.Vector3(0, 1.0, 0));
    this.env = new Environment(this); this.lights = new LightManager(this); this.physics = new Physics(this); this.interact = new Interact(this); this.player = new Player(this);

    this.player.onChange = () => this.ui.refreshPlayback();
    new ResizeObserver(() => this.resize()).observe(document.getElementById('viewport')); this.resize();
    this.renderer.setAnimationLoop(() => this.frame());
  }
  savePrefs() { localStorage.sv_prefs = JSON.stringify(this.prefs); }
  resize() { const v = document.getElementById('viewport'), w = v.clientWidth, h = v.clientHeight; this.renderer.setSize(w, h); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }
  async start() {
    const log = m => this.ui.loading(m);
    log('Indexing archives…'); await vfs.init(log);
    try { Object.assign(REFNAMES, await (await fetch('/user/refnames.json')).json()); } catch { }
    try { this.profile = JSON.parse(await vfs.text('SKSE/Plugins/SexLab/AnimationProfile_1.json')); } catch { }
    try { this.bedOffsets = JSON.parse(await vfs.text('SKSE/Plugins/SexLab/SexLabOffsetsDefault.json')).floatList; } catch { }
    this.registry = await scanAnimations(log); this.ui.setRegistry(this.registry);
    try { const keys = [...vfs.index.keys()]; const ip = keys.find(k => /character\/animations\/(male\/)?mt_idle\.hkx$/.test(k)) || keys.find(k => /character\/animations\/mt_idle_nervous\.hkx$/.test(k));
      this.idle = (await loadHKX(ip)).anims[0]; } catch { }
    // resume the last session (user/autosave.json), else the default pair
    let saved = null; try { const r = await fetch('/user/autosave.json', { cache: 'no-store' }); if (r.ok) saved = await r.json(); } catch { }
    if (saved?.actors?.length) try { log('Restoring last session…'); await this.loadPreset(saved); } catch (e) { console.warn('resume', e); saved = null; for (const a of [...this.actors]) this.removeActor(a); }
    if (!saved?.actors?.length) {
      log('Creating actors…');
      const S = s => this.prefs.sex === 'Auto' ? s : this.prefs.sex; await this.createActor({ kind: 'Human', sex: S('Female'), race: this.prefs.race[S('Female')] }, 0); await this.createActor({ kind: 'Human', sex: S('Male'), race: this.prefs.race[S('Male')] }, 1);
      this.actors[0].offset.x = -40; this.actors[1].offset.x = 40;
      log('Loading environment (first run builds the plugin index — can take a minute)…');
      await this.env.load(localStorage.sv_env || 'Tavern (Bannered Mare)', log);
      this.focus();
    }
    this.ui.refreshAll(); this.ui.loading(null); this.ui.revealCurrent();
    // auto-save: every few seconds when something changed, and when the page closes
    this.ready = true; setInterval(() => this.autosave(), 4000); addEventListener('pagehide', () => this.autosave(true));
    // undo history: a snapshot is recorded whenever the editable state settles (not mid-drag)
    addEventListener('pointerdown', () => this._ptr = true, true); addEventListener('pointerup', () => { this._ptr = false; setTimeout(() => this.histTick(), 50); }, true);
    this.histTick(); setInterval(() => this.histTick(), 500);
  }
  // ---- undo / redo ----
  histSnap() { const d = this.serialize(); for (const k of ['cam', 'anim', 'animPack', 'stageIdx', 'speed', 'mode', 'playing', 'timers', 'sel']) delete d[k];
    for (const a of d.actors) if (!a.exprLocked) { delete a.expr; delete a.exprPreset; } return JSON.stringify(d); }
  histTick() {
    if (!this.ready || this.restoring || this.histBusy || this._ptr || this.interact.tcDragging) return; let s; try { s = this.histSnap(); } catch { return; }
    if (s === this.histCur) return; if (this.histCur) { this.undoStack.push(this.histCur); if (this.undoStack.length > 80) this.undoStack.shift(); this.redoStack = []; }
    this.histCur = s; this.ui.refreshHistory();
  }
  undoStack = []; redoStack = [];
  async undo() { this.histTick(); if (!this.undoStack.length || this.histBusy) return; this.redoStack.push(this.histCur); await this.applySnap(this.undoStack.pop(), '↶ Undo'); }
  async redo() { if (!this.redoStack.length || this.histBusy) return; this.undoStack.push(this.histCur); await this.applySnap(this.redoStack.pop(), '↷ Redo'); }
  async applySnap(s, msg) {
    this.histBusy = true;
    try { await this.applyState(JSON.parse(s)); this.ui.status(msg); } catch (e) { console.warn('undo', e); this.ui.status(msg + ' failed: ' + e.message); }
    finally { try { this.histCur = this.histSnap(); } catch { this.histCur = s; } this.histBusy = false; this.ui.refreshAll(); this.ui.refreshHistory(); }
  }
  // apply a saved state with as little rebuilding as possible (keeps the animation playing)
  async applyState(d) {
    const struct = s => JSON.stringify([s.kind, s.sex, s.folder, s.race, s.brutish, s.parts, s.items, s.bs, s.overlays]);
    if (d.actors.length !== this.actors.length || (d.env && d.env !== this.env.name)) {
      const cur = this.serialize(); delete cur.cam; return this.loadPreset({ ...cur, ...d, actors: d.actors.map((s, i) => ({ ...s, expr: s.expr ?? cur.actors[i]?.expr })) });
    }
    for (let i = 0; i < d.actors.length; i++) { const s = d.actors[i]; let a = this.actors[i];
      if (struct(this.lookOf(a)) !== struct(s)) { const sel = this.ui.cur === a; a = await this.applyLook(a, s); if (sel) this.ui.cur = a; }
      Object.assign(a, { morphs: { ...(s.morphs || {}) }, chargen: { ...(s.chargen || {}) }, boneScale: { ...(s.boneScale || {}) }, weight: s.weight ?? 1, skinGain: s.skinGain, forceBody: s.forceBody });
      a.root.scale.setScalar(s.kind === 'Creature' && !s.cv ? a.raceScale || 1 : s.scale || 1); a.setSkinColor(s.skin); a.setHairColor(s.hairColor); a.applyMorphs();
      for (const g of a.items) if (!g.userData.bodyslide) g.visible = !s.hidden?.includes(g.userData.path); a.refreshVisibility();
      if (s.offset) Object.assign(a.offset, s.offset);
      a.poseOffsets.clear(); for (const [n, q] of s.pose || []) { const b = a.byName.get(n); if (b) a.poseOffsets.set(b, new THREE.Quaternion().fromArray(q)); }
      if (s.exprLocked) { a.exprPreset = s.exprPreset; a.exprLocked = true; a.setExpression(s.expr || {}); } else if (a.exprLocked) { a.exprLocked = false; a.exprPreset = 'Auto'; if (this.player.scene) this.player.setStage(this.player.stage); }
    }
    const L = this.lights.list, dl = d.lights || [];
    if (L.length === dl.length && L.every((h, i) => h.userData.type === dl[i].type)) dl.forEach((l, i) => { const h = L[i], li = h.userData.light;
      h.position.fromArray(l.pos); h.quaternion.fromArray(l.quat); li.color.set(l.color); li.intensity = l.intensity; if (l.distance != null) li.distance = l.distance; if (l.angle != null) li.angle = l.angle; if (l.penumbra != null) li.penumbra = l.penumbra; li.castShadow = l.shadow; });
    else { for (const h of [...L]) this.lights.remove(h); for (const l of dl) { const h = this.lights.add(l.type, l); h.quaternion.fromArray(l.quat); } }
    this.lights.volumetric = d.volumetric; this.lights.volStrength = d.volStrength;
    if (d.phys) Object.assign(PHYS_GLOBAL, d.phys); if (d.soft) Object.assign(SOFT, d.soft);
    this.renderer.toneMappingExposure = d.exposure ?? 1; if (d.stage) this.stage.position.fromArray(d.stage);
    if ((d.furniture || null) !== (this.furniture?.userData.path || null) || (d.furnitureUp || 0) !== (this.furnitureUp || 0)) await this.setFurniture(d.furniture, d.furnitureUp);
    this.physics.settle();
  }
  autosave(closing) {
    if (!this.ready || this.restoring || /[?&]nosave/.test(location.search)) return; let s; try { s = JSON.stringify(this.serialize()); } catch (e) { return; }
    if (s === this._lastSave) return; this._lastSave = s; const url = '/api/save?name=autosave.json';
    if (closing && navigator.sendBeacon) navigator.sendBeacon(url, s); else fetch(url, { method: 'POST', body: s, keepalive: true }).catch(() => { });
  }
  async createActor(spec, index = this.actors.length) {
    let a;
    if (spec.kind === 'Creature') {
      const c = await resolveCreature(spec.folder, spec.race || '');
      if (!c.skel) throw new Error('No skeleton for ' + spec.folder);
      a = new Actor(this, { kind: 'Creature', name: spec.race || spec.folder, skeleton: c.skel, skelNif: c.skelNif, creatureFolder: spec.folder });
      a.creatureNifs = c.nifs; a.race = spec.race || spec.folder; await a.init();
      const cm = await creatureMesh(spec.folder, a.race), mesh = spec.mesh || cm?.mesh || guessCreatureMesh(c.nifs, a.race, spec.folder);
      a.raceScale = cm?.scale || 1; a.root.scale.setScalar(a.raceScale);
      if (mesh) await a.setPart('body', mesh);
      if (!a.meshes().length) this.capsuleBody(a);
      try { const ip = creatureIdle(spec.folder); if (ip) a.clip = (await loadHKX(ip)).anims[0]; } catch { }
    } else {
      const race = spec.race || 'Nord', rs = raceSpec(race, spec.sex, spec.brutish ?? this.prefs.brutish ?? true);
      a = new Actor(this, { kind: 'Human', sex: spec.sex, name: spec.name || race, skelNif: rs.skelNif || undefined }); a.brutish = spec.brutish; await a.init();
      // default body profile per sex (Addons tab: 'Use as default'): game-ready nif parts + BodySlide sets; race parts (head, tail…) win
      const prof = JSON.parse(localStorage['sv_body_' + spec.sex] || '{}');
      const given = Object.fromEntries(Object.entries(spec.parts || {}).filter(([, v]) => v !== undefined));
      const parts = { ...HUMAN.parts[spec.sex], ...(prof.parts || {}), ...rs.parts, ...given };
      // a beast race's own parts (Argonian hands, Khajiit head…) never carry over to another race
      for (const k in parts) if (parts[k] && /argonian|khajiit/i.test(parts[k].split('/').pop()) && parts[k] !== rs.parts[k]) parts[k] = rs.parts[k] ?? HUMAN.parts[spec.sex][k];
      await Promise.all(Object.entries(parts).map(([k, p]) => p && a.setPart(k, p)));
      const bs = spec.bs || prof.bs || [];
      if (bs.length) { const sets = await sliderSets(); for (const b of bs) { const set = sets.find(x => x.name === b.name && x.file === b.file) || sets.find(x => x.name === b.name); if (set) await a.loadBodySlide(set, b.slot).catch(e => console.warn(e)); } }
      await a.applyRace(race, rs); a.setSkinColor(spec.skin || rs.tint || '#ffffff');
    }
    a.clip ||= this.idle; this.stage.add(a.root); this.actors.splice(index, 0, a); this.physics.rebuild(a); this.ui.refreshActors();
    return a;
  }
  capsuleBody(a) { // fallback visual for skeletons without a mesh
    const mat = new THREE.MeshStandardMaterial({ color: 0x8a7a6a, roughness: 0.7 });
    for (const b of a.bones) { if (/^x_|Camera|Weapon|Root|COM/i.test(b.name)) continue; for (const c of b.children) { if (!c.isBone) continue; const L = c.position.length(); if (L < 1) continue;
      const m = new THREE.Mesh(new THREE.CapsuleGeometry(Math.min(6, L * 0.18), L, 4, 8), mat); m.position.copy(c.position).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), c.position.clone().normalize()); m.userData.actor = a; b.add(m); } }
    a.capsules = true;
  }
  removeActor(a) { a.dispose(); sweepTextures(this.scene, 300); this.actors = this.actors.filter(x => x !== a); this.physics.state.delete(a); this.ui.refreshActors(); }
  async replaceActor(a, spec) {
    // same-sex race change: keep the whole look (BodySlide body, sliders, outfit, overlays); only race parts and skin tone change
    if (a.kind === 'Human' && spec.kind === 'Human' && spec.sex === a.sex) {
      const look = { ...this.lookOf(a), race: spec.race, brutish: spec.brutish, skin: spec.race === a.race ? '#' + a.skinColor.getHexString() : undefined, parts: { ...this.lookOf(a).parts } };
      const rsN = raceSpec(spec.race, a.sex, spec.brutish ?? this.prefs.brutish ?? true);
      for (const k of ['head', 'eyes', 'hair', 'tail', ...Object.keys(rsN.parts)]) look.parts[k] = undefined;
      if (look.skin === undefined) look.chargen = {}; // face sculpt morphs belong to one head mesh
      return this.applyLook(a, look);
    }
    const i = this.actors.indexOf(a), keep = { offset: a.offset, clip: a.clip, animOffset: a.animOffset };
    this.removeActor(a); const n = await this.createActor(spec, i); Object.assign(n, keep);
    if (n.kind === 'Human' && a.kind === 'Human') { n.setHairColor(a.hairColor); n.weight = a.weight; n.applyMorphs(); if (a.skinGain) { n.skinGain = a.skinGain; n.setSkinColor(); } }
    if (this.player.scene) await this.player.setStage(this.player.stage); return n;
  }
  swapActors(i, j) { const A = this.actors; [A[i], A[j]] = [A[j], A[i]]; if (this.player.scene) this.player.setStage(this.player.stage); this.ui.refreshActors(); }
  async setAnimObjects(a, names) {
    const tok = a._aoTok = {}; // a newer stage change supersedes this load
    for (const o of a.animObjects || []) { o.removeFromParent(); } a.animObjects = [];
    if (!names.length || this.hideAnimObjects) return;
    let idx; try { idx = await getIndex(); } catch { return; }
    for (const n of names) { if (a._aoTok !== tok) return;
      const model = idx.anio?.[n.toLowerCase()]; if (!model) continue;
      try { const g = await loadNIF('meshes/' + model); if (a._aoTok !== tok) return; const prn = g.userData.extra.Prn; const bone = (prn && (a.byName.get(prn) || [...a.byName].find(([k]) => k.toLowerCase() === prn.toLowerCase() || k.startsWith(prn + ' ['))?.[1])) || a.byName.get('AnimObjectA') || a.bones[0];
        // bones the actor doesn't have belong to the prop itself: use the prop's own nodes, not a made-up bone on the spine
        const own = new Map(); g.traverse(o => { if (!o.isMesh && o.name && !own.has(o.name)) own.set(o.name, o); });
        bone.add(g); g.updateWorldMatrix(true, true);
        for (const s of g.userData.skinned) { s.mesh.bind(new THREE.Skeleton(s.boneNames.map((nm, i) => a.byName.get(nm) || own.get(nm) || a.ensureBone(nm, s.boneInv[i])), s.boneInv), new THREE.Matrix4()); s.mesh.frustumCulled = false; } a.animObjects.push(g); } catch (e) { console.warn('AO', n, e.message); }
    }
  }
  async setFurniture(path, up = 0) {
    if (this.furniture) { this.stage.remove(this.furniture); this.props = this.props.filter(p => p !== this.furniture); this.furniture = null; }
    this.furnitureUp = path ? up : 0;
    if (path) { const g = await loadNIF(path, { skinned: false }); g.name = 'furniture'; this.stage.add(g); this.furniture = g; this.props.push(g); }
    if (this.player.scene) await this.player.setStage(this.player.stage); else for (const a of this.actors) a.animOffset = [0, 0, this.furnitureUp, 0];
  }
  async addProp(path) { const g = await loadNIF(path, { skinned: false }); g.position.set(60, 0, 0); this.stage.add(g); this.props.push(g); this.interact.select(g); return g; }
  setStageOrigin(p) { this.stage.position.copy(p); }
  focus(a) { a = a || this.actors[0]; if (!a) return; const b = a.byName.get('NPC Spine2 [Spn2]') || a.bones[1] || a.root; const p = b.getWorldPosition(new THREE.Vector3());
    const dir = this.camera.position.clone().sub(p); dir.y = Math.max(dir.y, 0.3); this.cam.setView(p.clone().add(dir.setLength(2.6)), p); }
  // ---- scene presets (saved to SkyViewer/user/scene_<name>.json) ----
  // an actor's look: everything about its appearance (no placement, pose or expression)
  lookOf(a) {
    return { kind: a.kind, sex: a.sex, folder: a.creatureFolder, cv: 2, race: a.race, brutish: a.brutish, parts: Object.fromEntries([...a.parts].map(([k, g]) => [k, g.userData.path])),
      items: a.items.filter(g => !g.userData.bodyslide).map(g => g.userData.path), hidden: a.items.filter(g => !g.userData.bodyslide && g.visible === false).map(g => g.userData.path),
      bs: a.bodySlideList(), morphs: { ...a.morphs }, chargen: { ...a.chargen }, boneScale: { ...a.boneScale }, weight: a.weight, skin: '#' + a.skinColor.getHexString(), skinGain: a.skinGain, hairColor: a.hairColor, scale: a.root.scale.x, forceBody: a.forceBody,
      overlays: (a.overlays || []).map(o => ({ tex: o.tex, slot: o.slot, color: o.color })) };
  }
  // build an actor from a look (+ optional placement/pose/expression)
  async restoreActor(s, index) {
    const a = await this.createActor(s.kind === 'Creature' ? { kind: 'Creature', folder: s.folder, race: s.race, mesh: !s.cv ? undefined : s.parts?.body } : { kind: 'Human', sex: s.sex, race: s.race, brutish: s.brutish, skin: s.skin, bs: s.bs, parts: Object.fromEntries(Object.keys(HUMAN.parts.Male).map(k => [k, s.parts && k in s.parts && s.parts[k] === undefined ? undefined : s.parts?.[k] || ''])) }, index);
    for (const p of s.items || []) { const g = await a.addItem(p).catch(() => null); if (g && s.hidden?.includes(p)) g.visible = false; }
    for (const o of s.overlays || []) await a.addOverlay(o.tex, o.slot, o.color).catch(() => { });
    Object.assign(a, { morphs: { ...(s.morphs || {}) }, chargen: { ...(s.chargen || {}) }, boneScale: { ...(s.boneScale || {}) }, weight: s.weight ?? 1, skinGain: s.skinGain, forceBody: s.forceBody, userSex: true });
    a.root.scale.setScalar(s.kind === 'Creature' && !s.cv ? a.raceScale || 1 : s.scale || 1); a.setSkinColor(s.skin); a.setHairColor(s.hairColor); a.applyMorphs(); a.refreshVisibility();
    if (s.offset) { Object.assign(a.offset, s.offset); a.keepOffset = true; }
    if (s.expr) { Object.assign(a, { exprPreset: s.exprPreset, exprLocked: s.exprLocked }); a.setExpression(s.expr); }
    for (const [n, qq] of s.pose || []) { const b = a.byName.get(n); if (b) a.poseOffsets.set(b, new THREE.Quaternion().fromArray(qq)); }
    this.physics.rebuild(a); return a;
  }
  // swap an actor's look in place (keeps position, pose and animation)
  async applyLook(a, look) {
    const i = this.actors.indexOf(a), keep = { offset: a.offset, clip: a.clip, animOffset: a.animOffset, expr: a.expr, exprPreset: a.exprPreset, exprLocked: a.exprLocked }, pose = [...a.poseOffsets].map(([b, q]) => [b.name, q]);
    this.removeActor(a); const n = await this.restoreActor(look, i); Object.assign(n, keep); n.setExpression(keep.expr || {});
    for (const [nm, q] of pose) { const b = n.byName.get(nm); if (b) n.poseOffsets.set(b, q); }
    if (this.player.scene) { n.keepOffset = true; await this.player.setStage(this.player.stage); n.keepOffset = false; } return n;
  }
  serialize() {
    const q = x => x.toArray();
    return { env: this.env.name, stage: q(this.stage.position), anim: this.player.scene?.id, animPack: this.player.scene?.pack, stageIdx: this.player.stage, speed: this.player.speed, mode: this.player.mode, playing: this.player.playing, timers: this.player.timers,
      furniture: this.furniture?.userData.path, furnitureUp: this.furnitureUp, exposure: this.renderer.toneMappingExposure,
      cam: [q(this.camera.position), q(this.cam.focus)], sel: this.actors.indexOf(this.ui.cur), phys: { ...PHYS_GLOBAL }, soft: { ...SOFT },
      actors: this.actors.map(a => ({ ...this.lookOf(a), offset: a.offset, expr: a.expr, exprPreset: a.exprPreset, exprLocked: a.exprLocked,
        pose: [...a.poseOffsets].map(([b, qq]) => [b.name, q(qq)]) })),
      lights: this.lights.list.map(h => { const l = h.userData.light; return { type: h.userData.type, pos: q(h.position), quat: q(h.quaternion), color: '#' + l.color.getHexString(), intensity: l.intensity, distance: l.distance, angle: l.angle, penumbra: l.penumbra, shadow: l.castShadow }; }),
      volumetric: this.lights.volumetric, volStrength: this.lights.volStrength };
  }
  async savePreset(name) { await fetch('/api/save?name=' + encodeURIComponent('scene_' + name.replace(/[^\w -]/g, '') + '.json'), { method: 'POST', body: JSON.stringify(this.serialize()) }); }
  async loadPreset(file) {
    const d = typeof file === 'string' ? await (await fetch('/user/' + encodeURIComponent(file))).json() : file, log = m => this.ui.loading(m);
    this.restoring = true;
    try {
      if (d.env && d.env !== this.env.name) await this.env.load(d.env, log);
      for (const a of [...this.actors]) this.removeActor(a);
      for (const s of d.actors) { log(`Loading actor ${this.actors.length + 1}…`); await this.restoreActor(s); }
      for (const h of [...this.lights.list]) this.lights.remove(h);
      for (const l of d.lights || []) { const h = this.lights.add(l.type, l); h.quaternion.fromArray(l.quat); }
      this.lights.volumetric = d.volumetric; this.lights.volStrength = d.volStrength;
      if (d.phys) Object.assign(PHYS_GLOBAL, d.phys); if (d.soft) Object.assign(SOFT, d.soft);
      this.renderer.toneMappingExposure = d.exposure ?? 1; if (d.stage) this.stage.position.fromArray(d.stage);
      if (d.furniture) await this.setFurniture(d.furniture, d.furnitureUp);
      const sc = d.anim != null && this.registry.scenes.find(s => s.id === d.anim && s.pack === d.animPack);
      if (sc) { await this.player.setScene(sc, log); await this.player.setStage(d.stageIdx || 0); }
      Object.assign(this.player, { speed: d.speed ?? 1, mode: d.mode || 'loop', playing: d.playing ?? true }); if (d.timers) this.player.timers = d.timers;
      this.actors.forEach(a => a.keepOffset = false);
      if (this.actors[d.sel]) this.ui.cur = this.actors[d.sel];
      if (d.cam) this.cam.setView(new THREE.Vector3(...d.cam[0]), new THREE.Vector3(...d.cam[1]));
    } finally { this.restoring = false; this.ui.loading(null); this.ui.refreshAll(); }
  }
  draw() { this.renderer.render(this.scene, this.camera); if (AO.enabled) { try { (this.ao ||= new AOPass(this)).render(); } catch (e) { console.warn('AO', e); AO.enabled = false; } } }
  screenshot() { this.draw(); const url = this.renderer.domElement.toDataURL('image/png'); if (window.SkyBridge) { this.ui.status(SkyBridge.saveImage(url) ? 'Saved to Pictures/SkyViewer' : 'Could not save the picture'); return; } const l = document.createElement('a'); l.href = url; l.download = `skyviewer_${Date.now()}.png`; l.click(); }
  frame() {
    const dt = Math.min(this.clock.getDelta(), 0.1), t = this.clock.elapsedTime;
    this.cam.update(dt);
    if (this.player.scene) this.player.update(dt);
    else { if (this.player.playing) this.player.time += dt * this.player.speed; for (const a of this.actors) { a.placeRoot(); a.applyClip(a.clip, this.player.time); } }
    for (const g of [...this.props, ...this.actors.flatMap(a => a.animObjects || [])]) g.userData.animate?.(this.player.time);
    this.scene.updateMatrixWorld(true);
    this.interact.update(); this.physics.step(dt); this.env.update(t); this.lights.update();
    this.draw();
    this.ui.tick(dt);
  }
}
window.app = new App();
app.start().catch(e => { console.error(e); app.ui.loading('Error: ' + e.message); });
