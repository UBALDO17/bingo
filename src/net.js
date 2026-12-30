import { RealtimeClient } from "@supabase/realtime-js";
import { REALTIME_URL, PUBLISHABLE_KEY } from "./config.js";

/** One live room. Phones freeze sockets when the screen locks, so it reconnects from scratch on return. */
export function joinRoom(code, { events, onUp, onDown }) {
  let client, channel, up = false, closed = false, retry, hiddenAt = 0;
  const down = () => { if (up) { up = false; onDown(); } };
  function open() {
    clearTimeout(retry);
    const mine = (client = new RealtimeClient(REALTIME_URL, { params: { apikey: PUBLISHABLE_KEY } }));
    channel = mine.channel(`bingo-night:${code}`, { config: { broadcast: { self: false } } });
    for (const [event, fn] of Object.entries(events)) channel.on("broadcast", { event }, (m) => fn(m.payload));
    channel.subscribe((status) => {
      if (closed || mine !== client) return;
      if (status === "SUBSCRIBED") { clearTimeout(retry); up = true; onUp(); }
      else { down(); clearTimeout(retry); retry = setTimeout(reopen, 2500); }
    });
  }
  function shut() { const old = client; client = null; try { old?.disconnect(); } catch { /* already gone */ } }
  function reopen() { if (closed) return; down(); shut(); open(); }
  const vis = () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (!up || Date.now() - hiddenAt > 4000) reopen();
  };
  document.addEventListener("visibilitychange", vis);
  window.addEventListener("online", reopen);
  open();
  return {
    send(event, payload) { if (up) channel.send({ type: "broadcast", event, payload }); },
    close() {
      closed = true; clearTimeout(retry); shut();
      document.removeEventListener("visibilitychange", vis);
      window.removeEventListener("online", reopen);
    },
  };
}
