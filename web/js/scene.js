// Environments (Studio / Dungeon / any Skyrim interior cell e.g. the Bannered Mare tavern) + user light manager.
import * as THREE from 'three';

import { loadNIF, sweepTextures } from './nif.js';
import { dispose } from './actor.js';
import { vfs } from './vfs.js';
import { getIndex, cellRefs } from './esm.js';

export const ENVS = {
  'Tavern (Bannered Mare)': { cell: 'WhiterunBanneredMare' },
  'Tavern (Sleeping Giant Inn)': { cell: 'RiverwoodSleepingGiantInn' },
  'Studio (bright)': { build: studio },
  'Dungeon (open hall)': { build: dungeon },
  'Void': { build: (env) => { env.app.scene.background = new THREE.Color(0x202024); env.ambient(0x8890a0, 1.2); } },
};

export class Environment {
  constructor(app) { this.app = app; this.group = new THREE.Group(); this.group.name = 'environment'; app.world.add(this.group); this.lights = []; this.fx = { fog: 0, exposure: 1 }; }
  clear() { for (const c of [...this.group.children]) { this.group.remove(c); dispose(c); } sweepTextures(this.app.scene); this.app.scene.fog = null; }
  ambient(c, i) { const h = new THREE.HemisphereLight(c, 0x302820, i); h.userData.base = i; h.position.set(0, 0, 1); this.group.add(h); this.hemi = h; }
  async load(name, log = () => { }) {
    this.clear(); const e = ENVS[name] || { cell: name };
    this.name = name;
    if (e.build) return e.build(this);
    try { await this.loadCell(e.cell, log); } catch (err) { console.warn(err); log('Cell failed: ' + err.message + ' — using dungeon'); dungeon(this); }
  }
  async listCells(log) { const idx = await getIndex(log); return idx.cells.filter(c => c.o && c.e && (!c.k || vfs.index.has(c.k))).map(c => c.e).sort(); }
  async loadCell(edid, log) {
    const idx = await getIndex(log), cell = idx.cells.find(c => c.e.toLowerCase() === edid.toLowerCase());
    if (!cell) throw new Error('No cell ' + edid);
    log('Loading cell ' + edid);
    const refs = cell.j ? await (await fetch('/user/' + cell.j)).json() : await cellRefs(idx, cell), cache = new Map();
    const g = new THREE.Group(); g.name = 'cell:' + edid; this.group.add(g);
    const box = new THREE.Box3(); let nl = 0;
    this.app.scene.background = new THREE.Color(0x0b0a09);
    const L = cell.l, amb = L ? new THREE.Color(...L[0].map(x => x / 255)).lerp(new THREE.Color(...L[1].map(x => x / 255)), 0.5) : new THREE.Color(0x806a55);
    const hsl = amb.getHSL({}); amb.setHSL(hsl.h, hsl.s, Math.max(hsl.l, 0.35)); this.ambient(amb, 1.6);
    let done = 0;
    await Promise.all(refs.map(async ref => {
      const o = new THREE.Group(); o.position.fromArray(ref.pos); o.rotation.set(-ref.rot[0], -ref.rot[1], -ref.rot[2], 'ZYX'); o.scale.setScalar(ref.scale);
      g.add(o); box.expandByPoint(o.position);
      if (ref.light && nl < 14 && ref.type === 'LIGH') { nl++;
        const [rad, col, fl] = ref.light, pl = new THREE.PointLight(new THREE.Color(col[0] / 255, col[1] / 255, col[2] / 255), 4, rad * this.app.unit * 1.8, 1.2);
        pl.userData.flicker = !!(fl & 0x08 | fl & 0x200); pl.userData.base = pl.intensity; o.add(pl); }
      if (!ref.model || /marker|fx\/|effects\/fx/i.test(ref.model)) return;
      const p = 'meshes/' + ref.model;
      if (!cache.has(p)) cache.set(p, loadNIF(p, { skinned: false }).catch(() => null));
      const src = await cache.get(p); if (!src) return;
      const c = src.clone(true); c.traverse(m => { if (m.isMesh) { m.castShadow = false; m.receiveShadow = true; if (m.material.userData.effect) m.visible = false; } }); o.add(c);
      if (++done % 50 === 0) log(`Cell objects ${done}/${refs.length}`);
    }));
    // stage origin: centroid of floor pieces (falls back to bbox centre); then raycast down to find the floor surface
    const floors = refs.filter(r => /floor/i.test(r.model || '')), ctr = new THREE.Vector3();
    if (floors.length) { // pick the most open floor spot (farthest from furniture/pillars/clutter)
      const obst = refs.filter(r => r.model && !/floor|ceil|roof|marker|rug|carpet/i.test(r.model)).map(r => r.pos);
      let best = -1; for (const f of floors) for (const [dx, dy] of [[0, 0], [64, 0], [-64, 0], [0, 64], [0, -64]]) {
        const x = f.pos[0] + dx, y = f.pos[1] + dy; let d = Infinity; for (const o of obst) if (Math.abs(o[2] - f.pos[2]) < 200) d = Math.min(d, Math.hypot(o[0] - x, o[1] - y));
        if (d > best) { best = d; ctr.set(x, y, f.pos[2]); } }
    } else box.getCenter(ctr);
    this.app.scene.updateMatrixWorld(true);
    const ray = new THREE.Raycaster(this.group.localToWorld(new THREE.Vector3(ctr.x, ctr.y, ctr.z + 150)), new THREE.Vector3(0, -1, 0), 0, 10);
    const zs = ray.intersectObject(g, true).filter(x => x.object.isMesh && x.object.visible && !x.object.material.transparent).map(x => this.group.worldToLocal(x.point.clone()).z).filter(z => z > ctr.z - 60);
    const fz = zs.length ? Math.min(...zs) : (floors[0]?.pos[2] ?? box.min.z);
    g.position.set(-ctr.x, -ctr.y, -fz);
    if (!this.app.lights.list.length) { this.app.lights.add('spot', { pos: [90, -160, 260], color: 0xffe2b8, intensity: 14 }); this.app.lights.add('point', { pos: [-120, 80, 160], color: 0xffb070, intensity: 6, shadow: false }); }
    this.app.scene.fog = null; log(`Loaded ${edid}: ${refs.length} refs`);
  }
  update(t) { this.group.traverse(l => { if (l.isPointLight && l.userData.flicker) l.intensity = l.userData.base * (0.85 + 0.15 * Math.sin(t * 9 + l.id) * Math.sin(t * 5.3 + l.id * 2)); }); }
}

function tex(draw, size = 512) { const c = document.createElement('canvas'); c.width = c.height = size; draw(c.getContext('2d'), size); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t; }
function noise(ctx, s, base, v, n = 6000) { ctx.fillStyle = base; ctx.fillRect(0, 0, s, s); for (let i = 0; i < n; i++) { const a = Math.random() * v; ctx.fillStyle = `rgba(0,0,0,${a})`; ctx.fillRect(Math.random() * s, Math.random() * s, 2 + Math.random() * 6, 2 + Math.random() * 6); } }

function studio(env) {
  const { app } = env; app.scene.background = new THREE.Color(0xe9e9ee);
  const mat = new THREE.MeshStandardMaterial({ color: 0xf2f2f5, roughness: 0.9 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(2000, 2000), mat); floor.receiveShadow = true; env.group.add(floor);
  // curved cyclorama wall
  const shape = new THREE.Shape(); const R = 250; shape.moveTo(0, 0);
  const geo = new THREE.CylinderGeometry(900, 900, 900, 48, 1, true, Math.PI * 0.75, Math.PI * 1.5);
  const wall = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xf4f4f7, roughness: 1, side: THREE.BackSide })); wall.rotation.x = Math.PI / 2; wall.position.z = 450; env.group.add(wall);
  env.ambient(0xffffff, 1.6);
  const key = new THREE.DirectionalLight(0xfff4e8, 2.2); key.position.set(250, -300, 450); key.castShadow = true;
  Object.assign(key.shadow.camera, { left: -200, right: 200, top: 200, bottom: -200, near: 10, far: 1500 }); key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0005; key.shadow.normalBias = 0.6;
  env.group.add(key); env.group.add(key.target);
  const rim = new THREE.DirectionalLight(0xd8e6ff, 1.0); rim.position.set(-300, 300, 300); env.group.add(rim);
}

function dungeon(env) {
  const { app } = env; app.scene.background = new THREE.Color(0x07080a);
  const stone = tex((c, s) => { noise(c, s, '#5a554e', 0.25, 9000); c.strokeStyle = 'rgba(0,0,0,0.55)'; c.lineWidth = 4; for (let y = 0; y < s; y += 64) { c.beginPath(); c.moveTo(0, y); c.lineTo(s, y); c.stroke(); for (let x = (y / 64 % 2) * 64; x < s; x += 128) { c.beginPath(); c.moveTo(x, y); c.lineTo(x, y + 64); c.stroke(); } } });
  const floorT = tex((c, s) => { noise(c, s, '#4a463f', 0.3, 12000); c.strokeStyle = 'rgba(0,0,0,0.5)'; c.lineWidth = 3; for (let i = 0; i <= s; i += 128) { c.beginPath(); c.moveTo(i, 0); c.lineTo(i, s); c.moveTo(0, i); c.lineTo(s, i); c.stroke(); } });
  floorT.repeat.set(12, 12); stone.repeat.set(10, 3);
  const W = 1400, H = 520;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, W), new THREE.MeshStandardMaterial({ map: floorT, roughness: 0.95 })); floor.receiveShadow = true; env.group.add(floor);
  const wm = new THREE.MeshStandardMaterial({ map: stone, roughness: 1 });
  for (let i = 0; i < 4; i++) { const w = new THREE.Mesh(new THREE.PlaneGeometry(W, H), wm); const a = i * Math.PI / 2; w.position.set(Math.sin(a) * W / 2, -Math.cos(a) * W / 2, H / 2); w.rotation.set(Math.PI / 2, 0, a, 'ZXY'); w.receiveShadow = true; env.group.add(w); }
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(W, W), wm); ceil.position.z = H; ceil.rotation.x = Math.PI; env.group.add(ceil);
  const pm = new THREE.MeshStandardMaterial({ map: stone, roughness: 1 });
  for (const x of [-350, 350]) for (const y of [-350, 0, 350]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(38, 44, H, 16), pm); p.rotation.x = Math.PI / 2; p.position.set(x, y, H / 2); p.castShadow = p.receiveShadow = true; env.group.add(p);
    const l = new THREE.PointLight(0xff9a4a, 2.5, 600, 1.4); l.position.set(x + (x > 0 ? -50 : 50), y, 190); l.userData.flicker = true; l.userData.base = 2.5; env.group.add(l);
    const f = new THREE.Mesh(new THREE.SphereGeometry(5, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffb060 })); f.position.copy(l.position); env.group.add(f); }
  env.ambient(0x40485a, 0.6);
  const top = new THREE.SpotLight(0xbfd0ff, 6, 1400, 0.45, 0.6, 1); top.position.set(0, 0, H - 10); top.castShadow = true; top.shadow.mapSize.set(2048, 2048); top.shadow.bias = -0.0004; env.group.add(top); env.group.add(top.target);
}

// ---- user lights ----
let lid = 0;
export class LightManager {
  constructor(app) { this.app = app; this.list = []; }
  add(type = 'spot', o = {}) {
    const color = new THREE.Color(o.color || 0xffffff);
    const l = type === 'spot' ? new THREE.SpotLight(color, o.intensity ?? 12, o.distance ?? 25, o.angle ?? 0.5, o.penumbra ?? 0.5, 1.2) : new THREE.PointLight(color, o.intensity ?? 6, o.distance ?? 15, 1.2);
    l.castShadow = o.shadow ?? (type === 'spot'); if (l.castShadow) { l.shadow.mapSize.set(1024, 1024); l.shadow.bias = -0.0005; l.shadow.normalBias = 0.5; }
    const holder = new THREE.Group(); holder.name = `${type} light ${++lid}`; holder.position.fromArray(o.pos || [120, -150, 230]); holder.add(l);
    if (type === 'spot') { l.target.position.set(0, 0, -1); holder.add(l.target); holder.lookAt?.(0, 0, 0); }
    const helper = new THREE.Mesh(type === 'spot' ? new THREE.ConeGeometry(6, 14, 12) : new THREE.SphereGeometry(5, 12, 8), new THREE.MeshBasicMaterial({ color }));
    if (type === 'spot') helper.rotation.x = -Math.PI / 2; helper.userData.lightHolder = holder; holder.add(helper);
    const vol = type === 'spot' ? volumeCone(l) : null; if (vol) holder.add(vol);
    holder.userData = { light: l, type, helper, vol }; this.app.world.add(holder);
    // aim spot toward stage center
    if (type === 'spot') { const t = new THREE.Vector3(0, 0, 60); this.aim(holder, t); }
    this.list.push(holder); return holder;
  }
  aim(holder, target) { const m = new THREE.Matrix4().lookAt(holder.position, target, new THREE.Vector3(0, 0, 1)); holder.quaternion.setFromRotationMatrix(m); }
  remove(h) { h.removeFromParent(); this.list = this.list.filter(x => x !== h); }
  setColor(h, c) { h.userData.light.color.set(c); h.userData.helper.material.color.set(c); if (h.userData.vol) h.userData.vol.material.uniforms.color.value.set(c); }
  setHelpers(v) { for (const h of this.list) h.userData.helper.visible = v; }
  update() { for (const h of this.list) { const v = h.userData.vol; if (v) { const l = h.userData.light; v.visible = this.volumetric && h.visible; v.material.uniforms.color.value.copy(l.color); v.material.uniforms.k.value = this.volStrength * l.intensity / 8; const len = l.distance / this.app.unit * 0.35, rad = Math.tan(l.angle) * len; v.scale.set(rad, rad, len); } } }
}
// Fake volumetric beam: additive cone with soft edge falloff
function volumeCone(l) {
  const g = new THREE.ConeGeometry(1, 1, 32, 1, true); g.translate(0, -0.5, 0); g.rotateX(-Math.PI / 2 + Math.PI); // apex at origin pointing -Z
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { color: { value: new THREE.Color() }, k: { value: 0.3 } },
    vertexShader: `varying vec3 vN; varying vec3 vV; varying float vZ; void main(){ vZ = -position.z; vec4 mv = modelViewMatrix*vec4(position,1.); vV = normalize(-mv.xyz); vN = normalize(normalMatrix*normal); gl_Position = projectionMatrix*mv; }`,
    fragmentShader: `uniform vec3 color; uniform float k; varying vec3 vN; varying vec3 vV; varying float vZ; void main(){ float e = pow(abs(dot(vN, vV)), 2.0); float f = (1.0 - clamp(vZ, 0., 1.)); gl_FragColor = vec4(color * e * f * k * 0.35, 1.0); }` });
  const mesh = new THREE.Mesh(g, m); mesh.visible = false; mesh.raycast = () => { }; return mesh;
}
