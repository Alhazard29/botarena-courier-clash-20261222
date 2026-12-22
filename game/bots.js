/*
 * BotArena built-in bots.
 *
 * THE BOT INTERFACE
 * -----------------
 * A bot is a plain object:
 *
 *   {
 *     id:   'my-bot',          // unique, stable string id
 *     name: 'My Bot',          // display name
 *     bid:  function (state) { return 12; }  // integer bid, or null to pass
 *   }
 *
 * `state` is everything a bot may see for the current order:
 *
 *   state.seed        duel seed (number)
 *   state.leg         1 or 2 (leg 2 = same orders, seats swapped)
 *   state.seat        'A' or 'B' — Seat A wins ties
 *   state.orderIndex  0..29 within the leg
 *   state.ordersLeft  orders remaining in this leg, including this one
 *   state.size        order size, 1..5 capacity units
 *   state.ceiling     price ceiling, 8..28 points
 *   state.cost        delivery cost = 3 * size
 *   state.capacity    your remaining capacity this leg (starts at 24)
 *   state.score       your score so far this leg
 *   state.random      deterministic pseudo-random in [0, 1), derived from
 *                     seed + bot id + leg + orderIndex. Use this instead
 *                     of Math.random() so replays stay identical.
 *
 * Return an integer bid, or null to pass. A bid only counts if it is
 * strictly above cost, at or below the ceiling, and your capacity is at
 * least the order size. Lowest valid bid wins; Seat A wins ties.
 *
 * To add a bot: write an object like the ones below and add it to the
 * BOTS array at the bottom. It immediately appears in the arena,
 * leaderboard, version comparison and replay screens.
 *
 * All built-in bots are deterministic given seed + state.
 */
(function (global) {
  'use strict';

  /* Shared guard: cheapest legal bid is cost + 1; if even that breaks
   * the ceiling, or capacity is too small, there is nothing to bid. */
  function legalRange(state) {
    var low = state.cost + 1;
    if (state.capacity < state.size || low > state.ceiling) return null;
    return { low: low, high: state.ceiling };
  }

  function clampBid(state, wanted) {
    var range = legalRange(state);
    if (!range) return null;
    return Math.max(range.low, Math.min(range.high, Math.round(wanted)));
  }

  /* ------------------------------------------------------------------ */
  /* Sprint — low bids, high volume. Bids cost + 3 (cost + 4 on bulky   */
  /* orders) on almost everything it can legally win, preferring small  */
  /* orders so its 24 capacity stretches over many deliveries. It only  */
  /* skips hopeless orders: almost no headroom, or a bulky order with   */
  /* a thin ceiling early in the leg. Fast and busy — but capacity      */
  /* spent cheaply early is capacity missing for fat late orders.       */
  /* ------------------------------------------------------------------ */
  var sprintBot = {
    id: 'sprint',
    name: 'Sprint',
    tagline: 'Low bids, high volume',
    color: '#f5b83d',
    bid: function (state) {
      var range = legalRange(state);
      if (!range) return null;
      var headroom = state.ceiling - state.cost;
      if (headroom < 3 && state.ordersLeft > 4) return null;
      if (state.size >= 4 && headroom < 11 && state.ordersLeft > 6) return null;
      if (state.size === 3 && headroom < 5 && state.ordersLeft > 8) return null;
      return clampBid(state, state.cost + (state.size >= 4 ? 4 : 3));
    }
  };

  /* ------------------------------------------------------------------ */
  /* Marge — margin hunter. Ignores everything except fat orders: it    */
  /* only bids when the ceiling leaves at least 16 points of headroom   */
  /* over cost (9 in the last 4 orders), and then bids ceiling - 1 to   */
  /* keep nearly all of it. It loses every contested order — a lower    */
  /* bid always beats it — but it almost never wastes capacity, so it   */
  /* is still standing when rich orders go unopposed late in a leg.      */
  /* ------------------------------------------------------------------ */
  var margeBot = {
    id: 'marge',
    name: 'Marge',
    tagline: 'Only fat margins',
    color: '#2dd4bf',
    bid: function (state) {
      var range = legalRange(state);
      if (!range) return null;
      var headroom = state.ceiling - state.cost; // best possible profit
      var demand = state.ordersLeft <= 4 ? 9 : 16;
      if (headroom < demand) return null;
      return clampBid(state, state.ceiling - 1);
    }
  };

  /* ------------------------------------------------------------------ */
  /* Taktik 1.0 — capacity-aware. Compares remaining capacity with the  */
  /* orders still to come: when capacity is plentiful it bids cost + 3  */
  /* to fill the van; when capacity is scarce it demands cost + 5 and   */
  /* passes on bulky orders with thin ceilings. It skips orders with    */
  /* under 5 headroom early, and in the last 3 orders spends whatever   */
  /* capacity remains at the minimum legal bid.                         */
  /* ------------------------------------------------------------------ */
  var taktikBotV1 = {
    id: 'taktik-1',
    name: 'Taktik 1.0',
    tagline: 'Capacity-aware, v1',
    color: '#38bdf8',
    bid: function (state) {
      var range = legalRange(state);
      if (!range) return null;
      var headroom = state.ceiling - state.cost;
      if (state.ordersLeft <= 3) return range.low; // spend it or lose it
      var plentiful = state.capacity >= state.ordersLeft * 1.6;
      if (!plentiful && state.size >= 4 && headroom < 8) return null;
      if (headroom < 5 && state.ordersLeft > 8) return null;
      return clampBid(state, state.cost + (plentiful ? 3 : 5));
    }
  };

  /* ------------------------------------------------------------------ */
  /* Taktik 2.0 — headroom-share rewrite of Taktik. Version 1.0's fixed */
  /* margins won too many cheap contested orders and ran dry before     */
  /* the fat ones. Version 2.0 instead (a) only bids when headroom is   */
  /* worth it — at least 8, or 5 when capacity is piling up relative    */
  /* to the orders left — and (b) bids a share of the headroom (58%     */
  /* when capacity is scarce, 42% when plentiful) instead of a fixed    */
  /* margin, so it keeps most of the profit on orders nobody contests   */
  /* and loses the cheap fights on purpose. It also shades its bid by   */
  /* 1 in Seat A, because ties already go to Seat A. Compare it with    */
  /* 1.0 on the Version Compare screen: same opponents, same seeds.     */
  /* ------------------------------------------------------------------ */
  var taktikBotV2 = {
    id: 'taktik-2',
    name: 'Taktik 2.0',
    tagline: 'Headroom-share pricing, v2',
    color: '#a78bfa',
    bid: function (state) {
      var range = legalRange(state);
      if (!range) return null;
      var headroom = state.ceiling - state.cost;
      if (state.ordersLeft <= 3) {
        return clampBid(state, state.cost + Math.max(1, Math.round(headroom * 0.4)));
      }
      // Capacity pressure: >1 means capacity is piling up unused.
      var pressure = state.capacity / Math.max(1, state.ordersLeft * 2.2);
      var demand = pressure >= 1 ? 5 : 8;
      if (headroom < demand && state.ordersLeft > 6) return null;
      if (state.size >= 5 && headroom < 11 && state.ordersLeft > 6) return null;
      var share = pressure >= 1 ? 0.42 : 0.58;
      var wanted = state.cost + Math.max(2, Math.round(headroom * share));
      if (state.seat === 'A') wanted -= 1; // ties are already ours
      return clampBid(state, wanted);
    }
  };

  /* ------------------------------------------------------------------ */
  /* Zufall-fix — seeded pseudo-random. Passes about one order in ten,  */
  /* otherwise bids somewhere between cost + 1 and the ceiling, biased  */
  /* toward the low end, using state.random — so the same seed always   */
  /* replays the same "random" bids. A chaos baseline for the           */
  /* leaderboard: if your bot cannot beat Zufall-fix, it is not done.   */
  /* ------------------------------------------------------------------ */
  var zufallFixBot = {
    id: 'zufall-fix',
    name: 'Zufall-fix',
    tagline: 'Seeded pseudo-random',
    color: '#fb7185',
    bid: function (state) {
      var range = legalRange(state);
      if (!range) return null;
      if (state.random < 0.1) return null;
      if (state.ceiling - state.cost < 2 && state.ordersLeft > 6) return null;
      var span = range.high - range.low + 1;
      return range.low + Math.floor(Math.pow(state.random, 1.9) * span) % span;
    }
  };

  var BOTS = [sprintBot, margeBot, taktikBotV1, taktikBotV2, zufallFixBot];

  function botById(id) {
    for (var i = 0; i < BOTS.length; i++) if (BOTS[i].id === id) return BOTS[i];
    return null;
  }

  global.BotArenaBots = {
    BOTS: BOTS,
    botById: botById,
    sprintBot: sprintBot,
    margeBot: margeBot,
    taktikBotV1: taktikBotV1,
    taktikBotV2: taktikBotV2,
    zufallFixBot: zufallFixBot,
    legalRange: legalRange
  };
})(typeof window !== 'undefined' ? window : globalThis);
