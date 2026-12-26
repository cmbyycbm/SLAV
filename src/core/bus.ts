/** Typed event emitter. */
export class Bus<M> {
  private map = new Map<keyof M, Set<(v: any) => void>>();
  on<K extends keyof M>(k: K, f: (v: M[K]) => void) { let s = this.map.get(k); if (!s) this.map.set(k, (s = new Set())); s.add(f); return () => { s!.delete(f); }; }
  emit<K extends keyof M>(k: K, v: M[K]) { this.map.get(k)?.forEach(f => { try { f(v); } catch (e) { console.error(`Handler for "${String(k)}" failed`, e); } }); }
}
