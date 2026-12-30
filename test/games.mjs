// Real phones-in-a-game tests over the live connection: separate games at the same time.
// node test/games.mjs [url]   (no url = the built files in docs/)
import { chromium, devices } from "playwright";
import { createServer } from "node:http";
import { readFileSync, mkdirSync } from "node:fs";
import assert from "node:assert/strict";

let url = process.argv[2], srv;
if (!url) {
  const T = { html: "text/html", js: "text/javascript", css: "text/css", svg: "image/svg+xml", woff2: "font/woff2" };
  srv = createServer((q, r) => {
    const p = q.url === "/" ? "/index.html" : q.url.split("?")[0];
    try { const b = readFileSync("docs" + p); r.setHeader("content-type", T[p.split(".").pop()]); r.end(b); } catch { r.statusCode = 404; r.end(); }
  }).listen(0);
  await new Promise((ok) => srv.once("listening", ok));
  url = `http://localhost:${srv.address().port}/`;
}
mkdirSync("test-results", { recursive: true });
const b = await chromium.launch({ headless: true, channel: process.env.CHANNEL || "chrome", args: process.env.RESOLVE ? [`--host-resolver-rules=MAP ${process.env.RESOLVE}`] : [] });
const errors = [];

async function phone(tag) {
  const c = await b.newContext({ ...devices["Pixel 7"], viewport: { width: 360, height: 700 } });
  await c.addInitScript(() => { window.said = []; if (window.speechSynthesis) speechSynthesis.speak = (u) => window.said.push(u.text); });
  const p = await c.newPage(); p.setDefaultTimeout(9000);
  p.on("pageerror", (e) => errors.push(`${tag}: ${e}`));
  p.on("console", (m) => m.type() === "error" && errors.push(`${tag}: ${m.text()}`));
  p.shot = async (n) => {
    await p.waitForTimeout(650); await p.screenshot({ path: `test-results/${n}.png` });
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${n} overflows`);
  };
  return p;
}
const act = (p, a, i = 0) => p.locator(`[data-act="${a}"]`).nth(i).click();
const off = (p) => p.locator('[data-act="auto"][data-v="0"]').click(); // these games call by hand
const callBingo = (p) => act(p, "bingo");
const hasLine = (p) => p.evaluate(() => [...document.querySelectorAll(".card")].some((c) => {
  const on = [...c.querySelectorAll(".grid > *")].map((e) => e.classList.contains("on")), five = [0, 1, 2, 3, 4];
  return five.some((r) => five.every((k) => on[r * 5 + k]) || five.every((k) => on[k * 5 + r])) || five.every((k) => on[k * 6]) || five.every((k) => on[4 + k * 4]);
}));
const lastBall = (p) => p.waitForSelector(".caller .ball.mid:not(.blank)");
async function newGame(shots) {
  const host = await phone("host"); await host.goto(url); if (shots) await host.shot("1-home");
  await act(host, "host"); return { host, code: await host.locator(".code").innerText() };
}
async function join(code, name) {
  const p = await phone(name); await p.goto(`${url}#${code}`); await p.fill("#name", name); await p.click("text=Get my cards"); return p;
}

async function cardsAndRealBalls() {
  const { host, code } = await newGame(true); await host.shot("2-lobby");
  await act(host, "voice"); await host.waitForSelector(".voices button");
  console.log("voices here:", await host.locator(".voices button").allInnerTexts());
  const v = host.locator(".voices button"); if (await v.count() > 1) { await v.nth(1).click(); assert.equal(await v.nth(1).getAttribute("aria-pressed"), "true"); }
  await host.shot("16-voice"); await act(host, "close");
  const ben = await phone("typed"); await ben.goto(url);
  await ben.fill("#code", code.toLowerCase()); await ben.fill("#name", "<b>Ben</b>"); await ben.click("text=Get my cards"); await act(ben, "ready");
  const ana = await join(code, "Ana"), filled = () => ana.locator(".grid button:not(.empty)").count();
  await act(ana, "addown"); await act(ana, "picknum", 2); assert.equal(await filled(), 1);
  await act(ana, "pickcell", 0); await act(ana, "erasecell"); assert.equal(await filled(), 0);
  await act(ana, "picknum", 6); await ana.shot("3-edit"); await act(ana, "fillrest"); await act(ana, "savecard");
  assert.equal((await ana.locator(".slot").nth(1).locator(".grid > *").first().innerText()).trim(), "7");
  await ana.shot("4-cards"); await act(ana, "ready");
  await host.waitForSelector("text=2 players, 3 cards"); await host.shot("5-joined");
  await act(host, "manual", 1); await act(host, "hit", 6); await lastBall(ana); await host.shot("12-realballs");
  await act(host, "unhit"); await ana.waitForSelector(".caller .ball.blank");
}

async function falseClaimEraseReload() {
  const { host, code } = await newGame(); const ben = await join(code, "Ben"); await act(ben, "ready");
  await host.waitForSelector("text=1 player, 1 card"); await act(host, "next"); await off(host); await lastBall(ben);
  const plain = await ben.locator(".bingo").evaluate((e) => e.className + getComputedStyle(e).animationName);
  await callBingo(ben); await ben.waitForSelector("text=Check your card again"); assert.equal(await ben.locator("text=more stamp").count(), 0);
  assert.equal(await host.locator("#claim").count(), 0); // too early: the announcer hears nothing
  for (let i = 0; i < 5; i++) await ben.locator(".grid button").nth(i).click();
  await ben.shot("6-stamped");
  assert.equal(await ben.locator(".bingo").evaluate((e) => e.className + getComputedStyle(e).animationName), plain, "button must not give the win away");
  await callBingo(ben);
  await host.waitForSelector(".verdict.bad"); await host.shot("7-false"); await ben.waitForSelector("#checking .verdict.bad"); await act(host, "nowin");
  await ben.waitForSelector("text=Not yet. Still waiting");
  const cell = ben.locator(".grid button").first(), on = () => ben.locator(".grid button.on").count();
  await cell.click(); assert.equal(await cell.getAttribute("aria-pressed"), "false");
  await act(ben, "undo"); assert.equal(await cell.getAttribute("aria-pressed"), "true");
  await act(ben, "clearmarks"); assert.equal(await on(), 0);
  await ben.locator(".toast button").click(); assert.equal(await on(), 5);
  await Promise.all([ben.reload(), host.reload()]);
  await lastBall(ben); assert.equal(await on(), 5);
  await host.waitForSelector(".stage"); assert.match(await host.locator(".stage p").innerText(), /1 of 75/);
  await host.waitForSelector(".offline", { state: "detached" });
  await act(host, "next"); await ben.waitForSelector(".tray .ball"); // still connected after both reloads
}

async function winAndNewRound() {
  const { host, code } = await newGame();
  const [ana, cy] = await Promise.all([join(code, "Ana"), join(code, "Cy")]);
  for (let i = 0; i < 3; i++) await act(ana, "addrandom");
  await act(ana, "fewer"); await act(ana, "fewer"); await ana.shot("17-counter");
  await act(ana, "ready"); await act(cy, "ready"); await host.waitForSelector("text=2 players, 3 cards");
  let won = false;
  for (let k = 0; k < 75 && !won; k++) {
    await act(host, "next"); if (!k) await off(host); const n = (await host.locator(".ball.big").innerText()).replace(/\D/g, "");
    await ana.waitForFunction((x) => document.querySelector(".caller .mid")?.innerText.replace(/\D/g, "") === x, n);
    for (const c of (await ana.locator(`.grid button[aria-label$=" ${n}"]:not(.on)`).all()).reverse()) await c.click(); // last first: stamping one drops it from the match
    won = await hasLine(ana);
  }
  await host.shot("8-calling"); await ana.shot("9-ready"); for (const [w, h] of [[375, 667], [390, 844], [320, 568], [740, 360]]) {
    await ana.setViewportSize({ width: w, height: h }); await ana.shot(`20-play-${w}`);
    const m = await ana.evaluate(() => ({ page: document.documentElement.scrollHeight - innerHeight, cards: [...document.querySelectorAll(".card")].every((c) => { const r = c.getBoundingClientRect(), d = document.querySelector(".dock").getBoundingClientRect(); return r.top >= 0 && r.bottom <= (innerHeight < 520 ? innerHeight : d.top + 1); }), cell: (({ width, height }) => [Math.round(width), Math.round(height)])(document.querySelector(".grid button").getBoundingClientRect()) }));
    console.log(`two cards at ${w}x${h}:`, JSON.stringify(m)); assert.ok(m.page <= 0, "page scrolls"); assert.ok(m.cards, "both cards visible");
  }
  await ana.setViewportSize({ width: 375, height: 667 }); await act(ana, "called"); await ana.shot("21-board");
  assert.ok(await ana.evaluate(() => { const v = document.querySelector(".veil"); return v.scrollHeight <= v.clientHeight; }), "called numbers fit without scrolling"); await act(ana, "close");
  await callBingo(ana); await host.waitForSelector(".verdict.good"); await host.shot("10-claim");
  const shownCard = (p, id) => p.locator(id + " .mini .grid > *").evaluateAll((l) => l.map((e) => e.innerText + e.className));
  await cy.waitForSelector("#checking .verdict.good"); await cy.shot("29-everyone-sees");
  const size = await cy.locator("#checking .mini .grid").boundingBox(); assert.ok(size.height > 150 && Math.abs(size.width - size.height) < 12, "card in the popup is drawn properly " + JSON.stringify(size));
  assert.deepEqual(await shownCard(cy, "#checking"), await shownCard(host, "#claim"), "players see the same card as the announcer");
  await act(cy, "hidecheck"); await cy.waitForSelector("#checking", { state: "detached" }); // can go back to their own cards
  const said = await host.evaluate(() => window.said); assert.ok(said.includes("Bingo! Ana has bingo!"), said.join("|"));
  assert.match(said[0], /^[BINGO], \d+\.$/); console.log("announcer says:", said[0]);
  await ana.setViewportSize({ width: 1280, height: 900 }); await ana.shot("18-laptop"); await ana.setViewportSize({ width: 360, height: 700 });
  await act(host, "win"); await cy.waitForSelector("#winner:has-text('Ana won!')"); await cy.shot("30-winner-other"); await ana.waitForSelector("#winner"); await ana.shot("11-winner");
  await act(ana, "close"); await act(host, "newround");
  await ana.waitForFunction(() => !document.querySelector(".grid button.on")); await ana.waitForSelector("text=Change cards");
}

async function wrongCode() {
  const p = await join("QQQQ", "Lost"); p.setDefaultTimeout(15000);
  await p.waitForSelector("text=Enter a different code"); assert.ok(await p.locator('[data-act="ready"]').isDisabled()); await p.shot("19-wrong-code");
  await p.click("text=Enter a different code"); await p.waitForSelector("#code");
}

async function autoCall() {
  const { host, code } = await newGame(); const p = await join(code, "Leo"); await act(p, "ready"); await host.waitForSelector("text=1 player, 1 card");
  const at = (n) => host.waitForSelector(`.stage p:text-is("${n} of 75 called")`), count = () => host.locator(".stage p").innerText();
  await act(host, "next"); let t = Date.now(); assert.equal(await host.locator('[data-act="auto"][data-v="5"]').getAttribute("aria-pressed"), "true");
  await at(2); let took = Date.now() - t; assert.ok(took > 4300 && took < 6000, "default is 5 seconds, took " + took); await host.shot("23-auto");
  for (let i = 0; i < 5; i++) await p.locator(".grid button").nth(i).click();
  await callBingo(p); await host.waitForSelector("#claim"); const held = await count();
  await host.waitForTimeout(5600); assert.equal(await count(), held, "waits while a card is checked");
  await act(host, "nowin"); await at(Number(held.split(" ")[0]) + 1); // carries on by itself
  const now = Number((await count()).split(" ")[0]); await host.locator('[data-act="auto"][data-v="3"]').click(); t = Date.now();
  await at(now + 1); took = Date.now() - t; assert.ok(took > 2500 && took < 4000, "3 seconds took " + took);
  assert.match((await host.evaluate(() => window.said)).at(-1), /^[BINGO], \d+\.$/);
  await off(host); const n = await count(); await host.waitForTimeout(3500); assert.equal(await count(), n, "Off stops it");
}

async function pauseGame() {
  const { host, code } = await newGame(); const p = await join(code, "Pau"); await act(p, "ready"); await host.waitForSelector("text=1 player, 1 card");
  const count = () => host.locator(".stage p").innerText();
  await act(host, "next"); await lastBall(p); const card = () => p.locator(".card").boundingBox(), spot = await card();
  await act(host, "pause"); await p.waitForSelector(".caller .paused"); const n = await count(); await host.shot("25-paused"); await p.shot("26-paused-player");
  assert.deepEqual(await card(), spot, "card must not move");
  await host.waitForTimeout(3000); assert.equal(await count(), n, "auto call waits");
  await p.locator(".grid button").first().click(); assert.equal(await p.locator(".grid button.on").count(), 1); // stamping still works
  await host.reload(); await host.waitForSelector(".stage .paused"); assert.equal(await count(), n); // stays paused after a reload
  for (let i = 1; i < 5; i++) await p.locator(".grid button").nth(i).click();
  await host.waitForSelector(".offline", { state: "detached" }); await callBingo(p); await host.waitForSelector("#claim"); await act(host, "nowin"); await p.waitForSelector("#checking", { state: "detached" });
  await host.waitForTimeout(5500); assert.equal(await count(), n, "a checked claim must not end the pause");
  await act(host, "resumecalls"); await p.waitForSelector(".caller .paused", { state: "detached" });
  await host.waitForSelector('.stage p:text-is("2 of 75 called")'); // calls again by itself
}

async function cardsKeptForNextDay() {
  const one = await newGame(), p = await join(one.code, "Kay"), numbers = () => p.locator(".grid > *").allInnerTexts();
  await act(p, "addrandom"); await act(p, "ready"); await one.host.waitForSelector("text=1 player, 2 cards");
  await act(one.host, "next"); await off(one.host); await lastBall(p); await p.locator(".grid button").first().click();
  const mine = await numbers();
  // Next day, same game: both phones closed and opened again from the first page.
  await Promise.all([one.host.goto("about:blank"), p.goto("about:blank")]);
  await one.host.goto(url); await act(one.host, "resume"); await one.host.waitForSelector(".stage");
  await p.goto(url); await p.shot("27-back"); await act(p, "again"); await lastBall(p);
  assert.deepEqual(await numbers(), mine); assert.equal(await p.locator(".grid button.on").count(), 1);
  // Another day, new game with a new code: the same cards are offered, without stamps.
  const two = await newGame(); await p.goto("about:blank"); await p.goto(`${url}#${two.code}`); assert.equal(await p.inputValue("#name"), "Kay");
  await p.click("text=Get my cards"); await p.waitForSelector("text=your cards from last time"); await p.shot("28-kept"); await act(p, "ready");
  await two.host.waitForSelector("text=1 player, 2 cards"); assert.deepEqual(await numbers(), mine); assert.equal(await p.locator(".grid button.on").count(), 0);
}

async function updatesByItself() {
  const { host, code } = await newGame(), p = await join(code, "Uma"); await act(p, "ready"); await host.waitForSelector("text=1 player, 1 card");
  await act(host, "next"); await off(host); await lastBall(p); await p.locator(".grid button").nth(3).click(); const cards = await p.locator(".grid > *").allInnerTexts();
  let loads = 0, hostLoads = 0; p.on("load", () => loads++); host.on("load", () => hostLoads++);
  for (const x of [p, host]) await x.route(/check=/, (r) => r.fulfill({ contentType: "text/html", body: '<script src="app.js?v=ffff0000"></script>' }));
  await p.waitForSelector(".toast", { state: "detached" });
  const wake = (x) => x.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await Promise.all([wake(p), wake(host)]); await p.waitForTimeout(2500); await lastBall(p); await Promise.all([wake(p), wake(host)]); await p.waitForTimeout(4000);
  assert.equal(loads, 1, "player page reloads once, no loop"); assert.equal(hostLoads, 0, "announcer is not interrupted during a round");
  assert.deepEqual(await p.locator(".grid > *").allInnerTexts(), cards); assert.equal(await p.locator(".grid button.on").count(), 1);
}

async function twoPrizes() {
  const { host, code } = await newGame(); const ana = await join(code, "Ana"); await act(ana, "ready"); await host.waitForSelector("text=1 player, 1 card");
  await act(host, "pattern", 0); await host.waitForSelector("text=Keep at least one"); // the last one can't be switched off
  await act(host, "pattern", 1); await act(host, "pattern", 4);
  assert.equal(await host.locator('[data-act="pattern"][aria-pressed="true"]').count(), 3); await host.shot("13-several");
  await act(host, "manual", 1);
  const nums = (await ana.locator(".grid button").allInnerTexts()).map(Number);
  async function callAndStamp(list) {
    for (const n of list) {
      await host.locator(`[data-act="hit"][data-n="${n}"]`).click();
      await ana.waitForFunction((x) => document.querySelector(".caller .mid")?.innerText.replace(/\D/g, "") === x, String(n));
      await ana.locator(`.grid button[aria-label$=" ${n}"]`).click();
    }
  }
  const claim = async (text) => { await callBingo(ana); await host.waitForSelector(`.verdict.good:has-text("${text}")`); await act(host, "win"); await ana.waitForSelector("#winner"); await act(ana, "close"); };
  await callAndStamp(nums.slice(0, 5)); await claim("Any line");
  assert.equal(await host.locator('.dock [data-act="newround"]').count(), 0); // prizes left, so the round goes on
  await ana.shot("14-one-won"); await host.shot("15-one-won");
  await callAndStamp(nums.slice(5)); await claim("4 corners and Full card");
  await ana.waitForSelector(".bingo:has-text('You won!')"); await host.waitForSelector("text=All prizes are won");
}

async function manyCardsStayPut() {
  const { host, code } = await newGame(); const p = await join(code, "Mia");
  for (let i = 0; i < 4; i++) await act(p, "addrandom"); await act(p, "ready"); await host.waitForSelector("text=1 player, 5 cards");
  await act(host, "next"); await off(host); await lastBall(p); assert.equal(await p.locator(".card").count(), 4);
  for (const [w, h] of [[375, 667], [390, 844], [412, 915], [320, 568], [360, 700]]) {
    await p.setViewportSize({ width: w, height: h }); await p.locator(".grid button").nth(1).click(); await p.shot(`31-four-${w}`); await p.locator(".grid button").nth(1).click();
    const m = await p.evaluate(() => { const d = document.querySelector(".dock").getBoundingClientRect().top, b = document.querySelector(".grid button").getBoundingClientRect(); return { fit: [...document.querySelectorAll(".card")].every((c) => { const r = c.getBoundingClientRect(); return r.top >= 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= d + 1; }), cell: [Math.round(b.width), Math.round(b.height)] }; });
    console.log(`four cards at ${w}x${h}:`, JSON.stringify(m)); assert.ok(m.fit, "four cards fit");
    assert.ok(await p.evaluate(() => [...document.querySelectorAll(".card .grid > * > span")].every((e) => { const a = e.getBoundingClientRect(), b = e.parentElement.getBoundingClientRect(); return a.left >= b.left && a.right <= b.right; })), "no text is cut off in its box");
  }
  const spot = () => p.evaluate(() => [...document.querySelectorAll(".caller, .card, .dock")].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); }).join("|") + "|" + scrollX + "," + scrollY);
  const before = await spot(), cdp = await p.context().newCDPSession(p);
  for (const [dx, dy] of [[0, -250], [0, 250], [-200, 0], [200, 0]]) { // real finger swipes on the cards
    await cdp.send("Input.synthesizeScrollGesture", { x: 180, y: 350, xDistance: dx, yDistance: dy, gestureSourceType: "touch", speed: 2000 });
    assert.equal(await spot(), before, "moved when swiped");
  }
  await p.shot("22-five-cards"); await act(p, "page", 1); assert.equal(await p.locator(".card").count(), 1);
  await p.locator(".grid button").first().click(); await act(p, "page", 0); assert.equal(await p.locator(".grid button.on").count(), 0);
  await act(p, "page", 1); assert.equal(await p.locator(".grid button.on").count(), 1); // stamps stay with their card
  const q = await join(code, "Tri"); await act(q, "addrandom"); await act(q, "addrandom"); await act(q, "ready"); await lastBall(q); assert.equal(await q.locator(".card").count(), 3); assert.equal(await q.locator(".pages").count(), 0); await q.shot("32-three");
}

const t0 = Date.now(), games = [cardsAndRealBalls, falseClaimEraseReload, winAndNewRound, twoPrizes, wrongCode, manyCardsStayPut, autoCall, pauseGame, cardsKeptForNextDay, updatesByItself];
const res = await Promise.allSettled(games.map((g) => g()));
res.forEach((r, i) => console.log(r.status === "fulfilled" ? "PASS" : "FAIL", games[i].name, r.reason?.stack?.slice(0, 700) ?? ""));
console.log("page errors:", errors.length ? errors : "none", `${Math.round((Date.now() - t0) / 1000)}s`);
await b.close(); srv?.close();
process.exitCode = errors.length || res.some((r) => r.status !== "fulfilled") ? 1 : 0;
