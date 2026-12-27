// Mouse tools: select/move actors+lights+props (gizmo), pose bones (rotate gizmo), drag (IK / physics grab), pin, push.
import * as THREE from 'three';
import { TransformControls } from 'three/addons/TransformControls.js';
import { solveIK } from './physics.js';

const SKIP = /^x_|Camera|Weapon|Shield|AnimObject|Quiver|Bow|Magic|Saddle|Root|COM|Translate|Rotate|Look|Editor|NPCEyeBone|Head ?Track/i;
export class Interact {
  constructor(app) {
    this.app = app; this.mode = 'select'; this.ray = new THREE.Raycaster(); this.mouse = new THREE.Vector2(); this.pushRadius = 6;
    const tc = this.tc = new TransformControls(app.camera, app.renderer.domElement); tc.setSize(matchMedia('(pointer: coarse)').matches ? 1.3 : 0.8);
    app.scene.add(tc);
    tc.addEventListener('dragging-changed', e => { app.cam.enabled = !e.value; this.tcDragging = e.value; this.lastGizmo = performance.now(); });
    tc.addEventListener('objectChange', () => this.onGizmo());
    this.pinMarks = new THREE.Group(); app.scene.add(this.pinMarks);
    this.ikPins = new Map(); // bone -> world target (three world)
    const dom = app.renderer.domElement;
    dom.addEventListener('pointerdown', e => this.down(e));
    dom.addEventListener('pointermove', e => this.move(e));
    addEventListener('pointerup', e => this.up(e));
    dom.addEventListener('dblclick', e => this.dbl(e));
    addEventListener('keydown', e => { if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
      if (e.code === 'KeyT') tc.setMode('translate'); if (e.code === 'KeyR') tc.setMode('rotate'); if (e.code === 'KeyY') tc.setSpace(tc.space === 'local' ? 'world' : 'local');
      if (e.code === 'Escape') this.select(null); });
    this.toolMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), new THREE.MeshBasicMaterial({ color: 0x66ccff, transparent: true, opacity: 0.25, depthWrite: false }));
    this.toolMesh.visible = false; app.scene.add(this.toolMesh);
  }
  setMode(m) { this.mode = m; if (m !== 'select' && m !== 'pose') this.tc.detach(); if (m === 'pose') this.tc.setMode('rotate'); }
  pick(e, objs) {
    const r = this.app.renderer.domElement.getBoundingClientRect();
    this.mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.mouse, this.app.camera);
    return this.ray.intersectObjects(objs, true).filter(h => h.object.visible && h.object.material && !h.object.material.userData.noPick)[0];
  }
  actorMeshes() { return this.app.actors.flatMap(a => a.meshes().filter(m => m.visible && isVisible(m))); }
  nearestBone(actor, p) {
    let best = null, bd = Infinity; const w = new THREE.Vector3();
    for (const b of actor.allBones()) { if (SKIP.test(b.name)) continue; const d = b.getWorldPosition(w).distanceToSquared(p); if (d < bd) { bd = d; best = b; } }
    return best;
  }
  down(e, tap) {
    if (!e.isPrimary && !tap) { this.tap = null; return; }
    if (e.button !== 0 || e.altKey || this.tc.dragging || this.tc.axis) return;
    if (e.pointerType === 'touch' && this.mode === 'select' && !tap) { this.tap = { x: e.clientX, y: e.clientY, t: performance.now() }; return; } // finger: select on tap, so dragging can orbit
    const app = this.app;
    if (this.mode === 'select') {
      const lightHelpers = app.lights.list.map(h => h.userData.helper);
      const h = this.pick(e, [...lightHelpers, ...this.actorMeshes(), ...app.props]);
      if (!h) return this.select(null);
      if (h.object.userData.lightHolder) return this.select(h.object.userData.lightHolder);
      const a = h.object.userData.actor; if (a) return this.select(a);
      let p = h.object; while (p && !app.props.includes(p)) p = p.parent; if (p) this.select(p);
      return;
    }
    const h = this.pick(e, this.actorMeshes()); if (!h) return;
    const actor = h.object.userData.actor; let bone = this.nearestBone(actor, h.point); if (!bone) return;
    if (this.mode === 'drag' && !e.ctrlKey) { // fingers/toes -> grab the hand/foot (Ctrl = fine control)
      while (bone.parent && /Finger|Toe|Joint/i.test(bone.name) && !/Hand|Foot|Lft|Rft/.test(bone.name)) bone = bone.parent; }
    if (this.mode === 'pose') { this.tc.attach(bone); this.tc.setMode('rotate'); this.poseBone = { actor, bone }; app.ui.status(`Posing ${bone.name}`); return; }
    if (this.mode === 'pin') { this.togglePin(actor, bone); return; }
    app.cam.enabled = false;
    const n = new THREE.Vector3(); app.camera.getWorldDirection(n);
    this.plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, h.point);
    if (this.mode === 'drag') { this.drag = { actor, bone, target: h.point.clone(), offset: bone.getWorldPosition(new THREE.Vector3()).sub(h.point) }; app.ui.status(`Dragging ${bone.name} — pose is kept (Shift on release = discard, Ctrl = fingers)`); }
    if (this.mode === 'push') { this.pushing = true; this.setTool(h.point); }
  }
  move(e) {
    if (!this.drag && !this.pushing) return;
    const r = this.app.renderer.domElement.getBoundingClientRect();
    this.mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); this.ray.setFromCamera(this.mouse, this.app.camera);
    const p = new THREE.Vector3(); if (!this.ray.ray.intersectPlane(this.plane, p)) return;
    if (this.drag) this.drag.target.copy(p);
    if (this.pushing) { const h = this.pick(e, this.actorMeshes()); this.setTool(h ? h.point.clone().addScaledVector(this.ray.ray.direction, this.pushRadius * this.app.unit * 0.6) : p); }
  }
  up(e) {
    if (this.tap && e.isPrimary) { const t = this.tap, now = performance.now(); this.tap = null;
      if (now - t.t < 350 && Math.hypot(e.clientX - t.x, e.clientY - t.y) < 12) { const dbl = now - (this.lastTap || 0) < 380; this.lastTap = now; this.down({ button: 0, clientX: t.x, clientY: t.y, pointerType: 'touch' }, true); if (dbl && this.selected?.root) this.app.focus(this.selected); } }
    if (this.drag) { if (!e.shiftKey && !isPhys(this.app.physics, this.drag.actor, this.drag.bone)) this.bakePose(this.drag.actor); this.drag = null; this.app.physics.grab = null; }
    if (this.pushing) { this.pushing = false; this.app.physics.tool = null; this.toolMesh.visible = false; }
    if (this.mode !== 'select') this.app.cam.enabled = true;
  }
  dbl(e) { // double click on environment: move stage origin there
    // ignore double clicks that touch the gizmo, a light or an actor (they used to drag the whole stage to a wall)
    if (e.sourceCapabilities?.firesTouchEvents || this.mode !== 'select' || this.tc.axis || this.tc.dragging || performance.now() - (this.lastGizmo || 0) < 600) return;
    const app = this.app, hit = this.pick(e, [...app.lights.list.map(l => l.userData.helper), ...this.actorMeshes(), ...app.props]); if (hit) return;
    const h = this.pick(e, [app.env.group]); if (!h) return;
    const g = app.world.worldToLocal(h.point.clone()); app.setStageOrigin(g); app.ui.status('📍 Scene moved here · Ctrl+Z to undo');
  }
  setTool(p) {
    const app = this.app; this.toolMesh.visible = true; this.toolMesh.position.copy(p); this.toolMesh.scale.setScalar(this.pushRadius * app.unit);
    app.physics.tool = { p: app.world.worldToLocal(p.clone()), r: this.pushRadius };
  }
  togglePin(actor, bone) {
    const ph = this.app.physics, key = bone;
    if (ph.pins.has(key) || this.ikPins.has(key)) { ph.pins.delete(key); this.ikPins.delete(key); }
    else { const w = bone.getWorldPosition(new THREE.Vector3()); if (isPhys(ph, actor, bone)) ph.pins.set(key, this.app.world.worldToLocal(w.clone())); else this.ikPins.set(key, { actor, w }); }
    this.drawPins();
  }
  clearPins() { this.app.physics.pins.clear(); this.ikPins.clear(); this.drawPins(); }
  drawPins() {
    this.pinMarks.clear(); const m = new THREE.MeshBasicMaterial({ color: 0xff3355, depthTest: false });
    const all = [...this.ikPins.keys(), ...this.app.physics.pins.keys()];
    for (const b of all) { const s = new THREE.Mesh(new THREE.SphereGeometry(0.025, 10, 8), m); s.userData.bone = b; s.renderOrder = 999; this.pinMarks.add(s); }
  }
  // called each frame after animation, before physics
  update() {
    const app = this.app;
    for (const [b, { w }] of this.ikPins) solveIK(b, w, /Hand|Foot|Calf|Forearm/.test(b.name) ? 2 : 1);
    if (this.drag) {
      const { actor, bone, target, offset } = this.drag, t = target.clone().add(offset);
      if (isPhys(app.physics, actor, bone)) app.physics.grab = { bone, target: app.world.worldToLocal(t.clone()) };
      else solveIK(bone, t, /Hand|Foot|\[.Hnd\]|\[.ft/.test(bone.name) ? 2 : /Finger|Toe/.test(bone.name) ? 2 : /Head|Neck/.test(bone.name) ? 2 : 1);
    }
    for (const s of this.pinMarks.children) s.userData.bone.getWorldPosition(s.position);
  }
  bakePose(actor, end) { // store current IK result (end bone + ancestors) as pose offsets relative to animation
    const list = []; for (let x = end || this.drag?.bone, i = 0; x && x.isBone && i < 4; x = x.parent, i++) list.push(x);
    for (const b of list) { if (!b.userData.animQ) continue; const off = b.userData.animQ.clone().invert().multiply(b.quaternion); if (Math.abs(off.w) < 0.99999) actor.poseOffsets.set(b, off); }
  }
  select(o) {
    this.selected = o; const app = this.app; this.poseBone = null;
    if (!o) { this.tc.detach(); app.ui.onSelect(null); return; }
    if (o.isActor || o.root) { this.tc.attach(o.root); this.tc.setMode('translate'); }
    else this.tc.attach(o);
    app.ui.onSelect(o);
  }
  onGizmo() {
    const o = this.selected;
    if (this.poseBone) { const { actor, bone } = this.poseBone; const aq = bone.userData.animQ; if (aq) actor.poseOffsets.set(bone, aq.clone().invert().multiply(bone.quaternion)); return; }
    if (o && o.root) { const a = o, [f, s, u, r] = a.animOffset; a.offset.x = a.root.position.x - s; a.offset.y = a.root.position.y - f; a.offset.z = a.root.position.z - u; a.offset.rot = THREE.MathUtils.radToDeg(a.root.rotation.z) - r; this.app.ui.onSelect(a, true); }
  }
}
const isPhys = (ph, actor, bone) => { const st = ph.state.get(actor); return !!st && (st.springs.some(s => s.b === bone) || st.chains.some(c => c.bones.includes(bone))); };
const isVisible = o => { for (let x = o; x; x = x.parent) if (!x.visible) return false; return true; };
