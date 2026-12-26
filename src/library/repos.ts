/** Downloadable pack repositories. A repository is a plain index.json, so anyone can host one (see docs/REPOSITORIES.md). */
import { download, getJson } from '../core/platform';
import type { Vfs } from '../core/vfs';

export interface RepoPack { id: string; name: string; url: string; version?: string; author?: string; description?: string; tags?: string[]; size?: number; sha256?: string; homepage?: string }
export interface Repo { url: string; name: string; packs: RepoPack[]; error?: string }

export async function loadRepo(input: string): Promise<Repo> {
  let url = input.trim(); if (!/^https?:\/\//i.test(url)) url = `http://${url}`; if (!/\.json($|\?)/i.test(url)) url = url.replace(/\/*$/, '/index.json');
  const j = await getJson(url); if (j?.format !== 'slav-repo' || !Array.isArray(j.packs)) throw new Error('This address is not a SLAV repository');
  return { url, name: String(j.name ?? url), packs: j.packs.filter((p: any) => p?.id && p?.name && p?.url).map((p: any) => ({ ...p, url: safeUrl(p.url, url), homepage: p.homepage ? safeUrl(p.homepage, url) : undefined })) };
}
function safeUrl(u: string, base: string) { const r = new URL(u, base); if (!/^https?:$/.test(r.protocol)) throw new Error('Repository contains an unsupported address'); return r.href; }
export const packKey = (r: Repo, p: RepoPack) => `${r.url}#${p.id}`;

export async function installPack(vfs: Vfs, repo: Repo, p: RepoPack, onStatus: (s: string) => void) {
  const mb = (n: number) => (n / 1048576).toFixed(1);
  const blob = await download(p.url, (d, t) => onStatus(`${p.name}: ${mb(d)}${t || p.size ? ` / ${mb(t || p.size!)}` : ''} MB`));
  if (p.sha256 && crypto.subtle) {
    onStatus(`Checking ${p.name}…`); const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map(b => b.toString(16).padStart(2, '0')).join('');
    if (h !== p.sha256.toLowerCase()) throw new Error(`${p.name} is damaged (checksum mismatch). Try again.`);
  }
  const ext = /\.(zip|7z|rar|bsa|slav)(?=$|\?)/i.exec(p.url)?.[0] ?? '.zip';
  await vfs.import([{ path: p.name + ext, blob }], { name: p.name, meta: { repo: packKey(repo, p), version: p.version }, onStatus });
}
