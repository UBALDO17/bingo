// Real phones-in-a-game tests over the live connection: three separate games at the same time.
// node test/games.mjs [url]   (no url = the built files in docs/)
import { chromium, devices } from "playwright";
import { createServer } from "node:http";
import { readFileSync, mkdirSync } from "node:fs";
import assert from "node:assert/strict";

let url = process.argv[2], srv;
if (!url) {
  const T = { html: "text/html", js: "text/javascript", css: "text/css", svg: "image/svg+xml", woff2: "font/woff2" };
  srv = createServer((q, r) => {
    const p = q.url === "/" ? "/index.html" : q.url;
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
  await host.waitForSelector("text=1 player, 1 card"); await act(host, "next"); await lastBall(ben);
  await act(ben, "bingo"); await ben.waitForSelector("text=Not complete yet"); // nothing stamped, so not sent
  for (let i = 0; i < 5; i++) await ben.locator(".grid button").nth(i).click();
  await ben.shot("6-stamped"); await act(ben, "bingo");
  await host.waitForSelector(".verdict.bad"); await host.shot("7-false"); await act(host, "nowin");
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
  await act(ana, "addrandom"); await act(ana, "ready"); await act(cy, "ready"); await host.waitForSelector("text=2 players, 3 cards");
  let won = false;
  for (let k = 0; k < 75 && !won; k++) {
    await act(host, "next"); const n = (await host.locator(".ball.big").innerText()).replace(/\D/g, "");
    await ana.waitForFunction((x) => document.querySelector(".caller .mid")?.innerText.replace(/\D/g, "") === x, n);
    for (const c of (await ana.locator(`.grid button[aria-label$=" ${n}"]:not(.on)`).all()).reverse()) await c.click(); // last first: stamping one drops it from the match
    won = await ana.locator(".bingo.go").count() > 0;
  }
  await host.shot("8-calling"); await ana.shot("9-ready"); await act(ana, "size"); await ana.shot("9b-small");
  await act(ana, "bingo"); await host.waitForSelector(".verdict.good"); await host.shot("10-claim");
  const said = await host.evaluate(() => window.said); assert.ok(said.includes("Bingo! Ana has bingo!"), said.join("|"));
  await act(host, "win"); await cy.waitForSelector("text=Ana won"); await ana.waitForSelector(".claimer"); await ana.shot("11-winner");
  await act(ana, "close"); await act(host, "newround");
  await ana.waitForFunction(() => !document.querySelector(".grid button.on")); await ana.waitForSelector("text=Change cards");
}

const t0 = Date.now(), games = [cardsAndRealBalls, falseClaimEraseReload, winAndNewRound];
const res = await Promise.allSettled(games.map((g) => g()));
res.forEach((r, i) => console.log(r.status === "fulfilled" ? "PASS" : "FAIL", games[i].name, r.reason?.stack?.slice(0, 700) ?? ""));
console.log("page errors:", errors.length ? errors : "none", `${Math.round((Date.now() - t0) / 1000)}s`);
await b.close(); srv?.close();
process.exitCode = errors.length || res.some((r) => r.status !== "fulfilled") ? 1 : 0;
