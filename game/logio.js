/*
 * BotArena duel-log export / import.
 *
 * exportDuelLog(log)  -> pretty JSON string of the full duel log.
 * importDuelLog(text) -> validates the JSON, then proves it:
 *   1. structure check  (format, 30 orders, 2 legs x 30 steps, ranges)
 *   2. hash check       (recomputed short hash vs the hash in the file)
 *   3. replay check     (if both bots are built in, the duel is re-run
 *                        from seed + bot ids and must reproduce the
 *                        identical log hash)
 * Returns { ok, errors, log, hashInFile, hashRecomputed, hashMatch,
 *           replayMatch } — replayMatch is null when a bot is unknown.
 */
(function (global) {
  'use strict';

  var Engine = global.BotArenaEngine;
  var Bots = global.BotArenaBots;

  function exportDuelLog(log) {
    return JSON.stringify(log, null, 2);
  }

  function isInt(v) { return typeof v === 'number' && isFinite(v) && Math.floor(v) === v; }

  function validateStructure(log, errors) {
    if (!log || typeof log !== 'object') { errors.push('Log is not a JSON object.'); return; }
    if (log.format !== 'botarena-duel-log') errors.push('format must be "botarena-duel-log".');
    if (log.version !== 1) errors.push('version must be 1.');
    if (!isInt(log.seed) || log.seed < 0) errors.push('seed must be a non-negative integer.');
    if (typeof log.botA !== 'string' || !log.botA) errors.push('botA must be a bot id string.');
    if (typeof log.botB !== 'string' || !log.botB) errors.push('botB must be a bot id string.');
    if (!Array.isArray(log.orders) || log.orders.length !== Engine.ORDER_COUNT) {
      errors.push('orders must contain exactly ' + Engine.ORDER_COUNT + ' orders.');
    } else {
      log.orders.forEach(function (o, i) {
        if (!o || !isInt(o.size) || o.size < 1 || o.size > 5) {
          errors.push('orders[' + i + '].size must be an integer 1-5.');
        }
        if (!o || !isInt(o.ceiling) || o.ceiling < 8 || o.ceiling > 28) {
          errors.push('orders[' + i + '].ceiling must be an integer 8-28.');
        }
      });
    }
    if (!Array.isArray(log.legs) || log.legs.length !== 2) {
      errors.push('legs must contain exactly 2 legs (leg 2 = seats swapped).');
    } else {
      log.legs.forEach(function (leg, li) {
        if (!leg || !Array.isArray(leg.steps) || leg.steps.length !== Engine.ORDER_COUNT) {
          errors.push('legs[' + li + '].steps must contain exactly ' + Engine.ORDER_COUNT + ' steps.');
          return;
        }
        leg.steps.forEach(function (s, si) {
          if (!s || s.index !== si) errors.push('legs[' + li + '].steps[' + si + '].index mismatch.');
          if (s && s.winnerSeat !== null && s.winnerSeat !== 'A' && s.winnerSeat !== 'B') {
            errors.push('legs[' + li + '].steps[' + si + '].winnerSeat must be "A", "B" or null.');
          }
        });
      });
      // Seat swap: leg 2 seats must be leg 1 seats exchanged.
      if (log.legs[0] && log.legs[1] &&
          (log.legs[1].seatA !== log.legs[0].seatB || log.legs[1].seatB !== log.legs[0].seatA)) {
        errors.push('leg 2 must swap the seats of leg 1.');
      }
    }
    if (!log.totals || !isInt(log.totals.botA) || !isInt(log.totals.botB)) {
      errors.push('totals.botA / totals.botB must be integers.');
    }
    if (typeof log.hash !== 'string' || !/^[0-9A-F]{4}-[0-9A-F]{4}$/.test(log.hash)) {
      errors.push('hash must look like "8F3A-21C9".');
    }
  }

  /* Recompute totals from the recorded steps and compare — catches logs
   * whose totals were edited even if the hash was recomputed too. */
  function checkAccounting(log, errors) {
    var totalA = 0;
    var totalB = 0;
    log.legs.forEach(function (leg, legIndex) {
      var capA = Engine.START_CAPACITY;
      var capB = Engine.START_CAPACITY;
      leg.steps.forEach(function (s) {
        var order = { size: s.size, ceiling: s.ceiling, cost: Engine.COST_PER_UNIT * s.size };
        var checkA = Engine.validateBid(s.bidA, order, capA);
        var checkB = Engine.validateBid(s.bidB, order, capB);
        var decision = Engine.decideOrder(
          { bid: s.bidA, valid: checkA.valid },
          { bid: s.bidB, valid: checkB.valid }
        );
        if (decision.winnerSeat !== s.winnerSeat) {
          errors.push('leg ' + leg.leg + ' order ' + (s.index + 1) +
            ': recorded winner does not follow from the bids.');
        }
        if (s.winnerSeat === 'A') { capA -= s.size; }
        if (s.winnerSeat === 'B') { capB -= s.size; }
        if (capA !== s.capacityA || capB !== s.capacityB) {
          errors.push('leg ' + leg.leg + ' order ' + (s.index + 1) +
            ': recorded capacity does not follow from the wins.');
        }
        // Leg-index based (not id based) so mirror duels still account.
        var winnerIsBotA = s.winnerSeat !== null &&
          (legIndex === 0 ? s.winnerSeat === 'A' : s.winnerSeat === 'B');
        if (s.winnerSeat !== null && winnerIsBotA) totalA += s.profit;
        if (s.winnerSeat !== null && !winnerIsBotA) totalB += s.profit;
      });
    });
    if (totalA !== log.totals.botA || totalB !== log.totals.botB) {
      errors.push('totals do not match the sum of step profits (' +
        totalA + '/' + totalB + ' recomputed).');
    }
    var winner = totalA > totalB ? log.botA : totalB > totalA ? log.botB : null;
    if (winner !== log.winner) errors.push('winner does not match the totals.');
  }

  function importDuelLog(text) {
    var result = {
      ok: false, errors: [], log: null,
      hashInFile: null, hashRecomputed: null, hashMatch: false, replayMatch: null
    };
    var log;
    try {
      log = JSON.parse(text);
    } catch (err) {
      result.errors.push('Not valid JSON: ' + err.message);
      return result;
    }
    result.log = log;
    validateStructure(log, result.errors);
    if (result.errors.length) return result;

    checkAccounting(log, result.errors);

    result.hashInFile = log.hash;
    result.hashRecomputed = Engine.hashDuelLog(log);
    result.hashMatch = result.hashInFile === result.hashRecomputed;
    if (!result.hashMatch) {
      result.errors.push('Hash mismatch: file says ' + result.hashInFile +
        ', recomputed ' + result.hashRecomputed + '. The log was altered.');
    }

    // Full replay: re-run the duel from seed + bot ids.
    var botA = Bots.botById(log.botA);
    var botB = Bots.botById(log.botB);
    if (botA && botB) {
      var replayed = Engine.runDuel(log.seed, botA, botB);
      result.replayMatch = replayed.hash === log.hash &&
        Engine.canonicalLog(replayed) === Engine.canonicalLog(log);
      if (!result.replayMatch) {
        result.errors.push('Replay mismatch: re-running seed ' + log.seed +
          ' with ' + log.botA + ' vs ' + log.botB + ' gives hash ' +
          replayed.hash + ', not ' + log.hash + '.');
      }
    }

    result.ok = result.errors.length === 0;
    return result;
  }

  global.BotArenaLogIO = {
    exportDuelLog: exportDuelLog,
    importDuelLog: importDuelLog
  };
})(typeof window !== 'undefined' ? window : globalThis);
