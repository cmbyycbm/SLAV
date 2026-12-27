// NIF reader (Skyrim LE bsver 83 / SE bsver 100) -> THREE objects. Supports NiNode family, BSTriShape family,
// NiTriShape/NiTriStrips, skinning (NiSkinInstance/NiSkinData/NiSkinPartition), lighting/effect shaders, alpha.
import * as THREE from 'three';
import { Reader, vfs, norm } from './vfs.js';
import { parseDDS } from './dds.js';

export function parseNIF(buf) {
  const r = new Reader(buf);
  let line = ''; while (r.u8[r.o] !== 10) line += String.fromCharCode(r.u8[r.o++]); r.o++;
  const ver = r.u32(); r.u8_(); const user = r.u32(), nb = r.u32();
  let bsver = 0;
  if (user >= 3) { bsver = r.u32(); const ss = () => r.str(r.u8_()); ss(); if (bsver > 130) r.u32(); if (bsver < 131) ss(); ss(); if (bsver >= 103) ss(); }
  const types = []; for (let i = r.u16(); i > 0; i--) types.push(r.str(r.u32()));
  const ti = []; for (let i = 0; i < nb; i++) ti.push(r.u16() & 0x7FFF);
  const sizes = []; for (let i = 0; i < nb; i++) sizes.push(r.u32());
  const strings = []; const ns = r.u32(); r.u32(); for (let i = 0; i < ns; i++) strings.push(r.str(r.u32()));
  for (let i = r.u32(); i > 0; i--) r.u32();
  const ctx = { bsver, strings, r };
  const blocks = [];
  for (let i = 0; i < nb; i++) {
    const type = types[ti[i]], start = r.o;
    let b = { type };
    try { const f = P[type] || (/Node$|^NiSwitchNode|^NiBillboardNode|^BSFadeNode|^NiLODNode/.test(type) ? P.NiNode : null); if (f) b = { type, ...f(r, ctx) }; }
    catch (e) { b.err = String(e); }
    b.left = start + sizes[i] - r.o; r.o = start + sizes[i]; blocks.push(b);
  }
  return { bsver, blocks, strings };
}

const S = (r, c) => { const i = r.i32(); return i < 0 ? '' : c.strings[i]; };
const refs = r => { const n = r.u32(), a = []; for (let i = 0; i < n; i++) a.push(r.i32()); return a; };
const net = (r, c) => ({ name: S(r, c), extra: refs(r), ctrl: r.i32() });
const xform = r => ({ rot: r.fa(9), trans: r.fa(3), scale: r.f32() });
const av = (r, c) => { const o = net(r, c); o.flags = c.bsver > 26 ? r.u32() : r.u16(); o.trans = r.fa(3); o.rot = r.fa(9); o.scale = r.f32(); if (c.bsver <= 34) refs(r); o.coll = r.i32(); return o; };

function vertexData(r, desc, n, bsver) {
  const lo = desc.lo, fl = (desc.hi >>> 12) & 0xFFF, vs = (lo & 0xF) * 4;
  const full = bsver < 130 || (fl & 0x400);
  const pos = new Float32Array(n * 3), uv = (fl & 2) ? new Float32Array(n * 2) : null, nrm = (fl & 8) ? new Float32Array(n * 3) : null;
  const col = (fl & 0x20) ? new Float32Array(n * 4) : null, sw = (fl & 0x40) ? new Float32Array(n * 4) : null, si = (fl & 0x40) ? new Uint16Array(n * 4) : null;
  for (let i = 0; i < n; i++) {
    const s = r.o;
    if (fl & 1) { if (full) { pos[i * 3] = r.f32(); pos[i * 3 + 1] = r.f32(); pos[i * 3 + 2] = r.f32(); r.skip(4); } else { pos[i * 3] = r.f16(); pos[i * 3 + 1] = r.f16(); pos[i * 3 + 2] = r.f16(); r.skip(2); } }
    if (fl & 2) { uv[i * 2] = r.f16(); uv[i * 2 + 1] = r.f16(); }
    if (fl & 4) r.skip(4);
    if (fl & 8) { for (let k = 0; k < 3; k++) nrm[i * 3 + k] = r.u8_() / 127.5 - 1; r.skip(1); }
    if (fl & 0x10) r.skip(4);
    if (fl & 0x20) { for (let k = 0; k < 4; k++) col[i * 4 + k] = r.u8_() / 255; }
    if (fl & 0x40) { for (let k = 0; k < 4; k++) sw[i * 4 + k] = r.f16(); for (let k = 0; k < 4; k++) si[i * 4 + k] = r.u8_(); }
    r.o = s + vs;
  }
  return { pos, uv, nrm, col, sw, si, n };
}
const tris = (r, n) => { const t = new Uint16Array(n * 3); for (let i = 0; i < n * 3; i++) t[i] = r.u16(); return t; };

const timeCtl = r => { const o = { next: r.i32() }; r.u16(); o.freq = r.f32(); o.phase = r.f32(); o.start = r.f32(); o.stop = r.f32(); o.target = r.i32(); return o; };
const keys = (r, dim) => { const n = r.u32(); if (!n) return null; const type = r.u32(), o = { t: [], v: [], step: type === 5 }; for (let i = 0; i < n; i++) { o.t.push(r.f32()); o.v.push(r.fa(dim)); if (type === 2) r.skip(dim * 8); else if (type === 3) r.skip(12); } return o; };

const P = {
  NiNode(r, c) { const o = av(r, c); o.children = refs(r); return o; },
  BSTriShape(r, c) {
    const o = av(r, c); r.skip(16); if (c.bsver >= 155) r.skip(24);
    o.skin = r.i32(); o.shader = r.i32(); o.alpha = r.i32();
    o.desc = { lo: r.u32(), hi: r.u32() };
    const save = r.o;
    // SSE stores triangle count as u32? try u32 then u16 layout, validate against data size
    for (const wide of c.bsver >= 130 ? [true, false] : [false, true]) {
      r.o = save; const nt = wide ? r.u32() : r.u16(), nv = r.u16(), ds = r.u32(), vs = (o.desc.lo & 0xF) * 4;
      if (ds === 0 || ds === nv * vs + nt * 6) { o.nt = nt; o.nv = nv; o.ds = ds; break; }
    }
    if (o.ds) { o.v = vertexData(r, o.desc, o.nv, c.bsver); o.tris = tris(r, o.nt); }
    if (c.bsver === 100) { const pds = r.u32(); if (pds) r.skip(o.nv * 12 + o.nt * 6); }
    return o;
  },
  NiSkinInstance(r) { return { data: r.i32(), part: r.i32(), root: r.i32(), bones: refs(r) }; },
  NiSkinData(r) {
    const o = { xf: xform(r), bones: [] }; const nb = r.u32(), hw = r.u8_();
    for (let i = 0; i < nb; i++) { const b = { xf: xform(r) }; r.skip(16); const nv = r.u16(); b.w = [];
      if (hw) for (let k = 0; k < nv; k++) b.w.push([r.u16(), r.f32()]); o.bones.push(b); }
    return o;
  },
  NiSkinPartition(r, c) {
    const np = r.u32(), o = { parts: [] };
    if (c.bsver === 100) { const ds = r.u32(), vs = r.u32(); const desc = { lo: r.u32(), hi: r.u32() }; o.v = vertexData(r, desc, vs ? ds / vs : 0, c.bsver); }
    for (let p = 0; p < np; p++) {
      const nv = r.u16(), nt = r.u16(), nbn = r.u16(), nst = r.u16(), nw = r.u16();
      const q = { bones: [] }; for (let i = 0; i < nbn; i++) q.bones.push(r.u16());
      if (r.u8_()) { q.map = new Uint16Array(nv); for (let i = 0; i < nv; i++) q.map[i] = r.u16(); }
      if (r.u8_()) { q.w = new Float32Array(nv * nw); for (let i = 0; i < nv * nw; i++) q.w[i] = r.f32(); }
      const sl = []; for (let i = 0; i < nst; i++) sl.push(r.u16());
      if (r.u8_()) {
        if (!nst) q.tris = tris(r, nt);
        else { const t = []; for (const L of sl) { const s = []; for (let i = 0; i < L; i++) s.push(r.u16());
          for (let i = 2; i < L; i++) { const a = s[i - 2], b = s[i - 1], d = s[i]; if (a === b || b === d || a === d) continue; i & 1 ? t.push(a, d, b) : t.push(a, b, d); } } q.tris = Uint16Array.from(t); }
      }
      if (r.u8_()) { q.bi = new Uint8Array(nv * nw); for (let i = 0; i < nv * nw; i++) q.bi[i] = r.u8_(); }
      q.nw = nw;
      if (c.bsver > 34) r.skip(2);
      if (c.bsver === 100) { r.skip(8); q.tcopy = tris(r, nt); }
      o.parts.push(q);
    }
    return o;
  },
  NiTriShapeData(r, c) {
    const o = {}; r.i32(); const nv = r.u16(); r.skip(2);
    if (r.u8_()) o.pos = Float32Array.from(r.fa(nv * 3));
    const fl = r.u16(); r.u32(); // BS vector flags + material CRC (20.2.0.7)
    if (r.u8_()) o.nrm = Float32Array.from(r.fa(nv * 3));
    if (fl & 4096 && o.nrm) r.skip(nv * 24);
    r.skip(16);
    if (r.u8_()) o.col = Float32Array.from(r.fa(nv * 4));
    if (fl & 1) o.uv = Float32Array.from(r.fa(nv * 2));
    r.skip(2); r.i32();
    const nt = r.u16(); r.u32(); if (r.u8_()) o.tris = tris(r, nt);
    o.nv = nv; return o;
  },
  NiTriShape(r, c) {
    const o = av(r, c); o.data = r.i32(); o.skin = r.i32(); const nm = r.u32(); r.skip(nm * 8); r.i32(); r.u8_();
    if (c.bsver > 34) { o.shader = r.i32(); o.alpha = r.i32(); } return o;
  },
  BSLightingShaderProperty(r, c) {
    const st = c.bsver < 130 ? r.u32() : 0; const o = net(r, c); o.st = st;
    o.f1 = r.u32(); o.f2 = r.u32(); o.uvo = r.fa(2); o.uvs = r.fa(2); o.ts = r.i32();
    o.emis = r.fa(3); o.emisMul = r.f32(); r.u32(); o.alpha = r.f32(); r.f32(); o.gloss = r.f32(); o.spec = r.fa(3); o.specStr = r.f32(); r.skip(8);
    if (st === 5 || st === 6) o.tint = r.fa(3);
    return o;
  },
  BSEffectShaderProperty(r, c) { const o = net(r, c); o.f1 = r.u32(); o.f2 = r.u32(); o.uvo = r.fa(2); o.uvs = r.fa(2); o.tex = r.str(r.u32()); r.skip(4 + 16); o.color = r.fa(4); o.mult = r.f32(); r.f32(); o.pal = r.str(r.u32()); return o; },
  BSShaderTextureSet(r) { const n = r.i32(), t = []; for (let i = 0; i < n; i++) t.push(r.str(r.u32())); return { tex: t }; },
  NiAlphaProperty(r, c) { const o = net(r, c); o.flags = r.u16(); o.thr = r.u8_(); return o; },
  // keyframe animation stored in the model itself (spinning, swinging, opening props)
  NiTransformController(r) { const o = timeCtl(r); o.interp = r.i32(); return o; },
  NiControllerManager(r) { const o = timeCtl(r); r.u8_(); o.seqs = refs(r); return o; },
  NiControllerSequence(r, c) { const o = { name: S(r, c), items: [] }; const n = r.u32(); r.u32();
    for (let i = 0; i < n; i++) { const q = { interp: r.i32() }; r.i32(); r.u8_(); q.node = S(r, c); r.skip(4); q.type = S(r, c); r.skip(8); o.items.push(q); }
    r.f32(); r.i32(); o.cycle = r.u32(); o.freq = r.f32(); o.start = r.f32(); o.stop = r.f32(); return o; },
  NiTransformInterpolator(r) { const o = { t: r.fa(3), q: r.fa(4), s: r.f32() }; o.data = r.i32(); return o; },
  NiTransformData(r) { const o = {}, n = r.u32();
    if (n) { const type = r.u32(); if (type === 4) o.xyz = [keys(r, 1), keys(r, 1), keys(r, 1)]; else { o.rot = { t: [], v: [] }; for (let i = 0; i < n; i++) { o.rot.t.push(r.f32()); o.rot.v.push(r.fa(4)); if (type === 3) r.skip(12); } } }
    o.pos = keys(r, 3); o.scl = keys(r, 1); return o; },
  NiStringExtraData(r, c) { return { name: S(r, c), value: S(r, c) }; },
};
P.NiKeyframeController = P.NiTransformController; P.NiKeyframeData = P.NiTransformData;
P.BSDismemberSkinInstance = (r, c) => { const o = P.NiSkinInstance(r, c); o.slots = []; for (let i = r.u32(); i > 0; i--) { r.u16(); o.slots.push(r.u16()); } return o; }; // body slots: 30 head, 32 body, 33 hands, 37 feet…
P.BSSubIndexTriShape = P.BSMeshLODTriShape = P.BSLODTriShape = P.BSTriShape;
P.BSDynamicTriShape = (r, c) => { const o = P.BSTriShape(r, c); const n = r.u32() / 16; if (n) { o.dyn = new Float32Array(n * 3); for (let i = 0; i < n; i++) { o.dyn[i * 3] = r.f32(); o.dyn[i * 3 + 1] = r.f32(); o.dyn[i * 3 + 2] = r.f32(); r.f32(); } } return o; };
P.NiTriStrips = P.NiTriShape;
P.NiTriStripsData = (r, c) => { // reuse geometry header then strips
  const o = {}; r.i32(); const nv = r.u16(); r.skip(2);
  if (r.u8_()) o.pos = Float32Array.from(r.fa(nv * 3)); const fl = r.u16(); r.u32();
  if (r.u8_()) o.nrm = Float32Array.from(r.fa(nv * 3)); if (fl & 4096 && o.nrm) r.skip(nv * 24); r.skip(16);
  if (r.u8_()) o.col = Float32Array.from(r.fa(nv * 4)); if (fl & 1) o.uv = Float32Array.from(r.fa(nv * 2)); r.skip(2); r.i32();
  r.u16(); const ns = r.u16(), L = []; for (let i = 0; i < ns; i++) L.push(r.u16());
  const t = []; if (r.u8_()) for (const n of L) { const s = []; for (let i = 0; i < n; i++) s.push(r.u16());
    for (let i = 2; i < n; i++) { const a = s[i - 2], b = s[i - 1], d = s[i]; if (a === b || b === d || a === d) continue; i & 1 ? t.push(a, d, b) : t.push(a, b, d); } }
  o.tris = Uint16Array.from(t); o.nv = nv; return o;
};

export function nifMatrix(rot, trans, scale) {
  const m = new THREE.Matrix4();
  m.set(rot[0], rot[1], rot[2], trans[0], rot[3], rot[4], rot[5], trans[1], rot[6], rot[7], rot[8], trans[2], 0, 0, 0, 1);
  if (scale !== 1) m.multiply(new THREE.Matrix4().makeScale(scale, scale, scale));
  return m;
}

// ---- textures/materials ----
export const ALPHA_CAP = { v: 0.12 };
const CUTOUT = /hair|fur|feather|fringe|leaf|leaves|lace|brow|lash|plant|tree|grass|web|fern|moss|ivy|straw|hay/i; // Skyrim diffuse alpha often isn't a pure cutout mask; cap alpha-test threshold
const texCache = new Map();
export function loadTexture(path, srgb = true) {
  if (!path) return Promise.resolve(null);
  let p = norm(path); if (!/^(textures|mods)\//.test(p)) p = 'textures/' + p;
  const key = p + srgb;
  if (!texCache.has(key)) texCache.set(key, vfs.get(p).then(b => b ? parseDDS(b, srgb, !srgb && !/actors|armor|clothes/.test(p) ? 256 : undefined) : null).catch(() => null)); // 256: room normal maps, only when decoding in software
  return texCache.get(key);
}
// free every cached texture that nothing in the scene uses any more (freeing one by mistake is harmless: it is uploaded again when drawn)
export function sweepTextures(scene, min = 0) {
  if (texCache.size < min) return; const used = new Set(), see = o => { for (const v of Object.values(o)) if (v?.isTexture) used.add(v); };
  scene.traverse(o => { for (const m of [].concat(o.material || [])) { see(m); see(m.userData); } });
  for (const [k, pr] of texCache) pr.then(t => { if (!used.has(t)) { t?.dispose(); if (texCache.get(k) === pr) texCache.delete(k); } });
}

function makeMaterial(nif, sh, al, opts) {
  const B = nif.blocks, s = B[sh], a = B[al];
  const m = new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0.0 });
  m.userData.nif = true;
  if (s && s.type === 'BSLightingShaderProperty') {
    const ts = B[s.ts], tex = ts ? ts.tex : [];
    if (tex[0]) loadTexture(tex[0]).then(t => { if (t) { t.offset.set(s.uvo[0], s.uvo[1]); t.repeat.set(s.uvs[0], s.uvs[1]); m.map = m.userData.forceMap || t; m.needsUpdate = true; m.userData.onMap?.(); } });
    if (s.f2 & 0x10) m.side = THREE.DoubleSide;
    m.roughness = THREE.MathUtils.clamp(1 - Math.log2(Math.max(2, s.gloss)) / 10, 0.25, 0.95);
    if (s.tint && s.st === 5) m.userData.skinTint = s.tint;
    if (s.st === 6) { m.userData.isHair = true; m.side = THREE.DoubleSide; if (s.tint) m.color.setRGB(...s.tint); } // hair tint shader: grey texture × hair colour, cards seen from both sides
    if (s.st === 2 && tex[2]) loadTexture(tex[2]).then(t => { if (t) { m.emissiveMap = t; m.emissive.setRGB(...s.emis).multiplyScalar(Math.min(2, s.emisMul)); m.needsUpdate = true; } }); // glow map (atronachs, spriggans…)
    else if (s.emisMul > 0 && (s.f1 & 0x400000)) m.emissive.setRGB(...s.emis.map(x => x * s.emisMul * 0.3));
    if (s.alpha < 1) { m.transparent = true; m.opacity = s.alpha; }
    m.userData.texSet = tex;
    if ((s.f1 & 0x8000) || /^textures\\effects\\|_n\.dds$/i.test(tex[0] || '')) m.userData.hide = true; // refraction / heat-haze planes
    if (!tex[0] && s.st !== 1) m.userData.hide = true; // untextured helper shapes (3BA collision 'VirtualGround', '3BCA_*')
    if (/skin|body|hands|feet|head|genital|schlong|vagina|blend|anus|penis|\\sos\\|\\tng\\/i.test(tex[0] || '') && (s.st === 5 || s.f1 & 2 || /genital|schlong|vagina/i.test(tex[0]))) m.userData.isSkin = true;
  } else if (s && s.type === 'BSEffectShaderProperty') {
    return effectMaterial(s, a, opts);
  }
  else m.userData.hide = true; // no material: SMP/CBPC collision proxies ('VirtualGround', 'VirtualBelly', '...Collision') that the game never draws
  if (a && a.type === 'NiAlphaProperty') {
    const tp = (m.userData.texSet || [])[0] || '';
    // diffuse alpha in Skyrim is frequently not a cutout mask, so only alpha-test known cutout textures (edit CUTOUT / ALPHA_CAP)
    if ((a.flags & 0x200) && (CUTOUT.test(tp) || ALPHA_CAP.all)) m.alphaTest = THREE.MathUtils.clamp(a.thr / 255, 0.05, 0.5);
    else if (a.flags & 1) { m.transparent = true; m.depthWrite = false; }
  }
  return m;
}

// unlit effect shader: texture x colour x vertex colour, optional palette lookup (f1 0x10 colour, 0x20 alpha), blend mode from the alpha property
function effectMaterial(s, a, opts) {
  const k = Math.min(1.5, s.mult || 1), m = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, vertexColors: !!opts.hasCol });
  m.userData.nif = m.userData.effect = true; m.opacity = Math.min(1, s.color[3]); const usePal = s.pal && (s.f1 & 0x30);
  if (!usePal) m.color.setRGB(...s.color.slice(0, 3).map(x => x * k));
  if (s.f2 & 0x10) m.side = THREE.DoubleSide;
  if (a?.type === 'NiAlphaProperty') { // destination factor: 0 = one (additive), otherwise ordinary alpha blending
    if ((a.flags & 1) && ((a.flags >> 5) & 15) === 0) m.blending = THREE.AdditiveBlending; else if (!(a.flags & 1)) { m.transparent = false; m.depthWrite = true; }
    if (a.flags & 0x200) m.alphaTest = THREE.MathUtils.clamp(a.thr / 255, 0.02, 0.5);
  }
  if (!s.tex || (s.f1 & 0x8000)) m.userData.hide = true;
  loadTexture(s.tex).then(t => { if (t) { m.map = t; m.needsUpdate = true; } else m.visible = false; });
  if (usePal) { const u = { uPal: { value: null }, uPalV: { value: s.color[0] }, uPalK: { value: k } };
    m.userData.patch = sh => { Object.assign(sh.uniforms, u); sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uPal; uniform float uPalV, uPalK;')
      .replace('#include <map_fragment>', '').replace('#include <color_fragment>', `
      vec4 ft = vec4(1.0); vec4 vc = vec4(1.0);
      #ifdef USE_MAP
        ft = texture2D(map, vMapUv);
      #endif
      #if defined(USE_COLOR_ALPHA)
        vc = vColor;
      #elif defined(USE_COLOR)
        vc.rgb = vColor;
      #endif
      ${s.f1 & 0x10 ? 'diffuseColor.rgb = texture2D(uPal, vec2(ft.g, clamp(uPalV * vc.r, 0.02, 0.98))).rgb * uPalK;' : 'diffuseColor.rgb *= ft.rgb * vc.rgb;'}
      ${s.f1 & 0x20 ? 'diffuseColor.a *= texture2D(uPal, vec2(ft.a, clamp(vc.a, 0.02, 0.98))).a;' : 'diffuseColor.a *= ft.a * vc.a;'}`); };
    m.customProgramCacheKey = () => 'fxpal' + (s.f1 & 0x30); m.onBeforeCompile = m.userData.patch;
    m.visible = false; loadTexture(s.pal).then(t => { if (t) { u.uPal.value = t; m.visible = true; } }); }
  return m;
}

function geometry(nif, blk) {
  const B = nif.blocks, g = new THREE.BufferGeometry();
  let v, idx, skin = null;
  if (blk.v || (blk.type.includes('BS') && blk.skin >= 0)) {
    const si = B[blk.skin], sp = si && B[si.part];
    if (blk.v && blk.v.n) { v = blk.v; idx = blk.tris; }
    else if (sp && sp.v) {
      v = sp.v; const t = [];
      for (const p of sp.parts) { if (p.tcopy) t.push(...p.tcopy); else if (p.tris && p.map) for (const x of p.tris) t.push(p.map[x]); }
      idx = Uint32Array.from(t);
      // note: SSE global vertex buffers already use skin-instance (global) bone indices
    } else return null;
    if (blk.dyn) v = { ...v, pos: blk.dyn };
    g.setAttribute('position', new THREE.BufferAttribute(v.pos, 3));
    if (v.nrm) g.setAttribute('normal', new THREE.BufferAttribute(v.nrm, 3));
    if (v.uv) g.setAttribute('uv', new THREE.BufferAttribute(v.uv, 2));
    if (v.sw && si) { skin = si; g.setAttribute('skinWeight', new THREE.BufferAttribute(v.sw, 4)); g.setAttribute('skinIndex', new THREE.BufferAttribute(v.si, 4)); }
  } else {
    const d = B[blk.data]; if (!d || !d.pos) return null;
    g.setAttribute('position', new THREE.BufferAttribute(d.pos, 3));
    if (d.nrm) g.setAttribute('normal', new THREE.BufferAttribute(d.nrm, 3));
    if (d.uv) g.setAttribute('uv', new THREE.BufferAttribute(d.uv, 2));
    idx = d.tris;
    const si = B[blk.skin];
    if ((!idx || !idx.length) && si && B[si.part]?.parts) { const t = []; // LE skinned shapes often keep triangles only in the skin partition
      for (const p of B[si.part].parts) if (p.tris) for (const x of p.tris) t.push(p.map ? p.map[x] : x); idx = Uint32Array.from(t); }
    if (si) { const sd = B[si.data]; const W = new Float32Array(d.nv * 4), I = new Uint16Array(d.nv * 4), cnt = new Uint8Array(d.nv);
      if (sd) sd.bones.forEach((b, bi) => b.w.forEach(([vi, w]) => { const k = cnt[vi]; if (k < 4) { W[vi * 4 + k] = w; I[vi * 4 + k] = bi; cnt[vi]++; } }));
      skin = si; g.setAttribute('skinWeight', new THREE.BufferAttribute(W, 4)); g.setAttribute('skinIndex', new THREE.BufferAttribute(I, 4)); }
  }
  if (!idx || !idx.length) return null;
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  if (!g.attributes.normal) g.computeVertexNormals();
  return { g, skin };
}

const _a = new THREE.Quaternion(), _b = new THREE.Quaternion(), _e = new THREE.Euler();
function at(k, t) { let i = 0; while (i < k.t.length - 1 && k.t[i + 1] <= t) i++; const j = Math.min(i + 1, k.t.length - 1), d = k.t[j] - k.t[i]; return [i, j, d > 0 && !k.step ? THREE.MathUtils.clamp((t - k.t[i]) / d, 0, 1) : 0]; }
const num = (k, t, c = 0) => { const [i, j, f] = at(k, t); return k.v[i][c] + (k.v[j][c] - k.v[i][c]) * f; };
function sampleTrack(tr, time) {
  const L = tr.stop - tr.start, x = time * tr.freq, t = tr.start + (tr.once ? Math.min(x, L) : x % L), d = tr.data, o = tr.obj;
  if (d.pos) o.position.set(num(d.pos, t), num(d.pos, t, 1), num(d.pos, t, 2));
  if (d.rot) { const [i, j, f] = at(d.rot, t), q = d.rot.v; _a.set(q[i][1], q[i][2], q[i][3], q[i][0]); _b.set(q[j][1], q[j][2], q[j][3], q[j][0]); o.quaternion.slerpQuaternions(_a, _b, f); }
  else if (d.xyz) o.quaternion.setFromEuler(_e.set(...d.xyz.map(k => k ? num(k, t) : 0), 'ZYX'));
  if (d.scl) o.scale.setScalar(num(d.scl, t));
}

// Build THREE hierarchy. Returns Group with userData.skinned = [{mesh, boneNames, boneInv}] and userData.extra (string extra data)
export function buildNIF(nif, opts = {}) {
  const B = nif.blocks, skinned = [], extra = {}, shapes = [], tracks = [];
  const visit = (i) => {
    const b = B[i]; if (!b || !b.trans) return null;
    for (const e of b.extra || []) if (B[e] && B[e].type === 'NiStringExtraData') extra[B[e].name] = B[e].value;
    let obj;
    if (b.children) { obj = new THREE.Group(); for (const c of b.children) { const o = visit(c); if (o) obj.add(o); } }
    else if ('shader' in b) {
      if (b.flags & 1 && !opts.showHidden) return null;
      const G = geometry(nif, b); if (!G) return null;
      const fx = B[b.shader]?.type === 'BSEffectShaderProperty', col = fx && (b.v?.col || (G.skin && B[G.skin.part]?.v?.col) || B[b.data]?.col);
      if (col && col.length === G.g.attributes.position.count * 4) G.g.setAttribute('color', new THREE.BufferAttribute(col, 4));
      const mat = makeMaterial(nif, b.shader, b.alpha, { ...opts, hasCol: !!G.g.attributes.color });
      if (G.skin && opts.skinned !== false) {
        const sd = B[G.skin.data];
        const names = G.skin.bones.map(x => B[x] ? B[x].name : '');
        const inv = G.skin.bones.map((x, k) => sd && sd.bones[k] ? nifMatrix(sd.bones[k].xf.rot, sd.bones[k].xf.trans, sd.bones[k].xf.scale) : new THREE.Matrix4());
        obj = new THREE.SkinnedMesh(G.g, mat);
        skinned.push({ mesh: obj, boneNames: names, boneInv: inv, partitions: G.skin.bones.length, slots: G.skin.slots });
      } else obj = new THREE.Mesh(G.g, mat);
      obj.castShadow = obj.receiveShadow = !mat.userData.effect; if (mat.userData.hide || /^Virtual|Collision/i.test(b.name)) obj.visible = false;
      shapes.push(obj);
    } else return null;
    obj.name = b.name; for (let c = B[b.ctrl], n = 0; c && n < 8; c = B[c.next], n++) if (c.type === 'NiTransformController' && B[c.interp]) tracks.push({ obj, ip: B[c.interp], start: c.start, stop: c.stop, freq: c.freq || 1 });
    if (!(obj.isSkinnedMesh)) { obj.matrixAutoUpdate = true; nifMatrix(b.rot, b.trans, b.scale).decompose(obj.position, obj.quaternion, obj.scale); }
    return obj;
  };
  const root = visit(0) || new THREE.Group();
  // controller manager: play one sequence (a looping/idle one if named so)
  const seqs = B.filter(b => b.type === 'NiControllerSequence' && b.items && b.stop > b.start), sq = seqs.find(x => /idle|loop|play|anim/i.test(x.name)) || seqs[0];
  if (sq) for (const it of sq.items) { const obj = it.type === 'NiTransformController' && B[it.interp]?.t && (root.name === it.node ? root : root.getObjectByName(it.node)); if (obj && !tracks.some(t => t.obj === obj)) tracks.push({ obj, ip: B[it.interp], start: sq.start, stop: sq.stop, freq: sq.freq || 1, once: sq.cycle === 2 && !/idle|loop/i.test(sq.name) }); }
  if (tracks.length) { for (const t of tracks) t.data = B[t.ip.data]; root.userData.animate = time => { for (const t of tracks) if (t.data && t.stop > t.start) sampleTrack(t, time); }; }
  root.userData.skinned = skinned; root.userData.extra = extra; root.userData.shapes = shapes;
  return root;
}

export async function loadNIF(path, opts) {
  const buf = await vfs.get(path); if (!buf) throw new Error('Missing ' + path);
  const n = parseNIF(buf); const g = buildNIF(n, opts); g.userData.path = norm(path); g.userData.nif = n; return g;
}
