import test from "node:test";
import assert from "node:assert/strict";
import { fillCard, isValidCard, checkClaim, PATTERNS } from "../src/game.js";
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
    assert.ok(checkClaim([a, b], p, nums).ok, p);
    assert.ok(!checkClaim([b], p, nums.slice(1)).ok, p);
  }
});
