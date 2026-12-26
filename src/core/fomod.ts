/** Reads FOMOD installers (fomod/ModuleConfig.xml), so option folders end up where a mod manager would put them. */
import { parseXml, type XmlNode } from '../formats/bodyslide';

export type Choices = Record<string, number[]>;
type Kind = 'Required' | 'Recommended' | 'Optional' | 'CouldBeUsable' | 'NotUsable';
export interface FomodOption { name: string; description: string; kind: Kind; on: boolean }
export interface FomodGroup { /** step/group index, used in Choices */ key: string; name: string; /** SelectExactlyOne, SelectAtMostOne, SelectAtLeastOne, SelectAny or SelectAll */ type: string; options: FomodOption[] }
export interface FomodStep { name: string; groups: FomodGroup[] }
export interface FomodResult { /** visible steps with something to choose or read */ steps: FomodStep[]; files: { from: string; to: string }[] }

const kids = (n: XmlNode | undefined, tag: string) => n?.kids.filter(k => k.tag.toLowerCase() === tag.toLowerCase()) ?? [];
const kid = (n: XmlNode | undefined, tag: string) => kids(n, tag)[0];
const path = (p = '') => p.trim().replace(/\\/g, '/').replace(/^[./]+|\/+$/g, '').replace(/\/+/g, '/').toLowerCase();

function met(dep: XmlNode | undefined, flags: Map<string, string>, has: (file: string) => boolean): boolean {
  if (!dep) return true;
  const list = dep.kids.map((k): boolean => {
    const t = k.tag.toLowerCase();
    if (t === 'flagdependency') return (flags.get(k.attr.flag) ?? '') === (k.attr.value ?? '');
    if (t === 'filedependency') return has(path(k.attr.file)) === (k.attr.state !== 'Missing');
    return t === 'dependencies' ? met(k, flags, has) : true; // game and manager versions always pass
  });
  return !list.length || (dep.attr.operator === 'Or' ? list.some(Boolean) : list.every(Boolean));
}

/** Works out the installed files for a set of choices. Groups without a choice use the author's defaults. */
export function runFomod(xml: string, names: string[], choices: Choices = {}, has: (file: string) => boolean = () => false): FomodResult {
  const cfg = kid(parseXml(xml), 'config'); if (!cfg) throw new Error('The installer script is not valid');
  const flags = new Map<string, string>(), picked: { from: string; to: string; folder: boolean; priority: number; order: number }[] = [], steps: FomodStep[] = [];
  const take = (n: XmlNode | undefined) => { for (const f of n?.kids ?? []) { const t = f.tag.toLowerCase(); if (t !== 'file' && t !== 'folder') continue; const from = path(f.attr.source); let to = path(f.attr.destination ?? f.attr.source); if (t === 'file' && f.attr.destination === '') to = from.replace(/^.*\//, ''); picked.push({ from, to, folder: t === 'folder', priority: +(f.attr.priority ?? 0) || 0, order: picked.length }); } };
  take(kid(cfg, 'requiredInstallFiles'));
  kids(kid(cfg, 'installSteps'), 'installStep').forEach((step, si) => {
    const visible = kid(step, 'visible'); if (visible && !met(visible, flags, has)) return;
    const groups = kids(kid(step, 'optionalFileGroups'), 'group').map((g, gi): FomodGroup => {
      const type = g.attr.type ?? 'SelectAny', key = `${si}/${gi}`, plugins = kids(kid(g, 'plugins'), 'plugin');
      const options = plugins.map((p): FomodOption => {
        const td = kid(p, 'typeDescriptor'), dt = kid(td, 'dependencyType'); let kind = (kid(td, 'type') ?? kid(dt, 'defaultType'))?.attr.name as Kind | undefined;
        for (const pat of kids(kid(dt, 'patterns'), 'pattern')) if (met(kid(pat, 'dependencies'), flags, has)) { kind = kid(pat, 'type')?.attr.name as Kind; break; }
        return { name: p.attr.name ?? '', description: kid(p, 'description')?.text.trim() ?? '', kind: kind ?? 'Optional', on: false };
      });
      const single = /ExactlyOne|AtMostOne/.test(type), usable = options.filter(o => o.kind !== 'NotUsable'), chosen = choices[key];
      const presetsOnly = (i: number) => { const f = kid(plugins[i], 'files')?.kids ?? []; return f.length > 0 && f.every(x => /sliderpresets/i.test(x.attr.source ?? '')); };
      options.forEach((o, i) => { o.on = type === 'SelectAll' || (o.kind !== 'NotUsable' && (o.kind === 'Required' || (chosen ? chosen.includes(i) : o.kind === 'Recommended' || (o.kind === 'Optional' && presetsOnly(i))))); });
      if (single) { const keep = options.find(o => o.on && o.kind === 'Required') ?? options.find(o => o.on); options.forEach(o => { o.on = o === keep; }); }
      if (/ExactlyOne|AtLeastOne/.test(type) && !options.some(o => o.on)) { const o = usable[0] ?? options[0]; if (o) o.on = true; }
      return { key, name: g.attr.name ?? '', type, options };
    });
    // flags set in a step only count for the steps after it
    groups.forEach((g, gi) => { const ps = kids(kid(kids(kid(step, 'optionalFileGroups'), 'group')[gi], 'plugins'), 'plugin'); g.options.forEach((o, i) => { if (!o.on) return; take(kid(ps[i], 'files')); for (const f of kids(kid(ps[i], 'conditionFlags'), 'flag')) flags.set(f.attr.name, f.text.trim()); }); });
    steps.push({ name: step.attr.name ?? '', groups });
  });
  for (const p of kids(kid(kid(cfg, 'conditionalFileInstalls'), 'patterns'), 'pattern')) if (met(kid(p, 'dependencies'), flags, has)) take(kid(p, 'files'));

  const all = names.map(n => ({ n, l: n.toLowerCase() })), out = new Map<string, string>();
  for (const f of picked.sort((a, b) => a.priority - b.priority || a.order - b.order)) for (const { n, l } of all) {
    const rest = l === f.from ? (f.folder ? undefined : '') : f.folder && (!f.from || l.startsWith(f.from + '/')) ? l.slice(f.from ? f.from.length + 1 : 0) : undefined; if (rest === undefined) continue;
    out.set([f.to, rest].filter(Boolean).join('/'), n);
  }
  return { steps: steps.filter(s => s.groups.some(g => g.options.length)), files: [...out].map(([to, from]) => ({ from, to })) };
}
/** True when there is a real decision to make. */
export const hasOptions = (r: FomodResult) => r.steps.some(s => s.groups.some(g => g.type !== 'SelectAll' && g.options.filter(o => o.kind !== 'NotUsable' && o.kind !== 'Required').length > (/ExactlyOne|AtLeastOne/.test(g.type) ? 1 : 0)));
