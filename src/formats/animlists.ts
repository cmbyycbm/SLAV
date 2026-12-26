/** Animation registries: SLAL JSON and FNIS lists. */
export interface SlalStage { id: string; offset: [number, number, number, number]; flags: string[]; object?: string }
export interface SlalAnim { id: string; name: string; tags: string[]; sound?: string; actors: { type: string; race?: string; stages: SlalStage[] }[]; timers: Record<number, number> }

export function parseSlal(src: string): { name: string; animations: SlalAnim[] } {
  // hand-edited packs often have trailing commas
  const j = JSON.parse(src.replace(/^\uFEFF/, '').replace(/("(?:\\.|[^"\\])*")|,(\s*[}\]])/g, (_, s, e) => s ?? e));
  const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return { name: String(j.name ?? 'Unnamed pack'), animations: (Array.isArray(j.animations) ? j.animations : []).map((a: any) => ({
    id: String(a.id ?? ''), name: String(a.name ?? a.id ?? ''), sound: a.sound, tags: (Array.isArray(a.tags) ? a.tags : String(a.tags ?? '').split(',')).map((t: unknown) => String(t).trim()).filter(Boolean),
    actors: (a.actors ?? []).map((x: any) => ({ type: String(x.type ?? ''), race: x.race, stages: (x.stages ?? []).map((s: any) => ({ id: String(s.id ?? ''), offset: [num(s.side), num(s.forward), num(s.up), num(s.rotate)], flags: Object.keys(s).filter(k => s[k] === true), object: s.object })) })),
    timers: Object.fromEntries((a.stages ?? []).filter((s: any) => num(s.timer) > 0).map((s: any) => [num(s.number) - 1, num(s.timer)])),
  })) };
}

/** FNIS_*_List.txt: event name → file, plus AnimObjects declared with the "o" option. */
export function parseFnis(src: string): { event: string; file: string; objects: string[] }[] {
  const out: { event: string; file: string; objects: string[] }[] = [];
  for (const raw of src.split(/\r?\n/)) {
    const line = raw.replace(/'.*$/, '').trim(), m = /^(?:b|fu|fuo|o|ofa|pa|km|aa|s|so|\+)\s+(?:-(\S+)\s+)?(\S+)\s+(\S+\.hkx)\s*(.*)$/i.exec(line);
    if (m) out.push({ event: m[2], file: m[3].replace(/\\/g, '/'), objects: /(^|,)o(,|$)/i.test(m[1] ?? '') ? m[4].split(/\s+/).filter(Boolean) : [] });
  }
  return out;
}
