import * as THREE from 'three';
import { parseNif, type Nif, type NifShape } from '../formats/nif';
import type { Morph } from '../formats/morphs';
import type { SliderDef } from '../formats/bodyslide';
import type { BodySet, BodySlide, Profile } from '../library/bodies';
import type { Clip } from '../anim/clip';
import { sampleKeys, type PoseLayer } from '../anim/edits';
import { patchMaterial, softUniforms } from '../physics/shader';
import { SoftBody, softnessOf, type Capsule, type PhysicsTweak } from '../physics/softbody';
import type { TextureStore } from '../scene/textures';
import type { Vfs } from '../core/vfs';
import { settings } from '../core/settings';
import { decodeText } from '../formats/binary';
import { parseHdt, type HdtBone } from '../physics/hdt';

/** Serializable description of an actor. This is what undo, sessions and looks store. */
export interface ActorState {
  profile: string; /** undefined: the profile's own parts */ parts?: string[]; /** undefined: pick automatically; '': none */ bodySet?: string; sliders: Record<string, number>; weight: number; scale: number;
  tint: string; roughness: number; visible: boolean; physics: boolean; tweaks: Record<string, PhysicsTweak>; hiddenShapes: string[];
}
export const newActorState = (profile: string): ActorState => ({ profile, sliders: {}, weight: 100, scale: 1, tint: '#ffffff', roughness: 0.62, visible: true, physics: true, tweaks: {}, hiddenShapes: [] });

interface Part { path: string; /** BodySlide project this mesh came from */ set?: BodySet; baseUv?: Float32Array; mesh: THREE.Mesh; shape: NifShape; base: Float32Array; thin?: Float32Array; morphs: Map<string, Morph>; weld?: Uint32Array; tint: THREE.Color }
export interface SliderInfo { name: string; label: string; category: string; def?: SliderDef; source: 'bodyslide' | 'racemenu' }
export interface ActorDeps { vfs: Vfs; textures: TextureStore; bodies: BodySlide; world: THREE.Object3D; skins: THREE.Object3D }

const q = new THREE.Quaternion(), dq = new THREE.Quaternion(), v = new THREE.Vector3(), mat = new THREE.Matrix4();
export const scaleRange = (family: string): [number, number] => (family === 'character' ? [0.9, 1.25] : [0.4, 2.5]);

export class Actor {
  readonly root = new THREE.Group(); readonly bones = new Map<string, THREE.Bone>(); readonly restWorld = new Map<string, THREE.Matrix4>(); readonly weighted = new Set<string>();
  readonly uniforms = softUniforms(); parts: Part[] = []; soft!: SoftBody; sliders: SliderInfo[] = []; warnings: string[] = []; scale = 1; set?: BodySet; /** `set` plus its hands and feet */ sets: BodySet[] = []; readonly hdt = new Map<string, HdtBone>();
  private rest = new Map<THREE.Bone, { p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3 }>(); private boneList: THREE.Bone[] = []; private dead = false; private skeletons = new Map<string, THREE.Skeleton>();
  private maps = new Map<Clip, (THREE.Bone | undefined)[]>();
  constructor(readonly profile: Profile, readonly state: ActorState, private deps: ActorDeps) {}

  static async create(profile: Profile, state: ActorState, deps: ActorDeps) {
    const a = new Actor(profile, state, deps);
    a.addNodes(parseNif(await deps.vfs.read(profile.nif)), true);
    a.root.updateMatrixWorld(true); for (const [n, b] of a.bones) a.restWorld.set(n, b.matrixWorld.clone()); // root is not in the world yet, so this is model space
    const paths = [...(state.parts ?? profile.parts)];
    a.set = deps.bodies.sets.find(s => s.id === state.bodySet);
    if (a.set) {
      const src = deps.bodies.sourcePath(a.set), at = (s: BodySet) => paths.findIndex(p => p.replace(/(_[01])?\.nif$/, '') === s.bodySlot.replace(/\.nif$/, ''));
      if (deps.vfs.has(src)) {
        const i = at(a.set), j = i >= 0 ? i : paths.findIndex(p => /body(_[01])?\.nif$/.test(p)); if (j >= 0) paths.splice(j, 1); await a.addPart(src, a.set); a.sets.push(a.set);
        // hands and feet follow unless the user took that mesh off or put on something else
        for (const s of deps.bodies.companions(a.set, profile.sex)) { const k = at(s); if (k < 0 && state.parts) continue; await a.addPart(deps.bodies.sourcePath(s), s).then(() => { if (k >= 0) paths.splice(k, 1); a.sets.push(s); }, e => a.warnings.push(`${s.name}: ${e.message}`)); }
      } else { a.warnings.push(`BodySlide mesh is missing: ${src}`); a.set = undefined; }
    }
    for (const p of paths) await a.addPart(p).catch(e => a.warnings.push(`${p.replace(/^.*\//, '')}: ${e.message}`));
    a.root.updateMatrixWorld(true); for (const [n, b] of a.bones) if (!a.restWorld.has(n)) a.restWorld.set(n, b.matrixWorld.clone());
    await a.loadSliders(); a.refresh(); a.soft = new SoftBody(a); a.fitCapsules(); a.applyLook();
    deps.world.add(a.root); return a;
  }

  private addNodes(nif: Nif, main = false) {
    const visit = (id: number, parent: THREE.Object3D) => {
      const n = nif.nodes.get(id)!; let o = this.bones.get(n.name);
      if (!o) {
        o = new THREE.Bone(); o.name = n.name; const r = n.r; o.position.fromArray(n.t); o.quaternion.setFromRotationMatrix(mat.set(r[0], r[1], r[2], 0, r[3], r[4], r[5], 0, r[6], r[7], r[8], 0, 0, 0, 0, 1)); o.scale.setScalar(n.s || 1);
        parent.add(o); this.boneList.push(o); if (n.name) this.bones.set(n.name, o); this.rest.set(o, { p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() });
      }
      for (const c of n.children) if (nif.nodes.has(c)) visit(c, o);
    };
    for (const r of nif.roots) if (main) visit(r, this.root);
      // meshes repeat part of the skeleton under their own root; only bones the skeleton lacks (cloth, hair, tails) are added
      else for (const c of nif.nodes.get(r)!.children) if (nif.nodes.has(c)) { const known = this.bones.has(nif.nodes.get(c)!.name); visit(c, known ? this.root : this.bones.get(nif.nodes.get(r)!.name) ?? this.root); }
  }

  /**
   * Skin bones the skeleton lacks end up loose under the root when the mesh does not say where they belong.
   * Hang each one on the known bone it shares the most skin with, at its place in the bind pose.
   */
  private anchorBones(nif: Nif, known: Set<string>) {
    const series = (n: string): [string, number] => { const m = /^(.*?)(\d+)(\D*)$/.exec(n.replace(/ ?\[.*\]$/, '')); return m ? [m[1] + m[3], +m[2]] : [n, 0]; };
    const top = (b?: THREE.Object3D) => !b || b.parent === this.root || b.parent?.parent === this.root, under = (b: THREE.Object3D | null | undefined, a?: THREE.Object3D) => { for (; b; b = b.parent) if (b === a) return true; return false; };
    for (const s of nif.shapes) {
      if (!s.bones || !s.skinIndex || !s.skinWeight) continue; const names = s.bones.map(b => b.name), loose = new Set(names.map((n, i) => (!known.has(n) && top(this.bones.get(n)) ? i : -1)).filter(i => i >= 0)); if (!loose.size) continue;
      const share = new Map<number, Float32Array>([...loose].map(i => [i, new Float32Array(names.length)])), { skinIndex: si, skinWeight: sw } = s;
      for (let v = 0; v < si.length; v += 4) for (let a = 0; a < 4; a++) { const l = sw[v + a] > 0 ? share.get(si[v + a]) : undefined; if (l) for (let b = 0; b < 4; b++) if (b !== a) l[si[v + b]] += Math.min(sw[v + a], sw[v + b]); }
      while (loose.size) { // strongest link first and numbered chains in order, so new bones build up from the body
        let best = 0, child = -1, parent = -1; const wait = (c: number) => [...loose].some(o => o !== c && series(names[o])[0] === series(names[c])[0] && series(names[o])[1] < series(names[c])[1]);
        for (const ordered of [true, false]) for (const c of loose) if (best && !ordered) break; else if (!ordered || !wait(c)) share.get(c)!.forEach((w, i) => { if (w > best && !loose.has(i) && !under(this.bones.get(names[i]), this.bones.get(names[c]))) { best = w; child = c; parent = i; } }); if (child < 0) break; loose.delete(child);
        const p = this.bones.get(names[parent]); if (!p) continue; let b = this.bones.get(names[child]); if (!b) { b = new THREE.Bone(); b.name = names[child]; this.boneList.push(b); this.bones.set(b.name, b); }
        new THREE.Matrix4().fromArray(s.bones[parent].inverseBind).multiply(mat.fromArray(s.bones[child].inverseBind).invert()).decompose(b.position, b.quaternion, b.scale); p.add(b); this.rest.set(b, { p: b.position.clone(), q: b.quaternion.clone(), s: b.scale.clone() });
      }
    }
  }
  private async loadHdt(ref: string) {
    const p = ref.replace(/\\/g, '/').replace(/^\/?(data\/)?/i, ''); if (!this.deps.vfs.has(p)) return;
    try { for (const b of parseHdt(decodeText(await this.deps.vfs.read(p)))) this.hdt.set(b.name, b); } catch (e) { this.warnings.push(`${p}: ${(e as Error).message}`); }
  }

  private async addPart(path: string, set?: BodySet) {
    const { vfs } = this.deps, fromSet = !!set, nif = parseNif(await vfs.read(path)), known = new Set(this.bones.keys()); this.addNodes(nif); this.anchorBones(nif, known); if (this.dead) return;
    const hdt = nif.extra['HDT Skinned Mesh Physics Object']; if (hdt) await this.loadHdt(hdt);
    const thinPath = !fromSet && /_1\.nif$/.test(path) ? path.replace(/_1\.nif$/, '_0.nif') : '', thin = thinPath && vfs.has(thinPath) ? parseNif(await vfs.read(thinPath)) : undefined;
    const tri = !fromSet && nif.extra.BODYTRI ? await this.deps.bodies.bodyTri(nif.extra.BODYTRI.replace(/\\/g, '/').toLowerCase()).catch(() => undefined) : undefined;
    this.root.updateMatrixWorld(true);
    for (const s of nif.shapes) {
      const g = new THREE.BufferGeometry(), n = s.positions.length / 3; g.setAttribute('position', new THREE.BufferAttribute(s.positions.slice(), 3)); g.setIndex(new THREE.BufferAttribute(n > 65535 ? s.indices : Uint16Array.from(s.indices), 1));
      if (s.uvs) { const uv = s.uvs, { uvScale: us, uvOffset: uo } = s.material; if (us[0] !== 1 || us[1] !== 1 || uo[0] || uo[1]) for (let i = 0; i < uv.length; i++) uv[i] = uv[i] * us[i & 1] + uo[i & 1]; g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); }
      if (s.normals) g.setAttribute('normal', new THREE.BufferAttribute(s.normals, 3)); else g.computeVertexNormals();
      const m = this.material(s); let mesh: THREE.Mesh;
      if (s.bones && s.skinIndex && s.skinWeight) {
        const bones = s.bones.map(b => this.bones.get(b.name) ?? this.boneList[0]), soft = s.bones.map(b => softnessOf(this.profile.family, b.name)), a = new Float32Array(n);
        for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) { const w = s.skinWeight[i * 4 + k]; a[i] += w * (soft[s.skinIndex[i * 4 + k]] ?? 0); if (w > 0.05) this.weighted.add(s.bones[s.skinIndex[i * 4 + k]]?.name); }
        g.setAttribute('skinIndex', new THREE.BufferAttribute(s.skinIndex, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(s.skinWeight, 4)); g.setAttribute('aSoft', new THREE.BufferAttribute(a, 1));
        const sm = new THREE.SkinnedMesh(g, m); sm.bindMode = THREE.DetachedBindMode; sm.bind(new THREE.Skeleton(bones, s.bones.map(b => new THREE.Matrix4().fromArray(b.inverseBind))), new THREE.Matrix4());
        sm.matrixAutoUpdate = false; mesh = sm; this.deps.skins.add(sm);
      } else { mesh = new THREE.Mesh(g, m); (this.bones.get(nif.nodes.get(s.node)?.name ?? '') ?? this.root).add(mesh); }
      mesh.name = s.name; mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true; mesh.userData.actor = this;
      const twin = thin?.shapes.find(t => t.name === s.name && t.positions.length === s.positions.length) ?? (thin?.shapes.length === 1 && nif.shapes.length === 1 && thin.shapes[0].positions.length === s.positions.length ? thin.shapes[0] : undefined);
      this.parts.push({ path, set, baseUv: s.uvs?.slice(), mesh, shape: s, base: s.positions, thin: twin?.positions, morphs: new Map(tri?.get(s.name)), tint: new THREE.Color(...(s.material.tint ?? [1, 1, 1])) });
    }
  }

  private material(s: NifShape) {
    const x = s.material, m = new THREE.MeshStandardMaterial({ side: x.doubleSided ? THREE.DoubleSide : THREE.FrontSide, transparent: x.blend && !x.alphaTest, alphaTest: x.alphaTest, opacity: x.alpha, metalness: 0, emissive: new THREE.Color(...x.emissive) });
    m.userData.base = THREE.MathUtils.clamp(1 - Math.log2(Math.max(2, x.glossiness)) / 14, 0.35, 0.95);
    const msn = x.modelSpaceNormals && !!s.bones; if (s.bones) patchMaterial(m, this.uniforms, msn);
    const tx = this.deps.textures, [diffuse, normal] = x.textures;
    if (diffuse) tx.load(diffuse, true).then(t => { if (t && !this.dead) { m.map = t; m.needsUpdate = true; } });
    if (normal && settings.normalMaps && (msn || !x.modelSpaceNormals)) tx.load(normal, false).then(t => { if (t && !this.dead) { m.normalMap = t; m.normalMapType = msn ? THREE.ObjectSpaceNormalMap : THREE.TangentSpaceNormalMap; m.normalScale.set(1, -1); m.needsUpdate = true; } });
    return m;
  }

  // ---- body shape
  private allSliders() { return this.sets.flatMap(s => s.sliders); }
  private async loadSliders() {
    const cat = this.deps.bodies.categories, seen = new Set<string>();
    for (const d of this.allSliders()) { if (seen.has(d.name) || d.hidden) continue; seen.add(d.name); this.sliders.push({ name: d.name, label: cat.get(d.name)?.label ?? d.name, category: d.zap ? 'Zaps' : cat.get(d.name)?.category ?? 'Other', def: d, source: 'bodyslide' }); }
    for (const p of this.parts) for (const n of p.morphs.keys()) if (!seen.has(n)) { seen.add(n); this.sliders.push({ name: n, label: cat.get(n)?.label ?? n, category: cat.get(n)?.category ?? 'Other', source: 'racemenu' }); }
    await this.syncSliders();
  }
  private fetched = new Set<string>();
  private async fetchMorph(name: string) {
    if (this.fetched.has(name)) return; this.fetched.add(name);
    for (const s of this.sets) for (const { shape, morph } of await this.deps.bodies.slider(s, name)) for (const p of this.parts) if (p.set === s && p.shape.name === shape) p.morphs.set(name, morph);
  }
  sliderValue(i: SliderInfo) { return this.state.sliders[i.name] ?? (i.def ? i.def.small + (i.def.big - i.def.small) * this.state.weight / 100 : 0); }
  private sliderAmount(d: SliderDef) { const x = (this.state.sliders[d.name] ?? d.small + (d.big - d.small) * this.state.weight / 100) / 100; return d.invert ? 1 - x : x; }
  async setSlider(name: string, value: number | undefined) { if (value === undefined) delete this.state.sliders[name]; else this.state.sliders[name] = value; await this.fetchMorph(name); this.dirty = true; }
  async syncSliders() { await Promise.all(this.allSliders().filter(d => this.sliderAmount(d) !== 0).map(d => this.fetchMorph(d.name))); this.dirty = true; }
  dirty = false;

  /** Rebuild vertex positions from base mesh, weight and sliders. */
  refresh() {
    this.dirty = false; const all = new Map(this.sets.map(s => [s, new Map(s.sliders.map(d => [d.name, d]))])), w = this.state.weight / 100;
    for (const p of this.parts) {
      if (!p.thin && !p.morphs.size) continue; const defs = p.set && all.get(p.set), attr = p.mesh.geometry.attributes.position as THREE.BufferAttribute, out = attr.array as Float32Array, n = out.length / 3; let zap: Uint8Array | undefined;
      if (p.thin) for (let i = 0; i < out.length; i++) out[i] = p.thin[i] + (p.base[i] - p.thin[i]) * w; else out.set(p.base);
      const uva = p.mesh.geometry.attributes.uv as THREE.BufferAttribute | undefined, uv = uva?.array as Float32Array | undefined; if (uv && p.baseUv && defs && [...p.morphs.keys()].some(k => defs.get(k)?.uv)) { uv.set(p.baseUv); uva!.needsUpdate = true; }
      for (const [name, m] of p.morphs) {
        const d = defs?.get(name), k = d ? this.sliderAmount(d) : (this.state.sliders[name] ?? 0) / 100; if (!k) continue;
        if (d?.zap) { zap ??= new Uint8Array(n); if (k > 0) for (const i of m.index) zap[i] = 1; continue; }
        if (d?.uv) { if (uv) for (let i = 0; i < m.index.length; i++) { const o = m.index[i] * 2; if (o < uv.length) { uv[o] += m.delta[i * 3] * k; uv[o + 1] += m.delta[i * 3 + 1] * k; } } continue; }
        for (let i = 0; i < m.index.length; i++) { const o = m.index[i] * 3; if (o >= out.length) continue; out[o] += m.delta[i * 3] * k; out[o + 1] += m.delta[i * 3 + 1] * k; out[o + 2] += m.delta[i * 3 + 2] * k; }
      }
      const src = p.shape.indices, idx = p.mesh.geometry.index!, ia = idx.array as Uint16Array; let c = 0;
      for (let i = 0; i < src.length; i += 3) if (!zap || !(zap[src[i]] || zap[src[i + 1]] || zap[src[i + 2]])) { ia[c++] = src[i]; ia[c++] = src[i + 1]; ia[c++] = src[i + 2]; }
      p.mesh.geometry.setDrawRange(0, c); idx.needsUpdate = attr.needsUpdate = true; this.normals(p);
    }
  }
  private normals(p: Part) {
    const pos = p.mesh.geometry.attributes.position.array, na = p.mesh.geometry.attributes.normal as THREE.BufferAttribute, idx = p.shape.indices, n = pos.length / 3;
    // UV seams split vertices; weld them by rest position so that seams stay invisible
    if (!p.weld) { const at = new Map<string, number>(); p.weld = new Uint32Array(n); for (let i = 0; i < n; i++) { const k = `${p.base[i * 3].toFixed(3)},${p.base[i * 3 + 1].toFixed(3)},${p.base[i * 3 + 2].toFixed(3)}`, h = at.get(k); if (h === undefined) at.set(k, i); p.weld[i] = h ?? i; } }
    const s = new Float32Array(n * 3), w = p.weld;
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3, x1 = pos[b] - pos[a], y1 = pos[b + 1] - pos[a + 1], z1 = pos[b + 2] - pos[a + 2], x2 = pos[c] - pos[a], y2 = pos[c + 1] - pos[a + 1], z2 = pos[c + 2] - pos[a + 2];
      const nx = y1 * z2 - z1 * y2, ny = z1 * x2 - x1 * z2, nz = x1 * y2 - y1 * x2; for (let k = 0; k < 3; k++) { const o = w[idx[i + k]] * 3; s[o] += nx; s[o + 1] += ny; s[o + 2] += nz; }
    }
    for (let i = 0; i < n; i++) { const o = w[i] * 3, l = Math.hypot(s[o], s[o + 1], s[o + 2]) || 1; na.setXYZ(i, s[o] / l, s[o + 1] / l, s[o + 2] / l); } na.needsUpdate = true;
  }

  /** Fit one capsule per bone to the skin it moves. Works for any creature. */
  fitCapsules() {
    const pts = new Map<string, number[]>();
    for (const { mesh, shape: s } of this.parts) {
      if (!s.bones || !s.skinIndex || !s.skinWeight) continue; const pos = mesh.geometry.attributes.position.array, inv = s.bones.map(b => new THREE.Matrix4().fromArray(b.inverseBind));
      for (let i = 0; i < pos.length / 3; i++) { let best = 0; for (let k = 1; k < 4; k++) if (s.skinWeight[i * 4 + k] > s.skinWeight[i * 4 + best]) best = k; const b = s.skinIndex[i * 4 + best]; v.fromArray(pos, i * 3).applyMatrix4(inv[b]); let l = pts.get(s.bones[b].name); if (!l) pts.set(s.bones[b].name, (l = [])); l.push(v.x, v.y, v.z); }
    }
    const caps: Capsule[] = [];
    for (const [name, p] of pts) {
      const bone = this.bones.get(name), n = p.length / 3; if (!bone || n < 8) continue; const c = [0, 0, 0]; p.forEach((x, i) => (c[i % 3] += x / n));
      const m = Array(9).fill(0); for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) m[a * 3 + b] += (p[i * 3 + a] - c[a]) * (p[i * 3 + b] - c[b]);
      let ax = [0.5, 0.6, 0.7]; for (let it = 0; it < 24; it++) { const t = [0, 1, 2].map(a => m[a * 3] * ax[0] + m[a * 3 + 1] * ax[1] + m[a * 3 + 2] * ax[2]), l = Math.hypot(...t) || 1; ax = t.map(x => x / l); }
      const along: number[] = [], perp: number[] = []; for (let i = 0; i < n; i++) { const d = [0, 1, 2].map(k => p[i * 3 + k] - c[k]), t = d[0] * ax[0] + d[1] * ax[1] + d[2] * ax[2]; along.push(t); perp.push(Math.sqrt(Math.max(0, d[0] ** 2 + d[1] ** 2 + d[2] ** 2 - t * t))); }
      along.sort((a, b) => a - b); perp.sort((a, b) => a - b); const r = perp[n >> 1]; if (r < 0.4) continue; let lo = along[Math.floor(n * 0.04)] + r, hi = along[Math.floor(n * 0.96)] - r; if (lo > hi) lo = hi = (lo + hi) / 2;
      const at = (t: number) => new THREE.Vector3(c[0] + ax[0] * t, c[1] + ax[1] * t, c[2] + ax[2] * t); caps.push({ bone, a: at(lo), b: at(hi), r, wa: new THREE.Vector3(), wb: new THREE.Vector3(), wr: 0 });
    }
    this.soft.capsules = caps.sort((a, b) => b.r - a.r).slice(0, 32);
  }

  applyLook() {
    const s = this.state, [lo, hi] = scaleRange(this.profile.family); this.scale = THREE.MathUtils.clamp(s.scale, lo, hi); this.root.scale.setScalar(this.scale); this.root.visible = s.visible;
    for (const p of this.parts) { const m = p.mesh.material as THREE.MeshStandardMaterial, skin = p.shape.material.shaderType === 5 || p.shape.material.modelSpaceNormals || /skin|body|hands|feet|head|male/i.test(p.path); m.color.copy(p.tint); if (skin) m.color.multiply(new THREE.Color(s.tint)); m.roughness = THREE.MathUtils.clamp(m.userData.base * s.roughness / 0.62, 0.05, 1); p.mesh.visible = s.visible && !s.hiddenShapes.includes(p.shape.name); }
  }

  // ---- animation
  setOffset([x, y, z, rot]: [number, number, number, number]) { this.root.position.set(x, y, z); this.root.rotation.z = -rot * Math.PI / 180; }
  /** Pose the skeleton. `from` cross-fades out of a previous clip while `fade` rises to 1. */
  pose(clip: Clip | undefined, time: number, layer?: PoseLayer, from?: { clip: Clip; time: number }, fade = 1) {
    for (const [b, r] of this.rest) { b.position.copy(r.p); b.quaternion.copy(r.q); b.scale.copy(r.s); }
    if (from && fade < 1) this.sample(from.clip, from.time, 1); if (clip) this.sample(clip, time, from && fade < 1 ? fade * fade * (3 - 2 * fade) : 1);
    if (layer) for (const [name, keys] of Object.entries(layer)) { const b = this.bones.get(name); if (!b || !keys.length) continue; sampleKeys(keys, time, dq, v); b.quaternion.multiply(dq); b.position.add(v); }
    this.root.updateMatrixWorld(true);
  }
  private sample(c: Clip, time: number, w: number) {
    let map = this.maps.get(c); if (!map) { if (this.maps.size > 24) this.maps.clear(); this.maps.set(c, (map = c.bones.map(n => this.bones.get(n)))); }
    const n = map.length, x = c.frames > 1 ? THREE.MathUtils.clamp(time / c.duration, 0, 1) * (c.frames - 1) : 0, f = Math.min(Math.floor(x), Math.max(0, c.frames - 2)), u = x - f, g = c.frames > 1 ? f + 1 : f, d = c.data;
    for (let i = 0; i < n; i++) {
      const b = map[i]; if (!b) continue; const a = (f * n + i) * 10, e = (g * n + i) * 10, l = (k: number) => d[a + k] + (d[e + k] - d[a + k]) * u;
      q.fromArray(d, a + 3).slerp(dq.fromArray(d, e + 3), u); v.set(l(0), l(1), l(2));
      if (w >= 1) { b.position.copy(v); b.quaternion.copy(q); b.scale.set(l(7), l(8), l(9)); } else { b.position.lerp(v, w); b.quaternion.slerp(q, w); b.scale.lerp(v.set(l(7), l(8), l(9)), w); }
    }
  }

  dispose() { this.dead = true; this.root.removeFromParent(); for (const p of this.parts) { p.mesh.removeFromParent(); p.mesh.geometry.dispose(); (p.mesh.material as THREE.Material).dispose(); (p.mesh as THREE.SkinnedMesh).skeleton?.dispose(); } this.skeletons.clear(); this.parts = []; }
}
