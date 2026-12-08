'use strict';
// Two rooms, Part 3: the Snake Pit. Pure game logic (no sockets), so it can be unit-tested:
// the arena, the cookie crumbs, and the snake (smooth steering, growing, catching).
// The numbers live in public/room.js under `snake`.

const BASE = require('./public/room.js');

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// The arena: 20 x 12 with the wall ring, open floor, 4 small pieces of furniture,
// a mouse hole in the middle of every wall, start spots along the walls away from the holes.
function buildArena() {
  const S = BASE.snake;
  const W = S.W, H = S.H;
  const furn = (id, x, y) => ({ id, kind: 'furniture', name: 'Table', emoji: '', x, y, w: 2, h: 1, fill: '#e3c9a8' });
  const solids = [furn('t1', 4, 3), furn('t2', 14, 3), furn('t3', 4, 8), furn('t4', 14, 8)];
  const holes = [
    { side: 'top', x: W / 2, y: 1 },
    { side: 'bottom', x: W / 2, y: H - 1 },
    { side: 'left', x: 1, y: H / 2 },
    { side: 'right', x: W - 1, y: H / 2 }
  ];
  const starts = [];
  for (const x of [2.5, 4.5, 6.5, 13.5, 15.5, 17.5]) starts.push({ x, y: 1.5 }, { x, y: H - 1.5 });
  for (const y of [2.5, H - 2.5]) starts.push({ x: 1.5, y }, { x: W - 1.5, y });
  return Object.assign({}, BASE, {
    id: 'snake', title: 'The Snake Pit', layoutName: '', noun: 'crumb',
    W, H, snakePit: true, solids, holes, starts, start: starts[0],
    notes: [], boxes: [], exit: null, route: [], twoRoom: false
  });
}

const crumbTarget = n => Math.min(BASE.snake.crumbMax, BASE.snake.crumbBase + BASE.snake.crumbPer3 * Math.floor(n / 3));

const inSolid = (arena, x, y, r) => arena.solids.some(s => x + r > s.x && x - r < s.x + s.w && y + r > s.y && y - r < s.y + s.h);
const outside = (arena, x, y, r) => x - r < 1 || x + r > arena.W - 1 || y - r < 1 || y + r > arena.H - 1;

// A free tile center for a new crumb: not on furniture, at least 3 tiles from the snake's head,
// 2 from every hole and 1 from every point in avoid.points (other crumbs, critters). null if there is none.
function spawnCrumb(arena, avoid, rnd = Math.random) {
  const ok = [];
  for (let ty = 1; ty < arena.H - 1; ty++) for (let tx = 1; tx < arena.W - 1; tx++) {
    const p = { x: tx + 0.5, y: ty + 0.5 };
    if (inSolid(arena, p.x, p.y, 0.25)) continue;
    if (avoid && avoid.head && dist(p, avoid.head) < 3) continue;
    if (arena.holes.some(o => dist(p, o) < 2)) continue;
    if (avoid && avoid.points && avoid.points.some(q => dist(p, q) < 1)) continue;
    ok.push(p);
  }
  return ok.length ? ok[Math.floor(rnd() * ok.length)] : null;
}

// ----- the snake -----
// sn: { trail: [{x, y}] (head first, the path the head took), len: segments, ang: heading (radians), speed }
const STEP = 0.08; // spacing of the stored trail points

function makeSnake(arena) {
  const S = BASE.snake;
  const head = { x: arena.W / 2, y: arena.H / 2 };
  const trail = [];
  for (let d = 0; d <= (S.startLen + 1) * S.seg; d += STEP) trail.push({ x: head.x - d, y: head.y });
  return { trail, len: S.startLen, ang: 0, speed: S.speed };
}

// len points, head first, seg apart along the trail
function body(sn) {
  const seg = BASE.snake.seg, t = sn.trail, out = [t[0]];
  let need = seg;
  for (let i = 1; i < t.length && out.length < sn.len; i++) {
    const a = t[i - 1], b = t[i], d = dist(a, b);
    let used = 0;
    while (d - used >= need && out.length < sn.len) {
      used += need;
      const f = used / d;
      out.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
      need = seg;
    }
    need -= d - used;
  }
  while (out.length < sn.len) out.push(out[out.length - 1]); // only right after growing: the tail catches up
  return out;
}

const wrap = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a <= -Math.PI) a += 2 * Math.PI; return a; };
const wallAt = (arena, x, y, r) => outside(arena, x, y, r) || inSolid(arena, x, y, r);

// Move the head speed * dt, turning at most `turn` degrees a second toward target (null: keep going).
// Every allowed turn is probed 0.6 / 1.2 / 1.8 tiles ahead: prefer one with a clear way, then one that
// keeps away from its own body (past the 4th segment), then the one closest to the target's direction.
// If even the next step would hit a wall with every allowed turn, it may turn further (never into a wall).
function stepSnake(sn, target, arena, dt) {
  const S = BASE.snake;
  const h = sn.trail[0], move = sn.speed * dt, maxTurn = S.turn * Math.PI / 180 * dt;
  const want = target ? Math.atan2(target.y - h.y, target.x - h.x) : sn.ang;
  const bodyPts = body(sn).slice(4);
  const score = ang => {
    let clear = 0;
    for (const d of [0.6, 1.2, 1.8]) { if (wallAt(arena, h.x + Math.cos(ang) * d, h.y + Math.sin(ang) * d, S.headR)) break; clear = d; }
    const p = { x: h.x + Math.cos(ang) * 0.9, y: h.y + Math.sin(ang) * 0.9 };
    const selfHit = bodyPts.some(q => dist(p, q) < S.segR * 2);
    return { ang, clear, selfHit, off: Math.abs(wrap(want - ang)) };
  };
  const cands = [-1, -0.5, 0, 0.5, 1].map(k => score(wrap(sn.ang + k * maxTurn)));
  cands.sort((a, b) => (b.clear - a.clear) || (a.selfHit - b.selfHit) || (a.off - b.off));
  let ang = cands[0].ang;
  const stepOk = a => !wallAt(arena, h.x + Math.cos(a) * move, h.y + Math.sin(a) * move, 0.05);
  if (!stepOk(ang)) {
    for (let k = 1; k <= 12; k++) {
      const a1 = wrap(ang + k * Math.PI / 12), a2 = wrap(ang - k * Math.PI / 12);
      if (stepOk(a1)) { ang = a1; break; }
      if (stepOk(a2)) { ang = a2; break; }
    }
  }
  sn.ang = ang;
  const nh = { x: h.x + Math.cos(ang) * move, y: h.y + Math.sin(ang) * move };
  // keep trail points roughly STEP apart: replace the front point while it is still close to the one behind
  if (sn.trail.length > 1 && dist(sn.trail[1], h) < STEP) sn.trail[0] = nh; else sn.trail.unshift(nh);
  // trim to what the body needs (plus a little)
  let total = 0, keep = sn.trail.length;
  for (let i = 1; i < sn.trail.length; i++) { total += dist(sn.trail[i - 1], sn.trail[i]); if (total > (sn.len + 1) * S.seg) { keep = i + 1; break; } }
  sn.trail.length = keep;
}

function grow(sn) {
  const S = BASE.snake;
  sn.len++;
  sn.speed = Math.min(S.maxSpeed, sn.speed + S.speedPerSeg);
}

// Is a critter at (x, y) with radius r touching the snake? The catch zone is a bit smaller than the drawing.
function hits(sn, x, y, r) {
  const S = BASE.snake;
  return body(sn).some((p, i) => dist(p, { x, y }) < (i === 0 ? S.headR : S.segR) * S.catchScale + r);
}

// The nearest critter still inside (st === 0); a crumb within 3 tiles of the head that is closer wins.
function pickTarget(sn, critters, crumbs) {
  const h = sn.trail[0];
  let best = null, bd = Infinity;
  for (const c of critters) { if (c.st) continue; const d = dist(h, c); if (d < bd) { bd = d; best = { x: c.x, y: c.y }; } }
  for (const c of crumbs || []) { const d = dist(h, c); if (d < 3 && d < bd) { bd = d; best = { x: c.x, y: c.y }; } }
  return best;
}

module.exports = { buildArena, crumbTarget, spawnCrumb, makeSnake, body, stepSnake, grow, hits, pickTarget };
