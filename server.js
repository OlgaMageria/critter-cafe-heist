'use strict';
// Critter Cafe Heist - game server (one lobby, one room, real-time).
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { WebSocketServer } = require('ws');
let R = require('./public/room.js'); // the room of the current round (replaced at every round start)
const Rooms = require('./rooms/index.js');
const Two = require('./rooms/two.js');
const { makeClues } = require('./clues.js');
const { makeDoor } = require('./door.js');
const RULES = require('./public/rules.js');
const Score = require('./scoring.js');
const Snake = require('./snake.js');
const Mafia = require('./mafia.js');
const DEBUG = !!process.env.CCH_DEBUG; // test mode: guard is blind, teleport + code peek allowed
// the "who is who" intro before every round. Tests skip it (test mode, or the server loaded as a module)
// unless they set CCH_INTRO=1.
const INTRO = (require.main === module && !DEBUG) || process.env.CCH_INTRO === '1';
if (DEBUG && process.env.CCH_MAFIA_MINUTE) require('./public/room.js').mafia.crateEvery = +process.env.CCH_MAFIA_MINUTE; // test mode: a short café minute
if (DEBUG && process.env.CCH_MAFIA_VOTE) require('./public/room.js').mafia.voteTime = +process.env.CCH_MAFIA_VOTE; // test mode: a short lock-up vote
if (DEBUG && process.env.CCH_DROP_SECONDS) require('./public/room.js').dropSeconds = +process.env.CCH_DROP_SECONDS; // test mode: a short wait before a round is called off
if (DEBUG && process.env.CCH_LO_WAIT) require('./public/room.js').mafia.loWait = +process.env.CCH_LO_WAIT; // test mode: a short wait between two lights-outs
let catSees = !DEBUG || !!process.env.CCH_CAT; // CCH_CAT=1 gives the cat its eyes back in test mode (tests can switch it with {t:'see'})

const PORT = process.env.PORT || 3000;
const PUB = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
};

const server = http.createServer((req, res) => {
  let urlPath;
  try { urlPath = decodeURIComponent(req.url.split('?')[0]); } catch (e) { urlPath = '/'; }
  if (urlPath === '/') urlPath = '/index.html';
  const file = path.join(PUB, urlPath);
  if (!file.startsWith(PUB + path.sep)) { res.writeHead(403); return res.end('Nope'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server, path: '/ws' });

// ---------- helpers ----------
const AVATARS = ['🐭', '🐹', '🐰', '🦊', '🐼', '🐨', '🐸', '🐵', '🐧', '🦝', '🐻', '🐯'];
const TWO_MIN = 5; // Two rooms: 2 Runners, a Clue Keeper and a Mapper for each room
const REACTS = ['👏', '😱', '😂', '🙀', '❤️', '🔥'];
// guard modes, as sent to the browsers
const GM = { patrol: 0, chase: 1, investigate: 2, search: 3, return: 4, sit: 5 };
const FRAME_EVERY = 0.25; // replay: seconds between recorded frames
let cupboards = [];
let lastRoom = null; // {key, index} of the previous round, so the same layout never comes twice in a row
let lastTwo = null;  // the same for two-room layouts
let mode = 'classic'; // picked by the host in the lobby: 'classic' or 'two' (Two rooms)
let mafiaOn = false;  // the Mafia option, picked by the host in the lobby (works with either mode)
let lastVillains = []; // ids of the villains of the last mafia round (the deal avoids them)
const pick = a => a[Math.floor(Math.random() * a.length)];
const shuffle = a => {
  const b = a.slice();
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
};
const r2 = n => Math.round(n * 100) / 100;
const cleanName = s => String(s || '').replace(/[<>]/g, '').trim().slice(0, 14) || 'Critter';

// ---------- lobby / players ----------
const players = new Map(); // id -> {id,name,avatar,ws,connected,lostAt}
let phase = 'lobby'; // lobby | playing | ended
let game = null;
let lastEnd = null;
let roundNo = 0;
let rotation = Math.floor(Math.random() * 100);
let board = Score.makeBoard(); // team scoreboard, carried over between rounds

const send = (p, m) => { if (p.ws && p.ws.readyState === 1) p.ws.send(JSON.stringify(m)); };
const sendAll = m => {
  const s = JSON.stringify(m);
  for (const p of players.values()) if (p.ws && p.ws.readyState === 1) p.ws.send(s);
};
const hostId = () => { for (const p of players.values()) if (p.connected) return p.id; return null; };
const inRound = id => !!(game && game.team.some(t => t.id === id));
// players who hold a seat: connected, or part of the round that is running (they may come back)
const seatCount = () => [...players.values()].filter(p => p.connected || (phase === 'playing' && inRound(p.id))).length;

function broadcastLobby() {
  const list = [...players.values()].map(p => ({
    id: p.id, name: p.name, avatar: p.avatar, connected: p.connected,
    waiting: phase !== 'lobby' && !!game && !inRound(p.id) // joined during a round: plays from the next one
  }));
  const h = hostId();
  for (const p of players.values()) send(p, { t: 'lobby', phase, players: list, hostId: h, you: p.id, round: roundNo, max: R.maxPlayers, board, mode, mafia: mafiaOn });
}

// ---------- roles & clues ----------
// 1-3 players: one Runner. 4+ players: one Runner per 4 players (rounded up).
const runnerCount = n => (n <= 3 ? 1 : Math.ceil(n / 4));

// Nobody but the Runners sees the cat: it only shows up when it walks into a Runner's flashlight.
// 1 player: solo test. 2-3 players: one Runner, the rest share the specialist jobs.
// 4+ players: roles cycle Runner, Clue Keeper, Mapper, Clue Keeper, Runner, ...
// so the 5th player is a second Runner, the 9th a third, and so on.
// Two rooms (two = true, TWO_MIN+ players): always 2 Runners; the rest cycle Clue Keeper,
// exit-room Mapper, back-room Mapper. In Part 1 each Mapper sees only their own room.
// content: { clues, decoder } (Classic, and Part 2 of Two rooms) or { keySets } (Part 1 of Two rooms)
function assign(order, rot, content, two) {
  const clues = content.clues || [], decoder = content.decoder || [], keySets = content.keySets;
  const n = order.length;
  const ri = rot % n;
  const ring = [];
  for (let i = 0; i < n; i++) ring.push(order[(ri + i) % n]);

  const runners = [];
  const types = new Map();
  if (two) {
    runners.push(ring[0], ring[1]);
    const rest = ring.slice(2);
    rest.forEach((p, i) => types.set(p.id, [i % 3 === 0 ? 'clue' : 'map']));
  } else if (n <= 3) {
    runners.push(ring[0]);
    const adv = ring.slice(1);
    if (n === 1) types.set(ring[0].id, ['clue', 'map']); // solo test mode
    else if (adv.length === 1) types.set(adv[0].id, ['clue', 'map']);
    else { types.set(adv[0].id, ['clue']); types.set(adv[1].id, ['map']); }
  } else {
    ring.forEach((p, i) => {
      const slot = i % 4;
      if (slot === 0) runners.push(p);
      else types.set(p.id, [slot === 2 ? 'map' : 'clue']);
    });
  }
  const runnerIds = runners.map(p => p.id);

  const holders = { clue: [], map: [] };
  for (const p of order) for (const t of (types.get(p.id) || [])) holders[t].push(p.id);

  const labelable = R.solids.filter(s => s.kind !== 'cupboard').map(s => s.id);
  const roles = new Map();
  for (const p of order) {
    const ridx = runnerIds.indexOf(p.id);
    const role = { isRunner: ridx >= 0, runnerIndex: ridx, advisors: [] };
    for (const t of (types.get(p.id) || [])) {
      const k = holders[t].length;
      const j = holders[t].indexOf(p.id);
      if (t === 'clue' && keySets) {
        // Part 1 of Two rooms: one clue set per key; with 2+ Clue Keepers each takes one room (a 3rd gets a copy)
        const cp = Math.min(k, 2);
        const part = j % cp;
        const sets = cp === 1 ? keySets : [keySets[part]];
        role.advisors.push({ type: 'clue', parts: cp, part, keySets: sets.map(x => ({ room: x.room, key: x.key, statements: x.statements })), statements: [], decoder: [], decParts: cp, decPart: part });
      } else if (t === 'clue') {
        // clues are split between at most 2 Clue Keepers (a 3rd keeper gets a copy of set 1)
        const cp = Math.min(k, clues.length, 2);
        const cpart = j % cp;
        let st = clues.filter((_, i) => i % cp === cpart);
        if (!st.length) st = [clues[cpart % clues.length]];
        // the door-code decoder card is split in two halves as well
        const dp = Math.min(k, 2);
        const dpart = j % dp;
        const dec = decoder.filter((_, i) => i % dp === dpart);
        role.advisors.push({ type: 'clue', parts: cp, part: cpart, statements: st, decoder: dec, decParts: dp, decPart: dpart });
      } else if (keySets) {
        // Part 1 of Two rooms: Mapper 1 sees the exit room, Mapper 2 the back room, a 3rd the exit room again, ...
        // (a lone Mapper, only in tests and solo play, sees both rooms)
        const a = { type: 'map', parts: 1, part: 0, labelIds: labelable };
        if (k > 1) a.half = j % 2;
        role.advisors.push(a);
      } else {
        // every Mapper sees every label: with a big team there is enough talking already
        role.advisors.push({ type: 'map', parts: 1, part: 0, labelIds: labelable });
      }
    }
    roles.set(p.id, role);
  }
  return { runnerIds, roles };
}

// what a specialist holds, without the secrets: shown to the whole team
function holding(a) {
  if (a.type === 'clue') return { type: 'clue', part: a.part, parts: a.parts, syms: a.decoder.map(d => d.sym), rooms: a.keySets ? a.keySets.map(k => k.room) : undefined };
  if (a.type === 'map' && a.half != null) return { type: 'map', half: a.half };
  return { type: a.type };
}

// ---------- game ----------
function inRect(x, y, r) { return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h; }
// who: the runner index (only Runner B, index 1, may pass the open middle door in Two rooms)
function blocked(x, y, h, who) {
  if (x - h < 1 || x + h > R.W - 1 || y - h < 1 || y + h > R.H - 1) return true;
  for (const s of R.solids) {
    if (s.kind === 'door' && who === 1 && game && game.dop) continue;
    if (x + h > s.x && x - h < s.x + s.w && y + h > s.y && y - h < s.y + s.h) return true;
  }
  return false;
}
function losClear(x0, y0, x1, y1) {
  const d = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(1, Math.ceil(d / 0.15));
  // the cat can stand on furniture after a chase: it looks over the piece it stands on
  // (never over the middle wall or the middle door of a two-room map)
  const solids = R.solids.filter(s => !inRect(x0, y0, s) || s.kind === 'wall' || s.kind === 'door');
  for (let i = 1; i < steps; i++) {
    const x = x0 + (x1 - x0) * i / steps;
    const y = y0 + (y1 - y0) * i / steps;
    for (const s of solids) if (inRect(x, y, s)) return false;
  }
  return true;
}
// is this tile free floor (inside the room, no furniture)?
function freeTile(tx, ty) {
  if (tx < 1 || ty < 1 || tx > R.W - 2 || ty > R.H - 2) return false;
  return !R.solids.some(s => tx >= s.x && tx < s.x + s.w && ty >= s.y && ty < s.y + s.h);
}
// where to walk next to get from (x, y) to (tx, ty) around the furniture: the centre of the
// next tile on the shortest 4-way tile path (a straight line to it stays on those two tiles)
function stepToward(x, y, tx, ty) {
  const sx = Math.floor(x), sy = Math.floor(y), ex = Math.floor(tx), ey = Math.floor(ty);
  if (sx === ex && sy === ey) return { x: tx, y: ty };
  const key = (a, b) => a + ',' + b;
  const from = new Map([[key(sx, sy), null]]);
  const queue = [[sx, sy]];
  while (queue.length) {
    const [cx, cy] = queue.shift();
    if (cx === ex && cy === ey) break;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx, ny = cy + dy, k = key(nx, ny);
      if (from.has(k) || !freeTile(nx, ny)) continue;
      from.set(k, [cx, cy]); queue.push([nx, ny]);
    }
  }
  let cur = [ex, ey];
  // no path: in a two-room map the target is behind the middle wall or door, so wait; Classic: head straight for it
  if (!from.has(key(ex, ey))) return R.twoRoom ? { x, y } : { x: tx, y: ty };
  while (from.get(key(cur[0], cur[1]))[0] !== sx || from.get(key(cur[0], cur[1]))[1] !== sy) cur = from.get(key(cur[0], cur[1]));
  return { x: cur[0] + 0.5, y: cur[1] + 0.5 };
}
function moveGuard(gd, p, step) {
  const dx = p.x - gd.x, dy = p.y - gd.y, d = Math.hypot(dx, dy);
  if (d < 1e-6) return;
  const k = Math.min(1, step / d);
  gd.x += dx * k; gd.y += dy * k;
  gd.base = Math.atan2(dy, dx);
}
// the chase is over: the cat walks back to the closest stop of its route, and ignores everyone for a moment
function stopChase(gd) {
  let best = 0;
  const rt = gd.route;
  rt.forEach((p, i) => { if (Math.hypot(p.x - gd.x, p.y - gd.y) < Math.hypot(rt[best].x - gd.x, rt[best].y - gd.y)) best = i; });
  gd.mode = 'return'; gd.next = best; gd.target = null; gd.calm = R.calmTime;
}
const angDiff = (a, b) => { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };

// a cat that starts its patrol at route point idx (as far from the Runners as possible).
// zone: the floor columns it belongs to (the whole room, or one room of a two-room map)
function makeGuard(route, routeLoop, idx, zone) {
  const dir = routeLoop || idx < route.length - 1 ? 1 : -1;
  const next = (idx + dir + route.length) % route.length;
  const base = Math.atan2(route[next].y - route[idx].y, route[next].x - route[idx].x);
  const gx = route[idx].x, gy = route[idx].y;
  return {
    x: gx, y: gy, next, dir, pause: 1.5, scanT: 0, base, ang: base, alert: 0, mode: 'patrol', calm: 0,
    route, routeLoop, zone,
  };
}

function startGame() {
  const order = [...players.values()].filter(p => p.connected);
  if (!order.length) return;
  roundNo++;
  if (mode === 'two' && order.length >= TWO_MIN) return startTwo(order);
  const tooFew = mode === 'two';
  const mafiaRound = mafiaOn && order.length >= R.mafia.min;
  // a random room + layout for every round
  if (DEBUG && process.env.CCH_ROOM) { const [k, i] = process.env.CCH_ROOM.split(':'); R = Rooms.getRoom(k, +i); } // test mode: force a layout
  else R = Rooms.pickRoom(lastRoom);
  lastRoom = { key: R.id, index: R.layoutIndex };
  // mafia: Mapper + Clue Keeper + everyone else a Runner, so the cat is tuned for that many Runners
  R = Rooms.tuneRoom(R, mafiaRound ? order.length - 2 : runnerCount(order.length)); // a gentler cat when there are more Runners
  cupboards = R.solids.filter(s => s.kind === 'cupboard');
  let truth = null, clues = null;
  for (const c of shuffle(cupboards)) { clues = makeClues(R, c.id); if (clues) { truth = c.id; break; } }
  if (!clues) { truth = pick(cupboards).id; clues = ['It is NOT the ' + cupboards.find(c => c.id !== truth).name.toLowerCase() + ' ' + R.noun + '.']; }
  const door = makeDoor();
  const deal = mafiaRound ? dealMafia(order, { clues, door, truth }) : null;
  const { runnerIds, roles } = deal || assign(order, rotation++, { clues, decoder: door.decoder });
  const guard = makeGuard(R.route, R.routeLoop, Rooms.spawnWaypoint(R).index, { x0: 1, x1: R.W - 2 });
  game = {
    mode: 'classic', parts: [{ t0: 0, room: R }],
    truth, runnerIds, roles, door,
    code: door.code,
    notes: [null, null, null], // symbols the runners have read so far
    unlocked: false,
    carrier: -1,               // index of the runner holding the croissant
    keyCool: 0,
    team: teamOf(order, runnerIds, roles), // (what everyone holds is shown on the team board)
    runners: runnerIds.map((id, i) => {
      const st = deal ? deal.spots[i] : R.starts[i % R.starts.length];
      return { id, x: st.x, y: st.y, input: { dx: 0, dy: 0 }, hid: false, seen: false, watch: 0, out: false, lostAt: 0 };
    }),
    guards: [guard],
    alarm: 0,
    stats: { wrong: 0, badCodes: 0, maxAlarm: 0, keys: 0, mdoor: false, part1: false },
    clues,
    frames: [], events: [], recT: 0, // for the end-of-round replay
    handed: new Set(),         // ids of Clue Keepers who left and whose clues went to someone else
    timeLimit: deal ? R.timeLimit + Math.min(R.mafia.extraCap, R.mafia.extraRunnerTime * (runnerIds.length - 1)) : R.timeLimit + R.extraRunnerTime * (runnerIds.length - 1),
    op: {}, cro: false,
    doorCool: 0
  };
  if (deal) { game.mafia = deal.m; game.cd = null; game.sec = new Map(); }
  game.timeLeft = game.timeLimit;
  game.intro = INTRO ? RULES.introTiming(game.team.length).total : 0;
  phase = 'playing';
  lastEnd = null;
  broadcastLobby();
  for (const p of players.values()) if (p.connected) { sendStart(p); if (game.mafia) sendSecret(p); }
  if (tooFew) toast(`🚪 Two rooms needs ${TWO_MIN} players, so this round is Classic.`);
  if (mafiaOn && !deal) toast(`😈 Mafia needs ${R.mafia.min} players, so this round is without it.`);
}

// The mafia deal (Classic, and later Part 2 of Two rooms): seats, who is a villain, every Runner's fact and
// the villains' tricks, and the start spots. Uses the current room R, its cupboards and the round's clues and door.
function dealMafia(order, { clues, door, truth }, t0 = 0) {
  const seats = Mafia.dealSeats(order, rotation++, lastVillains);
  lastVillains = seats.villains;
  const { keeper, rest } = Mafia.splitDecoder(door.decoder, door.noteSyms);
  const roles = Mafia.buildRoles(seats, { clues, keeper, labelIds: R.solids.filter(s => s.kind !== 'cupboard').map(s => s.id) });
  const facts = Mafia.makeFacts(seats.runnerIds, { keeper, rest, cups: cupboards, truth, noun: R.noun });
  // a hiding box is described by the nearest piece of furniture (anything but a container)
  const others = R.solids.filter(s => s.kind !== 'cupboard');
  const near = b => {
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    const d = s => Math.hypot(cx - Math.max(s.x, Math.min(cx, s.x + s.w)), cy - Math.max(s.y, Math.min(cy, s.y + s.h)));
    const best = others.reduce((a, s) => (!a || d(s) < d(a) ? s : a), null);
    return best ? best.name : 'wall';
  };
  const boxes = R.boxes.map(b => ({ x: b.x, y: b.y, near: near(b) }));
  const tricks = Mafia.makeTricks(seats.villains.filter(id => seats.runnerIds.includes(id)), { cups: cupboards, truth, notes: 3, boxes, noun: R.noun });
  const m = Mafia.create({ villains: seats.villains, facts, tricks, t0 });
  const spots = Mafia.startSpots(R.starts, seats.runnerIds.length, (x, y) => !blocked(x, y, R.runner.half, -1) && !R.boxes.some(b => inRect(x, y, b)));
  return { runnerIds: seats.runnerIds, roles, m, spots };
}

const teamOf = (order, runnerIds, roles) => order.map(p => ({
  id: p.id, name: p.name, avatar: p.avatar,
  isRunner: runnerIds.includes(p.id),
  runnerIndex: runnerIds.indexOf(p.id),
  types: (roles.get(p.id).advisors || []).map(a => a.type),
  holds: (roles.get(p.id).advisors || []).map(holding)
}));

// Two rooms, Part 1: two small rooms, two cats, two keys. Runner A (index 0) starts in the exit room.
function startTwo(order) {
  R = Two.pickTwoRoom(lastTwo);
  lastTwo = { key: R.id, index: R.layoutIndex };
  cupboards = R.solids.filter(s => s.kind === 'cupboard');
  const keySets = [0, 1].map(i => {
    const hr = Two.halfRoom(R, i);
    for (const id of shuffle(R.halves[i].cups)) {
      const st = makeClues(hr, id, { needPlace: true });
      if (st) return { room: i ? 'back' : 'exit', key: i ? 'exit' : 'door', id, statements: st };
    }
    const id = pick(R.halves[i].cups); // never happens with a validated layout
    return { room: i ? 'back' : 'exit', key: i ? 'exit' : 'door', id, statements: [] };
  });
  const rot = rotation++;
  const { runnerIds, roles } = assign(order, rot, { keySets }, true);
  game = {
    mode: 'two', part: 1, parts: [{ t0: 0, room: R }],
    keys: { door: keySets[0].id, exit: keySets[1].id }, keySets,
    kd: -1, ke: -1, dop: false,
    truth: null, runnerIds, roles, door: null, code: null,
    notes: [null, null, null], unlocked: false, carrier: -1, keyCool: 0,
    team: teamOf(order, runnerIds, roles),
    runners: runnerIds.map((id, i) => ({ id, x: R.starts[i].x, y: R.starts[i].y, input: { dx: 0, dy: 0 }, hid: false, seen: false, watch: 0, out: false, lostAt: 0 })),
    guards: [0, 1].map(i => makeGuard(R.halves[i].route, true, Two.spawnPoint(R, i).index, { x0: R.halves[i].x0, x1: R.halves[i].x1 })),
    alarm: 0,
    stats: { wrong: 0, badCodes: 0, maxAlarm: 0, keys: 0, mdoor: false, part1: false },
    clues: [],
    frames: [], events: [], recT: 0,
    handed: new Set(),
    timeLimit: R.timeLimit,
    op: {}, cro: false, doorCool: 0
  };
  game.timeLeft = game.timeLimit;
  game.intro = INTRO ? RULES.introTiming(game.team.length).total : 0;
  phase = 'playing';
  lastEnd = null;
  broadcastLobby();
  for (const p of players.values()) if (p.connected) sendStart(p);
}

// Two rooms, Part 2: both Runners are out of the two rooms. A Classic room (another theme), same team and jobs,
// same timer and alarm. The specialists' screens get the new room's clues, decoder card, map and route.
function startPart2() {
  const g = game;
  g.stats.part1 = true;
  ev('part2', R.exit.x + R.exit.w / 2, R.exit.y + R.exit.h / 2);
  // Mafia: the café of Part 2 is dealt afresh among everyone of the round who is still here
  const order = g.team.map(t => players.get(t.id)).filter(p => p && p.connected);
  const mafiaRound = mafiaOn && order.length >= R.mafia.min;
  if (mafiaRound) g.parts[g.parts.length - 1].runners = runnersInfo(); // the replay names Part 1's critters as they were
  R = Rooms.tuneRoom(Two.otherTheme(R.id), mafiaRound ? order.length - 2 : 2);
  cupboards = R.solids.filter(s => s.kind === 'cupboard');
  let truth = null, clues = null;
  for (const c of shuffle(cupboards)) { clues = makeClues(R, c.id); if (clues) { truth = c.id; break; } }
  if (!clues) { truth = pick(cupboards).id; clues = ['It is NOT the ' + cupboards.find(c => c.id !== truth).name.toLowerCase() + ' ' + R.noun + '.']; }
  const door = makeDoor();
  const labelable = R.solids.filter(s => s.kind !== 'cupboard').map(s => s.id);
  if (mafiaRound) {
    const deal = dealMafia(order, { clues, door, truth }, g.timeLimit - g.timeLeft);
    const bonus = Math.min(R.mafia.extraCap, R.mafia.extraRunnerTime * (deal.runnerIds.length - 2));
    g.timeLeft += bonus; g.timeLimit += bonus;
    Object.assign(g, {
      part: 2, truth, clues, door, code: door.code,
      notes: [null, null, null], unlocked: false, carrier: -1, cro: false, op: {}, keyCool: 0, doorCool: 0,
      kd: -1, ke: -1, dop: false,
      guards: [makeGuard(R.route, R.routeLoop, Rooms.spawnWaypoint(R).index, { x0: 1, x1: R.W - 2 })],
      runnerIds: deal.runnerIds, roles: deal.roles, team: teamOf(order, deal.runnerIds, deal.roles),
      runners: deal.runnerIds.map((id, i) => ({ id, x: deal.spots[i].x, y: deal.spots[i].y, input: { dx: 0, dy: 0 }, hid: false, seen: false, watch: 0, watchBy: new Map(), out: false, lostAt: 0 })),
      mafia: deal.m, cd: null, sec: new Map()
    });
    g.intro = INTRO ? RULES.introTiming(g.team.length).total : 0;
  } else {
  // same jobs as in Part 1 (including hand-overs): only what they hold changes.
  // Both room Mappers now see the whole café (someone who took over a second room keeps one map).
  for (const role of g.roles.values()) {
    const maps = (role.advisors || []).filter(a => a.type === 'map');
    if (maps.length > 1) role.advisors = role.advisors.filter(a => a.type !== 'map' || a === maps[0]);
    for (const a of role.advisors || []) {
      if (a.type === 'clue') {
        const cp = Math.min(a.parts, clues.length);
        a.statements = clues.filter((_, i) => i % cp === a.part % cp);
        if (!a.statements.length) a.statements = [clues[a.part % clues.length]];
        a.decoder = door.decoder.filter((_, i) => i % a.parts === a.part);
        a.decParts = a.parts; a.decPart = a.part;
        delete a.keySets;
      } else if (a.type === 'map') { a.labelIds = labelable; delete a.half; }
    }
  }
  for (const t of g.team) { const r = g.roles.get(t.id); if (r) t.holds = (r.advisors || []).map(holding); }
  Object.assign(g, {
    part: 2, truth, clues, door, code: door.code,
    notes: [null, null, null], unlocked: false, carrier: -1, cro: false, op: {}, keyCool: 0, doorCool: 0,
    kd: -1, ke: -1, dop: false,
    guards: [makeGuard(R.route, R.routeLoop, Rooms.spawnWaypoint(R).index, { x0: 1, x1: R.W - 2 })]
  });
  g.runners.forEach((rn, i) => {
    const st = R.starts[i % R.starts.length];
    Object.assign(rn, { x: st.x, y: st.y, out: false, input: { dx: 0, dy: 0 }, hid: false, seen: false, watch: 0, watchBy: new Map() });
  });
  }
  g.parts.push({ t0: r2(g.timeLimit - g.timeLeft), room: R });
  toast("🚪 You're out of the two rooms! Now the café: find the 🥐 and crack the door code.");
  if (mafiaOn && !mafiaRound) toast(`😈 Mafia needs ${R.mafia.min} players, so this round is without it.`);
  for (const p of players.values()) if (p.connected) { sendStart(p); if (g.mafia) sendSecret(p); }
}

const runnersInfo = () => game.runnerIds.map(id => {
  const rp = players.get(id);
  return { id, name: rp ? rp.name : '?', avatar: rp ? rp.avatar : '🐭' };
});

function sendStart(p, again) {
  if (!game) return;
  const role = game.roles.get(p.id) || { spectator: true, isRunner: false, runnerIndex: -1, advisors: [] };
  const msg = {
    t: 'start', round: roundNo, title: R.title, room: R, timeLimit: game.timeLimit,
    mode: game.mode, part: game.part, tl: r2(game.timeLeft), al: r2(game.alarm),
    runners: runnersInfo(),
    role, team: game.team,
    intro: r2(game.intro || 0) // seconds of the "who is who" intro still to go (0: the round is on)
  };
  if (game.part === 3) msg.need = R.snake.need;
  if (game.mafia) msg.mafia = 1;
  if (again) msg.again = 1; // the same round, new screens (a hand-over): no "who you are" card, no start sound
  if (DEBUG && game.part !== 3) msg.debug = game.part === 1 ? { keys: game.keys } : { code: game.code, truth: game.truth, decoder: game.door.decoder, noteSyms: game.door.noteSyms };
  if (DEBUG && game.mafia && msg.debug) {
    const m = game.mafia;
    msg.debug.mafia = { villains: [...m.villains], facts: Object.fromEntries(m.facts), tricks: Object.fromEntries([...m.tricks].map(([id, t]) => [id, { trig: t.trig, text: t.text }])) };
  }
  send(p, msg);
}

// What one player may know of the mafia round: their side, fact, trick and notes. Sent to them alone.
// Times are rounded up to whole seconds, so a secret only changes (and is only resent) about once a second.
function secretOf(id) {
  const g = game, m = g.mafia, elapsed = g.timeLimit - g.timeLeft;
  const s = Mafia.secretFor(m, id);
  s.partners = s.partners.map(v => { const vp = players.get(v); return { id: v, name: vp ? vp.name : '?', avatar: vp ? vp.avatar : '🐭' }; });
  s.crateIn = Math.ceil(Mafia.crateWait(m, id, elapsed));
  s.padIn = Math.ceil(s.padIn);
  if (s.trick) s.trick = Object.assign({}, s.trick, { wait: Math.ceil(s.trick.wait) });
  return Object.assign({ t: 'secret' }, s);
}
function sendSecret(p) {
  if (!game || !game.mafia) return;
  const sec = secretOf(p.id);
  game.sec.set(p.id, JSON.stringify(sec));
  send(p, sec);
}
// every tick: whoever's secret changed gets the new one
function sendChangedSecrets() {
  for (const t of game.team) {
    const p = players.get(t.id);
    if (p && p.connected && game.sec.get(t.id) !== JSON.stringify(secretOf(t.id))) sendSecret(p);
  }
}

function toast(text) { sendAll({ t: 'toast', text }); }

// a game event: every browser plays a sound / little animation for it, and the replay remembers it
function ev(k, x, y, extra) {
  const e = Object.assign({ k, x: r2(x), y: r2(y), at: r2(game.timeLimit - game.timeLeft) }, extra || {});
  game.events.push(e);
  sendAll(Object.assign({ t: 'ev' }, e));
}

function recordFrame() {
  const g = game, gd = g.guards[0];
  g.frames.push({
    t: r2(g.timeLimit - g.timeLeft),
    g: [r2(gd.x), r2(gd.y), GM[gd.mode]],
    gs: g.guards.map(c => [r2(c.x), r2(c.y), GM[c.mode]]),
    r: g.runners.map(rn => [r2(rn.x), r2(rn.y), (rn.hid ? 1 : 0) | (rn.seen ? 2 : 0) | (rn.out ? 4 : 0)])
  });
}

const runnerName = rn => { const p = players.get(rn.id); return p ? p.name : 'A Runner'; };
const runnerOf = id => game && game.runners.find(r => r.id === id);

// The mafia part of the end message; also puts the personal tally on the board (not when the round was called off).
function mafiaResult(reason) {
  const g = game, m = g.mafia;
  // (a late joiner who took a Runner's seat leaves the old player a spectator: no seat, no points, no tally)
  const seats = new Map(g.team.filter(t => t.isRunner || t.types.length).map(t => [t.id, t.isRunner ? 'runner' : t.types[0] === 'map' ? 'map' : 'clue']));
  const nameOf = id => { const t = g.team.find(x => x.id === id); return t ? t.name : '?'; };
  const who = t => ({ id: t.id, name: t.name, avatar: t.avatar });
  const res = {
    villains: g.team.filter(t => m.villains.has(t.id)).map(t => Object.assign(who(t), { seat: seats.get(t.id) })),
    winner: reason === 'left' ? null : reason === 'win' ? 'crew' : 'villains',
    locked: [...m.locked].map(nameOf),
    tricks: (g.loLog || []).map(l => ({ by: nameOf(l.id), at: l.at })),
    points: []
  };
  if (reason === 'left') return res;
  const pts = Mafia.points(m, seats, reason);
  res.points = pts.map(p => Object.assign(who(g.team.find(t => t.id === p.id)), { side: p.side, pts: p.pts, parts: p.parts }));
  const won = new Map(Mafia.outcome(m, [...seats.keys()], reason).map(o => [o.id, o.won]));
  g.mafiaRows = res.points.map(p => ({ id: p.id, name: p.name, avatar: p.avatar, side: p.side, won: !!won.get(p.id), pts: p.pts })); // onto the board when the round is over
  return res;
}

// The team's result for the round: scored and added to the board, and the end message is built (not sent).
// Two rooms keeps it while Part 3 is played; everything else sends it right away (endGame).
function teamResult(reason, who) {
  const g = game;
  recordFrame();
  const names = g.runners.map(runnerName);
  const win = reason === 'win';
  const inPart1 = g.part === 1;
  const score = Score.scoreRound({
    win, notes: g.notes.filter(Boolean).length, unlocked: !inPart1 && g.unlocked, cro: g.cro,
    wrong: g.stats.wrong, badCodes: g.stats.badCodes, timeLeft: g.timeLeft, maxAlarm: g.stats.maxAlarm,
    keys: g.stats.keys, mdoor: g.stats.mdoor, part1: g.stats.part1
  });
  const time = Math.round(g.timeLimit - g.timeLeft);
  const first = g.parts[0].room;
  Score.addRound(board, {
    round: roundNo, room: g.mode === 'two' ? '🚪 Two rooms: ' + first.title : R.title,
    layout: g.mode === 'two' ? first.layoutName + (g.part === 2 ? ' + ' + R.title : '') : R.layoutName,
    win, reason, time, pts: score.pts, stars: score.stars
  });
  const mafia = g.mafia ? mafiaResult(reason) : null;
  const truth = cupboards.find(c => c.id === g.truth);
  const keyName = id => { const c = first.solids.find(s => s.id === id); return c ? c.name : ''; };
  lastEnd = {
    t: 'end', reason, win,
    tl: Math.max(0, Math.round(g.timeLeft)), alarm: Math.round(g.alarm),
    runnerName: who || (names.length > 1 ? names.slice(0, -1).join(', ') + ' & ' + names[names.length - 1] : names[0]),
    runnerCount: names.length,
    score, board,
    // everything that was secret, so the team can see what really happened
    reveal: {
      truth: g.truth, truthName: truth && !inPart1 ? truth.name : '', noun: R.noun, code: g.code,
      noteSyms: g.door ? g.door.noteSyms : [], decoder: g.door ? g.door.decoder : [], clues: g.clues,
      keys: g.mode === 'two' ? {
        noun: first.noun, door: keyName(g.keys.door), exit: keyName(g.keys.exit), doorId: g.keys.door, exitId: g.keys.exit,
        doorClues: g.keySets[0].statements, exitClues: g.keySets[1].statements
      } : undefined
    },
    replay: {
      every: FRAME_EVERY, duration: time, frames: g.frames.slice(), events: g.events.slice(), runners: runnersInfo(), route: R.route,
      parts: g.parts.map(p => (p.runners ? { t0: p.t0, room: p.room, runners: p.runners } : { t0: p.t0, room: p.room }))
    }
  };
  if (mafia) { // the reveal: who the villains were, what they did, and the personal points. (Only now, never during the round.)
    lastEnd.mafia = mafia;
    let n = 0;
    lastEnd.replay.events = lastEnd.replay.events.map(e => (e.k === 'lo' && mafia.tricks[n] ? Object.assign({}, e, { by: mafia.tricks[n++].by }) : e));
  }
  return lastEnd;
}

function endGame(reason, who) {
  if (phase !== 'playing') return;
  teamResult(reason, who);
  if (game.mafiaRows) Score.addMafia(board, game.mafiaRows);
  phase = 'ended';
  sendAll(lastEnd);
  broadcastLobby();
}

// ---------- Two rooms, Part 3: the Snake Pit ----------
// Only after the café is won. The team result is already on the board; now every player of the round is a
// critter, every critter for themselves: grab `need` crumbs, then dive into a mouse hole before the snake gets you.
function startPart3() {
  const g = game;
  R = Snake.buildArena();
  const S = R.snake;
  const ids = g.team.map(t => t.id).filter(id => players.get(id)); // offline ones too: back within the grace time, they play
  g.part = 3;
  if (g.mafia) { g.mafia = null; g.cd = null; g.sec = null; } // the Snake Pit is plain
  g.runnerIds = ids;
  g.roles = new Map(ids.map((id, i) => [id, { isRunner: true, runnerIndex: i, advisors: [] }]));
  g.runners = ids.map((id, i) => {
    const st = R.starts[i % R.starts.length];
    // st: 0 inside, 1 safe, 2 out (why: 'caught' | 'time' | 'left'); k: crumbs; pl: escape place
    return { id, x: st.x, y: st.y, input: { dx: 0, dy: 0 }, out: false, st: 0, k: 0, pl: 0, why: null, lostAt: 0 };
  });
  g.snake = Snake.makeSnake(R);
  g.crumbs = [];
  const target = Snake.crumbTarget(ids.length);
  while (g.crumbs.length < target) { const c = spawnCrumbNow(); if (!c) break; g.crumbs.push(c); }
  g.timeLimit = g.timeLeft = DEBUG && process.env.CCH_SNAKE_TIME ? +process.env.CCH_SNAKE_TIME : S.time;
  g.order = [];
  g.intro = INTRO ? S.intro : 0;
  broadcastLobby();
  for (const p of players.values()) if (p.connected) sendStart(p);
}

// a new crumb away from the snake's head, the holes, the other crumbs and the critters still inside
function spawnCrumbNow() {
  const g = game;
  return Snake.spawnCrumb(R, { head: g.snake.trail[0], points: g.crumbs.concat(g.runners.filter(rn => rn.st === 0)) });
}

function snakeState() {
  const g = game, S = R.snake, head = g.snake.trail[0];
  return {
    t: 's', part: 3, tl: r2(g.timeLeft), need: S.need,
    rs: g.runners.map(rn => {
      const p = players.get(rn.id);
      return { x: r2(rn.x), y: r2(rn.y), o: rn.st ? 1 : 0, c: p && p.connected ? 1 : 0, k: rn.k, st: rn.st, pl: rn.pl };
    }),
    sn: Snake.body(g.snake).map(q => [r2(q.x), r2(q.y)]),
    cr: g.crumbs.map(c => [r2(c.x), r2(c.y)]),
    gx: r2(head.x), gy: r2(head.y), cats: []
  };
}

const PLACE = n => n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th');

function updateSnake(dt) {
  const g = game, S = R.snake, h = R.runner.half;
  const inside = () => g.runners.filter(rn => rn.st === 0);
  // critters move (the snake does not block them: touching it is what catches them)
  for (const rn of inside()) {
    const { dx, dy } = rn.input;
    if (!dx && !dy) continue;
    const step = R.runner.speed * dt / Math.hypot(dx, dy);
    const nx = rn.x + dx * step; if (!blocked(nx, rn.y, h, -1)) rn.x = nx;
    const ny = rn.y + dy * step; if (!blocked(rn.x, ny, h, -1)) rn.y = ny;
  }
  // crumbs: picked up by walking over them, replaced at once
  for (const rn of inside()) {
    const i = g.crumbs.findIndex(c => Math.hypot(c.x - rn.x, c.y - rn.y) < S.pickReach);
    if (i < 0) continue;
    g.crumbs.splice(i, 1);
    rn.k++;
    ev('crumb', rn.x, rn.y, { i: g.runners.indexOf(rn), n: rn.k });
    const c = spawnCrumbNow(); if (c) g.crumbs.push(c);
  }
  // the snake hunts, eats crumbs (and grows), catches critters
  Snake.stepSnake(g.snake, Snake.pickTarget(g.snake, g.runners, g.crumbs), R, dt);
  const head = g.snake.trail[0];
  const eaten = g.crumbs.findIndex(c => Math.hypot(c.x - head.x, c.y - head.y) < S.eatReach);
  if (eaten >= 0) {
    g.crumbs.splice(eaten, 1);
    Snake.grow(g.snake);
    const c = spawnCrumbNow(); if (c) g.crumbs.push(c);
  }
  for (const rn of inside()) {
    const i = g.runners.indexOf(rn);
    if (rn.k >= S.need && R.holes.some(o => Math.hypot(o.x - rn.x, o.y - rn.y) < S.holeReach)) {
      rn.st = 1; rn.input = { dx: 0, dy: 0 };
      g.order.push(rn.id);
      rn.pl = g.order.length;
      ev('safe', rn.x, rn.y, { i, pl: rn.pl });
      toast(`🎉 ${runnerName(rn)} escaped! (${PLACE(rn.pl)})`);
    } else if (catSees && Snake.hits(g.snake, rn.x, rn.y, h)) {
      rn.st = 2; rn.why = 'caught'; rn.input = { dx: 0, dy: 0 };
      ev('caught', rn.x, rn.y, { i });
      toast(`🐍 The snake got ${runnerName(rn)}!`);
    }
  }
  g.timeLeft -= dt;
  if (!inside().length || g.timeLeft <= 0) { g.timeLeft = Math.max(0, g.timeLeft); return endSnake(); }
  sendAll(snakeState());
}

// Part 3 is over: everyone still inside is left behind; the tally and the end message get the result
function endSnake() {
  if (phase !== 'playing') return;
  const g = game;
  for (const rn of g.runners) if (rn.st === 0) { rn.st = 2; rn.why = 'time'; }
  sendAll(snakeState());
  const who = rn => { const p = players.get(rn.id); return { id: rn.id, name: p ? p.name : '?', avatar: p ? p.avatar : '🐭' }; };
  Score.addSnake(board, g.runners.map(rn => Object.assign(who(rn), { escaped: rn.st === 1 })));
  if (g.mafiaRows) Score.addMafia(board, g.mafiaRows); // a Two-rooms mafia tally waits for the end, so the lobby never shows the villains early
  lastEnd = Object.assign(g.teamEnd, {
    snake: {
      order: g.order.map(id => who(g.runners.find(rn => rn.id === id))),
      left: g.runners.filter(rn => rn.st === 2).map(rn => Object.assign(who(rn), { why: rn.why }))
    },
    board
  });
  phase = 'ended';
  sendAll(lastEnd);
  broadcastLobby();
}

// Part 3: a critter whose player dropped stands still; not back within `grace` seconds: left behind
function checkSnakeDrops(now) {
  const grace = (DEBUG && process.env.CCH_SNAKE_GRACE ? +process.env.CCH_SNAKE_GRACE : R.snake.grace) * 1000;
  for (const rn of game.runners) {
    const rp = players.get(rn.id);
    if (rn.st === 0 && (!rp || !rp.connected)) {
      rn.input = { dx: 0, dy: 0 };
      if (!rn.lostAt) rn.lostAt = now;
      if (now - rn.lostAt > grace) { rn.st = 2; rn.why = 'left'; toast(`🔌 ${runnerName(rn)} lost their connection and is left behind.`); }
    } else rn.lostAt = 0;
  }
}

const dist = (x, y, p) => Math.hypot(x - p.x, y - p.y);

// ----- the mafia café: private toasts, locked Runners, lights-out and the croissant changing hands -----
function tell(rn, text) { const p = players.get(rn.id); if (p) send(p, { t: 'toast', text }); }
const isLocked = rn => !!(game.mafia && game.mafia.locked.has(rn.id));
const clock = s => { s = Math.ceil(s); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
// a villain's action may switch the lights off for everyone (but their own light)
// (after a random 1-2 s, so it cannot be linked to the named toast of the action itself; test mode: CCH_LO_DELAY, default 0)
function mafiaTrigger(rn, action) {
  const delay = DEBUG ? +(process.env.CCH_LO_DELAY || 0) : 1 + Math.random();
  if (Mafia.trigger(game.mafia, rn.id, action, delay)) announceDark();
}
function announceDark() {
  const m = game.mafia;
  if (!m.loStart) return;
  m.loStart = false;
  (game.loLog = game.loLog || []).push({ id: m.loBy, at: r2(game.timeLimit - game.timeLeft) }); // (who did it: only for the end screen)
  ev('lo', 0, 0);
  toast('💡 The lights went out!');
}
// the croissant: next to its carrier, or lying where a locked carrier dropped it
function croissantReach(rn, ridx) {
  const g = game;
  return RULES.croissantTargets({
    mf: 1, car: g.carrier, cd: g.cd,
    rs: g.runners.map(r => ({ x: r.x, y: r.y, o: r.out ? 1 : 0 })),
    lockedIdx: g.runners.map((r, i) => (g.mafia.locked.has(r.id) ? i : -1)).filter(i => i >= 0)
  }, ridx, rn.x, rn.y, R.mafia.takeRange);
}
// the lock-up vote: who votes (everyone of the round who is here, not locked, not the accused)
const eligibleFor = target => game.team.filter(t => { const p = players.get(t.id); return p && p.connected && t.id !== target && !game.mafia.locked.has(t.id); }).map(t => t.id);
const nameOfId = id => { const p = players.get(id); return p ? p.name : 'A player'; };
// res: what Mafia.cast / Mafia.tick said about the vote on `target`
function settleVote(res, target, by) {
  const g = game;
  if (res === 'locked') {
    toast(`🔒 ${nameOfId(target)} is locked up!`);
    const rn = runnerOf(target);
    if (rn) {
      rn.input = { dx: 0, dy: 0 };
      if (g.runners[g.carrier] === rn) { g.cd = { x: r2(rn.x), y: r2(rn.y) }; g.carrier = -1; } // the croissant stays where they stood
    }
    passLockedDesk(target, by);
  } else if (res === 'failed') toast(`🔓 Not enough votes: ${nameOfId(target)} stays free.`);
}
const WHY_NOT = { busy: 'A vote is already running.', locked: 'Locked players cannot start a vote or be voted on.', self: 'You cannot lock yourself up.' };
function startLockVote(p, target) {
  const g = game, m = g.mafia;
  if (!inRound(p.id) || !inRound(target)) return;
  const why = Mafia.startVote(m, p.id, target, eligibleFor(target));
  if (!why) { // (the starter's yes may already be enough in a tiny round)
    settleVote(Mafia.cast(m, p.id, true, eligibleFor(target)), target, p.id);
    return;
  }
  send(p, { t: 'toast', text: why === 'cool' ? `🔒 You can start another vote in ${Math.ceil(m.voteCool.get(p.id))} s.` : WHY_NOT[why] });
}
function castBallot(p, yes) {
  const m = game.mafia, v = m.vote;
  if (!v || !inRound(p.id) || p.id === v.by) return; // the starter always counts as yes
  settleVote(Mafia.cast(m, p.id, !!yes, eligibleFor(v.target)), v.target, v.by);
}
// A locked-up Mapper or Clue Keeper loses their screen: the map or the clues (with the decoder card) go to
// whoever started the vote, or, if they can't take it, to a random free Runner. That may well be a villain
// who talked the crew into it. The locked player keeps their seat (for the points), but sees nothing more.
function passLockedDesk(lockedId, byId) {
  const g = game, m = g.mafia, role = g.roles.get(lockedId);
  const list = (role && role.advisors) || [];
  if (!list.length) return;
  const free = id => { const p = players.get(id), rn = runnerOf(id); return !!(p && p.connected && id !== lockedId && inRound(id) && !m.locked.has(id) && !(rn && rn.out)); };
  let to = free(byId) ? byId : null;
  if (!to) { const rs = g.runners.filter(r => free(r.id)); if (rs.length) to = rs[Math.floor(Math.random() * rs.length)].id; }
  if (!to) return; // nobody can take it: the locked player keeps it
  const dest = g.roles.get(to);
  role.advisors = [];
  dest.advisors.push(...list.map(a => Object.assign({}, a)));
  const lt = g.team.find(t => t.id === lockedId), tt = g.team.find(t => t.id === to);
  if (lt) lt.holds = []; // (their types stay: that is their seat)
  if (tt) { tt.types = [...new Set(dest.advisors.map(a => a.type))]; tt.holds = dest.advisors.map(holding); }
  const what = list.some(a => a.type === 'clue') ? '📜 the clues and decoder card' : '🗺️ the map';
  toast(`${what.slice(0, 2)} ${nameOfId(lockedId)} is locked up, so ${nameOfId(to)} now holds ${what.slice(3)}.`);
  for (const id of [lockedId, to]) { const p = players.get(id); if (p && p.connected) { sendStart(p, true); sendSecret(p); } }
  for (const p of players.values()) if (p.id !== lockedId && p.id !== to) send(p, { t: 'roster', runners: runnersInfo(), team: g.team });
}
function takeCroissant(rn, ridx, t) {
  const g = game;
  if (t.k === 'take') toast(`🥐 ${runnerName(rn)} took the croissant from ${runnerName(g.runners[g.carrier])}`);
  else g.cd = null;
  g.carrier = ridx;
}

function doInteract(rn, ridx) {
  if (rn.out || isLocked(rn)) return;
  const many = game.runners.length > 1;
  const who = many ? runnerName(rn) + ': ' : '';
  const mf = game.mafia;
  // everything within reach: sticky notes, the door keypad, containers. The closest one wins.
  const t = RULES.interactTarget(R, rn.x, rn.y, mf ? croissantReach(rn, ridx) : null);
  if (!t) return;
  if (game.part === 1) return interactTwo(rn, ridx, t, who);
  if (t.k === 'take' || t.k === 'pick') return takeCroissant(rn, ridx, t);

  if (t.k === 'note') {
    const i = t.i;
    if (mf) { // mafia notes are private to their reader: only the name and the number go to the table
      let mine = mf.notes.get(rn.id);
      if (!mine) { mine = [null, null, null]; mf.notes.set(rn.id, mine); }
      if (!mine[i]) Mafia.did(mf, rn.id, 'note');
      mine[i] = game.door.noteSyms[i];
      game.notes[i] = game.door.noteSyms[i]; // (for the score and the end screen; never broadcast in a mafia round)
      ev('note', R.notes[i].x, R.notes[i].y, { i: ridx, n: i });
      toast(`📝 ${runnerName(rn)} read note ${i + 1}`);
      return mafiaTrigger(rn, { k: 'note', i });
    }
    if (game.notes[i]) { toast(`📝 Note ${i + 1} is already read: ${game.notes[i]}`); return; }
    game.notes[i] = game.door.noteSyms[i];
    ev('note', R.notes[i].x, R.notes[i].y, { i: ridx, n: i });
    toast(`📝 ${who}Note ${i + 1} says ${game.notes[i]}. What does it mean? Ask the Clue Keeper!`);
    return;
  }
  if (t.k === 'pad') {
    if (game.unlocked) toast('🔓 The door lock is already open.');
    else if (mf && Mafia.padWait(mf, rn.id) > 0) tell(rn, `🔢 The keypad ignores you for ${Math.ceil(Mafia.padWait(mf, rn.id))} s.`);
    else {
      const p = players.get(rn.id);
      if (p) send(p, { t: 'keypad' });
      if (mf) mafiaTrigger(rn, { k: 'pad' });
    }
    return;
  }
  const best = t.s;
  if (game.op[best.id]) { // (a villain's trick crate can be used again: no minute, no alarm)
    toast('You already checked that one 👍');
    if (mf) mafiaTrigger(rn, { k: 'cup', id: best.id });
    return;
  }
  const elapsed = game.timeLimit - game.timeLeft;
  if (mf) { // one container per Runner per café minute
    const wait = Mafia.crateWait(mf, rn.id, elapsed);
    if (wait > 0) return tell(rn, `🐾 You can open another one in ${clock(wait)}`);
    Mafia.crateUsed(mf, rn.id, elapsed);
  }
  if (best.id === game.truth) {
    if (mf) { Mafia.did(mf, rn.id, 'found'); mf.croFound = true; }
    game.op[best.id] = 'croissant';
    game.cro = true;
    game.carrier = ridx;
    ev('found', best.x + 0.5, best.y + 0.5, { i: ridx, id: best.id });
    toast(`🥐 ${who}Got the golden croissant! Sneak to the EXIT door!`);
  } else {
    if (mf && mf.villains.has(rn.id)) Mafia.did(mf, rn.id, 'sabotage');
    wrongContainer(rn, ridx, best, who);
  }
  if (mf) mafiaTrigger(rn, { k: 'cup', id: best.id });
}

// an empty container: noise, alarm, and the cat of that room comes to look
function wrongContainer(rn, ridx, best, who) {
  game.op[best.id] = 'empty';
  if (game.mafia) { game.mafia.emptyTotal++; if (!game.mafia.villains.has(rn.id)) game.mafia.emptyByCrew++; }
  game.alarm = Math.min(100, game.alarm + R.wrongPenalty);
  guardAt(best.x + 0.5).alert = R.alertSeconds;
  game.stats.wrong++;
  ev('wrong', best.x + 0.5, best.y + 0.5, { i: ridx, id: best.id });
  noise(rn.x, rn.y);
  toast(`😿 ${who}The ${best.name.toLowerCase()} ${R.noun} is empty! Noise: +${R.wrongPenalty} alarm and the guard is on ALERT!`);
}

// Part 1 of Two rooms: containers hide the two keys, the middle door and the exit open with them
function interactTwo(rn, ridx, t, who) {
  const g = game;
  if (t.k === 'mdoor') {
    if (g.dop) toast('🚪 The middle door is already open.');
    else if (g.kd === ridx) {
      g.dop = true; g.kd = -1; g.stats.mdoor = true;
      ev('mdoor', R.door.x, R.door.y, { i: ridx });
      toast(`🚪 ${who}The middle door is open! ${runnerName(g.runners[1])} can come through (but nobody can go the other way).`);
    } else toast('🔒 The middle door is locked. Its key is hidden in the exit room.');
    return;
  }
  if (t.k === 'pad') {
    if (g.unlocked) toast('🔓 The exit is already open. Both of you, get out!');
    else if (g.ke === ridx) {
      g.unlocked = true; g.ke = -1;
      ev('unlock', R.keypad.x, R.keypad.y, { i: ridx });
      toast(`🔓 ${who}The exit is open! Both Runners have to get out.`);
    } else toast('🔒 The exit is locked. Its key is hidden in the back room.');
    return;
  }
  if (t.k !== 'cup') return;
  const best = t.s;
  if (g.op[best.id]) { toast('You already checked that one 👍'); return; }
  const key = best.id === g.keys.door ? 'door' : best.id === g.keys.exit ? 'exit' : null;
  if (!key) return wrongContainer(rn, ridx, best, who);
  g.op[best.id] = 'key';
  if (key === 'door') g.kd = ridx; else g.ke = ridx;
  g.stats.keys++;
  ev('key', best.x + 0.5, best.y + 0.5, { i: ridx, id: best.id, key });
  toast(key === 'door' ? `🔑 ${who}Found the key to the middle door! Open it for your teammate.`
    : `🔑 ${who}Found the exit key! Get through the middle door and unlock the exit.`);
}

function tryCode(rn, raw) {
  if (rn.out || game.unlocked || game.part === 1) return;
  const p = players.get(rn.id);
  if (dist(rn.x, rn.y, R.keypad) > R.keypadRange) { toast('You are too far from the keypad.'); return; }
  const mf = game.mafia;
  if (mf && Mafia.padWait(mf, rn.id) > 0) return tell(rn, `🔢 The keypad ignores you for ${Math.ceil(Mafia.padWait(mf, rn.id))} s.`);
  if (game.keyCool > 0) return;
  const code = String(raw || '').replace(/\D/g, '').slice(0, 3);
  if (code.length < 3) return;
  if (mf && mf.firstCode === null) mf.firstCode = code === game.code; // the first try in the café, by anyone
  if (code === game.code) {
    if (mf) Mafia.did(mf, rn.id, 'code');
    game.unlocked = true;
    ev('unlock', R.keypad.x, R.keypad.y, { i: game.runners.indexOf(rn) });
    toast('🔓 Click! The door lock opens.' + (game.cro ? ' Now get out!' : ' Now find the golden croissant!'));
    if (p) send(p, { t: 'keypad', result: 'ok' });
  } else {
    game.keyCool = R.keypadCooldown;
    game.alarm = Math.min(100, game.alarm + R.badCodePenalty);
    const gk = guardAt(rn.x);
    gk.alert = Math.max(gk.alert, R.alertSeconds / 2);
    game.stats.badCodes++;
    if (mf) { Mafia.padBad(mf, rn.id); if (mf.villains.has(rn.id)) Mafia.did(mf, rn.id, 'sabotage'); }
    ev('badcode', R.keypad.x, R.keypad.y, { i: game.runners.indexOf(rn) });
    noise(rn.x, rn.y);
    toast(`🔢 Wrong code! The keypad buzzes loudly: +${R.badCodePenalty} alarm.`);
    if (p) send(p, { t: 'keypad', result: 'bad' });
  }
}

// ---------- the guard cat ----------
// patrol: walks its route. chase: saw a Runner and runs after them. sit: washes its paws after a touch.
// investigate: heard a noise and goes to look. search: looks around where the noise was.
// return: walks back to the nearest stop of its route.
// something made a sound at (x, y): the cat goes to look (unless it is busy chasing someone or sitting)
function noise(x, y) {
  const gd = guardAt(x);
  if (gd.mode === 'chase' || gd.mode === 'sit') return;
  gd.mode = 'investigate'; gd.tx = intoZone(gd, x); gd.ty = y; gd.pause = 0;
}
// is x inside this cat's room? (Classic: the whole room)
const inZone = (gd, x) => x >= gd.zone.x0 && x < gd.zone.x1 + 1;
// the closest x inside this cat's room (a cat never walks into the middle door)
const intoZone = (gd, x) => Math.max(gd.zone.x0 + 0.3, Math.min(gd.zone.x1 + 0.7, x));
// the cat of the room this x position is in (Classic: the only cat). In the middle doorway: the nearest room's cat
function guardAt(x) {
  const gap = gd => Math.max(0, gd.zone.x0 - x, x - (gd.zone.x1 + 1));
  return game.guards.find(gd => inZone(gd, x)) || game.guards.slice().sort((a, b) => gap(a) - gap(b))[0];
}

// one cat: patrol -> (spots someone) chase -> (touches them) sit -> return to its route
function moveCat(gd, dt) {
  const alert = gd.alert > 0;
  if (alert) gd.alert = Math.max(0, gd.alert - dt);
  gd.calm = Math.max(0, gd.calm - dt);
  const route = gd.route;
  if (gd.mode === 'chase') {
    const tr = gd.target;
    // while chasing, the cat keeps its eyes on its target (no cone), until it loses sight of them
    // a Runner who left the cat's room (through the middle door) is out of its reach
    const track = !tr.out && !tr.hid && inZone(gd, tr.x) && Math.hypot(tr.x - gd.x, tr.y - gd.y) <= R.guard.range + 1 && losClear(gd.x, gd.y, tr.x, tr.y);
    if (track) { gd.tx = intoZone(gd, tr.x); gd.ty = tr.y; gd.lost = 0; } else gd.lost += dt;
    gd.chaseT += dt;
    if (gd.lost > R.chaseLose || gd.chaseT > R.chaseMax || tr.out) { ev('lost', gd.x, gd.y); stopChase(gd); }
    else moveGuard(gd, stepToward(gd.x, gd.y, gd.tx, gd.ty), R.chaseSpeed * (alert ? 1.1 : 1) * dt);
  } else if (gd.mode === 'sit') {
    gd.sit -= dt;
    if (gd.sit <= 0) stopChase(gd);
  } else if (gd.mode === 'investigate') {
    // heard a noise: walk over there (around the furniture), then look around
    const step = R.guard.investigateSpeed * dt;
    if (Math.hypot(gd.tx - gd.x, gd.ty - gd.y) <= step) { gd.mode = 'search'; gd.modeT = R.guard.searchTime; gd.scanT = 0; }
    else moveGuard(gd, stepToward(gd.x, gd.y, gd.tx, gd.ty), step);
  } else if (gd.mode === 'search') {
    gd.modeT -= dt; gd.scanT += dt;
    if (gd.modeT <= 0) { stopChase(gd); gd.calm = 0; } // back to its route, eyes open
  } else if (gd.mode === 'return') {
    const tg = route[gd.next];
    const step = R.guard.speed * dt;
    if (Math.hypot(tg.x - gd.x, tg.y - gd.y) <= step) gd.mode = 'patrol'; // the patrol code below handles the arrival
    else moveGuard(gd, stepToward(gd.x, gd.y, tg.x, tg.y), step);
  }
  if (gd.mode === 'patrol') {
    if (gd.pause > 0) {
      // on alert the guard barely stops and scans faster
      const k = alert ? 4 : 1;
      gd.pause -= dt * k; gd.scanT += dt * k;
      if (gd.pause < 0) gd.pause = 0;
    } else {
      const tg = route[gd.next];
      const ddx = tg.x - gd.x, ddy = tg.y - gd.y;
      const d = Math.hypot(ddx, ddy);
      const step = R.guard.speed * (alert ? R.alertSpeed : 1) * dt;
      if (d <= step) {
        gd.x = tg.x; gd.y = tg.y; gd.pause = tg.pause; gd.scanT = 0;
        if (!gd.routeLoop && (gd.next + gd.dir < 0 || gd.next + gd.dir >= route.length)) gd.dir = -gd.dir; // turn around
        gd.next = (gd.next + gd.dir + route.length) % route.length;
        const nt = route[gd.next];
        gd.base = Math.atan2(nt.y - gd.y, nt.x - gd.x);
      } else {
        gd.x += ddx / d * step; gd.y += ddy / d * step;
        gd.base = Math.atan2(ddy, ddx);
      }
    }
  }
  gd.ang = gd.base + (gd.mode === 'search' ? Math.sin(gd.scanT * 2.6) * 1.5 // a wide look left and right
    : gd.mode === 'patrol' && gd.pause > 0 ? Math.sin(gd.scanT * 2.2) * 0.7 : 0);
  return alert;
}

// what one cat sees: every runner who is still in the room can be spotted. Being seen costs nothing yet:
// after the "?" moment the cat starts chasing, and only a touch raises the alarm.
// Returns true while the cat is staring at someone but not sure yet.
function catLooks(gd, alert, dt) {
  const g = game;
  const range = R.guard.range + (alert ? R.alertRangeBonus : 0);
  const looking = gd.mode !== 'chase' && gd.mode !== 'sit';
  let watched = false;
  for (const rn of g.runners) {
    if (rn.out) continue;
    const p = players.get(rn.id);
    const d = Math.hypot(rn.x - gd.x, rn.y - gd.y);
    let inView = false;
    if (catSees && looking && !gd.calm && p && p.connected && !rn.hid && d <= range && inZone(gd, rn.x)) { // a frozen (disconnected) Runner is left alone
      const inCone = d < R.closeSense || Math.abs(angDiff(Math.atan2(rn.y - gd.y, rn.x - gd.x), gd.ang)) <= R.guard.half;
      inView = inCone && losClear(gd.x, gd.y, rn.x, rn.y);
    }
    // "Huh?": the cat needs a moment before it is sure, so a Runner can still duck away
    const w = rn.watchBy.get(gd) || 0;
    const nw = inView ? w + dt : Math.max(0, w - 2 * dt);
    rn.watchBy.set(gd, nw);
    if (inView && nw >= R.spotDelay && gd.mode !== 'chase') {
      gd.mode = 'chase'; gd.target = rn; gd.tx = rn.x; gd.ty = rn.y; gd.lost = 0; gd.chaseT = 0; gd.pause = 0;
      rn.watchBy.set(gd, 0);
      ev('spotted', gd.x, gd.y, { i: g.runners.indexOf(rn) });
      toast(`🙀 The cat spotted ${runnerName(rn)} and is chasing! Run, or hide in a 📦 box!`);
    } else if (nw > 0) watched = true;
  }
  return gd.mode === 'chase' ? false : watched;
}

function update(dt) {
  const g = game;
  // the "who is who" intro: nothing moves and the clock stands still
  if (g.intro > 0) { g.intro = Math.max(0, g.intro - dt); return; }
  if (g.part === 3) return updateSnake(dt);
  // runner movement
  for (const rn of g.runners) {
    if (rn.out || isLocked(rn)) continue;
    const { dx, dy } = rn.input;
    if (dx || dy) {
      const len = Math.hypot(dx, dy);
      const step = R.runner.speed * dt / len;
      const h = R.runner.half;
      const who = g.runners.indexOf(rn);
      const nx = rn.x + dx * step;
      if (!blocked(nx, rn.y, h, who)) rn.x = nx;
      const ny = rn.y + dy * step;
      if (!blocked(rn.x, ny, h, who)) rn.y = ny;
    }
  }
  for (const rn of g.runners) {
    if (!rn.watchBy) rn.watchBy = new Map();
    if (rn.out) { rn.hid = false; rn.watchBy.clear(); continue; }
    const was = rn.hid;
    rn.hid = R.boxes.some(b => inRect(rn.x, rn.y, b));
    if (rn.hid && !was && g.mafia) mafiaTrigger(rn, { k: 'box', i: R.boxes.findIndex(b => inRect(rn.x, rn.y, b)) });
  }
  // every cat moves and looks around
  let watched = false;
  const alerts = g.guards.map(gd => {
    const alert = moveCat(gd, dt);
    if (catLooks(gd, alert, dt)) watched = true;
    return alert;
  });
  let seenCount = 0;
  for (const rn of g.runners) {
    rn.watch = Math.max(0, ...rn.watchBy.values());
    rn.seen = g.guards.some(gd => gd.mode === 'chase' && gd.target === rn);
    if (rn.seen) { seenCount++; rn.watch = 0; }
  }
  // a touch: only a chasing cat can catch someone (sneaking right behind a patrolling cat is fine)
  for (const gd of g.guards) {
    if (gd.mode !== 'chase') continue;
    const caught = g.runners.find(rn => !rn.out && !rn.hid && Math.hypot(rn.x - gd.x, rn.y - gd.y) <= R.touchRange &&
      players.get(rn.id) && players.get(rn.id).connected);
    if (caught && catSees) {
      g.alarm = Math.min(100, g.alarm + R.touchPenalty);
      gd.mode = 'sit'; gd.sit = R.sitTime; gd.target = null;
      caught.seen = g.guards.some(o => o.mode === 'chase' && o.target === caught);
      if (!caught.seen) seenCount = Math.max(0, seenCount - 1);
      ev('pounce', caught.x, caught.y, { i: g.runners.indexOf(caught) });
      toast(`🐾 The cat caught ${runnerName(caught)}! +${R.touchPenalty} alarm. It sits down to wash its paws: get away!`);
    }
  }
  g.timeLeft -= dt;
  g.doorCool = Math.max(0, g.doorCool - dt);
  g.keyCool = Math.max(0, g.keyCool - dt);
  if (g.mafia) {
    const v = g.mafia.vote, target = v && v.target, by = v && v.by;
    const res = Mafia.tick(g.mafia, dt);
    if (res) settleVote(res, target, by);
    else if (g.mafia.vote) settleVote(Mafia.cast(g.mafia, null, true, eligibleFor(target)), target, by); // someone dropped out: the need is recounted
    announceDark();
  }

  // Part 1 of Two rooms: the exit opens with the exit key; once both Runners are out, Part 2 starts
  if (g.part === 1) {
    for (const rn of g.runners) {
      if (rn.out || !inRect(rn.x, rn.y, R.exit)) continue;
      if (!g.unlocked) {
        if (g.doorCool === 0) { g.doorCool = 3; toast('🔒 The exit is locked: it needs the key from the back room.'); }
      } else {
        rn.out = true; rn.input = { dx: 0, dy: 0 };
        ev('out', rn.x, rn.y, { i: g.runners.indexOf(rn) });
        if (g.runners.some(r => !r.out)) toast(`🚪 ${runnerName(rn)} is out! Waiting for the other Runner.`);
      }
    }
    if (g.runners.every(r => r.out)) { recordFrame(); startPart2(); return; }
  } else
  // exit: needs the door code AND the croissant. The round is won when the croissant carrier is out.
  for (const rn of g.runners) {
    if (rn.out || isLocked(rn) || !inRect(rn.x, rn.y, R.exit)) continue;
    if (!g.unlocked) {
      if (g.doorCool === 0) { g.doorCool = 3; toast('🔢 The door has a keypad lock! Find the code: stand near the door and press Space / E.'); }
    } else if (!g.cro) {
      if (g.doorCool === 0) { g.doorCool = 3; toast('🔓 The door is unlocked, but you still need the golden croissant first!'); }
    } else {
      rn.out = true; rn.input = { dx: 0, dy: 0 };
      ev('out', rn.x, rn.y, { i: g.runners.indexOf(rn) });
      if (g.runners[g.carrier] !== rn) toast(`🚪 ${runnerName(rn)} made it out! Now get the croissant out too.`);
    }
  }
  g.stats.maxAlarm = Math.max(g.stats.maxAlarm, Math.min(100, g.alarm));
  g.recT += dt;
  if (g.recT >= FRAME_EVERY) { g.recT -= FRAME_EVERY; recordFrame(); }
  const carrier = g.runners[g.carrier];
  if (carrier && carrier.out) {
    if (g.mafia) Mafia.did(g.mafia, carrier.id, 'carried');
    if (g.mode === 'two' && g.part === 2) { g.teamEnd = teamResult('win', runnerName(carrier)); return startPart3(); }
    return endGame('win', runnerName(carrier));
  }
  if (g.alarm >= 100) { g.alarm = 100; return endGame('alarm'); }
  // cooling comes after the check, so a penalty that fills the alarm always ends the round
  if (!g.guards.some(gd => gd.mode === 'chase' || gd.mode === 'sit')) g.alarm = Math.max(0, g.alarm - R.alarmCool * dt);
  if (g.timeLeft <= 0) { g.timeLeft = 0; return endGame('time'); }

  // seconds until the round is called off because a Runner lost their connection
  const now = Date.now();
  const drops = g.runners.filter(rn => !rn.out && rn.lostAt).map(rn => R.dropSeconds - (now - rn.lostAt) / 1000);
  const gd = g.guards[0];
  const state = {
    t: 's',
    rs: g.runners.map(rn => {
      const p = players.get(rn.id);
      return { x: r2(rn.x), y: r2(rn.y), h: rn.hid ? 1 : 0, s: rn.seen ? 1 : 0, w: !rn.seen && rn.watch > 0 ? 1 : 0, o: rn.out ? 1 : 0, c: p && p.connected ? 1 : 0 };
    }),
    // cat 0 (Classic: the only cat) keeps its old fields; cats lists every cat
    gx: r2(gd.x), gy: r2(gd.y), gm: GM[gd.mode], gw: watched && !seenCount ? 1 : 0,
    cats: g.guards.map((c, i) => ({
      x: r2(c.x), y: r2(c.y), m: GM[c.mode], a: alerts[i] ? 1 : 0,
      w: c.mode !== 'chase' && g.runners.some(rn => (rn.watchBy.get(c) || 0) > 0) ? 1 : 0
    })),
    al: r2(g.alarm), tl: r2(g.timeLeft), seen: seenCount ? 1 : 0, gs: gd.mode === 'sit' ? 1 : 0,
    cro: g.cro ? 1 : 0, car: g.carrier, ag: alerts[0] ? 1 : 0, op: g.op,
    nt: g.notes, ul: g.unlocked ? 1 : 0,
    part: g.part, kd: g.kd, ke: g.ke, dop: g.dop ? 1 : 0,
    dl: drops.length ? Math.max(0, Math.ceil(Math.min(...drops))) : null
  };
  if (g.mafia) {
    const m = g.mafia, v = m.vote;
    const live = v ? eligibleFor(v.target) : [], liveCount = set => [...set].filter(id => live.includes(id)).length; // only ballots of players who can still vote
    // never a symbol, a side or a trick here: the notes each Runner has read are in their own secret
    Object.assign(state, {
      mf: 1, nt: [null, null, null], lo: m.lo > 0 ? 1 : 0, cd: g.cd, lk: [...m.locked],
      vote: v ? { by: v.by, target: v.target, yes: liveCount(v.yes), no: liveCount(v.no), need: v.need, left: Math.ceil(v.left) } : null
    });
    sendChangedSecrets();
  }
  sendAll(state);
}

// The host hands a disconnected Runner's critter to another player. They swap roles:
// the new player becomes that Runner (same spot, same croissant), the missing player gets the new player's old job.
function swapRunner(idx, toId) {
  const rn = game.runners[idx];
  if (!rn || rn.out) return false;
  const oldP = players.get(rn.id);
  if (oldP && oldP.connected) return false; // only for Runners who lost their connection
  const np = players.get(toId);
  if (!np || !np.connected || game.runnerIds.includes(toId)) return false;
  const oldId = rn.id;
  if (game.mafia) Mafia.swap(game.mafia, oldId, toId); // the fact, trick and side go with the critter
  const runnerRole = game.roles.get(oldId);
  const newRole = game.roles.get(toId) || { spectator: true, isRunner: false, runnerIndex: -1, advisors: [] };
  game.roles.set(toId, runnerRole);
  game.roles.set(oldId, newRole);
  rn.id = toId; rn.input = { dx: 0, dy: 0 }; rn.lostAt = 0;
  game.runnerIds[idx] = toId;
  const typesOf = r => (r.advisors || []).map(a => a.type);
  const oldT = game.team.find(t => t.id === oldId);
  let newT = game.team.find(t => t.id === toId);
  if (!newT) { newT = { id: toId, name: np.name, avatar: np.avatar }; game.team.push(newT); }
  const holdsOf = r => (r.advisors || []).map(holding);
  newT.isRunner = true; newT.runnerIndex = idx; newT.types = typesOf(runnerRole); newT.holds = holdsOf(runnerRole);
  if (oldT) { oldT.isRunner = false; oldT.runnerIndex = -1; oldT.types = typesOf(newRole); oldT.holds = holdsOf(newRole); }
  toast(`🔄 ${np.name} takes over ${oldP ? oldP.name : 'the missing Runner'}'s spot as Runner!`);
  sendStart(np);
  if (game.mafia) { sendSecret(np); if (oldP && oldP.connected) sendSecret(oldP); } // each gets the secret of the seat they now hold
  // everybody else only needs the new names
  for (const p of players.values()) if (p.id !== toId) send(p, { t: 'roster', runners: runnersInfo(), team: game.team });
  broadcastLobby();
  return true;
}

// A Clue Keeper lost their connection: their clues and decoder card go to another Clue Keeper, else to a
// Mapper, else to anybody else in the round who is not a Runner. The leaver keeps theirs, in case they come back.
// Returns false while there is nobody to take them (it is tried again on the next tick).
function handOverClues(leaver) {
  const mine = (game.roles.get(leaver.id) || {}).advisors || [];
  const clues = mine.filter(a => a.type === 'clue');
  // Two rooms, Part 1: a Mapper's room goes to another Mapper, unless someone still connected sees it already
  const maps = mine.filter(a => a.type === 'map' && a.half != null);
  if (!clues.length && !maps.length) return true;
  const has = (t, type) => ((game.roles.get(t.id) || {}).advisors || []).some(a => a.type === type);
  const free = game.team.filter(t => t.id !== leaver.id && !t.isRunner && players.get(t.id) && players.get(t.id).connected);
  const sees = (t, half) => ((game.roles.get(t.id) || {}).advisors || []).some(b => b.type === 'map' && (b.half == null || b.half === half));
  const moves = [];
  if (clues.length) moves.push({ to: free.find(t => has(t, 'clue')) || free.find(t => has(t, 'map')) || free[0], list: clues, what: 'their clues and decoder card' });
  for (const a of maps) {
    if (free.some(t => sees(t, a.half))) continue;
    moves.push({ to: free.find(t => has(t, 'map')) || free[0], list: [a], what: 'the map of the ' + (a.half === 0 ? 'exit' : 'back') + ' room' });
  }
  if (moves.some(m => !m.to)) return false;
  for (const m of moves) {
    const role = game.roles.get(m.to.id);
    const fresh = m.list.filter(a => !role.advisors.some(b => b.type === a.type && (a.type === 'clue' ? b.part === a.part && b.parts === a.parts : b.half === a.half)));
    if (!fresh.length) continue; // they already hold the same thing
    role.advisors.push(...fresh.map(a => Object.assign({}, a)));
    m.to.types = [...new Set(role.advisors.map(a => a.type))];
    m.to.holds = role.advisors.map(holding);
    const np = players.get(m.to.id);
    toast(`${m.list[0].type === 'clue' ? '📜' : '🗺️'} ${leaver.name} left, so ${np.name} now holds ${m.what}.`);
    sendStart(np, true);
    if (game.mafia) sendSecret(np);
  }
  if (moves.length) for (const p of players.values()) send(p, { t: 'roster', runners: runnersInfo(), team: game.team });
  return true;
}

// run directly (npm start): the game loop and the web server start. Required by a test: nothing runs on its own,
// the test calls update() itself (see the exports at the bottom).
const MAIN = require.main === module;
let last = Date.now();
if (MAIN) setInterval(() => {
  const now = Date.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (phase === 'playing' && game) {
    checkDrops(now);
    for (const t of game.team) {
      const p = players.get(t.id);
      if (phase === 'playing' && p && !p.connected && now - p.lostAt > R.clueHandover * 1000 && !game.handed.has(t.id) && handOverClues(t)) game.handed.add(t.id);
    }
    if (phase === 'playing') update(dt);
  }
}, 50);

// Runners who lost their connection: after dropSeconds the round is called off, or (when someone else can
// still finish) the lost Runner slips out. In Part 1 of Two rooms both Runners are needed.
function checkDrops(now) {
  if (game.part === 3) return checkSnakeDrops(now);
  for (const rn of game.runners) {
    const rp = players.get(rn.id);
    if (!rn.out && rp && !rp.connected) {
      if (!rn.lostAt) rn.lostAt = now;
      if (now - rn.lostAt > R.dropSeconds * 1000) {
        const others = game.runners.filter(r => r !== rn && !r.out);
        if (game.part === 1 || game.runners[game.carrier] === rn || !others.length) { endGame('left', runnerName(rn)); break; }
        // someone else can still finish the heist: the lost Runner just slips out of the room
        rn.out = true; rn.input = { dx: 0, dy: 0 };
        toast(`🔌 ${runnerName(rn)} lost their connection and slipped out. Keep going!`);
      }
    } else rn.lostAt = 0;
  }
}

// remove people who left the lobby for a while
if (MAIN) setInterval(() => {
  const now = Date.now();
  let changed = false;
  for (const p of [...players.values()]) {
    if (!p.connected && now - p.lostAt > 60000 && phase !== 'playing') { players.delete(p.id); changed = true; }
  }
  if (changed) broadcastLobby();
}, 5000);

// ---------- connections ----------
wss.on('connection', ws => {
  let me = null;
  ws.on('message', raw => {
    let m;
    try { m = JSON.parse(raw); } catch (e) { return; }
    if (m.t === 'join') {
      const id = String(m.id || '').slice(0, 40);
      if (!id) return;
      const name = cleanName(m.name);
      const avatar = AVATARS.includes(m.avatar) ? m.avatar : AVATARS[0];
      let p = players.get(id);
      if (!p && seatCount() >= R.maxPlayers) {
        // the game is full: tell them and hang up (people who already have a seat can always come back)
        ws.send(JSON.stringify({ t: 'full', max: R.maxPlayers }));
        setTimeout(() => { try { ws.close(); } catch (e) {} }, 200);
        return;
      }
      if (p) {
        if (p.ws && p.ws !== ws) { try { p.ws.close(); } catch (e) {} }
        p.ws = ws; p.connected = true; p.name = name; p.avatar = avatar;
      } else {
        p = { id, name, avatar, ws, connected: true, lostAt: 0 };
        players.set(id, p);
      }
      me = p;
      if (phase === 'playing' && game) {
        game.handed.delete(id); // back again: if they leave once more, their clues are handed over again
        const rn = runnerOf(id);
        if (rn && !rn.out && !(game.part === 3 && rn.st)) toast(`🔌 ${p.name} is back!`); // (a finished Snake Pit critter: nothing to come back to)
      }
      broadcastLobby();
      if (game && (phase === 'playing' || phase === 'ended')) {
        sendStart(p);
        if (phase === 'playing' && game.mafia && inRound(id)) sendSecret(p);
        if (phase === 'ended' && lastEnd) send(p, lastEnd);
      }
      return;
    }
    if (!me) return;
    const isHost = hostId() === me.id;
    switch (m.t) {
      case 'start': if (isHost && phase === 'lobby') startGame(); break;
      case 'mode': // host: Classic or Two rooms, for the next round
        if (isHost && phase !== 'playing' && (m.mode === 'classic' || m.mode === 'two')) { mode = m.mode; broadcastLobby(); }
        break;
      case 'setMafia': // host: the Mafia option on or off, for the next round
        if (isHost && phase !== 'playing') { mafiaOn = !!m.on; broadcastLobby(); }
        break;
      case 'vote': // a lock-up vote on someone (mafia rounds)
        if (phase === 'playing' && game && game.mafia && !(game.intro > 0)) startLockVote(me, String(m.target || ''));
        break;
      case 'ballot':
        if (phase === 'playing' && game && game.mafia && !(game.intro > 0)) castBallot(me, m.yes);
        break;
      case 'again': if (isHost && phase === 'ended') startGame(); break;
      case 'lobby':
        if (isHost && phase === 'ended') { phase = 'lobby'; game = null; lastEnd = null; broadcastLobby(); }
        break;
      case 'swap': // host: hand a disconnected Runner's critter to another player
        if (isHost && phase === 'playing' && game && game.part !== 3) swapRunner(+m.runner, String(m.to || ''));
        break;
      case 'resetScores':
        if (isHost && phase !== 'playing') { board = Score.makeBoard(); broadcastLobby(); }
        break;
      case 'react': { // quick emoji reactions, for everybody
        const now = Date.now();
        if (!REACTS.includes(m.e) || now - (me.reactAt || 0) < 700) break;
        me.reactAt = now;
        sendAll({ t: 'react', e: m.e, id: me.id, name: me.name, avatar: me.avatar });
        break;
      }
      case 'input':
        if (phase === 'playing' && game) {
          const rn = runnerOf(me.id);
          if (rn && !rn.out && !isLocked(rn)) {
            const c = v => (v > 0 ? 1 : v < 0 ? -1 : 0);
            rn.input = { dx: c(+m.dx), dy: c(+m.dy) };
          }
        }
        break;
      case 'interact':
        if (phase === 'playing' && game && !(game.intro > 0) && game.part !== 3) {
          const rn = runnerOf(me.id);
          if (rn && !isLocked(rn)) doInteract(rn, game.runners.indexOf(rn));
        }
        break;
      case 'code':
        if (phase === 'playing' && game && !(game.intro > 0) && game.part !== 3) {
          const rn = runnerOf(me.id);
          if (rn && !isLocked(rn)) tryCode(rn, m.code);
        }
        break;
      case 'part3': // test mode only: the host skips to Part 3 of a running Two-rooms round
        if (DEBUG && isHost && phase === 'playing' && game && game.mode === 'two' && game.part !== 3) {
          game.teamEnd = teamResult('win', 'test');
          startPart3();
        }
        break;
      case 'see': // test mode only: switch the guard's eyes on or off
        if (DEBUG) catSees = !!m.on;
        break;
      case 'tp': // test mode only
        if (DEBUG && phase === 'playing' && game) {
          const rn = runnerOf(me.id);
          if (rn && !blocked(+m.x, +m.y, R.runner.half, game.runners.indexOf(rn))) { rn.x = +m.x; rn.y = +m.y; }
        }
        break;
    }
  });
  ws.on('close', () => {
    if (me && me.ws === ws) {
      me.connected = false; me.ws = null; me.lostAt = Date.now();
      const rn = runnerOf(me.id);
      if (rn) {
        rn.input = { dx: 0, dy: 0 };
        if (phase === 'playing' && game.part === 3) { if (rn.st === 0) toast(`🔌 ${me.name} lost their connection: back within ${R.snake.grace} s or left behind.`); }
        else if (phase === 'playing' && !rn.out) toast(`🔌 ${me.name} lost their connection. The host can hand their critter to someone else.`);
      }
      broadcastLobby();
    }
  });
  ws.on('error', () => {});
});

// make sure every room layout is fair (reachable, clear guard route, solvable clues)
{
  let bad = 0;
  for (const r of Rooms.LIST) {
    const problems = Rooms.validateRoom(Rooms.getRoom(r.key, r.index), makeClues);
    problems.forEach(p => { console.warn('ROOM PROBLEM: ' + p); bad++; });
  }
  for (const r of Two.LIST) for (const mirror of [false, true]) {
    const problems = Two.validateTwoRoom(Two.buildTwoRoom(r.key, r.index, mirror), makeClues);
    problems.forEach(p => { console.warn('ROOM PROBLEM: ' + p); bad++; });
  }
  if (!bad) console.log(`Rooms OK: ${Rooms.LIST.length} layouts and ${Two.LIST.length} two-room layouts checked`);
}

if (MAIN) server.listen(PORT, () => {
  console.log('\n🐭🥐  Critter Cafe Heist is running!\n');
  console.log(`   On this laptop:   http://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) console.log(`   Same network:     http://${i.address}:${PORT}`);
  }
  console.log('\n   For teammates who are not on your network, see README.md (one-line tunnel command).\n');
});

// for tests that drive the game without sockets (test/sim.js)
module.exports = {
  players, update, startGame, startTwo, checkDrops,
  get game() { return game; }, get R() { return R; }, get phase() { return phase; }
};
