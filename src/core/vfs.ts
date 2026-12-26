/**
 * Virtual Data folder. Packages (zip, 7z, rar, bsa, loose files, live folders) are mounted in load order; later mounts win and loose files beat archives.
 * Paths are lower case and relative to Data, whatever wrapper folders the package has.
 */
import { openBsa, openZip } from '../formats/archives';
import { decodeText } from '../formats/binary';
import { allowedPath } from '../library/policy';
import { Bus } from './bus';
import { db } from './db';

export interface VEntry { path: string; size: number; read(): Promise<Uint8Array> }
export interface MountMeta { repo?: string; version?: string }
export interface Mount { id: string; name: string; kind: 'archive' | 'files' | 'folder' | 'builtin'; enabled: boolean; order: number; size: number; entries: VEntry[]; archived: VEntry[]; error?: string; locked?: boolean; meta?: MountMeta }
interface Stored { id: string; name: string; kind: Mount['kind']; enabled: boolean; order: number; files?: { path: string; blob: Blob }[]; handle?: FileSystemDirectoryHandle; meta?: MountMeta }

const ROOTS = /(?:^|\/)((?:meshes|textures|slanims|calientetools|slav|sound|music|interface|scripts)\/.*)$/i;
export const isArchive = (n: string) => /\.(zip|7z|rar|bsa|slav)$/i.test(n);
export function normalizePath(p: string) {
  p = p.replace(/\\/g, '/').replace(/^\.?\/+/, '').toLowerCase();
  const m = ROOTS.exec(p); return m ? m[1] : p.replace(/^data\//, '');
}
const clean = (list: VEntry[]) => list.map(e => ({ ...e, path: normalizePath(e.path) })).filter(e => allowedPath(e.path));

export class Vfs {
  mounts: Mount[] = []; readonly bus = new Bus<{ change: void }>();
  private index = new Map<string, VEntry>(); private stored = new Map<string, Stored>();

  get(p: string) { return this.index.get(normalizePath(p)); }
  has(p: string) { return this.index.has(normalizePath(p)); }
  paths() { return this.index.keys(); }
  find(re: RegExp) { const out: string[] = []; for (const p of this.index.keys()) if (re.test(p)) out.push(p); return out; }
  async read(p: string) { const e = this.get(p); if (!e) throw new Error(`File not found: ${p}`); return e.read(); }
  async text(p: string) { return decodeText(await this.read(p)); }

  rebuild() {
    this.index.clear(); const on = this.mounts.filter(m => m.enabled).sort((a, b) => a.order - b.order);
    for (const m of on) for (const e of m.archived) this.index.set(e.path, e);
    for (const m of on) for (const e of m.entries) this.index.set(e.path, e);
    this.bus.emit('change', undefined);
  }

  /** Load packages from the last session. */
  async restore() {
    const list = (await db.all<Stored>('mounts').catch(() => [] as Stored[])).sort((a, b) => a.order - b.order);
    for (const s of list) { this.stored.set(s.id, s); this.mounts.push(await this.open(s)); }
    this.rebuild();
  }

  addBuiltin(id: string, name: string, entries: VEntry[]) { this.mounts.push({ id, name, kind: 'builtin', enabled: true, order: -1, size: 0, entries: clean(entries), archived: [] }); }

  /** Import files. Every archive becomes its own mount; loose files are grouped into one. */
  async import(files: { path: string; blob: Blob }[], opts: { name?: string; meta?: MountMeta; onStatus?: (s: string) => void } = {}) {
    const archives = files.filter(f => isArchive(f.path)), loose = files.filter(f => !isArchive(f.path)), added: Mount[] = [];
    const jobs: { name: string; kind: Mount['kind']; files: typeof files }[] = archives.map(f => ({ name: opts.name ?? f.path.split('/').pop()!, kind: 'archive', files: [f] }));
    if (loose.length) jobs.push({ name: opts.name ?? (loose[0].path.includes('/') ? loose[0].path.split('/')[0] : `Loose files (${loose.length})`), kind: 'files', files: loose });
    for (const j of jobs) {
      opts.onStatus?.(`Reading ${j.name}…`);
      let store = j.files;
      if (j.kind === 'archive' && /\.(7z|rar)$/i.test(j.files[0].path)) { opts.onStatus?.(`Unpacking ${j.name}…`); store = await unpack(j.files[0].blob, j.files[0].path); }
      const old = this.mounts.find(m => m.kind !== 'builtin' && (opts.meta?.repo ? m.meta?.repo === opts.meta.repo : m.name === j.name));
      const s: Stored = { id: old?.id ?? crypto.randomUUID(), name: j.name, kind: j.kind, enabled: true, order: old?.order ?? this.nextOrder(), files: store, meta: opts.meta };
      const m = await this.open(s); if (m.error) throw new Error(`${j.name}: ${m.error}`);
      if (!m.entries.length && !m.archived.length) throw new Error(`${j.name} has no usable files`);
      opts.onStatus?.(`Saving ${j.name}…`);
      try { await db.put('mounts', s); this.stored.set(s.id, s); } catch (e) { m.meta = { ...m.meta }; m.error = `Loaded for this session only: ${(e as Error)?.message ?? 'storage is full'}`; }
      if (old) this.mounts[this.mounts.indexOf(old)] = m; else this.mounts.push(m); added.push(m);
    }
    this.rebuild(); return added;
  }

  /** Mount a folder without copying it (desktop Chromium browsers). */
  async addFolder(handle: FileSystemDirectoryHandle) {
    const s: Stored = { id: crypto.randomUUID(), name: handle.name, kind: 'folder', enabled: true, order: this.nextOrder(), handle };
    const m = await this.open(s); if (m.error) throw new Error(m.error); await db.put('mounts', s).catch(() => {}); this.stored.set(s.id, s); this.mounts.push(m); this.rebuild(); return m;
  }
  /** Browsers drop folder permission between visits; must be called from a click. */
  async unlock(m: Mount) {
    const s = this.stored.get(m.id); if (!s?.handle) return;
    if (await (s.handle as any).requestPermission({ mode: 'read' }) !== 'granted') return;
    const fresh = await this.open(s); this.mounts[this.mounts.indexOf(m)] = fresh; this.rebuild();
  }

  async update(m: Mount, patch: { enabled?: boolean; order?: number }) {
    Object.assign(m, patch); const s = this.stored.get(m.id); if (s) { Object.assign(s, patch); await db.put('mounts', s).catch(() => {}); } this.rebuild();
  }
  async move(m: Mount, dir: -1 | 1) {
    const l = this.mounts.filter(x => x.kind !== 'builtin').sort((a, b) => a.order - b.order), i = l.indexOf(m), o = l[i + dir]; if (!o) return;
    const a = m.order; await this.update(m, { order: o.order }); await this.update(o, { order: a });
  }
  async remove(m: Mount) { this.mounts = this.mounts.filter(x => x !== m); this.stored.delete(m.id); await db.del('mounts', m.id).catch(() => {}); this.rebuild(); }

  private nextOrder() { return Math.max(0, ...this.mounts.map(m => m.order)) + 1; }
  private async open(s: Stored): Promise<Mount> {
    const m: Mount = { id: s.id, name: s.name, kind: s.kind, enabled: s.enabled, order: s.order, size: 0, entries: [], archived: [], meta: s.meta };
    try {
      const list: VEntry[] = [];
      if (s.handle) { if (await (s.handle as any).queryPermission({ mode: 'read' }) !== 'granted') { m.locked = true; return m; } await walk(s.handle, '', list); }
      for (const f of s.files ?? []) {
        m.size += f.blob.size;
        if (/\.(zip|slav)$/i.test(f.path)) list.push(...await openZip(f.blob));
        else if (/\.bsa$/i.test(f.path)) m.archived.push(...clean(await openBsa(f.blob)));
        else list.push({ path: f.path, size: f.blob.size, read: async () => new Uint8Array(await f.blob.arrayBuffer()) });
      }
      m.entries = clean(list.filter(e => !/\.bsa$/i.test(e.path)));
      for (const e of list.filter(e => /\.bsa$/i.test(e.path))) {
        const blob = 'blob' in e ? await (e as any).blob() : e.size < 6e8 ? new Blob([await e.read() as BlobPart]) : undefined;
        if (blob) try { m.archived.push(...clean(await openBsa(blob))); } catch (err) { console.warn(e.path, err); }
      }
    } catch (e) { m.error = (e as Error).message; }
    return m;
  }
}

async function walk(dir: FileSystemDirectoryHandle, base: string, out: VEntry[]) {
  for await (const h of (dir as any).values() as AsyncIterable<FileSystemHandle>) {
    const path = base + h.name;
    if (h.kind === 'directory') { if (!/^(video|strings|seq|\..*)$/i.test(h.name)) await walk(h as FileSystemDirectoryHandle, path + '/', out); }
    else if (/\.(nif|hkx|dds|bsa|json|txt|osp|osd|bsd|tri|xml|js|png|jpe?g|webp)$/i.test(h.name)) {
      const f = h as FileSystemFileHandle;
      out.push({ path, size: 0, read: async () => new Uint8Array(await (await f.getFile()).arrayBuffer()), blob: () => f.getFile() } as VEntry);
    }
  }
}

/** 7z and rar are solid formats without cheap random access, so they are unpacked once at import time. */
async function unpack(blob: Blob, name: string) {
  const { Archive } = await import('libarchive.js');
  Archive.init({ workerUrl: new URL('vendor/worker-bundle.js', document.baseURI).href });
  const a = await Archive.open(new File([blob], name)); const out: { path: string; blob: Blob }[] = [];
  const visit = (o: any, p: string) => { for (const [k, v] of Object.entries<any>(o)) if (v instanceof File) out.push({ path: p + k, blob: v }); else visit(v, p + k + '/'); };
  try { visit(await a.extractFiles(), ''); } finally { a.close(); }
  return out;
}
