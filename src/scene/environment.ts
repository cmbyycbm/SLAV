import * as THREE from 'three';
import { parseNif } from '../formats/nif';
import type { Vfs } from '../core/vfs';
import type { TextureStore } from './textures';

export interface PropState { path: string; pos: [number, number, number]; rot: number; scale: number }
export interface EnvState { bg: 'gradient' | 'color' | 'image' | 'panorama' | 'transparent'; color: string; color2: string; image?: string; floor: boolean; grid: boolean; floorColor: string; fog: number; key: number; ambient: number; azimuth: number; elevation: number; keyColor: string; exposure: number; props: PropState[] }
const base: EnvState = { bg: 'gradient', color: '#3a4150', color2: '#15171c', floor: true, grid: true, floorColor: '#3a3d45', fog: 0, key: 3.2, ambient: 1.7, azimuth: 35, elevation: 50, keyColor: '#fff1dd', exposure: 1, props: [] };
/** Built-in looks. Mods add more with slav/environments/*.json. */
export const presets: Record<string, Partial<EnvState>> = {
  Studio: {}, Daylight: { color: '#7fa9d6', color2: '#dfe8ee', floorColor: '#6d7a58', key: 3.4, ambient: 1.6, keyColor: '#fff6e0', elevation: 60 },
  Torchlight: { color: '#2a1a10', color2: '#080504', floorColor: '#33261c', key: 2.4, ambient: 0.45, keyColor: '#ff9a4a', elevation: 25 },
  Moonlight: { color: '#1b2740', color2: '#05070d', floorColor: '#28303c', key: 1.5, ambient: 0.6, keyColor: '#9db8ff', elevation: 55 },
  Snow: { color: '#c3cfdb', color2: '#eef2f5', floorColor: '#d9e0e6', key: 2.2, ambient: 1.9, keyColor: '#ffffff', fog: 0.05 },
  'White room': { color: '#f2f2f2', color2: '#ffffff', floorColor: '#e4e4e4', key: 2, ambient: 2, grid: false },
};
export const newEnv = (name = 'Studio'): EnvState => ({ ...structuredClone(base), ...presets[name] });

export class Environment {
  private key = new THREE.DirectionalLight(); private fill = new THREE.HemisphereLight(0xffffff, 0x554433); private floor: THREE.Mesh; private grid: THREE.GridHelper; private props: { sig: string; group: THREE.Group }[] = []; private bgKey = '';
  constructor(private scene: THREE.Scene, private world: THREE.Object3D, private vfs: Vfs, private textures: TextureStore, private loadImage: (key: string) => Promise<Blob | undefined>) {
    this.key.castShadow = true; this.key.shadow.mapSize.set(2048, 2048); this.key.shadow.bias = -0.0004; this.key.shadow.normalBias = 0.01; const c = this.key.shadow.camera; c.left = c.bottom = -3; c.right = c.top = 3; c.near = 0.1; c.far = 20;
    this.floor = new THREE.Mesh(new THREE.CircleGeometry(12, 48).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ roughness: 0.95 })); this.floor.receiveShadow = true; this.floor.position.y = -0.002;
    this.grid = new THREE.GridHelper(10, 20, 0x888888, 0x555555); (this.grid.material as THREE.Material).transparent = true; (this.grid.material as THREE.Material).opacity = 0.35;
    scene.add(this.key, this.key.target, this.fill, this.floor, this.grid);
  }
  async apply(s: EnvState, renderer: THREE.WebGLRenderer) {
    const a = s.azimuth * Math.PI / 180, e = s.elevation * Math.PI / 180;
    this.key.position.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)).multiplyScalar(7); this.key.target.position.set(0, 0.8, 0); this.key.color.set(s.keyColor); this.key.intensity = s.key; this.fill.intensity = s.ambient;
    this.floor.visible = s.floor; (this.floor.material as THREE.MeshStandardMaterial).color.set(s.floorColor); this.grid.visible = s.grid; this.scene.fog = s.fog ? new THREE.FogExp2(s.color, s.fog) : null; renderer.toneMappingExposure = s.exposure;
    await Promise.all([this.background(s), this.syncProps(s.props)]);
  }
  private async background(s: EnvState) {
    const k = `${s.bg}|${s.color}|${s.color2}|${s.image}`; if (k === this.bgKey) return; this.bgKey = k; let bg: THREE.Color | THREE.Texture | null = null;
    if (s.bg === 'color') bg = new THREE.Color(s.color);
    else if (s.bg === 'gradient') { const c = document.createElement('canvas'); c.width = 4; c.height = 256; const g = c.getContext('2d')!, l = g.createLinearGradient(0, 0, 0, 256); l.addColorStop(0, s.color); l.addColorStop(1, s.color2); g.fillStyle = l; g.fillRect(0, 0, 4, 256); bg = new THREE.CanvasTexture(c); bg.colorSpace = THREE.SRGBColorSpace; }
    else if (s.image && s.bg !== 'transparent') { const b = await this.loadImage(s.image); if (b) { bg = new THREE.Texture(await createImageBitmap(b, { imageOrientation: 'flipY' })); bg.flipY = false; bg.colorSpace = THREE.SRGBColorSpace; bg.needsUpdate = true; if (s.bg === 'panorama') bg.mapping = THREE.EquirectangularReflectionMapping; } }
    if (this.bgKey !== k) return; if (this.scene.background instanceof THREE.Texture) this.scene.background.dispose(); this.scene.background = bg;
  }
  private async syncProps(list: PropState[]) {
    for (let i = 0; i < Math.max(list.length, this.props.length); i++) {
      const p = list[i], cur = this.props[i];
      if (cur && cur.sig !== p?.path) { cur.group.removeFromParent(); cur.group.traverse(o => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); o.material.dispose(); } }); }
      if (!p) continue; if (!cur || cur.sig !== p.path) { this.props[i] = { sig: p.path, group: new THREE.Group() }; this.world.add(this.props[i].group); await loadStatic(p.path, this.props[i].group, this.vfs, this.textures).catch(e => console.warn(p.path, e)); }
      const g = this.props[i].group; g.position.fromArray(p.pos); g.rotation.z = p.rot * Math.PI / 180; g.scale.setScalar(p.scale);
    }
    this.props.length = list.length;
  }
}

/** Any static NIF: furniture, clutter, architecture. */
export async function loadStatic(path: string, into: THREE.Group, vfs: Vfs, textures: TextureStore) {
  const nif = parseNif(await vfs.read(path)), map = new Map<number, THREE.Object3D>(), m4 = new THREE.Matrix4();
  const node = (id: number): THREE.Object3D => { let o = map.get(id); if (o) return o; const n = nif.nodes.get(id); if (!n) return into; o = new THREE.Group(); const r = n.r; o.position.fromArray(n.t); o.quaternion.setFromRotationMatrix(m4.set(r[0], r[1], r[2], 0, r[3], r[4], r[5], 0, r[6], r[7], r[8], 0, 0, 0, 0, 1)); o.scale.setScalar(n.s); map.set(id, o); node(n.parent).add(o); return o; };
  for (const s of nif.shapes) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(s.positions, 3)); g.setIndex(new THREE.BufferAttribute(s.indices, 1)); if (s.uvs) g.setAttribute('uv', new THREE.BufferAttribute(s.uvs, 2)); if (s.normals) g.setAttribute('normal', new THREE.BufferAttribute(s.normals, 3)); else g.computeVertexNormals();
    const x = s.material, m = new THREE.MeshStandardMaterial({ roughness: 0.85, side: x.doubleSided ? THREE.DoubleSide : THREE.FrontSide, transparent: x.blend && !x.alphaTest, alphaTest: x.alphaTest, opacity: x.alpha });
    if (x.textures[0]) textures.load(x.textures[0], true).then(t => { if (t) { m.map = t; m.needsUpdate = true; } });
    const mesh = new THREE.Mesh(g, m); mesh.castShadow = mesh.receiveShadow = true; node(s.node).add(mesh);
  }
}
