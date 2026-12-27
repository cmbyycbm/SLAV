// Animation health check: finds scenes whose files are missing, unreadable, don't fit the actor's skeleton, or decode with jumps.
import { loadHKX, HUMAN, REFNAMES } from './actor.js';
import { resolveCreature } from './sexlab.js';
import { vfs } from './vfs.js';
import { parseHKX } from './hkx.js';
const readAnim = async p => { const b = await vfs.get(p); if (!b) throw new Error('Missing'); return parseHKX(b); }; // uncached: scans thousands of files

const skelCache = new Map();
async function boneCount(actor) {
  const key = actor.type === 'Creature' ? 'c:' + (actor.stages[0]?.folder || '') + ':' + (actor.race || '') : actor.type === 'Male' ? 'm' : 'f';
  if (!skelCache.has(key)) skelCache.set(key, (async () => {
    const path = key === 'm' ? HUMAN.skeleton.Male : key === 'f' ? HUMAN.skeleton.Female : (await resolveCreature(actor.stages[0].folder, actor.race || '')).skel;
    return path ? (await loadHKX(path)).skeletons[0].bones.length : 0;
  })().catch(() => 0));
  return skelCache.get(key);
}
function maxJump(A) { // biggest frame-to-frame rotation (degrees) on any non-root track
  const nt = A.numTracks, d = A.data; let worst = 0;
  const skip = k => /tentacle|egg|twist|ponytail|ear0|finger|wing|branch|leech|metacarpus|beanworm/i.test(A.names?.[k] || ''); // authored snaps on secondary/prop bones
  for (let f = 1; f < A.numFrames; f++) for (let k = 1; k < nt; k++) { if (skip(k)) continue; const i = (f * nt + k) * 10, j = i - nt * 10;
    const dot = Math.abs(d[i + 3] * d[j + 3] + d[i + 4] * d[j + 4] + d[i + 5] * d[j + 5] + d[i + 6] * d[j + 6]); const a = 2 * Math.acos(Math.min(1, dot)) * 57.3; if (a > worst) worst = a; }
  return worst;
}
// returns [{scene, problems:[text]}]; onProgress(done, total)
export async function checkScenes(scenes, onProgress = () => {}, stop = { v: false }) {
  const out = []; let done = 0;
  for (const sc of scenes) {
    if (stop.v) break; const probs = [];
    for (const [ai, a] of sc.actors.entries()) {
      const bones = await boneCount(a);
      for (const [si, st] of a.stages.entries()) {
        const tag = `A${ai + 1} S${si + 1}`;
        try { const h = await readAnim(st.path); const A = h.anims[0];
          if (!A) { probs.push(`${tag}: no animation`); continue; }
          if (bones && A.numTracks > bones && !A.names && !REFNAMES[A.numTracks]) probs.push(`${tag}: ${A.numTracks} tracks > ${bones} bones (wrong skeleton)`);
          const j = maxJump(A); if (j > 120) probs.push(`${tag}: ${j.toFixed(0)}° jump (bad decode)`);
        } catch (e) { probs.push(`${tag}: ${/Missing/.test(e.message) ? 'file missing' : e.message}`); }
      }
    }
    if (probs.length) out.push({ scene: sc, problems: probs });
    onProgress(++done, scenes.length, out.length);
  }
  return out;
}
