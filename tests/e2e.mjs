/** Drives the built app in Chromium: `npm run build && npm run e2e`. Screenshots land in test-output/. */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
let pw; try { pw = createRequire(import.meta.url)('playwright'); } catch { pw = createRequire('/opt/node-tools/')('playwright'); }
mkdirSync('test-output', { recursive: true });
const server = spawn('npx', ['vite', 'preview', '--port', '4199', '--strictPort', '--bypass-lock'], { stdio: 'ignore', detached: true }), tmp = mkdtempSync(join(tmpdir(), 'slav-')); let repo;
const browser = await pw.chromium.launch({ args: ['--enable-unsafe-swiftshader'] }), errors = [], ok = m => console.log('ok  ', m);
async function open(opts) {
  const ctx = await browser.newContext(opts), page = await ctx.newPage(); page.setDefaultTimeout(12000); page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  for (let i = 0; ; i++) try { await page.goto('http://localhost:4199/'); break; } catch (e) { if (i > 40) throw e; await new Promise(r => setTimeout(r, 250)); }
  await page.getByRole('button', { name: 'I am 18 or older' }).click(); await page.waitForFunction(() => window.slav?.actors.length && window.slav.actors.every(Boolean)); return page;
}
const go = (p, name) => p.evaluate(async n => { const a = window.slav; await a.open(a.scenes.find(s => s.name === n)); a.focus('right'); }, name);
async function desktop() {
  const p = await open({ viewport: { width: 1360, height: 800 } }); await go(p, 'Poke contest'); await p.waitForTimeout(700);
  const poke = await p.evaluate(async () => { const a = window.slav; let caps = 0; a.play(false); for (let t = 0; t < 2; t += 0.1) { a.seek(t); await new Promise(r => setTimeout(r, 120)); const n = a.actors[0].uniforms.uCapN.value; if (n > caps) { caps = n; window.best = t; } } a.seek(window.best); return { caps, springs: a.actors[0].soft.springs.length, colliders: a.actors[0].soft.capsules.length }; });
  assert(poke.caps > 0 && poke.springs >= 5 && poke.colliders > 10, JSON.stringify(poke)); await p.waitForTimeout(500); await p.screenshot({ path: 'test-output/desktop-contact.png' }); ok(`physics ${JSON.stringify(poke)}`);
  await go(p, 'Dance'); await p.evaluate(() => window.slav.play(true)); const t0 = await p.evaluate(() => window.slav.time); await p.waitForTimeout(600); assert((await p.evaluate(() => window.slav.time)) !== t0); ok('playback');
  const width = () => p.evaluate(() => { const g = window.slav.actors[0].parts[0].mesh.geometry; g.computeBoundingBox(); return g.boundingBox.max.x; });
  const w0 = await width(), arms = p.locator('.slider', { hasText: 'Shoulders' }).locator('input[type=number]'); await arms.fill('100'); await arms.press('Enter'); await p.waitForTimeout(500); assert((await width()) > w0 - 1e-3); const st = await p.evaluate(() => window.slav.cast[0].sliders.Shoulders); assert.equal(st, 100);
  await p.getByTitle('Undo (Ctrl+Z)').click(); await p.waitForTimeout(400); assert.equal(await p.evaluate(() => window.slav.cast[0].sliders.Shoulders), undefined); ok('sliders and undo');
  await p.getByRole('button', { name: 'Animate' }).first().click(); await p.getByRole('button', { name: 'Pose joints' }).click(); await p.evaluate(() => window.slav.select(0, 'NPC Head [Head]')); await p.waitForTimeout(200); const bend = p.locator('.slider', { hasText: 'Bend Y' }).locator('input[type=number]'); await bend.fill('40'); await bend.press('Enter'); await p.waitForTimeout(300);
  assert.equal(await p.evaluate(() => window.slav.peekLayer()['NPC Head [Head]'].length), 1); await p.screenshot({ path: 'test-output/desktop-pose.png' });
  const [dl] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => window.slav.exportHkx(8))]); assert.equal(dl.suggestedFilename(), 'demo_dance_A1_S1.hkx'); const [glb] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => window.slav.exportGlb())]); assert(/\.glb$/.test(glb.suggestedFilename())); await dl.saveAs(join(tmp, 'edited_A1_S1.hkx')); ok('pose edit, HKX and GLB export');
  await p.evaluate(async () => { const a = window.slav; await a.mergeScene(a.scenes.find(s => s.name === 'Good hound')); a.focus(); }); assert.equal(await p.evaluate(() => window.slav.actors.length), 3); ok('combined scene across species');
  await p.locator('.lib input[type=search]').fill('actors:3 group'); await p.waitForTimeout(300); assert.equal(await p.locator('.lib .item').count(), 1); ok('search');

  // import: the exported HKX comes back as a pack, in zip and 7z form
  const hkx = await (await import('node:fs/promises')).readFile(join(tmp, 'edited_A1_S1.hkx')), inside = 'My Mod/Data/meshes/actors/demo_mannequin/animations/mine/'; writeFileSync(join(tmp, 'mine.zip'), zipSync({ [`${inside}edited_A1_S1.hkx`]: hkx, [`${inside}readme.txt`]: strToU8('hi') }));
  const imp = async f => { const [ch] = await Promise.all([p.waitForEvent('filechooser'), p.getByRole('button', { name: 'Import files…' }).click()]); await ch.setFiles(f); await p.waitForFunction(() => document.querySelector('.toast')); await p.waitForTimeout(600); };
  await p.getByRole('button', { name: 'Mods' }).first().click(); await imp(join(tmp, 'mine.zip')); assert(await p.evaluate(() => window.slav.scenes.some(s => s.pack === 'mine' && s.name === 'edited'))); ok('zip import');
  let seven = true; try { execFileSync('python3', ['-c', 'import py7zr,sys\nwith py7zr.SevenZipFile(sys.argv[1],"w") as z: z.write(sys.argv[2],"meshes/actors/demo_mannequin/animations/seven/s_A1_S1.hkx")', join(tmp, 's.7z'), join(tmp, 'edited_A1_S1.hkx')], { stdio: 'ignore' }); } catch { seven = false; }
  if (seven) { await imp(join(tmp, 's.7z')); assert(await p.evaluate(() => window.slav.scenes.some(s => s.pack === 'seven')), 'seven'); ok('7z import'); } else console.log('skip 7z import (py7zr is not installed)');
  // a mod with an installer: the dialog offers the choice, the file lands at its destination, and the choice can be changed later
  const opt = (n, d) => `<plugin name="${n}"><files><folder source="${d}" destination="meshes\\actors\\demo_mannequin\\animations"/></files><typeDescriptor><type name="Optional"/></typeDescriptor></plugin>`;
  writeFileSync(join(tmp, 'fomod.zip'), zipSync({ 'fomod/ModuleConfig.xml': strToU8(`<config><installSteps><installStep name="Main"><optionalFileGroups><group name="Version" type="SelectExactlyOne"><plugins>${opt('First', '01')}${opt('Second', '02')}</plugins></group></optionalFileGroups></installStep></installSteps></config>`), '01/first/f_A1_S1.hkx': hkx, '02/second/g_A1_S1.hkx': hkx }));
  const packs = n => p.waitForFunction(x => window.slav.scenes.some(s => s.pack === x), n); await imp(join(tmp, 'fomod.zip')); await packs('first'); await p.locator('dialog.installer').getByText('Second').click(); await p.screenshot({ path: 'test-output/desktop-installer.png' }); await p.getByRole('button', { name: 'Apply' }).click(); await packs('second'); assert(!(await p.evaluate(() => window.slav.scenes.some(s => s.pack === 'first'))));
  await p.getByRole('button', { name: 'Options…' }).click(); await p.getByRole('button', { name: 'Use defaults' }).click(); await packs('first'); ok('installer options');
  await go(p, 'Good hound'); await p.evaluate(() => window.slav.select(1)); await p.getByRole('button', { name: 'Actors', exact: true }).first().click(); await p.locator('.field', { hasText: 'Body mesh' }).locator('button').click(); await p.locator('dialog .pick', { hasText: 'hound.nif' }).click(); await p.waitForFunction(() => window.slav.cast[1].parts?.[0].endsWith('hound.nif') && window.slav.actors[1]); ok('creature body picker'); await p.getByRole('button', { name: 'Mods' }).first().click();
  mkdirSync(join(tmp, 'mods')); writeFileSync(join(tmp, 'mods', 'Remote pack.zip'), zipSync({ 'meshes/actors/demo_mannequin/animations/remote/r_A1_S1.hkx': hkx })); execFileSync('node', ['tools/repo.mjs', 'build', join(tmp, 'mods'), join(tmp, 'repo')]); repo = spawn('node', ['tools/repo.mjs', 'serve', join(tmp, 'repo'), '--port', '8799'], { stdio: 'ignore' });
  await p.waitForTimeout(700); await p.getByRole('button', { name: 'Add repository…' }).click(); await p.locator('dialog input').fill('localhost:8799'); await p.getByRole('button', { name: 'OK' }).click(); await p.getByRole('button', { name: 'Download', exact: true }).click(); await p.waitForFunction(() => window.slav.scenes.some(s => s.pack === 'remote')); await p.waitForTimeout(400); await p.screenshot({ path: 'test-output/desktop-mods.png' }); ok('repository download with checksum');
  await p.waitForTimeout(1000); await p.reload(); await p.waitForFunction(() => window.slav?.scenes.some(s => s.pack === 'remote') && window.slav.actors.length === 2); ok('library and session survive a reload');
  // the example mod: plugin, environment and physics rule
  const { readFileSync } = await import('node:fs'), ex = f => readFileSync(`examples/plugin/slav/${f}`); writeFileSync(join(tmp, 'example.zip'), zipSync(Object.fromEntries(['plugins/turntable.js', 'environments/sunset.json', 'physics/hound-tail.json'].map(f => [`slav/${f}`, ex(f)]))));
  await p.getByRole('button', { name: 'Mods' }).first().click(); await imp(join(tmp, 'example.zip')); await p.locator('.toggle', { hasText: 'turntable.js' }).locator('input').click(); await p.getByRole('button', { name: 'Turntable' }).first().click(); await p.getByRole('button', { name: 'Scene', exact: true }).first().click(); await p.getByRole('button', { name: 'Sunset' }).click(); await go(p, 'Good hound'); await p.waitForTimeout(300); assert(await p.evaluate(() => window.slav.actors[1].soft.springs.some(s => s.rule.id === 'Hound tail'))); ok('example mod');
  await p.context().close();
}
async function phone() {
  const m = await open({ ...pw.devices['Pixel 7'] }); await go(m, 'Good hound'); await m.evaluate(() => window.slav.focus('left')); await m.waitForTimeout(700); await m.screenshot({ path: 'test-output/phone.png' });
  for (const [tab, f] of [['Actors', 'actors'], ['Library', 'library'], ['Animate', 'animate'], ['Scene', 'scene']]) { await m.locator('.mnav').getByRole('button', { name: tab }).tap(); await m.waitForTimeout(450); await m.screenshot({ path: `test-output/phone-${f}.png` }); }
  assert.equal(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true); await m.setViewportSize({ width: 860, height: 390 }); await m.waitForTimeout(500); await m.screenshot({ path: 'test-output/phone-landscape.png' }); ok('phone layout');
}
try {
  await Promise.all([desktop(), phone()]);
  assert.deepEqual(errors, []); console.log('all passed');
} catch (e) { console.error(e, errors); process.exitCode = 1; } finally { await browser.close(); repo?.kill(); process.kill(-server.pid); }
