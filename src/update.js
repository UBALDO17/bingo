// Open pages update themselves: look for a newer build and reload at a moment when nothing is lost.
const mine = document.currentScript?.src.split("?v=")[1];
let found = null;
async function look() {
  if (!mine || document.hidden) return;
  try {
    const html = await (await fetch(`${location.pathname}?check=${Date.now()}`, { cache: "no-store" })).text();
    const live = html.match(/app\.js\?v=([0-9a-f]+)/)?.[1];
    found = live && live !== mine ? live : null;
  } catch { /* offline: try again later */ }
}
export function autoUpdate(isSafe) {
  const step = () => {
    if (!found || !isSafe()) return;
    // The new files reach every server within minutes. Don't keep reloading if this one is still behind.
    const [seen, at] = (sessionStorage.getItem("bingo:update") ?? "").split("@");
    if (seen === found && Date.now() - Number(at) < 180000) return;
    sessionStorage.setItem("bingo:update", `${found}@${Date.now()}`);
    location.reload();
  };
  setInterval(() => look().then(step), 45000);
  setInterval(step, 3000);
  document.addEventListener("visibilitychange", () => look().then(step));
}
