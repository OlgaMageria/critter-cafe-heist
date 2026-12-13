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
  for (let i = 0; i < n; i++) ring.push(order[((rot % n) + i) % n]);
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

module.exports = { villainCount, dealSeats, splitDecoder, makeFacts, makeTricks, buildRoles, startSpots };
