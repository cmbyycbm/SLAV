import * as THREE from 'three';
import { Bus } from './core/bus';
import { db } from './core/db';
import { History } from './core/history';
import { settings, setSetting, settingsBus } from './core/settings';
import { Vfs } from './core/vfs';
import { saveFile } from './core/platform';
import { loadPlugin, PluginApi } from './core/plugins';
import { BodySlide, discoverProfiles, pickProfile, type Profile } from './library/bodies';
import { buildLibrary, type Scene } from './library/library';
import { ClipCache, type Clip } from './anim/clip';
import { bake, isEmpty, offsetOf, sampleKeys, setKey, timerOf, type AnimEdit, type PoseLayer } from './anim/edits';
import { Actor, newActorState, type ActorState } from './actors/actor';
import { Viewport } from './scene/viewport';
import { Environment, newEnv, presets, type EnvState } from './scene/environment';
import { TextureStore } from './scene/textures';
import { setModRules, type PhysicsRules } from './physics/softbody';
import { writeHkx } from './formats/hkxWriter';

interface Events { library: void; scene: void; stage: void; actors: void; play: void; select: void; edit: void; ui: void; panels: void; history: void; status: string; toast: { text: string; error?: boolean } }
interface Looped { clip: Clip; time: number }

/** Application state and the frame loop. The UI only talks to this class. */
export class App {
  readonly bus = new Bus<Events>(); readonly vfs = new Vfs(); readonly bodies = new BodySlide(this.vfs); readonly clips = new ClipCache(this.vfs);
  readonly view: Viewport; readonly textures: TextureStore; readonly environment: Environment; readonly history: History; readonly poseHooks: ((dt: number) => void)[] = [];
  scenes: Scene[] = []; custom: Scene[] = []; profiles: Profile[] = []; problems: string[] = []; looks: Record<string, ActorState> = {};
  scene?: Scene; stage = 0; time = 0; elapsed = 0; playing = true; actors: Actor[] = []; cast: ActorState[] = []; env: EnvState = newEnv(); queue: Scene[] = [];
  /** A–B loop within the stage, seconds */ range?: [number, number]; selected = 0; bone = ''; mode: 'none' | 'actor' | 'bone' = 'none';
  private edits: Record<string, AnimEdit> = {}; private loops: (Clip | undefined)[] = []; private from: (Looped | undefined)[] = []; private fade = 1; private token = 0; private memory = new Map<string, ActorState>();
  private proxy = new THREE.Object3D(); private skeletonLines?: THREE.LineSegments; private jointDots?: THREE.Points; private capMesh?: THREE.LineSegments; private saveTimer = 0; private settle = 0;

  constructor(host: HTMLElement) {
    this.view = new Viewport(host); this.textures = new TextureStore(this.vfs, this.view.renderer);
    this.environment = new Environment(this.view.scene, this.view.world, this.vfs, this.textures, k => db.get<Blob>('kv', k));
    this.history = new History(() => JSON.stringify({ edit: this.edit, cast: this.cast, env: this.env }), s => this.restoreSnapshot(s), () => { this.bus.emit('history', undefined); this.persist(); });
    this.view.scene.add(this.proxy); this.setupGizmo(); this.setupPicking();
    settingsBus.on('change', k => { if (k === 'quality' || k === 'shadows') this.view.quality(); if (k === 'textureSize' || k === 'normalMaps') { this.textures.clear(); this.reloadActors(); } this.view.touch(30); });
  }

  async start(demo: (v: Vfs) => void) {
    demo(this.vfs); await this.vfs.restore();
    const kv = async <T>(k: string, d: T) => (await db.get<T>('kv', k).catch(() => undefined)) ?? d;
    this.edits = await kv('edits', {}); this.custom = await kv('custom', []); this.looks = await kv('looks', {});
    const s = await kv<{ scene?: string; stage?: number; memory?: [string, ActorState][]; env?: EnvState }>('session', {}); this.memory = new Map(s.memory ?? []); if (s.env) this.env = { ...newEnv(), ...s.env };
    await this.refreshLibrary(); this.vfs.bus.on('change', () => this.refreshLibrary().then(() => this.reopen()));
    for (const p of settings.plugins) if (this.vfs.has(p)) await this.enablePlugin(p, true);
    const first = this.scenes.find(x => x.id === s.scene) ?? this.scenes.find(x => x.pack === 'SLAV demo'); if (first) await this.open(first, s.scene === first.id ? s.stage ?? 0 : 0);
    let last = performance.now(); const loop = (now: number) => { requestAnimationFrame(loop); const cap = settings.fpsCap; if (cap && now - last < 1000 / cap - 1) return; const dt = Math.min(0.1, (now - last) / 1000); last = now; this.frame(dt); }; requestAnimationFrame(loop);
    addEventListener('pagehide', () => this.persistNow()); document.addEventListener('visibilitychange', () => { if (document.hidden) this.persistNow(); });
  }

  private refreshing?: Promise<void>;
  async refreshLibrary() {
    await this.refreshing; this.refreshing = (async () => {
      this.bus.emit('status', 'Reading library…'); this.clips.clear(); this.textures.clear(); const lib = await buildLibrary(this.vfs);
      const rules: PhysicsRules[] = []; for (const p of this.vfs.find(/(^|\/)slav\/(physics|environments)\/[^/]*\.json$/)) try { const j = JSON.parse(await this.vfs.text(p)); if (/\/physics\//.test(p)) rules.push(...(Array.isArray(j) ? j : [j])); else Object.assign(presets, j); } catch (e) { lib.problems.push(`${p}: ${(e as Error).message}`); }
      setModRules(rules); await this.bodies.scan(); this.profiles = discoverProfiles(this.vfs); this.scenes = [...this.custom, ...lib.scenes]; this.problems = lib.problems; this.queue = this.scenes;
      this.bus.emit('status', ''); this.bus.emit('library', undefined); await this.environment.apply(this.env, this.view.renderer);
    })(); return this.refreshing;
  }

  // ---- scene and actors
  get edit(): AnimEdit { const id = this.scene?.id ?? ''; return this.edits[id] ??= {}; }
  displayName(s: Scene) { return this.edits[s.id]?.name || s.name; }
  hasEdits(s: Scene) { return !!this.edits[s.id] && !isEmpty(this.edits[s.id]); }
  timer(stage = this.stage) { return this.scene ? timerOf(this.scene, this.edit, stage, settings.defaultTimer) : settings.defaultTimer; }

  async open(scene: Scene, stage = 0) {
    const t = ++this.token; this.bus.emit('status', `Loading ${scene.name}…`);
    try {
      const count = new Map<string, number>(), cast = scene.slots.map(slot => {
        const p = pickProfile(this.profiles, slot), k = p?.id ?? `none:${slot.family}`, n = count.get(k) ?? 0; count.set(k, n + 1); const key = `${k}#${n}`, saved = this.memory.get(key);
        if (saved && this.profiles.some(x => x.id === saved.profile)) { if (saved.bodySet === undefined && !saved.parts) saved.bodySet = this.defaultSet(p!); return saved; }
        const s = newActorState(p?.id ?? ''); if (p) { s.bodySet = this.defaultSet(p); this.memory.set(key, s); } return s;
      });
      const actors = await this.buildActors(cast); if (t !== this.token) { this.discard(actors); return; }
      this.scene = scene; this.range = undefined; this.selected = Math.min(this.selected, Math.max(0, scene.slots.length - 1)); this.bone = ''; this.adopt(cast, actors);
      const missing = scene.slots.filter((_, i) => !actors[i]).map(s => s.race || s.family || s.type); if (missing.length) this.toast(`No skeleton or body for: ${[...new Set(missing)].join(', ')}. Import the game files or a body mod.`, true);
      await this.setStage(Math.min(stage, scene.stages - 1), true); this.history.reset(); setSetting('recent', [scene.id, ...settings.recent.filter(x => x !== scene.id)].slice(0, 50)); this.bus.emit('scene', undefined); this.syncGizmo();
    } catch (e) { this.toast((e as Error).message, true); } finally { if (t === this.token) this.bus.emit('status', ''); }
  }
  /** Files changed: rebuild everything on stage so that new bodies, textures and rules show up at once. */
  private async reopen() { const s = this.scenes.find(x => x.id === this.scene?.id) ?? this.scenes[0]; if (!s) return; const old = this.actors; this.actors = []; await this.open(s, s.id === this.scene?.id ? this.stage : 0); for (const a of old) if (!this.actors.includes(a)) a?.dispose(); }
  /** Prefer an installed BodySlide body for humans, so a body mod such as HoT works as soon as it is imported. */
  private defaultSet(p: Profile) { const bare = (x: string) => x.replace(/(_[01])?(\.nif)?$/, ''), parts = new Set(p.parts.map(bare)); return this.bodies.sets.find(s => s.bodySlot && /body/.test(s.bodySlot) && parts.has(bare(s.bodySlot)) && this.vfs.has(this.bodies.sourcePath(s)))?.id; }
  private key(s: ActorState) { return JSON.stringify([s.profile, s.parts, s.bodySet]); }
  private async buildActors(cast: ActorState[]) {
    const pool = [...this.actors.filter(Boolean)], deps = { vfs: this.vfs, textures: this.textures, bodies: this.bodies, world: this.view.world, skins: this.view.skins };
    return Promise.all(cast.map(async s => {
      const i = pool.findIndex(a => a && this.key(a.state) === this.key(s)); if (i >= 0) { const [a] = pool.splice(i, 1); (a as { state: ActorState }).state = s; await a.syncSliders(); a.applyLook(); return a; }
      const p = this.profiles.find(x => x.id === s.profile); if (!p) return undefined as unknown as Actor;
      try { return await Actor.create(p, s, deps); } catch (e) { this.toast(`${p.label}: ${(e as Error).message}`, true); return undefined as unknown as Actor; }
    }));
  }
  private discard(list: Actor[]) { for (const a of list) if (a && !this.actors.includes(a)) a.dispose(); }
  private adopt(cast: ActorState[], actors: Actor[]) { const old = this.actors; this.cast = cast; this.actors = actors; for (const a of old) if (a && !actors.includes(a)) a.dispose(); actors.forEach(a => a?.soft.reset()); this.bus.emit('actors', undefined); this.view.touch(60); }
  async reloadActors() { for (const a of this.actors) a?.dispose(); this.actors = []; const c = this.cast; this.adopt(c, await this.buildActors(c)); await this.setStage(this.stage, true, true); }
  /** Change an actor. Structural changes (profile, parts, body) rebuild it; everything else keeps its sliders. */
  async changeActor(i: number, patch: Partial<ActorState>) {
    const s = this.cast[i]; if (!s) return; const before = this.key(s); Object.assign(s, patch);
    if (before !== this.key(s)) { const c = [...this.cast], a = await this.buildActors(c); this.adopt(c, a); await this.setStage(this.stage, true, true); } else { const a = this.actors[i]; if (patch.weight !== undefined || patch.sliders) await a?.syncSliders(); a?.applyLook(); }
    this.view.touch(60);
  }
  setEnv(patch: Partial<EnvState>) { Object.assign(this.env, patch); this.view.touch(20); return this.environment.apply(this.env, this.view.renderer).then(() => this.view.touch(20)); }

  /** Put the actors of another animation into the current scene. Works across packs and species. */
  async mergeScene(other: Scene) {
    if (!this.scene) return this.open(other); const s = this.scene, id = `custom/${crypto.randomUUID()}`, slots = [...s.slots, ...other.slots].slice(0, 12);
    const c: Scene = { ...structuredClone(s), id, pack: 'My scenes', name: `${this.displayName(s)} + ${this.displayName(other)}`, slots: structuredClone(slots), stages: Math.max(s.stages, other.stages), tags: [...new Set([...s.tags, ...other.tags])], missing: s.missing + other.missing, search: `my scenes\n${s.search}\n${other.search}` };
    const e = structuredClone(this.edits[s.id] ?? {}) as AnimEdit; e.name = undefined; this.edits[id] = e; await this.saveCustom([c, ...this.custom]); await this.open(c, Math.min(this.stage, c.stages - 1));
  }
  async removeSlot(i: number) { const s = this.scene; if (!s || s.slots.length < 2 || !s.id.startsWith('custom/')) return; s.slots.splice(i, 1); const e = this.edit; if (e.slots) e.slots = Object.fromEntries(Object.entries(e.slots).filter(([k]) => +k !== i).map(([k, v]) => [+k > i ? +k - 1 : k, v])); await this.saveCustom(this.custom); await this.open(s, this.stage); }
  async deleteCustom(s: Scene) { await this.saveCustom(this.custom.filter(x => x !== s)); if (this.scene === s && this.scenes[0]) await this.open(this.scenes[0]); }
  private async saveCustom(l: Scene[]) { this.scenes = [...l, ...this.scenes.filter(x => !x.id.startsWith('custom/'))]; this.custom = l; this.queue = this.scenes; await db.put('kv', l, 'custom').catch(() => {}); this.bus.emit('library', undefined); }

  // ---- playback
  async setStage(n: number, cut = false, keepTime = false) {
    const s = this.scene; if (!s) return; const t = this.token; n = (n + s.stages) % s.stages;
    const loops = await Promise.all(s.slots.map(async (slot, i) => { const a = this.actors[i], ref = slot.stages[Math.min(n, slot.stages.length - 1)]; if (!a || !ref?.hkx) return undefined; try { return await this.clips.load(ref.hkx, a.profile.hkx); } catch (e) { this.toast(`${ref.event}: ${(e as Error).message}`, true); return undefined; } }));
    if (t !== this.token || s !== this.scene) return;
    this.from = cut ? [] : this.loops.map(c => c && { clip: c, time: this.time % c.duration }); this.fade = cut || !settings.blend ? 1 : 0; this.loops = loops; if (n !== this.stage) this.range = undefined; this.stage = n; if (!keepTime) { this.time = 0; this.elapsed = 0; }
    const w = loops.find(c => c?.warning)?.warning; if (w) this.toast(w, true); if (cut) this.actors.forEach(a => a?.soft.reset());
    s.slots.forEach((slot, i) => { const next = slot.stages[n + 1], a = this.actors[i]; if (next?.hkx && a) this.clips.load(next.hkx, a.profile.hkx).catch(() => {}); });
    this.view.touch(60); this.bus.emit('stage', undefined); this.persist();
  }
  get duration() { return Math.max(0.001, ...this.loops.map(c => c?.duration ?? 0)); }
  get frameCount() { return Math.max(1, ...this.loops.map(c => c?.frames ?? 0)); }
  get position() { return this.time % this.duration; }
  clip(i = this.selected) { return this.loops[i]; }
  get speed() { return settings.speed * (this.edit.speeds?.[this.stage] ?? 1); }
  play(on = !this.playing) { this.playing = on; this.view.touch(60); this.bus.emit('play', undefined); }
  seek(t: number) { this.time = THREE.MathUtils.clamp(t, 0, this.duration * 0.99999); this.view.touch(60); this.bus.emit('play', undefined); }
  stepFrame(d: number) { this.play(false); const f = this.duration / Math.max(1, this.frameCount - 1); this.seek((this.position + d * f + this.duration) % this.duration); }
  async next(d = 1) { const i = this.queue.findIndex(s => s.id === this.scene?.id), n = this.queue.length; if (n) await this.open(this.queue[(i + d + n) % n]); }
  async shuffle() { if (this.queue.length) await this.open(this.queue[Math.floor(Math.random() * this.queue.length)]); }

  private advancing = false;
  private frame(dt: number) {
    if (document.hidden) return; const moving = this.playing && this.loops.some(Boolean); if (moving) this.settle = 1.5; else this.settle -= dt;
    if (!moving && this.settle < 0 && !this.view.active && !this.view.recording) { this.view.controls.update(); return; }
    if (moving) {
      const step = dt * this.speed; this.time += step; this.elapsed += step; if (this.range && (this.position > this.range[1] || this.position < this.range[0])) this.time = this.range[0];
      if (settings.loop !== 'stage' && !this.range && this.elapsed >= this.timer() && !this.advancing) {
        this.advancing = true; const last = this.scene && this.stage >= this.scene.stages - 1, go = last && settings.loop === 'shuffle' ? this.shuffle() : last && this.scene!.stages === 1 ? Promise.resolve(void (this.elapsed = 0)) : this.setStage(this.stage + 1); go.finally(() => { this.advancing = false; });
      }
    }
    if (this.fade < 1) this.fade = Math.min(1, this.fade + dt / Math.max(0.01, settings.blend));
    this.poseActors(); for (const h of this.poseHooks) h(dt);
    for (const a of this.actors) if (a) { if (a.dirty) { a.refresh(); a.fitCapsules(); } a.soft.updateCapsules(); }
    this.actors.forEach((a, i) => { if (!a) return; const others = this.actors.flatMap((o, j) => (j !== i && o?.state.visible ? o.soft.capsules : [])); a.soft.step(dt, others, a.state.tweaks, settings.jiggle, settings.contacts ? settings.dent : 0, settings.physics && a.state.physics); });
    if (!this.view.gizmo.dragging) this.placeProxy(); this.drawHelpers(); this.view.render(dt);
  }
  private poseActors() {
    const s = this.scene; if (!s) return;
    this.actors.forEach((a, i) => { if (!a) return; const c = this.loops[i], f = this.from[i]; a.setOffset(offsetOf(s, this.edit, i, this.stage)); a.pose(c, c ? this.time % c.duration : 0, this.edit.slots?.[i]?.layers?.[this.stage], f, this.fade); });
  }

  // ---- editing
  layer(slot = this.selected, stage = this.stage): PoseLayer { const s = (this.edit.slots ??= {})[slot] ??= {}; return (s.layers ??= {})[stage] ??= {}; }
  peekLayer(slot = this.selected, stage = this.stage): PoseLayer | undefined { return this.edit.slots?.[slot]?.layers?.[stage]; }
  clipTime(slot = this.selected) { const c = this.loops[slot]; return c ? this.time % c.duration : 0; }
  setOffsetEdit(axis: number, value: number, perStage: boolean) { const s = (this.edit.slots ??= {})[this.selected] ??= {}; if (perStage) ((s.stageOffsets ??= {})[this.stage] ??= [0, 0, 0, 0])[axis] = value; else (s.offset ??= [0, 0, 0, 0])[axis] = value; this.view.touch(30); }
  setBoneKey(q: THREE.Quaternion, p: THREE.Vector3) { if (this.bone) { setKey(this.layer(), this.bone, { t: this.clipTime(), q: q.toArray() as [number, number, number, number], p: p.toArray() as [number, number, number] }); this.view.touch(30); } }
  boneDelta(q = new THREE.Quaternion(), p = new THREE.Vector3()) { const k = this.peekLayer()?.[this.bone]; if (k?.length) sampleKeys(k, this.clipTime(), q, p); else { q.identity(); p.set(0, 0, 0); } return { q, p }; }
  resetEdit() { const e = this.edit; for (const k of Object.keys(e)) delete e[k as keyof AnimEdit]; this.committed(); }
  committed() { this.history.commit(); this.bus.emit('edit', undefined); this.view.touch(30); }
  select(i: number, bone = '') { this.selected = i; this.bone = bone; this.syncGizmo(); this.bus.emit('select', undefined); }
  setMode(m: App['mode'], g: 'translate' | 'rotate' = 'rotate') { this.mode = m; this.view.gizmo.setMode(g); if (m !== 'none' && this.playing && m === 'bone') this.play(false); this.syncGizmo(); }
  private syncGizmo() { const g = this.view.gizmo, a = this.actors[this.selected], on = !!a && (this.mode === 'actor' || (this.mode === 'bone' && a.bones.has(this.bone))); if (on) { g.showX = g.showY = g.showZ = true; if (this.mode === 'actor' && g.mode === 'rotate') g.showX = g.showZ = false; g.setSpace(this.mode === 'actor' ? 'world' : 'local'); this.placeProxy(); g.attach(this.proxy); } else g.detach(); this.view.touch(30); }
  private placeProxy() { const a = this.actors[this.selected]; if (!a || this.mode === 'none') return; const o = this.mode === 'bone' ? a.bones.get(this.bone) : a.root; if (!o) return; o.getWorldPosition(this.proxy.position); if (this.mode === 'bone') o.getWorldQuaternion(this.proxy.quaternion); else this.proxy.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), a.root.rotation.z); this.proxy.updateMatrixWorld(); }
  private setupGizmo() {
    const g = this.view.gizmo; let moved = false; g.addEventListener('dragging-changed', e => { if (!e.value && moved) { moved = false; this.committed(); } });
    g.addEventListener('objectChange', () => {
      const a = this.actors[this.selected], s = this.scene; if (!a || !s) return; moved = true;
      if (this.mode === 'actor') { const cur = offsetOf(s, this.edit, this.selected, this.stage), e = (this.edit.slots ??= {})[this.selected] ??= {}, o = e.offset ??= [0, 0, 0, 0], p = this.view.world.worldToLocal(this.proxy.position.clone()), y = new THREE.Euler().setFromQuaternion(this.proxy.quaternion, 'YXZ').y; o[0] += p.x - cur[0]; o[1] += p.y - cur[1]; o[2] += p.z - cur[2]; if (g.mode === 'rotate') o[3] += -y * 180 / Math.PI - cur[3]; }
      else { const b = a.bones.get(this.bone); if (!b?.parent) return; const d = this.boneDelta(), base = b.quaternion.clone().multiply(d.q.clone().invert()), pq = b.parent.getWorldQuaternion(new THREE.Quaternion()), local = pq.invert().multiply(this.proxy.quaternion), pos = d.p.clone(); if (g.mode === 'translate') pos.add(b.parent.worldToLocal(this.proxy.position.clone()).sub(b.position)); this.setBoneKey(g.mode === 'rotate' ? base.invert().multiply(local).normalize() : d.q, pos); }
      this.poseActors();
    });
  }
  /** A tap selects an actor, or a joint while posing. Taps that end a drag or touch the gizmo are ignored. */
  private setupPicking() {
    const el = this.view.renderer.domElement; let down: { x: number; y: number; t: number } | undefined;
    el.addEventListener('pointerdown', e => { down = e.isPrimary && !this.view.gizmo.axis ? { x: e.clientX, y: e.clientY, t: performance.now() } : undefined; });
    el.addEventListener('pointerup', e => {
      if (!down || this.view.gizmo.dragging || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8 || performance.now() - down.t > 500) return; const r = el.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, p = new THREE.Vector3();
      const px = (v: THREE.Vector3) => { v.project(this.view.camera); return v.z > 1 ? Infinity : Math.hypot((v.x + 1) / 2 * r.width - x, (1 - v.y) / 2 * r.height - y); };
      if (this.mode === 'bone') { const a = this.actors[this.selected]; let best = 26, hit = ''; if (a) for (const n of this.editableBones()) { const d = px(a.bones.get(n)!.getWorldPosition(p)); if (d < best) { best = d; hit = n; } } if (hit) this.select(this.selected, hit); return; }
      const ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2(x / r.width * 2 - 1, 1 - y / r.height * 2), this.view.camera); let near = Infinity, hit = -1; const on = new THREE.Vector3();
      this.actors.forEach((a, i) => { if (a?.state.visible) for (const c of a.soft.capsules) if (ray.ray.distanceSqToSegment(c.wa, c.wb, on) < c.wr ** 2) { const d = on.distanceTo(ray.ray.origin); if (d < near) { near = d; hit = i; } } }); if (hit >= 0) this.select(hit);
    });
  }
  editableBones() { const a = this.actors[this.selected]; if (!a) return []; const c = new Set(this.loops[this.selected]?.bones ?? []); return [...a.bones.keys()].filter(n => (c.has(n) || a.weighted.has(n)) && !/^(CME|MOV|Camera|Weapon|Shield|AnimObject|Quiver)/i.test(n)); }

  private drawHelpers() {
    const h = this.view.helpers, bones = settings.showBones || this.mode === 'bone', a = this.actors[this.selected]; this.skeletonLines && (this.skeletonLines.visible = bones && !!a); this.jointDots && (this.jointDots.visible = bones && !!a); this.capMesh && (this.capMesh.visible = settings.showColliders);
    const fill = (g: THREE.BufferGeometry, pts: number[]) => { const at = g.attributes.position as THREE.BufferAttribute | undefined; if (!at || at.array.length < pts.length) g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts.length + 300), 3)); (g.attributes.position.array as Float32Array).set(pts); g.attributes.position.needsUpdate = true; g.setDrawRange(0, pts.length / 3); };
    const line = (color: number) => { const l = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.8 })); l.frustumCulled = false; l.renderOrder = 10; h.add(l); return l; };
    if (bones && a) {
      const L: number[] = [], P: number[] = [], C: number[] = [], v = new THREE.Vector3(); for (const n of this.editableBones()) { const b = a.bones.get(n)!; v.setFromMatrixPosition(b.matrixWorld); P.push(v.x, v.y, v.z); const s = n === this.bone; C.push(1, s ? 0.45 : 0.85, s ? 0.1 : 0.55); if (b.parent instanceof THREE.Bone && !/Root|COM/.test(b.parent.name)) { L.push(v.x, v.y, v.z); v.setFromMatrixPosition(b.parent.matrixWorld); L.push(v.x, v.y, v.z); } }
      this.skeletonLines ??= line(0xc9a45c); fill(this.skeletonLines.geometry, L); if (!this.jointDots) { this.jointDots = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ size: 9, sizeAttenuation: false, depthTest: false, transparent: true, vertexColors: true })); this.jointDots.frustumCulled = false; this.jointDots.renderOrder = 11; h.add(this.jointDots); } fill(this.jointDots.geometry, P); this.jointDots.geometry.setAttribute('color', new THREE.Float32BufferAttribute([...C, ...Array(300).fill(1)], 3));
    }
    if (settings.showColliders) {
      const L: number[] = [], d = new THREE.Vector3(), s = new THREE.Vector3(), t = new THREE.Vector3(); for (const x of this.actors) for (const c of x?.soft.capsules ?? []) { d.subVectors(c.wb, c.wa); if (d.lengthSq() < 1e-8) d.set(0, 1, 0); d.normalize(); s.set(d.y, -d.x, 0); if (s.lengthSq() < 1e-4) s.set(0, d.z, -d.y); s.normalize(); t.crossVectors(d, s); for (const e of [c.wa, c.wb]) for (let k = 0; k < 12; k++) for (const j of [k, k + 1]) { const u = j * Math.PI / 6; L.push(e.x + (s.x * Math.cos(u) + t.x * Math.sin(u)) * c.wr, e.y + (s.y * Math.cos(u) + t.y * Math.sin(u)) * c.wr, e.z + (s.z * Math.cos(u) + t.z * Math.sin(u)) * c.wr); } for (let k = 0; k < 4; k++) { const u = k * Math.PI / 2; for (const e of [c.wa, c.wb]) L.push(e.x + (s.x * Math.cos(u) + t.x * Math.sin(u)) * c.wr, e.y + (s.y * Math.cos(u) + t.y * Math.sin(u)) * c.wr, e.z + (s.z * Math.cos(u) + t.z * Math.sin(u)) * c.wr); } } this.capMesh ??= line(0x58c4dd); fill(this.capMesh.geometry, L);
    }
  }
  focus(view: Parameters<Viewport['view']>[0] = 'front', all = true) { const b = new THREE.Box3(); (all ? this.actors : [this.actors[this.selected]]).forEach(a => a?.soft.capsules.forEach(c => { b.expandByPoint(c.wa); b.expandByPoint(c.wb); })); if (b.isEmpty()) return this.view.view(view); b.expandByScalar(0.15); const s = b.getBoundingSphere(new THREE.Sphere()); this.view.view(view, s.center, s.radius); }

  // ---- saving
  private async restoreSnapshot(json: string) { const s = JSON.parse(json); if (this.scene) this.edits[this.scene.id] = s.edit; const cast = s.cast as ActorState[]; for (const [k, v] of this.memory) { const i = this.cast.indexOf(v); if (i >= 0 && cast[i]) this.memory.set(k, cast[i]); } const a = await this.buildActors(cast), rebuilt = a.some(x => !this.actors.includes(x)); this.adopt(cast, a); if (rebuilt) await this.setStage(this.stage, true, true); this.env = s.env; await this.setEnv({}); this.bus.emit('edit', undefined); this.bus.emit('ui', undefined); }
  persist() { clearTimeout(this.saveTimer); this.saveTimer = window.setTimeout(() => this.persistNow(), 800); }
  persistNow() { const edits = Object.fromEntries(Object.entries(this.edits).filter(([, e]) => !isEmpty(e))); db.put('kv', edits, 'edits').catch(() => {}); db.put('kv', { scene: this.scene?.id, stage: this.stage, memory: [...this.memory], env: this.env }, 'session').catch(() => {}); }
  async saveLook(name: string, s: ActorState) { this.looks[name] = structuredClone(s); await db.put('kv', this.looks, 'looks'); this.bus.emit('ui', undefined); }
  async deleteLook(name: string) { delete this.looks[name]; await db.put('kv', this.looks, 'looks'); this.bus.emit('ui', undefined); }
  exportEdits() { return saveFile('slav-edits.json', JSON.stringify({ format: 'slav-edits', version: 1, edits: Object.fromEntries(Object.entries(this.edits).filter(([, e]) => !isEmpty(e))), custom: this.custom, looks: this.looks }, null, 1)); }
  async importEdits(text: string) { const j = JSON.parse(text); if (j.format !== 'slav-edits') throw new Error('This is not a SLAV edits file'); Object.assign(this.edits, j.edits); Object.assign(this.looks, j.looks); await db.put('kv', this.looks, 'looks'); await this.saveCustom([...j.custom ?? [], ...this.custom.filter(c => !j.custom?.some((x: Scene) => x.id === c.id))]); this.persist(); this.bus.emit('ui', undefined); this.view.touch(30); }
  async exportHkx(pointerSize: 4 | 8) {
    const c = this.clip(), a = this.actors[this.selected], s = this.scene; if (!c || !a || !s) throw new Error('Nothing to export'); const b = bake(c, this.peekLayer()), sk = await this.clips.skeleton(a.profile.hkx);
    const map = Int16Array.from(b.bones, (n, i) => { const k = sk?.bones.indexOf(n) ?? -1; return k < 0 ? i : k; }), slot = s.slots[this.selected], ev = slot.stages[Math.min(this.stage, slot.stages.length - 1)].event;
    await saveFile(`${ev}.hkx`, writeHkx({ animation: { duration: b.duration, frames: b.frames, tracks: b.bones.length, data: b.data, trackNames: b.bones, trackToBone: map, annotations: b.annotations } }, pointerSize));
  }
  async exportGlb() { const { exportGlb } = await import('./scene/gltf'); await saveFile(`${this.scene?.name ?? 'scene'}.glb`, await exportGlb(this)); }
  async enablePlugin(path: string, on: boolean) { if (on) try { await loadPlugin(await this.vfs.text(path), this); } catch (e) { this.toast(`Plugin ${path}: ${(e as Error).message}`, true); on = false; } setSetting('plugins', on ? [...new Set([...settings.plugins, path])] : settings.plugins.filter(p => p !== path)); }
  readonly api = new PluginApi(this);
  toast(text: string, error = false) { this.bus.emit('toast', { text, error }); }
}
