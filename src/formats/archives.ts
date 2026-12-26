/** Random-access readers for ZIP and BSA (v104 Skyrim LE, v105 SE). Only the directory is held in memory; files are sliced from the Blob on demand. */
import { Reader } from './binary';
import { inflateRaw, inflateZlib, unlz4Frame } from './compress';

export interface ArchiveEntry { path: string; size: number; read(): Promise<Uint8Array> }
const slice = async (b: Blob, a: number, n: number) => new Uint8Array(await b.slice(a, a + n).arrayBuffer());

export async function openZip(blob: Blob): Promise<ArchiveEntry[]> {
  const tailLen = Math.min(blob.size, 65557), tail = await slice(blob, blob.size - tailLen, tailLen), v = new DataView(tail.buffer);
  let e = tailLen - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('Not a ZIP archive, or the download is incomplete');
  let count = v.getUint16(e + 10, true), size = v.getUint32(e + 12, true), at = v.getUint32(e + 16, true);
  if (at === 0xffffffff || count === 0xffff || size === 0xffffffff) {
    const loc = e - 20; if (loc < 0 || v.getUint32(loc, true) !== 0x07064b50) throw new Error('Broken ZIP64 archive');
    const z = new DataView((await slice(blob, Number(v.getBigUint64(loc + 8, true)), 56)).buffer);
    count = Number(z.getBigUint64(32, true)); size = Number(z.getBigUint64(40, true)); at = Number(z.getBigUint64(48, true));
  }
  const r = new Reader(await slice(blob, at, size)), out: ArchiveEntry[] = [];
  for (let i = 0; i < count; i++) {
    const p = r.pos; if (r.u32() !== 0x02014b50) throw new Error('Corrupt ZIP directory');
    const flags = r.view.getUint16(p + 8, true), method = r.view.getUint16(p + 10, true); r.pos = p + 20;
    let csize = r.u32(), usize = r.u32(); const nl = r.u16(), xl = r.u16(), cl = r.u16(); r.pos = p + 42; let off = r.u32();
    const raw = r.bytes(nl), path = (flags & 0x800 ? new TextDecoder().decode(raw) : new TextDecoder('windows-1252').decode(raw)).replace(/\\/g, '/');
    const xEnd = r.pos + xl;
    while (r.pos + 4 <= xEnd) { const id = r.u16(), n = r.u16(), q = r.pos; if (id === 1) { const big = () => Number(r.view.getBigUint64((r.pos += 8) - 8, true)); if (usize === 0xffffffff) usize = big(); if (csize === 0xffffffff) csize = big(); if (off === 0xffffffff) off = big(); } r.pos = q + n; }
    r.pos = xEnd + cl; if (path.endsWith('/')) continue;
    out.push({ path, size: usize, read: async () => {
      if (flags & 1) throw new Error(`${path} is password protected`);
      const h = new DataView((await slice(blob, off, 30)).buffer), d = await slice(blob, off + 30 + h.getUint16(26, true) + h.getUint16(28, true), csize);
      if (method === 0) return d; if (method === 8) return inflateRaw(d, usize);
      throw new Error(`${path}: ZIP compression method ${method} is not supported`);
    } });
  }
  return out;
}

export async function openBsa(blob: Blob): Promise<ArchiveEntry[]> {
  const h = new Reader(await slice(blob, 0, 36));
  if (h.str(4) !== 'BSA\0') throw new Error('Not a BSA archive');
  const ver = h.u32(); if (ver !== 104 && ver !== 105) throw new Error(`BSA version ${ver} is not from Skyrim`);
  h.u32(); const flags = h.u32(), nFolders = h.u32(), nFiles = h.u32(), folderNames = h.u32(), fileNames = h.u32();
  const recSize = ver === 105 ? 24 : 16, dir = new Reader(await slice(blob, 36, nFolders * recSize + folderNames + nFolders + nFiles * 16 + fileNames));
  const counts: number[] = []; for (let i = 0; i < nFolders; i++) { dir.pos = i * recSize + 8; counts.push(dir.u32()); }
  dir.pos = nFolders * recSize; const recs: { folder: string; size: number; off: number }[] = [];
  for (const n of counts) { const folder = flags & 1 ? dir.str8() : ''; for (let i = 0; i < n; i++) { dir.pos += 8; const size = dir.u32(), off = dir.u32(); recs.push({ folder, size, off }); } }
  return recs.map(({ folder, size, off }) => {
    const name = dir.cstrAt(dir.pos); dir.pos += name.length + 1;
    const path = `${folder}/${name}`.replace(/\\/g, '/'), packed = !!(flags & 4) !== !!(size & 0x40000000), len = size & 0x3fffffff;
    return { path, size: len, read: async () => {
      let d = await slice(blob, off, len); if (flags & 0x100) d = d.subarray(1 + d[0]);
      if (!packed) return d;
      const full = new DataView(d.buffer, d.byteOffset).getUint32(0, true); d = d.subarray(4);
      return ver === 105 ? unlz4Frame(d, full) : inflateZlib(d, full);
    } };
  });
}
