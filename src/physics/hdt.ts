/** Reads which bones an HDT-SMP file simulates, so bodies and creatures with their own physics bones move without extra rules. */
import { parseXml, type XmlNode } from '../formats/bodyslide';

export interface HdtBone { name: string; damping: number; gravity: number }
const num = (n: XmlNode, tag: string) => { const k = n.kids.find(x => x.tag === tag); return k ? +k.text.trim() || 0 : undefined; };

export function parseHdt(src: string): HdtBone[] {
  const sys = parseXml(src).kids.find(k => k.tag === 'system'), out = new Map<string, HdtBone>(), base = { mass: 0, damping: 0, gravity: 1 }, templates = new Map([['', base]]);
  const read = (n: XmlNode, from: typeof base) => ({ mass: num(n, 'mass') ?? from.mass, damping: num(n, 'linearDamping') ?? from.damping, gravity: num(n, 'gravity-factor') ?? from.gravity });
  for (const n of sys?.kids ?? []) {
    if (n.tag === 'bone-default') templates.set(n.attr.name ?? '', read(n, templates.get(n.attr.extends ?? '') ?? base));
    // a bone without mass is moved by the animation only
    if (n.tag === 'bone' && n.attr.name) { const b = read(n, templates.get(n.attr.template ?? '') ?? base); if (b.mass > 0) out.set(n.attr.name, { name: n.attr.name, damping: b.damping, gravity: b.gravity }); else out.delete(n.attr.name); }
  }
  return [...out.values()];
}
/** "NPC L Fin03 [LF3]" → "Fin": bones that belong together share one control. */
export const boneGroup = (name: string) => name.replace(/\[[^\]]*\]/g, '').replace(/^(NPC|Canine|HDT|CME)[ _]+/i, '').replace(/(^|[ _])(L|R|LB|RB|LT|RT|LF|RF|Left|Right)(?=[ _])/gi, ' ').replace(/[_\s]+/g, ' ').replace(/[\s.\d]+$/, '').trim() || name;
