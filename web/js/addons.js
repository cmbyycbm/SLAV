// Actor addon catalog (edit freely). Each entry matches NIF paths from Data (loose + BSA) and from mod folders ("mods/<mod>/...").
// sex: '', 'Male', 'Female' (filters the list) · creature: true → only for creature actors, matched against the creature's folder
// slot: actor part slot it replaces ('genitals', 'body', ...) or 'item' (added on top) · icon: shown in the Wardrobe tab
// combo: a matched body (BodySlide set by name) + a variant mesh/set, plus slider values (e.g. HoT Vagina needs its body fit slider)
export const ADDONS = [
  { name: 'TNG', icon: '⚥', re: /character assets\/tng\/(?!f_blank)\w+_1\.nif$/, sex: 'Male', slot: 'genitals' },
  { name: 'SOS', icon: '⚥', re: /(\/sos\/|schlong).*?(_1)?\.nif$/, sex: 'Male', slot: 'genitals' },
  { name: 'HoT Vagina', icon: '⚥', sex: 'Male', combo: { body: /\(HoT Vagina\)$/, nif: /hotvagina\/vag\w+_1\.nif$/, morphs: { HoTVaginaFit: 1 } } },
  { name: 'HIMBO Vagina (3BA)', icon: '⚥', sex: 'Male', combo: { body: /^HIMBO - 3BAVag - FullBodyForRaised$/, set: /^HIMBO - 3BAVag - (?!Full)\w+forRaised$/ } },
  { name: 'Male vagina (BodyMann)', icon: '⚥', re: /bodymann\/.*\.nif$/, sex: 'Male', slot: 'body' },
  { name: 'Pubes / body hair', icon: '🌿', re: /(pube|bodyhair|body hair).*\.nif$/, slot: 'item' },
  { name: 'Babo / BakaFactory ABC', icon: '🐺', re: /^mods\/[^/]*(abc|bakafactory)[^/]*\/meshes\/actors\/(?!character\/)(?!.*skeleton).*\.nif$/, creature: true, slot: 'body' },
  { name: 'Creature genitals', icon: '⚥', re: /^(mods\/[^/]*\/)?meshes\/actors\/(?!character\/).*(schlong|genital|penis|mnc_(?!.*skeleton)).*\.nif$/, creature: true, slot: 'item' },
  { name: 'Bodies from mods', icon: '🧍', re: /^mods\/[^/]+\/meshes\/actors\/character\/character assets\/(fe)?male(body|hands|feet)_1\.nif$/, slot: 'auto' },
];
export const slotFor = p => /hands/.test(p) ? 'hands' : /feet/.test(p) ? 'feet' : /head/.test(p) ? 'head' : /genital|schlong|vagina|\/sos\//.test(p) ? 'genitals' : 'body';
