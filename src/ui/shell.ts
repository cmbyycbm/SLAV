import type { App } from '../app';
import { commands, panels, type Command } from '../core/plugins';
import { onBackButton, saveFile } from '../core/platform';
import { settings, setSetting, settingsBus } from '../core/settings';
import { h, icon, iconBtn, note, row, select } from './dom';
import { builtinPanels, importFiles } from './panels';
import { isFav, renderLibrary, toggleFav } from './library';

const small = matchMedia('(max-width: 860px), (max-height: 480px)');
export function buildShell(root: HTMLElement): { host: HTMLElement; attach(app: App): void } {
  const view = h('div', { class: 'view' }), lib = h('div', { class: 'lib panelhost' }), insp = h('div', { class: 'insp' }), bar = h('div', { class: 'bar' }), nav = h('nav', { class: 'mnav tabs' }); root.append(lib, view, insp, bar, nav);
  return { host: view, attach: app => attach(app, root, { view, lib, insp, bar, nav }) };
}
function attach(app: App, root: HTMLElement, el: Record<'view' | 'lib' | 'insp' | 'bar' | 'nav', HTMLElement>) {
  builtinPanels.forEach(p => app.api.addPanel(p));
  let tab = small.matches ? '' : 'actors'; const tabs = h('div', { class: 'tabs' }), grab = h('div', { class: 'grab', 'aria-hidden': true }); let body = h('div', { class: 'panel' }); el.insp.append(grab, tabs, body);
  const shot = () => app.view.capture().then(b => saveFile(`slav-${Date.now()}.png`, b)).catch(e => app.toast(e.message, true));
  const record = () => { try { app.view.record((b, ext) => { saveFile(`slav-${Date.now()}.${ext}`, b); recBtn.classList.remove('on'); }); recBtn.classList.toggle('on', app.view.recording); } catch (e) { app.toast((e as Error).message, true); } };
  const hide = () => { root.classList.toggle('focus'); show.hidden = !root.classList.contains('focus'); cover(); };

  // ---- panels
  const cover = () => { const on = small.matches && !!tab && !root.classList.contains('focus'), w = el.insp.offsetWidth, all = w > el.view.clientWidth * 0.9; app.view.inset(on && !all ? w : 0, on && all ? Math.min(el.insp.offsetHeight, el.view.clientHeight * 0.75) : 0); };
  const scrolls = new Map<string, number>();
  const draw = () => {
    const main = panels.filter(p => small.matches || p.id !== 'library'); if (!small.matches && (!tab || tab === 'library')) tab = 'actors';
    for (const [host, list] of [[tabs, main], [el.nav, panels]] as const) host.replaceChildren(...list.map(p => h('button', { class: p.id === tab ? 'on' : '', 'aria-label': p.title, onclick: () => { tab = small.matches && tab === p.id ? '' : p.id; draw(); } }, icon(p.icon), p.title)));
    root.classList.toggle('sheet', !!tab); const p = panels.find(x => x.id === tab), next = h('div', { class: 'panel' }); scrolls.set(body.dataset.id ?? '', body.scrollTop); if (p) { next.dataset.id = p.id; try { p.render(next, app); } catch (e) { next.append(note(`This panel failed: ${(e as Error).message}`)); console.error(e); } } body.replaceWith(next); body = next; body.scrollTop = scrolls.get(tab) ?? 0; cover();
  };
  const drawLib = () => { if (!small.matches) renderLibrary(el.lib, app); else if (tab === 'library') draw(); };
  let pending = false; const refresh = (ids?: string[]) => { if (pending || (ids && !ids.includes(tab))) return; pending = true; requestAnimationFrame(() => { pending = false; draw(); }); };
  small.addEventListener('change', () => { if (small.matches) tab = ''; draw(); drawLib(); }); new ResizeObserver(() => cover()).observe(el.view);
  grab.addEventListener('pointerdown', e => { grab.setPointerCapture(e.pointerId); const H = el.view.clientHeight, start = e.clientY, h0 = el.insp.clientHeight; const move = (m: PointerEvent) => { root.style.setProperty('--sheet', `${Math.min(96, Math.max(8, (h0 + start - m.clientY) / H * 100))}%`); cover(); }, up = () => { grab.removeEventListener('pointermove', move); if (el.insp.clientHeight / H < 0.2) { tab = ''; root.style.removeProperty('--sheet'); draw(); } }; grab.addEventListener('pointermove', move); grab.addEventListener('pointerup', up, { once: true }); grab.addEventListener('pointercancel', up, { once: true }); });

  // ---- overlay
  const name = h('b'), sub = h('small'), favBtn = iconBtn('star', 'Favorite', () => { if (app.scene) toggleFav(app, app.scene.id); head(); }, 'fav'), undo = iconBtn('undo', 'Undo (Ctrl+Z)', () => app.history.undo()), redo = iconBtn('redo', 'Redo (Ctrl+Y)', () => app.history.redo()), recBtn = iconBtn('rec', 'Record video', record), show = h('button', { class: 'primary', hidden: true, onclick: hide }, 'Show menus');
  let side = 0; const views = ['front', 'right', 'back', 'left', 'top'] as const;
  el.view.append(h('div', { class: 'top' }, h('div', { class: 'grp title' }, h('div', {}, name, sub)), h('div', { class: 'grp' }, favBtn), h('div', { class: 'grow' }), show, h('div', { class: 'grp' }, undo, redo), h('div', { class: 'grp' }, iconBtn('target', 'Frame the actors', () => app.focus()), iconBtn('loop', 'Next camera angle', () => app.focus(views[++side % 5])), iconBtn('camera', 'Screenshot (P)', shot, 'wide'), (recBtn.classList.add('wide'), recBtn), iconBtn('eye', 'Hide menus (Tab)', hide))));
  const status = h('div', { class: 'status', role: 'status' }), fps = h('div', { class: 'fps' }); el.view.append(status, fps); setInterval(() => { fps.textContent = settings.showFps ? `${app.view.fps.toFixed(0)} fps` : ''; }, 500);
  let toastEl: HTMLElement | undefined; app.bus.on('toast', ({ text, error }) => { toastEl?.remove(); const t = toastEl = h('div', { class: `toast${error ? ' bad' : ''}`, role: error ? 'alert' : 'status', onclick: () => t.remove() }, text); el.view.append(t); setTimeout(() => t.remove(), error ? 9000 : 3500); }); app.bus.on('status', s => { status.textContent = s; });
  const head = () => { const s = app.scene; name.textContent = s ? app.displayName(s) : 'SLAV'; sub.textContent = s?.pack ?? ''; favBtn.classList.toggle('on', !!s && isFav(s.id)); };

  // ---- transport
  const seek = h('input', { type: 'range', min: 0, max: 1, step: 0.0001, value: 0, 'aria-label': 'Position' }), marks = h('div'), time = h('span', { class: 'time' }), stages = h('div', { class: 'stages' }), playBtn = iconBtn('play', 'Play or pause (Space)', () => app.play(), 'playbtn');
  let resume = false; seek.addEventListener('pointerdown', () => { resume = app.playing; app.play(false); }); seek.addEventListener('input', () => app.seek(+seek.value * app.duration)); seek.addEventListener('change', () => { if (resume) app.play(true); resume = false; refresh(['edit']); });
  const speed = select('', ['0.1', '0.25', '0.5', '0.75', '1', '1.25', '1.5', '2', '3'].map(v => [v, `${v}×`]), String(settings.speed), v => setSetting('speed', +v)), loop = select('', [['stage', 'Loop stage'], ['advance', 'Play all stages'], ['shuffle', 'Shuffle']], settings.loop, v => { setSetting('loop', v as 'stage'); app.elapsed = 0; });
  const ab = h('button', { class: 'wide', title: 'Loop a section: press once at the start and once at the end' }, 'A–B'); let mark: number | undefined; ab.onclick = () => { if (app.range) { app.range = undefined; mark = undefined; ab.textContent = 'A–B'; } else if (mark === undefined) { mark = app.position; ab.textContent = 'Set B'; } else { const p = app.position; if (Math.abs(p - mark) > 0.03) { app.range = [Math.min(p, mark), Math.max(p, mark)]; ab.textContent = 'Clear A–B'; } mark = undefined; } ab.classList.toggle('on', !!app.range); drawMarks(); };
  el.bar.append(h('div', { class: 'row' }, h('div', { class: 'seek', style: 'flex:1' }, marks, seek), time), h('div', { class: 'row' }, iconBtn('prev', 'Previous animation (PageUp)', () => app.next(-1)), iconBtn('back', 'Previous frame (,)', () => app.stepFrame(-1), 'wide'), playBtn, iconBtn('fwd', 'Next frame (.)', () => app.stepFrame(1), 'wide'), iconBtn('next', 'Next animation (PageDown)', () => app.next(1)), stages, ab, speed, h('span', { class: 'wide' }, loop)));
  const drawMarks = () => { const d = app.duration, k = app.peekLayer(), list = app.bone && k?.[app.bone] ? k[app.bone] : Object.values(k ?? {}).flat(); marks.replaceChildren(...(app.range ? [h('u', { style: `left:${app.range[0] / d * 100}%;width:${(app.range[1] - app.range[0]) / d * 100}%` })] : []), ...[...new Set(list.map(x => x.t))].map(t => h('i', { style: `left:${t / d * 100}%` }))); };
  const drawStages = () => { stages.replaceChildren(...Array.from({ length: app.scene?.stages ?? 0 }, (_, i) => h('button', { class: i === app.stage ? 'on' : '', 'aria-label': `Stage ${i + 1}`, onclick: () => app.setStage(i) }, String(i + 1)))); stages.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); if (!app.range) { ab.textContent = 'A–B'; ab.classList.remove('on'); } drawMarks(); };
  const playState = () => playBtn.replaceChildren(icon(app.playing ? 'pause' : 'play'));
  const tick = () => { requestAnimationFrame(tick); if (document.activeElement !== seek || app.playing) seek.value = String(app.position / app.duration); const t = `${app.position.toFixed(2)} / ${app.duration.toFixed(2)}s`; if (time.textContent !== t) time.textContent = t; }; tick();

  // ---- events
  app.bus.on('library', () => { drawLib(); refresh(['mods']); }); app.bus.on('scene', () => { head(); drawLib(); drawStages(); refresh(['actors', 'edit']); }); app.bus.on('stage', () => { drawStages(); refresh(['edit']); }); app.bus.on('actors', () => refresh(['actors', 'edit'])); app.bus.on('select', () => { refresh(['actors', 'edit']); drawMarks(); }); app.bus.on('edit', () => { head(); refresh(['edit']); drawMarks(); }); app.bus.on('ui', () => refresh()); app.bus.on('panels', () => refresh()); app.bus.on('play', playState);
  app.bus.on('history', () => { undo.disabled = !app.history.canUndo; redo.disabled = !app.history.canRedo; });
  const theme = () => { document.documentElement.style.setProperty('--accent', settings.accent); document.documentElement.style.setProperty('--s', String(settings.uiScale)); }; theme(); settingsBus.on('change', theme);

  const cmds: Command[] = [['play', 'Play or pause', 'Space', () => app.play()], ['stage-', 'Previous stage', '←', () => app.setStage(app.stage - 1)], ['stage+', 'Next stage', '→', () => app.setStage(app.stage + 1)], ['frame-', 'Previous frame', ',', () => app.stepFrame(-1)], ['frame+', 'Next frame', '.', () => app.stepFrame(1)], ['prev', 'Previous animation', 'PageUp', () => app.next(-1)], ['next', 'Next animation', 'PageDown', () => app.next(1)], ['shuffle', 'Random animation', 'R', () => app.shuffle()], ['focus', 'Frame the actors', 'F', () => app.focus()], ['shot', 'Screenshot', 'P', shot], ['record', 'Start or stop recording', 'V', record], ['hide', 'Hide or show menus', 'Tab', hide], ['search', 'Search', '/', () => el.lib.querySelector('input')?.focus()], ['undo', 'Undo', 'Ctrl+Z', () => app.history.undo()], ['redo', 'Redo', 'Ctrl+Y', () => app.history.redo()], ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => [`s${n}`, `Stage ${n}`, String(n), () => { if (app.scene && n <= app.scene.stages) app.setStage(n - 1); }])].map(([id, title, key, run]) => ({ id, title, key, run }) as Command); cmds.forEach(c => app.api.addCommand(c));
  addEventListener('keydown', e => {
    const t = e.target as HTMLElement; if (document.querySelector('dialog[open]') || /^(TEXTAREA|SELECT)$/.test(t.tagName) || (t instanceof HTMLInputElement && /text|search|number/.test(t.type))) { if (e.key === 'Escape') t.blur(); return; } if (e.key === 'Tab' && (e.shiftKey || t.matches('button, a, input, summary, [tabindex]'))) return; if (e.key === ' ' && t.matches('summary')) return;
    if (e.key === 'Escape' && root.classList.contains('focus')) return hide(); const key = (e.ctrlKey || e.metaKey ? 'Ctrl+' : '') + ({ ' ': 'Space', ArrowLeft: '←', ArrowRight: '→' }[e.key] ?? (e.key.length === 1 ? e.key.toUpperCase() : e.key)), c = commands.find(x => x.key === (key === 'Ctrl+Z' && e.shiftKey ? 'Ctrl+Y' : key)); if (c) { e.preventDefault(); c.run(app); }
  });
  // ---- drag and drop
  let over: HTMLElement | undefined; addEventListener('dragover', e => { e.preventDefault(); if (!over && e.dataTransfer?.types.includes('Files')) document.body.append(over = h('div', { class: 'drop' }, 'Drop mods to import')); }); addEventListener('dragleave', e => { if (!e.relatedTarget) { over?.remove(); over = undefined; } });
  addEventListener('drop', async e => { e.preventDefault(); over?.remove(); over = undefined; const out: { path: string; blob: Blob }[] = [], walk = async (n: any, base: string): Promise<void> => { if (n.isFile) out.push({ path: base + n.name, blob: await new Promise<File>((ok, no) => n.file(ok, no)) }); else { const r = n.createReader(); for (;;) { const l: any[] = await new Promise((ok, no) => r.readEntries(ok, no)); if (!l.length) break; for (const c of l) await walk(c, `${base}${n.name}/`); } } }; for (const n of [...e.dataTransfer?.items ?? []].map(i => i.webkitGetAsEntry()).filter(Boolean)) await walk(n, ''); importFiles(app, out); });
  onBackButton(() => { const d = document.querySelector<HTMLDialogElement>('dialog[open]'); if (d) { d.close(); return true; } if (root.classList.contains('focus')) { hide(); return true; } if (tab) { tab = ''; draw(); return true; } return false; });
  head(); draw(); drawLib(); playState(); undo.disabled = redo.disabled = true;
  if (!settings.consent) { const d = h('dialog', {}, h('b', {}, 'Before you start'), note('SLAV plays animation mods that you supply. Many are made for adults, so continue only if you are 18 or older.'), note('No mods are included. A mannequin demo is loaded so you can try the controls; add your own packs in the Mods tab.'), row(h('button', { class: 'primary', onclick: () => { setSetting('consent', true); d.close(); d.remove(); } }, 'I am 18 or older'))); d.addEventListener('cancel', e => e.preventDefault()); document.body.append(d); d.showModal(); }
}
