import { Bus } from './bus';

const phone = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
export const defaults = {
  quality: (phone ? 'medium' : 'high') as 'low' | 'medium' | 'high',
  textureSize: phone ? 1024 : 2048, shadows: !phone, normalMaps: true, fpsCap: 0, showFps: false,
  physics: true, contacts: true, jiggle: 1, dent: 1, showColliders: false, showBones: false,
  speed: 1, blend: 0.25, loop: 'advance' as 'stage' | 'advance' | 'shuffle', defaultTimer: 8,
  accent: '#c9a45c', uiScale: 1, repos: [] as string[], favorites: [] as string[], recent: [] as string[], consent: false, plugins: [] as string[],
};
export type Settings = typeof defaults;

const KEY = 'slav.settings';
function load(): Settings { try { return { ...defaults, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return { ...defaults }; } }
export const settings: Settings = load();
export const settingsBus = new Bus<{ change: keyof Settings }>();
export function setSetting<K extends keyof Settings>(k: K, v: Settings[K]) {
  settings[k] = v; try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* storage full or blocked: keep the in-memory value */ }
  settingsBus.emit('change', k);
}
