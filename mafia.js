'use strict';
// The Mafia option: villain critters hide among the Runners. Pure game logic (no sockets), so it can
// be unit-tested: how many villains, who sits where, who knows which fact, and the villains' tricks.
// The numbers live in public/room.js under `mafia`.

const BASE = require('./public/room.js');

const shuffle = (a, rnd = Math.random) => {
  const b = a.slice();
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
};

// 0 under the minimum, then 1 / 2 / 3 villains by player count
function villainCount(n) {
  const M = BASE.mafia;
  if (n < M.min) return 0;
  let c = 0;
  for (const [from, v] of M.villains) if (n >= from) c = v;
  return c;
}

// order: [{id}]. The ring starts at rot % n: ring[0] Mapper, ring[1] Clue Keeper, the rest Runners.
// Villains are random players, avoiding last round's villains when enough others exist.
function dealSeats(order, rot, lastVillains, rnd = Math.random) {
  const n = order.length;
  const ring = [];
  for (let i = 0; i < n; i++) ring.push(order[(((rot % n) + n) % n + i) % n]);
  const ids = order.map(p => p.id);
  const last = new Set(lastVillains || []);
  const want = villainCount(n);
  const fresh = shuffle(ids.filter(id => !last.has(id)), rnd);
  const old = shuffle(ids.filter(id => last.has(id)), rnd);
  const villains = fresh.concat(old).slice(0, want);
  return { mapperId: ring[0].id, clueId: ring[1].id, runnerIds: ring.slice(2).map(p => p.id), villains };
}

// Splits the 6 decoder entries into the Clue Keeper's half and the rest; the rest always holds
// at least one of the symbols the door code uses.
function splitDecoder(decoder, noteSyms, rnd = Math.random) {
  for (let tries = 0; tries < 100; tries++) {
    const s = shuffle(decoder, rnd);
    const keeper = s.slice(0, 3), rest = s.slice(3);
    if (rest.some(e => noteSyms.includes(e.sym))) return { keeper, rest };
  }
  // cannot happen with 3 note symbols out of 6, but never fail a round over it
  const inNotes = decoder.filter(e => noteSyms.includes(e.sym)), other = decoder.filter(e => !noteSyms.includes(e.sym));
  const rest = [inNotes[0]].concat(other, inNotes.slice(1)).slice(0, 3);
  return { keeper: decoder.filter(e => !rest.includes(e)), rest };
}

// One true fact per Runner. Order: 1 crate fact, 1 keeper-half entry, the `rest` entries, more crate
// facts (never the truth), then repeats. With 1 Runner: one `rest` entry.
function makeFacts(runnerIds, { keeper, rest, cups, truth, noun }, rnd = Math.random) {
  const cupFact = c => ({ kind: 'cup', cup: c.id, text: `It is NOT the ${c.name.toLowerCase()} ${noun || 'crate'}.` });
  const decFact = e => ({ kind: 'dec', sym: e.sym, digit: e.digit, text: `${e.sym} = ${e.digit}` });
  const seq = [];
  const wrong = shuffle(cups.filter(c => c.id !== truth), rnd).map(cupFact);
  if (runnerIds.length === 1) seq.push(decFact(shuffle(rest, rnd)[0]));
  else {
    if (wrong.length) seq.push(wrong.shift());
    seq.push(decFact(shuffle(keeper, rnd)[0]));
    shuffle(rest, rnd).forEach(e => seq.push(decFact(e)));
    wrong.forEach(f => seq.push(f));
  }
  const facts = new Map();
  runnerIds.forEach((id, i) => facts.set(id, seq[i % seq.length]));
  return facts;
}

// One lights-out trigger per villain Runner, all different, never the croissant's crate.
// boxes: [{x, y, near}], near = name of the box's nearest piece of furniture.
function makeTricks(villainRunnerIds, { cups, truth, notes, boxes, noun }, rnd = Math.random) {
  const pool = [];
  for (const c of cups) if (c.id !== truth) pool.push({ trig: { k: 'cup', id: c.id }, text: `Open the ${c.name.toLowerCase()} ${noun || 'crate'}` });
  for (let i = 0; i < notes; i++) pool.push({ trig: { k: 'note', i }, text: `Read note ${i + 1}` });
  (boxes || []).forEach((b, i) => pool.push({ trig: { k: 'box', i }, text: `Hide in the 📦 box next to the ${String(b.near || 'wall').toLowerCase()}` }));
  pool.push({ trig: { k: 'pad' }, text: 'Open the door keypad' });
  const picks = shuffle(pool, rnd);
  const tricks = new Map();
  villainRunnerIds.forEach((id, i) => tricks.set(id, picks[i % picks.length]));
  return tricks;
}

// seats: the dealSeats result. Same shape as assign() gives today.
function buildRoles(seats, { clues, keeper, labelIds }) {
  const roles = new Map();
  seats.runnerIds.forEach((id, i) => roles.set(id, { isRunner: true, runnerIndex: i, advisors: [] }));
  roles.set(seats.clueId, {
    isRunner: false, runnerIndex: -1,
    advisors: [{ type: 'clue', parts: 1, part: 0, statements: clues, decoder: keeper, decParts: 2, decPart: 0 }]
  });
  roles.set(seats.mapperId, {
    isRunner: false, runnerIndex: -1,
    advisors: [{ type: 'map', parts: 1, part: 0, labelIds }]
  });
  return roles;
}

// n start spots: the room's 4, then spot i is starts[i % 4] nudged to the first free, unused place
function startSpots(starts, n, free) {
  const spots = starts.slice(0, 4).map(p => ({ x: p.x, y: p.y }));
  // 0.7 tiles first; in a tight corner, where nothing at 0.7 is free and 0.5 apart, step out ring by ring (1.4, 2.1, ...)
  const offs = [];
  for (const d of [0.7, 1.4, 2.1, 2.8, 3.5]) offs.push([d, 0], [-d, 0], [0, d], [0, -d], [d, d], [d, -d], [-d, d], [-d, -d]);
  for (let i = 4; i < n; i++) {
    const b = starts[i % 4];
    let pick = null;
    for (const [ox, oy] of offs) {
      const x = b.x + ox, y = b.y + oy;
      if (free(x, y) && spots.every(s => Math.hypot(s.x - x, s.y - y) >= 0.5)) { pick = { x, y }; break; }
    }
    spots.push(pick || { x: b.x, y: b.y });
  }
  return spots.slice(0, n);
}

// ----- The round: limits, lights-out, the lock-up vote and personal points -----
const same = (a, b) => a.k === b.k && a.id === b.id && a.i === b.i;
const DEEDS = ['found', 'carried', 'note', 'code', 'sabotage', 'trick'];

// villains: ids; facts: Map id -> fact; tricks: Map id -> { trig, text }; t0: café clock when the round starts
function create({ villains, facts, tricks, t0 }) {
  const M = BASE.mafia, t = new Map();
  for (const [id, x] of tricks) t.set(id, { trig: x.trig, text: x.text, left: M.loUses, wait: 0 });
  return {
    villains: new Set(villains), facts, tricks: t, notes: new Map(), crate: new Map(), pad: new Map(),
    lo: 0, loIn: 0, loBy: null, loStart: false, lit: null, locked: new Set(), vote: null, voteCool: new Map(), t0: t0 || 0,
    did: new Map(), yesOn: [], emptyByCrew: 0, emptyTotal: 0, firstCode: null, croFound: false
  };
}

const minuteOf = (m, elapsed) => Math.floor((elapsed - m.t0) / BASE.mafia.crateEvery);
// seconds until this Runner may open another container (0 = now)
function crateWait(m, id, elapsed) {
  const min = minuteOf(m, elapsed);
  if (m.crate.get(id) !== min) return 0;
  return m.t0 + (min + 1) * BASE.mafia.crateEvery - elapsed;
}
function crateUsed(m, id, elapsed) { m.crate.set(id, minuteOf(m, elapsed)); }

const padWait = (m, id) => m.pad.get(id) || 0;
function padBad(m, id) { m.pad.set(id, BASE.mafia.padBlock); }

// the darkness begins: `lo` seconds, lit for the triggering villain. `loStart` tells the caller (it announces it, once).
function startDark(m) {
  m.loIn = 0; m.lo = BASE.mafia.loTime; m.lit = m.loBy; m.loStart = true;
}

// a villain doing their trick: true when it counts. The lights go out after `delay` seconds (0: at once),
// so the blackout cannot be tied to the public message of the action itself.
function trigger(m, id, action, delay = 0) {
  const t = m.tricks.get(id);
  if (!t || m.locked.has(id) || t.left <= 0 || t.wait > 0 || m.loIn > 0 || !same(t.trig, action)) return false;
  t.left--; t.wait = BASE.mafia.loWait; m.loBy = id;
  if (delay > 0) m.loIn = delay; else startDark(m);
  did(m, id, 'trick');
  return true;
}

// 'failed' when a vote runs out of time
function tick(m, dt) {
  m.lo = Math.max(0, m.lo - dt);
  if (m.loIn > 0) { m.loIn -= dt; if (m.loIn <= 0) startDark(m); }
  if (m.lo === 0) m.lit = null;
  for (const t of m.tricks.values()) t.wait = Math.max(0, t.wait - dt);
  for (const map of [m.pad, m.voteCool]) {
    for (const [id, s] of map) { if (s - dt > 0) map.set(id, s - dt); else map.delete(id); }
  }
  if (m.vote) {
    m.vote.left -= dt;
    if (m.vote.left <= 0) { m.vote = null; return 'failed'; }
  }
  return null;
}

// null when started, else why not: 'busy' | 'locked' | 'self' | 'cool'
function startVote(m, by, target, eligible) {
  if (m.vote) return 'busy';
  if (m.locked.has(by) || m.locked.has(target)) return 'locked';
  if (by === target) return 'self';
  if ((m.voteCool.get(by) || 0) > 0) return 'cool';
  const M = BASE.mafia;
  m.vote = { by, target, yes: new Set([by]), no: new Set(), need: Math.floor(eligible.length / 2) + 1, left: M.voteTime };
  m.voteCool.set(by, M.voteCool);
  return null;
}

// 'locked' | 'failed' | null. Voters who are not eligible are ignored.
function cast(m, voter, yes, eligible) {
  const v = m.vote;
  if (!v) return null;
  if (eligible.includes(voter)) {
    v.yes.delete(voter); v.no.delete(voter);
    (yes ? v.yes : v.no).add(voter);
  }
  v.need = Math.floor(eligible.length / 2) + 1;
  const ys = [...v.yes].filter(id => eligible.includes(id)), ns = [...v.no].filter(id => eligible.includes(id));
  if (ys.length >= v.need) {
    m.locked.add(v.target);
    m.yesOn.push({ target: v.target, yes: ys, villain: m.villains.has(v.target) });
    m.vote = null;
    return 'locked';
  }
  if (eligible.length - ns.length < v.need) { m.vote = null; return 'failed'; }
  return null;
}

// two ids trade places (the host hands a critter to someone else)
function swap(m, a, b) {
  for (const map of [m.facts, m.tricks, m.notes, m.crate, m.pad]) {
    const ha = map.has(a), hb = map.has(b), va = map.get(a), vb = map.get(b);
    map.delete(a); map.delete(b);
    if (ha) map.set(b, va);
    if (hb) map.set(a, vb);
  }
  for (const set of [m.villains, m.locked]) {
    const ha = set.has(a), hb = set.has(b);
    set.delete(a); set.delete(b);
    if (ha) set.add(b);
    if (hb) set.add(a);
  }
}

const sideOf = (m, id) => (m.villains.has(id) ? 'villain' : 'crew');

// villains win on an alarm or time out; the crew wins when the croissant gets out; nothing when called off
function outcome(m, ids, reason) {
  if (reason === 'left') return [];
  return ids.map(id => { const side = sideOf(m, id); return { id, side, won: (side === 'crew') === (reason === 'win') }; });
}

// one personal deed: 'found' | 'carried' | 'note' | 'code' | 'sabotage' | 'trick'
function did(m, id, what) {
  if (!DEEDS.includes(what)) return;
  let d = m.did.get(id);
  if (!d) { d = { found: 0, carried: 0, note: 0, code: 0, sabotage: 0, trick: 0 }; m.did.set(id, d); }
  d[what]++;
}

// seats: Map id -> 'runner' | 'map' | 'clue'. Personal points with what earned them.
function points(m, seats, reason) {
  if (reason === 'left') return [];
  const P = BASE.mafia.points;
  const out = [];
  for (const [id, seat] of seats) {
    const side = sideOf(m, id), d = m.did.get(id) || {}, parts = [];
    const add = (label, pts) => { if (pts) parts.push({ label, pts }); };
    if (side === 'crew') {
      if (reason === 'win') add('🎉 Heist done', P.win);
      if (seat === 'runner') {
        add('🥐 Found the croissant', (d.found || 0) * P.found);
        add('🏃 Carried it out', (d.carried || 0) * P.carried);
        add('📝 Read notes', (d.note || 0) * P.note);
        add('🔢 Cracked the code', (d.code || 0) * P.code);
      }
      const caught = m.yesOn.filter(l => l.yes.includes(id) && l.villain).length;
      const bad = m.yesOn.filter(l => l.yes.includes(id) && !l.villain).length;
      add('🔒 Caught a villain', caught * P.catchVote);
      add('🙈 Locked up an innocent', bad * P.badVote);
      if (seat !== 'runner') {
        if (m.croFound && m.emptyTotal <= 1) add('✨ Clean heist', P.clean);
        if (m.firstCode === true) add('🎯 Code right first try', P.firstCode);
      }
    } else {
      add('😈 Heist failed', reason === 'win' ? 0 : P.fail);
      add('💡 ' + (d.trick || 0) + '× lights out', (d.trick || 0) * P.trick);
      const sab = Math.min(d.sabotage || 0, P.sabotageMax);
      add('🧨 Sabotage', sab * P.sabotage);
      const innocent = m.yesOn.filter(l => !l.villain).length;
      add('🙈 ' + innocent + '× innocent locked up', innocent * P.innocent);
      if (seat !== 'runner') {
        const mis = Math.min(m.emptyByCrew || 0, P.misledMax);
        add('🧭 ' + mis + '× misled the crew', mis * P.misled);
      }
      add('🫥 Stayed hidden', m.locked.has(id) ? 0 : P.hidden);
    }
    out.push({ id, side, pts: parts.reduce((a, p) => a + p.pts, 0), parts });
  }
  return out;
}

// what one player may see of the secrets (crateIn: filled by the caller with crateWait)
function secretFor(m, id) {
  const side = sideOf(m, id), t = m.tricks.get(id);
  return {
    side,
    partners: side === 'villain' ? [...m.villains].filter(v => v !== id) : [],
    fact: m.facts.get(id) || null,
    trick: side === 'villain' && t ? { text: t.text, left: t.left, wait: t.wait } : null,
    notes: (m.notes.get(id) || [null, null, null]).slice(),
    lit: m.lit === id && m.lo > 0 ? 1 : 0,
    crateIn: 0,
    padIn: padWait(m, id),
    locked: m.locked.has(id)
  };
}

module.exports = {
  villainCount, dealSeats, splitDecoder, makeFacts, makeTricks, buildRoles, startSpots,
  create, crateWait, crateUsed, padWait, padBad, trigger, tick, startVote, cast, swap, outcome, did, points, secretFor
};
