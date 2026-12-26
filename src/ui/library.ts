import type { App } from '../app';
import { setSetting, settings } from '../core/settings';
import { compileQuery, type Scene } from '../library/library';
import { h, iconBtn, note, pickFrom } from './dom';

const CHIPS: [string, string][] = [['Favorites', 'is:fav'], ['Human', 'is:human'], ['Creature', 'is:creature'], ['Solo', 'actors:1'], ['Two', 'actors:2'], ['3+', 'actors:>2'], ['Edited', 'edited'], ['Complete', 'is:complete']];
let query = '', sort = 'pack', scroll = 0; const chips = new Set<string>();
export const isFav = (id: string) => settings.favorites.includes(id);
export function toggleFav(app: App, id: string) { setSetting('favorites', isFav(id) ? settings.favorites.filter(x => x !== id) : [...settings.favorites, id]); app.bus.emit('library', undefined); }

/** Virtualized list: only visible rows exist, so tens of thousands of animations stay smooth. */
export function renderLibrary(host: HTMLElement, app: App) {
  host.classList.add('flush'); let hits: Scene[] = [];
  const list = h('div', { class: 'list', role: 'listbox', 'aria-label': 'Animations' }), pad = h('div'), rows = h('div'), count = h('span'), q = h('input', { type: 'search', placeholder: 'Search name, tag, pack, race…', value: query, title: 'Filters: tag:x pack:x race:x actors:2 stages:>3 is:fav -exclude "exact phrase"' });
  const chipRow = h('div', { class: 'chips' }, ...CHIPS.map(([label, key]) => { const b = h('button', { class: chips.has(key) ? 'on' : '' }, label); b.onclick = () => { chips.has(key) ? chips.delete(key) : chips.add(key); b.classList.toggle('on', chips.has(key)); scroll = list.scrollTop = 0; run(); }; return b; }));
  const sorter = h('select', { 'aria-label': 'Sort', style: 'width:auto' }, ...[['pack', 'By pack'], ['name', 'By name'], ['recent', 'Recent first'], ['stages', 'Most stages'], ['actors', 'Most actors']].map(([v, t]) => h('option', { value: v }, t))); sorter.value = sort; sorter.onchange = () => { sort = sorter.value; run(); };
  const browse = async (kind: 'pack' | 'tag') => { const n = new Map<string, number>(); for (const s of app.scenes) for (const k of kind === 'pack' ? [s.pack] : s.tags.map(t => t.toLowerCase())) n.set(k, (n.get(k) ?? 0) + 1); const v = await pickFrom(kind === 'pack' ? 'Packs' : 'Tags', [...n].sort((a, b) => (kind === 'tag' ? b[1] - a[1] : a[0].localeCompare(b[0]))).map(([value, c]) => ({ value, label: value, sub: `${c} animations` }))); if (v) { q.value = query = `${kind}:"${v}"`; run(); } };
  const run = () => {
    const f = compileQuery([query, ...[...chips].filter(c => c !== 'edited')].join(' '), isFav); hits = app.scenes.filter(s => f(s) && (!chips.has('edited') || app.hasEdits(s))); const rec = new Map(settings.recent.map((id, i) => [id, i]));
    if (sort !== 'pack') hits.sort((a, b) => sort === 'name' ? app.displayName(a).localeCompare(app.displayName(b), undefined, { numeric: true }) : sort === 'recent' ? (rec.get(a.id) ?? 1e9) - (rec.get(b.id) ?? 1e9) : sort === 'stages' ? b.stages - a.stages : b.slots.length - a.slots.length);
    app.queue = hits.length ? hits : app.scenes; count.textContent = `${hits.length} of ${app.scenes.length}`; empty.hidden = hits.length > 0; draw();
  };
  const empty = note('No animations match. Clear the search, or import packs in the Mods tab.'); empty.style.padding = '14px';
  const draw = () => {
    const H = matchMedia('(max-width: 860px), (max-height: 480px)').matches ? 56 : 52, top = scroll = list.scrollTop, a = Math.max(0, Math.floor(top / H) - 4), b = Math.min(hits.length, Math.ceil((top + (list.clientHeight || 800)) / H) + 4); pad.style.height = `${hits.length * H}px`;
    rows.replaceChildren(...hits.slice(a, b).map((s, i) => { const on = s === app.scene; return h('div', { class: `item${on ? ' on' : ''}`, role: 'option', 'aria-selected': on, tabIndex: 0, style: `top:${(a + i) * H}px`, title: s.tags.join(', '), onclick: () => app.open(s), onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter') app.open(s); } },
      h('div', {}, h('b', {}, app.displayName(s) + (app.hasEdits(s) ? ' ✎' : '')), h('small', {}, `${s.pack} · ${s.slots.length}P · ${s.stages} stage${s.stages > 1 ? 's' : ''}${s.missing ? ' · files missing' : ''}`)),
      app.scene && !on ? iconBtn('plus', 'Add these actors to the current scene', () => app.mergeScene(s)) : null, iconBtn('star', 'Favorite', () => toggleFav(app, s.id), `fav${isFav(s.id) ? ' on' : ''}`)); }));
    rows.querySelectorAll('.icon').forEach(b => b.addEventListener('click', e => e.stopPropagation()));
  };
  let wait = 0; q.oninput = () => { query = q.value; clearTimeout(wait); wait = window.setTimeout(() => { list.scrollTop = 0; run(); }, 90); }; list.onscroll = draw; list.append(pad, rows, empty);
  host.replaceChildren(h('div', { class: 'search' }, q, chipRow, h('div', { class: 'row' }, h('button', { onclick: () => browse('pack') }, 'Packs'), h('button', { onclick: () => browse('tag') }, 'Tags'), sorter)), list, h('div', { class: 'count' }, count, iconBtn('loop', 'Random animation', () => app.shuffle())));
  const keep = scroll; run(); list.scrollTop = keep; draw(); new ResizeObserver(draw).observe(list);
}
