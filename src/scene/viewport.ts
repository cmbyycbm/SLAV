import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { settings } from '../core/settings';
import { UNIT } from '../core/units';

export class Viewport {
  renderer: THREE.WebGLRenderer; scene = new THREE.Scene(); camera = new THREE.PerspectiveCamera(40, 1, 0.02, 200); controls: OrbitControls; gizmo: TransformControls;
  /** Skyrim space (Z-up, game units) */ world = new THREE.Group(); /** identity space for skinned meshes */ skins = new THREE.Group(); helpers = new THREE.Group();
  fps = 0; private dirty = 60; private dpr = 1; private slow = 0; private frames = 0; private since = 0;
  constructor(readonly host: HTMLElement) {
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: settings.quality !== 'low', alpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    r.toneMapping = THREE.ACESFilmicToneMapping; r.shadowMap.enabled = settings.shadows; r.shadowMap.type = THREE.PCFShadowMap; host.append(r.domElement);
    this.world.rotation.x = -Math.PI / 2; this.world.scale.setScalar(UNIT); this.scene.add(this.world, this.skins, this.helpers);
    this.controls = new OrbitControls(this.camera, r.domElement); this.controls.enableDamping = true; this.controls.dampingFactor = 0.12; this.controls.zoomToCursor = true; this.controls.minDistance = 0.15; this.controls.maxDistance = 40; this.controls.addEventListener('change', () => this.touch(8));
    this.gizmo = new TransformControls(this.camera, r.domElement); this.gizmo.addEventListener('dragging-changed', e => { this.controls.enabled = !e.value; }); this.gizmo.addEventListener('change', () => this.touch()); this.scene.add(this.gizmo.getHelper()); if (matchMedia('(pointer: coarse)').matches) this.gizmo.setSize(1.3);
    this.view('front'); new ResizeObserver(() => this.resize()).observe(host); this.quality();
    r.domElement.addEventListener('webglcontextlost', e => e.preventDefault()); r.domElement.addEventListener('webglcontextrestored', () => this.touch(60));
  }
  /** Request frames; nothing is drawn while the picture is still, which saves battery. */
  touch(n = 2) { this.dirty = Math.max(this.dirty, n); }
  get active() { return this.dirty > 0; }
  quality() { const q = settings.quality; this.dpr = Math.min(devicePixelRatio, q === 'high' ? 2 : q === 'medium' ? 1.5 : 1); this.renderer.shadowMap.enabled = settings.shadows; this.scene.traverse(o => { if (o instanceof THREE.Mesh) o.material.needsUpdate = true; }); this.resize(); }
  private cover = [0, 0];
  /** Keep the subject centred in the part of the picture that panels leave free. */
  inset(right: number, bottom: number) { this.cover = [right, bottom]; this.resize(); }
  resize() { const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1; this.renderer.setPixelRatio(this.dpr); this.renderer.setSize(w, h); this.camera.aspect = w / h; const [r, b] = this.cover; if (r || b) this.camera.setViewOffset(w, h, r / 2, b / 2, w, h); else this.camera.clearViewOffset(); this.camera.updateProjectionMatrix(); this.touch(); }
  view(v: 'front' | 'back' | 'left' | 'right' | 'top', center = this.controls.target.lengthSq() ? this.controls.target : new THREE.Vector3(0, 0.95, 0), radius = 1.25) {
    const d = { front: [0.25, 0.15, 1], back: [-0.25, 0.15, -1], left: [-1, 0.1, 0.01], right: [1, 0.1, 0.01], top: [0, 1, 0.02] }[v], c = center.clone();
    const dist = radius / Math.sin(Math.min(this.camera.fov * Math.PI / 360, Math.atan(Math.tan(this.camera.fov * Math.PI / 360) * this.camera.aspect))); this.controls.target.copy(c); this.camera.position.fromArray(d).normalize().multiplyScalar(dist).add(c); this.controls.update(); this.touch(4);
  }
  render(dt: number) {
    this.controls.update(); if (this.dirty > 0) this.dirty--; this.renderer.render(this.scene, this.camera);
    this.frames++; this.since += dt; if (this.since < 0.5) return; this.fps = this.frames / this.since; this.frames = 0; this.since = 0;
    // drop the resolution when a device cannot hold 28 fps; quality settings put it back
    if (!settings.fpsCap && !document.hidden) { this.slow = this.fps < 28 ? this.slow + 1 : 0; if (this.slow >= 4 && this.dpr > 0.75) { this.dpr = Math.max(0.75, this.dpr * 0.8); this.slow = 0; this.resize(); } }
  }
  capture(scale = 2): Promise<Blob> {
    const r = this.renderer, old = r.getPixelRatio(), max = r.capabilities.maxTextureSize; r.setPixelRatio(Math.min(old * scale, max / Math.max(this.host.clientWidth, this.host.clientHeight))); const h = [this.gizmo.getHelper(), this.helpers], vis = h.map(x => x.visible); h.forEach(x => (x.visible = false)); r.render(this.scene, this.camera); h.forEach((x, i) => (x.visible = vis[i]));
    return new Promise((ok, no) => r.domElement.toBlob(b => { r.setPixelRatio(old); this.touch(); b ? ok(b) : no(new Error('Screenshot failed')); }, 'image/png'));
  }
  private rec?: MediaRecorder;
  get recording() { return !!this.rec; }
  record(done: (b: Blob, ext: string) => void) {
    if (this.rec) { this.rec.stop(); return; }
    const type = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t)); if (!type) throw new Error('This browser cannot record video');
    const parts: Blob[] = [], r = this.rec = new MediaRecorder(this.renderer.domElement.captureStream(60), { mimeType: type, videoBitsPerSecond: 12e6 }); r.ondataavailable = e => parts.push(e.data); r.onstop = () => { this.rec = undefined; done(new Blob(parts, { type }), type.includes('mp4') ? 'mp4' : 'webm'); }; r.start(1000);
  }
}
