// UI: animation browser (left), inspector (right, icon tabs), playback bar (bottom), tools (top). Plain DOM, no framework.
// Customizable: panels can be hidden/resized, sections collapsed or hidden (right-click a section header), scale + accent colour (⚙ tab).
import * as THREE from 'three';
import { vfs } from './vfs.js';
import { HUMAN, SOFT, SKIN, MODIFIERS, PHONEMES, MOODS, BONE_SLIDERS } from './actor.js';
// RaceMenu face sliders: [group, [[label, positive morph, negative morph]], type-morph prefix]
const SCULPT = [['👃 Nose', [['↕', 'NoseUp', 'NoseDown'], ['Length', 'NoseLong', 'NoseShort']], 'NoseType'],
  ['🤨 Brow', [['↕', 'BrowUp', 'BrowDown'], ['Width', 'BrowOut', 'BrowIn'], ['Depth', 'BrowForward', 'BrowBack']]],
  ['👁 Eyes', [['↕', 'EyesMoveUp', 'EyesMoveDown'], ['Width', 'EyesMoveOut', 'EyesMoveIn'], ['Depth', 'EyesForward', 'EyesBack']], 'EyesType'],
  ['😊 Cheeks', [['↕', 'CheeksUp', 'CheeksDown'], ['Width', 'CheeksOut', 'CheeksIn']]],
  ['👄 Lips', [['↕', 'LipMoveUp', 'LipMoveDown'], ['Depth', 'LipMoveOut', 'LipMoveIn']], 'LipType'],
  ['🦴 Jaw', [['↕', 'JawUp', 'JawDown'], ['Width', 'JawWide', 'JawNarrow'], ['Depth', 'JawForward', 'JawBack'], ['Bite', 'Overbite', 'Underbite']]],
  ['🔻 Chin', [['↕', 'ChinMoveUp', 'ChinMoveDown'], ['Width', 'ChinWide', 'ChinThin']]]];
import { EXPRESSIONS, TIMERS } from './sexlab.js';
import { ENVS } from './scene.js';
import { PHYS, PHYS_GLOBAL } from './physics.js';
import { CAM } from './camera.js';
import { sliderSets, presets } from './bodyslide.js';
import { ADDONS, slotFor } from './addons.js';
import { RACES } from './races.js';
import { AO, saveAO } from './ao.js';

export function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) { if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'class') e.className = v; else if (k === 'style') e.style.cssText = v; else if (v !== undefined && v !== null && v !== false) { if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v); } }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
}
// ---- UI preferences ----
const UIP = { left: true, right: true, bottom: true, leftW: 300, rightW: 350, scale: 1, accent: '#d9a441', hide: {}, open: {}, ...JSON.parse(localStorage.sv_ui || '{}') };
const saveUIP = () => localStorage.sv_ui = JSON.stringify(UIP);
UIP.names ||= {}; for (const k in UIP.hide) if (k.startsWith('set.')) delete UIP.hide[k]; // settings sections can't stay hidden (they hold the restore list)
const KNOWN = new Map(); // section key -> label (for the ⚙ list)

// ---- widgets ----
const fmt = v => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2));
function slider(label, min, max, step, val, on, opt = {}) {
  const vs = h('span', { class: 'val' }, fmt(val));
  const r = h('input', { type: 'range', min, max, step, value: val, oninput: e => { const v = +e.target.value; vs.textContent = fmt(v); on(v); }, ondblclick: () => { if (opt.def !== undefined) { r.value = opt.def; vs.textContent = fmt(opt.def); on(opt.def); } } });
  return h('div', { class: 'row', title: (opt.title || label) + (opt.def !== undefined ? ' · double-click resets' : '') }, h('label', { class: opt.icon ? 'ic' : '' }, label), r, vs);
}
const select = (label, opts, val, on) => h('div', { class: 'row' }, label ? h('label', {}, label) : null,
  h('select', { onchange: e => on(e.target.value) }, opts.map(o => { const [v, t] = Array.isArray(o) ? o : [o, o]; return h('option', { value: v, selected: v === val }, t); })));
const toggle = (label, val, on, title) => { const b = h('button', { class: 'tog' + (val ? ' on' : ''), title: title || label, onclick: () => { val = !val; b.classList.toggle('on', val); on(val); } }, label); return b; };
const seg = (opts, val, on) => { const w = h('div', { class: 'seg' }); const draw = () => w.replaceChildren(...opts.map(([v, t, tip]) => h('button', { class: v === val ? 'on' : '', title: tip || t, onclick: () => { val = v; draw(); on(v); } }, t))); draw(); w.set = v => { if (v !== val) { val = v; draw(); } }; return w; };
const tools = (...b) => h('div', { class: 'tools' }, ...b);
const ib = (icon, tip, on, cls = '') => h('button', { class: 'icon ' + cls, title: tip, onclick: on }, icon);
function section(key, title, open, ...kids) {
  KNOWN.set(key, title); if (UIP.names[key] !== title) { UIP.names[key] = title; saveUIP(); }
  if (UIP.hide[key] && !key.startsWith('set.')) return null;
  const d = h('details', { open: UIP.open[key] ?? open, ontoggle: () => { UIP.open[key] = d.open; saveUIP(); } },
    h('summary', { title: key.startsWith('set.') ? '' : 'Right-click twice to hide (restore in ⚙ › Interface › Sections)', oncontextmenu: e => { e.preventDefault(); if (key.startsWith('set.')) return; const s = e.currentTarget;
      if (!s.dataset.arm) { s.dataset.arm = 1; s.dataset.t = s.textContent; s.textContent = '✕ Right-click again to hide'; setTimeout(() => { if (s.isConnected) { delete s.dataset.arm; s.textContent = s.dataset.t; } }, 1800); return; }
      UIP.hide[key] = true; saveUIP(); d.remove(); } }, title), h('div', {}, ...kids));
  return d;
}
// readable names instead of paths
const modName = m => m.replace(/^\d+\w?\)\s*/, '').replace(/-\d+(-\d+)*$/, '').replace(/\s\d+(\.\d+)+.*$/, '').trim();
export function pretty(p) {
  if (!p) return '—'; const mod = p.match(/^mods\/([^/]+)\//)?.[1];
  let f = p.split('/').pop().replace(/\.(nif|dds|hkx|osp)$/i, '').replace(/_[01]$/, '');
  f = f.replace(/(female|male|body|hands|feet|head|tail|hair|eyes|argonian|khajiit|genitals|horns|hairline|vag|bodymann)/gi, ' $1 ').replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\s+/g, ' ').trim();
  f = f.replace(/\b\w/g, c => c.toUpperCase());
  return (mod ? modName(mod) + ' · ' : '') + f;
}
function picker(getList, onPick, placeholder = '🔍', name = pretty) {
  const out = h('div', { class: 'pick', style: 'display:none' });
  const inp = h('input', { type: 'text', placeholder, class: 'find', oninput: async () => {
    const q = inp.value.toLowerCase().split(/\s+/).filter(Boolean); const list = await getList();
    const res = list.filter(p => { const s = (p + ' ' + name(p)).toLowerCase(); return q.every(w => s.includes(w)); }).slice(0, 200);
    out.replaceChildren(...res.map(p => h('div', { title: p, onclick: () => { onPick(p); out.style.display = 'none'; } }, name(p)))); out.style.display = res.length ? '' : 'none';
  }, onfocus: e => e.target.dispatchEvent(new Event('input')) });
  return h('div', { class: 'picker' }, inp, out);
}
const HAIR_TONES = ['#141110', '#3a2618', '#6e4a2e', '#a0522d', '#8e3b22', '#c9a46a', '#e8dcc0', '#9a9a9a'];
const SKIN_TONES = ['#fff6f0', '#f6e6da', '#efd3bb', '#ddb391', '#bb8b63', '#8f6044', '#5e3d2b', '#9fb07c', '#8f969e', '#c8d8f0'];
const EXPR_ICON = { None: '😶', Neutral: '🙂', Happy: '😊', Pleasure: '😌', Ecstatic: '🤩', Shy: '😳', Pained: '😣', Angry: '😠', Afraid: '😨', Sad: '😢', Surprised: '😮', Smirk: '😏', Sleepy: '😴' };
const ENV_ICON = { 'Tavern (Bannered Mare)': '🍺', 'Tavern (Sleeping Giant Inn)': '🛏', 'Studio (bright)': '💡', 'Dungeon (open hall)': '🏰', 'Void': '⬛' };
const TABS = [['Actors', '👥'], ['Wardrobe', '👕'], ['Scene', '🏛'], ['Packs', '📦'], ['Settings', '⚙']];
export const TOUCH = matchMedia('(pointer: coarse)').matches, narrow = () => innerWidth < 820 || innerHeight < 480;
const raceColor = a => a.kind === 'Creature' ? '#7a6a5a' : RACES[a.race]?.color || '#888';

export class UI {
  constructor(app) {
    this.app = app; this.tab = localStorage.sv_tab || 'Actors'; this.cur = null; this.favs = new Set(JSON.parse(localStorage.sv_favs || '[]'));
    const sf = JSON.parse(localStorage.sv_filter || '{}');
    this.filter = { q: '', pack: '', n: '', type: '', src: '', sort: 'name', fav: false, ...sf, tags: new Set(sf.tags || []) };
    const root = this.root = document.getElementById('app');
    this.top = h('div', { id: 'top' }); this.left = h('div', { id: 'left' }); this.right = h('div', { id: 'right' }); this.bottom = h('div', { id: 'bottom' });
    this.vp = h('div', { id: 'viewport' }, this.infoEl = h('div', { id: 'info' }), this.statusEl = h('div', { id: 'status' }), this.loadEl = h('div', { id: 'loading' }, h('div', {}, '…')), this.helpEl = h('div', { id: 'help' }));
    root.append(this.top, this.left, this.vp, this.right, this.bottom);
    this.left.append(h('div', { class: 'grip r', onpointerdown: e => this.drag(e, 'leftW', 1) })); this.right.append(h('div', { class: 'grip l', onpointerdown: e => this.drag(e, 'rightW', -1) }));
    if (narrow()) { UIP.left = UIP.right = false; UIP.bottom = true; }
    this.buildTop(); this.buildLeft(); this.buildBottom(); this.buildRight(); this.applyLayout(); addEventListener('resize', () => this.applyLayout());
    this.helpEl.innerHTML = TOUCH ? `<b>👆 Touch</b><br>One finger: turn around the actor<br>Two fingers: move · pinch: zoom<br>Tap: select · double-tap an actor: focus<br><b>✋</b> pull · <b>🦴</b> pose · <b>📌</b> pin` : `<b>🎥</b> <kbd>W A S D</kbd> move · <kbd>Q</kbd>/<kbd>E</kbd> down/up · <kbd>Shift</kbd> fast<br>RMB look · MMB pan · wheel dolly · Alt+LMB orbit · <kbd>F</kbd> focus<br><b>🛠</b> <kbd>1</kbd>–<kbd>5</kbd> tools · <kbd>T</kbd> move <kbd>R</kbd> rotate <kbd>Y</kbd> local/world<br>Double-click floor: move stage<br><b>▶</b> <kbd>Space</kbd> play · <kbd>←</kbd>/<kbd>→</kbd> stage · <kbd>P</kbd> screenshot · <kbd>Tab</kbd> hide UI`;
    addEventListener('keydown', e => {
      const ae = document.activeElement;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && /KeyZ|KeyY/.test(e.code) && !(ae?.tagName === 'INPUT' && /text|search/.test(ae.type)) && ae?.tagName !== 'TEXTAREA') {
        e.preventDefault(); if (e.code === 'KeyY' || e.shiftKey) app.redo(); else app.undo(); return; } if (/SELECT|TEXTAREA/.test(ae?.tagName) || (ae?.tagName === 'INPUT' && !/range|checkbox|color/.test(ae.type)) || e.ctrlKey || e.altKey || e.metaKey) return;
      if (/INPUT|BUTTON/.test(ae?.tagName) && /Space|Arrow/.test(e.code)) { ae.blur(); e.preventDefault(); } // hotkeys win over a focused slider/button
      const p = app.player;
      if (e.code === 'Space') { p.togglePlay(); this.refreshPlayback(); e.preventDefault(); }
      if (e.code === 'Tab') { e.preventDefault(); const on = !(UIP.left || UIP.right || UIP.bottom); UIP.left = UIP.right = UIP.bottom = on; this.applyLayout(); }
      if (e.code === 'ArrowRight') p.next(); if (e.code === 'ArrowLeft') p.prev();
      if (e.code === 'KeyF') app.focus(this.cur?.root ? this.cur : null);
      if (e.code === 'KeyP') app.screenshot(); if (e.code === 'KeyH') this.toggleHelp();
      const T = ['select', 'pose', 'drag', 'pin', 'push']; const d = +e.key; if (d >= 1 && d <= 5) this.setTool(T[d - 1]);
    });
  }
  applyLayout() {
    const s = document.documentElement.style; s.setProperty('--acc', UIP.accent); s.setProperty('--fs', 13 * UIP.scale + 'px');
    s.setProperty('--lw', UIP.left ? UIP.leftW + 'px' : '0px'); s.setProperty('--rw', UIP.right ? UIP.rightW + 'px' : '0px'); s.setProperty('--bh', UIP.bottom ? 'auto' : '0px');
    this.left.style.display = UIP.left ? '' : 'none'; this.right.style.display = UIP.right ? '' : 'none'; this.bottom.style.display = UIP.bottom ? '' : 'none';
    for (const [k, b] of Object.entries(this.panelBtns || {})) b.classList.toggle('on', UIP[k]); saveUIP();
    this.root.classList.toggle('phone', narrow()); this.root.classList.toggle('touch', TOUCH);
  }
  // on a phone the list and the inspector are sheets over the scene: only one is open at a time
  togglePanel(k) { UIP[k] = !UIP[k]; if (narrow() && UIP[k] && k !== 'bottom') UIP[k === 'left' ? 'right' : 'left'] = false; this.applyLayout(); }
  // Android back button: closes help or an open sheet, true when something was closed
  closePanels() { if (this.helpEl.style.display === 'block') { this.toggleHelp(); return true; } if (!narrow() || !(UIP.left || UIP.right)) return false; UIP.left = UIP.right = false; this.applyLayout(); return true; }
  drag(e, key, dir) { e.preventDefault(); const x0 = e.clientX, w0 = UIP[key];
    const mv = ev => { UIP[key] = Math.max(220, Math.min(700, w0 + (ev.clientX - x0) * dir)); this.applyLayout(); };
    const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); }; addEventListener('pointermove', mv); addEventListener('pointerup', up); }
  loading(m) { this.loadEl.style.display = m ? '' : 'none'; if (m) this.loadEl.firstChild.textContent = m; }
  status(m) { this.statusEl.textContent = m; clearTimeout(this._st); this._st = setTimeout(() => this.statusEl.textContent = '', 4000); }
  toggleHelp() { this.helpEl.style.display = this.helpEl.style.display === 'block' ? 'none' : 'block'; }

  // ---------- top toolbar (icons, tooltips) ----------
  buildTop() {
    const app = this.app; this.toolBtns = {};
    const tool = (id, icon, tip) => this.toolBtns[id] = ib(icon, tip, () => this.setTool(id), 'tool');
    const pb = (k, icon, tip) => (this.panelBtns ||= {})[k] = ib(icon, tip, () => this.togglePanel(k), 'tool pnl');
    this.top.append(h('span', { class: 'brand' }, '◆ SkyViewer'),
      tool('select', '⬚', 'Select & move (1)'), tool('pose', '🦴', 'Pose bones (2)'), tool('drag', '✋', 'Pull body parts (3)'), tool('pin', '📌', 'Pin bones (4)'), tool('push', '◉', 'Push flesh (5)'),
      this.toolOpt = h('span', { class: 'topt' }), h('div', { class: 'sep' }),
      this.undoBtn = ib('↶', 'Undo (Ctrl+Z)', () => app.undo()), this.redoBtn = ib('↷', 'Redo (Ctrl+Y)', () => app.redo()),
      h('div', { class: 'grow' }),
      pb('left', '◧', 'Animation list'), pb('bottom', '⬓', 'Playback bar'), pb('right', '◨', 'Inspector'), h('div', { class: 'sep' }),
      ib('🎯', 'Focus (F)', () => app.focus(this.cur?.root ? this.cur : null)), ib('📷', 'Screenshot (P)', () => app.screenshot()), ib('?', 'Help (H)', () => this.toggleHelp()));
    this.setTool('select'); this.refreshHistory();
  }
  refreshHistory() { const a = this.app; if (!this.undoBtn) return; this.undoBtn.disabled = !a.undoStack?.length; this.redoBtn.disabled = !a.redoStack?.length;
    this.undoBtn.title = `Undo (Ctrl+Z) · ${a.undoStack?.length || 0} steps`; this.redoBtn.title = `Redo (Ctrl+Y) · ${a.redoStack?.length || 0} steps`; }
  setTool(id) { const I = this.app.interact; I?.setMode(id); for (const [k, b] of Object.entries(this.toolBtns)) b.classList.toggle('on', k === id);
    this.toolOpt.replaceChildren(...(id === 'push' ? [h('input', { type: 'range', min: 2, max: 25, value: I?.pushRadius ?? 6, title: 'Push radius', style: 'width:80px', oninput: e => this.app.interact.pushRadius = +e.target.value })]
      : id === 'pin' ? [ib('⌫', 'Clear pins', () => this.app.interact.clearPins())]
      : id === 'select' ? [seg([['translate', '✥', 'Move (T)'], ['rotate', '⟳', 'Rotate (R)']], I?.tc.mode === 'rotate' ? 'rotate' : 'translate', v => this.app.interact.tc.setMode(v))] : [])); }

  // ---------- left: animation browser ----------
  buildLeft() {
    const f = this.filter, upd = () => this.renderList();
    this.packSel = h('select', { onchange: e => { f.pack = e.target.value; upd(); } });
    this.chips = h('div', { class: 'chips' });
    this.countEl = h('span', { class: 'count' });
    this.listEl = h('div', { class: 'list', onscroll: () => this.renderRows() }, this.listInner = h('div', { style: 'position:relative' }));
    const drawer = h('div', { class: 'drawer', style: 'display:none' }, h('div', { class: 'row' }, this.packSel),
      h('div', { class: 'row' }, seg([['', 'Mods'], ['SLAL', 'SLAL'], ['FNIS', 'FNIS'], ['Vanilla', 'Game']], f.src, v => { f.src = v; upd(); }),
        h('select', { title: 'Sort', onchange: e => { f.sort = e.target.value; upd(); } }, [['name', '↕ A–Z'], ['pack', '↕ Pack'], ['actors', '↕ Actors'], ['stages', '↕ Stages']].map(([v, t]) => h('option', { value: v, selected: v === f.sort || undefined }, t)))),
      this.chips);
    this.left.append(h('div', { class: 'search' },
      h('div', { class: 'row' }, h('input', { type: 'text', class: 'find', placeholder: '🔍 Search', value: f.q, oninput: e => { f.q = e.target.value.toLowerCase(); upd(); } }),
        ib('⋯', 'More filters', e => { drawer.style.display = drawer.style.display ? '' : 'none'; e.currentTarget.classList.toggle('on'); })),
      h('div', { class: 'row' }, seg([['', '∗', 'Any count'], ['1', '👤', 'Solo'], ['2', '👥', 'Two'], ['3', '3', 'Three'], ['5', '4+', 'Four or more']], f.n, v => { f.n = v; upd(); }),
        seg([['', '∗', 'All'], ['h', '🧍', 'Humans only'], ['c', '🐾', 'With creatures']], f.type, v => { f.type = v; upd(); }),
        this.favBtn = ib('★', 'Favorites', () => { f.fav = !f.fav; this.favBtn.classList.toggle('on', f.fav); upd(); }, f.fav ? 'on' : '')),
      drawer), this.listEl, h('div', { class: 'foot' }, this.countEl));
  }
  setRegistry(reg) {
    this.reg = reg; this.onlyGame = reg.scenes.every(s => s.source === 'Vanilla'); const packs = [...new Set(reg.scenes.map(s => s.pack))].sort();
    this.packSel.replaceChildren(h('option', { value: '' }, `📦 All packs (${packs.length})`), ...packs.map(p => h('option', { value: p }, p))); this.packSel.value = packs.includes(this.filter.pack) ? this.filter.pack : (this.filter.pack = '');
    const tc = new Map(); for (const s of reg.scenes) for (const t of s.tags) tc.set(t, (tc.get(t) || 0) + 1);
    const top = [...tc].sort((a, b) => b[1] - a[1]).slice(0, 60).map(x => x[0]);
    this.chips.replaceChildren(...top.map(t => { const c = h('span', { class: 'chip' + (this.filter.tags.has(t) ? ' on' : ''), onclick: () => { this.filter.tags.has(t) ? this.filter.tags.delete(t) : this.filter.tags.add(t); c.classList.toggle('on'); this.renderList(); } }, t); return c; }));
    this.renderList();
  }
  renderList() {
    if (!this.reg) return; const f = this.filter, q = f.q.split(/\s+/).filter(Boolean);
    let L = this.reg.scenes.filter(s => (!f.pack || s.pack === f.pack) && (f.src ? s.source === f.src : this.onlyGame || s.source !== 'Vanilla') && (!f.fav || this.favs.has(s.id))
      && (!f.n || (f.n === '5' ? s.actors.length >= 4 : s.actors.length === +f.n))
      && (!f.type || (f.type === 'h' ? !s.creature : s.creature))
      && q.every(w => s.search.includes(w)) && [...f.tags].every(t => s.tags.includes(t)));
    const k = { name: s => s.name.toLowerCase(), pack: s => s.pack + s.name, actors: s => s.actors.length, stages: s => s.stageCount }[f.sort];
    L.sort((a, b) => { const x = k(a), y = k(b); return x < y ? -1 : x > y ? 1 : 0; });
    localStorage.sv_filter = JSON.stringify({ ...f, tags: [...f.tags] });
    this.filtered = L; this.countEl.textContent = `${L.length} / ${this.reg.scenes.length}`;
    this.listInner.style.height = L.length * 40 + 'px'; this.renderRows();
  }
  renderRows() {
    const L = this.filtered || [], top = this.listEl.scrollTop, n0 = Math.max(0, Math.floor(top / 40) - 5), n1 = Math.min(L.length, n0 + Math.ceil(this.listEl.clientHeight / 40) + 10);
    const cur = this.app.player.scene;
    this.listInner.replaceChildren(...L.slice(n0, n1).map((s, i) => {
      const who = s.actors.map(a => h('span', { class: a.type === 'Male' ? 'm' : a.type === 'Female' ? 'f' : 'c' }, a.type === 'Male' ? '♂' : a.type === 'Female' ? '♀' : '🐾'));
      const fav = h('span', { class: 'fav' + (this.favs.has(s.id) ? ' on' : ''), title: 'Favorite', onclick: e => { e.stopPropagation(); this.favs.has(s.id) ? this.favs.delete(s.id) : this.favs.add(s.id); localStorage.sv_favs = JSON.stringify([...this.favs]); this.renderRows(); } }, '★');
      return h('div', { class: 'item' + (cur === s ? ' sel' : ''), style: `top:${(n0 + i) * 40}px`, onclick: () => this.playScene(s), title: `${s.pack}\n${s.tags.join(', ')}` },
        h('div', { class: 'nm' }, s.name), h('div', { class: 'who' }, ...who, fav),
        h('div', { class: 'meta' }, s.pack), h('div', { class: 'dots', title: s.stageCount + ' stages' }, '•'.repeat(Math.min(8, s.stageCount))));
    }));
  }
  revealCurrent() { const i = (this.filtered || []).indexOf(this.app.player.scene); if (i >= 0) { this.listEl.scrollTop = Math.max(0, i * 40 - this.listEl.clientHeight / 2 + 20); this.renderRows(); } }
  async playScene(s) {
    try { this.loading('▶ ' + s.name); await this.app.player.setScene(s, m => this.loading(m)); }
    catch (e) { console.error(e); this.status('⚠ ' + e.message); }
    this.loading(null); if (narrow()) { UIP.left = false; this.applyLayout(); } this.renderRows(); this.refreshActors(); this.refreshPlayback();
  }

  // ---------- bottom: playback ----------
  buildBottom() {
    const app = this.app, p = new Proxy({}, { get: (_, k) => { const v = app.player[k]; return typeof v === 'function' ? v.bind(app.player) : v; }, set: (_, k, v) => (app.player[k] = v, true) });
    this.playBtn = ib('❚❚', 'Play / pause (Space)', () => { p.togglePlay(); this.refreshPlayback(); }, 'big');
    this.stagesEl = h('div', { class: 'stages' });
    this.timeline = h('input', { id: 'timeline', type: 'range', min: 0, max: 1, step: 0.001, value: 0, oninput: e => { const d = p.duration(); p.time = +e.target.value * d; } });
    this.timeEl = h('span', { class: 'small', style: 'min-width:90px;text-align:right' });
    this.speedVal = h('span', { class: 'small', style: 'width:38px' }, '1.00×');
    this.timerIn = h('input', { type: 'number', min: 1, max: 600, step: 1, style: 'width:54px', title: 'Seconds per stage (auto)', onchange: e => { p.timers[p.stage] = +e.target.value; } });
    this.bottom.append(
      h('div', { class: 'row' }, ib('⏮', 'Previous stage (←)', () => p.prev()), this.playBtn, ib('⏭', 'Next stage (→)', () => p.next()),
        this.stagesEl, h('div', { class: 'sep' }),
        this.modeSeg = seg([['loop', '⟲', 'Loop stage'], ['auto', '⇥', 'Auto-advance stages'], ['once', '→|', 'Play stage once, then pause']], 'loop', v => { p.mode = v; if (v === 'once') p.time = 0; p.playing = true; this.refreshPlayback(); }),
        h('span', { title: 'Stage time (auto)' }, '⏱'), this.timerIn, h('div', { class: 'sep' }),
        h('span', { title: 'Speed' }, '🐢'), this.speedIn = h('input', { type: 'range', min: 0, max: 3, step: 0.05, value: 1, style: 'width:110px', title: 'Speed · double-click resets', oninput: e => { p.speed = +e.target.value; this.speedVal.textContent = p.speed.toFixed(2) + '×'; }, ondblclick: e => { e.target.value = 1; p.speed = 1; this.speedVal.textContent = '1.00×'; } }), h('span', {}, '🐇'), this.speedVal,
        ib('◂', 'Frame back', () => { p.playing = false; p.time = Math.max(0, p.time - 1 / 30); this.refreshPlayback(); }),
        ib('▸', 'Frame forward', () => { p.playing = false; p.time += 1 / 30; this.refreshPlayback(); })),
      h('div', { class: 'row' }, this.timeline, this.timeEl));
  }
  refreshPlayback() {
    const p = this.app.player, sc = p.scene; this.playBtn.textContent = p.playing ? '❚❚' : '▶';
    this.modeSeg.set(p.mode); this.speedIn.value = p.speed; this.speedVal.textContent = p.speed.toFixed(2) + '×';
    this.stagesEl.replaceChildren(...(sc ? Array.from({ length: sc.stageCount }, (_, i) => h('button', { class: i === p.stage ? 'on' : '', onclick: () => p.setStage(i) }, i + 1)) : []));
    this.timerIn.value = p.timers[p.stage] ?? TIMERS[TIMERS.length - 1];
    this.infoEl.innerHTML = sc ? `<b>${sc.name}</b> <span class="small">${sc.pack} · ${p.stage + 1}/${sc.stageCount}</span>` : '';
  }
  tick() {
    const p = this.app.player, d = p.duration(); if (!this._t || performance.now() - this._t > 100) { this._t = performance.now();
      if (document.activeElement !== this.timeline) this.timeline.value = d ? (p.time % d) / d : 0;
      this.timeEl.textContent = `${(p.time % d || 0).toFixed(1)} / ${d.toFixed(1)}s` + (p.mode === 'auto' && p.scene ? ` · ⇥${Math.max(0, (p.timers[p.stage] ?? 8) - p.stageTime).toFixed(0)}` : ''); }
  }

  // ---------- right: inspector ----------
  buildRight() {
    this.tabsEl = h('div', { class: 'tabs' }); this.pane = h('div', { class: 'pane' });
    this.right.append(this.tabsEl, this.pane); this.renderTabs();
  }
  renderTabs() {
    if (!TABS.some(t => t[0] === this.tab)) this.tab = 'Actors'; localStorage.sv_tab = this.tab;
    this.tabsEl.replaceChildren(...TABS.map(([t, i]) => h('button', { class: t === this.tab ? 'on' : '', title: t, onclick: () => { this.tab = t; this.renderTabs(); } }, h('span', { class: 'ti' }, i), h('span', { class: 'tl' }, t))));
    if (!this.app.player) return; // app still constructing
    const st = this.pane.scrollTop; this.pane.replaceChildren(...(this['pane' + this.tab]?.() || []).filter(Boolean)); this.pane.scrollTop = st;
  }
  refreshAll() { this.renderTabs(); this.refreshPlayback(); }
  refreshActors() { if (this.tab === 'Actors' || this.tab === 'Wardrobe') this.renderTabs(); }
  onSelect(o, fromGizmo) {
    if (o && o.root) { this.cur = o; if (fromGizmo) { this.syncOffsets?.(); return; } if (this.tab !== 'Wardrobe') this.tab = 'Actors'; }
    else if (o && o.userData?.light) { this.curLight = o; this.tab = 'Scene'; UIP.open.lights = true; }
    this.renderTabs();
  }
  async nifList() { if (!this._nifs) { const set = new Set([...vfs.index.keys()].filter(k => k.endsWith('.nif') && k.startsWith('meshes/')));
      for (const p of vfs.loose) if (p.endsWith('.nif')) set.add(p); this._nifs = [...set].filter(p => !/_0\.nif$/.test(p)).sort(); } return this._nifs; }
  allNifs() { return this._allNifs ||= Promise.all([this.nifList(), vfs.modFind('meshes', '*.nif').catch(() => [])]).then(([a, b]) => [...a, ...b.filter(p => !/_0\.nif$/.test(p) || !b.includes(p.replace(/_0\.nif$/, '_1.nif')))]); }
  overlayList() { return this._ovl ||= Promise.all([[...vfs.loose, ...vfs.index.keys()].filter(p => p.startsWith('textures/')), vfs.modFind('textures', '*.dds').catch(() => [])])
    .then(([a, b]) => [...new Set([...a, ...b])].filter(p => /overlay|pubic|pubes|bodyhair|body hair|blush|tattoo|warpaint/.test(p) && /\.dds$/.test(p) && !/_(n|s|msn|sk|m|g)\.dds$/.test(p)).sort()); }

  // actor tiles (shared by Actors / Wardrobe)
  actorTiles(withAdd) {
    const app = this.app, A = app.actors; if (!A.includes(this.cur)) this.cur = A[0];
    const tiles = A.map((x, i) => h('div', { class: 'tile' + (x === this.cur ? ' sel' : ''), title: `${i + 1}. ${x.kind === 'Creature' ? x.name : (x.race || '') + ' ' + x.sex}`, onclick: () => { this.cur = x; app.interact.select(x); this.renderTabs(); } },
      h('div', { class: 'av', style: `background:${raceColor(x)}` }, x.kind === 'Creature' ? '🐾' : x.sex === 'Male' ? '♂' : '♀'), h('div', { class: 'n' }, i + 1),
      x === this.cur ? h('div', { class: 'tb' }, i > 0 ? h('span', { title: 'Swap left', onclick: e => { e.stopPropagation(); app.swapActors(i, i - 1); } }, '◂') : null,
        h('span', { title: 'Remove', onclick: e => { e.stopPropagation(); app.removeActor(x); } }, '✕'),
        i < A.length - 1 ? h('span', { title: 'Swap right', onclick: e => { e.stopPropagation(); app.swapActors(i, i + 1); } }, '▸') : null) : null));
    if (withAdd) {
      const folders = ['bear', 'canine', 'chaurus', 'deer', 'draugr', 'falmer', 'frostbitespider', 'giant', 'goat', 'hagraven', 'horker', 'horse', 'mammoth', 'sabrecat', 'skeever', 'spriggan', 'troll', 'vampirelord', 'werewolfbeast', 'dragon', 'dragonpriest', 'atronachflame', 'atronachfrost', 'atronachstorm', 'dwarvenspider', 'dwarvenspherecenturion', 'dwarvensteamcenturion', 'cow'];
      if (this.reg) for (const s of this.reg.scenes) for (const x of s.actors) if (x.type === 'Creature' && x.stages[0]?.folder && !folders.includes(x.stages[0].folder)) folders.push(x.stages[0].folder);
      const P = app.prefs, add = sex => app.createActor({ kind: 'Human', sex, race: P.race?.[sex] });
      tiles.push(h('div', { class: 'tile add', title: 'Add man', onclick: () => add('Male') }, h('div', { class: 'av' }, '+♂')),
        h('div', { class: 'tile add', title: 'Add woman', onclick: () => add('Female') }, h('div', { class: 'av' }, '+♀')),
        h('label', { class: 'tile add', title: 'Add creature' }, h('div', { class: 'av' }, '+🐾'), h('select', { onchange: e => { if (e.target.value) app.createActor({ kind: 'Creature', folder: e.target.value, race: e.target.value }).catch(err => this.status(err.message)); e.target.value = ''; } },
          h('option', { value: '' }, '🐾'), folders.sort().map(c => h('option', { value: c }, c.replace(/^\w/, m => m.toUpperCase()))))));
    }
    return h('div', { class: 'tiles' }, ...tiles);
  }

  paneActors() {
    const app = this.app, out = [this.actorTiles(true)], a = this.cur; if (!a) return out;
    const re = async spec => { this.loading('…'); try { this.cur = await app.replaceActor(a, spec); this.cur.userSex = true; } catch (e) { this.status(e.message); } this.loading(null); this.renderTabs(); };
    out.push(this.looksSection(a));
    if (a.kind === 'Human') {
      out.push(h('div', { class: 'row' }, seg([['Male', '♂', 'Man'], ['Female', '♀', 'Woman']], a.sex, v => re({ kind: 'Human', sex: v, race: a.race })),
        a.race === 'Argonian' && a.sex === 'Male' ? toggle('🦎 Brutish', a.brutish ?? app.prefs.brutish ?? true, v => re({ kind: 'Human', sex: a.sex, race: a.race, brutish: v }), 'Brutish Argonian Male head & horns') : null));
      out.push(h('div', { class: 'races' }, ...Object.entries(RACES).map(([n, r]) => h('button', { class: 'race' + (a.race === n ? ' on' : ''), title: n, onclick: () => re({ kind: 'Human', sex: a.sex, race: n }) },
        h('span', { class: 'dot', style: `background:${r.color}` }), n.replace(' Elf', '-elf')))));
      out.push(h('div', { class: 'swatches', title: 'Skin tone' }, ...SKIN_TONES.map(c => h('span', { class: 'sw' + ('#' + a.skinColor.getHexString() === c ? ' on' : ''), style: `background:${c}`, onclick: () => { a.setSkinColor(c); this.renderTabs(); } })),
        h('input', { type: 'color', value: '#' + a.skinColor.getHexString(), title: 'Custom tone', oninput: e => a.setSkinColor(e.target.value) })));
      const hc = a.hairColor;
      out.push(h('div', { class: 'swatches', title: 'Hair colour' }, h('span', { class: 'swl', title: 'Hair colour' }, '💇'),
        h('span', { class: 'sw' + (!hc ? ' on' : ''), title: 'Mesh default', style: 'background:linear-gradient(135deg,#777 50%,#bbb 50%)', onclick: () => { a.setHairColor(null); this.renderTabs(); } }),
        ...HAIR_TONES.map(c => h('span', { class: 'sw' + (hc === c ? ' on' : ''), style: `background:${c}`, onclick: () => { a.setHairColor(c); this.renderTabs(); } })),
        h('input', { type: 'color', value: hc || '#6e4a2e', title: 'Custom hair colour', oninput: e => a.setHairColor(e.target.value) })));
      out.push(slider('☀', 0.4, 2, 0.01, a.skinGain ?? 1, v => { a.skinGain = v; a.setSkinColor(); }, { def: 1, icon: 1, title: 'Skin brightness' }),
        slider('⚖', 0, 1, 0.01, a.weight, v => { a.weight = v; a.applyMorphs(); }, { def: 1, icon: 1, title: 'Weight' }));
    } else out.push(select('🐾', [['', '(capsules)'], ...(a.creatureNifs || []).map(p => [p, pretty(p)])], a.parts.get('body')?.userData.path || '', async v => { await a.setPart('body', v); app.physics.rebuild(a); }));
    // body: RaceMenu-style proportions (bone scales) + BodySlide/tri sliders
    const names = a.morphNames(), bones = Object.keys(BONE_SLIDERS).filter(n => BONE_SLIDERS[n].some(b => a.byName.has(b)));
    if (names.length || (a.kind === 'Human' && bones.length)) { const kids = [];
      if (bones.length) kids.push(h('div', { class: 'sub' }, '📏 Proportions'), ...bones.map(n => slider(n, 0.5, 1.8, 0.01, a.boneScale[n] ?? 1, v => a.boneScale[n] = v, { def: 1 })));
      if (names.length) { const mf = h('input', { type: 'text', class: 'find', placeholder: `🔍 ${names.length} body sliders`, oninput: () => drawM() }), mlist = h('div', { class: 'morphs' });
        const drawM = () => { const q = mf.value.toLowerCase(); mlist.replaceChildren(...names.filter(n => n.toLowerCase().includes(q)).slice(0, 80).map(n => slider(n, -1, 2, 0.01, a.morphs[n] || 0, v => { a.morphs[n] = v; clearTimeout(this._mt); this._mt = setTimeout(() => a.applyMorphs(), 16); }, { def: 0 }))); };
        drawM(); kids.push(h('div', { class: 'sub' }, '🧬 Body sliders'), mf, mlist); }
      out.push(section('shape', '🧬 Shape', false, ...kids, tools(ib('↺', 'Reset shape', () => { a.morphs = {}; a.boneScale = {}; a.applyMorphs(); this.renderTabs(); })))); }
    // face sculpt (RaceMenu head sliders from …headchargen.tri)
    const cg = a.kind === 'Human' ? a.chargenNames() : new Set();
    if (cg.size) { const c = a.chargen, head = a.parts.get('head'), redo = () => { clearTimeout(this._ct); this._ct = setTimeout(() => a.applyMorphs(head), 16); }, kids = [];
      for (const [grp, pairs, type] of SCULPT) {
        const sl = pairs.filter(([, p, n]) => cg.has(p) || cg.has(n)); const types = type ? [...cg].filter(n => n.startsWith(type)).sort((x, y) => parseInt(x.slice(type.length)) - parseInt(y.slice(type.length))) : [];
        if (!sl.length && !types.length) continue; kids.push(h('div', { class: 'sub' }, grp));
        for (const [lab, p, n] of sl) kids.push(slider(lab, -1, 1, 0.01, (c[p] || 0) - (c[n] || 0), v => { c[p] = Math.max(v, 0); c[n] = Math.max(-v, 0); redo(); }, { def: 0, title: `${grp} ${lab}` }));
        if (types.length) kids.push(select('Shape', [['', '—'], ...types.map(t => [t, '#' + t.slice(type.length)])], types.find(t => c[t]) || '', v => { for (const t of types) delete c[t]; if (v) c[v] = 1; redo(); }));
      }
      out.push(section('sculpt', '🗿 Face shape', false, ...kids, tools(ib('↺', 'Reset face shape', () => { a.chargen = {}; a.applyMorphs(head); this.renderTabs(); })))); }
    // face
    if (a.kind === 'Human') {
      const ex = a.expr || {}, chan = n => slider(n, 0, 1, 0.01, ex[n] || 0, v => a.setExpression({ ...a.expr, [n]: v }), { def: 0 });
      const setP = v => { a.exprPreset = v; a.exprLocked = v !== 'Auto'; if (v !== 'Auto') a.setExpression(EXPRESSIONS[v]); else app.player.setStage(app.player.stage); this.renderTabs(); };
      out.push(section('face', '😊 Face', true,
        h('div', { class: 'emoji' }, h('button', { class: (a.exprPreset || 'Auto') === 'Auto' ? 'on' : '', title: 'Auto (follows the animation)', onclick: () => setP('Auto') }, '🔄'),
          ...Object.keys(EXPRESSIONS).map(k => h('button', { class: a.exprPreset === k ? 'on' : '', title: k, onclick: () => setP(k) }, EXPR_ICON[k] || k.slice(0, 2)))),
        slider('Intensity', 0, 1.5, 0.01, 1, v => { const b = EXPRESSIONS[a.exprPreset] || a.expr; const e = {}; for (const [n, x] of Object.entries(b)) e[n] = x * v; a.exprLocked = true; a.setExpression(e); }, { def: 1 }),
        section('face.moods', 'Moods', false, ...MOODS.map(chan)), section('face.ph', 'Mouth', false, ...PHONEMES.map(chan)), section('face.mod', 'Eyes & brows', false, ...MODIFIERS.map(chan))));
    }
    // placement
    const t = a.offset;
    const tr = [slider('↔', -300, 300, 0.5, t.x, v => t.x = v, { def: 0, icon: 1, title: 'Side' }), slider('↕', -300, 300, 0.5, t.y, v => t.y = v, { def: 0, icon: 1, title: 'Forward' }), slider('⤒', -100, 200, 0.5, t.z, v => t.z = v, { def: 0, icon: 1, title: 'Up' }),
      slider('⟳', -180, 180, 1, t.rot, v => t.rot = v, { def: 0, icon: 1, title: 'Rotation' }), slider('⇲', 0.5, 1.6, 0.01, a.root.scale.x, v => a.root.scale.setScalar(v), { def: 1, icon: 1, title: 'Scale' })];
    this.syncOffsets = () => { const v = [t.x, t.y, t.z, t.rot]; tr.slice(0, 4).forEach((row, i) => { row.querySelector('input').value = v[i]; row.querySelector('.val').textContent = fmt(v[i]); }); };
    out.push(section('place', '✥ Position', false, ...tr, tools(ib('↺', 'Reset position', () => { Object.assign(t, { x: 0, y: 0, z: 0, rot: 0 }); this.renderTabs(); }))));
    out.push(section('pose', '🦴 Pose', false, h('div', { class: 'small' }, 'Pick 🦴 or ✋ in the toolbar, then a body part.'), tools(ib('↺ Pose', 'Reset pose edits', () => a.poseOffsets.clear()), toggle('👁 Visible', a.root.visible, v => a.root.visible = v))));
    return out;
  }

  // saved looks (user/look_<name>.json): body, sliders, race, skin, outfit, add-ons, overlays — applied to the selected actor
  looksSection(a) {
    const app = this.app, list = h('div', { class: 'plist' }), name = h('input', { type: 'text', class: 'grow', placeholder: 'Look name' });
    const draw = () => fetch('/api/userls?pattern=look_*.json').then(r => r.json()).then(L => list.replaceChildren(...[].concat(L).map(f => { const n = f.replace(/^look_|\.json$/g, '');
      return h('div', { class: 'row line', title: 'Apply to the selected actor' }, h('span', { class: 'grow ell', onclick: async () => { this.loading('👤 ' + n);
          try { const look = await (await fetch('/user/' + encodeURIComponent(f), { cache: 'no-store' })).json(); this.cur = await app.applyLook(this.cur || a, look); this.status('✓ ' + n); } catch (e) { this.status('⚠ ' + e.message); }
          this.loading(null); this.renderTabs(); } }, '▶ ' + n),
        ib('✕', 'Delete look', async () => { await fetch('/api/del?name=' + encodeURIComponent(f), { method: 'POST' }); draw(); })); }))).catch(() => { });
    const save = async () => { const n = name.value.trim().replace(/[^\w -]/g, ''); if (!n) { name.focus(); return; }
      await fetch('/api/save?name=' + encodeURIComponent('look_' + n + '.json'), { method: 'POST', body: JSON.stringify(app.lookOf(this.cur || a)) }); name.value = ''; this.status('✓ Look saved'); draw(); };
    name.onkeydown = e => { if (e.key === 'Enter') save(); };
    draw(); return section('looks', '👤 Looks', true, h('div', { class: 'row' }, name, ib('💾', 'Save this actor\'s look (body, sliders, skin, outfit…)', save)), list);
  }

  paneWardrobe() {
    const app = this.app, out = [this.actorTiles(false)], a = this.cur; if (!a) return out;
    const busy = async (msg, f) => { this.loading(msg); try { await f(); app.physics.rebuild(a); } catch (e) { this.status('⚠ ' + e.message); console.warn(e); } this.loading(null); this.renderTabs(); };
    const attached = p => [...a.parts.values(), ...a.items].find(g => g.userData.path === p);
    const toggleP = (p, slot) => busy('…', async () => { const g = attached(p);
      if (g) { if (g.userData.slot === 'item') a.removeItem(g); else await a.setPart(g.userData.slot, a.kind === 'Human' && HUMAN.parts[a.sex][g.userData.slot] || ''); }
      else if (slot === 'item') await a.addItem(p); else await a.setPart(slot === 'auto' ? slotFor(p) : slot, p); });
    const row = (label, title, ...btns) => h('div', { class: 'row line' }, h('span', { class: 'grow ell', title }, label), ...btns);
    // outfit
    out.push(section('outfit', '👕 Outfit', true, ...a.items.filter(g => !g.userData.bodyslide).map(g => row(pretty(g.userData.path), g.userData.path,
      toggle('👁', g.visible, v => { g.visible = v; a.refreshVisibility(); }, 'Show'), ib('✕', 'Remove', () => { a.removeItem(g); this.renderTabs(); }))),
      picker(() => this.nifList().then(L => L.filter(p => /armor|clothes|jewel|hair|weapons|character assets|actors\/character/.test(p) || !vfs.index.has(p))), p => busy('…', () => a.addItem(p)), '🔍 Armor, clothes, any mod item'),
      tools(h('label', { class: 'btn', title: 'Load a .nif from disk' }, '📂', h('input', { type: 'file', accept: '.nif', style: 'display:none', onchange: e => { const f = e.target.files[0]; if (f) busy('…', () => a.addItem(f)); } })),
        toggle('🧍 under', !!a.forceBody, v => { a.forceBody = v; a.refreshVisibility(); }, 'Show body under outfit'))));
    if (a.kind === 'Human') {
      // body type
      this.bsSlot ??= 'body'; let map = new Map();
      const pick = picker(async () => { const sets = await sliderSets(); map = new Map(sets.filter(s => (!this.bsSlot || s.slot === this.bsSlot) && (!s.sex || s.sex === a.sex)).map(s => [s.name + (s.mod ? ' · ' + modName(s.mod) : ''), s])); return [...map.keys()]; },
        l => { const s = map.get(l); if (s) busy('🧬 ' + s.name, () => a.loadBodySlide(s)); }, '🔍 CBBE, 3BA, UNP, SAM, HIMBO, HoT…', x => x);
      const presetSel = h('select', { title: 'BodySlide preset', onchange: e => { const p = this._presets?.[+e.target.value]; if (!p) return;
        for (const s of a.bodySlideSliders()) a.morphs[s.name] = 0;
        for (const [n, v] of Object.entries(p.sliders)) a.morphs[n] = (v.big ?? v.small ?? 0) / 100; a.applyMorphs(); this.status('✓ ' + p.name); } }, h('option', { value: '' }, '🎚 Preset…'));
      presets().then(P => { this._presets = P; presetSel.append(...P.map((p, i) => h('option', { value: i }, p.name))); });
      const cur = a.bodySlideList().map(b => row(b.name, b.file, h('span', { class: 'badge' }, b.slot),
        ib('✕', 'Back to default', () => busy('…', async () => { if (b.slot === 'item') a.removeItem(a.items.find(g => g.userData.bodyslide?.name === b.name)); else await a.setPart(b.slot, HUMAN.parts[a.sex][b.slot] || ''); }))));
      out.push(section('bodytype', '🧍 Body type', true, ...cur,
        seg([['body', '🧍', 'Bodies'], ['hands', '✋', 'Hands'], ['feet', '🦶', 'Feet'], ['genitals', '⚥', 'Genitals'], ['item', '➕', 'Add-on items'], ['', '∗', 'All']], this.bsSlot, v => { this.bsSlot = v; }), pick,
        h('div', { class: 'row' }, presetSel),
        tools(ib('💾', `Use as default ${a.sex === 'Male' ? '♂' : '♀'} body`, () => { const parts = {}; for (const [k, g] of a.parts) if (!g.userData.bodyslide && g.userData.path !== HUMAN.parts[a.sex][k] && !['head', 'eyes', 'hair', 'tail'].includes(k) && !/argonian|khajiit/i.test(g.userData.path.split('/').pop())) parts[k] = g.userData.path;
          localStorage['sv_body_' + a.sex] = JSON.stringify({ parts, bs: a.bodySlideList() }); this.status('✓ Default body saved'); }),
          ib('🗑', 'Clear default body', () => { delete localStorage['sv_body_' + a.sex]; this.status('✓ Default cleared'); }))));
    }
    // addons catalog
    const box = h('div', {}, '…');
    this.allNifs().then(L => {
      const cf = a.creatureFolder && '/actors/' + a.creatureFolder.toLowerCase() + '/';
      const groups = ADDONS.filter(x => a.kind === 'Human' ? !x.creature && (!x.sex || x.sex === a.sex) : x.creature).map(x => {
        if (x.combo) return this.comboSection(a, x, L, busy);
        const hits = L.filter(p => x.re.test(p) && (!cf || p.includes(cf))).slice(0, 150);
        return hits.length ? section('addon.' + x.name, `${x.icon || '➕'} ${x.name}`, false, ...hits.map(p => { const on = !!attached(p);
          return h('div', { class: 'row line' + (on ? ' on' : ''), title: p, onclick: () => toggleP(p, x.slot) }, h('span', { class: 'chk' }, on ? '✓' : ''), h('span', { class: 'grow ell' }, pretty(p))); })) : null; }).filter(Boolean);
      box.replaceChildren(...(groups.length ? groups : ['—']));
    });
    out.push(section('addons', '🧩 Add-ons', true, box));
    if (a.kind === 'Human') { this.ovColor ??= '#ffffff'; this.ovSlot ??= 'body';
      out.push(section('overlays', '🎨 Skin overlays', false, ...(a.overlays || []).map(o => row(pretty(o.tex), o.tex, h('span', { class: 'badge' }, o.slot), ib('✕', 'Remove', () => { a.removeOverlay(o); this.renderTabs(); }))),
        h('div', { class: 'row' }, seg([['body', '🧍', 'Body'], ['hands', '✋', 'Hands'], ['feet', '🦶', 'Feet'], ['head', '🙂', 'Head']], this.ovSlot, v => this.ovSlot = v), h('input', { type: 'color', value: this.ovColor, title: 'Tint', oninput: e => this.ovColor = e.target.value })),
        picker(() => this.overlayList(), p => busy('…', () => a.addOverlay(p, this.ovSlot, this.ovColor)), '🔍 Pubes, body hair, tattoos…')));
      const slots = Object.keys(HUMAN.parts.Male), SI = { body: '🧍', hands: '✋', feet: '🦶', head: '🙂', eyes: '👁', hair: '💇', genitals: '⚥', tail: '〰' };
      out.push(section('parts', '🔧 Body parts', false, ...slots.map(s => { const cur = a.parts.get(s)?.userData.path || '';
        return h('div', {}, row(`${SI[s] || ''} ${cur ? pretty(cur) : '—'}`, cur, cur ? ib('✕', 'Remove', async () => { await a.setPart(s, ''); this.renderTabs(); }) : null),
          picker(() => this.allNifs().then(L => L.filter(p => p.includes('actors/character') || p.includes(s))), p => busy('…', async () => { await a.setPart(s, p); }), `🔍 ${s}`)); })));
    }
    if (a.kind === 'Creature') { this.anySlot ??= 'item';
    out.push(section('anymesh', '🔎 Any mesh', false, seg([['item', '➕', 'Add on top'], ['body', '🧍', 'Replace body'], ['genitals', '⚥', 'Replace genitals'], ['head', '🙂', 'Replace head'], ['hair', '💇', 'Replace hair']], this.anySlot, v => this.anySlot = v),
      picker(() => this.allNifs(), p => toggleP(p, this.anySlot), '🔍 Every nif in Data and mods'))); }
    return out;
  }

  // body + variant combos (HoT Vagina, HIMBO 3BA vagina): one click loads the matching body, the piece and its fit sliders
  comboSection(a, x, L, busy) {
    const c = x.combo, box = h('div', {}, '…'), sec = section('addon.' + x.name, x.icon + ' ' + x.name, false, box);
    (async () => { const sets = await sliderSets(), body = sets.find(s => c.body.test(s.name));
      const seen = new Set(), vars = c.nif ? L.filter(p => c.nif.test(p) && !seen.has(p.split('/').pop()) && seen.add(p.split('/').pop())).map(p => ({ label: p.split('/').pop().replace(/^vag|_1\.nif$/gi, '').replace(/super/i, ' super').replace(/^\w/, m => m.toUpperCase()), p }))
        : sets.filter(s => c.set.test(s.name)).map(s => ({ label: s.name.replace(/^.* - /, '').replace(/forRaised$/i, ''), s }));
      if (!body || !vars.length) { box.replaceChildren('—'); return; }
      const on = v => v.p ? a.parts.get('genitals')?.userData.path === v.p : a.items.some(g => g.userData.bodyslide?.name === v.s.name);
      const off = async () => { for (const g of a.items.filter(g => vars.some(v => v.s && g.userData.bodyslide?.name === v.s.name))) a.removeItem(g);
        await a.setPart('body', HUMAN.parts[a.sex].body); await a.setPart('genitals', HUMAN.parts[a.sex].genitals); for (const k in c.morphs || {}) a.morphs[k] = 0; };
      box.replaceChildren(...vars.map(v => h('div', { class: 'row line' + (on(v) ? ' on' : ''), onclick: () => busy('⚥', async () => { const was = on(v); await off(); if (was) return;
        await a.loadBodySlide(body, 'body'); if (v.p) await a.setPart('genitals', v.p); else { await a.setPart('genitals', ''); await a.loadBodySlide(v.s, 'item'); }
        Object.assign(a.morphs, c.morphs || {}); a.applyMorphs(); }) }, h('span', { class: 'chk' }, on(v) ? '✓' : ''), h('span', { class: 'grow ell' }, v.label))));
    })();
    return sec;
  }

  paneScene() {
    const app = this.app, env = app.env;
    const loadEnv = async v => { localStorage.sv_env = v; this.loading(ENV_ICON[v] || '🏛'); await env.load(v, m => this.loading(m)); this.loading(null); this.renderTabs(); };
    const plist = h('div', { class: 'pick', style: 'max-height:160px' });
    fetch('/api/userls').then(r => r.json()).then(L => plist.replaceChildren(...[].concat(L).filter(f => /^scene_/.test(f)).map(f => h('div', { onclick: () => app.loadPreset(f) }, '▶ ' + f.replace(/^scene_|\.json$/g, ''))))).catch(() => { });
    const pname = h('input', { type: 'text', placeholder: 'Name', style: 'flex:1' });
    return [
      h('div', { class: 'tiles' }, ...Object.keys(ENVS).map(n => h('div', { class: 'tile wide' + (env.name === n ? ' sel' : ''), title: n, onclick: () => loadEnv(n) }, h('div', { class: 'av' }, ENV_ICON[n] || '🏛'), h('div', { class: 'n' }, n.replace(/\s*\(.*\)/, ''))))),
      picker(() => env.listCells(m => this.status(m)).then(L => L.map(x => x.toLowerCase())), c => loadEnv(c), '🔍 Any Skyrim interior', x => x),
      section('furniture', '🛏 Furniture', true, app.furniture ? h('div', { class: 'row line' }, h('span', { class: 'grow ell' }, pretty(app.furniture.userData.path || '')), ib('✕', 'Remove', () => app.setFurniture(null).then(() => this.renderTabs()))) : null,
        picker(() => this.nifList().then(L => L.filter(p => /furniture|clutter\/.*(bed|chair|bench|table|stool)|dungeons\/.*(chair|throne|table|bed)/.test(p))), async p => { const up = /bedroll/.test(p) ? 8 : /bed/.test(p) ? 37 : 0; await app.setFurniture(p, up); this.renderTabs(); }, '🔍 Bed, chair…'),
        slider('⤒', -20, 120, 0.5, app.furnitureUp, v => { app.furnitureUp = v; app.player.scene ? app.player.setStage(app.player.stage) : app.actors.forEach(a => a.animOffset[2] = v); }, { def: 0, icon: 1, title: 'Actor height' }),
        tools(toggle('😊 Auto face', app.autoExpr !== false, v => app.autoExpr = v, 'Expressions follow the animation'), toggle('🔨 Objects', !app.hideAnimObjects, v => { app.hideAnimObjects = !v; app.player.scene && app.player.setStage(app.player.stage); }, 'Animation objects'))),
      section('props', '📦 Props', false, picker(() => this.nifList(), p => app.addProp(p).catch(e => this.status(e.message)), '🔍 Any mesh'),
        ...app.props.filter(p => p !== app.furniture).map(p => h('div', { class: 'row line' }, h('span', { class: 'grow ell' }, pretty(p.userData.path || p.name)), ib('⬚', 'Select', () => app.interact.select(p)), ib('✕', 'Remove', () => { p.removeFromParent(); app.props = app.props.filter(x => x !== p); this.renderTabs(); })))),
      section('look', '☀ Look', true, slider('☀', 0.2, 3, 0.01, app.renderer.toneMappingExposure, v => app.renderer.toneMappingExposure = v, { def: 1, icon: 1, title: 'Exposure' }),
        slider('◐', 0, 4, 0.01, env.hemi?.intensity ?? 1, v => env.hemi && (env.hemi.intensity = v), { icon: 1, title: 'Ambient light' }),
        slider('🌫', 0, 0.2, 0.001, app.scene.fog?.density || 0, v => { app.scene.fog = v ? new THREE.FogExp2(app.scene.background?.isColor ? app.scene.background : 0x000000, v) : null; }, { def: 0, icon: 1, title: 'Fog' }),
        tools(h('input', { type: 'color', title: 'Background', value: '#' + (app.scene.background?.isColor ? app.scene.background.getHexString() : '000000'), oninput: e => app.scene.background = new THREE.Color(e.target.value) }),
          toggle('🌑 Shadows', app.renderer.shadowMap.enabled, v => { app.renderer.shadowMap.enabled = v; app.scene.traverse(o => o.material && (o.material.needsUpdate = true)); }),
            toggle('◐ Ambient occlusion', AO.enabled, v => { AO.enabled = v; saveAO(); this.renderTabs(); }, 'Soft contact shadows in creases and where bodies touch')),
          AO.enabled ? slider('◐', 0, 1, 0.01, AO.strength, v => { AO.strength = v; saveAO(); }, { def: 0.7, icon: 1, title: 'AO strength' }) : null,
          AO.enabled ? slider('↔', 0.05, 1, 0.01, AO.radius, v => { AO.radius = v; saveAO(); }, { def: 0.25, icon: 1, title: 'AO radius (metres)' }) : null),
      section('lights', '💡 Lights', false, ...this.lightRows()), section('phys', '〰 Physics', false, ...this.physRows()),
      section('saved', '💾 Saved scenes', false, h('div', { class: 'row' }, pname, ib('💾', 'Save scene', async () => { if (!pname.value) return; await app.savePreset(pname.value); this.status('✓ Saved'); this.renderTabs(); })), plist),
    ];
  }

  lightRows() {
    const app = this.app, L = app.lights;
    const rows = L.list.map((hd, i) => { const l = hd.userData.light, spot = hd.userData.type === 'spot';
      return section('light' + i, `${spot ? '🔦' : '💡'} ${i + 1}`, hd === this.curLight,
        h('div', { class: 'row' }, h('input', { type: 'color', value: '#' + l.color.getHexString(), oninput: e => L.setColor(hd, e.target.value) }),
          toggle('⏻', hd.visible, v => hd.visible = v, 'On'), toggle('🌑', l.castShadow, v => { l.castShadow = v; app.scene.traverse(o => o.material && (o.material.needsUpdate = true)); }, 'Shadows'),
          ib('✥', 'Move / rotate', () => { this.curLight = hd; this.setTool('select'); app.interact.select(hd); }),
          spot ? ib('🎯', 'Aim at actors', () => L.aim(hd, app.stage.position.clone().add(new THREE.Vector3(0, 0, 60)))) : null,
          ib('✕', 'Delete', () => { L.remove(hd); app.interact.select(null); this.renderTabs(); })),
        slider('☀', 0, 40, 0.1, l.intensity, v => l.intensity = v, { icon: 1, title: 'Intensity' }), slider('↔', 1, 100, 0.5, l.distance, v => l.distance = v, { icon: 1, title: 'Range (m)' }),
        spot ? slider('◿', 0.05, 1.5, 0.01, l.angle, v => l.angle = v, { icon: 1, title: 'Cone angle' }) : null, spot ? slider('◌', 0, 1, 0.01, l.penumbra, v => l.penumbra = v, { icon: 1, title: 'Edge softness' }) : null); });
    return [tools(ib('+🔦', 'Add spot light', () => { this.curLight = L.add('spot'); this.renderTabs(); }), ib('+💡', 'Add point light', () => { this.curLight = L.add('point', { pos: [0, -100, 150] }); this.renderTabs(); }),
        toggle('🌫 Beams', !!L.volumetric, v => L.volumetric = v, 'Volumetric beams'), toggle('👁', true, v => L.setHelpers(v), 'Show light markers')),
      slider('🌫', 0, 2, 0.01, L.volStrength ?? 0.5, v => L.volStrength = v, { icon: 1, title: 'Beam strength' }), ...rows];
  }

  physRows() {
    const G = PHYS_GLOBAL;
    return [tools(toggle('〰 Jiggle', G.enabled, v => G.enabled = v, 'Bone physics'), toggle('💥 Collide', G.collide, v => G.collide = v, 'Collisions'), toggle('🫧 Soft', SOFT.enabled, v => SOFT.enabled = v, 'Soft-flesh deformation'),
        ib('↺', 'Rebuild physics', () => this.app.actors.forEach(a => this.app.physics.rebuild(a)))),
      slider('🫧', 0, 1, 0.01, SOFT.strength, v => SOFT.strength = v, { def: 0.9, icon: 1, title: 'Flesh softness' }),
      slider('🧱', 0.2, 3, 0.01, G.scale, v => G.scale = v, { def: 1, icon: 1, title: 'Stiffness' }), slider('⬇', 0, 3, 0.01, G.gravity, v => G.gravity = v, { def: 1, icon: 1, title: 'Gravity' }), slider('⏱', 1, 8, 1, G.substeps, v => G.substeps = v, { def: 3, icon: 1, title: 'Substeps' }),
      section('phys.rules', '⚙ Per-bone rules', false, ...PHYS.map((r, i) => section('phys.r' + i, r.re.source.replace(/[\\^$()|?]/g, ' ').slice(0, 30), false,
        slider('Stiffness', 1, 300, 1, r.k, v => r.k = v), slider('Damping', 0, 30, 0.1, r.c, v => r.c = v), slider('Gravity', 0, 60, 0.5, r.g, v => r.g = v),
        r.max !== undefined ? slider('Max offset', 0, 15, 0.1, r.max, v => r.max = v) : null, slider('Radius', 0, 10, 0.1, r.r, v => r.r = v))))];
  }

  // ---------- packs: install from a link or a file, or pick from a list ----------
  panePacks() {
    const url = h('input', { type: 'text', class: 'grow', placeholder: 'Paste a download link', onkeydown: e => { if (e.key === 'Enter') go(); } }), list = h('div', {}, '…'), msg = h('div', { class: 'small' });
    const post = async (q, body) => { msg.textContent = 'Starting…'; const r = await fetch('/api/install?' + q, { method: 'POST', body: body || '' }); if (!r.ok) { msg.textContent = '⚠ Could not start (' + r.status + ')'; return false; } return this.watchInstall(msg); };
    const go = async () => { const u = url.value.trim(); if (!u) return url.focus(); if (await post('url=' + encodeURIComponent(u))) url.value = ''; };
    const file = async f => { if (f) { msg.textContent = 'Reading ' + f.name; await post('name=' + encodeURIComponent(f.name), f); } };
    const native = window.SkyBridge?.pickPack; // Android: the system file chooser streams straight to the app
    const drawPacks = async () => { let P = []; try { P = await (await fetch('/api/packs', { cache: 'no-store' })).json(); } catch { }
      list.replaceChildren(...(P.length ? P.map(p => h('div', { class: 'row line' }, h('span', { class: 'grow ell', title: p.info?.source || '' }, p.name), h('span', { class: 'badge' }, (p.info?.animations ?? '?') + ' ▶'),
        ib('✕', 'Remove this pack', async e => { const b = e.currentTarget; if (!b.dataset.arm) { b.dataset.arm = 1; b.textContent = 'Remove?'; setTimeout(() => { if (b.isConnected) { delete b.dataset.arm; b.textContent = '✕'; } }, 2500); return; }
          await fetch('/api/packdel?name=' + encodeURIComponent(p.name), { method: 'POST' }); await this.rescan(); }))) : [h('div', { class: 'small' }, 'No packs installed yet.')])); };
    drawPacks();
    // a list = JSON [{name, url, size?}] (or {packs: [...]}) from any address or file; ticked entries install one after another
    const lurl = h('input', { type: 'text', class: 'grow', placeholder: 'Link to a list (JSON)', value: localStorage.sv_packlist || '' }), lbox = h('div', {}), sel = new Set();
    const drawList = L => { L = (Array.isArray(L) ? L : L?.packs || []).filter(x => x?.url && /^https?:/.test(x.url)); sel.clear();
      if (!L.length) { lbox.replaceChildren(h('div', { class: 'small' }, 'No packs in this list.')); return; }
      lbox.replaceChildren(...L.map(x => { const c = h('span', { class: 'chk' }, ''), r = h('div', { class: 'row line', title: x.url, onclick: () => { sel.has(x) ? sel.delete(x) : sel.add(x); c.textContent = sel.has(x) ? '✓' : ''; r.classList.toggle('on', sel.has(x)); } }, c, h('span', { class: 'grow ell' }, x.name || x.url), x.size ? h('span', { class: 'badge' }, String(x.size)) : null); return r; }),
        tools(h('button', { onclick: async () => { const fail = []; for (const x of [...sel]) if (!await post('url=' + encodeURIComponent(x.url) + (x.name ? '&name=' + encodeURIComponent(x.name) : ''))) fail.push(x.name || x.url); if (fail.length) this.status('⚠ Not installed: ' + fail.join(', ')); } }, '⬇ Install ticked'))); };
    const loadL = async () => { const u = lurl.value.trim(); if (!u) return; localStorage.sv_packlist = u; lbox.textContent = '…'; try { const r = await fetch('/api/fetchlist?url=' + encodeURIComponent(u)); if (!r.ok) throw new Error(await r.text() || r.status); drawList(await r.json()); } catch (e) { lbox.textContent = '⚠ ' + e.message; } };
    return [
      section('packs.add', '➕ Add a pack', true, h('div', { class: 'row' }, url, ib('⬇', 'Download and install', go)),
        tools(native ? h('button', { onclick: () => { msg.textContent = 'Choose a file…'; window.SkyBridge.pickPack(); this.watchInstall(msg); } }, '📂 Open file')
          : h('label', { class: 'btn' }, '📂 Open file', h('input', { type: 'file', accept: '.zip,.7z,.rar', style: 'display:none', onchange: e => file(e.target.files[0]) }))), msg,
        h('div', { class: 'small' }, 'zip, 7z or rar. If a site needs a login, download the file yourself and open it here.')),
      section('packs.list', '📃 From a list', false, h('div', { class: 'row' }, lurl, ib('⟳', 'Load the list', loadL), h('label', { class: 'btn', title: 'Open a list file' }, '📂', h('input', { type: 'file', accept: '.json', style: 'display:none', onchange: async e => { try { drawList(JSON.parse(await e.target.files[0].text())); } catch (x) { lbox.textContent = '⚠ ' + x.message; } } }))), lbox),
      section('packs.have', '📦 Installed', true, list)];
  }
  async watchInstall(el) { // follows user/install.json until the installer finishes
    for (let quiet = 0; ;) { await new Promise(r => setTimeout(r, 700)); let s = null; try { s = await (await fetch('/user/install.json', { cache: 'no-store' })).json(); } catch { if (++quiet > 20) return false; continue; }
      el.textContent = (s.state === 'error' ? '⚠ ' : s.state === 'done' ? '✓ ' : '⏳ ') + s.msg;
      if (s.state === 'error' || s.state === 'cancel') return false; if (s.state === 'done') { await this.rescan(); this.status('✓ ' + s.msg); return true; } } }
  async rescan() { this.loading('⟳'); try { await vfs.refreshLoose(); this._nifs = this._allNifs = this._ovl = null; const E = await import('./esm.js'); await E.addPackPlugins(); this.app.registry = await (await import('./sexlab.js')).scanAnimations(m => this.loading(m)); this.setRegistry(this.app.registry); } finally { this.loading(null); this.renderTabs(); } }

  paneSettings() {
    const app = this.app, P = app.prefs, sp = () => app.savePrefs(), races = Object.keys(RACES);
    const chk = h('div', {}); if (this.checkRes) this.drawCheck(chk);
    return [
      section('set.def', '👤 New actors', true,
        h('div', { class: 'row' }, h('label', {}, 'Sex'), seg([['Auto', '⚥ Auto', 'Follow the animation'], ['Male', '♂', 'Always men'], ['Female', '♀', 'Always women']], P.sex, v => { P.sex = v; sp(); })),
        select('♂ race', races, P.race?.Male || 'Nord', v => { (P.race ||= {}).Male = v; sp(); }), select('♀ race', races, P.race?.Female || 'Nord', v => { (P.race ||= {}).Female = v; sp(); }),
        tools(toggle('🦎 Brutish Argonian', P.brutish ?? true, v => { P.brutish = v; sp(); }, 'Brutish Argonian Male head for male Argonians'))),
      section('set.skin', '☀ Skin', true, slider('☀', 0.08, 0.5, 0.005, SKIN.target, v => { SKIN.target = v; localStorage.sv_skin = JSON.stringify({ target: v }); app.actors.forEach(a => { a.meshes().forEach(m => { if (m.material.map) delete m.material.map.userData.gain; }); a.setSkinColor(); }); }, { def: 0.22, icon: 1, title: 'Skin brightness (all actors)' })),
      section('set.ui', '🖥 Interface', true,
        tools(h('span', { class: 'small' }, 'Accent'), h('input', { type: 'color', value: UIP.accent, title: 'Accent colour', oninput: e => { UIP.accent = e.target.value; this.applyLayout(); } })),
        slider('Aa', 0.8, 1.5, 0.05, UIP.scale, v => { UIP.scale = v; this.applyLayout(); }, { def: 1, icon: 1, title: 'UI size' }),
        section('set.hidden', `👁 Sections${Object.values(UIP.hide).filter(Boolean).length ? ` (${Object.values(UIP.hide).filter(Boolean).length} hidden)` : ''}`, Object.values(UIP.hide).some(Boolean),
          tools(ib('👁', 'Show all sections', () => { UIP.hide = {}; saveUIP(); this.renderTabs(); })),
          ...Object.entries({ ...Object.fromEntries(Object.keys(UIP.hide).map(k => [k, k])), ...UIP.names, ...Object.fromEntries(KNOWN) }).filter(([k]) => !k.startsWith('set.')).map(([k, l]) => h('div', { class: 'row line', title: UIP.hide[k] ? 'Hidden · click to show' : 'Click to hide', onclick: () => { UIP.hide[k] = !UIP.hide[k]; saveUIP(); this.renderTabs(); } }, h('span', { class: 'chk' }, UIP.hide[k] ? '' : '✓'), h('span', { class: 'grow' }, l)))),
        tools(ib('↺', 'Reset layout', () => { localStorage.removeItem('sv_ui'); location.reload(); }))),
      section('set.check', '🩺 Animation check', false, tools(ib('▶', 'Scan every animation for problems', () => this.runCheck(chk)), ib('■', 'Stop', () => this._stop && (this._stop.v = true))), chk),
      section('set.cam', '🎥 Camera', false, slider('🏃', 0.2, 10, 0.1, CAM.speed, v => CAM.speed = v, { def: 2, icon: 1, title: 'Move speed' }), slider('👀', 0.0005, 0.008, 0.0001, CAM.look, v => CAM.look = v, { def: 0.0025, icon: 1, title: 'Look speed' }),
        slider('🔭', 20, 100, 1, app.camera.fov, v => { app.camera.fov = v; app.camera.updateProjectionMatrix(); }, { def: 45, icon: 1, title: 'Field of view' })),
      section('set.data', '🗄 Data', false, h('div', { class: 'small' }, `${this.reg?.scenes.length || 0} ▶ · ${app.registry?.hidden || 0} hidden (missing files)`),
        tools(ib('⟳ ▶', 'Rescan animations', () => this.rescan()),
          window.SkyBridge ? '' : ib('⟳ 🗺', 'Rebuild plugin index', async () => { this.loading('⟳'); const E = await import('./esm.js'); const plugins = (await (await fetch('/api/ls?dir=&pattern=*.es*')).json()).filter(p => /\.es[mp]$/i.test(p)); const idx = await E.buildIndex(plugins.sort((a, b) => (b === 'Skyrim.esm') - (a === 'Skyrim.esm')), m => this.loading(m)); await fetch('/api/save?name=esm_index.json', { method: 'POST', body: JSON.stringify(idx) }); location.reload(); }))),
    ];
  }
  async runCheck(el) {
    const { checkScenes } = await import('./animcheck.js'); this._stop = { v: false };
    const S = (this.reg?.scenes || []).filter(s => s.source !== 'Vanilla');
    this.checkRes = await checkScenes(S, (d, n, bad) => { if (d % 20 === 0 || d === n) el.textContent = `${d}/${n} · ⚠ ${bad}`; }, this._stop);
    this.drawCheck(el);
  }
  drawCheck(el) {
    el.replaceChildren(h('div', { class: 'small' }, `⚠ ${this.checkRes.length}`), h('div', { class: 'pick', style: 'max-height:260px' },
      ...this.checkRes.map(r => h('div', { title: r.problems.join('\n'), onclick: () => this.playScene(r.scene) }, '⚠ ' + r.scene.name + ' · ' + r.problems[0].replace(/^A\d S\d: /, '')))));
  }
}
