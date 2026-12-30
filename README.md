# Bingo Night

One phone announces, everyone else plays on their own phone. Live at https://bingo.christianubaldo.com

- `src/game.js` rules, `src/app.js` screens, `src/net.js` live connection (Supabase Realtime broadcast, no database tables).
- The announcer's phone holds the game and re-sends the full state every 6 seconds, so phones that drop out catch up.
- `npm run build` writes `docs/`, which GitHub Pages serves. `npm test` checks the rules; `node test/games.mjs [url]` plays three full games on simulated phones.
