# Snake Finale (Two rooms, Part 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After a won café (Part 2) in Two rooms, everyone plays a 90 s every-critter-for-themselves stage against a smooth "Gummy Noodle" snake; escapes are ranked per round and tallied per player across rounds.

**Architecture:** A new pure module `snake.js` (arena, crumbs, snake steering, hits) is unit-tested on its own. `server.js` locks the team result when Part 2 is won, then runs Part 3 with its own update function and state message; the end message gets a `snake` result and the board gets a per-player tally (`scoring.js`). The browser draws Part 3 with a new `drawSnakePit` in `public/render.js` and Part 3 HUD/banners in `public/index.html`.

**Tech Stack:** Node 18+, `ws`, plain browser JS + canvas, tests in `test/sim.js` (headless, own runner) and `test/ui.js` (Playwright).

**Spec:** `docs/superpowers/specs/2026-12-09-snake-finale-design.md`

## Global Constraints

- Part 3 only in Two rooms, only after Part 2 is **won**. Classic and lost rounds end exactly as today.
- No cats, alarm, clues, maps, keys, door codes or Space/E actions in Part 3.
- Everyone who was in the round's team plays; a spectator (joined during the round) only watches.
- Team score is decided when Part 2 is won; Part 3 never changes it.
- Tally per player id: `escapes` and `played`; "Reset scores" clears it; finishing place adds no points.
- Starting numbers (all in `public/room.js` under `snake`): arena 20 x 12, 4 holes (middle of each wall), crumbs on floor `min(8, 4 + floor(n / 3))`, crumbs needed 3, timer 90 s, start length 6, +1 segment per crumb eaten, speed 2.6 tiles/s + 0.04 per segment over 6, max 3.4, turn rate 200°/s, catch distance smaller than drawn (scale 0.75), disconnect grace 10 s.
- Snake look: Gummy Noodle (mint `#b4f0d4` / `#9ee6c6` beads, shine `#e8fff4`, ink `#4a3328` outline, big shiny eyes, pink cheeks, flicking red tongue), as in the approved mockup `.superpowers/brainstorm/*/content/snake-look.html` (option A).
- Test mode (`CCH_DEBUG=1`): the snake does not catch unless the existing `see` switch is on (same as the blind cat); the intro is skipped unless `CCH_INTRO=1`.
- Emoji drawn on canvas go through `emoji()` in `public/render.js` (it now paints solid; keep it that way).

## Review Focus

1. A player who drops in Part 3 and is back within 10 s keeps their critter and crumbs; after 10 s they are left behind (Task 5 test `snake: a dropped player`).
2. Only one player still connected when Part 3 starts: it plays and ends normally when they escape (Task 5 test `snake: solo`).
3. The snake never freezes or enters furniture, even when long and boxed in a corner (Task 2 test `snake never stalls`).
4. A page reload during Part 3 shows Part 3 again with the right status (Task 4 test: a reconnect gets `part: 3` and its runner index).
5. Reset scores clears the snake tally, and a player who joins later starts at 0 (Task 3 tests).

---

### Task 1: Arena, settings and crumbs (`snake.js`)

**Files:**
- Modify: `public/room.js` (add `snake` settings next to `twoRoomCat`)
- Create: `snake.js` (repo root, next to `clues.js` / `door.js`)
- Test: `test/sim.js` (inside `unitTests()`)

**Interfaces:**
- Produces:
  - `BASE.snake = { W: 20, H: 12, need: 3, time: 90, startLen: 6, seg: 0.32, segR: 0.42, headR: 0.5, catchScale: 0.75, speed: 2.6, speedPerSeg: 0.04, maxSpeed: 3.4, turn: 200, crumbBase: 4, crumbPer3: 1, crumbMax: 8, holeReach: 0.75, pickReach: 0.55, eatReach: 0.6, grace: 10, intro: 3.5 }`
  - `Snake.buildArena() -> room` : a room object `Object.assign({}, BASE, {...})` with `id: 'snake'`, `title: 'The Snake Pit'`, `W: 20`, `H: 12`, `snakePit: true`, `solids` (4 furniture pieces, kind `'furniture'`, w 2 h 1 at (4,3), (14,3), (4,8), (14,8)), `holes: [{ side, x, y }]` (centers on the inner wall face: top (10,1), bottom (10,11), left (1,6), right (19,6)), `starts` (16 spots along the walls, none within 2 tiles of a hole), `notes: []`, `boxes: []`, `exit: null`.
  - `Snake.crumbTarget(n) -> number` = `min(crumbMax, crumbBase + floor(n / 3))`.
  - `Snake.spawnCrumb(arena, avoid, rnd = Math.random) -> {x, y} | null` : a free tile center; `avoid = { head: {x,y}, points: [{x,y}] }`; not on a solid, not within 3 tiles of `head`, not within 2 tiles of a hole, not within 1 tile of any `points` (crumbs and critters).

- [ ] **Step 1: Write the failing unit tests** in `unitTests()` under a `--- snake arena ---` heading:
  - `buildArena()` gives `W === 20 && H === 12 && holes.length === 4 && starts.length >= 15`.
  - every start is free floor (use the server's `blocked`-equivalent: not in a solid, inside 1..W-1 / 1..H-1 with `runner.half`) and > 2 tiles from every hole.
  - every hole center is reachable: a critter standing 0.5 tiles in from it is not blocked.
  - `crumbTarget(1) === 4`, `crumbTarget(6) === 6`, `crumbTarget(15) === 8`.
  - 500 `spawnCrumb` calls with a head at (10,6): every result is free, ≥ 3 from the head, ≥ 2 from each hole, ≥ 1 from the given points.
- [ ] **Step 2: Run** `npm run test:unit` — expect FAIL (`Cannot find module '../snake.js'`).
- [ ] **Step 3: Implement** the settings and the three functions. Export with `module.exports = { buildArena, crumbTarget, spawnCrumb, ... }` (later tasks add to it).
- [ ] **Step 4: Run** `npm run test:unit` — expect `ALL PASSED`.
- [ ] **Step 5: Commit** `feat(snake): arena, settings and crumb spawning`.

---

### Task 2: Snake movement, eating and hits (`snake.js`)

**Files:**
- Modify: `snake.js`
- Test: `test/sim.js` (`unitTests()`)

**Interfaces:**
- Consumes: `buildArena()`, `BASE.snake` (Task 1).
- Produces:
  - `Snake.makeSnake(arena) -> sn` : `{ trail: [{x,y}], len: startLen, ang: 0, speed }` starting at the arena center (10, 6) facing right, trail laid out straight to the left.
  - `Snake.body(sn) -> [{x,y}]` : `len` points, head first, spaced `seg` apart along `trail`.
  - `Snake.stepSnake(sn, target, arena, dt)` : moves the head `speed * dt` along `ang`, turning at most `turn` °/s toward `target` ({x,y} or null = keep going), pushes the head onto `trail` and trims `trail` to what `body()` needs.
  - `Snake.grow(sn)` : `len++`, `speed = min(maxSpeed, speed + speedPerSeg)`.
  - `Snake.hits(sn, x, y, r) -> boolean` : true if any body point is closer than `(i === 0 ? headR : segR) * catchScale + r`.
  - `Snake.pickTarget(sn, critters, crumbs) -> {x,y} | null` : the nearest critter that is still inside; but a crumb within 3 tiles of the head that is closer than that critter wins.

Steering (the tests do not determine it): each step try the turn amounts `k * turn * dt` for `k` in `[-1, -0.5, 0, 0.5, 1]`; probe 0.8 tiles ahead on each; drop a probe that is in a solid / outside 1..W-1, 1..H-1 (with `headR`) or within `segR * 2` of a body point after the 4th; of the rest pick the one whose heading is closest to the target. If none is free, take `k = ±1` toward the side whose 0.4-tile probe is free (or +1).

- [ ] **Step 1: Write the failing unit tests** under `--- snake movement ---`:
  - `body(makeSnake(a)).length === 6`, head at (10,6), points `seg` apart (±0.01).
  - after `stepSnake` with a target straight above for 0.1 s, the heading changed by ≤ `200 * 0.1` degrees (+0.5 tolerance).
  - `snake never stalls`: random targets, 2400 steps of 0.05 s with `grow()` every 100 steps (ends length 30): each step the head moves ≥ `0.9 * speed * dt`, never inside a solid or the wall ring.
  - `hits()`: true at the head point with r = 0.28; false at `headR * catchScale + 0.28 + 0.05` straight ahead.
  - `grow()` 30 times from 6: `speed === 3.4` (capped), `len === 36`.
  - `pickTarget`: with a crumb 2 tiles from the head and a critter 1 tile away → the critter; crumb 2 away, critter 5 away → the crumb; critters all `st !== 0` and no crumbs → null.
- [ ] **Step 2: Run** `npm run test:unit` — expect FAIL.
- [ ] **Step 3: Implement** the six functions.
- [ ] **Step 4: Run** `npm run test:unit` — expect `ALL PASSED`.
- [ ] **Step 5: Commit** `feat(snake): smooth steering, growth and hits`.

---

### Task 3: Escape tally on the board (`scoring.js`)

**Files:**
- Modify: `scoring.js`
- Test: `test/sim.js` (`unitTests()`)

**Interfaces:**
- Produces:
  - `makeBoard()` also returns `snake: {}` (id → `{ name, avatar, escapes, played }`).
  - `addSnake(board, results)` : `results = [{ id, name, avatar, escaped }]`; for each: create the entry if missing, `played++`, `escapes++` if escaped, refresh name/avatar.
  - `snakeTable(board) -> [{ id, name, avatar, escapes, played }]` sorted by escapes desc, then played asc, then name.

- [ ] **Step 1: Write the failing unit tests** under `--- snake tally ---`: two `addSnake` calls (Ana escapes twice, Ben once of two, Cleo plays only the second) → `snakeTable` is Ana 2/2, Ben 1/2, Cleo 0/1 in that order; a new `makeBoard()` has an empty table; `addSnake` with a renamed player keeps their count and shows the new name.
- [ ] **Step 2: Run** `npm run test:unit` — expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run test:unit` — expect `ALL PASSED`.
- [ ] **Step 5: Commit** `feat(score): per-player snake escape tally`.

---

### Task 4: Server: from a won café into Part 3

**Files:**
- Modify: `server.js` (`endGame` split, win hook at the "carrier out" line in `update()`, new `startPart3()`, `sendStart`, `update()` branch, debug message)
- Test: `test/sim.js` (new scenario `snakeStart`, update `twoRoomFlow`)

**Interfaces:**
- Consumes: `Snake.buildArena`, `makeSnake`, `crumbTarget`, `spawnCrumb` (Tasks 1-2).
- Produces:
  - `teamResult(reason, who) -> endMsg` : today's body of `endGame` up to and including `Score.addRound` and building `lastEnd`, without sending. `endGame(reason, who)` = `teamResult` + `sendAll` + `broadcastLobby` (Classic and lost rounds unchanged).
  - In `update()`, where the carrier is out: if `g.mode === 'two' && g.part === 2` → `g.teamEnd = teamResult('win', runnerName(carrier)); return startPart3();` else as today.
  - `startPart3()` : `R = Snake.buildArena()`; `g.part = 3`; the new runners are every `g.team` member whose player is connected, in team order: `{ id, x, y (starts[i]), input, out: false, st: 0, k: 0, pl: 0, why: null, lostAt: 0 }` (`st`: 0 inside, 1 safe, 2 out; `why`: `'caught'` / `'time'` / `'left'` once out); `g.runnerIds` and `g.roles` (all `{ isRunner: true, runnerIndex: i, advisors: [] }`) replaced; `g.snake = makeSnake(R)`; `g.crumbs` filled to `crumbTarget(n)`; `g.timeLeft = g.timeLimit = R.snake.time`; `g.order = []`; `g.intro = INTRO ? R.snake.intro : 0`; `sendStart` to everyone (spectators keep `spectator: true`).
  - `sendStart` for part 3: `part: 3`, `room: R`, `runners: runnersInfo()`, `role`, `team`, `intro`, `need: R.snake.need`.
  - Part 3 state message (sent by Task 5's update): `{ t: 's', part: 3, tl, need, rs: [{ x, y, o, c, k, st, pl }], sn: [[x, y], ...] (head first, r2), cr: [[x, y], ...], gx, gy (= head), cats: [] }`.
  - Debug (DEBUG only): `{ t: 'part3' }` from the host while a Two rooms round is playing → `g.teamEnd = teamResult('win', 'test'); startPart3();`.

- [ ] **Step 1: Write the failing scenario `snakeStart`** (5 players, Two rooms, then the host sends `part3`):
  - everyone gets a 3rd start: `start.part === 3`, `start.room.snakePit`, `start.runners.length === 5`, every `role.isRunner` with indexes 0-4;
  - a 6th client that joined during the round gets `role.spectator`;
  - the first Part 3 state: `sn.length === 6`, `cr.length === 5` (4 + floor(5/3)), `tl` 89-90, every `rs[i].st === 0`;
  - the lobby board already counts the round as a win (`board.rounds === 1 && board.wins === 1`) and no `end` was sent yet;
  - a client that closes and reconnects (same id) gets a start with `part: 3` and the same `runnerIndex`.
- [ ] **Step 2: Update `twoRoomFlow`**: after the croissant gets out of Part 2, expect `starts === 3` and `start.part === 3` instead of an `end` (the end checks move to Task 5's flow).
- [ ] **Step 3: Run** `ONLY=snakeStart,twoRoomFlow npm test` — expect FAIL.
- [ ] **Step 4: Implement** `teamResult`, the hook, `startPart3`, the `sendStart` fields, the debug message, and an `update()` branch `if (g.part === 3) return updateSnake(dt);` with a minimal `updateSnake` that only moves critters (reuse the movement block) and sends the Part 3 state (Task 5 fills in the rest).
- [ ] **Step 5: Run** `npm test` — expect `ALL PASSED`.
- [ ] **Step 6: Commit** `feat(snake): a won café leads into Part 3`.

---

### Task 5: Server: Part 3 rules and the end

**Files:**
- Modify: `server.js` (`updateSnake`, `checkDrops`, `doInteract`/`tryCode` guards, end of Part 3)
- Test: `test/sim.js` (scenarios `snakeFlow`, `snakeDrop`, `snakeSolo`; finish `twoRoomFlow`)

**Interfaces:**
- Consumes: Tasks 1-4; `Score.addSnake`, `Score.snakeTable` (Task 3).
- Produces:
  - `updateSnake(dt)` each tick: intro pause (already in `update`); critters move (blocked by solids, not by the snake); a critter inside within `pickReach` of a crumb takes it (`k++`, `ev('crumb', x, y, { i })`, respawn one crumb); the snake picks a target, steps, eats a crumb within `eatReach` of its head (`grow`, respawn); a critter inside with `k >= need` within `holeReach` of a hole center → `st = 1`, `pl = order.length + 1`, `ev('safe', x, y, { i, pl })`, `toast('🎉 Name escaped! (2nd)')`; a critter inside that `hits(sn, x, y, runner.half)` (only when catches are on: always outside test mode, `catSees` in test mode) → `st = 2`, `why = 'caught'`, `ev('caught', x, y, { i })`; `timeLeft -= dt`; ends when no critter is inside or `timeLeft <= 0`.
  - `endSnake()` : remaining inside → `st = 2`, `why = 'time'`; `Score.addSnake(board, team results)`; `lastEnd = Object.assign(g.teamEnd, { snake: { order: [{ id, name, avatar }], left: [{ id, name, avatar, why: 'caught' | 'time' | 'left' }] }, board })`; `phase = 'ended'`; `sendAll(lastEnd)`; `broadcastLobby()`. The lobby message carries `board` (with `snake`) as today.
  - In Part 3, `checkDrops`: a disconnected critter stands still (`input` zeroed); back within `grace` → play on; after `grace` → `st = 2` with `why: 'left'`. The Part 1/2 drop rules and host hand-over do not apply.
  - `interact` and `code` do nothing in Part 3.

- [ ] **Step 1: Write the failing scenarios:**
  - `snakeFlow` (5 players, `part3`): client A teleports (`tp`) onto 3 crumbs in turn (from the state) → `rs[a].k === 3`; teleports next to the left hole → `st === 1`, `pl === 1`, A gets an `ev` `safe` with `pl: 1`, everybody gets a toast containing "escaped"; the host sends `see: true` and B is teleported onto the snake's head → `st === 2` and an `ev` `caught`; a crumb collected by A raised no one else's `k`; when the timer runs out (use a short env `CCH_SNAKE_TIME=3`) the `end` arrives with `end.snake.order` = [A] and `end.snake.left` = the other 4 (B `caught`, the rest `time`), `end.win === true`, and `lobby.board.snake` has A at 1/1 and the rest 0/1.
  - `snakeDrop`: a critter's client closes; after 3 s it is still `st === 0`; it reconnects and keeps its `k`; it closes again and after `grace` (env `CCH_SNAKE_GRACE=2` to keep the test short) it is `st === 2` and later in `end.snake.left` with `why: 'left'`.
  - `snakeSolo`: 5 players, 4 close their sockets, then `part3` → 1 runner; it escapes → `end` arrives at once.
  - `twoRoomFlow`: finish the round through Part 3 (escape one critter, then let `CCH_SNAKE_TIME` run out) and keep the existing end-screen assertions (score labels, two-part replay, keys revealed).
  - A Space/E and a `code` during Part 3 send no `keypad`/event and change nothing.
- [ ] **Step 2: Register** the new scenarios in the runner list at the bottom of `test/sim.js` (`await run(snakeFlow, { CCH_SNAKE_TIME: '3' })`, `snakeDrop` with `{ CCH_SNAKE_GRACE: '2' }`, `snakeSolo` with `{}`), and give `twoRoomFlow` `{ CCH_SNAKE_TIME: '3' }`. Run `ONLY=snakeFlow,snakeDrop,snakeSolo,twoRoomFlow npm test` — expect FAIL.
- [ ] **Step 3: Implement** the above (a spectator page passes `me: -1`); read `CCH_SNAKE_TIME` / `CCH_SNAKE_GRACE` only in test mode.
- [ ] **Step 4: Run** `npm test` — expect `ALL PASSED`.
- [ ] **Step 5: Commit** `feat(snake): crumbs, escapes, catches and the Part 3 result`.

---

### Task 6: Browser: the Snake Pit screen

**Files:**
- Modify: `public/render.js` (new `drawSnakePit(ctx, S, V, opts)`, `drawSnake`, export)
- Modify: `public/index.html` (Part 3 in `setupGame`, `onState`, HUD, intro variant, banners, Safe/Caught rows, own-critter prediction)
- Test: `test/ui.js`

**Interfaces:**
- Consumes: the Part 3 start and state messages (Task 4), events `crumb` / `safe` / `caught` (Task 5).
- Produces:
  - `D.drawSnakePit(ctx, S, V, { me })` : fully lit (no darkness layer, no flashlights); floor and walls (existing `drawBase`), furniture, the 4 holes (dim, and pulsing when `S.rs[me].k >= S.need`), crumbs (🍪), the snake from `V.sn` in the Gummy Noodle look (beads tail-first with the light shine, head ellipse with two shiny eyes, pink cheeks, tongue flicking with `V.t`), critters inside with name tags and a `🍪 n` badge, a ring + "you" on `me`. Safe and caught critters are not drawn in the arena.
  - Client state: `V.sn` follows `S.sn` smoothly (same exponential smoothing as runners when the length is unchanged; copy otherwise).
  - Part 3 layout: one full-width view (`#layout` gets class `pit`; specialist panels empty), HUD pill `🐍 Part 3 of 3`, timer, `🍪 k/3` for me, counts `Safe n · Caught n · Inside n`, and two rows under the view: `Safe:` (🥇🥈🥉 then 4th…, in escape order) and `Caught:`.
  - Banners: on my `safe` event a big centered "🎉 You escaped! {place} of {n}" for 2 s, then a small "✅ Safe · {place}" badge stays; on my `caught` event "🐍 Caught! You're left behind." the same way. Others get the existing toast.
  - Intro: when `start.part === 3 && start.intro > 0`, `playIntro` shows title "🐍 Part 3 of 3 · Final stage", the line "Every critter for themselves! Grab 3 🍪, then dive into a mouse hole.", no player list, and the "Get ready… Go!" line with a 3-2-1; Runners cannot move until it ends (`introOn()` as today).
  - My critter keeps the existing prediction (`predictOwn`), using the arena as `gameRoom`.

- [ ] **Step 1: Write the failing browser checks** in `twoRooms()` after Part 2 starts (the host's page sends the debug `part3` through its WebSocket route): every tab shows `🐍 Part 3 of 3`; the shared canvas aspect is 20/12 (±0.01); the specialist panels are gone; a pixel at the snake head (from the last state) is mint-ish (g > r and g > b); a tab whose critter is teleported onto 3 crumbs and a hole shows "You escaped!" within 1 s and later "✅ Safe"; the other tabs list that player under `Safe:` with 🥇; no console errors. Save screenshot `14-snake-pit`.
- [ ] **Step 2: Run** `npm run test:ui` — expect FAIL.
- [ ] **Step 3: Implement** the renderer and the page changes.
- [ ] **Step 4: Run** `npm run test:ui` — expect `ALL PASSED`; look at the screenshot and compare the snake to mockup A.
- [ ] **Step 5: Commit** `feat(snake): the Snake Pit screen, banners and Gummy Noodle`.

---

### Task 7: Browser: results card, tally and docs

**Files:**
- Modify: `public/index.html` (`showEnd`, `renderBoard`, the waiting-room board box, rules list)
- Modify: `README.md` (Two rooms section: Part 3; scoreboard)
- Test: `test/ui.js`

**Interfaces:**
- Consumes: `end.snake`, `lobby.board.snake` (Task 5), `Score.snakeTable` order (Task 3, re-sorted the same way in the page).
- Produces:
  - End screen: when `m.snake`, a "🐍 Snake stage" card: escape order (🥇 🥈 🥉, then "4th"…, avatar + name) and "Left behind:" with 🐍 caught / ⏰ time / 🔌 left; the title stays "🥐 Heist success!".
  - Board box (waiting room and end screen): a "🐍 Snake escapes" list, `avatar name · escapes/played`, sorted as `snakeTable`, shown when any entry exists; "Reset scores" confirm text becomes "Reset the team scoreboard and the snake escapes?".
  - Rules list (`<ul class="rules">`) and README: one line each on Part 3 (only after a café win, everyone plays, 3 🍪 then a mouse hole, personal tally).

- [ ] **Step 1: Write the failing browser checks**: after the Part 3 round ends, the end overlay has a card containing "Snake stage" and the escaped player's name next to 🥇; back in the waiting room the board shows "Snake escapes" with that player at `1/1`; after the host resets, the list is gone.
- [ ] **Step 2: Run** `npm run test:ui` — expect FAIL.
- [ ] **Step 3: Implement** the card, the list, the confirm text, the rules line and the README section.
- [ ] **Step 4: Run** `npm test && npm run test:ui` — expect `ALL PASSED` twice.
- [ ] **Step 5: Commit** `feat(snake): results card, escape tally and docs`.
