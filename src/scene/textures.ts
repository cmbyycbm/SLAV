import * as THREE from 'three';
import { decodeMip, parseDds, type DdsFormat } from '../formats/dds';
import type { Vfs } from '../core/vfs';
import { settings } from '../core/settings';

/** Loads DDS textures: straight to the GPU when it knows the format, decoded on the CPU otherwise (most phones). */
export class TextureStore {
  private cache = new Map<string, Promise<THREE.Texture | null>>(); private gpu: Partial<Record<DdsFormat, THREE.CompressedPixelFormat>> = {}; private srgb = false;
  constructor(private vfs: Vfs, private renderer: THREE.WebGLRenderer) {
    const gl = renderer.getContext();
    if (gl.getExtension('WEBGL_compressed_texture_s3tc')) { this.gpu.bc1 = THREE.RGBA_S3TC_DXT1_Format; this.gpu.bc2 = THREE.RGBA_S3TC_DXT3_Format; this.gpu.bc3 = THREE.RGBA_S3TC_DXT5_Format; }
    this.srgb = !!gl.getExtension('WEBGL_compressed_texture_s3tc_srgb');
    if (gl.getExtension('EXT_texture_compression_bptc')) this.gpu.bc7 = THREE.RGBA_BPTC_Format;
  }
  clear() { for (const t of this.cache.values()) t.then(x => x?.dispose()); this.cache.clear(); }
  load(path: string, color: boolean): Promise<THREE.Texture | null> {
    let p = path.replace(/\\/g, '/').toLowerCase().trim(); if (!p) return Promise.resolve(null); if (!/^(data\/)?textures\//.test(p)) p = `textures/${p}`;
    const key = `${p}|${color}`; let t = this.cache.get(key);
    if (!t) this.cache.set(key, (t = this.vfs.has(p) ? this.vfs.read(p).then(d => this.create(d, color)).catch(e => { console.warn(p, e); return null; }) : Promise.resolve(null)));
    return t;
  }
  private create(data: Uint8Array, color: boolean): THREE.Texture {
    const dds = parseDds(data), max = settings.textureSize; let mips = dds.mips.filter((m, i) => Math.max(m.width, m.height) <= max || i === dds.mips.length - 1);
    const f = this.gpu[dds.format], top = mips[0], usable = f !== undefined && top.width % 4 === 0 && top.height % 4 === 0 && (!color || dds.format === 'bc7' || this.srgb);
    const last = mips[mips.length - 1], complete = last.width === 1 && last.height === 1; let tex: THREE.Texture;
    if (usable) { if (!complete) mips = [top]; tex = new THREE.CompressedTexture(mips as any, top.width, top.height, f!); tex.minFilter = complete ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter; }
    else { tex = new THREE.DataTexture(decodeMip(dds.format, top) as Uint8Array<ArrayBuffer>, top.width, top.height); tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; }
    tex.magFilter = THREE.LinearFilter; tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
    tex.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace; tex.needsUpdate = true; return tex;
  }
}
