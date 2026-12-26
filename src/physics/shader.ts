/**
 * GPU soft body. Skinned vertices are moved by (1) soft regions: spring-driven volumes attached to bones, and (2) contacts:
 * capsules of other actors that press the surface in. Cost is per vertex and constant, so it also runs on phones.
 */
import * as THREE from 'three';

export const MAX_REGIONS = 12, MAX_CONTACTS = 24;
export interface SoftUniforms { [k: string]: THREE.IUniform; uRegionN: { value: number }; uRegion: { value: THREE.Vector4[] }; uRegionD: { value: THREE.Vector3[] }; uCapN: { value: number }; uCapA: { value: THREE.Vector4[] }; uCapB: { value: THREE.Vector4[] }; uDent: { value: number } }
export const softUniforms = (): SoftUniforms => ({
  uRegionN: { value: 0 }, uRegion: { value: Array.from({ length: MAX_REGIONS }, () => new THREE.Vector4()) }, uRegionD: { value: Array.from({ length: MAX_REGIONS }, () => new THREE.Vector3()) },
  uCapN: { value: 0 }, uCapA: { value: Array.from({ length: MAX_CONTACTS }, () => new THREE.Vector4()) }, uCapB: { value: Array.from({ length: MAX_CONTACTS }, () => new THREE.Vector4()) }, uDent: { value: 1 },
});

const HEAD = /* glsl */`
attribute float aSoft;
uniform int uRegionN, uCapN; uniform vec4 uRegion[${MAX_REGIONS}]; uniform vec3 uRegionD[${MAX_REGIONS}];
uniform vec4 uCapA[${MAX_CONTACTS}], uCapB[${MAX_CONTACTS}]; uniform float uDent;
vec3 slavSoft(vec3 p, vec3 n) {
  if (aSoft <= 0.0) return p;
  for (int i = 0; i < ${MAX_REGIONS}; i++) { if (i >= uRegionN) break; float d = distance(p, uRegion[i].xyz) / uRegion[i].w; float w = max(0.0, 1.0 - d * d); p += uRegionD[i] * (w * w * aSoft); }
  for (int i = 0; i < ${MAX_CONTACTS}; i++) {
    if (i >= uCapN) break; vec3 a = uCapA[i].xyz, ab = uCapB[i].xyz - a; float r = uCapA[i].w;
    vec3 v = p - a - ab * clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-8), 0.0, 1.0); float d = length(v), reach = r * 1.25;
    if (d < reach) { vec3 dir = v / max(d, 1e-5); float facing = clamp(0.35 - dot(dir, n), 0.0, 1.0); p += normalize(dir - n) * (min(reach - d, r) * facing * aSoft * uDent); }
  }
  return p;
}`;

/** Patches a standard material. Meshes using it must have an identity world matrix (skinning output is already in world space). */
export function patchMaterial(m: THREE.MeshStandardMaterial, u: SoftUniforms, modelSpaceNormals: boolean) {
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${HEAD}\nvarying mat3 vSkinRot;`)
      .replace('#include <skinning_vertex>', `#include <skinning_vertex>
#ifdef USE_SKINNING
  { mat3 sr = mat3(bindMatrixInverse * (skinWeight.x * boneMatX + skinWeight.y * boneMatY + skinWeight.z * boneMatZ + skinWeight.w * boneMatW) * bindMatrix); vSkinRot = sr; transformed = slavSoft(transformed, normalize(sr * normal)); }
#endif`);
    if (modelSpaceNormals) s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying mat3 vSkinRot;')
      // Skyrim stores model-space normals as (x, z, y)
      .replace('#include <normal_fragment_maps>', `#ifdef USE_NORMALMAP_OBJECTSPACE
  vec3 msn = texture2D(normalMap, vNormalMapUv).rbg * 2.0 - 1.0; normal = normalize(normalMatrix * (vSkinRot * msn));
  #ifdef DOUBLE_SIDED
  normal *= faceDirection;
  #endif
#endif`);
  };
  m.customProgramCacheKey = () => `slav-soft-${modelSpaceNormals}`;
}
