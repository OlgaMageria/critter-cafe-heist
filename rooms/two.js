'use strict';
// Two-rooms mode: a 23 x 10 map split by a middle wall into two rooms of 10 x 8 floor tiles.
// Layouts live in each theme file under `twoLayouts`. A layout is 8 rows x 21 characters:
//   columns 0-9 = left room, column 10 = the middle wall ('|') with a 2-tile middle door ('='),
//   columns 11-20 = right room. Same legend as the Classic layouts (see index.js), plus:
//   each room has exactly 4 containers (8 different colors: r b g p o y c m), 1-2 boxes (x),
//   one start spot ('1' in the room with the exit, '2' in the other), no sticky notes.
//   E (2 tiles) is the exit, on an outer wall of one room only.
//   routes: { left: [[x, y, pause], ...], right: [...] } in map coordinates (x 1..10 left, 12..21 right).
// buildTwoRoom() can mirror a layout left-right, so the exit room can be on either side.
// The middle wall pieces are solids (kind 'wall') and the door is a solid (kind 'door', id 'mdoor'),
// so walking, sight and the cats' path-finding stop at them without any special code.
const BASE = require('../public/room.js');
const Rooms = require('./index.js');

const W = 23, H = 10, MID = 11;
const THEMES = Rooms.THEMES;

function buildTwoRoom(themeKey, index, mirror) {
  const theme = THEMES[themeKey];
  const lay = theme.twoLayouts[index];
  const where = `${themeKey} two-room layout ${index + 1}${mirror ? ' (mirrored)' : ''}`;
  if (lay.rows.length !== H - 2) throw new Error(`${where}: needs ${H - 2} rows`);
  lay.rows.forEach((r, i) => { if (r.length !== W - 2) throw new Error(`${where}: row ${i + 1} needs ${W - 2} characters, has ${r.length}`); });
  const body = mirror ? lay.rows.map(r => r.split('').reverse().join('')) : lay.rows;
  const wallRow = '#'.repeat(W);
  const rows = [wallRow, ...body.map(r => '#' + r + '#'), wallRow];
  const p = Rooms.parseMap(theme, rows, W, H, where, { middle: MID });

  const exit = Rooms.makeExit(p.exitTiles, W, H, where);
  const exitLeft = exit.x < MID;
  const halfOf = x => (x < MID) === exitLeft ? 0 : 1; // 0 = the Exit room, 1 = the Back room
  if (!p.starts[0] || !p.starts[1] || p.starts.length !== 2) throw new Error(`${where}: needs start spots 1 and 2 (and no others)`);
  if (halfOf(p.starts[0].x) !== 0 || halfOf(p.starts[1].x) !== 1) throw new Error(`${where}: start 1 must be in the room with the exit, start 2 in the other`);
  if (p.notes.length) throw new Error(`${where}: two-room layouts have no sticky notes`);
  if (p.doorTiles.length !== 2 || Math.abs(p.doorTiles[0].y - p.doorTiles[1].y) !== 1) throw new Error(`${where}: the middle door '=' needs exactly 2 tiles on top of each other`);

  // middle wall: one solid per run of '|' tiles; the door is its own solid
  const solids = p.solids.slice();
  const wy = p.wallTiles.map(t => t.y).sort((a, b) => a - b);
  let n = 0;
  for (let i = 0; i < wy.length;) {
    let j = i; while (j + 1 < wy.length && wy[j + 1] === wy[j] + 1) j++;
    n++;
    solids.push({ id: 'wall-' + n, kind: 'wall', name: 'Wall', emoji: '', x: MID, y: wy[i], w: 1, h: wy[j] - wy[i] + 1, fill: (theme.look && theme.look.wall) || '#c79a7a' });
    i = j + 1;
  }
  const doorY = Math.min(p.doorTiles[0].y, p.doorTiles[1].y);
  solids.push({ id: 'mdoor', kind: 'door', name: 'Middle door', emoji: '', x: MID, y: doorY, w: 1, h: 2, fill: '#d3c3b4' });

  const bounds = [0, 1].map(i => {
    const left = i === 0 ? exitLeft : !exitLeft;
    return left ? { x0: 1, x1: MID - 1, y0: 1, y1: H - 2 } : { x0: MID + 1, x1: W - 2, y0: 1, y1: H - 2 };
  });
  const inHalf = (s, i) => s.x >= bounds[i].x0 && s.x + s.w - 1 <= bounds[i].x1;
  solids.forEach(s => {
    if (s.kind === 'wall' || s.kind === 'door') return;
    if (inHalf(s, 0)) s.half = 0;
    else if (inHalf(s, 1)) s.half = 1;
    else throw new Error(`${where}: ${s.name} crosses the middle wall`);
  });
  const cupsOf = i => solids.filter(s => s.kind === 'cupboard' && s.half === i);
  for (const i of [0, 1]) if (cupsOf(i).length !== 4) throw new Error(`${where}: every room needs exactly 4 containers`);

  const neighbors = {}, walls = {};
  for (const i of [0, 1]) {
    const f = Rooms.containerFacts(cupsOf(i), solids.filter(s => s.kind !== 'cupboard' && s.half === i), bounds[i]);
    Object.assign(neighbors, f.neighbors); Object.assign(walls, f.walls);
  }

  const flip = x => (mirror ? W - x : x);
  const toRoute = list => list.map(([x, y, pause]) => ({ x: flip(x), y, pause }));
  const routes = [toRoute(lay.routes.left), toRoute(lay.routes.right)];
  const routeOf = i => routes.find(r => r.length && halfOf(r[0].x) === i) || [];
  const halves = [0, 1].map(i => Object.assign({ index: i, exitRoom: i === 0, route: routeOf(i), routeLoop: true, cups: cupsOf(i).map(c => c.id) }, bounds[i]));

  const cat = BASE.twoRoomCat;
  return Object.assign({}, BASE, {
    id: themeKey, title: theme.title, noun: theme.noun,
    layoutName: lay.name, layoutIndex: index, mirrored: !!mirror,
    theme: theme.look, W, H, twoRoom: true, middle: MID,
    solids, boxes: p.boxes, exit, starts: [p.starts[0], p.starts[1]], start: p.starts[0], notes: [],
    keypad: { x: exit.x + exit.w / 2, y: exit.y + exit.h / 2 },
    door: { x: MID + 0.5, y: doorY + 1 },
    halves, route: halves[0].route, routeLoop: true,
    neighbors, walls,
    guard: Object.assign({}, BASE.guard, { range: cat.range, half: cat.half }),
    touchPenalty: cat.touchPenalty,
    timeLimit: BASE.twoRoomTime
  });
}

// one room of a two-room map, shaped like a room for the clue generator
function halfRoom(room, i) {
  const ids = new Set(room.halves[i].cups);
  return {
    noun: room.noun,
    solids: room.solids.filter(s => s.half === i),
    neighbors: Object.fromEntries(Object.entries(room.neighbors).filter(([k]) => ids.has(k))),
    walls: Object.fromEntries(Object.entries(room.walls).filter(([k]) => ids.has(k)))
  };
}

// the route point of a room farthest from that room's start spot (where its cat starts)
function spawnPoint(room, i) {
  const st = room.starts[i];
  let best = { index: 0, dist: -1 };
  room.halves[i].route.forEach((p, k) => { const d = Math.hypot(p.x - st.x, p.y - st.y); if (d > best.dist) best = { index: k, dist: d }; });
  return best;
}

// ----- fairness checks (tests, and logged at server start) -----
function validateTwoRoom(room, makeClues) {
  const problems = [];
  const where = `${room.id} two-room layout ${room.layoutIndex + 1}${room.mirrored ? ' (mirrored)' : ''}`;
  const inSolid = (x, y, h) => room.solids.some(s => x + h > s.x && x - h < s.x + s.w && y + h > s.y && y - h < s.y + s.h);
  const tileFree = (tx, ty) => tx >= 1 && ty >= 1 && tx <= W - 2 && ty <= H - 2 &&
    !room.solids.some(s => tx >= s.x && tx < s.x + s.w && ty >= s.y && ty < s.y + s.h);
  const halfOfX = x => room.halves.findIndex(h => x >= h.x0 && x < h.x1 + 1);

  room.halves.forEach((hf, i) => {
    const name = i === 0 ? 'exit room' : 'back room';
    const st = room.starts[i];
    if (inSolid(st.x, st.y, 0.3)) problems.push(`${where}: start ${i + 1} is inside furniture`);
    if (hf.route.length < 4) problems.push(`${where}: the ${name} cat route needs 4+ points`);
    hf.route.forEach((p, k) => {
      if (halfOfX(p.x) !== i) problems.push(`${where}: ${name} route point ${k + 1} is outside its room`);
      if (inSolid(p.x, p.y, 0.25)) problems.push(`${where}: ${name} route point ${k + 1} is inside furniture`);
      const d = Math.hypot(p.x - st.x, p.y - st.y);
      if (d < 2.5) problems.push(`${where}: ${name} route point ${k + 1} is too close to the start spot (${d.toFixed(1)} tiles)`);
      const q = hf.route[(k + 1) % hf.route.length];
      const steps = Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / 0.1);
      for (let j = 0; j <= steps; j++) {
        const x = p.x + (q.x - p.x) * j / steps, y = p.y + (q.y - p.y) * j / steps;
        if (inSolid(x, y, 0.25)) { problems.push(`${where}: ${name} route ${k + 1}->${(k + 1) % hf.route.length + 1} crosses furniture`); break; }
      }
    });
    if (hf.route.length && spawnPoint(room, i).dist < 3.5) problems.push(`${where}: no ${name} route point is 3.5+ tiles from the start spot`);

    // reachability with the middle door closed: the whole room, and never the other one
    const reach = new Set([Math.floor(st.x) + ',' + Math.floor(st.y)]);
    const q = [[Math.floor(st.x), Math.floor(st.y)]];
    while (q.length) {
      const [x, y] = q.pop();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy, key = nx + ',' + ny;
        if (!reach.has(key) && tileFree(nx, ny)) { reach.add(key); q.push([nx, ny]); }
      }
    }
    if ([...reach].some(k => halfOfX(+k.split(',')[0]) !== i)) problems.push(`${where}: the ${name} leaks into the other room`);
    for (const c of room.solids.filter(s => s.kind === 'cupboard' && s.half === i)) {
      const open = [[c.x + 1, c.y], [c.x - 1, c.y], [c.x, c.y + 1], [c.x, c.y - 1]].some(([tx, ty]) => reach.has(tx + ',' + ty));
      if (!open) problems.push(`${where}: the ${c.name} container cannot be reached`);
    }
    room.boxes.filter(b => halfOfX(b.x) === i).forEach(b => { if (!reach.has(b.x + ',' + b.y)) problems.push(`${where}: a box in the ${name} cannot be reached`); });
    if (i === 0) {
      for (let tx = room.exit.x; tx < room.exit.x + room.exit.w; tx++) for (let ty = room.exit.y; ty < room.exit.y + room.exit.h; ty++) {
        if (!reach.has(tx + ',' + ty)) problems.push(`${where}: the exit cannot be reached`);
      }
    }
    // the floor right next to the middle door must be reachable from this side
    const d = room.solids.find(s => s.id === 'mdoor');
    const side = hf.x0 > MID ? MID + 1 : MID - 1;
    for (let ty = d.y; ty < d.y + d.h; ty++) if (!reach.has(side + ',' + ty)) problems.push(`${where}: the middle door is blocked on the ${name} side`);

    if (makeClues) {
      const hr = halfRoom(room, i);
      for (const id of hf.cups) {
        let good = true;
        try { const r = makeClues(hr, id, { needPlace: true }); good = !!(r && r.length >= 2 && r.length <= 3); } catch (e) { good = false; }
        if (!good) problems.push(`${where}: no good clue set for the ${id} container in the ${name}`);
      }
    }
  });
  return problems;
}

const LIST = [];
for (const key of Object.keys(THEMES)) (THEMES[key].twoLayouts || []).forEach((_, i) => LIST.push({ key, index: i }));

// a random two-room layout (never the same one twice in a row), mirrored half of the time
function pickTwoRoom(prev) {
  const pool = LIST.filter(r => !prev || r.key !== prev.key || r.index !== prev.index);
  const p = pool[Math.floor(Math.random() * pool.length)];
  return buildTwoRoom(p.key, p.index, Math.random() < 0.5);
}

// Part 2: a Classic room, from a different theme than Part 1 when there is one
function otherTheme(key) {
  const pool = Rooms.LIST.filter(r => r.key !== key);
  const p = pool[Math.floor(Math.random() * pool.length)];
  return Rooms.getRoom(p.key, p.index);
}

module.exports = { W, H, MID, LIST, buildTwoRoom, halfRoom, spawnPoint, validateTwoRoom, pickTwoRoom, otherTheme };
