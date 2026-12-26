import type { Mount } from '../core/vfs';
import { btn, h, iconBtn, note, row } from './dom';

/** Options of a mod's installer script. Resolves to the new choices, or undefined when nothing should change. */
export function installerDialog(m: Mount): Promise<Record<string, number[]> | undefined> {
  return new Promise(ok => {
    const choices = structuredClone(m.fomod!.choices), body = h('div', { class: 'picklist installer' }); let out: typeof choices | undefined;
    const draw = () => {
      const top = body.scrollTop, { steps } = m.fomod!.run(choices);
      body.replaceChildren(...steps.map(s => h('div', {}, h('b', {}, s.name), ...s.groups.map(g => h('fieldset', {}, h('legend', {}, g.name), ...g.options.map((o, i) => {
        const one = g.type === 'SelectExactlyOne', locked = g.type === 'SelectAll' || o.kind === 'Required' || o.kind === 'NotUsable', box = h('input', { type: one ? 'radio' : 'checkbox', name: g.key, checked: o.on, disabled: locked });
        box.addEventListener('change', () => { const on = g.options.flatMap((x, k) => (x.on && k !== i ? [k] : [])); choices[g.key] = one || g.type === 'SelectAtMostOne' ? (box.checked ? [i] : []) : box.checked ? [...on, i] : on; draw(); });
        return h('label', { class: 'toggle' }, h('span', {}, o.name, o.description ? h('small', {}, o.description.slice(0, 400)) : null, o.kind === 'NotUsable' ? h('small', {}, 'Not available') : null), box);
      }))))));
      body.scrollTop = top;
    };
    const d = h('dialog', { class: 'installer' }, h('header', {}, h('b', {}, `Options of ${m.name}`), iconBtn('close', 'Close', () => d.close())), note('The author’s recommended options are already chosen. You can change them later in the Mods tab.'), body, row(btn('Use defaults', () => { out = {}; d.close(); }), btn('Apply', () => { out = choices; d.close(); }, 'primary')));
    draw(); d.addEventListener('close', () => { d.remove(); ok(out); }); document.body.append(d); d.showModal();
  });
}
