#!/usr/bin/env node
/**
 * Make and serve a pack repository for the viewer.
 *   npm run repo -- build <folder with mods> [output folder] [--name "My packs"]
 *   npm run repo -- serve [output folder] [--port 8787]
 * Every zip/7z/rar/bsa file and every sub-folder (for example a Mod Organizer 2 "mods" folder) becomes one downloadable pack.
 */
import { createHash } from 'node:crypto';
import { createReadStream, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { basename, join, relative, resolve, sep } from 'node:path';
import { zipSync } from 'fflate';

const args = process.argv.slice(2), flag = (n, d) => { const i = args.indexOf(`--${n}`); return i < 0 ? d : args.splice(i, 2)[1]; };
const port = Number(flag('port', 8787)), name = flag('name', 'My packs'), [cmd, a, b] = args;
const USEFUL = /\.(nif|hkx|dds|bsa|json|txt|osp|osd|bsd|tri|xml)$/i, slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'pack';
const sha = f => new Promise((ok, no) => { const h = createHash('sha256'); createReadStream(f).on('data', d => h.update(d)).on('end', () => ok(h.digest('hex'))).on('error', no); });
const walk = (d, out = []) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p, out); else if (e.isFile() && USEFUL.test(e.name)) out.push(p); } return out; };

if (cmd === 'build' && a) {
  const src = resolve(a), out = resolve(b ?? 'slav-repo'); if (out === src || out.startsWith(src + sep)) throw new Error('Choose an output folder outside the mods folder');
  mkdirSync(out, { recursive: true }); const packs = [], ids = new Set();
  for (const e of readdirSync(src, { withFileTypes: true })) {
    const p = join(src, e.name), archive = /\.(zip|7z|rar|bsa)$/i.exec(e.name); let id = slug(archive ? e.name.slice(0, -archive[0].length) : e.name); while (ids.has(id)) id += '-2'; let file;
    if (archive && e.isFile()) { file = id + archive[0].toLowerCase(); copyFileSync(p, join(out, file)); }
    else if (e.isDirectory()) {
      const files = walk(p); if (!files.length) continue; const total = files.reduce((n, f) => n + statSync(f).size, 0); if (total > 1.8e9) { console.warn(`Skipped ${e.name}: larger than 1.8 GB. Zip it yourself.`); continue; }
      file = `${id}.zip`; writeFileSync(join(out, file), zipSync(Object.fromEntries(files.map(f => [relative(p, f).split(sep).join('/'), [readFileSync(f), { level: /\.(dds|bsa)$/i.test(f) ? 1 : 6 }]]))));
    } else continue;
    ids.add(id); let meta = {}; const mf = join(p, 'slav-pack.json'); if (e.isDirectory() && existsSync(mf)) meta = JSON.parse(readFileSync(mf, 'utf8'));
    const hash = await sha(join(out, file)); packs.push({ name: archive ? basename(e.name, archive[0]) : e.name, version: hash.slice(0, 8), ...meta, id, url: file, size: statSync(join(out, file)).size, sha256: hash }); console.log(`+ ${e.name}`);
  }
  writeFileSync(join(out, 'index.json'), JSON.stringify({ format: 'slav-repo', version: 1, name, packs }, null, 2)); console.log(`${packs.length} packs written to ${out}\nNext: npm run repo -- serve "${out}"`);
} else if (cmd === 'serve') {
  const root = resolve(a ?? 'slav-repo'); if (!existsSync(join(root, 'index.json'))) throw new Error(`No index.json in ${root}. Run "build" first.`);
  createServer((q, s) => {
    const f = resolve(root, '.' + decodeURIComponent(new URL(q.url, 'http://x').pathname)), file = f === root ? join(root, 'index.json') : f;
    s.setHeader('Access-Control-Allow-Origin', '*'); s.setHeader('Access-Control-Allow-Private-Network', 'true'); if (q.method === 'OPTIONS') { s.writeHead(204).end(); return; }
    if (!(file.startsWith(root + sep)) || !existsSync(file) || !statSync(file).isFile()) { s.writeHead(404).end('Not found'); return; }
    s.writeHead(200, { 'Content-Length': statSync(file).size, 'Content-Type': file.endsWith('.json') ? 'application/json' : 'application/octet-stream' }); if (q.method === 'HEAD') s.end(); else createReadStream(file).pipe(s);
  }).listen(port, () => { console.log(`Serving ${root}. Add one of these in the app (Mods, Repositories):\n  http://localhost:${port}`); for (const n of Object.values(networkInterfaces()).flat()) if (n?.family === 'IPv4' && !n.internal) console.log(`  http://${n.address}:${port}`); });
} else { console.log('Usage:\n  npm run repo -- build <folder with mods> [output folder] [--name "My packs"]\n  npm run repo -- serve [output folder] [--port 8787]'); process.exitCode = 1; }
