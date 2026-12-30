// Pure bingo rules, shared by both sides. A card is 25 numbers, row by row; index 12 is FREE (0).
export const LETTERS = ["B", "I", "N", "G", "O"];
export const FREE = 12;
export const MAX_CARDS = 12;
export const colOf = (n) => Math.floor((n - 1) / 15);
export const callName = (n) => `${LETTERS[colOf(n)]} ${n}`;
export const columnNumbers = (c) => Array.from({ length: 15 }, (_, i) => c * 15 + i + 1);

export function randInt(max) {
  const limit = Math.floor(2 ** 32 / max) * max;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf); while (buf[0] >= limit);
  return buf[0] % max;
}
export function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = randInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
/** Fills the empty cells at random and keeps whatever is already chosen. */
export function fillCard(card = Array(25).fill(0)) {
  const out = [...card];
  for (let c = 0; c < 5; c++) {
    const pool = shuffle(columnNumbers(c).filter((n) => !out.includes(n)));
    for (let r = 0; r < 5; r++) { const i = r * 5 + c; if (i !== FREE && !out[i]) out[i] = pool.pop(); }
  }
  return out;
}
export function isValidCard(card) {
  return Array.isArray(card) && card.length === 25 && new Set(card).size === 25 &&
    card.every((n, i) => i === FREE ? n === 0 : Number.isInteger(n) && n >= 1 && n <= 75 && colOf(n) === i % 5);
}

const all = Array.from({ length: 25 }, (_, i) => i);
const rows = [0, 1, 2, 3, 4].map((r) => all.filter((i) => Math.floor(i / 5) === r));
const cols = [0, 1, 2, 3, 4].map((c) => all.filter((i) => i % 5 === c));
const diags = [[0, 6, 12, 18, 24], [4, 8, 12, 16, 20]];
export const PATTERNS = {
  line: { name: "Any line", hint: "Across, down or diagonal", sets: [...rows, ...cols, ...diags], show: rows[1] },
  corners: { name: "4 corners", hint: "All four corners", sets: [[0, 4, 20, 24]] },
  x: { name: "Letter X", hint: "Both diagonals", sets: [[...new Set(diags.flat())]] },
  box: { name: "Box", hint: "The whole outside edge", sets: [all.filter((i) => i < 5 || i > 19 || i % 5 === 0 || i % 5 === 4)] },
  full: { name: "Full card", hint: "Every number (blackout)", sets: [all] },
};
/** Closest way to win any of `patterns` across a player's cards. `has(cardIndex, cell)` says whether a cell counts. */
export function bestWin(cards, patterns, has) {
  let best = null;
  cards.forEach((card, ci) => {
    const done = [], cells = new Set();
    let near = null;
    for (const pat of patterns) for (const set of PATTERNS[pat].sets) {
      const missing = set.filter((i) => i !== FREE && !has(ci, i));
      if (!missing.length) { if (!done.includes(pat)) done.push(pat); set.forEach((i) => cells.add(i)); }
      if (!near || missing.length < near.missing.length) near = { ci, pat, missing };
    }
    if (near && (!best || near.missing.length < best.missing.length || done.length > best.pats.length)) best = { ...near, pats: done, set: [...cells] };
  });
  return best;
}
export function checkClaim(cards, patterns, called) {
  const c = new Set(called);
  const b = bestWin(cards, patterns, (ci, i) => c.has(cards[ci][i]));
  return b && { ci: b.ci, set: b.set, pats: b.pats, missing: b.missing.map((i) => cards[b.ci][i]), ok: !b.missing.length };
}
/** Each pattern is one prize. It closes at the next number after it is won, so two people can tie on the same number. */
export function openPatterns({ patterns, claims, called }, pid) {
  return patterns.filter((p) => !claims.some((c) => c.status === "win" && c.pats.includes(p) && (c.pid === pid || called.length > c.at)));
}
