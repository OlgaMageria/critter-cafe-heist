// Headless test: connects fake players over WebSocket and plays rounds.
// The server is started in test mode (CCH_DEBUG=1): the guard is blind, players may teleport,
// and the start message carries the secret code so we can check the whole door flow.
// With CCH_CAT=1 the guard gets its eyes back (used for the chase / touch tests).
//   node test/sim.js            everything (every layout of every room)
//   node test/sim.js --quick    one layout per room
//   node test/sim.js --unit     only the tests that need no server
const WebSocket = require('ws');
let R = require('../public/room.js'); // replaced by the round's room once a game starts
const Rooms = require('../rooms/index.js');
const { makeDoor, decode, SYMBOLS } = require('../door.js');
let URL = '';

function client(name) {
  const c = { name, id: 'id-' + name, last: null, start: null, end: null, toasts: [], keypad: [], evs: [], reacts: [], roster: null, full: null, starts: 0, secret: null, all: [], states: [] };
  c.ws = new WebSocket(URL);
  c.ready = new Promise(res => c.ws.on('open', () => {
    c.ws.send(JSON.stringify({ t: 'join', id: c.id, name, avatar: '🐭' }));
    res();
  }));
  c.ws.on('message', raw => {
    const m = JSON.parse(raw);
    // c.all: everything the whole table gets to see (every message but the private `secret`; the test-mode debug
    // block of the start message is not part of the game, so it is left out)
    if (m.t === 'secret') c.secret = m;
    else if (m.t === 'start') { const { debug, ...pub } = m; c.all.push(pub); }
    else if (m.t !== 's') c.all.push(m);
    if (m.t === 'start') { c.start = m; c.starts++; c.end = null; } // a new round wipes the last round's result
    else if (m.t === 'ev') c.evs.push(m);
    else if (m.t === 'react') c.reacts.push(m);
    else if (m.t === 'roster') c.roster = m;
    else if (m.t === 'full') c.full = m;
    else if (m.t === 'end') c.end = m;
    else if (m.t === 'toast') c.toasts.push(m.text);
    else if (m.t === 's') { c.last = m; c.states.push(raw.toString()); }
    else if (m.t === 'keypad') c.keypad.push(m);
    else if (m.t === 'lobby') c.lobby = m;
  });
  c.send = m => c.ws.send(JSON.stringify(m));
  // resolves once the server has really taken this player in (joins on separate sockets can overtake each other)
  c.joined = async () => { await c.ready; await waitFor(() => c.lobby && c.lobby.players.some(p => p.id === c.id)); };
  c.closed = new Promise(res => c.ws.on('close', res));
  c.idx = () => c.start.role.runnerIndex;
  c.me = () => c.last.rs[c.idx()];
  return c;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
// wait until cond() is true (a slow machine, like a CI runner, needs longer than any fixed sleep); false after ms
async function waitFor(cond, ms = 10000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { if (cond()) return true; } catch (e) {} await sleep(25); }
  return false;
}
// a client has its round: start message plus the first live state
const inGame = c => !!(c.start && c.last && c.last.rs);
let fails = 0;
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) fails++; };

const half = R.runner.half;
const isBlocked = (x, y) => x - half < 1 || x + half > R.W - 1 || y - half < 1 || y + half > R.H - 1 ||
  R.solids.some(s => x + half > s.x && x - half < s.x + s.w && y + half > s.y && y - half < s.y + s.h);
const inExit = (x, y) => { const e = R.exit; return x > e.x - 0.3 && x < e.x + e.w + 0.3 && y > e.y - 0.3 && y < e.y + e.h + 0.3; };
const dd = (x, y, p) => Math.hypot(x - p.x, y - p.y);
const cupCenter = s => ({ x: s.x + s.w / 2, y: s.y + s.h / 2 });
// a free spot about one tile from a container where that container is the closest thing to interact with
function standAt(c) {
  const cands = [];
  for (let dx = -1.3; dx <= 1.3; dx += 0.1) for (let dy = -1.3; dy <= 1.3; dy += 0.1) {
    const x = c.x + dx, y = c.y + dy, d = Math.hypot(dx, dy);
    if (d < 0.8 || d > 1.3 || isBlocked(x, y) || inExit(x, y)) continue;
    if (R.notes.some(n => dd(x, y, n) <= R.noteRange + 0.05)) continue;
    if (dd(x, y, R.keypad) <= d + 0.1 && dd(x, y, R.keypad) <= R.keypadRange) continue;
    cands.push({ x, y, d });
  }
  cands.sort((a, b) => a.d - b.d);
  return cands[0] || null;
}
// a free spot next to the door keypad (outside the exit mat) where the keypad is the closest thing
function standAtKeypad() {
  let best = null;
  for (let x = 1; x < R.W - 1; x += 0.1) for (let y = 1; y < R.H - 1; y += 0.1) {
    if (isBlocked(x, y) || inExit(x, y)) continue;
    const d = dd(x, y, R.keypad);
    if (d > 1.5 || R.notes.some(n => dd(x, y, n) <= R.noteRange + 0.05)) continue;
    if (R.solids.some(s => s.kind === 'cupboard' && dd(x, y, cupCenter(s)) <= d + 0.1)) continue;
    if (!best || d < best.d) best = { x, y, d };
  }
  return best;
}
// a free spot far from the keypad (and out of reach of every container, so Space / E there does nothing)
function farFromKeypad() {
  for (let x = R.W - 2; x >= 1; x -= 0.5) for (let y = R.H - 2; y >= 1; y -= 0.5) {
    if (!isBlocked(x, y) && dd(x, y, R.keypad) > R.keypadRange + 3 &&
      !R.solids.some(s => s.kind === 'cupboard' && dd(x, y, cupCenter(s)) <= R.interactRange)) return { x, y };
  }
  return null;
}

async function scenario(n) {
  console.log('\n--- scenario: ' + n + ' players ---');
  const cs = [];
  for (let i = 0; i < n; i++) { const c = client('P' + i); cs.push(c); await c.joined(); }
  await sleep(150);
  ok(cs[0].lobby && cs[0].lobby.players.length === n, 'lobby shows ' + n + ' players');
  if (n === R.maxPlayers) {
    const extra = client('Extra');
    await extra.ready; await sleep(300);
    ok(extra.full && extra.full.max === R.maxPlayers, 'player ' + (n + 1) + ' is told the lobby is full');
    await extra.closed;
    ok(cs[0].lobby.players.length === n, 'the extra player is not added to the lobby');
    const back = client('P3'); // same id as a player who is already in: always allowed back
    await back.ready; await sleep(200);
    ok(!back.full && back.lobby && back.lobby.players.length === n, 'a player who already has a seat can always reconnect');
    cs[3] = back;
  }
  cs[0].send({ t: 'start' });
  await waitFor(() => cs.every(inGame));
  ok(cs.every(c => c.start), 'everyone got a start message');
  R = cs[0].start.room;
  ok(R && R.solids.length > 6 && R.noun, 'the start message carries the room: ' + R.title + ' / ' + R.layoutName);
  ok(cs.every(c => c.start.room.layoutName === R.layoutName), 'everyone gets the same room');

  // ----- roles -----
  const runners = cs.filter(c => c.start.role.isRunner);
  const expectedRunners = n >= 4 ? Math.ceil(n / 4) : 1;
  ok(runners.length === expectedRunners, runners.length + ' runner(s), expected ' + expectedRunners);
  ok(cs[0].start.runners.length === expectedRunners, 'start message lists every runner');
  ok(new Set(runners.map(c => c.idx())).size === runners.length, 'runner indexes are unique');
  const types = {};
  cs.forEach(c => (c.start.role.advisors || []).forEach(a => { types[a.type] = (types[a.type] || 0) + 1; }));
  if (n >= 2) ok(types.clue >= 1 && types.map >= 1 && !types.lookout, 'every specialist type is covered, no Lookout: ' + JSON.stringify(types));
  if (n >= 4) {
    const cnt = [0, 0, 0, 0];
    for (let i = 0; i < n; i++) cnt[i % 4]++;
    ok(types.clue === cnt[1] + cnt[3] && types.map === cnt[2], 'role cycle Runner/Clue/Map/Clue is respected');
  }
  const clueHolders = cs.filter(c => (c.start.role.advisors || []).some(a => a.type === 'clue'));
  ok(clueHolders.every(c => c.start.role.advisors.find(a => a.type === 'clue').statements.length >= 1), 'every clue keeper has at least one clue');
  if (clueHolders.length) {
    const syms = new Set();
    clueHolders.forEach(c => c.start.role.advisors.find(a => a.type === 'clue').decoder.forEach(d => syms.add(d.sym)));
    ok(syms.size === SYMBOLS.length, 'decoder cards together cover all ' + SYMBOLS.length + ' symbols');
  }
  if (n > 1) ok(runners.every(c => !c.start.role.advisors.length), 'runners hold no specialist info');
  const advs = cs.flatMap(c => c.start.role.advisors || []);
  ok(advs.filter(a => a.type === 'clue').every(a => a.parts <= 2 && a.decParts <= 2), 'clues and decoder are split in at most 2 parts');
  ok(advs.filter(a => a.type === 'map').every(a => a.parts === 1), 'every Mapper sees every label');
  const team = cs[0].start.team;
  ok(team.length === n && team.filter(t => !t.isRunner && t.types.length).every(t => t.holds.length === t.types.length), 'team board lists what every specialist holds');
  ok(!JSON.stringify(team).match(/"digit"|"statements"/), 'team board leaks no clue texts or digits');
  const crowd = R.crowd[Math.min(expectedRunners, R.crowd.length) - 1];
  ok(R.guard.range === crowd.range && R.touchPenalty === crowd.touchPenalty, 'the cat is tuned for ' + expectedRunners + ' runner(s): range ' + R.guard.range);
  ok(cs[0].start.timeLimit === R.timeLimit + R.extraRunnerTime * (expectedRunners - 1), 'time limit grows with the number of runners');

  // ----- movement (runner with index 0 starts at the first start spot) -----
  const runner = runners.find(c => c.idx() === 0);
  runner.send({ t: 'input', dx: 1, dy: 0 });
  await sleep(500);
  ok(runner.last && runner.me().x <= R.W - 1 - half + 0.01, 'runner cannot leave the room (x=' + runner.me().x + ')');
  runner.send({ t: 'input', dx: 0, dy: -1 });
  await sleep(1500);
  const { x: rx, y: ry } = runner.me();
  ok(!isBlocked(rx, ry) || ry > R.H - 1, 'runner is not inside furniture at (' + rx + ',' + ry + ')');
  // open a WRONG container: noise + alert
  const dbg0 = cs[0].start.debug;
  const wrongCup = R.solids.find(c => c.kind === 'cupboard' && c.id !== dbg0.truth);
  const spot0 = standAt(cupCenter(wrongCup));
  runner.send({ t: 'input', dx: 0, dy: 0 });
  runner.send({ t: 'tp', x: spot0.x, y: spot0.y });
  await sleep(200);
  const alBefore0 = runner.last.al;
  runner.send({ t: 'interact' });
  await sleep(300);
  ok(runner.toasts.some(t => t.includes('empty') && t.includes(R.noun)), 'wrong ' + R.noun + ' is empty (' + wrongCup.name + ')');
  ok(runner.last.al >= alBefore0 + R.wrongPenalty - 2, 'wrong container adds ' + R.wrongPenalty + ' alarm (alarm=' + runner.last.al + ')');
  ok(runner.last.ag === 1, 'guard goes on alert after a wrong container');
  ok(cs.every(c => c.evs.some(e => e.k === 'wrong' && e.id === wrongCup.id)), 'everybody gets the "wrong container" event (sound + animation)');
  ok([2, 3].includes(runner.last.gm), 'the cat goes to look where the noise was (mode ' + runner.last.gm + ')');
  runner.send({ t: 'input', dx: 0, dy: 0 });
  const other = cs.find(c => !c.start.role.isRunner) || cs.find(c => c !== runner && c.idx() > 0);
  if (other) {
    const before = { ...runner.me() };
    other.send({ t: 'input', dx: -1, dy: 0 });
    await sleep(400);
    ok(Math.abs(runner.me().x - before.x) < 0.05, 'input from a non-runner is ignored');
  }
  if (runners.length > 1) {
    const r2 = runners.find(c => c.idx() === 1);
    const p0 = { ...r2.me() };
    runner.send({ t: 'input', dx: -1, dy: 0 });
    await sleep(300);
    runner.send({ t: 'input', dx: 0, dy: 0 });
    ok(Math.abs(r2.me().x - p0.x) < 0.05 && Math.abs(r2.me().y - p0.y) < 0.05, 'runners move independently');
  }
  ok(runner.last && typeof runner.last.tl === 'number' && runner.last.tl < cs[0].start.timeLimit, 'timer is counting down (' + runner.last.tl + ')');
  ok(runner.last.pn === undefined && runner.last.px === undefined, 'no radar blip data is sent');
  ok(Array.isArray(runner.last.cats) && runner.last.cats.length === 1 && runner.last.cats[0].x === runner.last.gx, 'the state lists every cat (1 in Classic)');
  cs[0].send({ t: 'again' });
  await sleep(200);
  ok(!cs.some(c => c.end), 'round is still running');
  cs.forEach(c => c.ws.close());
  await sleep(200);
}

// the cat with its eyes on (CCH_CAT=1): being spotted is free, only a touch costs alarm
async function catFlow() {
  console.log('\n--- cat: spot, chase, touch ---');
  const c = client('Cat0'); await c.joined();
  c.send({ t: 'start' }); await waitFor(() => inGame(c));
  R = c.start.room;
  ok(c.last.gm === 0, 'the cat starts on patrol');
  let alWhileWatched = 0, watchedSeen = false;
  // keep standing right on top of the cat until it has made up its mind and grabbed us
  for (let i = 0; i < 40 && !c.toasts.some(t => t.includes('caught')); i++) {
    const s = c.last;
    if (s.rs[0].w) { watchedSeen = true; alWhileWatched = Math.max(alWhileWatched, s.al); }
    const spot = [[0, 0], [0.2, 0], [-0.2, 0], [0, 0.2], [0, -0.2]].map(([dx, dy]) => ({ x: s.gx + dx, y: s.gy + dy })).find(p => !isBlocked(p.x, p.y));
    if (spot) c.send({ t: 'tp', x: spot.x, y: spot.y });
    await sleep(60);
  }
  ok(watchedSeen && alWhileWatched === 0, 'the cat shows ? first, and that costs no alarm');
  ok(c.toasts.some(t => t.includes('is chasing')) && c.evs.some(e => e.k === 'spotted'), 'the cat starts a chase (toast + "spotted" event)');
  ok(c.toasts.some(t => t.includes('caught')) && c.evs.some(e => e.k === 'pounce'), 'the cat catches a runner it touches (toast + "pounce" event)');
  await sleep(200);
  ok(Math.abs(c.last.al - R.touchPenalty) < 0.01, 'a touch costs exactly ' + R.touchPenalty + ' alarm (alarm=' + c.last.al + ')');
  ok(c.last.gs === 1 && c.last.gm === 5, 'the cat sits down after a touch');
  await sleep(1500);
  ok(Math.abs(c.last.al - R.touchPenalty) < 0.01, 'the alarm neither grows nor cools while the cat sits');
  await waitFor(() => c.last.gm !== 5, (R.sitTime + 1) * 1000);
  ok([4, 0].includes(c.last.gm), 'then it walks back to its route (mode ' + c.last.gm + ')');
  const alCalm = c.last.al;
  await sleep(1000); // the cat ignores everyone for a moment after a touch, so it cannot start a new chase yet
  ok(c.last.al < alCalm, 'once the cat is calm again the alarm cools down (' + alCalm + ' -> ' + c.last.al + ')');
  ok(!c.end, 'the round goes on');
  c.ws.close(); await sleep(200);
}

// A Clue Keeper leaves mid-round: their clues go to another Clue Keeper, else to the Mapper (never a Runner)
async function clueLeaves(n) {
  console.log('\n--- a Clue Keeper leaves: ' + n + ' players ---');
  const cs = [];
  for (let i = 0; i < n; i++) { const c = client('K' + i); cs.push(c); await c.joined(); }
  cs[0].send({ t: 'start' }); await waitFor(() => cs.every(inGame));
  R = cs[0].start.room;
  const clueOf = c => (c.start.role.advisors || []).filter(a => a.type === 'clue');
  const keepers = cs.filter(c => clueOf(c).length);
  // the leaver holds a clue set nobody else has (a 3rd Clue Keeper holds a copy of set 1)
  const partOf = c => clueOf(c)[0].part;
  const leaver = keepers.slice().reverse().find(c => keepers.filter(k => partOf(k) === partOf(c)).length === 1);
  const want = keepers.length > 1 ? keepers.find(c => c !== leaver) : cs.find(c => (c.start.role.advisors || []).some(a => a.type === 'map'));
  const lost = clueOf(leaver).flatMap(a => a.statements);
  const lostSyms = clueOf(leaver).flatMap(a => a.decoder.map(d => d.sym));
  const before = want.starts;
  leaver.ws.close();
  await waitFor(() => want.starts > before, (R.clueHandover + 3) * 1000);
  const got = clueOf(want).flatMap(a => a.statements);
  const gotSyms = clueOf(want).flatMap(a => a.decoder.map(d => d.sym));
  const who = keepers.length > 1 ? 'the other Clue Keeper' : 'the Mapper';
  ok(want.starts > before && lost.every(s => got.includes(s)), who + ' now sees the clues of the one who left');
  ok(lostSyms.every(s => gotSyms.includes(s)), who + ' gets their part of the decoder card too');
  ok(!want.start.role.isRunner, 'the clues never go to a Runner');
  ok(cs.some(c => c !== leaver && c !== want && c.toasts.some(t => t.includes('now holds their clues'))), 'everybody is told who has the clues now');
  ok(!cs.some(c => c !== leaver && c.end), 'the round goes on');
  cs.forEach(c => { try { c.ws.close(); } catch (e) {} });
  await sleep(200);
}

// 9 players, 3 runners: the croissant carrier gets out alone and that wins the round
async function carrierFlow() {
  console.log('\n--- carrier flow: 9 players, 3 runners ---');
  const cs = [];
  for (let i = 0; i < 9; i++) { const c = client('C' + i); cs.push(c); await c.joined(); }
  await sleep(150);
  cs[0].send({ t: 'start' });
  await waitFor(() => cs.every(inGame));
  R = cs[0].start.room;
  const dbg = cs[0].start.debug;
  const runners = cs.filter(c => c.start.role.isRunner);
  ok(runners.length === 3, '3 runners');
  const C = runners.find(c => c.idx() === 2);
  const tp = async (x, y) => { C.send({ t: 'tp', x, y }); await sleep(150); };
  for (const nt of R.notes) { await tp(nt.x, nt.y); C.send({ t: 'interact' }); await sleep(150); }
  const padSpot = standAtKeypad();
  await tp(padSpot.x, padSpot.y); C.send({ t: 'interact' }); await sleep(150);
  C.send({ t: 'code', code: dbg.code }); await sleep(200);
  ok(C.last.ul === 1, 'runner 3 unlocks the door');
  const spot = standAt(cupCenter(R.solids.find(s => s.id === dbg.truth)));
  await tp(spot.x, spot.y); C.send({ t: 'interact' }); await sleep(200);
  ok(C.last.car === 2, 'runner 3 carries the croissant');
  await tp(R.exit.x + R.exit.w / 2, R.exit.y + R.exit.h / 2); await sleep(300);
  ok(C.last.rs.filter(r => !r.o).length === 0 || cs.every(c => c.end), 'runner 3 is out');
  ok(cs.every(c => c.end && c.end.win), 'the round is won while runners 1 and 2 are still inside');
  ok(cs[0].end && cs[0].end.runnerName === 'C' + cs.indexOf(C), 'the end screen names the carrier');
  cs.forEach(c => c.ws.close());
  await sleep(200);
}

// Full door flow with 2 runners: notes -> keypad -> croissant -> everyone out
async function doorFlow() {
  console.log('\n--- door flow: 5 players, 2 runners ---');
  const cs = [];
  for (let i = 0; i < 5; i++) { const c = client('D' + i); cs.push(c); await c.joined(); }
  await sleep(150);
  cs[0].send({ t: 'start' });
  await waitFor(() => cs.every(inGame));
  R = cs[0].start.room;
  const dbg = cs[0].start.debug;
  ok(!!dbg && /^[1-9]{3}$/.test(dbg.code), 'test mode exposes a 3-digit code: ' + (dbg && dbg.code));
  ok(decode(dbg.decoder, dbg.noteSyms) === dbg.code, 'the notes decode to the door code');
  const A = cs.find(c => c.start.role.isRunner && c.idx() === 0);
  const B = cs.find(c => c.start.role.isRunner && c.idx() === 1);
  const clueKeeper = cs.find(c => (c.start.role.advisors || []).some(a => a.type === 'clue'));
  const halvesOfCard = cs.flatMap(c => (c.start.role.advisors || []).filter(a => a.type === 'clue').flatMap(a => a.decoder.map(d => d.sym)));
  ok(cs.filter(c => (c.start.role.advisors || []).some(a => a.type === 'clue')).length === 2 && new Set(halvesOfCard).size === SYMBOLS.length && clueKeeper.start.role.advisors[0].decoder.length < SYMBOLS.length, 'the 2 Clue Keepers each hold half of the decoder card');
  const tp = async (c, x, y) => { c.send({ t: 'tp', x, y }); await sleep(150); };

  R.notes.forEach((nt, i) => ok(!isBlocked(nt.x, nt.y), 'note ' + (i + 1) + ' spot is free floor'));

  // read the 3 notes (A reads two, B reads one)
  await tp(A, R.notes[0].x, R.notes[0].y); A.send({ t: 'interact' }); await sleep(200);
  ok(A.last.nt[0] === dbg.noteSyms[0], 'note 1 shows its symbol after reading');
  ok(!A.last.nt[1] && !A.last.nt[2], 'unread notes stay hidden');
  await tp(B, R.notes[1].x, R.notes[1].y); B.send({ t: 'interact' }); await sleep(200);
  await tp(A, R.notes[2].x, R.notes[2].y); A.send({ t: 'interact' }); await sleep(200);
  ok(clueKeeper.last.nt.every((v, i) => v === dbg.noteSyms[i]), 'everyone sees all 3 symbols once read');

  // keypad: far away does nothing, near the door opens it
  const farSpot = farFromKeypad();
  await tp(B, farSpot.x, farSpot.y); B.send({ t: 'interact' }); await sleep(150);
  ok(B.keypad.length === 0, 'no keypad when standing far from the door');
  B.send({ t: 'code', code: dbg.code }); await sleep(150);
  ok(A.last.ul === 0, 'code typed far from the door is ignored');
  const padSpot = standAtKeypad();
  await tp(A, padSpot.x, padSpot.y); A.send({ t: 'interact' }); await sleep(200);
  ok(A.keypad.length === 1 && !A.keypad[0].result, 'keypad opens next to the door');
  const wrong = dbg.code === '123' ? '321' : '123';
  const alBefore = A.last.al;
  A.send({ t: 'code', code: wrong }); await sleep(200);
  ok(A.last.ul === 0 && A.keypad.some(k => k.result === 'bad'), 'wrong code is rejected');
  ok(A.last.al >= alBefore + R.badCodePenalty - 2, 'wrong code adds alarm (' + A.last.al + ')');
  A.send({ t: 'code', code: dbg.code }); await sleep(200);
  ok(A.last.ul === 0, 'keypad is locked out for a moment after a wrong code');
  await sleep(R.keypadCooldown * 1000);
  A.send({ t: 'code', code: dbg.code }); await sleep(200);
  ok(A.last.ul === 1 && A.keypad.some(k => k.result === 'ok'), 'right code unlocks the door');

  // door is unlocked but the croissant is still missing
  const mat = { x: R.exit.x + R.exit.w / 2, y: R.exit.y + R.exit.h / 2 };
  await tp(A, mat.x, mat.y); await sleep(300);
  ok(A.me().o === 0, 'unlocked door still stays shut without the croissant');
  ok(A.toasts.some(t => t.includes('croissant first')), 'runner is told to find the croissant');

  // B finds the croissant
  const cup = R.solids.find(s => s.id === dbg.truth);
  const spot = standAt(cupCenter(cup));
  await tp(B, spot.x, spot.y); B.send({ t: 'interact' }); await sleep(200);
  ok(B.last.cro === 1 && B.last.car === 1, 'runner 2 carries the croissant');
  await sleep(300);
  ok(A.me().o === 1, 'runner 1 steps out of the open door');
  ok(!cs.some(c => c.end), 'round is not over while a runner is still inside');
  await tp(B, mat.x, mat.y); await sleep(300);
  ok(cs.every(c => c.end && c.end.win), 'round is won when every runner is out');
  const kinds = new Set(clueKeeper.evs.map(e => e.k));
  ok(['note', 'badcode', 'unlock', 'found', 'out'].every(k => kinds.has(k)), 'game events are sent for notes, codes, the croissant and escapes: ' + [...kinds].join(' '));

  // the end of the round: score, secrets revealed, replay
  const end = clueKeeper.end;
  ok(end.reveal && end.reveal.truth === dbg.truth && end.reveal.code === dbg.code, 'the end reveals the right ' + R.noun + ' and the door code');
  ok(end.reveal.clues.length >= 1 && end.reveal.noteSyms.join('') === dbg.noteSyms.join(''), 'the end reveals the clues and the note symbols');
  const rp = end.replay;
  ok(rp && rp.frames.length >= 4 && rp.frames.every(f => f.r.length === 2 && f.g.length === 3), 'the replay has ' + (rp && rp.frames.length) + ' frames with both runners and the cat');
  ok(rp.frames.every(f => f.gs && f.gs.length === 1 && f.gs[0][0] === f.g[0]), 'replay frames list every cat');
  ok(rp.frames.every((f, i) => i === 0 || f.t >= rp.frames[i - 1].t), 'replay frames are in time order');
  ok(rp.events.length === clueKeeper.evs.length, 'the replay holds every event of the round');
  ok(rp.runners.length === 2 && rp.runners[0].name, 'the replay knows the runners');
  const sc = end.score;
  ok(sc && sc.pts >= 15 + 20 + 30 + 100 - 5 && sc.stars >= 1, 'a won round scores points (' + sc.pts + ') and stars (' + sc.stars + ')');
  ok(sc.parts.some(p => p.pts < 0), 'the wrong code costs points');
  ok(end.board.rounds === 1 && end.board.wins === 1 && end.board.total === sc.pts, 'the team scoreboard counts the round');
  ok(clueKeeper.lobby.board.total === sc.pts, 'the lobby carries the scoreboard');
  cs.forEach(c => c.ws.close());
  await sleep(200);
}

// open wrong containers until the alarm ends the round
async function bust(c, room, truth) {
  for (const cup of room.solids.filter(s => s.kind === 'cupboard' && s.id !== truth)) {
    if (c.end) return;
    const sp = standAt(cupCenter(cup));
    c.send({ t: 'tp', x: sp.x, y: sp.y }); await sleep(120);
    c.send({ t: 'interact' }); await sleep(150);
  }
  await sleep(200);
  // the alarm cools down a little between containers: a wrong door code finishes the job
  if (!c.end) {
    const sp = standAtKeypad();
    c.send({ t: 'tp', x: sp.x, y: sp.y }); await sleep(120);
    c.send({ t: 'code', code: '000' }); await sleep(100);
    c.send({ t: 'code', code: c.start.debug.code === '111' ? '222' : '111' }); await sleep(300);
  }
}

// Joining while a round runs: you watch it, then you play from the next one. Plus scores over rounds and reactions.
// The "who is who" intro: nothing moves and the clock stands still until it is over
async function introFlow() {
  console.log('\n--- the who-is-who intro ---');
  const RULES = require('../public/rules.js');
  const cs = [];
  for (let i = 0; i < 3; i++) { const c = client('I' + i); cs.push(c); await c.joined(); }
  cs[0].send({ t: 'start' }); await waitFor(() => cs.every(c => c.start)); // not inGame(): that waits for the first state
  const tm = RULES.introTiming(3);
  ok(cs.every(c => c.start.intro > tm.total - 0.5 && c.start.intro <= tm.total), 'everyone is told how long the intro lasts (' + cs[0].start.intro + ' s)');
  ok(cs[0].start.team.length === 3 && cs[0].start.team.every(t => t.isRunner || t.holds.length), 'the start message names everyone and their job');
  const runner = cs.find(c => c.start.role.isRunner);
  runner.send({ t: 'input', dx: 1, dy: 0 }); runner.send({ t: 'interact' });
  await sleep(1000);
  ok(!runner.last, 'no game state while the intro plays: nothing moves');
  await waitFor(() => runner.last && runner.last.rs, (tm.total + 2) * 1000);
  R = runner.start.room;
  const p0 = R.starts[0];
  ok(runner.last.tl > runner.start.timeLimit - 1, 'the clock starts after the intro (' + runner.last.tl + ' of ' + runner.start.timeLimit + ')');
  await sleep(400);
  // the room is random: the start spot may have furniture on its right, so try every direction
  let moved = Math.abs(runner.me().x - p0.x) > 0.3;
  for (const [dx, dy] of [[-1, 0], [0, 1], [0, -1]]) {
    if (moved) break;
    const q = { ...runner.me() };
    runner.send({ t: 'input', dx, dy }); await sleep(400);
    moved = dd(runner.me().x, runner.me().y, q) > 0.3;
  }
  runner.send({ t: 'input', dx: 0, dy: 0 });
  ok(moved, 'after the intro the Runner moves');
  ok(!runner.evs.length && !runner.last.al, 'Space / E during the intro did nothing');
  cs.forEach(c => c.ws.close());
  await sleep(200);
}

async function lateJoin() {
  console.log('\n--- joining mid-round, scores across rounds, reactions ---');
  // one after the other, so L0 is surely the host (joins on separate sockets can overtake each other)
  const a = client('L0'); await a.joined();
  const b = client('L1'); await b.joined(); await waitFor(() => a.lobby.players.length === 2);
  a.send({ t: 'start' }); await waitFor(() => inGame(a) && inGame(b));
  R = a.start.room;
  const late = client('Late');
  await late.ready; await waitFor(() => inGame(late));
  ok(late.start && late.start.role.spectator, 'a player who joins mid-round gets the round as a spectator');
  ok(late.last && late.last.rs, 'the spectator gets the live state');
  const entry = a.lobby.players.find(p => p.id === late.id);
  ok(entry && entry.waiting, 'the lobby marks them as joining next round');
  ok(!a.start.team.some(t => t.id === late.id), 'they are not part of the running round');
  const runner = [a, b].find(c => c.start.role.isRunner);
  await bust(runner, R, a.start.debug.truth);
  ok(a.end && a.end.reason === 'alarm' && !a.end.win, 'too many wrong containers set off the alarm');
  ok(a.end.score.pts === 0 && a.end.board.rounds === 1 && a.end.board.wins === 0, 'a busted round scores 0 and still counts as a round');
  ok(late.end && late.end.replay, 'the late joiner sees the end of the round and the replay too');
  a.send({ t: 'again' }); await waitFor(() => late.starts === 2 && inGame(a));
  ok(late.start.role && !late.start.role.spectator && late.starts === 2, 'the late joiner gets a real role in the next round');
  ok(a.start.team.length === 3, 'the next round has all 3 players');
  ok(!a.lobby.players.find(p => p.id === late.id).waiting, 'they are no longer marked as waiting');
  ok(a.lobby.board.rounds === 1, 'the scoreboard is still there in round 2');

  // reactions
  late.send({ t: 'react', e: '👏' }); await sleep(150);
  ok([a, b, late].every(c => c.reacts.length === 1 && c.reacts[0].e === '👏' && c.reacts[0].name === 'Late'), 'a reaction reaches everybody with the sender\'s name');
  late.send({ t: 'react', e: '🔥' }); await sleep(150);
  ok(a.reacts.length === 1, 'reactions are rate limited');
  await sleep(700);
  late.send({ t: 'react', e: '<b>hi</b>' }); await sleep(150);
  ok(a.reacts.length === 1, 'only the listed reaction emoji are allowed');
  b.send({ t: 'resetScores' }); await sleep(150);
  ok(a.lobby.board.rounds === 1, 'scores cannot be reset while a round runs');
  [a, b, late].forEach(c => c.ws.close());
  await sleep(200);
}

// A Runner loses their connection; the host hands the critter to someone else.
async function swapFlow() {
  console.log('\n--- runner disconnects, host hands over the critter ---');
  const cs = [];
  for (let i = 0; i < 4; i++) { const c = client('S' + i); cs.push(c); await c.joined(); }
  await sleep(150);
  const host = cs[0];
  host.send({ t: 'start' }); await waitFor(() => cs.every(inGame));
  R = host.start.room;
  let runner = cs.find(c => c.start.role.isRunner);
  if (runner === host) { // the host has to stay connected for this test: next round
    await bust(runner, R, host.start.debug.truth);
    host.send({ t: 'again' }); await waitFor(() => cs.every(c => c.starts === 2 && inGame(c)));
    R = host.start.room;
    runner = cs.find(c => c.start.role.isRunner);
  }
  const taker = cs.find(c => c !== host && c !== runner);
  const takerRole = taker.start.role.advisors.map(a => a.type).join();
  const spot = standAt(cupCenter(R.solids.find(s => s.kind === 'cupboard' && s.id !== host.start.debug.truth)));
  runner.send({ t: 'tp', x: spot.x, y: spot.y }); await sleep(200);
  const pos = { ...runner.me() };
  runner.ws.close(); await waitFor(() => host.last.rs[0].c === 0);
  ok(host.last.rs[0].c === 0, 'the state shows the Runner is disconnected');
  ok(host.last.dl > 0 && host.last.dl <= R.dropSeconds, 'and how long until the round is called off (' + host.last.dl + 's)');
  ok(host.toasts.some(t => t.includes('lost their connection')), 'everybody is told the Runner dropped');
  taker.send({ t: 'swap', runner: 0, to: taker.id }); await sleep(200);
  ok(!taker.start.role.isRunner, 'only the host can hand over the critter');
  host.send({ t: 'swap', runner: 0, to: runner.id }); await sleep(200);
  ok(host.last.rs[0].c === 0, 'the critter cannot be handed back to the missing player');
  const startsBefore = taker.starts;
  host.send({ t: 'swap', runner: 0, to: taker.id }); await waitFor(() => taker.starts === startsBefore + 1);
  ok(taker.start.role.isRunner && taker.start.role.runnerIndex === 0 && taker.starts === startsBefore + 1, 'the chosen player becomes the Runner');
  ok(Math.abs(taker.me().x - pos.x) < 0.01 && Math.abs(taker.me().y - pos.y) < 0.01, 'they take over at the same spot');
  await waitFor(() => host.roster);
  ok(host.roster && host.roster.runners[0].id === taker.id, 'everybody else gets the new runner names');
  await waitFor(() => host.last.rs[0].c === 1 && host.last.dl === null);
  ok(host.last.rs[0].c === 1 && host.last.dl === null, 'the round goes on');
  let moved = false;
  for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
    const before = { ...taker.me() };
    taker.send({ t: 'input', dx, dy }); await sleep(250); taker.send({ t: 'input', dx: 0, dy: 0 }); await sleep(100);
    if (Math.hypot(taker.me().x - before.x, taker.me().y - before.y) > 0.1) { moved = true; break; }
  }
  ok(moved, 'the new Runner can move');
  const back = client(runner.name); // the missing player comes back
  await back.ready; await waitFor(() => inGame(back));
  ok(back.start && !back.start.role.isRunner && back.start.role.advisors.map(a => a.type).join() === takerRole, 'the returning player gets the job of the one who took over (' + takerRole + ')');
  ok(!cs.some(c => c.end), 'nobody lost the round because of the disconnect');
  [...cs, back].forEach(c => { try { c.ws.close(); } catch (e) {} });
  await sleep(200);
}

// ----- Two-rooms mode -----
const Two = require('../rooms/two.js');
const { solveClues } = require('../clues.js');
const halfOf = (x) => R.halves.findIndex(h => x >= h.x0 && x < h.x1 + 1);
// next to the middle door, on the side of room i
const doorSide = i => ({ x: R.halves[i].x0 > R.middle ? R.middle + 1.5 : R.middle - 0.5, y: R.door.y });
async function startTwo(n, label, withMafia) {
  const cs = [];
  for (let i = 0; i < n; i++) { const c = client(label + i); cs.push(c); await c.joined(); }
  if (withMafia) { cs[0].send({ t: 'setMafia', on: true }); await waitFor(() => cs.every(c => c.lobby && c.lobby.mafia === true)); }
  cs[0].send({ t: 'mode', mode: 'two' });
  await waitFor(() => cs.every(c => c.lobby && c.lobby.mode === 'two'));
  cs[0].send({ t: 'start' });
  await waitFor(() => cs.every(inGame));
  R = cs[0].start.room;
  const A = cs.find(c => c.start.role.isRunner && c.idx() === 0);
  const B = cs.find(c => c.start.role.isRunner && c.idx() === 1);
  const tp = async (c, x, y) => { c.send({ t: 'tp', x, y }); await sleep(150); };
  const use = async (c) => { c.send({ t: 'interact' }); await sleep(200); };
  return { cs, A, B, tp, use };
}
const walk = async (c, dx, dy, ms) => { c.send({ t: 'input', dx, dy }); await sleep(ms); c.send({ t: 'input', dx: 0, dy: 0 }); await sleep(100); };

async function twoRoomFlow() {
  console.log('\n--- two rooms: 6 players, the whole round ---');
  const { cs, A, B, tp, use } = await startTwo(6, 'T');
  const st = cs[0].start;
  ok(cs.every(c => c.lobby.mode === 'two'), 'everyone sees that the host picked Two rooms');
  ok(st.mode === 'two' && st.part === 1 && R.W === 23 && R.twoRoom, 'Part 1 is a 23 x 10 two-room map: ' + R.title + ' / ' + R.layoutName);
  ok(st.timeLimit === 300, 'one 5:00 timer for the whole round');
  ok(cs.filter(c => c.start.role.isRunner).length === 2 && A && B, 'exactly 2 Runners');
  ok(halfOf(A.me().x) === 0 && halfOf(B.me().x) === 1, 'Runner A starts in the exit room, Runner B in the back room');
  ok(A.last.cats.length === 2 && halfOf(A.last.cats[0].x) === 0 && halfOf(A.last.cats[1].x) === 1, 'one cat in each room');
  const keys = st.debug.keys;
  const sets = cs.flatMap(c => (c.start.role.advisors || []).filter(a => a.type === 'clue').flatMap(a => a.keySets || []));
  const doorSet = sets.find(x => x.key === 'door'), exitSet = sets.find(x => x.key === 'exit');
  ok(doorSet && doorSet.room === 'exit' && exitSet && exitSet.room === 'back', 'the Clue Keepers hold clues for both keys');
  ok(doorSet && JSON.stringify(solveClues(Two.halfRoom(R, 0), doorSet.statements)) === JSON.stringify([keys.door]), 'the exit-room clues point to the middle-door key');
  ok(exitSet && JSON.stringify(solveClues(Two.halfRoom(R, 1), exitSet.statements)) === JSON.stringify([keys.exit]), 'the back-room clues point to the exit key');
  ok(!JSON.stringify(st.team).match(/statements|"digit"/), 'the team board leaks no clues');
  const maps1 = cs.flatMap(c => (c.start.role.advisors || []).filter(a => a.type === 'map'));
  ok(maps1.length === 2 && maps1.some(a => a.half === 0) && maps1.some(a => a.half === 1), 'Part 1: one Mapper for each room');
  ok(cs.filter(c => (c.start.role.advisors || []).some(a => a.type === 'clue')).length === 2, '6 players: 2 Clue Keepers');

  // B opens a wrong container in the back room first: alarm, and only the back-room cat hears it
  const wrongB = R.solids.find(s => s.kind === 'cupboard' && s.half === 1 && s.id !== keys.exit);
  let sp = standAt(cupCenter(wrongB)); await tp(B, sp.x, sp.y); await use(B);
  ok(B.last.al >= R.wrongPenalty - 1, 'a wrong container costs alarm in Part 1 too');
  // the keys
  sp = standAt(cupCenter(R.solids.find(s => s.id === keys.door))); await tp(A, sp.x, sp.y); await use(A);
  ok(A.last.kd === 0 && A.evs.some(e => e.k === 'key' && e.key === 'door'), 'Runner A finds the middle-door key');
  sp = standAt(cupCenter(R.solids.find(s => s.id === keys.exit))); await tp(B, sp.x, sp.y); await use(B);
  ok(B.last.ke === 1 && B.evs.some(e => e.k === 'key' && e.key === 'exit'), 'Runner B finds the exit key');
  // A opens the middle door, B comes through
  let ds = doorSide(0); await tp(A, ds.x, ds.y); await use(A);
  ok(A.last.dop === 1 && A.last.kd === -1 && A.evs.some(e => e.k === 'mdoor'), 'Runner A opens the middle door with the key');
  ds = doorSide(1); await tp(B, ds.x, ds.y);
  const dirToA = R.halves[0].x0 > R.middle ? 1 : -1;
  await walk(B, dirToA, 0, 900);
  ok(halfOf(B.me().x) === 0, 'Runner B walks through the open middle door');
  // B unlocks the exit with the key
  const pad = standAtKeypad(); await tp(B, pad.x, pad.y); await use(B);
  ok(B.last.ul === 1 && B.last.ke === -1, 'Runner B unlocks the exit with the key');
  const alBefore = B.last.al;
  const mat = { x: R.exit.x + R.exit.w / 2, y: R.exit.y + R.exit.h / 2 };
  await tp(A, mat.x, mat.y); await sleep(200);
  ok(A.me().o === 1 && cs.every(c => c.starts === 1), 'Runner A steps out; Part 1 is not over until both are out');
  await tp(B, mat.x, mat.y);
  await waitFor(() => cs.every(c => c.starts === 2 && c.last && c.last.rs && c.last.rs.every(r => !r.o)));

  // ----- Part 2: a Classic room -----
  const st2 = cs[0].start;
  ok(cs.every(c => c.starts === 2 && c.start.part === 2), 'both out: everyone gets Part 2');
  R = st2.room;
  ok(R.W === 16 && !R.twoRoom && R.notes.length === 3, 'Part 2 is a Classic room: ' + R.title + ' / ' + R.layoutName);
  ok(st2.tl < 300 && st2.tl > 200 && st2.timeLimit === 300, 'the timer keeps running (' + st2.tl + ' s left)');
  ok(st2.al > 0 && st2.al <= alBefore + 0.01, 'the alarm carries over (' + alBefore + ' -> ' + st2.al + ')');
  ok(A.start.role.runnerIndex === 0 && B.start.role.runnerIndex === 1 && cs.every(c => c.start.role.isRunner === (c === A || c === B)), 'nobody changes job between the parts');
  ok(cs[0].last.cats.length === 1, 'one cat in Part 2');
  const keeper = cs.find(c => (c.start.role.advisors || []).some(a => a.type === 'clue'));
  ok(keeper.start.role.advisors.find(a => a.type === 'clue').statements.length >= 1 && keeper.start.role.advisors.find(a => a.type === 'clue').decoder.length >= 3, 'in Part 2 the Clue Keeper gets croissant clues and the decoder card');
  const maps2 = cs.flatMap(c => (c.start.role.advisors || []).filter(a => a.type === 'map'));
  ok(maps2.length === 2 && maps2.every(a => a.half == null), 'Part 2: both Mappers see the whole café');
  const dbg = st2.debug;
  for (let i = 0; i < 3; i++) { await tp(A, R.notes[i].x, R.notes[i].y); await use(A); }
  const pad2 = standAtKeypad(); await tp(A, pad2.x, pad2.y); await use(A);
  A.send({ t: 'code', code: dbg.code }); await sleep(200);
  ok(A.last.ul === 1, 'Part 2: the door code works');
  sp = standAt(cupCenter(R.solids.find(s => s.id === dbg.truth))); await tp(B, sp.x, sp.y); await use(B);
  ok(B.last.cro === 1 && B.last.car === 1, 'Part 2: Runner B carries the croissant');
  const mat2 = { x: R.exit.x + R.exit.w / 2, y: R.exit.y + R.exit.h / 2 };
  await tp(B, mat2.x, mat2.y);
  // a won café leads into Part 3, the Snake Pit
  await waitFor(() => cs.every(c => c.starts === 3 && c.last && c.last.part === 3));
  ok(cs.every(c => c.start.part === 3 && c.start.room.snakePit && c.start.role.isRunner), 'the croissant got out: everyone goes into Part 3 as a critter');
  ok(!cs.some(c => c.end), 'the round is not over yet');
  ok(cs[0].lobby.board.rounds === 1 && cs[0].lobby.board.wins === 1, 'the team score is already counted as a win');
  R = cs[0].start.room;
  const first = cs.find(c => c.idx() === 0);
  await grabCrumbs(first, 3); await toHole(first);
  await waitFor(() => cs.every(c => c.end), 20000);
  const end = cs[0].end;
  ok(end && end.win, 'the round is won when the croissant gets out of Part 2');
  const labels = (end.score.parts || []).map(x => x.label).join(' | ');
  ok(/key/.test(labels) && /Middle door/.test(labels) && /two rooms/.test(labels) && /croissant got out/.test(labels), 'one score for both parts: ' + labels);
  ok(end.replay.parts && end.replay.parts.length === 2 && end.replay.parts[0].room.twoRoom && end.replay.parts[1].t0 > 0, 'one replay with both parts (Part 3 is not in it)');
  ok(!end.replay.events.some(e => ['crumb', 'safe', 'caught'].includes(e.k)), 'no Snake Pit events in the replay');
  ok(end.replay.frames.some(f => f.gs.length === 2) && end.replay.frames.some(f => f.gs.length === 1), 'the replay has two cats in Part 1 and one in Part 2');
  ok(end.reveal.keys && end.reveal.keys.door && end.reveal.keys.exit, 'the end reveals where the keys were');
  ok(end.snake && end.snake.order.length === 1 && end.snake.order[0].id === first.id && end.snake.left.length === 5, 'and the snake result: 1 escaped, 5 left behind');
  cs.forEach(c => c.ws.close());
  await sleep(200);
}

// Part 3 starts: everyone of the round is a critter, a late joiner watches, a reload gets Part 3 back
async function snakeStart() {
  console.log('\n--- the Snake Pit: Part 3 starts ---');
  const { cs } = await startTwo(5, 'S');
  const late = client('Slate'); await late.joined(); await waitFor(() => late.start);
  ok(late.start.role.spectator, 'someone who joins during the round watches');
  const s0 = cs.map(c => c.starts);
  cs[0].send({ t: 'part3' });
  await waitFor(() => cs.every((c, i) => c.starts === s0[i] + 1) && cs.every(c => c.last && c.last.part === 3));
  const st = cs[0].start;
  ok(cs.every(c => c.start.part === 3 && c.start.room.snakePit), 'everyone gets Part 3 in the Snake Pit');
  ok(st.runners.length === 5 && cs.every(c => c.start.role.isRunner) && JSON.stringify(cs.map(c => c.idx()).sort()) === '[0,1,2,3,4]', 'all 5 players are critters, indexes 0-4');
  await waitFor(() => late.start.part === 3);
  ok(late.start.role.spectator, 'the late joiner still only watches Part 3');
  const s = cs[0].last;
  ok(s.sn.length === 6 && s.cr.length === 5 && s.tl > 88 && s.tl <= 90 && s.need === 3, 'the first state: a snake of 6, 5 crumbs, 90 s, 3 crumbs needed (' + s.sn.length + ', ' + s.cr.length + ', ' + s.tl + ')');
  ok(s.rs.length === 5 && s.rs.every(r => r.st === 0 && r.k === 0), 'every critter is inside with no crumbs');
  ok(cs[0].lobby.board.rounds === 1 && cs[0].lobby.board.wins === 1 && !cs.some(c => c.end), 'the team result is counted as a win, the round goes on');
  const back = cs[2], idx = back.idx();
  back.ws.close(); await sleep(300);
  const again = client(back.name); await again.joined(); await waitFor(() => again.start && again.start.part === 3);
  ok(again.start.role.runnerIndex === idx, 'a reload during Part 3 gets Part 3 back with the same critter');
  cs.concat([late, again]).forEach(c => { try { c.ws.close(); } catch (e) {} });
  await sleep(200);
}

// Part 3 helpers: grab crumbs far from the snake's head, then step next to the left mouse hole
const tpTo = async (c, x, y) => { c.send({ t: 'tp', x, y }); await sleep(180); };
async function grabCrumbs(c, n) {
  for (let i = 0; i < n; i++) {
    const s = c.last, hd = { x: s.sn[0][0], y: s.sn[0][1] };
    const cr = s.cr.slice().sort((a, b) => dd(b[0], b[1], hd) - dd(a[0], a[1], hd))[0];
    const k0 = s.rs[c.idx()].k;
    await tpTo(c, cr[0], cr[1]);
    await waitFor(() => c.last.rs[c.idx()].k > k0, 2000).catch(() => {});
  }
}
const toHole = async c => { await tpTo(c, 1.5, R.H / 2); await sleep(150); };
async function intoPart3(n, label) {
  const t = await startTwo(n, label);
  const s0 = t.cs.map(c => c.starts);
  t.cs[0].send({ t: 'part3' });
  await waitFor(() => t.cs.every((c, i) => c.starts === s0[i] + 1 && c.last && c.last.part === 3));
  R = t.cs[0].start.room;
  return t.cs;
}

// Part 3: crumbs, an escape, a catch, the timer, the result and the tally
async function snakeFlow() {
  console.log('\n--- the Snake Pit: crumbs, escapes, catches ---');
  const cs = await intoPart3(5, 'F');
  const A = cs.find(c => c.idx() === 0), B = cs.find(c => c.idx() === 1);
  const evs0 = A.evs.length, pads0 = A.keypad.length;
  A.send({ t: 'interact' }); A.send({ t: 'code', code: '123' }); await sleep(250);
  ok(A.keypad.length === pads0 && A.evs.length === evs0, 'Space / E and door codes do nothing in Part 3');
  const others0 = A.last.rs.map((r, i) => i === 0 ? 0 : r.k);
  await grabCrumbs(A, 3);
  ok(A.last.rs[0].k === 3, 'a critter picks up 3 crumbs by walking over them');
  ok(A.last.rs.every((r, i) => i === 0 || r.k === others0[i]), "A's crumbs count for nobody else");
  ok(A.last.cr.length === 5, 'every crumb picked up is replaced');
  ok(A.evs.filter(e => e.k === 'crumb' && e.i === 0).length === 3, 'a crumb event for every pickup');
  await toHole(A);
  ok(A.last.rs[0].st === 1 && A.last.rs[0].pl === 1, 'with 3 crumbs at a mouse hole: escaped, 1st');
  ok(A.evs.some(e => e.k === 'safe' && e.i === 0 && e.pl === 1), 'the escape is an event with the place');
  ok(cs.every(c => c.toasts.some(t => t.includes('escaped'))), 'everybody is told');
  cs[0].send({ t: 'see', on: true });
  for (let i = 0; i < 15 && B.last.rs[1].st === 0; i++) await tpTo(B, B.last.sn[0][0], B.last.sn[0][1]);
  cs[0].send({ t: 'see', on: false });
  ok(B.last.rs[1].st === 2 && B.evs.some(e => e.k === 'caught' && e.i === 1), 'touching the snake: caught');
  await waitFor(() => cs.every(c => c.end), 20000);
  const end = cs[0].end;
  ok(end.win && end.snake, 'the round ends with the team win and the snake result');
  ok(end.snake.order.length === 1 && end.snake.order[0].id === A.id, 'the escape order: ' + end.snake.order.map(o => o.name).join(', '));
  const why = Object.fromEntries(end.snake.left.map(l => [l.id, l.why]));
  ok(end.snake.left.length === 4 && why[B.id] === 'caught' && Object.keys(why).filter(id => id !== B.id).every(id => why[id] === 'time'), 'left behind: B caught, the rest ran out of time');
  await waitFor(() => cs[0].lobby.board.snake && cs[0].lobby.board.snake[A.id]);
  const tb = cs[0].lobby.board.snake;
  ok(tb[A.id].escapes === 1 && tb[A.id].played === 1 && cs.filter(c => c !== A).every(c => tb[c.id].escapes === 0 && tb[c.id].played === 1), 'the tally: A 1/1, everyone else 0/1');
  cs.forEach(c => c.ws.close());
  await sleep(200);
}

// Part 3: a dropped player has a few seconds to come back
async function snakeDrop() {
  console.log('\n--- the Snake Pit: a dropped player ---');
  const cs = await intoPart3(5, 'D');
  const X = cs.find(c => c.idx() === 1), W = cs.find(c => c.idx() === 0);
  await grabCrumbs(X, 1);
  X.ws.close(); await sleep(1000);
  ok(W.last.rs[1].st === 0 && W.last.rs[1].c === 0, 'a dropped critter is still inside for a moment');
  ok(!W.toasts.some(t => t.includes('hand their critter')) && W.toasts.some(t => t.includes('10 s')), 'the toast says "back within 10 s", no hand-over: ' + W.toasts.slice(-1));
  const X2 = client(X.name); await X2.joined(); await waitFor(() => X2.last && X2.last.part === 3);
  ok(X2.start.role.runnerIndex === 1 && X2.last.rs[1].st === 0 && X2.last.rs[1].k === 1, 'back in time: same critter, crumbs kept');
  X2.ws.close();
  await waitFor(() => W.last.rs[1].st === 2, 6000).catch(() => {});
  ok(W.last.rs[1].st === 2, 'not back after the grace time: left behind');
  // W escapes, drops and comes back: nobody is told "W is back!" (their critter is done)
  const O = cs.find(c => c.idx() === 2);
  await grabCrumbs(W, 3); await toHole(W);
  await waitFor(() => O.last.rs[0].st === 1);
  W.ws.close(); await sleep(400);
  const W2 = client(W.name); await W2.joined(); await waitFor(() => W2.last && W2.last.part === 3);
  await sleep(300);
  ok(!O.toasts.some(t => t.includes(W.name + ' is back')), 'no "is back!" for a critter that is already safe');
  await waitFor(() => W2.end, 20000);
  ok(W2.end.snake.left.some(l => l.id === X.id && l.why === 'left'), 'and the result says they left');
  W2.ws.close();
  cs.forEach(c => { try { c.ws.close(); } catch (e) {} });
  await sleep(200);
}

// Part 3 with only one player still connected
async function snakeSolo() {
  console.log('\n--- the Snake Pit: only one player left ---');
  const { cs } = await startTwo(5, 'O');
  for (const c of cs.slice(1)) c.ws.close();
  await sleep(400);
  const s0 = cs[0].starts;
  cs[0].send({ t: 'part3' });
  await waitFor(() => cs[0].starts === s0 + 1 && cs[0].last && cs[0].last.part === 3);
  R = cs[0].start.room;
  ok(cs[0].start.runners.length === 5, 'everyone who played the round gets a critter, even if offline at the win');
  const B = client(cs[1].name); await B.joined(); await waitFor(() => B.last && B.last.part === 3);
  ok(B.start.role.isRunner && B.last.rs[B.idx()].st === 0, 'back in time: they play their critter');
  B.ws.close();
  await grabCrumbs(cs[0], 3); await toHole(cs[0]);
  await waitFor(() => cs[0].end, 8000).catch(() => {});
  ok(cs[0].end && cs[0].end.snake.order.length === 1 && cs[0].end.snake.left.filter(l => l.why === 'left').length === 4, 'the others are left behind after the grace time and the round ends');
  cs[0].ws.close(); await sleep(200);
}

async function twoRoomRules() {
  console.log('\n--- two rooms: the middle door and the cats ---');
  const { cs, A, B, tp, use } = await startTwo(5, 'U');
  const roles = cs.map(c => c.start.role);
  ok(roles.filter(r => r.isRunner).length === 2 && roles.filter(r => r.advisors.some(a => a.type === 'clue')).length === 1, '5 players: 2 Runners and 1 Clue Keeper');
  const halves = roles.flatMap(r => r.advisors.filter(a => a.type === 'map').map(a => a.half)).sort();
  ok(JSON.stringify(halves) === '[0,1]', '5 players: an exit-room Mapper and a back-room Mapper');
  ok(cs[0].start.team.filter(t => t.holds.some(h => h.type === 'map')).map(t => t.holds.find(h => h.type === 'map').half).sort().join() === '0,1', 'the team board says which room each Mapper has');
  const keys = cs[0].start.debug.keys;
  const towardDoor = i => (R.halves[i].x0 > R.middle ? -1 : 1);
  let ds = doorSide(1); await tp(B, ds.x, ds.y);
  await walk(B, towardDoor(1), 0, 600);
  ok(halfOf(B.me().x) === 1, 'the closed middle door stops Runner B');
  ds = doorSide(0); await tp(A, ds.x, ds.y);
  await walk(A, towardDoor(0), 0, 600);
  ok(halfOf(A.me().x) === 0, 'the closed middle door stops Runner A');
  // A wrong container in the back room: only that room's cat hears it
  const wrongB = R.solids.find(s => s.kind === 'cupboard' && s.half === 1 && s.id !== keys.exit);
  let sp = standAt(cupCenter(wrongB)); await tp(B, sp.x, sp.y); await use(B);
  ok(B.last.cats[1].a === 1 && B.last.cats[0].a === 0, 'a noise alerts only the cat of that room');
  ok([2, 3].includes(B.last.cats[1].m) && ![2, 3].includes(B.last.cats[0].m), 'only that cat goes to look');
  // open the door
  sp = standAt(cupCenter(R.solids.find(s => s.id === keys.door))); await tp(A, sp.x, sp.y); await use(A);
  ds = doorSide(0); await tp(A, ds.x, ds.y);
  ok(A.last.kd === 0, 'Runner A holds the middle-door key');
  await use(A);
  ok(A.last.dop === 1, 'the middle door is open');
  await walk(A, towardDoor(0), 0, 1000);
  ok(halfOf(A.me().x) === 0, 'Runner A can never go through the middle door');
  const a0 = { ...A.me() };
  await tp(A, R.door.x, R.door.y);
  ok(Math.abs(A.me().x - a0.x) < 0.01, 'Runner A cannot even stand in the doorway');
  await tp(B, R.door.x, R.door.y);
  ok(Math.abs(B.me().x - R.door.x) < 0.01, 'Runner B can stand in the open doorway');
  await walk(B, towardDoor(1), 0, 500);
  ok(halfOf(B.me().x) === 0, 'and step into the exit room');
  await walk(B, -towardDoor(1), 0, 900);
  ok(halfOf(B.me().x) === 1, 'and go back to the back room');
  ok(cs.every(c => !c.end), 'the round goes on');
  cs.forEach(c => c.ws.close());
  await sleep(200);
}

// Two rooms: a room Mapper leaves, so the other Mapper gets that room too
async function mapperLeaves() {
  console.log('\n--- two rooms: a Mapper leaves ---');
  const { cs } = await startTwo(5, 'M');
  const mapOf = c => (c.start.role.advisors || []).filter(a => a.type === 'map');
  const mappers = cs.filter(c => mapOf(c).length);
  const leaver = mappers.find(c => mapOf(c)[0].half === 1), want = mappers.find(c => c !== leaver);
  const before = want.starts;
  leaver.ws.close();
  await waitFor(() => want.starts > before, (R.clueHandover + 3) * 1000);
  ok(mapOf(want).map(a => a.half).sort().join() === '0,1', 'the other Mapper now sees both rooms');
  ok(cs.some(c => c !== leaver && c.toasts.some(t => t.includes('the map of the back room'))), 'everybody is told who has the map now');
  cs.forEach(c => { try { c.ws.close(); } catch (e) {} });
  await sleep(200);
}

async function twoRoomFallback() {
  console.log('\n--- two rooms needs 5 players ---');
  const cs = [];
  for (let i = 0; i < 4; i++) { const c = client('V' + i); cs.push(c); await c.joined(); }
  cs[0].send({ t: 'mode', mode: 'two' });
  await waitFor(() => cs[1].lobby && cs[1].lobby.mode === 'two');
  cs[0].send({ t: 'start' });
  await waitFor(() => cs.every(inGame));
  ok(cs[0].start.mode === 'classic' && !cs[0].start.room.twoRoom, 'with 4 players the round is Classic');
  ok(cs.some(c => c.toasts.some(t => t.includes('needs 5 players'))), 'and everyone is told why');
  cs[1].send({ t: 'mode', mode: 'classic' }); await sleep(200);
  ok(cs[0].lobby.mode === 'two', 'only the host can change the mode');
  // wait for the round to be ended by the host leaving is not needed: the server is restarted per test
  cs.forEach(c => c.ws.close());
  await sleep(200);
}

// Two rooms, Part 1 played the short way: both keys, the middle door, the exit key, both Runners out
async function playPart1(cs, A, B, tp, use) {
  const keys = cs[0].start.debug.keys;
  let sp = standAt(cupCenter(R.solids.find(s => s.id === keys.door))); await tp(A, sp.x, sp.y); await use(A);
  sp = standAt(cupCenter(R.solids.find(s => s.id === keys.exit))); await tp(B, sp.x, sp.y); await use(B);
  let ds = doorSide(0); await tp(A, ds.x, ds.y); await use(A);
  ds = doorSide(1); await tp(B, ds.x, ds.y);
  await walk(B, R.halves[0].x0 > R.middle ? 1 : -1, 0, 900);
  const pad = standAtKeypad(); await tp(B, pad.x, pad.y); await use(B);
  const mat = { x: R.exit.x + R.exit.w / 2, y: R.exit.y + R.exit.h / 2 };
  await tp(A, mat.x, mat.y); await sleep(200);
  await tp(B, mat.x, mat.y);
  await waitFor(() => cs.every(c => c.starts === 2 && (c.start.intro > 0 || (c.last && c.last.rs && c.last.rs.every(r => !r.o)))));
}

// Two rooms + Mafia: Part 1 as always, Part 2 is a fresh mafia deal
async function mafiaTwo() {
  console.log('\n--- two rooms + mafia: the Part 2 re-deal ---');
  const { cs, A, B, tp, use } = await startTwo(7, 'W', true);
  ok(cs.every(c => !c.start.mafia && !c.secret && !(c.start.debug && c.start.debug.mafia)), 'Part 1 has no mafia');
  const tl1 = cs[0].start.timeLimit;
  await playPart1(cs, A, B, tp, use);
  const st2 = cs[0].start;
  await waitFor(() => cs.every(c => c.secret));
  ok(cs.every(c => c.start.part === 2 && c.start.mafia === 1), 'Part 2 start has mafia: 1');
  const runners = cs.filter(c => c.start.role.isRunner);
  ok(runners.length === 5 && new Set(runners.map(c => c.idx())).size === 5, 'Part 2 has 5 Runners');
  const roles = c => (c.start.role.advisors || []).map(a => a.type);
  ok(cs.filter(c => roles(c).includes('map')).length === 1 && cs.filter(c => roles(c).includes('clue')).length === 1, '1 Mapper and 1 Clue Keeper');
  const dbg = st2.debug.mafia;
  ok(dbg.villains.length === 2, '2 villains with 7 players');
  const vs = cs.filter(c => dbg.villains.includes(c.id));
  ok(vs.every(v => v.secret.side === 'villain' && v.secret.partners.length === 1 && dbg.villains.includes(v.secret.partners[0].id) && v.secret.partners[0].id !== v.id), 'each villain knows the other one');
  ok(cs.filter(c => !dbg.villains.includes(c.id)).every(c => c.secret.side === 'crew' && c.secret.partners.length === 0), 'the rest are crew');
  ok(runners.every(c => c.secret.fact && c.secret.fact.text === dbg.facts[c.id].text), 'every Runner holds a fresh fact');
  ok(cs.every(c => c.start.timeLimit === tl1 + 120), 'timeLimit grew by 120 (' + tl1 + ' -> ' + st2.timeLimit + ')');
  ok(st2.tl > 200 && st2.tl < 300 + 120 && cs[0].last.tl <= st2.tl, 'tl grew by 120 too (' + st2.tl + ' left)');
  ok(cs[0].start.team.every(t => typeof t.isRunner === 'boolean') && cs[0].start.team.filter(t => t.isRunner).length === 5, 'the team board shows the new seats');
  ok(cs[0].last.mf === 1 && cs[0].last.cats.length === 1, 'the state has the mafia fields, one cat');
  ok(cs[0].start.intro === 0, 'no intro without CCH_INTRO');
  // win the café, then Part 3 must run as always
  R = st2.room;
  await waitFor(() => cs[0].last.rs.length === 5);
  ok(runners.every(c => { const p = cs[0].last.rs[c.idx()]; return !R.boxes.some(b => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h); }), 'nobody starts Part 2 inside a hiding box');
  const A2 = runners.find(c => c.idx() === 0), B2 = runners.find(c => c.idx() === 1);
  const pad2 = standAtKeypad(); await tp(A2, pad2.x, pad2.y);
  A2.send({ t: 'code', code: st2.debug.code }); await sleep(200);
  const sp = standAt(cupCenter(R.solids.find(s => s.id === st2.debug.truth))); await tp(B2, sp.x, sp.y); await use(B2);
  const mat = { x: R.exit.x + R.exit.w / 2, y: R.exit.y + R.exit.h / 2 };
  await tp(B2, mat.x, mat.y);
  await waitFor(() => cs.every(c => c.starts === 3 && c.last && c.last.part === 3));
  ok(cs.every(c => c.start.part === 3 && c.start.room.snakePit && !c.start.mafia), 'a won mafia café leads into a plain Part 3');
  const lobbyTally = c => c.all.filter(m => m.t === 'lobby').map(m => Object.keys((m.board && m.board.mafia) || {}).length);
  ok(cs.every(c => lobbyTally(c).length > 0 && lobbyTally(c).every(n => n === 0)), 'during Part 3 no lobby message carries the mafia tally yet (nobody learns the villains early)');
  await waitFor(() => cs.every(c => c.end && c.end.snake), 20000);
  const fe = cs[0].end;
  ok(fe && fe.snake && fe.mafia && fe.mafia.winner === 'crew' && fe.mafia.villains.length === 2 && fe.mafia.points.length === 7, 'the final end message of Two rooms still carries the mafia result');
  ok(Object.keys(fe.board.mafia).length === 7 && Object.values(fe.board.mafia).reduce((a, x) => a + x.crew.won, 0) === 5, 'and the tally has the Part 2 crew wins');
  ok(fe.replay.runners.length === 5 && fe.replay.parts[0].runners && fe.replay.parts[0].runners.map(r => r.id).join() === [A.id, B.id].join(), 'the replay names Part 1\'s two critters for Part 1 and the five of Part 2 for Part 2');
  await waitFor(() => cs.every(c => lobbyTally(c).slice(-1)[0] === 7));
  ok(cs.every(c => lobbyTally(c).slice(-1)[0] === 7), 'once the round is over the lobby shows the tally');
  await sleep(500);
  cs.forEach(c => c.ws.close());
  await sleep(200);
}

// the who-is-who intro comes again for the mafia café of Part 2
async function mafiaTwoIntro() {
  console.log('\n--- two rooms + mafia: the Part 2 intro ---');
  const RULES = require('../public/rules.js');
  const { cs, A, B, tp, use } = await startTwo(7, 'Y', true);
  await playPart1(cs, A, B, tp, use);
  ok(cs.every(c => c.start.part === 2 && c.start.mafia === 1 && c.start.intro > 0 && c.start.intro <= RULES.introTiming(7).total), 'Part 2 intro > 0 (' + cs[0].start.intro + ' s)');
  ok(cs[0].start.team.length === 7, 'the intro names all 7 players');
  cs.forEach(c => c.ws.close());
  await sleep(200);
}

// Two rooms + Mafia, but someone leaves during Part 1: 4 left, no mafia in Part 2
async function mafiaTwoFallback() {
  console.log('\n--- two rooms + mafia: too few left for Part 2 ---');
  const { cs, A, B, tp, use } = await startTwo(5, 'X', true);
  const leaver = cs.find(c => c !== A && c !== B && !(c.start.role.advisors || []).some(a => a.type === 'map' || a.type === 'clue')) || cs.find(c => c !== A && c !== B);
  leaver.ws.close();
  await sleep(300);
  const rest = cs.filter(c => c !== leaver);
  await playPart1(rest, A, B, tp, use);
  ok(rest.every(c => c.start.part === 2 && !c.start.mafia && !c.secret), 'Part 2 has no mafia');
  ok(rest.every(c => c.toasts.includes('😈 Mafia needs 5 players, so this round is without it.')), 'everyone is told why');
  ok(rest[0].last.mf === undefined && rest[0].start.timeLimit === 300, 'plain state and timer as before');
  ok(A.start.role.runnerIndex === 0 && B.start.role.runnerIndex === 1, 'roles as today');
  rest.forEach(c => c.ws.close());
  await sleep(200);
}

// Mafia, Classic: the switch, the deal, the secrets (and that nothing else carries them)
async function startMafia(n, label) {
  const cs = [];
  for (let i = 0; i < n; i++) { const c = client(label + i); cs.push(c); await c.joined(); }
  cs[0].send({ t: 'setMafia', on: true });
  await waitFor(() => cs.every(c => c.lobby && c.lobby.mafia === true));
  cs[0].send({ t: 'start' });
  await waitFor(() => cs.every(inGame) && cs.every(c => c.secret || !c.start.mafia));
  return cs;
}

let trickChecked = false; // the "no trick text is broadcast" check needs a villain Runner: mafiaClassic is run again until one turns up
async function mafiaClassic() {
  console.log('\n--- mafia: classic deal ---');
  const cs = await startMafia(6, 'M');
  ok(cs.every(c => c.lobby.mode === 'classic' && c.lobby.mafia === true), 'every lobby shows mafia: true');
  ok(cs.every(c => c.start.mafia === 1), 'the start message has mafia: 1');
  const roles = c => (c.start.role.advisors || []).map(a => a.type);
  const mapper = cs.filter(c => roles(c).includes('map')), keeper = cs.filter(c => roles(c).includes('clue'));
  const runners = cs.filter(c => c.start.role.isRunner);
  ok(mapper.length === 1 && keeper.length === 1 && runners.length === 4, '1 Mapper, 1 Clue Keeper, 4 Runners');
  ok(runners.every(c => !roles(c).length) && new Set(runners.map(c => c.idx())).size === 4, 'Runners hold no specialist info, indexes 0-3');
  const dbg = cs[0].start.debug.mafia;
  ok(dbg.villains.length === 1, 'exactly 1 villain with 6 players');
  const vid = dbg.villains[0];
  ok(cs.every(c => c.secret && c.secret.side === (c.id === vid ? 'villain' : 'crew')), 'everyone got a secret with their own side');
  const v = cs.find(c => c.id === vid), vRunner = v.start.role.isRunner;
  ok(vRunner ? !!(v.secret.trick && v.secret.trick.text && v.secret.trick.left === 2) : v.secret.trick === null, 'the villain has a trick when they are a Runner: ' + (v.secret.trick && v.secret.trick.text));
  ok(cs.filter(c => c !== v).every(c => c.secret.trick === null && c.secret.partners.length === 0), 'crew have no trick and no partners');
  ok(v.secret.partners.length === 0, 'a lone villain has no partners');
  ok(runners.every(c => c.secret.fact && c.secret.fact.text === dbg.facts[c.id].text), 'every Runner knows their own fact from the deal');
  ok(cs.filter(c => !c.start.role.isRunner).every(c => c.secret.fact === null), 'Mapper and Clue Keeper hold no fact');
  ok(cs.every(c => c.start.timeLimit === 300 + 120), 'timeLimit is 300 + 120 with 4 Runners');
  const k = keeper[0].start.role.advisors[0];
  ok(k.statements.length >= 1 && k.decoder.length === 3, 'the Clue Keeper holds the clues and half of the decoder');
  ok(dbg.facts && runners.every(c => dbg.facts[c.id]), 'debug lists a fact per Runner');
  await sleep(300);
  const pos = runners.map(c => c.last.rs[c.idx()]);
  ok(new Set(pos.map(p => p.x + ',' + p.y)).size === 4, 'the 4 Runners start on 4 distinct spots');
  const st = cs[0].last;
  ok(st.mf === 1 && JSON.stringify(st.nt) === '[null,null,null]' && st.lo === 0 && st.cd === null && Array.isArray(st.lk) && st.lk.length === 0 && st.vote === null, 'state has the mafia fields: ' + JSON.stringify({ mf: st.mf, nt: st.nt, lo: st.lo, cd: st.cd, lk: st.lk, vote: st.vote }));

  console.log('\n--- mafia: no leaks ---');
  // the whole table sees: lobby, start, toasts, events, roster, state. Notes are read here to make something happen.
  const crew = runners.find(c => c.id !== vid);
  const tp = async (c, x, y) => { c.send({ t: 'tp', x, y }); await sleep(150); };
  R = cs[0].start.room;
  const n0 = R.notes[0];
  const spot = standAtNote(n0);
  ok(!!spot, 'a spot next to note 1 exists');
  await tp(crew, spot.x, spot.y); crew.send({ t: 'interact' }); await sleep(300);
  const allOf = c => JSON.stringify(c.all) + JSON.stringify(c.last);
  const text = allOf(crew);
  ok(!/"side":"(crew|villain)"/.test(text) && !/"villains?":\s*(\[\s*)?"id-/.test(text), 'a crew player is never told a villain id or a side');
  ok(!/"(villain|crew)"/.test(JSON.stringify(crew.start.role)), 'the start message role does not carry the side');
  ok(!new RegExp(dbg.villains.map(x => '"villains?"[^}]{0,40}' + x).join('|')).test(text), 'no villain id sits next to "villain"');
  const tricks = Object.values(dbg.tricks).map(t => t.text);
  // a trick exists only when the villain is a Runner (about 2 rounds in 3): then it must not be broadcast
  if (tricks.length) { trickChecked = true; ok(tricks.every(t => t && !text.includes(t)), 'no trick text is broadcast'); }
  const others = runners.filter(c => c !== crew).map(c => dbg.facts[c.id].text).filter(t => t !== dbg.facts[crew.id].text);
  ok(others.every(t => !text.includes(t)), 'no other Runner\'s fact is broadcast');
  ok(!cs.some(c => c.toasts.some(t => /villain|😈/.test(t))), 'no toast names a villain');
  ok(crew.last.nt.every(x => x === null), 'state notes never carry a symbol');
  const live = JSON.stringify([crew.toasts, crew.evs, crew.last.nt]); // (the decoder symbols on the team board are public)
  ok(!cs[0].start.debug.noteSyms.some(sym => live.includes(sym)), 'no note symbol in toasts, events or state after a note was used');
  // every state message a crew client got, not only the last one: no note symbol, no trick text
  const crewStates = cs.filter(c => c.id !== vid).map(c => c.states.join('\n')).join('\n');
  ok(cs[0].states.length > 5, 'states were recorded (' + cs[0].states.length + ')');
  ok(!cs[0].start.debug.noteSyms.some(sym => crewStates.includes(sym)), 'no note symbol in any state a crew client got');
  ok(tricks.every(t => !crewStates.includes(t)), 'no trick text in any state a crew client got');
  cs.forEach(c => c.ws.close());
  await sleep(200);
}
// a free spot next to a sticky note, where that note is what Space / E reaches
function standAtNote(n) {
  for (let dx = -1; dx <= 1; dx += 0.1) for (let dy = -1; dy <= 1; dy += 0.1) {
    const x = n.x + dx, y = n.y + dy;
    if (isBlocked(x, y) || inExit(x, y) || Math.hypot(dx, dy) > 0.8) continue;
    const t = require('../public/rules.js').interactTarget(R, x, y);
    if (t && t.k === 'note' && t.i === R.notes.indexOf(n)) return { x, y };
  }
  return null;
}

// a villain's trigger action, done by anybody
async function doTrick(c, trig, cups, kp) {
  const tp = async (x, y) => { c.send({ t: 'tp', x, y }); await sleep(150); };
  if (trig.k === 'cup') { const s = standAt(cupCenter(cups.find(x => x.id === trig.id))); await tp(s.x, s.y); }
  else if (trig.k === 'note') { const s = standAtNote(R.notes[trig.i]); await tp(s.x, s.y); }
  else if (trig.k === 'pad') await tp(kp.x, kp.y);
  else { const b = R.boxes[trig.i]; await tp(b.x + b.w / 2, b.y + b.h / 2); return; }
  c.send({ t: 'interact' }); await sleep(250);
}

// the blackout starts after the delay, not with the action (CCH_LO_DELAY=1)
let delayChecked = false;
async function mafiaDelay() {
  console.log('\n--- mafia: lights-out delay ---');
  const cs = await startMafia(6, 'D');
  R = cs[0].start.room;
  const dbg = cs[0].start.debug;
  const vid = dbg.mafia.villains[0], v = cs.find(c => c.id === vid);
  if (!v.start.role.isRunner) { cs.forEach(c => c.ws.close()); await sleep(200); return; }
  delayChecked = true;
  const trig = dbg.mafia.tricks[vid].trig, kp = standAtKeypad();
  const cups = R.solids.filter(s => s.kind === 'cupboard');
  const t0 = Date.now();
  await doTrick(v, trig, cups, kp);
  ok(cs[1].last.lo === 0 && !cs[0].evs.some(e => e.k === 'lo') && !cs[0].toasts.includes('💡 The lights went out!'), 'right after the action: no blackout yet');
  await waitFor(() => cs[1].last.lo === 1, 3000);
  const dt = Date.now() - t0;
  ok(cs[1].last.lo === 1 && dt >= 900 && dt < 2500, 'the lights go out after the delay (' + dt + ' ms)');
  ok(cs[0].evs.filter(e => e.k === 'lo').length === 1 && cs[0].toasts.includes('💡 The lights went out!'), 'the lo event and the toast come with it');
  await waitFor(() => v.secret.lit === 1);
  ok(v.secret.lit === 1 && cs.filter(c => c !== v).every(c => c.secret.lit === 0), 'the villain is lit during the blackout');
  cs.forEach(c => c.ws.close());
  await sleep(200);
}

// Mafia: private notes, the crate and keypad limits, lights-out, taking the croissant
let trickActed = false; // the lights-out checks need a villain Runner: mafiaActions is run again until one turns up
async function mafiaActions() {
  console.log('\n--- mafia: café actions ---');
  const cs = await startMafia(6, 'A');
  R = cs[0].start.room;
  const dbg = cs[0].start.debug;
  const vid = dbg.mafia.villains[0];
  const runners = cs.filter(c => c.start.role.isRunner);
  const crew = runners.filter(c => c.id !== vid);
  const [c1, c2, c3] = crew;
  const v = cs.find(c => c.id === vid), vRunner = v.start.role.isRunner;
  const tp = async (c, x, y) => { c.send({ t: 'tp', x, y }); await sleep(150); };
  const press = async c => { c.send({ t: 'interact' }); await sleep(250); };
  const elapsed = c => c.start.timeLimit - c.last.tl;
  const cups = R.solids.filter(s => s.kind === 'cupboard');
  const empty = cups.filter(s => s.id !== dbg.truth);
  const nameOf = c => c.start.runners.find(r => r.id === c.id).name;
  // game time, not wall time: the server's tick is capped at 0.1 s, so under load the café clock lags behind real time
  const gwait = async secs => { const t0 = cs[1].last.tl; await waitFor(() => t0 - cs[1].last.tl >= secs, 30000); };

  // ----- notes: the symbol goes to the reader alone -----
  const spot = standAtNote(R.notes[0]);
  await tp(c1, spot.x, spot.y); await press(c1);
  await waitFor(() => c1.secret.notes[0]);
  ok(c1.secret.notes[0] === dbg.noteSyms[0] && c1.secret.notes[1] === null, 'the reader\'s secret holds the note 1 symbol');
  ok(cs.filter(c => c !== c1).every(c => !c.secret.notes[0]), 'nobody else\'s secret has it');
  ok(cs.every(c => c.last.nt.every(x => x === null)), 'no state carries a note symbol');
  ok(cs.every(c => c.toasts.includes('📝 ' + nameOf(c1) + ' read note 1')), 'everyone gets the toast with the name and the number');
  ok(cs.filter(c => c !== c1).every(c => !dbg.noteSyms.some(sym => c.toasts.join('').includes(sym))), 'the toast carries no symbol');
  const before = c1.toasts.length;
  await press(c1);
  ok(c1.toasts.slice(before).every(t => !/already/i.test(t)), 're-reading a note shows no "already read" toast');

  // ----- crates: one per Runner per café minute -----
  await tp(c1, standAt(cupCenter(empty[0])).x, standAt(cupCenter(empty[0])).y);
  await waitFor(() => elapsed(c1) % 3 < 0.5, 4000); // just after a window starts, so both tries are in the same minute
  c1.send({ t: 'interact' });
  const sb = standAt(cupCenter(empty[1]));
  c1.send({ t: 'tp', x: sb.x, y: sb.y }); c1.send({ t: 'interact' });
  await sleep(400);
  ok(cs[1].last.op[empty[0].id] === 'empty', 'the first wrong crate opens');
  ok(cs[1].last.op[empty[1].id] === undefined, 'a second crate in the same minute stays closed');
  ok(c1.toasts.some(t => /^🐾 You can open another one in 0:0\d$/.test(t)), 'that Runner gets the private toast');
  ok(cs.filter(c => c !== c1).every(c => !c.toasts.some(t => t.startsWith('🐾 You can'))), 'nobody else does');
  await waitFor(() => c1.secret.crateIn === 0, 15000); // CCH_MAFIA_MINUTE=3: the next minute
  await press(c1);
  ok(cs[1].last.op[empty[1].id] === 'empty', 'the next minute the second crate opens');

  // ----- keypad: a wrong code blocks that Runner for 30 s -----
  await gwait(3.3);
  const kp = standAtKeypad(), bad = dbg.code === '000' ? '111' : '000';
  await tp(c1, kp.x, kp.y); await tp(c2, kp.x, kp.y);
  const bads = () => cs[0].evs.filter(e => e.k === 'badcode').length;
  c1.send({ t: 'code', code: bad }); await sleep(300);
  ok(bads() === 1, 'a wrong code is checked');
  await gwait(3.3); // the shared 3 s block is over, the Runner's own 30 s is not
  c1.send({ t: 'code', code: bad }); await sleep(300);
  ok(bads() === 1 && c1.toasts.some(t => /^🔢 The keypad ignores you for \d+ s\.$/.test(t)), 'the same Runner is ignored, with a toast');
  c2.send({ t: 'code', code: bad }); await sleep(300);
  ok(bads() === 2, 'another Runner is checked after the shared block');
  ok(!c2.toasts.some(t => /keypad ignores/.test(t)), 'and is not told off');

  // ----- lights-out -----
  const act = (c, trig) => doTrick(c, trig, cups, kp);
  // (away from the keypad and from every hiding box, so that leaving is a real leaving)
  const aside = async c => {
    for (let x = R.W - 2; x >= 1; x -= 0.5) for (let y = R.H - 2; y >= 1; y -= 0.5) {
      if (isBlocked(x, y) || R.boxes.some(b => x > b.x - 0.5 && x < b.x + b.w + 0.5 && y > b.y - 0.5 && y < b.y + b.h + 0.5)) continue;
      if (dd(x, y, R.keypad) > R.keypadRange + 3 && !R.notes.some(n => dd(x, y, n) <= R.noteRange + 1) && !R.solids.some(s => s.kind === 'cupboard' && dd(x, y, cupCenter(s)) <= R.interactRange)) return tp(c, x, y);
    }
  };
  const los = () => cs[0].evs.filter(e => e.k === 'lo');
  if (vRunner) {
    trickActed = true;
    const trig = dbg.mafia.tricks[vid].trig;
    await gwait(3.3);
    await act(c3, trig); ok(los().length === 0, 'a crew Runner doing the villain\'s trigger action first: no lights-out'); await aside(c3);
    await act(v, trig);
    await waitFor(() => v.secret.lit === 1);
    ok(cs[1].last.lo === 1 && los().length === 1 && los()[0].i === undefined, 'the villain\'s trigger: state lo, one lo event without a runner index');
    ok(v.secret.lit === 1 && cs.filter(c => c !== v).every(c => c.secret.lit === 0), 'only the villain\'s own light stays on');
    ok(cs.every(c => c.toasts.includes('💡 The lights went out!')) && !c1.toasts.some(t => t.startsWith('💡') && t !== '💡 The lights went out!'), 'the toast names nobody');
    await aside(v); await act(v, trig); await sleep(200);
    ok(los().length === 1, 'doing it again at once: no second lights-out (the 4 s wait, not an open crate)');
    await waitFor(() => cs[1].last.lo === 0 && v.secret.lit === 0);
    ok(cs[1].last.lo === 0 && v.secret.lit === 0, 'the lights come back');
    await waitFor(() => v.secret.trick && v.secret.trick.wait === 0); // (the 4 s wait runs on game time)
    await aside(v); await act(v, trig); await waitFor(() => cs[1].last.lo === 1, 3000);
    ok(los().length === 2 && cs[1].last.lo === 1, 'the second use works after the wait (' + trig.k + '), even when someone else opened the crate first');
    await waitFor(() => cs[1].last.lo === 0);
    await aside(v); await gwait(4.3); await act(v, trig); await sleep(200);
    ok(los().length === 2, 'only 2 uses');
  }

  // ----- the croissant -----
  const cs3 = standAt(cupCenter(cups.find(s => s.id === dbg.truth)));
  await tp(c2, cs3.x, cs3.y); await press(c2);
  ok(cs[1].last.car === c2.idx(), 'the opener of the right crate carries the croissant');
  let near = null;
  for (const [ox, oy] of [[0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]]) if (!isBlocked(c2.me().x + ox, c2.me().y + oy)) { near = { x: c2.me().x + ox, y: c2.me().y + oy }; break; }
  await tp(c3, near.x, near.y); await press(c3);
  ok(cs[1].last.car === c3.idx(), 'a Runner next to the carrier takes it with Space / E');
  ok(cs.every(c => c.toasts.includes('🥐 ' + nameOf(c3) + ' took the croissant from ' + nameOf(c2))), 'the toast names both');
  cs.forEach(c => c.ws.close());
  await sleep(200);
}

// ----- Mafia: the lock-up vote, the villain reveal and the tally -----
const freeNear = (x, y) => { for (const [ox, oy] of [[0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]]) if (!isBlocked(x + ox, y + oy)) return { x: x + ox, y: y + oy }; return null; };
const voteOn = c => c.last.vote;
let voteChecked = false; // the locked-villain checks need a villain Runner: mafiaVote is run again until one turns up
async function mafiaVote() {
  console.log('\n--- mafia: lock-up vote ---');
  const cs = await startMafia(6, 'V');
  R = cs[0].start.room;
  const dbg = cs[0].start.debug;
  const vid = dbg.mafia.villains[0];
  const v = cs.find(c => c.id === vid), vRunner = v.start.role.isRunner;
  const crewRun = cs.filter(c => c.start.role.isRunner && c.id !== vid);
  const [c1, c2, c3] = crewRun;
  const rest = cs.filter(c => ![v, c1, c2, c3].includes(c));
  const cups = R.solids.filter(s => s.kind === 'cupboard');
  const tp = async (c, x, y) => { c.send({ t: 'tp', x, y }); await sleep(150); };
  const everyToast = t => cs.every(c => c.toasts.includes(t));
  // c1 carries the croissant
  const sp = standAt(cupCenter(cups.find(s => s.id === dbg.truth)));
  await tp(c1, sp.x, sp.y); c1.send({ t: 'interact' });
  await waitFor(() => cs[0].last.car === c1.idx());
  ok(cs[0].last.car === c1.idx(), 'c1 carries the croissant');

  // ----- vote 1: lock up the villain -----
  c2.send({ t: 'vote', target: vid });
  await waitFor(() => voteOn(cs[0]));
  ok(voteOn(cs[0]) && voteOn(cs[0]).by === c2.id && voteOn(cs[0]).target === vid && voteOn(cs[0]).yes === 1 && voteOn(cs[0]).need === 3, 'a vote is open: by the starter, 1 yes, 3 needed (' + JSON.stringify(voteOn(cs[0])) + ')');
  c3.send({ t: 'vote', target: c1.id }); await sleep(200);
  ok(c3.toasts.includes('A vote is already running.') && voteOn(cs[0]).target === vid, 'one vote at a time (private toast)');
  v.send({ t: 'ballot', yes: true }); await sleep(200);
  ok(voteOn(cs[0]).yes === 1, 'the accused cannot vote');
  c2.send({ t: 'ballot', yes: false }); await sleep(200);
  ok(voteOn(cs[0]).yes === 1 && voteOn(cs[0]).no === 0, 'the starter cannot change their yes');
  c3.send({ t: 'ballot', yes: true }); c1.send({ t: 'ballot', yes: true });
  await waitFor(() => cs[0].last.lk.includes(vid));
  ok(cs[0].last.lk.length === 1 && cs[0].last.lk[0] === vid && voteOn(cs[0]) === null, 'the villain is locked, the vote is over');
  ok(everyToast('🔒 ' + v.name + ' is locked up!'), 'everyone gets the toast');
  if (vRunner) {
    voteChecked = true;
    await sleep(100);
    const p0 = { ...v.me() };
    v.send({ t: 'input', dx: 1, dy: 0 }); await sleep(500); v.send({ t: 'input', dx: 0, dy: 0 }); await sleep(100);
    ok(Math.hypot(v.me().x - p0.x, v.me().y - p0.y) < 0.01, 'the locked villain cannot move');
    const trig = dbg.mafia.tricks[vid].trig, kp = standAtKeypad();
    await doTrick(v, trig, cups, kp);
    ok(!cs[0].evs.some(e => e.k === 'lo') && cs[0].last.lo === 0, 'and their trigger no longer fires');
  }

  // ----- vote 2: a crew Runner, not enough yes -----
  c2.send({ t: 'vote', target: c3.id }); await sleep(250);
  ok(voteOn(cs[0]) === null && c2.toasts.some(t => /^🔒 You can start another vote in \d+ s\.$/.test(t)), 'the same starter within 30 s is refused (private toast)');
  c1.send({ t: 'vote', target: c3.id });
  await waitFor(() => voteOn(cs[0]));
  ok(voteOn(cs[0]).need === 3, 'with the villain locked, 4 vote on a crew Runner: 3 needed');
  c2.send({ t: 'ballot', yes: true }); rest[0].send({ t: 'ballot', yes: false }); rest[1].send({ t: 'ballot', yes: false });
  await waitFor(() => everyToast('🔓 Not enough votes: ' + c3.name + ' stays free.') && voteOn(cs[0]) === null);
  ok(everyToast('🔓 Not enough votes: ' + c3.name + ' stays free.') && voteOn(cs[0]) === null && cs[0].last.lk.length === 1, 'the vote fails, nobody is locked');

  // ----- vote 3: the carrier -----
  c3.send({ t: 'vote', target: c1.id });
  await waitFor(() => voteOn(cs[0]));
  c2.send({ t: 'ballot', yes: true }); rest[0].send({ t: 'ballot', yes: true });
  await waitFor(() => cs[0].last.lk.includes(c1.id));
  ok(cs[0].last.lk.includes(c1.id) && cs[0].last.lk.length === 2, 'the carrier is locked up');
  const at = cs[0].last.cd;
  ok(cs[0].last.car === -1 && at && Math.hypot(at.x - c1.me().x, at.y - c1.me().y) < 0.1, 'the croissant drops at their feet');
  const nearC = freeNear(at.x, at.y);
  await tp(c2, nearC.x, nearC.y); c2.send({ t: 'interact' });
  await waitFor(() => cs[0].last.car === c2.idx());
  ok(cs[0].last.car === c2.idx() && cs[0].last.cd === null, 'another Runner picks it up');
  cs.forEach(c => c.ws.close());
  await sleep(200);
}

// a locked-up Mapper / Clue Keeper loses their screen: it goes to whoever started the vote
async function mafiaLockDesk() {
  console.log('\n--- mafia: a locked-up Mapper or Clue Keeper hands over their screen ---');
  const cs = await startMafia(6, 'D');
  const adv = type => cs.find(c => !c.start.role.isRunner && c.start.role.advisors.some(a => a.type === type));
  const mapper = adv('map'), keeper = adv('clue');
  const runners = cs.filter(c => c.start.role.isRunner);
  const types = c => c.start.role.advisors.map(a => a.type).join(',');
  const lockUp = async (by, target, voters) => {
    by.send({ t: 'vote', target: target.id });
    await waitFor(() => cs[0].last.vote);
    voters.forEach(c => c.send({ t: 'ballot', yes: true }));
    await waitFor(() => cs[0].last.lk.includes(target.id));
  };
  await sleep(200);
  ok(!mapper.start.again, 'a normal start is not marked as a hand-over');

  // 1: the Clue Keeper is locked up by a Runner: the Runner gets the clues, the Clue Keeper sees nothing more
  const r1 = runners[0], s1 = r1.starts, k1 = keeper.starts;
  await lockUp(r1, keeper, cs.filter(c => c !== r1 && c !== keeper));
  await waitFor(() => r1.starts > s1 && keeper.starts > k1);
  ok(types(r1) === 'clue' && r1.start.role.isRunner, 'the Runner who started the vote now holds the clues (' + types(r1) + ')');
  ok(types(keeper) === '' && !keeper.start.role.isRunner, 'the locked Clue Keeper holds nothing more');
  ok(r1.start.again === 1 && keeper.start.again === 1, 'both screens are refreshed as a hand-over');
  await waitFor(() => r1.secret && keeper.secret);
  ok(r1.secret && r1.secret.side && keeper.secret && keeper.secret.locked, 'both get their own secret again');
  const say = '📜 ' + keeper.name + ' is locked up, so ' + r1.name + ' now holds the clues and decoder card.';
  ok(cs.every(c => c.toasts.includes(say)), 'everyone is told who holds the clues now (' + say + ')');
  const t1 = (cs[0].roster || cs[0].start).team.find(t => t.id === r1.id);
  ok(t1 && t1.holds.some(h => h.type === 'clue'), 'the team board shows the Runner holding the clues');

  // 2: the Mapper is locked up by another Runner (the starter can always take it)
  const r2 = runners[1], s2 = r2.starts;
  await sleep(200);
  await lockUp(r2, mapper, cs.filter(c => c !== r2 && c !== mapper && c !== keeper));
  await waitFor(() => r2.starts > s2);
  ok(types(r2) === 'map', 'the second starter now holds the map (' + types(r2) + ')');
  ok(types(mapper) === '', 'the locked Mapper holds nothing more');
  ok(!cs.some(c => !c.start.role.isRunner && c.start.role.advisors.length), 'no advisor screens are left with the locked players');
  await waitFor(() => r2.secret);
  ok(!!r2.secret.side, 'the new map holder keeps their side panel');

  // 3: a locked Runner gives nothing away (they hold no screen)
  const r3 = runners[2], s3 = r3.starts;
  await sleep(200);
  await lockUp(runners[3] || r1, r3, cs.filter(c => c !== r3 && !cs[0].last.lk.includes(c.id)));
  await sleep(300);
  ok(r3.starts === s3, 'locking a Runner sends no new screens');
  cs.forEach(c => c.ws.close());
  await sleep(200);
}

// the Mapper locks up the Clue Keeper: the clues go under the map, and the Mapper keeps their seat
async function mafiaLockDesk2() {
  console.log('\n--- mafia: the Mapper takes the clues ---');
  const cs = await startMafia(5, 'M');
  const adv = type => cs.find(c => !c.start.role.isRunner && c.start.role.advisors.some(a => a.type === type));
  const mapper = adv('map'), keeper = adv('clue'), s0 = mapper.starts;
  await sleep(200);
  mapper.send({ t: 'vote', target: keeper.id });
  await waitFor(() => cs[0].last.vote);
  cs.filter(c => c !== mapper && c !== keeper).forEach(c => c.send({ t: 'ballot', yes: true }));
  await waitFor(() => mapper.starts > s0);
  ok(mapper.start.role.advisors.map(a => a.type).join(',') === 'map,clue', 'the Mapper now holds the map, then the clues');
  const t = (mapper.roster || mapper.start).team.find(x => x.id === mapper.id);
  ok(t && t.types[0] === 'map', 'their seat is still the Mapper (' + (t && t.types.join(',')) + ')');
  cs.forEach(c => c.ws.close());
  await sleep(200);
}

// a vote loses a voter (the need is recounted) or runs out of time (CCH_MAFIA_VOTE=2)
async function mafiaVoteDrop() {
  console.log('\n--- mafia: vote with a dropout ---');
  const cs = await startMafia(7, 'X');
  const dbg = cs[0].start.debug;
  const target = dbg.mafia.villains[0];
  const pool = cs.filter(c => c !== cs[0] && c.id !== target);
  const dropper = pool.find(c => !c.start.role.isRunner) || pool[0];
  const voters = cs.filter(c => c !== dropper && c.id !== target);
  voters[0].send({ t: 'vote', target });
  await waitFor(() => cs[0].last.vote);
  ok(cs[0].last.vote && cs[0].last.vote.need === 4, '6 can vote: 4 needed');
  voters[1].send({ t: 'ballot', yes: true }); voters[2].send({ t: 'ballot', yes: true });
  await waitFor(() => cs[0].last.vote && cs[0].last.vote.yes === 3);
  dropper.ws.close();
  await waitFor(() => cs[0].last.lk.includes(target), 1800);
  ok(cs[0].last.lk.includes(target), '3 yes lock the villain once a voter has dropped out (5 left, 3 needed)');
  // time runs out
  const other = cs.find(c => c.id !== target && c !== dropper && c !== voters[0]);
  const victim = cs.find(c => c !== dropper && c.id !== target && c !== other);
  other.send({ t: 'vote', target: victim.id });
  await waitFor(() => cs[0].last.vote);
  ok(!!cs[0].last.vote, 'a second vote is open');
  await waitFor(() => cs[0].toasts.includes('🔓 Not enough votes: ' + victim.name + ' stays free.'), 4000);
  ok(cs[0].toasts.includes('🔓 Not enough votes: ' + victim.name + ' stays free.') && cs[0].last.vote === null, 'a vote that runs out of time fails');
  cs.forEach(c => c.ws.close());
  await sleep(200);
}

// the end of a mafia round: alarm, won, called off. Every wrong crate or code of the Runners fills the alarm.
async function mafiaEnd() {
  console.log('\n--- mafia: reveal and tally ---');
  const cs = await startMafia(6, 'E');
  const ids = cs.map(c => c.id);
  let dbg = cs[0].start.debug;
  R = cs[0].start.room;
  const tp = async (c, x, y) => { c.send({ t: 'tp', x, y }); await sleep(150); };
  const everyEnd = () => cs.every(c => c.end);
  const tally = () => JSON.parse(JSON.stringify(cs[0].end.board.mafia));
  await sleep(300);
  ok(!/"winner"|"seat"/.test(JSON.stringify(cs[1].all)), 'nothing of the reveal is sent during the round');

  // ----- 1: the alarm: the villains win -----
  const runners = cs.filter(c => c.start.role.isRunner);
  const empty = R.solids.filter(s => s.kind === 'cupboard' && s.id !== dbg.truth);
  let i = 0;
  for (const cup of empty) {
    if (cs[0].end) break;
    const s = standAt(cupCenter(cup));
    await tp(runners[i++ % runners.length], s.x, s.y); runners[(i - 1) % runners.length].send({ t: 'interact' }); await sleep(150);
  }
  const kp = standAtKeypad(), bad = dbg.code === '000' ? '111' : '000';
  for (const c of runners) { if (cs[0].end) break; await tp(c, kp.x, kp.y); c.send({ t: 'code', code: bad }); await sleep(3300); }
  await waitFor(everyEnd);
  let e = cs[0].end;
  ok(e && e.reason === 'alarm' && e.mafia && e.mafia.winner === 'villains', 'alarm: the villains win');
  ok(JSON.stringify(e.mafia.villains.map(x => x.id).sort()) === JSON.stringify(dbg.mafia.villains.slice().sort()) && e.mafia.villains.every(x => x.name && x.avatar && ['runner', 'map', 'clue'].includes(x.seat)), 'the villains are listed with name, avatar and seat');
  ok(e.mafia.points.length === 6 && e.mafia.points.every(p => p.name && p.avatar && p.side && Array.isArray(p.parts)), 'every player has personal points with their parts');
  let b = e.board.mafia, vid = dbg.mafia.villains[0];
  ok(b[vid].villain.won === 1 && b[vid].villain.played === 1 && b[vid].points >= 80, 'the villain has a win and 60 + 20 points: ' + JSON.stringify(b[vid]));
  ok(ids.filter(x => !dbg.mafia.villains.includes(x)).every(x => b[x].crew.played === 1 && b[x].crew.won === 0 && b[x].points === 0), 'the crew played, did not win, and has no points here');
  ok(e.board.rounds === 1, 'the team round is still recorded');
  // balanced points: crew Runners opened empty crates and the first code was wrong
  const advisors = e.mafia.points.filter(p => !runners.some(c => c.id === p.id));
  ok(advisors.every(p => !p.parts.some(x => /first try/.test(x.label))), 'a wrong first code: no "first try" part for the crew advisors');
  ok(advisors.every(p => p.side === 'crew' || (p.parts.find(x => /misled/.test(x.label)) || { pts: 0 }).pts >= 10), 'a villain Mapper/Clue Keeper earned "misled the crew" for the crew\'s empty crates');

  // ----- 2: the croissant gets out: the crew wins -----
  const before = tally();
  cs[0].send({ t: 'again' });
  await waitFor(() => cs.every(c => c.starts === 2 && inGame(c) && c.secret));
  dbg = cs[0].start.debug; R = cs[0].start.room;
  const k = cs.find(c => c.start.role.isRunner && !dbg.mafia.villains.includes(c.id));
  const pad = standAtKeypad(); await tp(k, pad.x, pad.y);
  k.send({ t: 'code', code: dbg.code }); await sleep(250);
  const sp = standAt(cupCenter(R.solids.find(s => s.id === dbg.truth))); await tp(k, sp.x, sp.y);
  k.send({ t: 'interact' }); await waitFor(() => cs[0].last.car === k.idx());
  await tp(k, R.exit.x + R.exit.w / 2, R.exit.y + R.exit.h / 2);
  await waitFor(everyEnd);
  e = cs[0].end;
  ok(e && e.reason === 'win' && e.mafia.winner === 'crew', 'out with the croissant: the crew wins');
  const kp2 = e.mafia.points.find(p => p.id === k.id);
  ok(kp2.parts.some(p => /Carried/.test(p.label)) && kp2.parts.some(p => /Found/.test(p.label)) && kp2.parts.some(p => /code/i.test(p.label)) && kp2.pts >= 120, 'the carrier earned win + found + carried + code: ' + kp2.pts);
  b = e.board.mafia;
  ok(b[k.id].crew.won === (before[k.id] ? before[k.id].crew.won : 0) + 1 && b[k.id].points === (before[k.id] ? before[k.id].points : 0) + kp2.pts, 'the tally adds a win and the points');
  ok(dbg.mafia.villains.every(x => b[x].villain.played >= 1 && (b[x].villain.won - (before[x] ? before[x].villain.won : 0)) === 0), 'the villains lost this one');
  ok(e.board.rounds === 2, 'the team round is recorded');

  // ----- 3: called off: nothing in the tally, the villains are still shown -----
  const snap = tally();
  cs[0].send({ t: 'again' });
  await waitFor(() => cs.every(c => c.starts === 3 && inGame(c) && c.secret));
  dbg = cs[0].start.debug; R = cs[0].start.room;
  const d = cs.find(c => c !== cs[0] && c.start.role.isRunner);
  const sp3 = standAt(cupCenter(R.solids.find(s => s.id === dbg.truth))); await tp(d, sp3.x, sp3.y);
  d.send({ t: 'interact' }); await waitFor(() => cs[0].last.car === d.idx());
  d.ws.close();
  await waitFor(() => cs[0].end, 8000);
  e = cs[0].end;
  ok(e && e.reason === 'left' && e.mafia.winner === null, 'the carrier left: called off');
  ok(e.mafia.villains.length === 1 && e.mafia.villains[0].id === dbg.mafia.villains[0] && e.mafia.points.length === 0, 'the villains are still revealed, no personal points');
  ok(JSON.stringify(e.board.mafia) === JSON.stringify(snap), 'the tally did not change');
  cs.forEach(c => { try { c.ws.close(); } catch (x) {} });
  await sleep(200);
}

// a late joiner takes a dropped Runner's seat: the old player is a spectator, with no points and no tally
async function mafiaSwapEnd() {
  console.log('\n--- mafia: a swapped-out Runner ---');
  const cs = await startMafia(6, 'S');
  const dbg = cs[0].start.debug; R = cs[0].start.room;
  const old = cs.find(c => c !== cs[0] && c.start.role.isRunner), oldIdx = old.idx();
  old.ws.close(); await old.closed;
  await waitFor(() => cs[0].last.rs[oldIdx] && cs[0].last.rs[oldIdx].c === 0);
  const late = client('Slate'); await late.joined();
  cs[0].send({ t: 'swap', runner: oldIdx, to: late.id });
  await waitFor(() => late.start && late.secret && late.start.role.isRunner);
  const tp = async (c, x, y) => { c.send({ t: 'tp', x, y }); await sleep(150); };
  const pad = standAtKeypad(); await tp(late, pad.x, pad.y);
  late.send({ t: 'code', code: dbg.code }); await sleep(250);
  const sp = standAt(cupCenter(R.solids.find(s => s.id === dbg.truth))); await tp(late, sp.x, sp.y);
  late.send({ t: 'interact' }); await waitFor(() => cs[0].last.car === late.idx());
  await tp(late, R.exit.x + R.exit.w / 2, R.exit.y + R.exit.h / 2);
  await waitFor(() => cs[0].end);
  const e = cs[0].end;
  ok(e && e.mafia && e.mafia.winner === 'crew', 'the new Runner got the croissant out');
  ok(e.mafia.points.length === 6 && e.mafia.points.some(p => p.id === late.id) && !e.mafia.points.some(p => p.id === old.id), 'the old player gets no personal points row');
  ok(!e.board.mafia[old.id] && e.board.mafia[late.id], 'and nothing in the tally; the new Runner is in it');
  cs.forEach(c => { try { c.ws.close(); } catch (x) {} }); late.ws.close();
  await sleep(200);
}

async function mafiaFallback() {
  console.log('\n--- mafia: under 5 players ---');
  const cs = await startMafia(4, 'F');
  ok(cs.every(c => !c.start.mafia && !c.secret), 'with 4 players the round is without Mafia');
  ok(cs.every(c => c.toasts.some(t => t === '😈 Mafia needs 5 players, so this round is without it.')), 'and everyone is told why');
  ok(cs[0].last.mf === undefined && cs[0].last.nt.length === 3, 'the state is the plain one');
  cs.forEach(c => c.ws.close());
  await sleep(200);
}

async function mafiaReload() {
  console.log('\n--- mafia: reload keeps secrets ---');
  const cs = await startMafia(6, 'R');
  const run = cs.find(c => c.start.role.isRunner);
  const before = JSON.stringify(run.secret), starts = run.starts;
  run.ws.close(); await run.closed;
  await sleep(200);
  const back = client('R' + cs.indexOf(run)); // same id, new socket
  cs[cs.indexOf(run)] = back;
  await waitFor(() => back.start && back.secret);
  ok(back.start.mafia === 1 && back.start.role.runnerIndex === run.start.role.runnerIndex, 'the start message comes again with the same seat');
  ok(JSON.stringify(back.secret) === before, 'and the same secret: side, fact and trick');
  ok(starts >= 1, 'the first socket had its round');
  const spectator = client('late'); await spectator.joined(); await sleep(300);
  ok(!spectator.secret, 'a player who joins during the round gets no secret');
  cs.forEach(c => c.ws.close()); spectator.ws.close();
  await sleep(200);
}

async function mafiaOff() {
  console.log('\n--- mafia off: classic as before ---');
  const cs = [];
  for (let i = 0; i < 6; i++) { const c = client('O' + i); cs.push(c); await c.joined(); }
  cs[0].send({ t: 'start' });
  await waitFor(() => cs.every(inGame));
  ok(cs.every(c => !c.start.mafia && !c.secret && c.lobby.mafia === false), 'no mafia in the start, no secret, lobby says false');
  ok(cs[0].last.mf === undefined && cs[0].last.lk === undefined && cs[0].last.vote === undefined, 'no mafia fields in the state');
  R = cs[0].start.room;
  const crew = cs.find(c => c.start.role.isRunner);
  const spot = standAtNote(R.notes[0]);
  await new Promise(r => { crew.send({ t: 'tp', x: spot.x, y: spot.y }); setTimeout(r, 150); });
  crew.send({ t: 'interact' });
  await waitFor(() => cs[1].last.nt[0]);
  ok(SYMBOLS.includes(cs[1].last.nt[0]), 'a note read still broadcasts its symbol to everyone');
  cs.forEach(c => c.ws.close());
  await sleep(200);
}

function unitTests() {
  console.log('\n--- rooms ---');
  const { makeClues, solveClues } = require('../clues.js');
  const themes = Object.keys(Rooms.THEMES);
  ok(themes.length === 3, 'there are 3 rooms: ' + themes.join(', '));
  ok(themes.every(k => Rooms.THEMES[k].layouts.length === 5), 'every room has 5 layouts');
  ok(Rooms.LIST.length === 15, '15 room layouts in total');
  for (const k of themes) {
    const maps = new Set(Rooms.THEMES[k].layouts.map(l => l.rows.join('|')));
    ok(maps.size === 5, k + ': the 5 layouts are all different');
    const doors = new Set(Rooms.THEMES[k].layouts.map((_, i) => Rooms.getRoom(k, i).exit.side));
    ok(doors.size >= 2, k + ': the door is not always on the same wall (' + [...doors].join(', ') + ')');
  }
  let problems = [];
  for (const r of Rooms.LIST) problems = problems.concat(Rooms.validateRoom(Rooms.getRoom(r.key, r.index), makeClues));
  ok(problems.length === 0, 'every layout is fair: all reachable, guard route clear, notes spaced, clues solvable' + (problems.length ? ' -> ' + problems.slice(0, 5).join('; ') : ''));

  console.log('\n--- clue generator (every layout, every container) ---');
  let bad = 0, tooMany = 0, tooFew = 0, runs = 0;
  for (const r of Rooms.LIST) {
    const room = Rooms.getRoom(r.key, r.index);
    const cups = room.solids.filter(x => x.kind === 'cupboard');
    if (cups.length !== 6) bad++;
    for (const c of cups) {
      for (let i = 0; i < 30; i++) {
        const cl = makeClues(room, c.id);
        runs++;
        const res = cl && solveClues(room, cl);
        if (!res || res.length !== 1 || res[0] !== c.id) bad++;
        if (cl && cl.length > 3) tooMany++;
        if (cl && cl.length < 2) tooFew++;
      }
    }
  }
  ok(bad === 0, 'every clue set points to exactly one container (' + bad + ' bad of ' + runs + ')');
  ok(tooMany === 0 && tooFew === 0, 'every clue set has 2 or 3 clues');

  console.log('\n--- two rooms ---');
  const Two = require('../rooms/two.js');
  ok(Two.LIST.length === 6, '6 two-room layouts (2 per theme)');
  let tp = [];
  for (const r of Two.LIST) for (const m of [false, true]) tp = tp.concat(Two.validateTwoRoom(Two.buildTwoRoom(r.key, r.index, m), makeClues));
  ok(tp.length === 0, 'every two-room layout is fair, mirrored or not' + (tp.length ? ' -> ' + tp.slice(0, 6).join('; ') : ''));
  const t0 = Two.buildTwoRoom('kitchen', 0, false), t1 = Two.buildTwoRoom('kitchen', 0, true);
  ok(t0.W === 23 && t0.H === 10 && t0.twoRoom, 'two-room maps are 23 x 10');
  ok(t0.halves.every(h => h.cups.length === 4) && new Set(t0.solids.filter(s => s.kind === 'cupboard').map(s => s.id)).size === 8, '4 containers per room, 8 different colors');
  ok((t0.exit.x < 11) !== (t1.exit.x < 11), 'mirroring moves the exit room to the other side');
  ok(t0.solids.some(s => s.id === 'mdoor' && s.x === 11 && s.h === 2), 'the middle door sits in the middle wall');
  ok(t0.starts.length === 2 && (t0.starts[0].x < 11) === (t0.exit.x < 11), 'Runner A starts in the room with the exit');
  ok(t0.guard.range === t0.twoRoomCat.range && t0.touchPenalty === t0.twoRoomCat.touchPenalty && t0.timeLimit === t0.twoRoomTime, 'two-room cats and timer use the two-room settings');
  let dull = 0, twoRuns = 0;
  for (const r of Two.LIST) {
    const room = Two.buildTwoRoom(r.key, r.index, false);
    for (const i of [0, 1]) {
      const h = Two.halfRoom(room, i);
      for (const id of room.halves[i].cups) for (let k = 0; k < 20; k++) {
        const cl = makeClues(h, id, { needPlace: true }); twoRuns++;
        const res = cl && solveClues(h, cl);
        if (!res || res.length !== 1 || res[0] !== id || cl.every(x => x.startsWith('It is NOT the ') && !/next to|wall/.test(x))) dull++;
      }
    }
  }
  ok(dull === 0, 'two-room clues single out one container and always need the map (' + dull + ' bad of ' + twoRuns + ')');
  const picked = new Set(); let prevTwo = null, twoRepeats = 0, mirrored = 0;
  for (let i = 0; i < 300; i++) {
    const r = Two.pickTwoRoom(prevTwo);
    if (prevTwo && prevTwo.key === r.id && prevTwo.index === r.layoutIndex) twoRepeats++;
    if (r.mirrored) mirrored++;
    picked.add(r.id + r.layoutIndex); prevTwo = { key: r.id, index: r.layoutIndex };
  }
  ok(picked.size === 6 && twoRepeats === 0 && mirrored > 60 && mirrored < 240, 'two-room picker: all 6 layouts, never twice in a row, mirrored about half the time');
  let sameTheme = 0;
  for (let i = 0; i < 100; i++) { const c = Two.otherTheme('kitchen'); if (c.id === 'kitchen' || c.twoRoom) sameTheme++; }
  ok(sameTheme === 0, 'Part 2 is a Classic room from another theme');

  console.log('\n--- two rooms: cats stay in their own rooms (server ticks, no sockets) ---');
  {
    const Srv = require('../server.js');
    for (let i = 0; i < 3; i++) Srv.players.set('cat-p' + i, { id: 'cat-p' + i, name: 'P' + i, avatar: '🐭', ws: null, connected: true, lostAt: 0 });
    let crossed = 0, inWall = 0, trials = 0;
    for (let trial = 0; trial < 150; trial++) {
      Srv.startTwo([...Srv.players.values()]);
      const g = Srv.game, room = Srv.R;
      g.dop = true; // the middle door is open
      const backLeft = room.halves[1].x0 < room.middle, dir = backLeft ? 1 : -1;
      const B = g.runners[1], cat = g.guards[1];
      // B runs from the back room through the open door, the back-room cat right behind, chasing
      B.x = room.middle + 0.5 - dir * (1.6 + Math.random()); B.y = room.door.y - 0.5 + Math.random() * 0.6;
      cat.x = B.x - dir * (1.2 + Math.random() * 1.5); cat.y = B.y + (Math.random() - 0.5);
      Object.assign(cat, { mode: 'chase', target: B, tx: B.x, ty: B.y, lost: 0, chaseT: 0, calm: 0 });
      Object.assign(g.guards[0], { mode: 'sit', sit: 999, x: room.halves[0].x0 + 0.5, y: 8.5 });
      B.input = { dx: dir, dy: 0 };
      const walls = room.solids.filter(s => s.kind === 'wall' || s.kind === 'door');
      let out = false, clip = false;
      for (let k = 0; k < 600; k++) {
        if (k === 25) B.input = { dx: dir, dy: Math.random() < 0.5 ? 1 : -1 };
        if (k === 40) B.input = { dx: 0, dy: 0 };
        Srv.update(0.05);
        if (Srv.phase !== 'playing') break;
        if (cat.x < room.halves[1].x0 || cat.x > room.halves[1].x1 + 1) out = true;
        if (walls.some(s => cat.x > s.x + 0.05 && cat.x < s.x + s.w - 0.05 && cat.y > s.y + 0.05 && cat.y < s.y + s.h - 0.05)) clip = true;
      }
      trials++; if (out) crossed++; if (clip) inWall++;
    }
    ok(crossed === 0 && inWall === 0, 'a cat chasing B through the open middle door stays in its room (' + crossed + ' of ' + trials + ' left it, ' + inWall + ' walked into the wall)');
    // a Runner who loses their connection: in Part 1 both are needed, Part 2 plays like Classic
    Srv.startTwo([...Srv.players.values()]);
    let g = Srv.game;
    const lostB = () => Srv.players.get(g.runners[1].id);
    lostB().connected = false;
    const t0 = Date.now();
    Srv.checkDrops(t0); Srv.checkDrops(t0 + 61000);
    ok(Srv.phase === 'ended', 'Part 1: a Runner lost for 60 s calls the round off');
    lostB().connected = true;
    Srv.startTwo([...Srv.players.values()]);
    g = Srv.game;
    g.unlocked = true;
    const ex = Srv.R.exit;
    g.runners.forEach(r => { r.x = ex.x + ex.w / 2; r.y = ex.y + ex.h / 2; });
    Srv.update(0.05);
    ok(g.part === 2, 'both Runners on the open exit: Part 2 starts');
    lostB().connected = false;
    Srv.checkDrops(t0); Srv.checkDrops(t0 + 61000);
    ok(Srv.phase === 'playing' && g.runners[1].out && !g.runners[0].out, 'Part 2: a lost Runner without the croissant slips out and the other one carries on');
    lostB().connected = true;
  }

  console.log('\n--- random room picker ---');
  const seen = new Set();
  let prev = null, repeats = 0;
  for (let i = 0; i < 600; i++) {
    const r = Rooms.pickRoom(prev);
    const cur = { key: r.id, index: r.layoutIndex };
    if (prev && prev.key === cur.key && prev.index === cur.index) repeats++;
    seen.add(cur.key + cur.index);
    prev = cur;
  }
  ok(seen.size === 15, 'all 15 layouts come up at random (' + seen.size + ' seen in 600 rounds)');
  ok(repeats === 0, 'the same layout never comes twice in a row');

  console.log('\n--- cat tuned to the number of runners ---');
  let badZone = 0, zoned = 0, total = 0;
  for (const r of Rooms.LIST) {
    const room = Rooms.getRoom(r.key, r.index);
    for (let n = 1; n <= 4; n++) {
      for (let i = 0; i < 10; i++) {
        const t = Rooms.tuneRoom(room, n);
        total++;
        if (t.guard.range !== room.crowd[n - 1].range) badZone++;
        if (n === 1 && (t.route !== room.route || t.routeLoop === false)) badZone++;
        if (t.routeLoop === false) {
          zoned++;
          // the zone is a run of neighbouring route points, so every leg is one the validator checked
          const k = room.route.indexOf(t.route[0]);
          if (t.route.some((p, j) => p !== room.route[(k + j) % room.route.length])) badZone++;
          if (Rooms.spawnWaypoint(t).dist < 4.5) badZone++;
        }
      }
    }
  }
  ok(badZone === 0, 'tuned rooms keep valid routes and the right cat settings');
  ok(zoned > total * 0.6, 'with 2+ runners the cat patrols a zone (' + zoned + ' of ' + total + ' tuned rooms)');
  ok(Rooms.getRoom('kitchen', 0).route.length > Rooms.getRoom('kitchen', 0).zoneLength, 'tuning never changes the cached room');

  console.log('\n--- what Space / E does (shared by server and browser) ---');
  const RULES = require('../public/rules.js');
  const room = Rooms.getRoom('kitchen', 0);
  const cup = room.solids.find(x => x.kind === 'cupboard');
  const nearCup = RULES.interactTarget(room, cup.x + 0.5, cup.y + 1.5);
  ok(nearCup && nearCup.k === 'cup' && nearCup.s.id === cup.id, 'standing next to a container targets it');
  ok(RULES.promptText(room, nearCup, {}).text === 'Open the ' + cup.name.toLowerCase() + ' ' + room.noun, 'the prompt names the container');
  ok(RULES.promptText(room, nearCup, { op: { [cup.id]: 'empty' } }).done, 'an opened container shows as checked');
  const onNote = RULES.interactTarget(room, room.notes[1].x, room.notes[1].y);
  ok(onNote && onNote.k === 'note' && onNote.i === 1, 'standing on a note targets that note');
  ok(RULES.promptText(room, onNote, { nt: [null, null, null] }).text === 'Read note 2', 'the prompt says which note');
  const atPad = RULES.interactTarget(room, room.keypad.x + (room.exit.side === 'left' ? 1 : room.exit.side === 'right' ? -1 : 0), room.keypad.y + (room.exit.side === 'top' ? 1 : room.exit.side === 'bottom' ? -1 : 0));
  ok(atPad && atPad.k === 'pad', 'standing near the door targets the keypad');
  ok(RULES.interactTarget(room, 7.5, 4.5) === null || RULES.interactTarget(room, 7.5, 4.5).d >= 0, 'the target is null or the closest thing');
  let far = 0;
  for (let x = 1.3; x < 15; x += 0.5) for (let y = 1.3; y < 9; y += 0.5) if (!RULES.interactTarget(room, x, y)) far++;
  ok(far > 50, 'most of the floor has nothing to interact with (' + far + ' spots)');

  const mst = (o) => ({ mf: 1, car: 1, cd: null, lockedIdx: [], rs: [{ x: 0, y: 0, o: 0 }, { x: 0.8, y: 0, o: 0 }], ...o });
  ok(RULES.croissantTargets(mst({ mf: 0 }), 0, 0, 0, 1).length === 0, 'no mafia round: nothing to take');
  const tk = RULES.croissantTargets(mst(), 0, 0, 0, 1);
  ok(tk.length === 1 && tk[0].k === 'take' && tk[0].i === 1 && Math.abs(tk[0].d - 0.8) < 1e-9, 'next to the carrier you can take the croissant');
  ok(RULES.croissantTargets(mst({ rs: [{ x: 0, y: 0, o: 0 }, { x: 1.2, y: 0, o: 0 }] }), 0, 0, 0, 1).length === 0, 'too far from the carrier: no take');
  ok(RULES.croissantTargets(mst(), 1, 0.8, 0, 1).length === 0, 'the carrier cannot take it from themself');
  ok(RULES.croissantTargets(mst({ lockedIdx: [1] }), 0, 0, 0, 1).length === 0, 'a locked carrier is not a target');
  ok(RULES.croissantTargets(mst({ rs: [{ x: 0, y: 0, o: 0 }, { x: 0.8, y: 0, o: 1 }] }), 0, 0, 0, 1).length === 0, 'a carrier who is out is not a target');
  ok(RULES.croissantTargets(mst({ car: -1 }), 0, 0, 0, 1).length === 0, 'nobody carries it: no take');
  const pk = RULES.croissantTargets(mst({ car: -1, cd: { x: 0.5, y: 0 } }), 0, 0, 0, 1);
  ok(pk.length === 1 && pk[0].k === 'pick' && Math.abs(pk[0].d - 0.5) < 1e-9, 'a dropped croissant within reach can be picked up');
  ok(RULES.croissantTargets(mst({ car: -1, cd: { x: 1.5, y: 0 } }), 0, 0, 0, 1).length === 0, 'a dropped croissant out of reach: no pick');
  const fakeR = { notes: [], keypad: { x: 99, y: 99 }, keypadRange: 1, interactRange: 1.2, solids: [{ kind: 'cupboard', id: 'c', name: 'Top', x: 1, y: 0, w: 0, h: 0 }] };
  ok(RULES.interactTarget(fakeR, 0, 0).k === 'cup' && RULES.interactTarget(fakeR, 0, 0, []).k === 'cup', 'without extra the container still wins');
  ok(RULES.interactTarget(fakeR, 0, 0, [{ k: 'take', i: 1, d: 0.6 }]).k === 'take', 'a take at 0.6 beats a container at 1.0');
  ok(RULES.interactTarget(fakeR, 0, 0, [{ k: 'take', i: 1, d: 0.9 }, { k: 'pick', d: 1.1 }]).d === 0.9, 'the closest extra wins');
  ok(RULES.promptText(fakeR, { k: 'take', i: 1, d: 0.6 }, {}, 0).text === 'Take the croissant' && RULES.promptText(fakeR, { k: 'take', i: 1, d: 0.6 }, {}, 0).btn === 'TAKE', 'the take prompt');
  ok(RULES.promptText(fakeR, { k: 'pick', d: 0.5 }, {}, 0).text === 'Pick up the croissant' && RULES.promptText(fakeR, { k: 'pick', d: 0.5 }, {}, 0).btn === 'TAKE', 'the pick prompt');

  const TwoR = require('../rooms/two.js');
  const tr = TwoR.buildTwoRoom('kitchen', 0, false);
  const aSide = tr.halves[0].x0 > tr.middle ? tr.middle + 1.5 : tr.middle - 0.5;
  const atDoor = RULES.interactTarget(tr, aSide, tr.door.y);
  ok(atDoor && atDoor.k === 'mdoor', 'next to the middle door targets it');
  ok(RULES.promptText(tr, atDoor, { kd: 0 }, 0).btn === 'USE' && RULES.promptText(tr, atDoor, { kd: -1 }, 0).done, 'the middle door prompt depends on holding the key');
  ok(RULES.promptText(tr, atDoor, { dop: 1 }, 0).text === 'Middle door is open', 'an open middle door says so');
  const atExit = RULES.interactTarget(tr, tr.keypad.x + (tr.exit.side === 'left' ? 1 : tr.exit.side === 'right' ? -1 : 0), tr.keypad.y + (tr.exit.side === 'top' ? 1 : tr.exit.side === 'bottom' ? -1 : 0));
  ok(atExit && atExit.k === 'pad' && RULES.promptText(tr, atExit, { ke: 1 }, 1).text === 'Unlock the exit' && RULES.promptText(tr, atExit, { ke: -1 }, 1).done, 'in two rooms the exit opens with the key, not a code');

  console.log('\n--- scores ---');
  const Score = require('../scoring.js');
  const win = Score.scoreRound({ win: true, notes: 3, unlocked: true, cro: true, wrong: 0, badCodes: 0, timeLeft: 120, maxAlarm: 20 });
  ok(win.pts === 15 + 20 + 30 + 100 + 60 + 40 && win.stars === 3, 'a clean fast win: ' + win.pts + ' points, 3 stars');
  const sloppy = Score.scoreRound({ win: true, notes: 3, unlocked: true, cro: true, wrong: 2, badCodes: 1, timeLeft: 10, maxAlarm: 95 });
  ok(sloppy.stars === 1 && sloppy.pts === 15 + 20 + 30 + 100 + 5 + 2 - 20 - 5, 'a sloppy win: ' + sloppy.pts + ' points, 1 star');
  const lost = Score.scoreRound({ win: false, notes: 2, unlocked: false, cro: true, wrong: 1, badCodes: 0, timeLeft: 0, maxAlarm: 100 });
  ok(lost.pts === 10 + 30 - 10 && lost.stars === 0, 'a lost round still scores what got done: ' + lost.pts);
  ok(Score.scoreRound({ win: false, notes: 0, wrong: 4, badCodes: 3, timeLeft: 0, maxAlarm: 100 }).pts === 0, 'a round never scores below 0');
  const twoSc = Score.scoreRound({ win: false, keys: 2, mdoor: true, part1: true, wrong: 0, badCodes: 0, timeLeft: 0, maxAlarm: 50 });
  ok(twoSc.pts === 30 + 15 + 30, 'two-room progress scores: keys, middle door, out of the two rooms (' + twoSc.pts + ')');
  const b = Score.makeBoard();
  Score.addRound(b, { round: 1, room: 'K', layout: 'A', win: true, time: 200, ...win });
  Score.addRound(b, { round: 2, room: 'K', layout: 'B', win: true, time: 150, ...sloppy });
  Score.addRound(b, { round: 3, room: 'K', layout: 'C', win: false, reason: 'alarm', time: 90, ...lost });
  ok(b.total === win.pts + sloppy.pts + lost.pts && b.rounds === 3 && b.wins === 2, 'the board adds up rounds and points');
  ok(b.streak === 0 && b.bestStreak === 2 && b.fastest === 150 && b.stars === 4, 'streaks, fastest win and stars');
  ok(b.history.length === 3 && b.history[0].round === 3, 'history is newest first');
  for (let i = 4; i < 20; i++) Score.addRound(b, { round: i, room: 'K', layout: 'A', win: true, time: 100, ...win });
  ok(b.history.length === 10, 'history keeps the last 10 rounds');

  console.log('\n--- browser files ---');
  const fs = require('fs');
  const html = fs.readFileSync(__dirname + '/../public/index.html', 'utf8');
  const inline = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));
  let parsed = true;
  try { new Function(inline); } catch (e) { parsed = false; console.log(e); }
  ok(parsed, 'the page script has no syntax errors');
  const ids = [...inline.matchAll(/\$\('#([\w-]+)'\)/g)].map(m => m[1]);
  const missing = [...new Set(ids)].filter(id => !html.includes('id="' + id + '"'));
  ok(missing.length === 0, 'every #id the page script uses exists in the page' + (missing.length ? ': ' + missing.join(', ') : ''));
  for (const f of ['room.js', 'rules.js', 'render.js', 'sound.js']) ok(html.includes('<script src="' + f + '">'), 'the page loads ' + f);
  const D = require('../public/render.js');
  ok(['drawShared', 'drawMap', 'drawReplay'].every(k => typeof D[k] === 'function') && !D.drawLookout, 'the renderer has every view (and no Lookout view)');
  D.setRoom(Object.assign({}, Rooms.getRoom('kitchen', 0), { W: 23 }));
  ok(typeof D.size === 'function' && D.size().W === 23 * D.T && D.W === 23 * D.T, 'the renderer follows the room width');
  D.setRoom(Rooms.getRoom('kitchen', 0));
  ok(D.size().W === 16 * D.T && D.W === 16 * D.T, 'and goes back for a Classic room');
  const SFX = require('../public/sound.js');
  ok(!SFX.isOn(), 'sound is off by default');
  let quiet = true;
  try { SFX.names.forEach(n => SFX.play(n)); } catch (e) { quiet = false; }
  ok(quiet && ['note', 'found', 'wrong', 'badcode', 'unlock', 'out', 'spotted', 'lost', 'pounce'].every(n => SFX.names.includes(n)), 'every game event has a sound (and muted sounds do nothing)');
  ok(!SFX.names.includes('meow') && !SFX.meowSamples, 'no cat meows (removed: the synthesized meow did not sound like a cat)');
  const rsrc = fs.readFileSync(__dirname + '/../public/render.js', 'utf8');
  ok(!rsrc.includes('0.992'), 'the darkness outside the light is fully opaque');

  console.log('\n--- door code generator ---');
  let badDoor = 0;
  for (let i = 0; i < 1000; i++) {
    const d = makeDoor();
    const digits = d.decoder.map(x => x.digit);
    if (new Set(digits).size !== digits.length || digits.some(x => x < 1 || x > 9)) badDoor++;
    if (new Set(d.noteSyms).size !== 3 || d.code.length !== 3 || decode(d.decoder, d.noteSyms) !== d.code) badDoor++;
  }
  ok(badDoor === 0, 'every door has distinct digits per symbol, 3 distinct notes and a matching 3-digit code');
  snakeUnitTests();
  mafiaUnitTests();
}

// ----- Mafia (mafia.js): seats, facts and tricks -----
function mafiaUnitTests() {
  const Mafia = require('../mafia.js');
  const BASE = require('../public/room.js');
  console.log('\n--- mafia: dealing ---');
  ok([[4, 0], [5, 1], [6, 1], [7, 2], [11, 2], [12, 3], [15, 3]].every(([n, v]) => Mafia.villainCount(n) === v), 'villains: 0 under 5 players, 1 with 5-6, 2 with 7-11, 3 with 12+');
  let badSeat = 0;
  for (let n = 5; n <= 15; n++) {
    const order = Array.from({ length: n }, (_, i) => ({ id: 'p' + i }));
    for (let rot = 0; rot < n + 2; rot++) {
      const s = Mafia.dealSeats(order, rot, []);
      const all = [s.mapperId, s.clueId, ...s.runnerIds];
      if (new Set(all).size !== n || s.runnerIds.length !== n - 2) badSeat++;
      if (s.villains.length !== Mafia.villainCount(n) || new Set(s.villains).size !== s.villains.length || s.villains.some(v => !all.includes(v))) badSeat++;
      if (s.mapperId !== 'p' + (rot % n) || s.clueId !== 'p' + ((rot + 1) % n)) badSeat++;
    }
  }
  ok(badSeat === 0, 'every deal has 1 Mapper, 1 Clue Keeper, n-2 Runners, all different, and the right number of villains');
  const six = Array.from({ length: 6 }, (_, i) => ({ id: 'p' + i }));
  let again = 0;
  for (let i = 0; i < 200; i++) if (Mafia.dealSeats(six, i, ['p3']).villains.includes('p3')) again++;
  ok(again === 0, 'last round\'s villain is not picked again while others are available');
  const five = Array.from({ length: 5 }, (_, i) => ({ id: 'p' + i }));
  ok(Mafia.dealSeats(five, 0, ['p0', 'p1', 'p2', 'p3', 'p4']).villains.length === 1, 'and if everyone was a villain, one is still picked');

  let badSplit = 0;
  for (let i = 0; i < 200; i++) {
    const d = makeDoor(), sp = Mafia.splitDecoder(d.decoder, d.noteSyms);
    const u = sp.keeper.concat(sp.rest);
    if (sp.keeper.length !== 3 || sp.rest.length !== 3 || new Set(u.map(e => e.sym)).size !== 6 || !d.decoder.every(e => u.includes(e))) badSplit++;
    if (!sp.rest.some(e => d.noteSyms.includes(e.sym))) badSplit++;
  }
  ok(badSplit === 0, 'the decoder splits 3 + 3 and the Clue Keeper never holds every code symbol');

  const room = Rooms.getRoom('kitchen', 0);
  const cups = room.solids.filter(s => s.kind === 'cupboard');
  const truth = cups[0].id;
  let badFact = 0, cupFacts = 0, keeperFacts = 0, restFacts = 0;
  for (let i = 0; i < 100; i++) {
    const d = makeDoor(), sp = Mafia.splitDecoder(d.decoder, d.noteSyms);
    const f3 = Mafia.makeFacts(['a', 'b', 'c'], { keeper: sp.keeper, rest: sp.rest, cups, truth, noun: room.noun });
    const v = [...f3.values()];
    if (v.filter(f => f.kind === 'cup').length !== 1) badFact++;
    if (v.filter(f => f.kind === 'dec' && sp.keeper.some(e => e.sym === f.sym)).length < 1) badFact++;
    if (v.filter(f => f.kind === 'dec' && sp.rest.some(e => e.sym === f.sym)).length < 1) badFact++;
    const f6 = Mafia.makeFacts(['a', 'b', 'c', 'd', 'e', 'f'], { keeper: sp.keeper, rest: sp.rest, cups, truth, noun: room.noun });
    const v6 = [...f6.values()];
    if (!sp.rest.every(e => v6.some(f => f.kind === 'dec' && f.sym === e.sym))) badFact++;
    const f1 = Mafia.makeFacts(['a'], { keeper: sp.keeper, rest: sp.rest, cups, truth, noun: room.noun }).get('a');
    if (f1.kind !== 'dec' || !sp.rest.some(e => e.sym === f1.sym)) badFact++;
    for (const f of v.concat(v6)) {
      if (f.kind === 'cup') { cupFacts++; if (f.cup === truth || !f.text.startsWith('It is NOT the ') || !f.text.endsWith(' ' + room.noun + '.')) badFact++; }
      else if (d.decoder.find(e => e.sym === f.sym).digit !== f.digit || f.text !== f.sym + ' = ' + f.digit) badFact++;
    }
  }
  ok(badFact === 0 && cupFacts > 0, 'facts: one crate fact + one from each decoder half with 3 Runners, never the truth, digits right, all 3 rest symbols with 6 Runners (' + badFact + ' bad)');

  const boxes = [{ x: 2, y: 2, near: 'Sink' }, { x: 5, y: 5, near: 'Table' }];
  let badTrick = 0, boxTricks = 0;
  for (let i = 0; i < 300; i++) {
    const t = Mafia.makeTricks(['v1', 'v2'], { cups, truth, notes: 3, boxes, noun: room.noun });
    const a = t.get('v1'), b = t.get('v2');
    if (JSON.stringify(a.trig) === JSON.stringify(b.trig)) badTrick++;
    for (const x of [a, b]) {
      if (x.trig.k === 'cup' && x.trig.id === truth) badTrick++;
      if (x.trig.k === 'note' && !(x.trig.i >= 0 && x.trig.i < 3 && x.text === 'Read note ' + (x.trig.i + 1))) badTrick++;
      if (x.trig.k === 'box') { boxTricks++; if (!(x.trig.i >= 0 && x.trig.i < boxes.length) || !x.text.endsWith('next to the ' + boxes[x.trig.i].near.toLowerCase())) badTrick++; }
      if (x.trig.k === 'pad' && x.text !== 'Open the door keypad') badTrick++;
      if (!x.text) badTrick++;
    }
  }
  ok(badTrick === 0 && boxTricks > 0, 'tricks: different per villain, never the croissant\'s crate, notes and boxes in range, box text names the furniture (' + badTrick + ' bad)');

  const seats = Mafia.dealSeats(Array.from({ length: 8 }, (_, i) => ({ id: 'p' + i })), 3, []);
  const clues = ['c1', 'c2'], keeper = [{ sym: 'x', digit: 1 }];
  const roles = Mafia.buildRoles(seats, { clues, keeper, labelIds: ['a', 'b'] });
  const ck = roles.get(seats.clueId).advisors[0], mp = roles.get(seats.mapperId).advisors[0];
  ok(roles.size === 8 && ck.type === 'clue' && ck.statements === clues && ck.decoder === keeper && ck.decParts === 2 && ck.decPart === 0 && ck.parts === 1 && ck.part === 0, 'the Clue Keeper holds all clues and exactly the keeper half');
  ok(mp.type === 'map' && mp.labelIds.length === 2 && !roles.get(seats.mapperId).isRunner, 'the Mapper gets a map');
  ok(seats.runnerIds.every((id, i) => { const r = roles.get(id); return r.isRunner && r.runnerIndex === i && r.advisors.length === 0; }), 'Runners are indexed 0..n-3 with no advisor jobs');

  for (const [key, idx] of [['kitchen', 0], ['office', 0], ['storeroom', 0]]) {
    const rm = Rooms.getRoom(key, idx);
    const rh = rm.runner.half;
    const rfree = (x, y) => !(x - rh < 1 || x + rh > rm.W - 1 || y - rh < 1 || y + rh > rm.H - 1 || rm.solids.some(s => x + rh > s.x && x - rh < s.x + s.w && y + rh > s.y && y - rh < s.y + s.h));
    const sp = Mafia.startSpots(rm.starts, 6, rfree), sp15 = Mafia.startSpots(rm.starts, 15, rfree);
    let apart = true;
    for (let i = 0; i < sp.length; i++) for (let j = 0; j < i; j++) if (dd(sp[i].x, sp[i].y, sp[j]) < 0.5) apart = false;
    ok(sp.length === 6 && sp.slice(0, 4).every((p, i) => p.x === rm.starts[i].x && p.y === rm.starts[i].y) && sp.every(p => rfree(p.x, p.y)) && apart && sp15.length === 15 && sp15.every((p, i) => rfree(p.x, p.y) && sp15.every((q, j) => j >= i || dd(p.x, p.y, q) >= 0.5)), 'start spots in ' + key + ': 6 free spots, the first 4 are the room\'s, all 0.5+ apart');
  }

  console.log('\n--- mafia: rules ---');
  const M = BASE.mafia, mk = (villains, over) => Mafia.create(Object.assign({ villains, facts: new Map(), tricks: new Map(), t0: 0 }, over || {}));
  // negative rotation still deals
  ok(Mafia.dealSeats(five, -1, []).mapperId === 'p4', 'a negative rotation wraps around');
  // crate: one container per Runner per café minute
  let m = mk(['v']);
  ok(Mafia.crateWait(m, 'a', 5) === 0, 'a fresh Runner may open a crate');
  Mafia.crateUsed(m, 'a', 5);
  ok(Mafia.crateWait(m, 'a', 25) === 35 && Mafia.crateWait(m, 'a', 65) === 0 && Mafia.crateWait(m, 'b', 25) === 0, 'crate: waits until the next minute, others unaffected');
  m = mk(['v'], { t0: 100 });
  Mafia.crateUsed(m, 'a', 105);
  ok(Mafia.crateWait(m, 'a', 145) === 15 && Mafia.crateWait(m, 'a', 160) === 0, 'crate minutes count from the café start (t0)');
  // keypad
  m = mk(['v']);
  Mafia.padBad(m, 'a');
  ok(Mafia.padWait(m, 'a') === M.padBlock && Mafia.padWait(m, 'b') === 0, 'a wrong code blocks that Runner for ' + M.padBlock + ' s only');
  Mafia.tick(m, 30);
  ok(Mafia.padWait(m, 'a') === 0, 'the keypad block counts down');
  // lights-out
  const tricks = new Map([['v', { trig: { k: 'note', i: 1 }, text: 'Read note 2' }], ['w', { trig: { k: 'pad' }, text: 'Open the door keypad' }]]);
  m = mk(['v', 'w'], { tricks });
  ok(!Mafia.trigger(m, 'v', { k: 'note', i: 2 }) && !Mafia.trigger(m, 'c', { k: 'note', i: 1 }), 'trigger: wrong action or a crew id does nothing');
  ok(Mafia.trigger(m, 'v', { k: 'note', i: 1 }) && m.lo === 3 && m.lit === 'v' && m.loStart, 'trigger: right action starts 3 s of darkness lit for the villain');
  ok(!Mafia.trigger(m, 'v', { k: 'note', i: 1 }), 'trigger: not again at once');
  {
    const d = mk(['v'], { tricks: new Map([['v', { trig: { k: 'pad' }, text: 't' }]]) });
    ok(Mafia.trigger(d, 'v', { k: 'pad' }, 1.5) && d.lo === 0 && d.loIn === 1.5 && !d.loStart && d.lit === null, 'trigger with a delay: nothing dark yet');
    Mafia.tick(d, 1);
    ok(d.lo === 0 && !d.loStart, 'delay: still light after 1 s');
    Mafia.tick(d, 0.6);
    ok(d.lo > 2.3 && d.lit === 'v' && d.loStart && d.loIn === 0, 'delay: dark (lit for the villain) once it has run out');
  }
  Mafia.tick(m, 20);
  ok(m.lo === 0 && m.lit === null, 'the lights come back after 3 s');
  ok(Mafia.trigger(m, 'v', { k: 'note', i: 1 }), 'trigger: again after 20 s');
  Mafia.tick(m, 20);
  ok(!Mafia.trigger(m, 'v', { k: 'note', i: 1 }) && m.tricks.get('v').left === 0, 'trigger: only 2 uses');
  m.locked.add('w');
  ok(!Mafia.trigger(m, 'w', { k: 'pad' }), 'a locked villain cannot trigger');
  // votes
  const el6 = ['a', 'b', 'c', 'd', 'e', 'f'];
  m = mk(['v']);
  ok(Mafia.startVote(m, 'a', 'x', el6) === null && m.vote.need === 4 && m.vote.left === M.voteTime, 'vote: 6 eligible need 4');
  ok(Mafia.startVote(m, 'b', 'y', el6) === 'busy', 'vote: one at a time');
  ok(Mafia.cast(m, 'b', true, el6) === null && Mafia.cast(m, 'c', true, el6) === null && m.vote, 'vote: 3 yes is not enough');
  ok(Mafia.cast(m, 'zz', true, el6) === null && m.vote.yes.size === 3, 'vote: outsiders are ignored');
  ok(Mafia.cast(m, 'd', true, el6) === 'locked' && m.locked.has('x') && m.vote === null, 'vote: the 4th yes locks the target');
  ok(Mafia.startVote(m, 'a', 'y', el6) === 'cool', 'vote: 30 s before the same player may start another');
  ok(Mafia.startVote(m, 'b', 'x', el6) === 'locked' && Mafia.startVote(m, 'x', 'y', el6) === 'locked' && Mafia.startVote(m, 'b', 'b', el6) === 'self', 'vote: locked target or starter, or yourself, is refused');
  Mafia.tick(m, 30);
  ok(Mafia.startVote(m, 'a', 'y', el6) === null, 'vote: allowed again after 30 s');
  m = mk(['v']);
  const five5 = ['a', 'b', 'c', 'd', 'e'];
  Mafia.startVote(m, 'a', 'x', five5);
  ok(Mafia.cast(m, 'b', false, five5) === null && Mafia.cast(m, 'c', false, five5) === null && Mafia.cast(m, 'd', false, five5) === 'failed' && m.vote === null, 'vote: 3 no of 5 fails it');
  m = mk(['v']);
  Mafia.startVote(m, 'a', 'x', el6);
  ok(Mafia.tick(m, 19) === null && Mafia.tick(m, 1) === 'failed' && m.vote === null, 'vote: runs out after 20 s');
  m = mk(['v']);
  Mafia.startVote(m, 'a', 'x', el6);
  Mafia.cast(m, 'b', true, el6); Mafia.cast(m, 'c', true, el6);
  ok(Mafia.cast(m, 'c', true, ['a', 'b', 'c', 'd', 'e']) === 'locked' && m.locked.has('x'), 'vote: a voter dropping out lowers the need (3 yes of 5 locks)');
  // swap
  m = mk(['v'], { facts: new Map([['a', { text: 'fa' }], ['b', { text: 'fb' }]]) });
  m.notes.set('a', ['x', null, null]);
  Mafia.swap(m, 'a', 'v');
  ok(m.villains.has('a') && !m.villains.has('v') && m.facts.get('v').text === 'fa' && m.facts.get('a') === undefined && m.notes.get('v')[0] === 'x' && !m.notes.has('a'), 'swap: side, fact and notes follow the ids');
  // outcome
  m = mk(['v']);
  const oc = Mafia.outcome(m, ['v', 'c'], 'alarm'), oc2 = Mafia.outcome(m, ['v', 'c'], 'win');
  ok(oc.find(o => o.id === 'v').won && !oc.find(o => o.id === 'c').won && oc.find(o => o.id === 'c').side === 'crew', 'outcome: alarm, villains won');
  ok(oc2.find(o => o.id === 'c').won && !oc2.find(o => o.id === 'v').won && Mafia.outcome(m, ['v', 'c'], 'left').length === 0, 'outcome: win for the crew, nothing when called off');
  // personal points
  const mkPts = () => {
    const mm = mk(['v'], { tricks: new Map([['v', { trig: { k: 'pad' }, text: 't' }]]) });
    mm.did.set('v', { found: 0, carried: 0, note: 0, code: 0, sabotage: 1, trick: 2 });
    mm.did.set('c', { found: 1, carried: 1, note: 2, code: 1, sabotage: 0, trick: 0 });
    return mm;
  };
  const seatsMap = new Map([['v', 'runner'], ['c', 'runner'], ['mp', 'map']]);
  const pt = (mm, id, reason) => Mafia.points(mm, seatsMap, reason).find(r => r.id === id);
  m = mkPts();
  ok(pt(m, 'v', 'alarm').pts === 115 && pt(m, 'c', 'alarm').pts === 90, 'points on an alarm: villain 115, Runner 90 (' + pt(m, 'v', 'alarm').pts + ', ' + pt(m, 'c', 'alarm').pts + ')');
  ok(pt(m, 'v', 'win').pts === 55 && pt(m, 'c', 'win').pts === 130 && pt(m, 'mp', 'win').pts === 40 && pt(m, 'mp', 'alarm').pts === 0, 'points on a win: villain 55, Runner 130, Mapper 40');
  ok(pt(m, 'v', 'alarm').parts.some(p => p.label === '🫥 Stayed hidden') && pt(m, 'v', 'alarm').parts.reduce((a, p) => a + p.pts, 0) === 115 && pt(m, 'c', 'alarm').side === 'crew', 'points come with the parts that earned them');
  m = mkPts();
  m.yesOn.push({ target: 'v', yes: ['mp', 'c'], villain: true }); m.locked.add('v');
  ok(pt(m, 'mp', 'alarm').pts === 20 && pt(m, 'v', 'alarm').pts === 85 && !pt(m, 'v', 'alarm').parts.some(p => p.label === '🫥 Stayed hidden'), 'catching a villain: +20 for each yes voter, the locked villain loses "hidden"');
  m = mkPts();
  m.yesOn.push({ target: 'c', yes: ['mp', 'v'], villain: false });
  ok(pt(m, 'mp', 'alarm').pts === -10 && pt(m, 'v', 'alarm').pts === 135, 'locking an innocent: -10 for the crew voter, villain voters get nothing, every villain +20');
  ok(Mafia.points(m, seatsMap, 'left').length === 0, 'points: none when the round is called off');
  // balanced personal points
  console.log('\n--- mafia: balanced points ---');
  const bp = (mm, seats, id, reason) => Mafia.points(mm, new Map(seats), reason).find(r => r.id === id);
  const labelOf = (r, re) => r.parts.find(p => re.test(p.label));
  m = mk(['v']);
  m.did.set('v', { found: 0, carried: 0, note: 0, code: 0, sabotage: 6, trick: 2 });
  m.yesOn.push({ target: 'c', yes: ['x'], villain: false });
  let r = bp(m, [['v', 'runner'], ['c', 'runner']], 'v', 'alarm');
  ok(r.pts === 150 && labelOf(r, /Sabotage/).pts === 20 && labelOf(r, /1× innocent/).pts === 20, 'villain Runner: fail + 2 tricks + capped sabotage + hidden + innocent = 150 (' + r.pts + ')');
  m = mk(['v']); m.emptyByCrew = 6;
  m.yesOn.push({ target: 'c', yes: ['x'], villain: false });
  r = bp(m, [['v', 'map'], ['c', 'runner']], 'v', 'alarm');
  ok(r.pts === 150 && labelOf(r, /6?4× misled|4× misled/).pts === 40, 'villain Mapper: fail + hidden + capped misled + innocent = 150 (' + r.pts + ')');
  ok(!bp(m, [['v', 'runner']], 'v', 'alarm').parts.some(p => /misled/.test(p.label)), 'a villain Runner is never "misled the crew"');
  m = mk(['v']); m.croFound = true; m.emptyTotal = 1; m.firstCode = true;
  m.yesOn.push({ target: 'v', yes: ['k'], villain: true });
  r = bp(m, [['k', 'clue'], ['v', 'runner']], 'k', 'win');
  ok(r.pts === 110 && labelOf(r, /Clean heist/).pts === 30 && labelOf(r, /first try/).pts === 20, 'crew Clue Keeper: win + clean + first code + caught = 110 (' + r.pts + ')');
  m.emptyTotal = 2;
  ok(bp(m, [['k', 'clue']], 'k', 'win').pts === 80, 'two empty containers: no clean heist (80)');
  m.emptyTotal = 1; m.firstCode = false;
  ok(!bp(m, [['k', 'clue']], 'k', 'win').parts.some(p => /first try/.test(p.label)), 'first code wrong: no first-try part');
  m.croFound = false;
  ok(!bp(m, [['k', 'map']], 'k', 'alarm').parts.some(p => /Clean/.test(p.label)), 'croissant not found: no clean heist');
  m = mk(['v']); m.did.set('r', { found: 1, carried: 1, note: 3, code: 1, sabotage: 0, trick: 0 });
  m.croFound = true; m.firstCode = true; m.yesOn.push({ target: 'v', yes: ['r'], villain: true });
  r = bp(m, [['r', 'runner'], ['v', 'runner']], 'r', 'win');
  ok(r.pts === 155, 'crew Runner max with a catch stays 155 (' + r.pts + ')');
  m = mk(['v']); m.locked.add('v');
  ok(!bp(m, [['v', 'runner']], 'v', 'alarm').parts.some(p => /hidden/.test(p.label)) && Mafia.points(m, new Map([['v', 'runner']]), 'left').length === 0, 'a locked villain: no hidden; called off: nothing');
  ok(m.emptyByCrew === 0 && m.emptyTotal === 0 && m.firstCode === null && m.croFound === false, 'create starts the new counters at zero');
  // lock votes remember the target's side; trigger counts the deed
  m = mk(['v'], { tricks: new Map([['v', { trig: { k: 'pad' }, text: 't' }]]) });
  Mafia.trigger(m, 'v', { k: 'pad' });
  ok(m.did.get('v').trick === 1, 'trigger counts one trick deed');
  const el5 = ['a', 'b', 'c', 'd', 'e'];
  Mafia.startVote(m, 'a', 'v', el5); Mafia.cast(m, 'b', true, el5);
  ok(Mafia.cast(m, 'c', true, el5) === 'locked' && m.yesOn.length === 1 && m.yesOn[0].target === 'v' && m.yesOn[0].yes.length === 3 && m.yesOn[0].villain === true, 'a successful cast fills yesOn with the voters and the side');
  Mafia.swap(m, 'v', 'e');
  const sp = Mafia.points(m, new Map([['a', 'map'], ['b', 'clue'], ['v', 'runner'], ['e', 'runner']]), 'alarm');
  ok(sp.find(r => r.id === 'a').pts === 20 && sp.find(r => r.id === 'b').pts === 20, 'a swap after the lock does not turn the catch into a bad vote');
  m.notes.set('a', [1, null, null]);
  Mafia.secretFor(m, 'a').notes[1] = 9;
  ok(m.notes.get('a')[1] === null, 'secretFor hands out a copy of the notes');
  const sec = Mafia.secretFor(mkPts(), 'v');
  ok(sec.side === 'villain' && sec.trick.left === M.loUses && Mafia.secretFor(mkPts(), 'c').trick === null && Mafia.secretFor(mkPts(), 'c').side === 'crew', 'secretFor: side and trick');

  console.log('\n--- mafia: tally ---');
  const Score = require('../scoring.js');
  ok(JSON.stringify(Score.makeBoard().mafia) === '{}', 'a new board has an empty mafia tally');
  const tb = Score.makeBoard();
  Score.addMafia(tb, [
    { id: 'a', name: 'Ana', avatar: 'cat', side: 'villain', won: true, pts: 105 },
    { id: 'b', name: 'Ben', avatar: 'dog', side: 'crew', won: false, pts: 20 }
  ]);
  Score.addMafia(tb, [{ id: 'a', name: 'Ana', avatar: 'cat', side: 'crew', won: true, pts: 130 }]);
  const ta = tb.mafia.a, tbn = tb.mafia.b;
  ok(ta.villain.won === 1 && ta.villain.played === 1 && ta.crew.won === 1 && ta.crew.played === 1 && ta.points === 235, 'Ana: villain 1/1, crew 1/1, 235 points');
  ok(tbn.crew.won === 0 && tbn.crew.played === 1 && tbn.villain.played === 0 && tbn.points === 20, 'Ben: crew 0/1, 20 points');
  const mt = Score.mafiaTable(tb);
  ok(mt.length === 2 && mt[0].id === 'a' && mt[0].points === 235 && mt[0].crew.won === 1 && mt[1].id === 'b', 'mafiaTable: most points first');
  ok(Score.mafiaTable({}).length === 0, 'mafiaTable of an old board is empty');
  const old = { total: 0 };
  Score.addMafia(old, [{ id: 'z', name: 'Zed', avatar: 'x', side: 'crew', won: true, pts: 40 }]);
  ok(old.mafia.z.points === 40 && old.mafia.z.crew.won === 1, 'an old board without mafia still works with addMafia');
}

// ----- Part 3: the Snake Pit (snake.js, the tally in scoring.js) -----
function snakeUnitTests() {
  const Snake = require('../snake.js');
  console.log('\n--- snake arena ---');
  const a = Snake.buildArena();
  const h = a.runner.half;
  const solidAt = (x, y, r) => a.solids.some(s => x + r > s.x && x - r < s.x + s.w && y + r > s.y && y - r < s.y + s.h);
  const free = (x, y, r) => !(x - r < 1 || x + r > a.W - 1 || y - r < 1 || y + r > a.H - 1 || solidAt(x, y, r));
  ok(a.W === 20 && a.H === 12 && a.snakePit && a.holes.length === 4 && a.starts.length >= 15, 'the arena is 20 x 12 with 4 holes and 15+ start spots');
  ok(a.snake.need === 3 && a.snake.time === 90 && a.snake.startLen === 6, 'the snake settings live in room.js (3 crumbs, 90 s, length 6)');
  ok(a.starts.every(p => free(p.x, p.y, h)), 'every start spot is free floor');
  ok(a.starts.every(p => a.holes.every(o => dd(p.x, p.y, o) > 2)), 'no start spot is within 2 tiles of a hole');
  ok(a.holes.every(o => {
    const ix = o.side === 'left' ? 0.5 : o.side === 'right' ? -0.5 : 0, iy = o.side === 'top' ? 0.5 : o.side === 'bottom' ? -0.5 : 0;
    return free(o.x + ix, o.y + iy, h);
  }), 'a critter can stand right in front of every hole');
  ok(Snake.crumbTarget(1) === 4 && Snake.crumbTarget(5) === 5 && Snake.crumbTarget(6) === 6 && Snake.crumbTarget(15) === 8, 'crumbs on the floor: 4, +1 per 3 players, at most 8');
  const head = { x: 10, y: 6 }, pts = [{ x: 3, y: 3 }, { x: 16, y: 9 }];
  let bad = 0, none = 0;
  for (let i = 0; i < 500; i++) {
    const c = Snake.spawnCrumb(a, { head, points: pts });
    if (!c) { none++; continue; }
    if (!free(c.x, c.y, 0.2) || dd(c.x, c.y, head) < 3 || a.holes.some(o => dd(c.x, c.y, o) < 2) || pts.some(p => dd(c.x, c.y, p) < 1)) bad++;
  }
  ok(bad === 0 && none === 0, 'crumbs spawn on free floor, away from the head, the holes and each other (' + bad + ' bad, ' + none + ' none)');

  console.log('\n--- snake movement ---');
  const C = a.snake;
  let sn = Snake.makeSnake(a);
  let body = Snake.body(sn);
  ok(body.length === 6 && dd(body[0].x, body[0].y, { x: 10, y: 6 }) < 0.01, 'the snake starts in the middle with 6 segments');
  ok(body.slice(1).every((p, i) => Math.abs(dd(p.x, p.y, body[i]) - C.seg) < 0.01), 'its segments are ' + C.seg + ' tiles apart');
  const ang0 = sn.ang;
  Snake.stepSnake(sn, { x: body[0].x, y: body[0].y - 5 }, a, 0.1);
  const turned = Math.abs(sn.ang - ang0) * 180 / Math.PI;
  ok(turned > 1 && turned <= C.turn * 0.1 + 0.5, 'it turns toward its target, at most ' + C.turn + ' degrees a second (' + turned.toFixed(1) + ' in 0.1 s)');
  // a long snake chasing random targets for 2 minutes never stops and never goes into furniture or walls
  sn = Snake.makeSnake(a);
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let target = { x: 3, y: 3 }, slow = 0, inside = 0;
  for (let i = 0; i < 2400; i++) {
    if (i % 60 === 0) target = { x: 1.5 + rnd() * 17, y: 1.5 + rnd() * 9 };
    if (i % 100 === 99) Snake.grow(sn);
    const h0 = Snake.body(sn)[0];
    Snake.stepSnake(sn, target, a, 0.05);
    const h1 = Snake.body(sn)[0];
    if (dd(h0.x, h0.y, h1) < 0.9 * sn.speed * 0.05) slow++;
    if (!free(h1.x, h1.y, 0.05)) inside++;
  }
  ok(slow === 0 && inside === 0 && Snake.body(sn).length === 30, 'snake never stalls: 2 minutes, grown to 30, never slowed or inside furniture/walls (' + slow + ' slow, ' + inside + ' inside)');
  sn = Snake.makeSnake(a); body = Snake.body(sn);
  ok(Snake.hits(sn, body[0].x, body[0].y, h), 'a critter on the head is caught');
  ok(!Snake.hits(sn, body[0].x + C.headR * C.catchScale + h + 0.05, body[0].y, h), 'a near miss in front of the head is not');
  for (let i = 0; i < 30; i++) Snake.grow(sn);
  ok(sn.len === 36 && Math.abs(sn.speed - C.maxSpeed) < 1e-9, 'growing 30 times: 36 segments and the speed stops at ' + C.maxSpeed);
  sn = Snake.makeSnake(a); const hd = Snake.body(sn)[0];
  const crit = (dx, st) => ({ x: hd.x + dx, y: hd.y, st: st || 0 });
  const crumb2 = [{ x: hd.x, y: hd.y + 2 }];
  ok(Snake.pickTarget(sn, [crit(1)], crumb2).x === hd.x + 1, 'it hunts a critter that is closer than a crumb');
  ok(Snake.pickTarget(sn, [crit(5)], crumb2).y === hd.y + 2, 'it grabs a crumb near its head before a critter further away');
  ok(Snake.pickTarget(sn, [crit(1, 1), crit(2, 2)], []) === null, 'nobody left inside and no crumbs: no target');

  console.log('\n--- snake tally ---');
  const Score = require('../scoring.js');
  const bd = Score.makeBoard();
  ok(bd.snake && Score.snakeTable(bd).length === 0, 'a new board has an empty snake tally');
  const P = (id, escaped, name) => ({ id, name: name || id, avatar: '🐭', escaped });
  Score.addSnake(bd, [P('Ana', true), P('Ben', false)]);
  Score.addSnake(bd, [P('Ana', true), P('Ben', true, 'Benny'), P('Cleo', false)]);
  const tb = Score.snakeTable(bd);
  ok(tb.map(r => r.id + ' ' + r.escapes + '/' + r.played).join(', ') === 'Ana 2/2, Ben 1/2, Cleo 0/1', 'escapes are counted per player, most first: ' + tb.map(r => r.id + ' ' + r.escapes + '/' + r.played).join(', '));
  ok(tb[1].name === 'Benny', 'a renamed player keeps their count and shows the new name');
  ok(Score.snakeTable(Score.makeBoard()).length === 0, 'reset scores (a new board) clears the tally');

  // a critter sitting in a corner or next to furniture: the snake keeps its head (mostly) out of the walls,
  // turns smoothly and never stops, short or long
  console.log('\n--- the snake around corners ---');
  const S3 = a.snake, maxTurn = S3.turn * 0.05; // degrees a tick
  const overlap = (x, y, r) => {
    let p = Math.max(0, 1 - (x - r), (x + r) - (a.W - 1), 1 - (y - r), (y + r) - (a.H - 1));
    for (const q of a.solids) { const cx = Math.max(q.x, Math.min(x, q.x + q.w)), cy = Math.max(q.y, Math.min(y, q.y + q.h)); const d = Math.hypot(x - cx, y - cy); if (d < r) p = Math.max(p, r - d); }
    return p;
  };
  let worstIn = 0, sharp = 0, stuck = 0;
  for (const len of [6, 30]) for (const tg of [{ x: 1.3, y: 1.3 }, { x: 18.7, y: 10.7 }, { x: 5, y: 4.3 }, { x: 3.7, y: 3.5 }, { x: 10, y: 1.28 }]) {
    const sn = Snake.makeSnake(a);
    for (let i = 6; i < len; i++) Snake.grow(sn);
    let ang = sn.ang;
    for (let i = 0; i < 2400; i++) {
      const h0 = { x: sn.trail[0].x, y: sn.trail[0].y };
      Snake.stepSnake(sn, tg, a, 0.05);
      const h = sn.trail[0];
      if (Math.hypot(h.x - h0.x, h.y - h0.y) < 1e-6 && sn.ang === ang) stuck++; // turning on the spot is fine
      let d = Math.abs(sn.ang - ang) * 180 / Math.PI; if (d > 180) d = 360 - d;
      if (d > 3 * maxTurn + 0.01) sharp++;
      ang = sn.ang;
      worstIn = Math.max(worstIn, overlap(h.x, h.y, S3.headR));
    }
  }
  ok(stuck === 0, 'the snake never freezes (it moves or turns every tick): ' + stuck);
  ok(worstIn <= S3.headR * 0.45, 'its head stays (almost) out of walls and furniture: at most ' + worstIn.toFixed(2) + ' tiles in');
  ok(sharp === 0, 'it never turns more than 3x its normal turn in one tick: ' + sharp + ' sharp turns');
}

(async () => {
  const { spawn } = require('child_process');
  let port = 3111;
  const quick = process.argv.includes('--quick');
  unitTests();
  if (process.argv.includes('--unit')) {
    console.log(fails ? '\n' + fails + ' FAILED' : '\nALL PASSED');
    process.exit(fails ? 1 : 0);
  }
  // ONLY=twoRoomFlow node test/sim.js   runs just the named scenario(s) (comma-separated function names)
  const onlyNames = process.env.ONLY ? process.env.ONLY.split(',') : null;
  const run = async (label, env) => {
    port++;
    if (onlyNames && !onlyNames.includes(typeof label === 'function' ? label.name : String(label))) return;
    URL = 'ws://localhost:' + port + '/ws';
    const srv = spawn('node', ['server.js'], { cwd: __dirname + '/..', env: { ...process.env, PORT: port, CCH_DEBUG: '1', ...env } });
    // wait until the server says it is listening (or give up after 10 s)
    let log = '';
    await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('server did not start:\n' + log)), 10000);
      const on = d => { log += d; if (log.includes('is running')) { clearTimeout(t); res(); } };
      srv.stdout.on('data', on); srv.stderr.on('data', on);
      srv.on('exit', code => { clearTimeout(t); rej(new Error('server exited (' + code + '):\n' + log)); });
    });
    ok(!log.includes('ROOM PROBLEM'), 'the server starts without room problems');
    let errs = '';
    srv.stderr.on('data', d => { errs += d; });
    try {
      if (label === 'flow') await doorFlow();
      else if (typeof label === 'function') await label();
      else await scenario(label);
    } finally {
      srv.removeAllListeners('exit'); srv.kill();
      if (errs.trim()) { console.log('SERVER ERROR OUTPUT:\n' + errs); fails++; }
    }
  };
  try {
    for (const n of [1, 2, 3, 4, 5, 6, 9, 11, 15]) await run(n, {});
    await run(carrierFlow, {});
    await run(lateJoin, {});
    await run(introFlow, { CCH_INTRO: '1' });
    await run(swapFlow, {});
    await run(() => clueLeaves(3), {});
    await run(() => clueLeaves(6), {});
    await run(catFlow, { CCH_CAT: '1', CCH_ROOM: 'kitchen:0' });
    await run(twoRoomFallback, {});
    await run(mafiaClassic, {});
    for (let i = 0; i < 8 && !trickChecked && (!onlyNames || onlyNames.includes('mafiaClassic')); i++) await run(mafiaClassic, {});
    if (!onlyNames || onlyNames.includes('mafiaClassic')) ok(trickChecked, 'the trick-leak check ran against a villain Runner');
    const actEnv = { CCH_ROOM: 'kitchen:0', CCH_MAFIA_MINUTE: '3', CCH_LO_WAIT: '4' };
    await run(mafiaActions, actEnv);
    for (let i = 0; i < 8 && !trickActed && (!onlyNames || onlyNames.includes('mafiaActions')); i++) await run(mafiaActions, actEnv);
    if (!onlyNames || onlyNames.includes('mafiaActions')) ok(trickActed, 'the lights-out checks ran against a villain Runner');
    await run(mafiaDelay, { CCH_ROOM: 'kitchen:0', CCH_LO_DELAY: '1' });
    for (let i = 0; i < 8 && !delayChecked && (!onlyNames || onlyNames.includes('mafiaDelay')); i++) await run(mafiaDelay, { CCH_ROOM: 'kitchen:0', CCH_LO_DELAY: '1' });
    if (!onlyNames || onlyNames.includes('mafiaDelay')) ok(delayChecked, 'the delay check ran against a villain Runner');
    await run(mafiaVote, {});
    for (let i = 0; i < 8 && !voteChecked && (!onlyNames || onlyNames.includes('mafiaVote')); i++) await run(mafiaVote, {});
    if (!onlyNames || onlyNames.includes('mafiaVote')) ok(voteChecked, 'the locked-villain checks ran against a villain Runner');
    await run(mafiaVoteDrop, { CCH_MAFIA_VOTE: '2' });
    await run(mafiaLockDesk);
    await run(mafiaLockDesk2);
    await run(mafiaEnd, { CCH_MAFIA_MINUTE: '0.1', CCH_DROP_SECONDS: '2' });
    await run(mafiaSwapEnd, {});
    await run(mafiaFallback, {});
    await run(mafiaReload, {});
    await run(mafiaOff, {});
    await run(twoRoomRules, {});
    await run(mafiaTwo, { CCH_SNAKE_TIME: '8' });
    await run(mafiaTwoIntro, { CCH_INTRO: '1' });
    await run(mafiaTwoFallback, {});
    await run(twoRoomFlow, { CCH_SNAKE_TIME: '8' });
    await run(snakeStart, {});
    await run(snakeFlow, { CCH_SNAKE_TIME: '10' });
    await run(snakeDrop, { CCH_SNAKE_TIME: '14', CCH_SNAKE_GRACE: '2' });
    await run(snakeSolo, { CCH_SNAKE_GRACE: '2' });
    await run(mapperLeaves, {});
    // the whole door flow in every single layout of every room
    const only = quick ? Rooms.LIST.filter((_, i) => i % 5 === 0) : Rooms.LIST;
    for (const r of only) {
      console.log('\n>>> forced layout ' + r.key + ' ' + (r.index + 1));
      await run('flow', { CCH_ROOM: r.key + ':' + r.index });
    }
  } catch (e) { console.error(e); fails++; }
  console.log(fails ? '\n' + fails + ' FAILED' : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})();
