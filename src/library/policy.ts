/** Content policy: the viewer never loads child assets. Applied to every mounted file and to every library entry. */
const PATH = /(^|[\/_\s\-.])(child|children|kid|kids)(body|head|hands?|feet|foot|skeleton|_|\/|\s|\.|\d|$)|childskeleton|childbody|childhead|rs ?children|\b(loli|shota)/i;
const TEXT = /\b(loli\w*|shota\w*|child|children|kids?|underage|minors?|toddlers?|preteens?)\b/i;
export const allowedPath = (p: string) => !PATH.test(p);
export const allowedText = (...s: string[]) => !s.some(x => TEXT.test(x));
