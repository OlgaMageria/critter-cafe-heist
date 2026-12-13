'use strict';
// Round scores and the team scoreboard that carries over between rounds (kept in memory while the server runs).
//
// Every round earns points for what the team got done, even when it is lost:
//   each sticky note read +5, door unlocked +20, croissant found +30,
//   the croissant got out +100, plus a time bonus (1 point per 2 seconds left) and a stealth bonus (calm alarm).
//   Every wrong container -10, every wrong door code -5. A round never scores below 0.
//   Two rooms adds: each key found +15, middle door opened +15, both Runners out of the two rooms +30.
// A won round also gets 1 to 3 stars.

const POINTS = { note: 5, unlock: 20, croissant: 30, escape: 100, wrong: -10, badCode: -5, key: 15, mdoor: 15, part1: 30 };

// st: { win, notes, unlocked, cro, wrong, badCodes, timeLeft, maxAlarm } (+ keys, mdoor, part1 in Two rooms)
function scoreRound(st) {
  const parts = [];
  const add = (label, pts) => { if (pts) parts.push({ label, pts }); };
  if (st.keys) add(`🔑 ${st.keys} key${st.keys > 1 ? 's' : ''} found`, POINTS.key * st.keys);
  if (st.mdoor) add('🚪 Middle door opened', POINTS.mdoor);
  if (st.part1) add('🏃 Out of the two rooms', POINTS.part1);
  if (st.notes) add(`📝 ${st.notes} note${st.notes > 1 ? 's' : ''} read`, POINTS.note * st.notes);
  if (st.unlocked) add('🔓 Door unlocked', POINTS.unlock);
  if (st.cro) add('🥐 Croissant found', POINTS.croissant);
  if (st.win) {
    add('🚪 The croissant got out', POINTS.escape);
    add('⏱️ Time bonus', Math.floor(Math.max(0, st.timeLeft) / 2));
    add('🤫 Stealth bonus', Math.floor(Math.max(0, 100 - st.maxAlarm) / 2));
  }
  if (st.wrong) add(`😿 ${st.wrong} wrong container${st.wrong > 1 ? 's' : ''}`, POINTS.wrong * st.wrong);
  if (st.badCodes) add(`🔢 ${st.badCodes} wrong code${st.badCodes > 1 ? 's' : ''}`, POINTS.badCode * st.badCodes);
  const pts = Math.max(0, parts.reduce((a, p) => a + p.pts, 0));
  const stars = st.win ? 1 + (st.timeLeft >= 90 ? 1 : 0) + (st.maxAlarm < 50 && !st.wrong ? 1 : 0) : 0;
  return { pts, stars, parts };
}

function makeBoard() {
  // snake: the Part 3 escape tally, player id -> { name, avatar, escapes, played }
  // mafia: player id -> { name, avatar, points, crew: { won, played }, villain: { won, played } }
  return { total: 0, rounds: 0, wins: 0, streak: 0, bestStreak: 0, fastest: null, stars: 0, history: [], snake: {}, mafia: {} };
}

// entry: { round, room, layout, win, reason, time (seconds used) } + the result of scoreRound
function addRound(board, entry) {
  board.total += entry.pts;
  board.rounds++;
  board.stars += entry.stars;
  if (entry.win) {
    board.wins++;
    board.streak++;
    board.bestStreak = Math.max(board.bestStreak, board.streak);
    if (board.fastest == null || entry.time < board.fastest) board.fastest = entry.time;
  } else board.streak = 0;
  board.history.unshift({
    round: entry.round, room: entry.room, layout: entry.layout,
    win: entry.win, reason: entry.reason, pts: entry.pts, stars: entry.stars, time: entry.time
  });
  board.history.length = Math.min(board.history.length, 10);
  return board;
}

// Part 3 of Two rooms (the Snake Pit): every player who played it gets +1 played, and +1 escape if they got out.
// results: [{ id, name, avatar, escaped }]. Finishing place adds nothing: it only counts who got out.
function addSnake(board, results) {
  board.snake = board.snake || {};
  for (const r of results) {
    const e = board.snake[r.id] || (board.snake[r.id] = { name: r.name, avatar: r.avatar, escapes: 0, played: 0 });
    e.name = r.name; e.avatar = r.avatar;
    e.played++;
    if (r.escaped) e.escapes++;
  }
  return board;
}

// the tally as a list: most escapes first, then fewer rounds played, then by name
function snakeTable(board) {
  return Object.entries((board && board.snake) || {})
    .map(([id, e]) => ({ id, name: e.name, avatar: e.avatar, escapes: e.escapes, played: e.played }))
    .sort((a, b) => (b.escapes - a.escapes) || (a.played - b.played) || a.name.localeCompare(b.name));
}

// A mafia round: every player gets +1 played on the side they had and +1 won if that side won, plus their personal points.
// results: [{ id, name, avatar, side: 'crew' | 'villain', won, pts }]
function addMafia(board, results) {
  board.mafia = board.mafia || {};
  for (const r of results) {
    const e = board.mafia[r.id] || (board.mafia[r.id] = { name: r.name, avatar: r.avatar, points: 0, crew: { won: 0, played: 0 }, villain: { won: 0, played: 0 } });
    e.name = r.name; e.avatar = r.avatar;
    const side = r.side === 'villain' ? e.villain : e.crew;
    side.played++;
    if (r.won) side.won++;
    e.points += r.pts;
  }
  return board;
}

// the tally as a list: most points first, then most wins (both sides), then by name
function mafiaTable(board) {
  return Object.entries((board && board.mafia) || {})
    .map(([id, e]) => ({ id, name: e.name, avatar: e.avatar, points: e.points, crew: e.crew, villain: e.villain }))
    .sort((a, b) => (b.points - a.points) || ((b.crew.won + b.villain.won) - (a.crew.won + a.villain.won)) || a.name.localeCompare(b.name));
}

module.exports = { POINTS, scoreRound, makeBoard, addRound, addSnake, snakeTable, addMafia, mafiaTable };
