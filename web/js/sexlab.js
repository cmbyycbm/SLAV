// SexLab/SLAL/FNIS animation registry + stage player.
import * as THREE from 'three';
import { vfs, norm } from './vfs.js';
import { loadHKX, Actor, HUMAN } from './actor.js';
import { creatureInfo, CREATURE_FOLDERS } from './creatures.js';

const FNIS_TYPES = /^(b|s|\+|so|fu|fuo|o|ofa|pa|km|aa|ch|sg|bh|md|rd|dd|ac)$/i;

export async function scanAnimations(log = () => { }) {
  log('Scanning FNIS lists…');
  const lists = await vfs.listLoose('meshes/actors', 'FNIS_*List.txt', 1);
  const fnis = new Map();
  await Promise.all(lists.map(async lp => {
    const txt = await vfs.text(lp); if (!txt) return;
    const seg = lp.toLowerCase().split('/'), dir = lp.slice(0, lp.lastIndexOf('/')), pack = dir.split('/').pop();
    const folder = /^(dlc01|dlc02|ambient)$/.test(seg[2]) ? seg[2] + '/' + seg[3] : seg[2];
    for (const line of txt.split(/\r?\n/)) {
      const t = line.trim().split(/\s+/); if (!t[0] || !FNIS_TYPES.test(t[0])) continue;
      let i = 1; while (t[i] && t[i].startsWith('-')) i++;
      const ev = t[i], file = t[i + 1]; if (!ev || !file || !/\.hkx$/i.test(file)) continue;
      fnis.set(ev.toLowerCase(), { id: ev, path: norm(dir + '/' + file), folder, pack, objects: t.slice(i + 2).filter(x => x && !x.startsWith("'")) });
    }
  }));
  log(`FNIS: ${fnis.size} animation events. Reading SLAL packs…`);
  // SexLab's built-in scenes keep their alignment (forward/side/up/rotate per stage), names and tags in Papyrus source
  const OFF = new Map(), META = new Map();
  const pscs = [...(await vfs.modFind('scripts', '*animationdefaults.psc').catch(() => [])), ...[...vfs.loose].filter(k => /animationdefaults\.psc$/.test(k))];
  for (const p of pscs) parseDefaults(await vfs.text(p) || '', OFF, META);
  const scenes = [], used = new Set();
  const find = id => fnis.get(id.toLowerCase());
  const jsons = await vfs.listLoose('SLAnims/json', '*.json', 0);
  for (const jp of jsons) {
    let J; try { J = JSON.parse(await vfs.text(jp)); } catch { continue; }
    const pack = jp.split('/').pop().replace(/\.json$/i, '');
    for (const a of J.animations || []) {
      const actors = (a.actors || []).map(ac => ({
        type: /creature/i.test(ac.type) ? 'Creature' : ac.type, race: ac.race || ac.creature_race || a.creature_race || '',
        stages: (ac.stages || []).map(s => { const f = find(s.id); if (f) used.add(f.id.toLowerCase()); return { ...s, ...(f || {}), id: s.id, off: [+s.forward || 0, +s.side || 0, +s.up || 0, +s.rotate || 0] }; }),
      }));
      if (!actors.length) continue;
      scenes.push(mkScene(a.id, a.name || a.id, pack, a.tags, actors, 'SLAL', a.sound));
    }
  }
  // leftover FNIS events -> group by <base>_A<n>_S<m>
  const groups = new Map();
  for (const [k, f] of fnis) {
    if (used.has(k)) continue;
    const m = f.id.match(/^(.*?)_?A(\d+)_S(\d+)$/i);
    const base = m ? m[1] : f.id, a = m ? +m[2] : 1, s = m ? +m[3] : 1;
    const key = f.pack + '|' + base.toLowerCase(); if (!groups.has(key)) groups.set(key, { base, pack: f.pack, actors: [] });
    const g = groups.get(key); (g.actors[a - 1] ||= { stages: [] }).stages[s - 1] = { ...f, off: OFF.get(k) };
  }
  for (const g of groups.values()) {
    const actors = g.actors.filter(Boolean).map(ac => { const st = ac.stages.filter(Boolean); const cre = st[0] && st[0].folder !== 'character';
      return { type: cre ? 'Creature' : '', race: cre ? st[0].folder : '', stages: st }; });
    if (!actors.length) continue;
    actors.forEach((ac, i) => { if (!ac.type) ac.type = actors.length === 1 ? 'Female' : (i === 0 ? 'Female' : 'Male'); });
    const solo = actors.length === 1 && actors[0].stages.length === 1;
    const M = META.get(g.base.toLowerCase());
    scenes.push(mkScene(g.base, M?.name || g.base, g.pack, M?.tags ?? (solo ? 'Pose' : ''), actors, 'FNIS'));
  }
  // vanilla character animations from the archives (single actor)
  for (const k of vfs.index.keys()) {
    const m = k.match(/^meshes\/actors\/character\/animations\/(.*\/)?([^/]+)\.hkx$/); if (!m || /behavior|skeleton/.test(k)) continue;
    scenes.push(mkScene(m[2], m[2], 'Vanilla' + (m[1] ? ' ' + m[1].replace(/\/$/, '') : ''), 'Vanilla', [{ type: 'Female', stages: [{ id: m[2], path: k, folder: 'character', objects: [] }] }], 'Vanilla'));
  }
  // the game's own creature animations
  const CF = new Set(CREATURE_FOLDERS);
  for (const k of vfs.index.keys()) {
    const m = k.match(/^meshes\/actors\/(.+?)\/animations[^/]*\/(?:.*\/)?([^/]+)\.hkx$/); if (!m || !CF.has(m[1]) || /behavior|skeleton/.test(m[2])) continue;
    const who = m[1].split('/').pop(); scenes.push(mkScene(m[1] + '/' + m[2], who + ' ' + m[2], 'Vanilla ' + who, 'Vanilla', [{ type: 'Creature', stages: [{ id: m[2], path: k, folder: m[1], objects: [] }] }], 'Vanilla'));
  }
  log(`Registry: ${scenes.length} scenes`);
  // drop scenes whose animation files aren't installed (e.g. FNIS lists naming files that were never shipped)
  const has = p => !p || vfs.index.has(p) || vfs.loose.has(p);
  const ok = scenes.filter(s => s.actors.every(a => a.stages.every(st => has(st.path))));
  if (ok.length < scenes.length) log(`Hid ${scenes.length - ok.length} scenes with missing files`);
  return { scenes: ok, fnis, hidden: scenes.length - ok.length };
}
// sslAnimationDefaults.psc: Base.AddPositionStage(aN, "Event", forward, side, up, rotate, ...) with positional or named args
function parseDefaults(txt, OFF, META) {
  for (const fn of txt.split(/\n\s*function\s+/i)) {
    const name = fn.match(/Base\.Name\s*=\s*"([^"]+)"/)?.[1], tags = fn.match(/Base\.SetTags\("([^"]*)"\)/)?.[1]; let base = null;
    for (const m of fn.matchAll(/AddPositionStage\(\s*\w+\s*,\s*"([^"]+)"\s*(?:,([^)\n]*))?\)/g)) {
      const o = [0, 0, 0, 0]; let pi = 0;
      for (const a of (m[2] || '').split(',').map(x => x.trim()).filter(Boolean)) {
        const kv = a.match(/^(\w+)\s*=\s*(.+)$/);
        if (kv) { const i = { forward: 0, side: 1, up: 2, rotate: 3 }[kv[1].toLowerCase()]; if (i != null) o[i] = parseFloat(kv[2]) || 0; }
        else { if (pi < 4) o[pi] = parseFloat(a) || 0; pi++; }
      }
      OFF.set(m[1].toLowerCase(), o); base ||= m[1].replace(/_?A\d+_S\d+$/i, '');
    }
    if (base && name) META.set(base.toLowerCase(), { name, tags });
  }
}
function mkScene(id, name, pack, tags, actors, source, sound) {
  const tagList = (tags || '').split(',').map(s => s.trim()).filter(Boolean);
  const creature = actors.some(a => a.type === 'Creature');
  return { id, name, pack, tags: tagList, actors, source, sound, creature, stageCount: Math.max(...actors.map(a => a.stages.length)),
    search: (id + ' ' + name + ' ' + pack + ' ' + tagList.join(' ')).toLowerCase() };
}

// ---- creature skeleton / mesh resolution ----
const RACE_HINT = { dogs: 'dog', canines: 'wolf', wolves: 'wolf', foxes: 'fox', chaurushunters: 'flyer', vampirelords: 'vampirelord', werewolves: 'werewolf', bears: 'bear', horses: 'horse', spiders: 'frostbitespider', largespiders: 'frostbitespider' };
export async function resolveCreature(folder, race = '') {
  folder = folder.toLowerCase(); const hint = (RACE_HINT[race.toLowerCase()] || race.toLowerCase().replace(/s$/, '')).slice(0, 5);
  const pre = `meshes/actors/${folder}/`;
  const all = await vfs.list(pre, /\.(hkx|nif)$/);
  const skels = all.filter(p => /character ?assets[^/]*\/skeleton\w*\.hkx$/.test(p));
  const info = creatureInfo(folder, race);
  const skel = (info?.dir && skels.find(p => p.includes(`/${info.dir}/`))) || skels.find(p => hint && p.includes(hint)) || skels[0];
  // only rigged-looking meshes: "static"/"test" leftovers in the game files have no skin and never animate
  const nifs = all.filter(p => p.endsWith('.nif') && !/skeleton|1stperson|animations\/|_lod|gore|\/fx|projectile|eyes|blood|decal|static|\/test|hide\.nif|head(?!less)/.test(p) && /character ?assets/.test(p));
  return { skel, nifs, skelNif: skel && skel.replace(/skeleton\w*\.hkx$/, 'skeleton.nif') };
}
export function guessCreatureMesh(nifs, race, folder) {
  const h = (RACE_HINT[race.toLowerCase()] || race.toLowerCase().replace(/s$/, '') || folder).slice(0, 4);
  const score = p => (p.includes(h) ? 10 : 0) + (p.includes(folder) ? 2 : 0) - p.split('/').length * 0.5 - (/armor|saddle|mane|tail|horn|fur/.test(p) ? 3 : 0) - (/_0\.nif$/.test(p) ? 1 : 0);
  return [...nifs].sort((a, b) => score(b) - score(a))[0];
}

// ---- stage player ----
export const TIMERS = [15, 12, 12, 10, 8];
export class Player {
  constructor(app) { this.app = app; this.scene = null; this.stage = 0; this.time = 0; this.stageTime = 0; this.speed = 1; this.playing = true; this.mode = 'loop'; this.timers = [...TIMERS]; this.clips = []; this.onChange = () => { }; }
  // scene loads run one at a time; a newer click supersedes queued/running older ones
  async setScene(sc, log = () => { }) {
    const tok = this._sceneTok = {}, prev = this._busy; let done; this._busy = new Promise(r => done = r);
    try { await prev; if (this._sceneTok === tok) await this._setScene(sc, log, tok); } finally { done(); }
  }
  async _setScene(sc, log, tok) {
    const stale = () => this._sceneTok !== tok;
    this.scene = sc; this.stage = 0; this.time = this.stageTime = 0;
    const app = this.app;
    // ensure actors match positions
    for (let i = 0; i < sc.actors.length; i++) {
      const spec = sc.actors[i]; let a = app.actors[i];
      const want = spec.type === 'Creature' ? 'Creature' : 'Human';
      const cfolder = spec.stages[0]?.folder;
      const sex = app.prefs.sex !== 'Auto' ? app.prefs.sex : spec.type === 'Male' ? 'Male' : 'Female';
      if (a && (a.kind !== want || (want === 'Creature' && (a.creatureFolder !== cfolder || creatureInfo(a.creatureFolder, a.race) !== creatureInfo(cfolder, spec.race))) || (want === 'Human' && a.sex !== sex && !a.userSex && (app.prefs.sex !== 'Auto' || spec.type === 'Male' || spec.type === 'Female') && sc.source !== 'Vanilla'))) { app.removeActor(a); a = null; }
      if (!a) { log(`Loading actor ${i + 1}…`); a = await app.createActor(want === 'Human' ? { kind: 'Human', sex, race: app.prefs.race?.[sex] } : { kind: 'Creature', folder: cfolder, race: spec.race }, i); }
      if (stale()) return;
    }
    while (app.actors.length > sc.actors.length) app.removeActor(app.actors[app.actors.length - 1]);
    for (const a of app.actors) if (!a.keepOffset) { Object.assign(a.offset, { x: 0, y: 0, z: 0, rot: 0 }); a.poseOffsets.clear(); }
    log('Loading animation clips…');
    const clips = await Promise.all(sc.actors.map(ac => Promise.all(ac.stages.map(s => s.path ? loadHKX(s.path).then(h => h.anims[0]).catch(e => (console.warn(e), null)) : null))));
    if (stale()) return; this.clips = clips;
    this.missing = sc.actors.flatMap((ac, k) => ac.stages.filter((s, j) => s.path && !clips[k][j]).map(s => s.path.split('/').pop()));
    if (this.missing.length) app.ui.status?.('⚠ Missing/unreadable: ' + this.missing.slice(0, 3).join(', ') + (this.missing.length > 3 ? '…' : ''));
    this.loadProfile();
    await this.setStage(0);
    this.onChange();
  }
  loadProfile() { // SexLab AnimationProfile_1.json per-actor/stage offsets [forward, side, up, rotate]
    const P = this.app.profile, sc = this.scene; this.offsets = null; if (!P || !sc) return;
    const key = Object.keys(P).find(k => k === sc.id.toLowerCase() || k.endsWith('_' + sc.id.toLowerCase()) || k.replace(/^[a-z]+_/, '') === sc.id.toLowerCase());
    if (key) this.offsets = sc.actors.map((_, i) => P[key][`global.${i}`] || null);
  }
  async setStage(i) {
    const sc = this.scene; if (!sc) return;
    this.stage = THREE.MathUtils.clamp(i, 0, sc.stageCount - 1); this.stageTime = 0; this.time = 0;
    const app = this.app;
    for (let k = 0; k < app.actors.length; k++) {
      const a = app.actors[k], st = sc.actors[k]?.stages[Math.min(this.stage, sc.actors[k].stages.length - 1)];
      a.clip = this.clips[k]?.[Math.min(this.stage, this.clips[k].length - 1)];
      const o = this.offsets?.[k], adj = o ? o.slice(this.stage * 4, this.stage * 4 + 4).map(Number) : [0, 0, 0, 0]; // profile = user adjustments on top of the scene's own offsets
      a.animOffset = (st?.off || [0, 0, 0, 0]).map((v, j) => v + (adj[j] || 0));
      if (app.furniture) { a.animOffset[2] += app.furnitureUp;
        const bo = app.bedOffsets?.[sc.id.toLowerCase() + '.bedoffset'] || app.bedOffsets?.[sc.id.toLowerCase() + '.furnitureoffset'];
        if (bo) for (let j = 0; j < 4; j++) a.animOffset[j] += +bo[j] || 0; }
      a.stageInfo = st;
      await app.setAnimObjects(a, st?.objects || []);
      if (app.autoExpr !== false && a.kind === 'Human' && !a.exprLocked && sc.source !== 'Vanilla') {
        const rough = sc.tags.some(t => /aggress|rough|forced/i.test(t)), q = (this.stage + 1) / sc.stageCount;
        const base = EXPRESSIONS[q < 0.4 ? (rough && this.stage === 0 ? 'Afraid' : 'Happy') : (rough && k === 0 ? 'Pained' : q > 0.8 ? 'Ecstatic' : 'Pleasure')];
        const e = {}; for (const [n, v] of Object.entries(base)) e[n] = v * (0.6 + 0.4 * q); a.exprPreset = 'Auto'; a.setExpression(e);
      }
      if (st?.open_mouth) a.setExpression({ ...a.expr, Aah: 0.8, BigAah: 0.4 });
    }
    app.physics?.settle(); this.onChange();
  }
  togglePlay() { if (!this.playing && this.mode === 'once' && this.time >= this.duration() - 0.01) this.time = 0; this.playing = !this.playing; this.onChange(); }
  next() { if (this.scene) this.setStage((this.stage + 1) % this.scene.stageCount); }
  prev() { if (this.scene) this.setStage((this.stage - 1 + this.scene.stageCount) % this.scene.stageCount); }
  duration() { return Math.max(0.0001, ...this.app.actors.map(a => a.clip ? a.clip.duration : 0)); }
  update(dt) {
    if (this.playing) { this.time += dt * this.speed; this.stageTime += dt * this.speed; }
    if (this.scene && this.playing && this.mode === 'auto' && this.stageTime > (this.timers[this.stage] ?? this.timers[this.timers.length - 1])) {
      if (this.stage < this.scene.stageCount - 1) this.setStage(this.stage + 1); else this.setStage(0);
    }
    if (this.mode === 'once') { const d = this.duration(); if (this.time >= d) { this.time = d - 1e-4; if (this.playing) { this.playing = false; this.onChange(); } } }
    for (const a of this.app.actors) { a.placeRoot(); a.applyClip(a.clip, this.time); }
  }
}

// ---- expression presets (name -> {morph: weight}); edit freely ----
export const EXPRESSIONS = {
  None: {},
  Neutral: { MoodNeutral: 0.5 },
  Happy: { MoodHappy: 0.8, BrowUpLeft: 0.2, BrowUpRight: 0.2, Eh: 0.2 },
  Pleasure: { MoodHappy: 0.4, BlinkLeft: 0.55, BlinkRight: 0.55, BrowUpLeft: 0.5, BrowUpRight: 0.5, Aah: 0.45, LookUp: 0.3 },
  Ecstatic: { MoodSurprise: 0.4, BlinkLeft: 0.7, BlinkRight: 0.7, BrowUpLeft: 0.8, BrowUpRight: 0.8, BigAah: 0.6, LookUp: 0.6 },
  Shy: { MoodSad: 0.3, LookDown: 0.6, LookLeft: 0.3, BrowInLeft: 0.4, BrowInRight: 0.4, BMP: 0.3 },
  Pained: { MoodFear: 0.5, SquintLeft: 0.7, SquintRight: 0.7, BrowInLeft: 0.8, BrowInRight: 0.8, Eee: 0.5 },
  Angry: { MoodAnger: 0.9, BrowDownLeft: 0.7, BrowDownRight: 0.7, DST: 0.3 },
  Afraid: { MoodFear: 0.9, BrowUpLeft: 0.6, BrowUpRight: 0.6, Oh: 0.4 },
  Sad: { MoodSad: 0.9, BrowInLeft: 0.6, BrowInRight: 0.6, LookDown: 0.3 },
  Surprised: { MoodSurprise: 1, BrowUpLeft: 1, BrowUpRight: 1, Oh: 0.6 },
  Smirk: { MoodHappy: 0.5, SquintLeft: 0.3, BrowDownRight: 0.3, Eh: 0.15 },
  Sleepy: { BlinkLeft: 0.85, BlinkRight: 0.85, MoodNeutral: 0.6 },
};
