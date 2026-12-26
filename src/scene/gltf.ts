import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { bake } from '../anim/edits';
import type { App } from '../app';

/** Current stage with every actor, for Blender and other tools. Physics is not baked. */
export async function exportGlb(app: App): Promise<Blob> {
  const root = new THREE.Group(), clips: THREE.AnimationClip[] = []; root.name = app.scene?.name ?? 'scene'; root.rotation.copy(app.view.world.rotation); root.scale.copy(app.view.world.scale);
  app.actors.forEach((a, i) => {
    if (!a) return; const map = new Map<string, THREE.Object3D>(), tag = (n: string) => `A${i + 1}_${n.replace(/[[\].:/]/g, '').trim().replace(/\s+/g, '_')}`;
    const copy = (o: THREE.Object3D, to: THREE.Object3D) => { for (const c of o.children) if (c instanceof THREE.Bone) { const b = new THREE.Bone(); b.name = tag(c.name); b.position.copy(c.position); b.quaternion.copy(c.quaternion); b.scale.copy(c.scale); to.add(b); map.set(c.uuid, b); copy(c, b); } };
    const g = new THREE.Group(); g.name = tag('Actor'); g.position.copy(a.root.position); g.quaternion.copy(a.root.quaternion); g.scale.copy(a.root.scale); root.add(g); copy(a.root, g);
    for (const p of a.parts) { const m = p.mesh; if (!(m instanceof THREE.SkinnedMesh) || !m.visible) continue; const geo = m.geometry.clone(); geo.deleteAttribute('aSoft'); const dr = m.geometry.drawRange; geo.setIndex(Array.from(m.geometry.index!.array.slice(0, dr.count === Infinity ? undefined : dr.count))); const s = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial({ name: m.name, color: (m.material as THREE.MeshStandardMaterial).color, roughness: 0.6, metalness: 0 })); s.name = tag(m.name); g.add(s); s.bind(new THREE.Skeleton(m.skeleton.bones.map(b => (map.get(b.uuid) as THREE.Bone) ?? map.values().next().value), m.skeleton.boneInverses), new THREE.Matrix4()); }
    const c = app.clip(i); if (!c) return; const b = bake(c, app.peekLayer(i)), n = b.bones.length, times = Float32Array.from({ length: b.frames }, (_, f) => (b.frames > 1 ? f / (b.frames - 1) * b.duration : 0)), tracks: THREE.KeyframeTrack[] = [];
    b.bones.forEach((name, t) => { if (!a.bones.has(name)) return; const pos = new Float32Array(b.frames * 3), rot = new Float32Array(b.frames * 4); for (let f = 0; f < b.frames; f++) { const o = (f * n + t) * 10; pos.set(b.data.subarray(o, o + 3), f * 3); rot.set(b.data.subarray(o + 3, o + 7), f * 4); } tracks.push(new THREE.VectorKeyframeTrack(`${tag(name)}.position`, times, pos), new THREE.QuaternionKeyframeTrack(`${tag(name)}.quaternion`, times, rot)); }); clips.push(new THREE.AnimationClip(`Actor ${i + 1}`, b.duration, tracks));
  });
  root.updateMatrixWorld(true); const out = await new GLTFExporter().parseAsync(root, { binary: true, animations: clips, onlyVisible: false }); return new Blob([out as ArrayBuffer], { type: 'model/gltf-binary' });
}
