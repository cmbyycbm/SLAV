// Fly camera: WASD move, Q/E down/up, Shift = fast, RMB drag = look, MMB drag = pan, wheel = dolly, F = focus target.
// Touch: one finger orbits, two fingers pan, pinch zooms. Alt+LMB orbits around the focus point. Tweak SETTINGS to taste.
import * as THREE from 'three';
export const CAM = { speed: 2.0, fast: 4, look: 0.0025, wheel: 0.0015, damping: 12 };

export class FlyCam {
  constructor(camera, dom) {
    this.cam = camera; this.dom = dom; this.keys = new Set(); this.vel = new THREE.Vector3();
    this.yaw = 0; this.pitch = -0.15; this.focus = new THREE.Vector3(0, 1, 0); this.enabled = true;
    const typing = () => /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
    addEventListener('keydown', e => { if (!typing()) this.keys.add(e.code); });
    addEventListener('keyup', e => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    dom.addEventListener('contextmenu', e => e.preventDefault());
    dom.style.touchAction = 'none'; this.touch = new Map();
    const lift = e => { this.touch.delete(e.pointerId); }; addEventListener('pointerup', lift); addEventListener('pointercancel', lift);
    dom.addEventListener('pointerdown', e => {
      if (e.pointerType === 'touch') { this.touch.set(e.pointerId, { x: e.clientX, y: e.clientY }); return; }
      if (e.button === 2 || e.button === 1 || (e.button === 0 && e.altKey)) { this.drag = { b: e.button, x: e.clientX, y: e.clientY, alt: e.altKey }; dom.setPointerCapture(e.pointerId); }
    });
    dom.addEventListener('pointermove', e => {
      if (e.pointerType === 'touch') return this.touchMove(e);
      if (!this.drag) return; const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y; this.drag.x = e.clientX; this.drag.y = e.clientY;
      if (this.drag.b === 2) { this.yaw -= dx * CAM.look; this.pitch = THREE.MathUtils.clamp(this.pitch - dy * CAM.look, -1.55, 1.55); }
      else if (this.drag.b === 1) this.pan(dx, dy);
      else if (this.drag.alt) this.orbit(dx, dy);
    });
    dom.addEventListener('pointerup', () => this.drag = null);
    dom.addEventListener('wheel', e => { e.preventDefault(); const f = new THREE.Vector3(); this.cam.getWorldDirection(f);
      const dist = Math.max(0.3, this.cam.position.distanceTo(this.focus)); this.cam.position.addScaledVector(f, -e.deltaY * CAM.wheel * dist); }, { passive: false });
  }
  orbit(dx, dy) { const off = this.cam.position.clone().sub(this.focus), sp = new THREE.Spherical().setFromVector3(off);
    sp.theta -= dx * CAM.look * 1.5; sp.phi = THREE.MathUtils.clamp(sp.phi - dy * CAM.look * 1.5, 0.05, 3.09); this.cam.position.copy(this.focus).add(off.setFromSpherical(sp)); this.lookAt(this.focus); }
  pan(dx, dy) { const s = this.cam.position.distanceTo(this.focus) * 0.0015, r = new THREE.Vector3().setFromMatrixColumn(this.cam.matrixWorld, 0), u = new THREE.Vector3().setFromMatrixColumn(this.cam.matrixWorld, 1);
    const d = r.multiplyScalar(-dx * s).add(u.multiplyScalar(dy * s)); this.cam.position.add(d); this.focus.add(d); }
  touchMove(e) { const p = this.touch.get(e.pointerId); if (!p) return; const dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (this.touch.size === 1) { p.x = e.clientX; p.y = e.clientY; if (this.enabled) this.orbit(dx * 1.6, dy * 1.6); return; }
    const o = [...this.touch].find(([id]) => id !== e.pointerId)[1], d0 = Math.hypot(p.x - o.x, p.y - o.y); p.x = e.clientX; p.y = e.clientY; if (!this.enabled) return;
    const d1 = Math.hypot(p.x - o.x, p.y - o.y); this.pan(dx / 2, dy / 2);
    if (d0 > 10 && d1 > 10) { const off = this.cam.position.clone().sub(this.focus); off.setLength(THREE.MathUtils.clamp(off.length() * d0 / d1, 0.15, 60)); this.cam.position.copy(this.focus).add(off); } }
  lookAt(p) { const d = p.clone().sub(this.cam.position).normalize(); this.yaw = Math.atan2(-d.x, -d.z); this.pitch = Math.asin(THREE.MathUtils.clamp(d.y, -1, 1)); }
  setView(pos, target) { this.cam.position.copy(pos); this.focus.copy(target); this.lookAt(target); }
  update(dt) {
    if (!this.enabled) return;
    const k = this.keys, mv = new THREE.Vector3((k.has('KeyD') - k.has('KeyA')), (k.has('KeyE') - k.has('KeyQ')), (k.has('KeyS') - k.has('KeyW')));
    const sp = CAM.speed * (k.has('ShiftLeft') || k.has('ShiftRight') ? CAM.fast : 1);
    this.cam.quaternion.setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ'));
    const target = mv.applyQuaternion(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, this.yaw, 0))).multiplyScalar(sp);
    if (mv.lengthSq()) { const f = new THREE.Vector3(); this.cam.getWorldDirection(f); }
    this.vel.lerp(target, 1 - Math.exp(-CAM.damping * dt));
    this.cam.position.addScaledVector(this.vel, dt); this.focus.addScaledVector(this.vel, dt);
  }
}
