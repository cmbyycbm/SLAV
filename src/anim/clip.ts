import { parseHkx, type HkAnimation, type HkSkeleton } from '../formats/hkx';
import type { Vfs } from '../core/vfs';

export interface Clip { path: string; duration: number; frames: number; bones: string[]; /** frames × bones × 10: t3 q4 s3 */ data: Float32Array; annotations: { time: number; text: string }[]; warning?: string }

export function makeClip(path: string, a: HkAnimation, sk?: HkSkeleton): Clip {
  let warning: string | undefined;
  const bones = Array.from({ length: a.tracks }, (_, i) => {
    const b = a.trackToBone.length ? a.trackToBone[i] : i, own = a.trackNames[i];
    return (sk && a.tracks <= sk.bones.length ? sk.bones[b] : undefined) ?? (own || sk?.bones[b] || '');
  });
  if (sk && a.tracks > sk.bones.length) warning = `Animation has ${a.tracks} tracks but the skeleton has ${sk.bones.length} bones. Install the skeleton this pack was made for.`;
  else if (bones.every(b => !b)) warning = 'No skeleton.hkx found, so the animation cannot be matched to bones.';
  return { path, duration: Math.max(a.duration, 1e-3), frames: a.frames, bones, data: a.data, annotations: a.annotations, warning };
}

/** Decoded clips are large, so only the most recently used ones are kept. */
export class ClipCache {
  private clips = new Map<string, Promise<Clip>>(); private skels = new Map<string, Promise<HkSkeleton | undefined>>();
  constructor(private vfs: Vfs, private limit = 48) {}
  clear() { this.clips.clear(); this.skels.clear(); }
  skeleton(hkx: string) {
    let s = this.skels.get(hkx);
    // skeleton.hkx holds the animation skeleton first and the ragdoll second
    if (!s) this.skels.set(hkx, (s = this.vfs.read(hkx).then(d => parseHkx(d).skeletons.sort((a, b) => +/ragdoll/i.test(a.name) - +/ragdoll/i.test(b.name) || b.bones.length - a.bones.length)[0]).catch(e => { console.warn(hkx, e); return undefined; })));
    return s;
  }
  load(path: string, skeletonHkx: string): Promise<Clip> {
    const key = `${path}|${skeletonHkx}`; let c = this.clips.get(key);
    if (c) this.clips.delete(key);
    else {
      c = Promise.all([this.vfs.read(path), this.skeleton(skeletonHkx)]).then(([d, sk]) => { const a = parseHkx(d).animations[0]; if (!a) throw new Error('This HKX file has no animation in it'); return makeClip(path, a, sk); });
      c.catch(() => this.clips.delete(key));
    }
    this.clips.set(key, c); if (this.clips.size > this.limit) this.clips.delete(this.clips.keys().next().value!);
    return c;
  }
}
