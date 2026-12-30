import morphdom from "morphdom";
import qrcode from "qrcode-generator";
import { autoUpdate } from "./update.js";
import { joinRoom } from "./net.js";
import { niceVoices, voiceLabel } from "./voice.js";
import { LETTERS, FREE, MAX_CARDS, PATTERNS, colOf, callName, columnNumbers, randInt, fillCard, isValidCard, bestWin, checkClaim, openPatterns } from "./game.js";

const app = document.getElementById("app");
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const uid = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
const cleanName = (s) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, 20);
const cleanCode = (s) => String(s ?? "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const listNames = (pats) => pats.map((k) => PATTERNS[k].name).join(" and ");
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode: game still runs */ } },
};

let view = "home"; // home | host | player
let ui = {};       // things on screen only, never saved
let H = null;      // announcer's game (the single source of truth)
let P = null;      // this player
let S = null;      // last game state a player received
let room = null, online = false, timers = [], lastHeard = 0;

/* ---------- sound, voice, screen ---------- */
let audio;
function wakeAudio() {
  try { audio ??= new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch { /* no audio */ }
}
function tones(notes) {
  if (!audio) return;
  notes.forEach(([f, at], i) => {
    const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + at;
    o.type = "triangle"; o.frequency.value = f; o.connect(g); g.connect(audio.destination);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.3, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (i === notes.length - 1 ? 0.6 : 0.2)); o.start(t); o.stop(t + 0.7);
  });
}
const chime = () => tones([[880, 0], [1175, 0.12]]);
const spoken = (n) => `${LETTERS[colOf(n)]}, ${n}.`;
const fanfare = () => tones([[523, 0], [659, 0.13], [784, 0.26], [1047, 0.39]]);
const voices = () => niceVoices(window.speechSynthesis?.getVoices() ?? []);
const myVoice = () => { const all = voices(), saved = store.get("bingo:voice"); return all.find((v) => v.name === saved) ?? all[0]; };
// Phones load their voices a moment after the page opens.
window.speechSynthesis?.addEventListener?.("voiceschanged", () => { if (ui.voices) render(); });
function say(text, urgent) {
  if (!H?.voice || !("speechSynthesis" in window)) return;
  if (urgent) speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const v = myVoice();
  if (v) u.voice = v;
  u.lang = v?.lang ?? "en-US"; u.rate = 0.82; u.pitch = 1; u.volume = 1; speechSynthesis.speak(u);
}
let lock;
async function keepAwake() {
  try { if (view !== "home" && !document.hidden && (!lock || lock.released)) lock = await navigator.wakeLock.request("screen"); } catch { /* not supported */ }
}
document.addEventListener("visibilitychange", keepAwake);

let toastTimer;
function toast(text, undo) {
  ui.toast = { text, undo }; clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { ui.toast = null; render(); }, 3500); render();
}
function leave() {
  room?.close(); room = null; online = false; timers.forEach(clearInterval); timers = [];
  clearTimeout(autoTimer); autoTimer = null; H = P = S = null; ui = {}; view = "home"; scrollTo(0, 0);
  history.replaceState(null, "", location.pathname); render();
}

/* ---------- announcer ---------- */
const newCode = () => Array.from({ length: 4 }, () => "ABCDEFGHJKLMNPRSTUVWXYZ"[randInt(23)]).join("");
const saveHost = () => store.set("bingo:host", H);
let sendTimer = null, autoTimer = null;

function startHost(saved) {
  H = saved ?? { code: newCode(), round: 1, patterns: ["line"], called: [], players: {}, claims: [], voice: true, manual: false, auto: 0 };
  H.patterns ??= [H.pattern]; // games saved when only one could be chosen
  H.claims.forEach((c) => { c.pats ??= [H.pattern]; c.at ??= 0; c.card ??= H.players[c.pid]?.cards[c.ci]; });
  H.autoPref ??= 5; // seconds; H.auto is what runs right now, off until the announcer taps something
  H.auto = 0; view = "host"; ui = {}; saveHost();
  history.replaceState(null, "", `${location.pathname}#announcer`);
  room = joinRoom(H.code, {
    events: { hello: onHello, claim: onClaim },
    onUp() { online = true; publish(); render(); }, onDown() { online = false; render(); },
  });
  timers.push(setInterval(publish, 6000));
  keepAwake(); render();
}
/** Everything players need, every time, so a phone that missed a message catches up by itself. */
function publish() {
  clearTimeout(sendTimer); sendTimer = null;
  if (!H) return;
  room.send("state", {
    round: H.round, patterns: H.patterns, called: H.called, paused: !!H.paused,
    roster: Object.fromEntries(Object.entries(H.players).map(([id, p]) => [id, p.rev])),
    claims: H.claims.map(({ cid, pid, name, status, missing, pats, at, ok, card, ci, set, late }) => ({ cid, pid, name, status, missing, pats, at, ...(status === "no" ? {} : { ok, card, ci, set, late }) })),
  });
}
const publishSoon = () => { sendTimer ??= setTimeout(publish, 200); };
function onHello(m) {
  if (!H) return;
  publishSoon();
  const name = cleanName(m?.name);
  if (typeof m?.id !== "string" || !/^[0-9a-f]{16}$/.test(m.id) || !name) return;
  if (!Array.isArray(m.cards) || !m.cards.length || m.cards.length > MAX_CARDS || !m.cards.every(isValidCard)) return;
  const old = H.players[m.id];
  if (old?.rev === m.rev || typeof m.rev !== "number") return;
  if (!old && Object.keys(H.players).length >= 300) return;
  // Cards that arrive after numbers were called are allowed, but the announcer is told at checking time.
  H.players[m.id] = { name, cards: m.cards, rev: m.rev, late: H.called.length };
  saveHost(); render();
}
function onClaim(m) {
  if (!H || m?.round !== H.round) return;
  publishSoon();
  const p = Object.hasOwn(H.players, m.pid) && H.players[m.pid];
  if (!p || typeof m.cid !== "string" || H.claims.some((c) => c.cid === m.cid || (c.pid === m.pid && c.status === "open"))) return;
  const base = { cid: m.cid.slice(0, 16), pid: m.pid, name: p.name, at: H.called.length }, open = openPatterns(H, m.pid);
  if (!open.length) { H.claims.push({ ...base, status: "no", pats: [], missing: [] }); return saveHost(); }
  const r = checkClaim(p.cards, open, H.called);
  H.claims.push({ ...base, status: "open", ...r, card: p.cards[r.ci], late: p.late });
  stopAuto(); saveHost(); fanfare();
  navigator.vibrate?.([200, 100, 200]);
  say(r.ok ? `Bingo! ${p.name} has bingo!${H.patterns.length > 1 ? ` ${listNames(r.pats)}.` : ""}` : `${p.name} says bingo! But the card is not complete yet.`, true);
  publish(); render();
}
function decide(status) {
  const c = H.claims.find((x) => x.status === "open");
  if (!c) return;
  c.status = status;
  if (status === "win") { say(`${c.name} wins${H.patterns.length > 1 ? ` ${listNames(c.pats)}` : ""}! Congratulations!`); fanfare(); }
  startAuto(); saveHost(); publish(); render();
}
function call(n) {
  if (!n || H.paused || H.called.includes(n) || H.claims.some((c) => c.status === "open")) return;
  H.called.push(n); saveHost(); publish(); if (H.voice) chime(); say(spoken(n), true); render();
}
function drawNext() {
  const left = Array.from({ length: 75 }, (_, i) => i + 1).filter((n) => !H.called.includes(n));
  if (left.length) call(left[randInt(left.length)]);
  if (left.length <= 1) stopAuto();
}
function stopAuto() { clearTimeout(autoTimer); autoTimer = null; if (H) H.auto = 0; }
const allPrizesWon = () => H.patterns.every((k) => H.claims.some((c) => c.status === "win" && c.pats.includes(k)));
function startAuto() {
  if (H.paused || H.manual || !H.called.length || H.called.length >= 75 || allPrizesWon() || H.claims.some((c) => c.status === "open")) return;
  H.auto = H.autoPref; autoTick();
}
function autoTick() { clearTimeout(autoTimer); if (H?.auto) autoTimer = setTimeout(() => { drawNext(); autoTick(); }, H.auto * 1000); }
function newRound() {
  stopAuto(); H.round++; H.called = []; H.claims = []; H.paused = false;
  for (const p of Object.values(H.players)) p.late = 0;
  ui = {}; saveHost(); publish(); render();
}

/* ---------- player ---------- */
const savePlayer = () => { store.set(`bingo:p:${P.code}`, P); store.set("bingo:last", { code: P.code, name: P.name }); };
/** The player's own cards, kept on this phone for every later game. */
function keptCards() {
  const c = store.get("bingo:cards");
  return Array.isArray(c) && c.length && c.length <= MAX_CARDS && c.every(isValidCard) ? c : null;
}
function startPlayer(code, name) {
  const saved = store.get(`bingo:p:${code}`);
  P = saved?.id ? { ...saved, name } : { code, name, id: uid(), rev: 0, round: 0, cards: [], marks: [], claim: null };
  if (saved && saved.name !== name && P.rev) P.rev++;
  view = "player"; S = null; lastHeard = 0;
  const kept = P.cards.length ? null : keptCards();
  ui = { draft: P.cards.length ? null : kept ?? [fillCard()], kept: !!kept, undo: [], since: Date.now() }; savePlayer();
  history.replaceState(null, "", `${location.pathname}#${code}`);
  room = joinRoom(code, {
    events: { state: onState }, onUp() { online = true; hello(); render(); }, onDown() { online = false; render(); },
  });
  timers.push(setInterval(() => { if (P.claim) sendClaim(); if (!S) hello(); render(); }, 2500));
  keepAwake(); render();
}
const hello = () => room?.send("hello", { id: P.id, name: P.name, rev: P.rev, cards: P.rev ? P.cards : [] });
const sendClaim = () => room?.send("claim", { cid: P.claim, pid: P.id, round: P.round });
const ints = (a, lo, hi) => (Array.isArray(a) ? a.filter((n) => Number.isInteger(n) && n >= lo && n <= hi) : []);
/** Messages end up on screen, so only well-formed values get through. */
const cleanClaim = (c) => ({ cid: String(c?.cid), pid: String(c?.pid), name: cleanName(c?.name), status: String(c?.status), ok: !!c?.ok, at: Number(c?.at) || 0, late: Number(c?.late) || 0, ci: Number(c?.ci) || 0,
  missing: ints(c?.missing, 1, 75), set: ints(c?.set, 0, 24), pats: (Array.isArray(c?.pats) ? c.pats : []).filter((k) => Object.hasOwn(PATTERNS, k)), card: isValidCard(c?.card) ? c.card : null });
function onState(s) {
  if (!P || !s || !Array.isArray(s.called) || !Array.isArray(s.claims) || !Array.isArray(s.patterns) || !s.patterns.length || !s.patterns.every((k) => Object.hasOwn(PATTERNS, k))) return;
  s = { ...s, round: Number(s.round) || 1, called: ints(s.called, 1, 75), claims: s.claims.map(cleanClaim) };
  const before = S; S = s; lastHeard = Date.now();
  if (s.round !== P.round) {
    if (P.round && P.cards.length) { ui.undo = []; toast("New round. Your card is clean."); }
    P.round = s.round; P.marks = P.cards.map(() => []); P.claim = null; savePlayer();
  }
  if (P.rev && s.roster?.[P.id] !== P.rev) hello();
  if (P.claim && s.claims.some((c) => c.cid === P.claim)) { P.claim = null; savePlayer(); }
  if (s.called.length && ui.draft && P.rev) { ui.draft = null; ui.edit = null; toast("The game started. You are playing your saved cards."); }
  if (before && s.called.length > before.called.length) navigator.vibrate?.(40);
  const was = (cid) => before?.claims.find((c) => c.cid === cid)?.status;
  for (const c of s.claims) {
    if (before && c.status === "win" && was(c.cid) !== "win") { ui.winner = c; if (c.pid === P.id) fanfare(); }
    if (before && c.status === "no" && was(c.cid) !== "no" && c.pid === P.id)
      toast(c.missing?.length ? `Not yet. Still waiting for ${c.missing.map(callName).join(", ")}.` : "The announcer said to keep playing.");
    else if (before && c.status === "no" && was(c.cid) === "open") toast(`${c.name} doesn't have bingo yet. Keep playing!`);
  }
  render();
}
function commitCards() {
  P.cards = ui.draft; P.marks = P.cards.map(() => []); P.rev = Math.max(P.rev + 1, 1); P.claim = null;
  ui.draft = null; ui.undo = []; ui.kept = false; savePlayer(); store.set("bingo:cards", P.cards); hello(); scrollTo(0, 0); toast("Your cards are saved on this phone. Tap a number to stamp it, tap again to erase.");
}
function snapshot() { ui.undo.push(JSON.stringify(P.marks)); if (ui.undo.length > 60) ui.undo.shift(); }
function undoMark() { const m = ui.undo.pop(); if (m) { P.marks = JSON.parse(m); savePlayer(); ui.toast = null; render(); } }
const marked = () => (S ? bestWin(P.cards, openPatterns(S, P.id), (ci, i) => P.marks[ci]?.includes(i)) : null);

/* ---------- pieces ---------- */
const ball = (n, cls = "", id = "") => `<span class="ball c${colOf(n)} ${cls}"${id ? ` id="${id}"` : ""}><span><b>${LETTERS[colOf(n)]}</b>${n}</span></span>`;
const patternPic = (k) => `<span class="pic" aria-hidden="true">${Array.from({ length: 25 }, (_, i) => `<i class="${PATTERNS[k].show?.includes(i) || (!PATTERNS[k].show && PATTERNS[k].sets[0].includes(i)) ? "on" : ""}"></i>`).join("")}</span>`;
const goals = (g) => `<div class="goals">${g.patterns.map((k) => { const won = g.claims.filter((c) => c.status === "win" && c.pats.includes(k)); return `<span class="${won.length ? "taken" : ""}">${patternPic(k)}<span>${PATTERNS[k].name}${won.length ? `<small>${won.map((c) => esc(c.name)).join(", ")} won</small>` : ""}</span></span>`; }).join("")}</div>`;
const head = () => `<div class="letters" aria-hidden="true">${LETTERS.map((l) => `<b>${l}</b>`).join("")}</div>`;
function cardHtml(card, ci, { marks = [], act = "", win = [], picked = -1 } = {}) {
  return `<div class="card k${ci % 5}">${head()}<div class="grid">${card.map((n, i) => {
    const free = i === FREE, on = free || marks.includes(i);
    const cls = `${on ? "on" : ""} ${free ? "free" : ""} ${win.includes(i) ? "win" : ""} ${picked === i ? "picked" : ""} ${!free && !n ? "empty" : ""}`;
    const label = free ? "Free space" : n ? callName(n) : `Empty ${LETTERS[i % 5]} space`;
    const body = `<span>${free ? "FREE" : n || ""}</span>`;
    return act && !free ? `<button class="${cls}" data-act="${act}" data-ci="${ci}" data-i="${i}" aria-label="${label}" aria-pressed="${on}">${body}</button>` : `<div class="${cls}">${body}</div>`;
  }).join("")}</div></div>`;
}
function boardHtml(called, act) {
  const last = called.at(-1);
  return `<div class="board">${LETTERS.map((l, c) => `<div class="bl c${c}">${l}</div>${columnNumbers(c).map((n) => {
    const cls = `${called.includes(n) ? `hit c${c}` : ""} ${n === last ? "last" : ""}`;
    return act ? `<button class="${cls}" data-act="${act}" data-n="${n}" aria-label="${callName(n)}${called.includes(n) ? ", called" : ""}">${n}</button>` : `<div class="${cls}">${n}</div>`;
  }).join("")}`).join("")}</div>`;
}
const sheet = (id, label, body) => `<div class="veil" id="${id}"><div class="sheet" role="dialog" aria-modal="true" aria-label="${label}">${body}</div></div>`;
const flags = `<div class="flags" aria-hidden="true">${"<i></i>".repeat(14)}</div>`;
const joinLink = (code) => `${location.origin}${location.pathname}#${code}`;
let qrCache = {};
function qr(code) {
  if (qrCache.code !== code) { const q = qrcode(0, "M"); q.addData(joinLink(code)); q.make(); qrCache = { code, svg: q.createSvgTag({ cellSize: 4, margin: 8, scalable: true }) }; }
  return qrCache.svg;
}
const confetti = `<div class="confetti" aria-hidden="true">${"<i></i>".repeat(24)}</div>`;

/* ---------- screens ---------- */
function homeView() {
  const savedHost = store.get("bingo:host"), last = store.get("bingo:last");
  const code = ui.code ?? "", name = ui.name ?? last?.name ?? "";
  const linked = ui.linked, again = !linked && last?.code && store.get(`bingo:p:${last.code}`)?.cards?.length ? last.code : "";
  return `<main class="home">${flags}
    <h1 aria-label="Bingo">${LETTERS.map((l, c) => `<span class="ball c${c}"><span>${l}</span></span>`).join("")}</h1>
    ${again ? `<button class="btn red" data-act="again">Back to my cards in game ${esc(again)}</button>` : ""}
    <form class="panel" data-form="join">
      <h2>${linked ? `Join game ${esc(code)}` : "Play"}</h2>
      ${linked ? "" : `<label for="code">Game code</label><input id="code" name="code" value="${esc(code)}" placeholder="ABCD" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" class="codein">`}
      <label for="name">Your name</label><input id="name" name="name" value="${esc(name)}" maxlength="20" autocomplete="given-name" enterkeyhint="go">
      ${ui.err ? `<p class="err" role="alert">${esc(ui.err)}</p>` : ""}
      <button class="btn red">Get my cards</button>
      ${linked ? `<button type="button" class="link" data-act="unlink">Use a different code</button>` : ""}
    </form>
    ${linked ? "" : `<section class="panel host"><h2>Announce</h2><p>This phone calls the numbers. Everyone else joins it.</p>
      ${savedHost?.code ? `<button class="btn blue" data-act="resume">Continue game ${esc(savedHost.code)}</button><button class="link" data-act="host">Start a new game instead</button>` : `<button class="btn blue" data-act="host">Start a new game</button>`}</section>`}
  </main>`;
}

function hostView() {
  const n = H.called.length, players = Object.values(H.players), last = H.called.at(-1);
  const open = H.claims.find((c) => c.status === "open"), wins = H.claims.filter((c) => c.status === "win");
  const allWon = allPrizesWon(), cards = players.reduce((a, p) => a + p.cards.length, 0);
  const share = `<div class="share"><div class="qr">${qr(H.code)}</div><div><p>Scan to join, or enter this code</p><strong class="code">${H.code}</strong>
    <button class="btn small white" data-act="share">Send the link</button></div></div>`;
  const who = `<div class="who"><h2>${players.length ? `${plural(players.length, "player")}, ${plural(cards, "card")}` : "Waiting for players"}</h2>
    ${players.length ? `<ul>${players.map((p) => `<li>${esc(p.name)} <small>${p.cards.length}</small></li>`).join("")}</ul>` : `<p>Names show up here as soon as people pick their cards.</p>`}</div>`;
  const settings = `<div><h2>How to win</h2><p class="sub">Choose one or more. Each one is a separate prize.</p></div><div class="patterns">${Object.entries(PATTERNS).map(([k, p]) => `<button data-act="pattern" data-k="${k}" aria-pressed="${H.patterns.includes(k)}">${patternPic(k)}<span>${p.name}</span></button>`).join("")}</div>
    <h2>Numbers</h2><div class="seg"><button data-act="manual" data-v="" aria-pressed="${!H.manual}">Phone picks</button><button data-act="manual" data-v="1" aria-pressed="${H.manual}">I draw real balls</button></div>`;
  return `<main class="hostpage"><header class="bar"><button class="link" data-act="askleave">Exit</button><span>Round ${H.round}</span><button class="link" data-act="voice" aria-haspopup="dialog">Voice ${H.voice ? "on" : "off"}</button></header>
    ${online ? "" : `<p class="offline" role="status">Connecting…</p>`}
    ${n === 0 ? `${share}${who}<section class="setup">${settings}</section>` : `
      <section class="stage" aria-live="polite">${ball(last, "big", `b${H.round}-${n}`)}
        <div class="tray">${H.called.slice(-6, -1).reverse().map((x) => ball(x)).join("")}</div>
        <p>${n} of 75 called</p>${H.paused ? `<strong class="paused">Paused</strong>` : ""}</section>
      ${H.manual ? "" : `<div class="seg auto"><span>Auto call</span>${[[0, "Off"], [3, "3s"], [5, "5s"], [7, "7s"], [10, "10s"]].map(([v, l]) => `<button data-act="auto" data-v="${v}" aria-pressed="${(H.paused ? H.autoPref : H.auto) === v}">${l}</button>`).join("")}</div>`}
      ${goals(H)}${allWon ? `<p class="won">${H.patterns.length > 1 ? "All prizes are won" : "This round is won"}. Start a new round when ready.</p>` : ""}`}
    ${n || H.manual ? boardHtml(H.called, H.manual ? "hit" : "") : ""}
    ${n ? `
      <div class="row"><button class="btn small white" data-act="invite">Players and code</button><button class="btn small white" data-act="asknew">New round</button></div>` : ""}
    <div class="dock">${allWon ? `<button class="btn blue" data-act="newround">New round</button>` : ""}${H.manual ? `<p class="docknote">Tap the number on the board when you draw it</p>${n ? `<button class="btn white" data-act="unhit">Erase last</button>` : ""}` : H.paused ? `<button class="btn red" data-act="resumecalls">Continue the game</button>` : `${n && n < 75 && !allWon ? `<button class="btn white pause" data-act="pause">Pause</button>` : ""}<button class="btn red" data-act="next" ${n >= 75 || open ? "disabled" : ""}>${n ? "Next number" : "Call the first number"}</button>`}</div>
    ${open ? claimSheet(open) : ui.voices ? voiceSheet() : ui.invite ? sheet("invite", "Players", `${share}${who}<button class="btn blue" data-act="close">Close</button>`)
      : ui.ask ? sheet("ask", "Please confirm", ui.ask === "new" ? `<h2>Start a new round?</h2><p>All called numbers are cleared. Players keep their cards.</p><button class="btn red" data-act="newround">Start new round</button><button class="btn white" data-act="close">Keep playing</button>`
        : `<h2>Leave the announcer screen?</h2><p>The game waits. You can continue it from the first page.</p><button class="btn red" data-act="leave">Leave</button><button class="btn white" data-act="close">Stay</button>`) : ""}
  </main>`;
}
function voiceSheet() {
  const all = voices(), mine = myVoice();
  return sheet("voices", "Announcer voice", `<h2>Announcer voice</h2>
    <div class="seg"><button data-act="voiceon" data-v="1" aria-pressed="${H.voice}">On</button><button data-act="voiceon" data-v="" aria-pressed="${!H.voice}">Off</button></div>
    ${!H.voice ? "" : all.length ? `<p>Tap one to hear it.</p><div class="voices">${all.map((v) => `<button data-act="pickvoice" data-n="${esc(v.name)}" aria-pressed="${v === mine}">${esc(voiceLabel(v))}</button>`).join("")}</div>` : `<p>This phone doesn't offer a choice of voices here. For more, open the page in Chrome or Safari.</p>`}
    <button class="btn blue" data-act="close">Done</button>`);
}
/** The called card with its result. The announcer and every player see the same thing. */
function checkedCard(c, { called, patterns }) {
  const hits = new Set(called.slice(0, c.at)), marks = c.card ? c.card.map((n, i) => (hits.has(n) ? i : -1)).filter((i) => i >= 0) : [];
  return `<p class="shout">BINGO!</p><h2 class="claimer">${esc(c.name)}</h2>
    <p class="verdict ${c.ok ? "good" : "bad"}" role="status">${c.ok ? `Checked. This card wins${patterns.length > 1 ? `: ${listNames(c.pats)}` : ""}.` : `Not yet. Missing ${c.missing.slice(0, 6).map(callName).join(", ")}${c.missing.length > 6 ? ` and ${c.missing.length - 6} more` : ""}.`}</p>
    ${c.late ? `<p class="note">This player's cards were added after ${plural(c.late, "number")} had been called.</p>` : ""}
    ${c.card ? `<div class="mini">${cardHtml(c.card, c.ci, { marks, win: c.ok ? c.set : [] })}</div>` : ""}`;
}
const claimSheet = (c) => sheet("claim", "Bingo claim", `${c.ok ? confetti : ""}${checkedCard(c, H)}
    ${c.ok ? `<button class="btn red" data-act="win">Announce the winner</button><button class="btn white" data-act="nowin">Don't accept, keep playing</button>` : `<button class="btn blue" data-act="nowin">Keep playing</button>`}`);

function draftView() {
  const d = ui.draft, late = S?.called.length > 0;
  if (ui.edit) return editView();
  return `<main class="player"><header class="bar"><button class="link" data-act="${P.rev ? "canceldraft" : "leave"}">${P.rev ? "Cancel" : "Exit"}</button><span>Game ${P.code}</span><span class="spacer"></span></header>
    ${netNote()}<h2 class="title">Your cards, ${esc(P.name)}</h2>
    ${ui.kept ? `<div class="kept"><p>These are your cards from last time.</p><button class="btn small white" data-act="freshcards">Get new cards instead</button></div>` : ""}
    <p class="lead">${late ? "The game has already started, so only random cards can be added." : "Shuffle a card, or pick your own numbers."}</p>
    <div class="stepper"><h2 id="howmany">How many cards?</h2><div role="group" aria-labelledby="howmany"><button data-act="fewer" aria-label="One card less" ${d.length < 2 ? "disabled" : ""}>−</button><strong aria-live="polite">${d.length}</strong><button data-act="addrandom" aria-label="Add a random card" ${d.length >= MAX_CARDS ? "disabled" : ""}>+</button></div>
      ${late || d.length >= MAX_CARDS ? "" : `<button class="btn small white" data-act="addown">Add a card with my own numbers</button>`}</div>
    <div class="cards">${d.map((c, ci) => `<div class="slot">${cardHtml(c, ci)}<div class="row">
      <button class="btn small white" data-act="reshuffle" data-ci="${ci}">Shuffle</button>${late ? "" : `<button class="btn small white" data-act="edit" data-ci="${ci}">Edit</button>`}
      ${d.length > 1 ? `<button class="btn small white" data-act="removecard" data-ci="${ci}" aria-label="Remove card ${ci + 1}">Remove</button>` : ""}</div></div>`).join("")}</div>
    <div class="dock"><button class="btn red" data-act="ready" ${S ? "" : "disabled"}>${S ? `Play with ${plural(d.length, "card")}` : "Looking for the game…"}</button></div></main>`;
}
function editView() {
  const { card, i, ci } = ui.edit, c = i % 5, left = card.filter((n, x) => x !== FREE && !n).length;
  return `<main class="player editing"><header class="bar"><button class="link" data-act="canceledit">Cancel</button><span>${left ? `${left} left to fill` : "Card is full"}</span><button class="link" data-act="clearcard">Erase all</button></header>
    <div class="cards">${cardHtml(card, ci, { act: "pickcell", picked: i })}</div>
    <div class="picker"><p>Pick a number for <b class="tag c${c}">${LETTERS[c]}</b></p><div class="nums">${columnNumbers(c).map((n) => `<button data-act="picknum" data-n="${n}" class="${card[i] === n ? "mine" : card.includes(n) ? "used" : ""}" ${card.includes(n) && card[i] !== n ? "disabled" : ""}>${n}</button>`).join("")}<button class="erase" data-act="erasecell" ${card[i] ? "" : "disabled"}>Erase</button></div></div>
    <div class="dock two">${left ? `<button class="btn white" data-act="fillrest">Fill the rest</button>` : ""}<button class="btn red" data-act="savecard" ${left ? "disabled" : ""}>Save card</button></div></main>`;
}
function netNote() {
  if (!S) return Date.now() - ui.since > 9000 ? `<p class="offline" role="status">Can't find game ${P.code} yet. Check the code, and ask the announcer to keep their page open. <button class="link" data-act="leave">Enter a different code</button></p>` : `<p class="offline" role="status">Connecting…</p>`;
  return !online || Date.now() - lastHeard > 20000 ? `<p class="offline" role="status">Reconnecting to the announcer…</p>` : "";
}
function playView() {
  const called = S?.called ?? [], last = called.at(-1);
  const mine = S?.claims.filter((c) => c.pid === P.id) ?? [], left = S ? openPatterns(S, P.id) : ["line"], over = !left.length, iWon = mine.some((c) => c.status === "win");
  const checking = S?.claims.find((c) => c.status === "open"), waiting = P.claim || mine.some((c) => c.status === "open");
  // No scrolling while playing: more cards than fit are split into pages with their own buttons.
  const per = innerHeight <= 520 && innerWidth > innerHeight ? 2 : 4, pages = Math.ceil(P.cards.length / per), page = Math.min(ui.page ?? 0, pages - 1);
  const shown = P.cards.map((c, ci) => [c, ci]).slice(page * per, page * per + per);
  const anyMarks = P.marks.some((m) => m.length);
  return `<main class="player play"><header class="caller">
      ${last ? ball(last, "mid", `p${S.round}-${called.length}`) : `<span class="ball blank mid"></span>`}
      <div class="said">${S?.paused || checking ? `<strong class="paused" role="status">${checking ? "Checking" : "Paused"}</strong>` : last ? `<div class="tray">${called.slice(-5, -1).reverse().map((n) => ball(n, "tiny")).join("")}</div>` : `<p class="soon">${S ? "Waiting for the first number" : "Getting ready"}</p>`}
        <button class="chip" data-act="called">See all</button></div>
      ${S ? goals(S) : ""}</header>
    ${netNote()}
    <div class="row tools"><button class="btn small white" data-act="undo" ${ui.undo.length ? "" : "disabled"}>Undo</button><button class="btn small white" data-act="clearmarks" ${anyMarks ? "" : "disabled"}>Erase all</button>
      ${S && !called.length ? `<button class="btn small white" data-act="change">Change cards</button>` : ""}</div>
    ${pages > 1 ? `<div class="seg pages">${Array.from({ length: pages }, (_, i) => { const a = i * per + 1, z = Math.min(P.cards.length, a + per - 1); return `<button data-act="page" data-v="${i}" aria-pressed="${i === page}" aria-label="Show cards ${a} to ${z}">${a === z ? `Card ${a}` : `Cards ${a}–${z}`}</button>`; }).join("")}</div>` : ""}
    <div class="cards n${shown.length}">${shown.map(([c, ci]) => cardHtml(c, ci, { marks: P.marks[ci], act: "mark" })).join("")}</div>
    <div class="dock"><button class="btn red bingo" data-act="bingo" ${over || waiting ? "disabled" : ""}>${over ? (iWon ? "You won!" : "All prizes are won") : waiting ? "Telling the announcer…" : "BINGO!"}</button></div>
    ${checking && ui.hidden !== checking.cid ? sheet("checking", "Bingo check", `${checkedCard(checking, S)}<p>The announcer is deciding.</p><button class="btn blue" data-act="hidecheck">Back to my cards</button>`)
      : ui.winner ? sheet("winner", "Winner", `${confetti}${checkedCard(ui.winner, S)}<p class="won">${ui.winner.pid === P.id ? "You won!" : `${esc(ui.winner.name)} won!`}</p><button class="btn blue" data-act="close">OK</button>`)
      : ui.board ? sheet("board", "Called numbers", `<h2>${called.length ? `${called.length} called` : "Nothing called yet"}</h2>${boardHtml(called)}<button class="btn blue" data-act="close">Back to my cards</button>`) : ""}</main>`;
}

function render() {
  const html = view === "home" ? homeView() : view === "host" ? hostView() : ui.draft ? draftView() : playView();
  const t = ui.toast ? `<div class="toast" role="status"><span>${esc(ui.toast.text)}</span>${ui.toast.undo ? `<button data-act="undo">Undo</button>` : ""}</div>` : "";
  morphdom(app, `<div id="app">${html}${t}</div>`, {
    onBeforeElUpdated: (a, b) => { if (a.tagName === "INPUT" && a === document.activeElement) return false; return !a.isEqualNode(b); },
  });
}

/* ---------- taps ---------- */
const actions = {
  host() { startHost(); }, resume() { startHost(store.get("bingo:host")); }, leave,
  again() { const l = store.get("bingo:last"); startPlayer(l.code, l.name); },
  unlink() { ui = {}; history.replaceState(null, "", location.pathname); },
  askleave() { ui.ask = "leave"; }, asknew() { ui.ask = "new"; }, invite() { ui.invite = true; },
  close() { ui.ask = ui.voices = ui.invite = ui.board = ui.winner = null; },
  voice() { ui.voices = true; },
  voiceon(d) { H.voice = !!d.v; saveHost(); if (H.voice) say("Hi! Let's play bingo!", true); else window.speechSynthesis?.cancel(); },
  pickvoice(d) { store.set("bingo:voice", d.n); say(`Let's play bingo! ${spoken(13)}`, true); },
  pattern(d) { if (H.called.length) return;
    const next = Object.keys(PATTERNS).filter((k) => (k === d.k) !== H.patterns.includes(k)); // keeps easy to hard order
    if (!next.length) return toast("Keep at least one way to win.");
    H.patterns = next; saveHost(); publish(); },
  manual(d) { H.paused = false; H.manual = !!d.v; saveHost(); },
  auto(d) { stopAuto(); H.autoPref = Number(d.v); startAuto(); saveHost(); },
  next() { const first = !H.called.length; drawNext(); if (first) startAuto(); else if (H.auto) autoTick(); },
  pause() { stopAuto(); H.paused = true; saveHost(); publish(); say("The game is paused.", true); },
  resumecalls() { H.paused = false; startAuto(); saveHost(); publish(); say("Let's continue!", true); },
  hit(d) { call(Number(d.n)); },
  unhit() { const n = H.called.pop(); saveHost(); publish(); if (n) toast(`${callName(n)} erased`); },
  win() { decide("win"); }, nowin() { decide("no"); }, newround() { newRound(); scrollTo(0, 0); },
  async share() {
    const url = joinLink(H.code);
    try {
      if (navigator.share) await navigator.share({ title: "Bingo", text: `Join my bingo game. Code: ${H.code}`, url });
      else { await navigator.clipboard.writeText(url); toast("Link copied"); }
    } catch (e) { if (e.name !== "AbortError") toast(url); }
  },
  addrandom() { if (ui.draft.length < MAX_CARDS) ui.draft.push(fillCard()); }, fewer() { if (ui.draft.length > 1) ui.draft.pop(); },
  addown() { ui.edit = { card: Array(25).fill(0), ci: ui.draft.length, i: 0 }; scrollTo(0, 0); },
  edit(d) { ui.edit = { card: [...ui.draft[d.ci]], ci: Number(d.ci), i: 0 }; scrollTo(0, 0); },
  freshcards() { ui.draft = ui.draft.map(() => fillCard()); ui.kept = false; },
  reshuffle(d) { ui.draft[d.ci] = fillCard(); }, removecard(d) { ui.draft.splice(d.ci, 1); },
  change() { ui.draft = P.cards.map((c) => [...c]); scrollTo(0, 0); }, canceldraft() { ui.draft = null; },
  ready() { commitCards(); },
  pickcell(d) { ui.edit.i = Number(d.i); },
  picknum(d) {
    const e = ui.edit; e.card[e.i] = Number(d.n);
    // Go down the column first, so the same row of choices stays under the thumb.
    const order = [0, 1, 2, 3, 4].flatMap((c) => [0, 1, 2, 3, 4].map((r) => r * 5 + c)).filter((i) => i !== FREE);
    const at = order.indexOf(e.i), next = [...order.slice(at + 1), ...order.slice(0, at)].find((i) => !e.card[i]);
    if (next !== undefined) e.i = next;
  },
  erasecell() { ui.edit.card[ui.edit.i] = 0; }, clearcard() { ui.edit.card = Array(25).fill(0); ui.edit.i = 0; },
  fillrest() { ui.edit.card = fillCard(ui.edit.card); }, canceledit() { ui.edit = null; },
  savecard() { if (isValidCard(ui.edit.card)) { ui.draft[ui.edit.ci] = ui.edit.card; ui.edit = null; } },
  mark(d) {
    const m = P.marks[d.ci], i = Number(d.i); snapshot();
    if (m.includes(i)) m.splice(m.indexOf(i), 1); else m.push(i);
    savePlayer();
  },
  hidecheck() { ui.hidden = S.claims.find((c) => c.status === "open")?.cid; },
  page(d) { ui.page = Number(d.v); },
  undo() { undoMark(); }, clearmarks() { snapshot(); P.marks = P.cards.map(() => []); savePlayer(); toast("Marks erased", true); },
  called() { ui.board = true; },
  bingo() {
    if (!S?.called.length) return toast("The game hasn't started yet.");
    const b = marked(); if (!b || P.claim) return;
    if (b.missing.length) return toast("Check your card again.");
    P.claim = uid(); savePlayer(); sendClaim();
  },
};
app.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]"); if (!b || b.disabled) return;
  wakeAudio(); keepAwake(); actions[b.dataset.act](b.dataset); render();
});
app.addEventListener("input", (e) => {
  if (e.target.name === "code") { e.target.value = cleanCode(e.target.value); ui.code = e.target.value; }
  if (e.target.name === "name") ui.name = e.target.value;
});
app.addEventListener("submit", (e) => {
  e.preventDefault(); wakeAudio();
  const code = ui.linked ? ui.code : cleanCode(e.target.elements.code.value), name = cleanName(e.target.elements.name.value);
  ui.err = code.length !== 4 ? "The game code has 4 letters. The announcer can see it on their phone." : !name ? "Type your name so the announcer knows who won." : "";
  if (ui.err) return render();
  document.activeElement?.blur(); startPlayer(code, name);
});
function route() {
  const h = location.hash.slice(1), code = cleanCode(h), saved = store.get("bingo:host");
  if (h === "announcer" && saved?.code) return startHost(saved);
  if (h.length === 4 && code.length === 4) {
    const p = store.get(`bingo:p:${code}`);
    if (p?.cards?.length) return startPlayer(code, p.name);
    ui = { code, linked: true };
  }
  render();
}
window.addEventListener("resize", () => { if (view === "player" && !ui.draft) render(); });
window.addEventListener("hashchange", () => location.reload());
route();
// Players: cards and stamps are saved, so any quiet moment is fine. The announcer: only before the first number,
// because a reload would stop auto call and the voice until the next tap.
autoUpdate(() => {
  if (document.activeElement?.tagName === "INPUT") return false;
  if (view === "host") return !H.called.length && !ui.ask && !ui.invite && !ui.voices;
  if (view === "player") return !ui.draft && !ui.board && !ui.winner && !ui.toast && !P.claim && !S?.claims.some((c) => c.status === "open");
  return !ui.name && !ui.code;
});
