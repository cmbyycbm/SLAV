/**
 * Extension points. Built-in features and third-party plugins register through the same object.
 * A plugin is an ES module: `export default { id, name, setup(slav) { … } }`.
 */
import type { App } from '../app';
export interface Panel { id: string; icon: string; title: string; /** (Re)build the panel. Called when it becomes visible and after `app.bus` "ui" events. */ render(host: HTMLElement, app: App): void; order?: number }
export interface Command { id: string; title: string; key?: string; run(app: App): void }
export interface Plugin { id: string; name: string; setup(api: PluginApi): void | Promise<void> }
export const panels: Panel[] = [], commands: Command[] = [];
export class PluginApi {
  constructor(readonly app: App) {}
  addPanel(p: Panel) { const i = panels.findIndex(x => x.id === p.id); if (i >= 0) panels[i] = p; else panels.push(p); panels.sort((a, b) => (a.order ?? 100) - (b.order ?? 100)); this.app.bus.emit('panels', undefined); }
  addCommand(c: Command) { const i = commands.findIndex(x => x.id === c.id); if (i >= 0) commands[i] = c; else commands.push(c); }
  /** Runs after actors are posed and before physics. */
  onPose(f: (dt: number) => void) { this.app.poseHooks.push(f); }
  /** For plugins that need the engine without bundling their own copy. */
  three() { return import('three'); }
}
export async function loadPlugin(source: string, app: App) {
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  try { const p = (await import(/* @vite-ignore */ url)).default as Plugin; if (!p?.id || typeof p.setup !== 'function') throw new Error('The file does not export a plugin'); await p.setup(new PluginApi(app)); return p; } finally { URL.revokeObjectURL(url); }
}
