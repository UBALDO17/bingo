// Voices come from the phone itself. Best-sounding female ones first; browsers don't label gender, so go by name.
const FEMALE = ["Ava", "Aria", "Jenny", "Emma", "Rosa", "Michelle", "Samantha", "Allison", "Susan", "Zoe", "Nicky", "Joelle", "Google US English", "Google UK English Female", "Sonia", "Libby", "Natasha", "Serena", "Karen", "Moira", "Tessa", "Kate", "Fiona", "Zira", "Hazel"];
const MALE = /\b(male|david|mark|guy|christopher|eric|roger|steffan|brian|andrew|ryan|thomas|james|william|george|daniel|alex|fred|aaron|arthur|gordon|rishi|oliver|tom|evan|nathan|lee|ralph|junior|albert|reed|rocko|eddy|grandpa)\b/i;
const NOVELTY = /\b(bad news|good news|bahh|bells|boing|bubbles|cellos|wobble|jester|organ|superstar|trinoids|whisper|zarvox|grandma|flo|sandy|shelley|kathy)\b/i;
const score = (v) => {
  const i = FEMALE.findIndex((n) => new RegExp(`\\b${n}\\b`, "i").test(v.name));
  return (i < 0 ? 0 : 100 - i) + (/natural|neural|premium/i.test(v.name) ? 60 : /enhanced/i.test(v.name) ? 40 : 0) + (/^en[-_](us|ph)/i.test(v.lang) ? 10 : 0);
};
export function niceVoices(all) {
  const names = new Set();
  return all.filter((v) => /^en\b|^en[-_]/i.test(v.lang) && !MALE.test(v.name) && !NOVELTY.test(v.name) && !names.has(v.name) && names.add(v.name))
    .sort((a, b) => score(b) - score(a)).slice(0, 6);
}
export const voiceLabel = (v) => v.name.replace(/^Microsoft\s+/, "").replace(/\s+Online/, "").replace(/\s+-\s+.*$/, "");
