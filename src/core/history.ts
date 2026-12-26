/** Snapshot-based undo. Call `commit` after an edit settles; identical snapshots are ignored. */
export class History {
  private past: string[] = []; private future: string[] = []; private now = '';
  constructor(private take: () => string, private apply: (s: string) => void | Promise<void>, private changed: () => void, private limit = 100) {}
  reset() { this.past = []; this.future = []; this.now = this.take(); this.changed(); }
  commit() { const s = this.take(); if (s === this.now) return; this.past.push(this.now); if (this.past.length > this.limit) this.past.shift(); this.now = s; this.future = []; this.changed(); }
  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
  async undo() { this.commit(); const s = this.past.pop(); if (s === undefined) return; this.future.push(this.now); this.now = s; await this.apply(s); this.changed(); }
  async redo() { const s = this.future.pop(); if (s === undefined) return; this.past.push(this.now); this.now = s; await this.apply(s); this.changed(); }
}
