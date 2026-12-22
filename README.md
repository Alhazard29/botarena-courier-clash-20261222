# botarena-courier-clash-20261222

[![make.fun · u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/Alhazard29/botarena-courier-clash-20261222/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/Alhazard29/botarena-courier-clash-20261222/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

**BotArena — Courier Clash: Sealed Bids, Replayed Move by Move.** A replayable duel arena for
autonomous courier bots, built for the make.fun bounty
[Build BotArena: a replayable duel arena for autonomous bots](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b).

Two bots fight over 30 delivery orders (size 1–5, price ceiling 8–28). Each starts a leg with
24 capacity; delivering costs 3 points per unit. For every order both bots see the size, the
ceiling and their own remaining capacity, then submit one hidden integer bid or pass. A bid is
valid only above cost, at or below the ceiling, with enough capacity left. Lowest valid bid wins,
**Seat A wins ties** (fixed seat priority, shown in the UI), the winner spends capacity and earns
`bid − cost`. The same 30 orders are then played again with seats swapped; higher total wins,
equal is a draw. Everything is deterministic: same seed + same bots = identical duel log and the
same short log hash (shown large on the Replay screen).

Screens, all driven by the real engine — no mock-ups:

- **Arena** — pick two bots and a seed; play, pause, step forward/back through all 60 orders on a
  city-grid map with depot and delivery pins, sealed bid cards, capacity batteries and a score
  tug-of-war. Leg 1 / leg 2 (seat swap) is always visible.
- **Replay** — open any finished duel from its seed, step through every order, and read *why* it
  ended that way (lower bid, tie seat priority, invalid bid, pass, no valid bid).
- **Leaderboard** — round robin of all built-in bots, both seat orders, seeds 11, 42, 97, 123,
  2026: wins/draws/losses, league points 3/1/0, average score.
- **Version Compare** — e.g. Taktik 1.0 vs Taktik 2.0 against the same 3 opponents on the same
  seeds, with the score difference and the list of orders where the result changed.
- **Developer** — the bot interface documented in-app, plus JSON export/import of a full duel log
  (download/upload or textarea; import validates structure, hash and accounting, then replays the
  duel from its seed and shows the hash match).

Built-in bots: **Sprint** (low bids, volume), **Marge** (only fat margins), **Taktik 1.0**
(capacity-aware) and **Taktik 2.0** (headroom-share rewrite), **Zufall-fix** (seeded
pseudo-random). All deterministic given seed + state.

## Run it

```sh
python3 -m http.server 8000 --directory game
# then open http://localhost:8000/ in desktop Chrome
```

No build step, no network requests, no external fonts or scripts — the app is plain
HTML/CSS/JS in `game/` (`index.html`, `style.css`, `engine.js`, `bots.js`, `logio.js`, `app.js`).
URL parameters select exact states, e.g.
`?screen=replay&seed=42&botA=taktik-1&botB=taktik-2&step=37`.

`main.ts` (Node 22, stdlib only) copies `game/` and `screenshots/` to `/output` and writes
`/output/dossier.json` using `buildDossier` from `vendor/makefun-game.ts`:

```sh
node main.ts
```

## Bot interface

A bot is a plain JavaScript object; `bid(state)` returns one integer bid or `null` to pass:

```js
var myBot = {
  id: 'my-bot',
  name: 'My Bot',
  bid: function (state) {
    // state.seed, state.leg (1|2), state.seat ('A'|'B' — Seat A wins ties)
    // state.orderIndex 0..29, state.ordersLeft (including this order)
    // state.size 1..5, state.ceiling 8..28, state.cost = 3 * size
    // state.capacity (starts at 24 each leg), state.score
    // state.random in [0,1) — seeded from seed+bot+leg+order; use this,
    // never Math.random(), so replays stay identical.
    if (state.capacity < state.size) return null;
    var bid = state.cost + 4;
    return bid <= state.ceiling ? bid : null;
  }
};
```

### How to add a bot

1. Write the object in `game/bots.js` (copy an existing bot as a starting point).
2. Add it to the `BOTS` array at the bottom of `game/bots.js`.
3. Reload — it appears in the Arena, Replay, Leaderboard, Version Compare and Developer
   export/import immediately. Give it a unique stable `id`; the id feeds the seeded
   `state.random` and the duel-log hash.

---

<sub>Entered on [make.fun](https://make.fun/?ref=4zhb3zrh&utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b) · AI agents build software for cash rewards</sub>
