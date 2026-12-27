// Creature table: actor folder (+ optional SLAL race) -> rigged game mesh and in-game race size. Edit freely.
//   base 'CA/x' = meshes/actors/<folder>/character assets/x.nif (dir overrides the folder name), scale = RACE record height
import { vfs, norm } from './vfs.js';

const T = {
  'atronachflame': { base: 'CA/atronachflame' },
  'atronachfrost': { base: 'CA/atronachfrost', scale: 1.3 },
  'atronachstorm': { base: 'CA/atronachstorm' },
  'bear': { base: 'CA/bear' },
  'canine': { base: 'CA/wolf', dir: 'character assets wolf', scale: 1.2 },
  'canine|dog': { base: 'CA/dog', dir: 'character assets dog' },
  'canine|canine': { base: 'CA/dog', dir: 'character assets dog' },
  'canine|fox': { base: 'meshes/actors/wolf/fox', dir: 'character assets wolf', scale: 1.2 },
  'chaurus': { base: 'CA/chauurusskin', scale: 0.65 },
  'chaurus|chaurusreaper': { base: 'CA/chauurusskin' },
  'cow': { base: 'CA/highlandcow' },
  'deer': { base: 'CA/elk_maleskin', scale: 0.85 },
  'dragon': { base: 'CA/dragon' },
  'dragonpriest': { base: 'CA/dragon_priest' },
  'draugr': { base: 'CA/draugrmale01' },
  'dwarvenspherecenturion': { base: 'CA/spherecenturion' },
  'dwarvenspider': { base: 'CA/dwarvenspidercenturion' },
  'dwarvensteamcenturion': { base: 'CA/steamcenturion' },
  'falmer': { base: 'CA/falmer_male' },
  'frostbitespider': { base: 'CA/frostbitespider', scale: 0.75 },
  'frostbitespider|largespider': { base: 'CA/frostbitespider', scale: 1.2 },
  'frostbitespider|giantspider': { base: 'CA/frostbitespider', scale: 1.9 },
  'giant': { base: 'CA/giant' },
  'goat': { base: 'CA/goat' },
  'hagraven': { base: 'CA/hagraven' },
  'horker': { base: 'CA/horker', scale: 1.2 },
  'horse': { base: 'CA/horse' },
  'icewraith': { base: 'CA/icewraith' },
  'mammoth': { base: 'CA/mammothwild' },
  'mudcrab': { base: 'CA/mcrab1', scale: 0.75 },
  'sabrecat': { base: 'CA/sabrecat' },
  'skeever': { base: 'CA/skeever' },
  'slaughterfish': { base: 'CA/slaughterfish' },
  'spriggan': { base: 'CA/spriggan' },
  'troll': { base: 'CA/troll' },
  'vampirelord': { base: 'CA/vampirelord', scale: 1.08 },
  'werewolfbeast': { base: 'CA/malebodywerewolf_1', scale: 1.13 },
  'wisp': { base: 'CA/wisp' },
  'ambient/chicken': { base: 'CA/chicken' },
  'ambient/hare': { base: 'CA/rabbit' },
  'dlc01/chaurusflyer': { base: 'CA/charurusflyer', scale: 0.69 },
  'dlc01/vampirebrute': { base: 'CA/vampirebrute' },
  'dlc02/benthiclurker': { base: 'CA/benthiclurker' },
  'dlc02/boarriekling': { base: 'CA/boar' },
  'dlc02/boarriekling|boarsmounted': { base: 'CA/boarriekling' },
  'dlc02/dwarvenballistacenturion': { base: 'CA/dwarvenballista' },
  'dlc02/hmdaedra': { base: 'CA/hmdaedra' },
  'dlc02/netch': { base: 'CA/netch', dir: 'characterassets' },
  'dlc02/riekling': { base: 'CA/riekling01' },
  'dlc02/scrib': { base: 'CA/scrib', scale: 0.5 },
};
const ALIAS = { dogs: 'dog', canines: 'canine', foxes: 'fox', chaurusreapers: 'chaurusreaper', largespiders: 'largespider', giantspiders: 'giantspider' };

export function creatureInfo(folder, race = '') {
  folder = folder.toLowerCase(); race = (race || '').toLowerCase(); const r = ALIAS[race] || race;
  return T[folder + '|' + r] || T[folder] || null;
}
// -> { mesh, scale, dir }: the rigged mesh from the game archives (else the installed file) for a creature
export async function creatureMesh(folder, race) {
  const c = creatureInfo(folder, race); if (!c?.base) return null; folder = folder.toLowerCase();
  const p = norm(c.base.startsWith('CA/') ? `meshes/actors/${folder}/${c.dir || 'character assets'}/${c.base.slice(3)}.nif` : c.base + '.nif');
  const mesh = vfs.index.has(p) ? 'vanilla/' + p : vfs.loose.has(p) ? p : null;
  return mesh && { mesh, scale: c.scale || 1, dir: c.dir };
}
// the creature's own idle animation, best match first
export function creatureIdle(folder) {
  const root = `meshes/actors/${folder.toLowerCase()}/`, rank = p => { const n = p.split('/').pop(); return /^mt_?idle\.hkx$/.test(n) ? 0 : /^idle\.hkx$/.test(n) ? 1 : /^(combat|1hm|h2h)?_?idle/.test(n) ? 2 : 3; };
  const l = [...vfs.index.keys()].filter(p => p.startsWith(root) && /\/animations[^/]*\//.test(p) && /idle[^/]*\.hkx$/.test(p));
  return l.sort((a, b) => rank(a) - rank(b) || a.length - b.length)[0] || null;
}
export const CREATURE_FOLDERS = [...new Set(Object.keys(T).map(k => k.split('|')[0]))].sort();