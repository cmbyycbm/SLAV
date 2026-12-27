// Ambient occlusion: SSAO computed at reduced resolution from a normal/depth pass, then multiplied over the finished frame.
// The normal frame (MSAA, tone mapping, colours) is untouched; AO only darkens creases and contact areas.
import * as THREE from 'three';
import { SSAOPass } from 'three/addons/postprocessing/SSAOPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

export const AO = { enabled: false, strength: 0.7, radius: 0.25, ...JSON.parse(localStorage.sv_ao || '{}') };
export const saveAO = () => localStorage.sv_ao = JSON.stringify(AO);

export class AOPass {
  constructor(app) {
    this.app = app; this.pass = new SSAOPass(app.scene, app.camera, 2, 2, 16);
    this.quad = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { tAO: { value: null }, strength: { value: 1 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform sampler2D tAO; uniform float strength; varying vec2 vUv; void main(){ float a = texture2D(tAO, vUv).r; gl_FragColor = vec4(vec3(mix(1.0, a, strength)), 1.0); }',
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor, depthTest: false, depthWrite: false }));
    this.size = new THREE.Vector2();
  }
  render() {
    const r = this.app.renderer, p = this.pass, cam = this.app.camera;
    r.getDrawingBufferSize(this.size); const w = Math.max(2, this.size.x * 0.5 | 0), h = Math.max(2, this.size.y * 0.5 | 0);
    if (w !== this._w || h !== this._h) { this._w = w; this._h = h; p.setSize(w, h); }
    const u = p.ssaoMaterial.uniforms; u.cameraProjectionMatrix.value.copy(cam.projectionMatrix); u.cameraInverseProjectionMatrix.value.copy(cam.projectionMatrixInverse);
    p.kernelRadius = AO.radius; p.minDistance = 0.003 / cam.far; p.maxDistance = AO.radius * 1.5 / cam.far;
    // only solid geometry writes normals/depth: skip gizmos, helpers, beams, overlays and other transparent layers
    const hidden = []; this.app.scene.traverseVisible(o => { const m = o.material;
      if (o.isLine || o.isPoints || o.isSprite || o.userData.noAO || (o.isMesh && (!m || m.transparent || m.alphaTest > 0 || m.depthWrite === false || m.userData?.noPick))) hidden.push(o); });
    const tc = this.app.interact?.tc; if (tc?.visible) hidden.push(tc);
    for (const o of hidden) o.visible = false;
    const au = r.shadowMap.autoUpdate; r.shadowMap.autoUpdate = false;
    try {
      p.renderOverride(r, p.normalMaterial, p.normalRenderTarget, 0x7777ff, 1.0);
      p.ssaoMaterial.uniforms.kernelRadius.value = p.kernelRadius; p.ssaoMaterial.uniforms.minDistance.value = p.minDistance; p.ssaoMaterial.uniforms.maxDistance.value = p.maxDistance;
      p.renderPass(r, p.ssaoMaterial, p.ssaoRenderTarget); p.renderPass(r, p.blurMaterial, p.blurRenderTarget);
    } finally { r.shadowMap.autoUpdate = au; for (const o of hidden) o.visible = true; }
    r.setRenderTarget(null); const ac = r.autoClear; r.autoClear = false;
    this.quad.material.uniforms.tAO.value = p.blurRenderTarget.texture; this.quad.material.uniforms.strength.value = AO.strength; this.quad.render(r);
    r.autoClear = ac;
  }
}
