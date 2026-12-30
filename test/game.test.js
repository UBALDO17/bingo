import test from "node:test";
import assert from "node:assert/strict";
import { fillCard, isValidCard, checkClaim, PATTERNS, openPatterns } from "../src/game.js";
test("random cards are always valid and keep chosen numbers", () => {
  for (let i = 0; i < 500; i++) assert.ok(isValidCard(fillCard()));
  const c = Array(25).fill(0); c[0] = 7; c[24] = 75;
  const f = fillCard(c); assert.ok(isValidCard(f)); assert.equal(f[0], 7); assert.equal(f[24], 75);
});
test("bad cards are refused", () => {
  const c = fillCard(); const d = [...c]; d[0] = d[5]; assert.ok(!isValidCard(d));
  const e = [...c]; e[0] = 75; assert.ok(!isValidCard(e)); assert.ok(!isValidCard("x")); assert.ok(!isValidCard(null));
});
test("every pattern wins only when complete", () => {
  const a = fillCard(), b = fillCard();
  for (const p of Object.keys(PATTERNS)) for (const set of PATTERNS[p].sets) {
    const nums = set.filter((i) => i !== 12).map((i) => b[i]);
    assert.ok(checkClaim([a, b], [p], nums).ok, p);
    assert.ok(!checkClaim([b], [p], nums.slice(1)).ok, p);
  }
});
test("several patterns: each is won once, ties on the same number allowed", () => {
  const card = fillCard(), corners = [0, 4, 20, 24].map((i) => card[i]);
  assert.deepEqual(checkClaim([card], ["line", "corners"], corners).pats, ["corners"]);
  assert.deepEqual(checkClaim([card], ["line", "full"], card.filter(Boolean)).pats, ["line", "full"]);
  const g = { patterns: ["line", "full"], called: [1, 2, 3, 4], claims: [{ status: "win", pid: "a", pats: ["line"], at: 4 }] };
  assert.deepEqual(openPatterns(g, "a"), ["full"]); assert.deepEqual(openPatterns(g, "b"), ["line", "full"]);
  g.called.push(5); assert.deepEqual(openPatterns(g, "b"), ["full"]);
});
test("a good female voice is chosen first", async () => {
  const { niceVoices } = await import("../src/voice.js");
  const v = (name, lang = "en-US") => ({ name, lang });
  const first = (...l) => niceVoices(l)[0]?.name;
  assert.equal(first(v("Microsoft David - English (United States)"), v("Microsoft Zira - English (United States)"), v("Google US English")), "Google US English");
  assert.equal(first(v("Daniel", "en-GB"), v("Samantha"), v("Zarvox")), "Samantha");
  assert.equal(first(v("Google UK English Male", "en-GB"), v("Google UK English Female", "en-GB")), "Google UK English Female");
  assert.equal(first(v("English United States", "en_US")), "English United States");
  assert.equal(first(v("Amelie", "fr-FR")), undefined);
});
