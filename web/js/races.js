// Playable races: part overrides, texture swaps, head race morph (malehead/femaleheadraces.tri) and default skin tint. Edit freely.
const CA = 'meshes/actors/character/character assets/', T = 'textures/actors/character/';
const BRUTISH = 'mods/brutish argonian male/meshes/actors/character/character assets/';
export const RACES = {
  Nord: { tint: '#f6e6da', color: '#dfe8f0' },
  Breton: { tint: '#f8e4d6', color: '#d8c8f0' },
  Imperial: { tint: '#efd3bb', color: '#f0d890' },
  Redguard: { tint: '#a77656', color: '#c08050' },
  'High Elf': { morph: 'HighElfRace', tint: '#f2e2a4', color: '#f0e070' },
  'Wood Elf': { morph: 'WoodElfRace', tint: '#cfa47a', color: '#80b060' },
  'Dark Elf': { morph: 'DarkElfRace', tint: '#8f969e', color: '#6a7080' },
  Orc: { morph: 'OrcRace', tint: '#9fb07c', color: '#7a9a50' },
  Elder: { morph: 'ElderRace', tint: '#efd8c8', color: '#b0b0b0' },
  Khajiit: { beast: true, tint: '#ffffff', color: '#d8a050',
    Male: { parts: { head: CA + 'maleheadkhajiit.nif', eyes: CA + 'eyeskhajiit.nif', hair: CA + 'hair/khajiitmalehair01.nif', tail: CA + 'maletailkhajiit.nif' },
      tex: { body: T + 'khajiitmale/bodymale.dds', feet: T + 'khajiitmale/bodymale.dds', hands: T + 'khajiitmale/handsmale.dds' } },
    Female: { parts: { head: CA + 'femaleheadkhajiit.nif', eyes: CA + 'eyeskhajiitfemale.nif', hair: CA + 'hair/khajiitfemalehair01.nif', tail: CA + 'femaletailkhajiit.nif' },
      tex: { body: T + 'khajiitfemale/femalebody.dds', feet: T + 'khajiitfemale/femalebody.dds', hands: T + 'khajiitfemale/femalehands.dds' } } },
  Argonian: { beast: true, tint: '#ffffff', color: '#5a9a70',
    Male: { parts: { head: CA + 'maleheadargonian.nif', eyes: CA + 'eyesargonian.nif', hair: CA + 'hair/argonianmalehorns01.nif', hands: CA + 'malehandsargonian_1.nif', tail: CA + 'maletailargonian.nif' },
      tex: { body: T + 'argonianmale/argonianmalebody.dds', feet: T + 'argonianmale/argonianmalebody.dds', hands: T + 'argonianmale/argonianmalehands.dds' },
      // Brutish Argonian Male (mod folder): head, eyes and horns
      brutish: { head: BRUTISH + 'maleheadargonian.nif', eyes: BRUTISH + 'eyesargonian.nif', hair: BRUTISH + 'hair/argonianmalehorns01.nif' } },
    Female: { parts: { head: CA + 'femaleheadargonian.nif', eyes: CA + 'eyesargonian.nif', hair: CA + 'hair/argonianfemalehorns03hairline.nif', hands: CA + 'femalehandsargonian_1.nif', tail: CA + 'femaletailargonian.nif' },
      tex: { body: T + 'argonianfemale/argonianfemalebody.dds', feet: T + 'argonianfemale/argonianfemalebody.dds', hands: T + 'argonianfemale/argonianfemalehands.dds' } } },
};
export const raceMorph = (race) => RACES[race]?.morph || (RACES[race] && !RACES[race].beast ? race.replace(/\s/g, '') + 'Race' : null);
// resolved spec for an actor: { parts, tex, skelNif, tint }
export function raceSpec(race, sex, brutish = true) {
  const R = RACES[race]; if (!R) return { parts: {}, tex: {} };
  const S = R[sex] || {}, parts = { ...(S.parts || {}), ...(brutish && S.brutish ? S.brutish : {}) };
  return { parts, tex: S.tex || {}, skelNif: R.beast ? CA + 'skeletonbeast.nif' : null, tint: R.tint, morph: raceMorph(race), beast: R.beast ? race.toLowerCase() : null };
}
