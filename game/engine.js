/*
 * BotArena — Courier Clash: deterministic duel engine.
 *
 * Rules (exact):
 *   - A duel is 30 delivery orders. Each order has a size of 1-5 capacity
 *     units and a price ceiling of 8-28 points.
 *   - Delivering costs 3 points per capacity unit.
 *   - Each bot starts each leg with 24 capacity.
 *   - For every order both bots see the size, the ceiling and their own
 *     remaining capacity, then submit one hidden integer bid or pass.
 *   - A bid is valid only if it is an integer, strictly above cost
 *     (3 * size), at or below the ceiling, and the bot still has at
 *     least `size` capacity left.
 *   - The lowest valid bid wins. Equal valid bids are decided by fixed
 *     seat priority: Seat A wins ties.
 *   - The winner spends `size` capacity and earns bid - cost points.
 *     If neither bid is valid, the order goes to nobody.
 *   - The same 30-order sequence is played twice ("legs"); in leg 2 the
 *     bots swap seats. Capacity resets to 24 for leg 2, scores add up.
 *   - Higher total score wins the duel; equal totals are a draw.
 *
 * Everything here is deterministic: the same seed and the same two bots
 * always produce a byte-identical duel log (and therefore the same
 * short log hash). No Date, no Math.random, no network.
 */
(function (global) {
  'use strict';

  var ORDER_COUNT = 30;
  var START_CAPACITY = 24;
  var COST_PER_UNIT = 3;
  var MIN_SIZE = 1;
  var MAX_SIZE = 5;
  var MIN_CEILING = 8;
  var MAX_CEILING = 28;

  /* ------------------------------------------------------------------ */
  /* Seeded pseudo-random generator (mulberry32).                        */
  /* ------------------------------------------------------------------ */
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* Stable string hash (FNV-1a, 32 bit) used for seeds and log hashes. */
  function fnv1a(text) {
    var h = 0x811c9dc5;
    for (var i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i) & 0xff;
      h = Math.imul(h, 0x01000193);
      h ^= (text.charCodeAt(i) >> 8) & 0xff;
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }

  /* Normalise any user seed (number or string) to a uint32. */
  function normaliseSeed(seed) {
    if (typeof seed === 'number' && isFinite(seed)) return Math.floor(seed) >>> 0;
    var n = parseInt(String(seed), 10);
    if (isFinite(n) && String(n) === String(seed).trim()) return n >>> 0;
    return fnv1a(String(seed));
  }

  /* ------------------------------------------------------------------ */
  /* Order sequence: exactly 30 orders from the seed.                    */
  /* ------------------------------------------------------------------ */
  function createOrders(seed) {
    var rng = mulberry32(normaliseSeed(seed) ^ 0x9e3779b9);
    var orders = [];
    for (var i = 0; i < ORDER_COUNT; i++) {
      var size = MIN_SIZE + Math.floor(rng() * (MAX_SIZE - MIN_SIZE + 1));
      var ceiling = MIN_CEILING + Math.floor(rng() * (MAX_CEILING - MIN_CEILING + 1));
      orders.push({ index: i, size: size, ceiling: ceiling, cost: COST_PER_UNIT * size });
    }
    return orders;
  }

  /* Deterministic per-bot, per-order random value in [0, 1).
   * Bots receive this as state.random so a "random" bot stays perfectly
   * reproducible for a given seed, leg and order. */
  function botRandom(seed, botId, leg, orderIndex) {
    var key = normaliseSeed(seed) + '|' + botId + '|' + leg + '|' + orderIndex;
    return mulberry32(fnv1a(key))();
  }

  /* ------------------------------------------------------------------ */
  /* Bid validation. Returns { valid, reason } where reason is a stable  */
  /* machine-readable code the UI turns into a human explanation.        */
  /* ------------------------------------------------------------------ */
  function validateBid(bid, order, capacity) {
    if (bid === null || bid === undefined) return { valid: false, reason: 'pass' };
    if (typeof bid !== 'number' || !isFinite(bid) || Math.floor(bid) !== bid) {
      return { valid: false, reason: 'not-integer' };
    }
    if (capacity < order.size) return { valid: false, reason: 'no-capacity' };
    if (bid <= order.cost) return { valid: false, reason: 'at-or-below-cost' };
    if (bid > order.ceiling) return { valid: false, reason: 'above-ceiling' };
    return { valid: true, reason: 'ok' };
  }

  /* Decide one order. seatA / seatB are { bid, valid, reason }.        */
  function decideOrder(a, b) {
    if (a.valid && b.valid) {
      if (a.bid < b.bid) return { winnerSeat: 'A', reason: 'lower-bid' };
      if (b.bid < a.bid) return { winnerSeat: 'B', reason: 'lower-bid' };
      return { winnerSeat: 'A', reason: 'tie-seat-a' }; // fixed seat priority
    }
    if (a.valid) return { winnerSeat: 'A', reason: 'only-valid' };
    if (b.valid) return { winnerSeat: 'B', reason: 'only-valid' };
    return { winnerSeat: null, reason: 'no-valid-bid' };
  }

  /* ------------------------------------------------------------------ */
  /* Run one leg: botSeatA / botSeatB are bot objects { id, name, bid }. */
  /* ------------------------------------------------------------------ */
  function runLeg(seed, orders, legNumber, botSeatA, botSeatB) {
    var capA = START_CAPACITY;
    var capB = START_CAPACITY;
    var scoreA = 0;
    var scoreB = 0;
    var steps = [];

    for (var i = 0; i < orders.length; i++) {
      var order = orders[i];
      var stateA = visibleState(seed, botSeatA, legNumber, 'A', order, capA, scoreA);
      var stateB = visibleState(seed, botSeatB, legNumber, 'B', order, capB, scoreB);

      var bidA = safeBid(botSeatA, stateA);
      var bidB = safeBid(botSeatB, stateB);
      var checkA = validateBid(bidA, order, capA);
      var checkB = validateBid(bidB, order, capB);
      var decision = decideOrder(
        { bid: bidA, valid: checkA.valid },
        { bid: bidB, valid: checkB.valid }
      );

      var profit = 0;
      if (decision.winnerSeat === 'A') {
        capA -= order.size;
        profit = bidA - order.cost;
        scoreA += profit;
      } else if (decision.winnerSeat === 'B') {
        capB -= order.size;
        profit = bidB - order.cost;
        scoreB += profit;
      }

      steps.push({
        leg: legNumber,
        index: i,
        size: order.size,
        ceiling: order.ceiling,
        cost: order.cost,
        bidA: bidA,
        bidB: bidB,
        validA: checkA.valid,
        validB: checkB.valid,
        invalidReasonA: checkA.valid ? null : checkA.reason,
        invalidReasonB: checkB.valid ? null : checkB.reason,
        winnerSeat: decision.winnerSeat,
        reason: decision.reason,
        profit: profit,
        capacityA: capA,
        capacityB: capB,
        scoreA: scoreA,
        scoreB: scoreB
      });
    }

    return {
      leg: legNumber,
      seatA: botSeatA.id,
      seatB: botSeatB.id,
      steps: steps,
      scoreA: scoreA,
      scoreB: scoreB
    };
  }

  /* The exact state a bot is allowed to see. */
  function visibleState(seed, bot, leg, seat, order, capacity, score) {
    return {
      seed: normaliseSeed(seed),
      leg: leg,
      seat: seat,
      orderIndex: order.index,
      ordersLeft: ORDER_COUNT - order.index, // including this order
      size: order.size,
      ceiling: order.ceiling,
      cost: order.cost,
      capacity: capacity,
      score: score,
      random: botRandom(seed, bot.id, leg, order.index)
    };
  }

  /* A bot that throws simply passes; the duel log stays well-formed. */
  function safeBid(bot, state) {
    try {
      var bid = bot.bid(state);
      return bid === undefined ? null : bid;
    } catch (err) {
      return null;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Run a full duel: leg 1 as seated, leg 2 with seats swapped.         */
  /* botA starts in Seat A, botB in Seat B.                              */
  /* ------------------------------------------------------------------ */
  function runDuel(seed, botA, botB) {
    var numericSeed = normaliseSeed(seed);
    var orders = createOrders(numericSeed);
    var leg1 = runLeg(numericSeed, orders, 1, botA, botB);
    var leg2 = runLeg(numericSeed, orders, 2, botB, botA); // seats swapped

    // Totals are per bot, across both legs.
    var totalA = leg1.scoreA + leg2.scoreB; // botA: seat A in leg 1, seat B in leg 2
    var totalB = leg1.scoreB + leg2.scoreA;
    var winner = totalA > totalB ? botA.id : totalB > totalA ? botB.id : null;

    var log = {
      format: 'botarena-duel-log',
      version: 1,
      seed: numericSeed,
      botA: botA.id,
      botB: botB.id,
      orders: orders.map(function (o) { return { size: o.size, ceiling: o.ceiling }; }),
      legs: [leg1, leg2],
      totals: { botA: totalA, botB: totalB },
      winner: winner // bot id, or null for a draw
    };
    log.hash = hashDuelLog(log);
    return log;
  }

  /* Canonical core of a log: everything the hash commits to. */
  function canonicalLog(log) {
    return JSON.stringify({
      format: log.format,
      version: log.version,
      seed: log.seed,
      botA: log.botA,
      botB: log.botB,
      orders: log.orders,
      legs: log.legs,
      totals: log.totals,
      winner: log.winner
    });
  }

  /* Short, human-readable log hash, e.g. "8F3A-21C9". Two independent
   * FNV passes keep collisions negligible for replay checking. */
  function hashDuelLog(log) {
    var text = canonicalLog(log);
    var h1 = fnv1a(text);
    var h2 = fnv1a(text.length + ':' + text + ':' + h1);
    var hex = ('0000' + (h1 & 0xffff).toString(16)).slice(-4) +
              ('0000' + (h2 & 0xffff).toString(16)).slice(-4);
    return (hex.slice(0, 4) + '-' + hex.slice(4)).toUpperCase();
  }

  /* Flatten a duel log into 60 steps with per-bot running totals, which
   * is what the arena and replay screens step through. Each flat step
   * knows both bots' score/capacity *after* the order, in bot terms
   * (not seat terms), plus who held which seat. */
  function flattenDuel(log) {
    var flat = [];
    var totalA = 0;
    var totalB = 0;
    log.legs.forEach(function (leg, legIndex) {
      leg.steps.forEach(function (s) {
        var aIsSeatA = legIndex === 0; // leg 1: botA in Seat A; leg 2: swapped
        var bidBotA = aIsSeatA ? s.bidA : s.bidB;
        var bidBotB = aIsSeatA ? s.bidB : s.bidA;
        var winnerBot = s.winnerSeat === null ? null
          : (s.winnerSeat === 'A') === aIsSeatA ? log.botA : log.botB;
        if (s.winnerSeat !== null && (s.winnerSeat === 'A') === aIsSeatA) totalA += s.profit;
        if (s.winnerSeat !== null && (s.winnerSeat === 'A') !== aIsSeatA) totalB += s.profit;
        flat.push({
          step: flat.length, // 0..59
          leg: leg.leg,
          index: s.index,
          size: s.size,
          ceiling: s.ceiling,
          cost: s.cost,
          seatABot: leg.seatA,
          seatBBot: leg.seatB,
          bidA: s.bidA,
          bidB: s.bidB,
          validA: s.validA,
          validB: s.validB,
          invalidReasonA: s.invalidReasonA,
          invalidReasonB: s.invalidReasonB,
          winnerSeat: s.winnerSeat,
          winnerBot: winnerBot,
          reason: s.reason,
          profit: s.profit,
          capacitySeatA: s.capacityA,
          capacitySeatB: s.capacityB,
          capacityBotA: aIsSeatA ? s.capacityA : s.capacityB,
          capacityBotB: aIsSeatA ? s.capacityB : s.capacityA,
          bidBotA: bidBotA,
          bidBotB: bidBotB,
          totalBotA: totalA,
          totalBotB: totalB
        });
      });
    });
    return flat;
  }

  /* Human explanation of why an order ended the way it did. */
  function explainOrder(step, nameOf) {
    var nameA = nameOf(step.seatABot);
    var nameB = nameOf(step.seatBBot);
    function invalidText(name, bid, reason) {
      if (reason === 'pass') return name + ' passed';
      if (reason === 'no-capacity') return name + ' bid ' + bid + ' but had less capacity than the order size';
      if (reason === 'at-or-below-cost') return name + ' bid ' + bid + ', not above cost ' + step.cost;
      if (reason === 'above-ceiling') return name + ' bid ' + bid + ', above the ceiling ' + step.ceiling;
      if (reason === 'not-integer') return name + ' did not bid an integer';
      return name + ' bid was invalid';
    }
    if (step.reason === 'lower-bid') {
      var winnerName = step.winnerSeat === 'A' ? nameA : nameB;
      var loserName = step.winnerSeat === 'A' ? nameB : nameA;
      var winnerBid = step.winnerSeat === 'A' ? step.bidA : step.bidB;
      var loserBid = step.winnerSeat === 'A' ? step.bidB : step.bidA;
      return winnerName + ' wins with the lower valid bid: ' + winnerBid +
        ' vs ' + loserBid + ' (' + loserName + '). Profit ' + step.profit +
        ' = bid ' + winnerBid + ' − cost ' + step.cost + '.';
    }
    if (step.reason === 'tie-seat-a') {
      return 'Equal valid bids of ' + step.bidA + ' — fixed seat priority decides: ' +
        'Seat A (' + nameA + ') wins ties. Profit ' + step.profit +
        ' = bid ' + step.bidA + ' − cost ' + step.cost + '.';
    }
    if (step.reason === 'only-valid') {
      var wName = step.winnerSeat === 'A' ? nameA : nameB;
      var wBid = step.winnerSeat === 'A' ? step.bidA : step.bidB;
      var lName = step.winnerSeat === 'A' ? nameB : nameA;
      var lBid = step.winnerSeat === 'A' ? step.bidB : step.bidA;
      var lReason = step.winnerSeat === 'A' ? step.invalidReasonB : step.invalidReasonA;
      return wName + ' wins as the only valid bidder with ' + wBid + ' — ' +
        invalidText(lName, lBid, lReason) + '. Profit ' + step.profit + '.';
    }
    // no-valid-bid
    return 'Order goes to nobody: ' +
      invalidText(nameA, step.bidA, step.invalidReasonA) + '; ' +
      invalidText(nameB, step.bidB, step.invalidReasonB) + '.';
  }

  global.BotArenaEngine = {
    ORDER_COUNT: ORDER_COUNT,
    START_CAPACITY: START_CAPACITY,
    COST_PER_UNIT: COST_PER_UNIT,
    mulberry32: mulberry32,
    fnv1a: fnv1a,
    normaliseSeed: normaliseSeed,
    createOrders: createOrders,
    validateBid: validateBid,
    decideOrder: decideOrder,
    runDuel: runDuel,
    hashDuelLog: hashDuelLog,
    canonicalLog: canonicalLog,
    flattenDuel: flattenDuel,
    explainOrder: explainOrder
  };
})(typeof window !== 'undefined' ? window : globalThis);
