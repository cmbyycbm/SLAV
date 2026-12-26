/** Everything that differs between the browser and the Android app lives here. */
import { Capacitor, CapacitorHttp } from '@capacitor/core';

export const isNative = Capacitor.isNativePlatform();

export async function saveFile(name: string, data: Blob | Uint8Array | string) {
  const blob = data instanceof Blob ? data : new Blob([data as BlobPart]);
  if (!isNative) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); return; }
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')]);
  const b64 = await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
  const { uri } = await Filesystem.writeFile({ path: name, data: b64, directory: Directory.Cache });
  await Share.share({ title: name, files: [uri] }).catch(() => { /* share sheet dismissed */ });
}

export async function getJson(url: string): Promise<any> {
  if (isNative) { const r = await CapacitorHttp.get({ url, responseType: 'json' }); if (r.status >= 400) throw new Error(`HTTP ${r.status}`); return typeof r.data === 'string' ? JSON.parse(r.data) : r.data; }
  const r = await fetch(url, { cache: 'no-cache' }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json();
}

export async function download(url: string, onProgress: (done: number, total: number) => void): Promise<Blob> {
  if (isNative) {
    const [{ FileTransfer }, { Filesystem, Directory }] = await Promise.all([import('@capacitor/file-transfer'), import('@capacitor/filesystem')]);
    const path = `download-${Date.now()}`, { uri } = await Filesystem.getUri({ directory: Directory.Cache, path });
    const sub = await FileTransfer.addListener('progress', p => { if (p.url === url) onProgress(p.bytes, p.contentLength); });
    try { await FileTransfer.downloadFile({ url, path: uri, progress: true }); return await (await fetch(Capacitor.convertFileSrc(uri))).blob(); }
    finally { sub.remove(); Filesystem.deleteFile({ directory: Directory.Cache, path }).catch(() => {}); }
  }
  const r = await fetch(url); if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
  const total = Number(r.headers.get('content-length')) || 0, rd = r.body.getReader(), parts: BlobPart[] = []; let done = 0;
  for (;;) { const { value, done: end } = await rd.read(); if (end) break; parts.push(value); done += value.length; onProgress(done, total); }
  return new Blob(parts);
}

export async function onBackButton(handler: () => boolean) {
  if (!isNative) return; const { App } = await import('@capacitor/app');
  await App.addListener('backButton', () => { if (!handler()) App.minimizeApp(); });
}
