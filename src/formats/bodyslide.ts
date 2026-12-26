/** BodySlide project files: slider sets (.osp), presets, categories. Uses a tiny XML reader so it also runs in Node and in workers. */
export interface XmlNode { tag: string; attr: Record<string, string>; kids: XmlNode[]; text: string }
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unesc = (s: string) => s.replace(/&(#x?[\da-f]+|\w+);/gi, (m, e: string) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m));
export const escXml = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export function parseXml(src: string): XmlNode {
  const root: XmlNode = { tag: '', attr: {}, kids: [], text: '' }, stack = [root];
  for (const m of src.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|<[?!][^>]*>|([^<]+)/g)) {
    const top = stack[stack.length - 1];
    if (m[5]) { top.text += unesc(m[5]); continue; } if (!m[2]) continue;
    if (m[1]) { if (stack.length > 1) stack.pop(); continue; }
    const n: XmlNode = { tag: m[2], attr: {}, kids: [], text: '' }; for (const a of m[3].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) n.attr[a[1]] = unesc(a[2] ?? a[3]);
    top.kids.push(n); if (!m[4]) stack.push(n);
  }
  return root;
}
const kid = (n: XmlNode, t: string) => n.kids.find(k => k.tag.toLowerCase() === t.toLowerCase());
const text = (n: XmlNode, t: string) => kid(n, t)?.text.trim() ?? '';
const yes = (s?: string) => /^(true|1)$/i.test(s ?? '');
function find(n: XmlNode, tag: string, out: XmlNode[] = []) { for (const k of n.kids) { if (k.tag === tag) out.push(k); find(k, tag, out); } return out; }

export interface SliderData { name: string; target: string; local: boolean; file: string }
export interface SliderDef { name: string; /** defaults, 0–100 */ small: number; big: number; invert: boolean; hidden: boolean; zap: boolean; uv: boolean; clamp: boolean; data: SliderData[] }
export interface SliderSet { name: string; dataFolder: string; sourceFile: string; output: string; shapes: { target: string; name: string; dataFolder: string }[]; sliders: SliderDef[] }
export interface SliderPreset { name: string; set: string; groups: string[]; values: Record<string, { small?: number; big?: number }> }

export function parseOsp(src: string): SliderSet[] {
  return find(parseXml(src), 'SliderSet').map(s => {
    const dataFolder = s.attr.DataFolder ?? text(s, 'DataFolder') ?? '';
    return {
      name: s.attr.name ?? '', dataFolder: text(s, 'DataFolder') || dataFolder, sourceFile: text(s, 'SourceFile'), output: [text(s, 'OutputPath'), text(s, 'OutputFile')].filter(Boolean).join('/').replace(/[\\/]+/g, '/').toLowerCase(),
      shapes: s.kids.filter(k => /^(Shape|BaseShapeName)$/.test(k.tag)).map(k => ({ target: k.attr.target ?? k.text.trim(), name: k.text.trim(), dataFolder: k.attr.DataFolder ?? '' })),
      sliders: s.kids.filter(k => k.tag === 'Slider').map(k => ({
        name: k.attr.name ?? '', small: +(k.attr.small ?? k.attr.default ?? 0), big: +(k.attr.big ?? k.attr.default ?? 0), invert: yes(k.attr.invert), hidden: yes(k.attr.hidden), zap: yes(k.attr.zap), uv: yes(k.attr.uv), clamp: yes(k.attr.clamp),
        data: k.kids.filter(d => /^data/i.test(d.tag)).map(d => ({ name: d.attr.name ?? '', target: d.attr.target ?? '', local: yes(d.attr.local), file: d.text.trim().replace(/\\/g, '/') })),
      })),
    };
  });
}
export function parsePresets(src: string): SliderPreset[] {
  return find(parseXml(src), 'Preset').map(p => {
    const values: SliderPreset['values'] = {};
    for (const s of p.kids.filter(k => k.tag === 'SetSlider')) { const v = values[s.attr.name] ??= {}, n = +s.attr.value; if (s.attr.size !== 'big') v.small = n; if (s.attr.size !== 'small') v.big = n; }
    return { name: p.attr.name ?? '', set: p.attr.set ?? '', groups: p.kids.filter(k => k.tag === 'Group').map(k => k.attr.name), values };
  });
}
export function writePreset(p: SliderPreset): string {
  const rows = Object.entries(p.values).flatMap(([n, v]) => (['small', 'big'] as const).filter(s => v[s] !== undefined).map(s => `        <SetSlider name="${escXml(n)}" size="${s}" value="${Math.round(v[s]!)}"/>`));
  return `<?xml version="1.0" encoding="UTF-8"?>\n<SliderPresets>\n    <Preset name="${escXml(p.name)}" set="${escXml(p.set)}">\n${p.groups.map(g => `        <Group name="${escXml(g)}"/>`).concat(rows).join('\n')}\n    </Preset>\n</SliderPresets>\n`;
}
/** slider name → { category, label } */
export function parseCategories(src: string) {
  const out = new Map<string, { category: string; label: string }>();
  for (const c of find(parseXml(src), 'Category')) for (const s of c.kids) out.set(s.attr.name, { category: c.attr.name, label: s.attr.displayname || s.attr.name });
  return out;
}
