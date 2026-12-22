/*
 * BotArena — Courier Clash: screens and interaction.
 * Every screen is driven by the real engine (engine.js) and the real
 * built-in bots (bots.js). Nothing is mocked or hard-coded: change the
 * seed or the bots and every number, pin, pip and table recomputes.
 *
 * URL parameters (handy for sharing and screenshots):
 *   ?screen=arena|replay|leaderboard|compare|dev
 *   &seed=42&step=38&botA=sprint&botB=taktik-2   (step = orders revealed, 0..60)
 *   &vx=taktik-1&vy=taktik-2                     (version compare)
 */
(function () {
  'use strict';

  var Engine = window.BotArenaEngine;
  var Bots = window.BotArenaBots;
  var LogIO = window.BotArenaLogIO;

  var LEADERBOARD_SEEDS = [11, 42, 97, 123, 2026];
  var COMPARE_SEEDS = [7, 42, 123, 2026];
  var COMPARE_OPPONENT_IDS = ['sprint', 'marge', 'zufall-fix'];

  function $(id) { return document.getElementById(id); }
  function botName(id) { var b = Bots.botById(id); return b ? b.name : id; }
  function botColor(id) { var b = Bots.botById(id); return b ? b.color : '#94a3b8'; }

  /* ---------------- state ---------------- */
  var arena = { log: null, flat: [], revealed: 0, playing: false, timer: null };
  var replay = { log: null, flat: [], revealed: 0, playing: false, timer: null };
  var currentScreen = 'arena';

  /* ---------------- generic helpers ---------------- */
  function fillBotSelect(select, selectedId) {
    select.innerHTML = '';
    Bots.BOTS.forEach(function (bot) {
      var opt = document.createElement('option');
      opt.value = bot.id;
      opt.textContent = bot.name;
      if (bot.id === selectedId) opt.selected = true;
      select.appendChild(opt);
    });
  }

  function legOfRevealed(revealed) {
    // At 0 and at exactly 30 we show the leg that is about to start,
    // so the seat swap is visible before leg 2 begins.
    return revealed < 30 ? 1 : 2;
  }

  function snapshotAt(log, flat, revealed) {
    // Per-bot score / capacity / wins after `revealed` orders.
    var leg = legOfRevealed(revealed);
    var last = revealed > 0 ? flat[revealed - 1] : null;
    var inCurrentLeg = last && last.leg === leg;
    var winsA = 0, winsB = 0;
    for (var i = 0; i < revealed; i++) {
      if (flat[i].winnerBot === log.botA) winsA++;
      if (flat[i].winnerBot === log.botB) winsB++;
    }
    return {
      leg: leg,
      last: last,
      scoreA: last ? last.totalBotA : 0,
      scoreB: last ? last.totalBotB : 0,
      capacityA: inCurrentLeg ? last.capacityBotA : Engine.START_CAPACITY,
      capacityB: inCurrentLeg ? last.capacityBotB : Engine.START_CAPACITY,
      winsA: winsA,
      winsB: winsB,
      seatABot: leg === 1 ? log.botA : log.botB,
      seatBBot: leg === 1 ? log.botB : log.botA
    };
  }

  function sizeBoxes(size) {
    var html = '<span class="size-boxes" aria-hidden="true">';
    for (var i = 1; i <= 5; i++) html += '<i class="' + (i <= size ? '' : 'empty') + '"></i>';
    return html + '</span>';
  }

  function orderCardHtml(log, flat, revealed) {
    if (revealed >= 60) {
      var t = log.totals;
      var result = log.winner
        ? botName(log.winner) + ' wins the duel ' + Math.max(t.botA, t.botB) + ' : ' + Math.min(t.botA, t.botB)
        : 'Draw — ' + t.botA + ' : ' + t.botB;
      return '<div class="order-title">🏁 Duel finished</div>' +
        '<div class="order-facts"><span>' + result + '</span>' +
        '<span>Seed <b>' + log.seed + '</b></span><span>Hash <b>' + log.hash + '</b></span></div>';
    }
    var step = revealed > 0 ? flat[revealed - 1] : flat[0];
    var leg = step.leg;
    return '<div class="order-title">📦 Order ' + (step.index + 1) + ' / 30 · Leg ' + leg + '</div>' +
      '<div class="order-facts">' +
      '<span>Size <b>' + step.size + '</b>' + sizeBoxes(step.size) + '</span>' +
      '<span>Ceiling <b>' + step.ceiling + '</b> pts</span>' +
      '<span>Cost <b>' + step.cost + '</b> pts</span>' +
      '<span>Max profit <b>' + Math.max(0, step.ceiling - step.cost) + '</b></span>' +
      '</div>';
  }

  function bidCardHtml(step, seat, revealed) {
    var botId = seat === 'A' ? step.seatABot : step.seatBBot;
    var who = 'Seat ' + seat + ' · ' + botName(botId) + (seat === 'A' ? ' · wins ties' : '');
    if (revealed === 0) {
      return { cls: '', html: '<div class="bid-who">' + who + '</div>' +
        '<div class="bid-value"><span class="envelope">✉️</span> sealed</div>' +
        '<div class="bid-note">Hidden bid — press Play or Step forward to reveal.</div>' };
    }
    var bid = seat === 'A' ? step.bidA : step.bidB;
    var valid = seat === 'A' ? step.validA : step.validB;
    var reason = seat === 'A' ? step.invalidReasonA : step.invalidReasonB;
    var won = step.winnerSeat === seat;
    var note;
    if (bid === null || bid === undefined) {
      note = '<span class="bad">Passed</span> — no bid submitted.';
    } else if (!valid) {
      var why = {
        'no-capacity': 'not enough capacity left for size ' + step.size,
        'at-or-below-cost': 'not above cost ' + step.cost,
        'above-ceiling': 'above ceiling ' + step.ceiling,
        'not-integer': 'not an integer'
      }[reason] || 'invalid';
      note = '<span class="bad">Invalid bid</span> — ' + why + '.';
    } else if (won) {
      note = '🏆 Wins the order · <span class="profit">+' + step.profit + ' pts</span>' +
        ' (bid ' + bid + ' − cost ' + step.cost + ') · capacity −' + step.size;
    } else {
      note = 'Valid bid, but beaten' +
        (step.reason === 'tie-seat-a' ? ' on the tie — Seat A has priority.' : ' by the lower bid.');
    }
    return {
      cls: (won ? ' won' : '') + (!valid ? ' invalid' : ''),
      html: '<div class="bid-who">' + who + '</div>' +
        '<div class="bid-value">' + (bid === null || bid === undefined ? 'PASS' : bid) + '</div>' +
        '<div class="bid-note">' + note + '</div>'
    };
  }

  function renderPips(container, log, flat, leg, revealed, onJump) {
    container.innerHTML = '';
    flat.forEach(function (step) {
      if (step.leg !== leg) return;
      var pip = document.createElement('button');
      pip.type = 'button';
      pip.className = 'pip';
      pip.textContent = step.index + 1;
      if (step.step < revealed) {
        pip.className += step.winnerBot === log.botA ? ' won-a'
          : step.winnerBot === log.botB ? ' won-b' : ' nobody';
      }
      if (step.step === revealed - 1) pip.className += ' current';
      pip.title = 'Leg ' + leg + ' order ' + (step.index + 1) + ': size ' + step.size +
        ', ceiling ' + step.ceiling + ' — ' +
        (step.winnerBot ? botName(step.winnerBot) + ' +' + step.profit : 'nobody');
      pip.addEventListener('click', function () { onJump(step.step + 1); });
      container.appendChild(pip);
    });
  }

  function renderBotPanel(el, log, snap, which) {
    var botId = which === 'A' ? log.botA : log.botB;
    var bot = Bots.botById(botId);
    var seat = snap.seatABot === botId ? 'A' : 'B';
    var score = which === 'A' ? snap.scoreA : snap.scoreB;
    var capacity = which === 'A' ? snap.capacityA : snap.capacityB;
    var wins = which === 'A' ? snap.winsA : snap.winsB;
    var cells = '';
    for (var i = 0; i < Engine.START_CAPACITY; i++) {
      cells += '<span class="cell' + (i < capacity ? ' full' : '') + '"></span>';
    }
    el.innerHTML =
      '<div class="bot-name" style="color:' + bot.color + '">' + bot.name + '</div>' +
      '<div class="bot-tagline">' + bot.tagline + '</div>' +
      '<span class="seat-badge' + (seat === 'A' ? ' seat-a' : '') + '">SEAT ' + seat +
        (seat === 'A' ? ' · WINS TIES' : '') + ' · LEG ' + snap.leg + '</span>' +
      '<div class="bot-score-label">Score (both legs)</div>' +
      '<div class="bot-score">' + score + '</div>' +
      '<div class="bot-wins">📦 ' + wins + ' orders won so far</div>' +
      '<div class="capacity-label"><span>Capacity this leg</span><span>' + capacity + ' / 24</span></div>' +
      '<div class="battery' + (capacity <= 6 ? ' low' : '') + '">' + cells + '</div>' +
      '<div class="capacity-note">Resets to 24 when leg 2 swaps the seats.</div>';
  }

  /* City-grid map: streets, depot, one pin per order of the current leg.
   * Pin positions are derived from the seed, so leg 2 shows the same
   * city with the same pins — only the colours (winners) change. */
  function renderMap(log, flat, revealed) {
    var leg = legOfRevealed(revealed);
    var svg = $('cityMap');
    var W = 640, H = 150, street = 64;
    var parts = [];
    parts.push('<rect x="0" y="0" width="' + W + '" height="' + H + '" fill="#0e1830"/>');
    for (var x = street; x < W; x += street) {
      parts.push('<line x1="' + x + '" y1="0" x2="' + x + '" y2="' + H + '" stroke="#1e3a5f" stroke-width="10"/>');
      parts.push('<line x1="' + x + '" y1="0" x2="' + x + '" y2="' + H + '" stroke="#f5b83d" stroke-width="1.4" stroke-dasharray="7 9" opacity="0.35"/>');
    }
    for (var y = street; y < H; y += street) {
      parts.push('<line x1="0" y1="' + y + '" x2="' + W + '" y2="' + y + '" stroke="#1e3a5f" stroke-width="10"/>');
      parts.push('<line x1="0" y1="' + y + '" x2="' + W + '" y2="' + y + '" stroke="#f5b83d" stroke-width="1.4" stroke-dasharray="7 9" opacity="0.35"/>');
    }
    // blocks
    var rng = Engine.mulberry32(Engine.fnv1a('city|' + log.seed));
    for (var b = 0; b < 46; b++) {
      var bx = Math.floor(rng() * 9) * street + 8 + rng() * 26;
      var by = Math.floor(rng() * 3) * street + 8 + rng() * 26;
      parts.push('<rect x="' + bx.toFixed(0) + '" y="' + by.toFixed(0) + '" width="20" height="15" rx="3" fill="#16263f"/>');
    }
    // depot
    parts.push('<g><rect x="294" y="49" width="52" height="52" rx="10" fill="#f5b83d"/>' +
      '<text x="320" y="75" text-anchor="middle" font-size="24">🏭</text>' +
      '<text x="320" y="95" text-anchor="middle" font-size="12" font-weight="800" fill="#1c1206">DEPOT</text></g>');
    // pins
    flat.forEach(function (step) {
      if (step.leg !== leg) return;
      var h = Engine.fnv1a(log.seed + '|pin|' + step.index);
      var px = 34 + (h % 572);
      var py = 22 + ((h >> 9) % 104);
      if (Math.abs(px - 320) < 52 && Math.abs(py - 75) < 50) px += px < 320 ? -70 : 70;
      var done = step.step < revealed;
      var current = step.step === revealed - 1;
      var fill = !done ? '#475569'
        : step.winnerBot === log.botA ? botColor(log.botA)
        : step.winnerBot === log.botB ? botColor(log.botB) : '#1a2438';
      var r = 9 + step.size * 1.6;
      if (current) {
        parts.push('<circle cx="' + px + '" cy="' + py + '" r="' + (r + 9) + '" fill="none" stroke="#ffffff" stroke-width="3"/>');
        parts.push('<line x1="320" y1="75" x2="' + px + '" y2="' + py + '" stroke="#ffffff" stroke-width="2.4" stroke-dasharray="6 6" opacity="0.85"/>');
      }
      parts.push('<circle cx="' + px + '" cy="' + py + '" r="' + r + '" fill="' + fill +
        '" stroke="#0b1220" stroke-width="2"/>');
      parts.push('<text x="' + px + '" y="' + (py + 4) + '" text-anchor="middle" font-size="11" ' +
        'font-weight="800" fill="' + (done && step.winnerBot ? '#0b1220' : '#cbd5e1') + '">' +
        (step.index + 1) + '</text>');
    });
    svg.innerHTML = parts.join('');
    $('mapCaption').textContent = 'Leg ' + leg + ' map · pin size = order size · ' +
      botName(log.botA) + ' pins in its colour, ' + botName(log.botB) + ' in its colour, dark = nobody';
  }

  /* ---------------- arena ---------------- */
  function newArenaDuel(botAId, botBId, seed, revealed) {
    stopPlayback(arena, $('btnPlay'));
    arena.log = Engine.runDuel(seed, Bots.botById(botAId), Bots.botById(botBId));
    arena.flat = Engine.flattenDuel(arena.log);
    arena.revealed = Math.max(0, Math.min(60, revealed || 0));
    renderArena();
  }

  function renderArena() {
    var log = arena.log, flat = arena.flat, revealed = arena.revealed;
    var snap = snapshotAt(log, flat, revealed);
    $('seedChip').textContent = 'SEED ' + log.seed + ' · HASH ' + log.hash;
    $('footerHash').textContent = 'seed ' + log.seed + ' · log hash ' + log.hash;
    $('arenaLeg').textContent = revealed >= 60 ? 'DUEL FINISHED' : 'LEG ' + snap.leg + ' of 2';
    renderBotPanel($('panelBotA'), log, snap, 'A');
    renderBotPanel($('panelBotB'), log, snap, 'B');
    $('panelBotA').className = 'bot-panel' + (revealed >= 60 && log.winner === log.botA ? ' winner-glow' : '');
    $('panelBotB').className = 'bot-panel' + (revealed >= 60 && log.winner === log.botB ? ' winner-glow' : '');
    renderMap(log, flat, revealed);
    $('orderCard').innerHTML = orderCardHtml(log, flat, revealed);
    var step = revealed > 0 ? flat[revealed - 1] : flat[0];
    var cardA = bidCardHtml(step, 'A', revealed);
    var cardB = bidCardHtml(step, 'B', revealed);
    $('bidCardA').className = 'bid-card' + cardA.cls;
    $('bidCardA').innerHTML = cardA.html;
    $('bidCardB').className = 'bid-card' + cardB.cls;
    $('bidCardB').innerHTML = cardB.html;
    $('verdict').textContent = revealed === 0
      ? 'Both bots see size, ceiling and their own capacity — then bid blind. Lowest valid bid wins; Seat A wins ties.'
      : Engine.explainOrder(step, botName);
    var total = snap.scoreA + snap.scoreB;
    var pctA = total === 0 ? 50 : Math.round(100 * snap.scoreA / total);
    $('tugA').style.width = pctA + '%';
    $('tugB').style.width = (100 - pctA) + '%';
    $('tugA').style.background = botColor(log.botA);
    $('tugB').style.background = botColor(log.botB);
    $('tugLabelA').textContent = botName(log.botA) + ' · ' + snap.scoreA;
    $('tugLabelB').textContent = snap.scoreB + ' · ' + botName(log.botB);
    $('stepReadout').textContent = 'Step ' + revealed + ' / 60';
    renderPips($('pipsLeg1'), log, flat, 1, revealed, function (n) { arena.revealed = n; renderArena(); });
    renderPips($('pipsLeg2'), log, flat, 2, revealed, function (n) { arena.revealed = n; renderArena(); });
    syncUrl();
  }

  /* ---------------- replay ---------------- */
  function openReplay(botAId, botBId, seed, revealed) {
    stopPlayback(replay, $('replayPlay'));
    replay.log = Engine.runDuel(seed, Bots.botById(botAId), Bots.botById(botBId));
    replay.flat = Engine.flattenDuel(replay.log);
    replay.revealed = Math.max(0, Math.min(60, revealed || 0));
    renderReplay();
  }

  function renderReplay() {
    var log = replay.log, flat = replay.flat, revealed = replay.revealed;
    var snap = snapshotAt(log, flat, revealed);
    $('replaySeedBig').textContent = log.seed;
    $('replayHashBig').textContent = log.hash;
    $('replayOrderCard').innerHTML = orderCardHtml(log, flat, revealed);
    var step = revealed > 0 ? flat[revealed - 1] : flat[0];
    var cardA = bidCardHtml(step, 'A', revealed);
    var cardB = bidCardHtml(step, 'B', revealed);
    $('replayBidA').className = 'bid-card' + cardA.cls;
    $('replayBidA').innerHTML = cardA.html;
    $('replayBidB').className = 'bid-card' + cardB.cls;
    $('replayBidB').innerHTML = cardB.html;
    $('replayWhy').textContent = revealed === 0
      ? 'Press Step forward: each order shows both sealed bids and exactly why it was won, lost, tied or dropped.'
      : Engine.explainOrder(step, botName);
    $('replayState').textContent =
      'After step ' + revealed + '/60 · Leg ' + snap.leg +
      ' · Seat A: ' + botName(snap.seatABot) + ' · Seat B: ' + botName(snap.seatBBot) +
      ' · Score ' + botName(log.botA) + ' ' + snap.scoreA + ' : ' + snap.scoreB + ' ' + botName(log.botB) +
      ' · Capacity ' + snap.capacityA + ' / ' + snap.capacityB +
      ' · Final: ' + log.totals.botA + ' : ' + log.totals.botB +
      (log.winner ? ' (' + botName(log.winner) + ' wins)' : ' (draw)');
    $('replayStepReadout').textContent = 'Step ' + revealed + ' / 60';
    renderPips($('replayPips1'), log, flat, 1, revealed, function (n) { replay.revealed = n; renderReplay(); });
    renderPips($('replayPips2'), log, flat, 2, revealed, function (n) { replay.revealed = n; renderReplay(); });
    // step list
    var list = $('replayStepList');
    list.innerHTML = '';
    flat.forEach(function (s) {
      var li = document.createElement('li');
      var btn = document.createElement('button');
      btn.type = 'button';
      if (s.step === revealed - 1) btn.className = 'current';
      var bidText = function (bid) { return bid === null || bid === undefined ? 'pass' : bid; };
      btn.textContent = 'L' + s.leg + ' #' + (s.index + 1) + ' · size ' + s.size +
        ' · ceil ' + s.ceiling + ' · ' + bidText(s.bidA) + ' vs ' + bidText(s.bidB) + ' → ' +
        (s.winnerBot ? botName(s.winnerBot) + ' +' + s.profit : 'nobody');
      btn.addEventListener('click', function () { replay.revealed = s.step + 1; renderReplay(); });
      li.appendChild(btn);
      list.appendChild(li);
    });
    var current = list.querySelector('button.current');
    if (current && current.scrollIntoView) current.scrollIntoView({ block: 'nearest' });
    syncUrl();
  }

  /* ---------------- playback ---------------- */
  function stopPlayback(state, btn) {
    state.playing = false;
    if (state.timer) { clearInterval(state.timer); state.timer = null; }
    if (btn) btn.textContent = '▶ Play';
  }
  function togglePlayback(state, btn, render) {
    if (state.playing) { stopPlayback(state, btn); return; }
    if (state.revealed >= 60) state.revealed = 0;
    state.playing = true;
    btn.textContent = '⏸ Pause';
    render();
    state.timer = setInterval(function () {
      if (state.revealed >= 60) { stopPlayback(state, btn); render(); return; }
      state.revealed++;
      render();
      if (state.revealed >= 60) stopPlayback(state, btn);
    }, 850);
  }

  /* ---------------- leaderboard ---------------- */
  function computeLeaderboard() {
    var table = {};
    Bots.BOTS.forEach(function (bot) {
      table[bot.id] = { bot: bot, played: 0, won: 0, drawn: 0, lost: 0, points: 0, score: 0 };
    });
    var duels = 0;
    for (var i = 0; i < Bots.BOTS.length; i++) {
      for (var j = i + 1; j < Bots.BOTS.length; j++) {
        var x = Bots.BOTS[i], y = Bots.BOTS[j];
        LEADERBOARD_SEEDS.forEach(function (seed) {
          [[x, y], [y, x]].forEach(function (pair) { // both seat orders
            var log = Engine.runDuel(seed, pair[0], pair[1]);
            duels++;
            var a = table[pair[0].id], b = table[pair[1].id];
            a.played++; b.played++;
            a.score += log.totals.botA;
            b.score += log.totals.botB;
            if (log.winner === pair[0].id) { a.won++; b.lost++; a.points += 3; }
            else if (log.winner === pair[1].id) { b.won++; a.lost++; b.points += 3; }
            else { a.drawn++; b.drawn++; a.points += 1; b.points += 1; }
          });
        });
      }
    }
    var rows = Object.keys(table).map(function (id) { return table[id]; });
    rows.sort(function (p, q) {
      return q.points - p.points || (q.score / q.played) - (p.score / p.played);
    });
    return { rows: rows, duels: duels };
  }

  function renderLeaderboard() {
    var result = computeLeaderboard();
    $('leaderboardMethod').textContent =
      'Every pair of built-in bots duels on seeds ' + LEADERBOARD_SEEDS.join(', ') +
      ', in both seat orders — ' + result.duels + ' duels, ' +
      (result.rows[0] ? result.rows[0].played : 0) +
      ' per bot. League points: win 3, draw 1, loss 0. Fully deterministic: reload and the table is identical.';
    var maxAvg = Math.max.apply(null, result.rows.map(function (r) { return r.score / r.played; }));
    var tbody = $('leaderboardTable').querySelector('tbody');
    tbody.innerHTML = '';
    result.rows.forEach(function (row, idx) {
      var avg = row.score / row.played;
      var tr = document.createElement('tr');
      if (idx === 0) tr.className = 'rank-1';
      tr.innerHTML =
        '<td>' + (idx === 0 ? '🥇' : idx + 1) + '</td>' +
        '<td class="bot-cell"><span class="dot" style="background:' + row.bot.color + '"></span>' +
          row.bot.name + '</td>' +
        '<td>' + row.played + '</td><td>' + row.won + '</td><td>' + row.drawn + '</td><td>' + row.lost + '</td>' +
        '<td><b>' + row.points + '</b></td>' +
        '<td>' + avg.toFixed(1) + '</td>' +
        '<td class="bar-cell"><div class="avg-bar"><i style="width:' +
          Math.round(100 * avg / maxAvg) + '%;background:' + row.bot.color + '"></i></div></td>';
      tbody.appendChild(tr);
    });
  }

  /* ---------------- version comparison ---------------- */
  function outcomeOf(step, versionId, opponentId) {
    if (step.winnerBot === versionId) return 'won +' + step.profit;
    if (step.winnerBot === opponentId) return 'lost to ' + botName(opponentId);
    return 'nobody';
  }

  function renderCompare() {
    var xId = $('compareX').value, yId = $('compareY').value;
    var x = Bots.botById(xId), y = Bots.botById(yId);
    var opponents = COMPARE_OPPONENT_IDS
      .filter(function (id) { return id !== xId && id !== yId; })
      .map(function (id) { return Bots.botById(id); });
    while (opponents.length < 3) { // if X/Y replaced a default opponent
      var extra = Bots.BOTS.filter(function (b) {
        return b.id !== xId && b.id !== yId &&
          opponents.indexOf(b) === -1;
      })[0];
      if (!extra) break;
      opponents.push(extra);
    }
    $('compareMethod').textContent =
      'Same 3 opponents, same seeds ' + COMPARE_SEEDS.join(', ') +
      ' — only the version changes.';
    $('compareHeadX').textContent = x.name + ' score';
    $('compareHeadY').textContent = y.name + ' score';

    var tbody = $('compareTable').querySelector('tbody');
    tbody.innerHTML = '';
    var totalX = 0, totalY = 0, changed = [];
    opponents.forEach(function (opp) {
      var scoreX = 0, scoreY = 0;
      COMPARE_SEEDS.forEach(function (seed) {
        var logX = Engine.runDuel(seed, x, opp);
        var logY = Engine.runDuel(seed, y, opp);
        scoreX += logX.totals.botA;
        scoreY += logY.totals.botA;
        var flatX = Engine.flattenDuel(logX);
        var flatY = Engine.flattenDuel(logY);
        flatX.forEach(function (sx, k) {
          var sy = flatY[k];
          var ox = outcomeOf(sx, xId, opp.id);
          var oy = outcomeOf(sy, yId, opp.id);
          if (ox !== oy) {
            changed.push({
              seed: seed, leg: sx.leg, index: sx.index, opp: opp,
              size: sx.size, ceiling: sx.ceiling, ox: ox, oy: oy
            });
          }
        });
      });
      totalX += scoreX; totalY += scoreY;
      var diff = scoreY - scoreX;
      var tr = document.createElement('tr');
      tr.innerHTML = '<td class="bot-cell"><span class="dot" style="background:' + opp.color +
        '"></span>' + opp.name + '</td><td>' + scoreX + '</td><td>' + scoreY + '</td>' +
        '<td class="' + (diff >= 0 ? 'diff-pos' : 'diff-neg') + '">' +
        (diff >= 0 ? '+' : '') + diff + '</td>';
      tbody.appendChild(tr);
    });
    var totalDiff = totalY - totalX;
    $('compareBanner').innerHTML =
      y.name + ' vs ' + x.name + ': <span class="big-diff">' +
      (totalDiff >= 0 ? '+' : '') + totalDiff + ' points</span> over ' +
      (opponents.length * COMPARE_SEEDS.length) + ' duels (' + totalY + ' vs ' + totalX + ')';
    $('compareNote').textContent =
      'Each cell sums ' + COMPARE_SEEDS.length + ' duels (seeds ' + COMPARE_SEEDS.join(', ') +
      '). Both versions sat in Seat A against the same opponent on the same seed, so every ' +
      'difference is the version change — not luck, not seats.';
    $('changedTitle').textContent =
      'Orders where the result changed (' + changed.length + ' of ' +
      (opponents.length * COMPARE_SEEDS.length * 60) + ')';
    var list = $('changedList');
    list.innerHTML = '';
    changed.slice(0, 14).forEach(function (c) {
      var li = document.createElement('li');
      li.innerHTML = 'Seed <b>' + c.seed + '</b> vs ' + c.opp.name + ' · Leg ' + c.leg +
        ' order <b>' + (c.index + 1) + '</b> (size ' + c.size + ', ceiling ' + c.ceiling + '): ' +
        x.name + ' ' + c.ox + ' → ' + y.name + ' <b>' + c.oy + '</b>';
      list.appendChild(li);
    });
    if (changed.length > 14) {
      var more = document.createElement('li');
      more.textContent = '… and ' + (changed.length - 14) + ' more changed orders.';
      list.appendChild(more);
    }
    syncUrl();
  }

  /* ---------------- developer: export / import ---------------- */
  function wireDev() {
    $('exportBtn').addEventListener('click', function () {
      $('logText').value = LogIO.exportDuelLog(arena.log);
      showImportResult(true, 'Exported arena duel: seed ' + arena.log.seed +
        ', hash ' + arena.log.hash + ' (' + botName(arena.log.botA) +
        ' vs ' + botName(arena.log.botB) + ').');
    });
    $('downloadBtn').addEventListener('click', function () {
      if (!$('logText').value) $('logText').value = LogIO.exportDuelLog(arena.log);
      var blob = new Blob([$('logText').value], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'botarena-duel-seed' + arena.log.seed + '-' + arena.log.hash + '.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 500);
    });
    $('uploadInput').addEventListener('change', function (ev) {
      var file = ev.target.files && ev.target.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () { $('logText').value = String(reader.result || ''); };
      reader.readAsText(file);
    });
    $('importBtn').addEventListener('click', function () {
      var text = $('logText').value.trim();
      if (!text) { showImportResult(false, 'Paste or upload a duel-log JSON first.'); return; }
      var result = LogIO.importDuelLog(text);
      if (result.ok) {
        var replayNote = result.replayMatch === null
          ? 'Bots not built in, so replay check skipped; hash + accounting verified.'
          : 'Replay from seed reproduces the identical log.';
        showImportResult(true,
          '✅ Import verified — hash match ' + result.hashInFile +
          ' = recomputed ' + result.hashRecomputed + '. ' + replayNote +
          ' Loaded into the Replay screen.');
        if (Bots.botById(result.log.botA) && Bots.botById(result.log.botB)) {
          fillBotSelect($('replayBotA'), result.log.botA);
          fillBotSelect($('replayBotB'), result.log.botB);
          $('replaySeed').value = result.log.seed;
          openReplay(result.log.botA, result.log.botB, result.log.seed, 60);
        }
      } else {
        showImportResult(false, '❌ Import rejected:', result.errors);
      }
    });
  }
  function showImportResult(ok, message, errors) {
    var el = $('importResult');
    el.className = 'import-result ' + (ok ? 'ok' : 'bad');
    el.innerHTML = '';
    el.appendChild(document.createTextNode(message));
    if (errors && errors.length) {
      var ul = document.createElement('ul');
      errors.slice(0, 8).forEach(function (e) {
        var li = document.createElement('li');
        li.textContent = e;
        ul.appendChild(li);
      });
      el.appendChild(ul);
    }
  }

  /* ---------------- screens + URL ---------------- */
  function showScreen(name) {
    currentScreen = name;
    ['arena', 'replay', 'leaderboard', 'compare', 'dev'].forEach(function (s) {
      $('screen-' + s).className = 'screen' + (s === name ? ' visible' : '');
    });
    document.querySelectorAll('.tab').forEach(function (tab) {
      tab.className = 'tab' + (tab.getAttribute('data-screen') === name ? ' active' : '');
    });
    if (name === 'leaderboard') renderLeaderboard();
    if (name === 'compare') renderCompare();
    syncUrl();
  }

  var syncing = false;
  function syncUrl() {
    if (syncing || !arena.log) return;
    try {
      var params = new URLSearchParams();
      params.set('screen', currentScreen);
      params.set('seed', arena.log.seed);
      params.set('step', arena.revealed);
      params.set('botA', arena.log.botA);
      params.set('botB', arena.log.botB);
      if (currentScreen === 'compare') {
        params.set('vx', $('compareX').value);
        params.set('vy', $('compareY').value);
      }
      history.replaceState(null, '', '?' + params.toString());
    } catch (err) { /* file:// etc. — URL sync is optional */ }
  }

  function init() {
    var params = new URLSearchParams(window.location.search);
    var screen = params.get('screen') || 'arena';
    var seed = params.get('seed') || '42';
    var step = parseInt(params.get('step') || '0', 10);
    if (!isFinite(step)) step = 0;
    var botA = Bots.botById(params.get('botA')) ? params.get('botA') : 'sprint';
    var botB = Bots.botById(params.get('botB')) ? params.get('botB') : 'taktik-2';

    fillBotSelect($('arenaBotA'), botA);
    fillBotSelect($('arenaBotB'), botB);
    fillBotSelect($('replayBotA'), botA);
    fillBotSelect($('replayBotB'), botB);
    fillBotSelect($('compareX'), Bots.botById(params.get('vx')) ? params.get('vx') : 'taktik-1');
    fillBotSelect($('compareY'), Bots.botById(params.get('vy')) ? params.get('vy') : 'taktik-2');
    $('arenaSeed').value = seed;
    $('replaySeed').value = seed;

    syncing = true;
    newArenaDuel(botA, botB, seed, screen === 'arena' ? step : 39);
    openReplay(botA, botB, seed, screen === 'replay' ? step : 0);
    syncing = false;

    document.querySelectorAll('.tab').forEach(function (tab) {
      tab.addEventListener('click', function () { showScreen(tab.getAttribute('data-screen')); });
    });

    $('arenaNew').addEventListener('click', function () {
      newArenaDuel($('arenaBotA').value, $('arenaBotB').value, $('arenaSeed').value, 0);
    });
    $('btnFwd').addEventListener('click', function () {
      stopPlayback(arena, $('btnPlay'));
      arena.revealed = Math.min(60, arena.revealed + 1); renderArena();
    });
    $('btnBack').addEventListener('click', function () {
      stopPlayback(arena, $('btnPlay'));
      arena.revealed = Math.max(0, arena.revealed - 1); renderArena();
    });
    $('btnPlay').addEventListener('click', function () {
      togglePlayback(arena, $('btnPlay'), renderArena);
    });

    $('replayOpen').addEventListener('click', function () {
      openReplay($('replayBotA').value, $('replayBotB').value, $('replaySeed').value, 0);
    });
    $('replayFwd').addEventListener('click', function () {
      stopPlayback(replay, $('replayPlay'));
      replay.revealed = Math.min(60, replay.revealed + 1); renderReplay();
    });
    $('replayBack').addEventListener('click', function () {
      stopPlayback(replay, $('replayPlay'));
      replay.revealed = Math.max(0, replay.revealed - 1); renderReplay();
    });
    $('replayPlay').addEventListener('click', function () {
      togglePlayback(replay, $('replayPlay'), renderReplay);
    });

    $('compareX').addEventListener('change', renderCompare);
    $('compareY').addEventListener('change', renderCompare);

    document.addEventListener('keydown', function (ev) {
      if (ev.target && /INPUT|SELECT|TEXTAREA/.test(ev.target.tagName)) return;
      var state = currentScreen === 'replay' ? replay : currentScreen === 'arena' ? arena : null;
      if (!state) return;
      var render = currentScreen === 'replay' ? renderReplay : renderArena;
      var btn = currentScreen === 'replay' ? $('replayPlay') : $('btnPlay');
      if (ev.key === 'ArrowRight') { stopPlayback(state, btn); state.revealed = Math.min(60, state.revealed + 1); render(); }
      if (ev.key === 'ArrowLeft') { stopPlayback(state, btn); state.revealed = Math.max(0, state.revealed - 1); render(); }
      if (ev.key === ' ') { ev.preventDefault(); togglePlayback(state, btn, render); }
    });

    wireDev();
    if (['arena', 'replay', 'leaderboard', 'compare', 'dev'].indexOf(screen) === -1) screen = 'arena';
    showScreen(screen);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
