# Two-room mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A lobby mode picker with Classic (unchanged) and Two rooms (2 Runners, two half rooms with keys, then a Classic room), plus opaque darkness and ambient cat meows in both modes.

**Architecture:** Two-room maps are new hand-drawn 23 × 10 ASCII layouts built by a new `rooms/two.js` into the same room object shape the game already uses (the middle wall and middle door are solids, so collision, line of sight and cat path-finding confine everything for free). The server's single `game.guard` becomes `game.guards[]`; a round in Two-rooms mode has `part: 1` (two rooms, keys) then `part: 2` (a normal Classic room via the existing code path). The renderer's fixed `W/H` become per-room.

**Tech Stack:** Node 18+, `ws`, plain browser JS + canvas, Playwright for the UI test. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-05-two-room-mode-design.md`

## Global Constraints

- Classic gameplay, numbers and the 15 Classic layouts do not change. Every existing test keeps passing.
- Two rooms: exactly 2 Runners, needs 3+ connected players; timer 300 s for the whole round (no extra-runner time).
- Alarm, timer and stats carry from Part 1 into Part 2. One end screen, one score, one replay.
- Two-room map: W = 23, H = 10; middle wall column x = 11; each room 10 × 8 floor (x 1..10 and x 12..21, y 1..8); middle door 2 tiles tall.
- Part 1 cat: range 3.6, half-angle 0.58, touchPenalty 30, full route loop.
- Scoring additions: +15 per key found, +15 middle door opened, +30 both Runners out of Part 1.
- Meow every 3–4 s (random) while a round runs, both modes, through the existing sound toggle.
- Darkness alpha = 1 (fully opaque) in both modes.
- The user commits and pushes: implementers **never run `git commit`/`git push`** (blocked in this repo). The "Commit" step of every task is: stop and list the changed files for the user.
- Keep the existing server→client field names (`gx, gy, gm, gw, gs, ag, pn, px, py`, replay `frames[].g`) as "cat 0" so Classic clients and tests keep working; add new fields alongside.

## Review Focus

- A Runner on the middle-door tile when the server moves on (B stands in the open doorway): B must never get stuck inside the door solid, and A must never be pushed through it. Test: in Task 5, teleport B into the doorway then step A towards it.
- Runner A tries to walk through the open middle door: blocked. Runner B through the closed door: blocked. Test in Task 5.
- "Next round" when a player left and only 2 remain while Two rooms is picked: server falls back to Classic with a toast, never starts a broken round. Test in Task 5.
- A Runner disconnects in Part 1 and the 60 s pass: round is called off (`left`), not "the other one carries on". Covered by `dropSeconds` path; test in Task 5 with a short override is not possible, so assert the code path through `swapFlow`-style host hand-over in Part 1 instead.
- Canvas size switches between 23 × 10 (Part 1) and 16 × 10 (Part 2 / Classic) without stretched or blurry maps or a stale darkness layer. Test in Task 6 (UI test reads canvas width before and after Part 2).

---

### Task 1: Opaque darkness and cat meows (both modes)

**Files:**
- Modify: `public/render.js:310-345` (`drawDarkness`)
- Modify: `public/sound.js` (add `meow`)
- Modify: `public/index.html` (meow scheduler in the render loop)
- Test: `test/sim.js` (`unitTests`, "browser files" section)

**Interfaces:**
- Produces: `SFX.play('meow', { pitch?: number })` — `pitch` default 1; `SFX.names` includes `'meow'`.

- [ ] **Step 1: Write the failing test** in `unitTests()` after the "every game event has a sound" check:

```js
ok(SFX.names.includes('meow'), 'the cat has a meow sound');
const rsrc = fs.readFileSync(__dirname + '/../public/render.js', 'utf8');
ok(!rsrc.includes('0.992'), 'the darkness outside the light is fully opaque');
```

- [ ] **Step 2: Run** `node test/sim.js --unit` — expected: the two new checks FAIL.
- [ ] **Step 3: Implement.** In `drawDarkness` use `rgba(22,14,40,1)` for both the layer fill and the fallback gradient end stop. In `sound.js` add a synthesized `meow` (short rising-then-falling tone ~0.35 s, quiet, like the other effects; honour an optional pitch multiplier). In `index.html` add `nextMeow` (seconds) to the render loop: while `screen === 'game' && !ended && S`, when `now() >= nextMeow` play `meow` and set `nextMeow = now() + 3 + Math.random()`; with more than one cat (`S.cats && S.cats.length > 1`) alternate the cat index and use pitch `1` / `0.85`.
- [ ] **Step 4: Run** `node test/sim.js --unit` — expected: ALL PASSED.
- [ ] **Step 5: Screenshot check.** `SHOTS=/private/tmp/claude-501/s/014314187281/scratchpad/shots npm run test:ui`, open the Runner tab screenshot, confirm the area outside the light shows no furniture.
- [ ] **Step 6: Hand over** the changed files to the user (no commit).

### Task 2: Per-room canvas size in the renderer and page

**Files:**
- Modify: `public/render.js` (`W`, `H`, `setRoom`, `darkLayer`, exports)
- Modify: `public/index.html` (`setupCanvas`, `setupGame`, replay canvas)
- Test: `test/sim.js` (`unitTests`)

**Interfaces:**
- Produces: `D.size() -> { W, H }` in pixels for the current room (`R.W * T`, `R.H * T`); `D.setRoom(room)` updates them. `D.W`/`D.H` stay as getters for compatibility.
- Produces (page): `resizeCanvas(canvas, ctx)` re-applies the size for the current room; called for the shared canvas and every panel canvas in `setupGame`, and for the replay canvas whenever the replay's room changes.

- [ ] **Step 1: Failing test** in `unitTests()`:

```js
const D2 = require('../public/render.js');
D2.setRoom(Object.assign({}, Rooms.getRoom('kitchen', 0), { W: 23 }));
ok(D2.size().W === 23 * D2.T && D2.W === 23 * D2.T, 'the renderer follows the room width');
D2.setRoom(Rooms.getRoom('kitchen', 0));
ok(D2.size().W === 16 * D2.T, 'and goes back for a Classic room');
```

- [ ] **Step 2: Run** `node test/sim.js --unit` — FAIL (`size` not a function).
- [ ] **Step 3: Implement.** `W`/`H` become `let`, set in `setRoom`. `darkLayer` recreates its canvas when its size differs from the target canvas. `setupCanvas` in the page sets `c.width = D.size().W * k` etc. and is re-run per round (keep the context `scale` correct by resetting the transform).
- [ ] **Step 4: Run** `node test/sim.js --unit` and `node test/sim.js --quick` — ALL PASSED.
- [ ] **Step 5: Hand over** changed files.

### Task 3: Two-room layouts, builder, validator, clues

**Files:**
- Create: `rooms/two.js` (builder, mirror, validator, picker, half-room helper)
- Modify: `rooms/index.js` (add colors `c` Teal `#7fe0d8`, `m` Pink `#ffb3d9`; export `COLORS`; reuse helpers)
- Modify: `rooms/kitchen.js`, `rooms/office.js`, `rooms/storeroom.js` (add `twoLayouts`, 2 each)
- Modify: `clues.js` (`makeClues(R, truth, opts)` with `opts.needPlace`)
- Modify: `public/room.js` (add `twoRoomCat`, `twoRoomTime`)
- Test: `test/sim.js` (`unitTests`, new "two rooms" section)

**Interfaces:**
- Layout format (`twoLayouts[i]`): `{ name, rows: [8 strings × 21 chars], routes: { left: [[x,y,pause]…], right: [[x,y,pause]…] } }`. Column index 10 is `|` (wall) or `D` (middle door, exactly 2 vertically adjacent tiles). Same legend as Classic plus `c`/`m`. Each half: exactly 4 containers (8 distinct colors across the map), 1–2 `x`, one start (`1` in the half with `E`, `2` in the other), `E` (2 tiles on an outer wall of its half, only in one half), no `n`. Route x/y are full-map coordinates.
- `Two.buildTwoRoom(themeKey, index, mirror: boolean) -> room` with `W: 23, H: 10, twoRoom: true`, `solids` (containers and furniture get `half: 0|1`; wall pieces `kind: 'wall'`; the door `{ id: 'mdoor', kind: 'door', x: 11, y, w: 1, h: 2 }`), `boxes`, `exit`, `keypad` (exit centre), `door: { x: 11.5, y: doorY + 1 }`, `starts: [startA, startB]`, `start`, `notes: []`, `halves: [exitRoom, backRoom]` each `{ x0, x1, route, routeLoop: true, cups: [ids] }`, merged `neighbors`/`walls` (walls computed per half: a container at its half's x0 is on the `left` wall, at x1 on the `right` wall), `route: halves[0].route`, and the cat settings from `twoRoomCat` applied to `guard.range`, `guard.half`, `touchPenalty`; `timeLimit: twoRoomTime`. `mirror` reverses every row and maps route/start x to `23 - x`.
- `Two.halfRoom(room, i) -> { solids, neighbors, walls, noun }` — containers and furniture of half `i` only (input for `makeClues`).
- `Two.validateTwoRoom(room, makeClues) -> string[]` — per half: start/route on free floor inside the half, route ≥ 4 points, legs clear of solids, every route point ≥ 2.5 tiles from that half's start, a spawn point ≥ 3.5; flood fill from each start with the door closed reaches all its containers and boxes and never the other half; the exit is reachable from start A; both tiles beside the door are free floor; `makeClues(halfRoom, id, { needPlace: true })` gives 2–3 clues for every container.
- `Two.LIST` (`[{ key, index }]`), `Two.pickTwoRoom(prev) -> room` (random layout, random mirror, never the same layout twice in a row).
- `Two.otherTheme(key) -> classic room` picks a Classic room from a different theme when possible (used for Part 2).
- `makeClues(R, truth, opts)`: with `opts.needPlace` every returned set contains at least one furniture or wall statement. Default behaviour unchanged.
- `room.js`: `twoRoomCat: { range: 3.6, half: 0.58, touchPenalty: 30 }`, `twoRoomTime: 300`.

- [ ] **Step 1: Failing tests** in a new `--- two rooms ---` section of `unitTests()`:

```js
const Two = require('../rooms/two.js');
ok(Two.LIST.length === 6, '6 two-room layouts (2 per theme)');
let tp = [];
for (const r of Two.LIST) for (const m of [false, true]) tp = tp.concat(Two.validateTwoRoom(Two.buildTwoRoom(r.key, r.index, m), makeClues));
ok(tp.length === 0, 'every two-room layout is fair, mirrored or not' + (tp.length ? ' -> ' + tp.slice(0, 5).join('; ') : ''));
const t0 = Two.buildTwoRoom('kitchen', 0, false), t1 = Two.buildTwoRoom('kitchen', 0, true);
ok(t0.W === 23 && t0.H === 10 && t0.twoRoom, 'two-room maps are 23 x 10');
ok(t0.halves.every(h => h.cups.length === 4) && new Set(t0.solids.filter(s => s.kind === 'cupboard').map(s => s.id)).size === 8, '4 containers per room, 8 different colors');
ok(t0.exit.x < 11 !== t1.exit.x < 11, 'mirroring moves the exit room to the other side');
ok(t0.solids.some(s => s.id === 'mdoor' && s.x === 11 && s.h === 2), 'the middle door sits in the middle wall');
let dull = 0;
for (const r of Two.LIST) { const room = Two.buildTwoRoom(r.key, r.index, false); for (const i of [0, 1]) { const h = Two.halfRoom(room, i); for (const id of room.halves[i].cups) for (let k = 0; k < 20; k++) { const cl = makeClues(h, id, { needPlace: true }); const res = cl && solveClues(h, cl); if (!res || res.length !== 1 || res[0] !== id || cl.every(s => / the \w+ \w+\.$/.test(s) && s.startsWith('It is NOT the '))) dull++; } } }
ok(dull === 0, 'two-room clues single out one container and always need the map');
```

- [ ] **Step 2: Run** `node test/sim.js --unit` — FAIL (module not found).
- [ ] **Step 3: Implement `rooms/two.js`, the colors, `needPlace`, the `room.js` values**, then draw the 6 layouts (Kitchen, Back Office, Storeroom × 2; vary which wall the exit is on and where the door sits vertically). Furniture of one piece must stay inside one half. Reuse the Classic builder's flood fill / rectangle check by factoring it out of `buildRoom` into a shared helper rather than copying it.
- [ ] **Step 4: Run** `node test/sim.js --unit` until ALL PASSED (fix layouts, not the validator, when a layout fails).
- [ ] **Step 5: Hand over** changed files.

### Task 4: Server: several cats (no gameplay change)

**Files:**
- Modify: `server.js` (`game.guard` → `game.guards[]`; `stopChase`, `noise`, the guard part of `update`, `recordFrame`, the state message)
- Test: `test/sim.js` (existing tests + one new assertion in `scenario`)

**Interfaces:**
- Guard object gains `route`, `routeLoop`, `zone` (`{ x0, x1 }` floor tile range it belongs to; Classic: the whole room), `ping` (`{ n, x, y, t }`, moved from `game.ping`).
- `noise(x, y)` alerts/sends the guard whose `zone` contains `x`. `stopChase(gd)` uses `gd.route`.
- State message adds `cats: [{ x, y, m, w, a, pn, px, py }]` (one per guard); `gx, gy, gm, gw, gs, ag, pn, px, py` stay = cat 0. `seen` stays "any cat chases someone".
- Replay frames add `gs: [[x, y, mode], …]`; `g` stays cat 0.

- [ ] **Step 1: Failing test** in `scenario()` after "radar blip data is sent":

```js
ok(Array.isArray(runner.last.cats) && runner.last.cats.length === 1 && runner.last.cats[0].x === runner.last.gx, 'the state lists every cat (1 in Classic)');
```

- [ ] **Step 2: Run** `node test/sim.js --quick` — FAIL on that line only.
- [ ] **Step 3: Implement** by looping the existing guard logic over `game.guards` (vision, chase, touch and alarm-cooling rules unchanged; the alarm cools only while no cat chases or sits).
- [ ] **Step 4: Run** `node test/sim.js` (full) — ALL PASSED.
- [ ] **Step 5: Hand over** changed files.

### Task 5: Server: mode picker, Part 1 rules, Part 2 hand-off, scoring, replay

**Files:**
- Modify: `server.js`
- Modify: `public/rules.js` (`interactTarget`, `promptText`)
- Modify: `scoring.js`
- Test: `test/sim.js` (new `twoRoomFlow`, `twoRoomRules`, `twoRoomFallback`; unit tests for rules and scores)

**Interfaces:**
- Client → server: `{ t: 'mode', mode: 'classic' | 'two' }` (host only, lobby or ended phase). Lobby message adds `mode`.
- Start rules: if `mode === 'two'` and fewer than 3 connected players → start Classic instead and toast `"Two rooms needs 3 players, so this round is Classic."`
- Roles in Two rooms (`assignTwo(order, rot, part)`): `ring[0]` = Runner A (index 0, Exit room), `ring[1]` = Runner B (index 1, Back room); the rest: 1 player → `clue+map+lookout`, 2 → `clue` / `map+lookout`, 3+ → cycle `clue, map, lookout`. Part 2 re-runs it with the same `order`/`rot`, so nobody changes job.
- Part 1 clue advisor: `{ type: 'clue', keySets: [{ room: 'exit' | 'back', key: 'door' | 'exit', statements }], statements: [], decoder: [] }`; 1 keeper gets both sets, with 2+ keepers keeper `j` gets set `j % 2`. `holding()` for it: `{ type: 'clue', rooms: ['exit','back'] (the sets held), syms: [] }`.
- Start message adds `mode`, `part` (1 | 2, Classic: omitted), `tl` (time left), `al` (alarm). `debug` in Part 1: `{ keys: { door, exit } }`.
- Game state adds `mode`, `part`, `keys: { door: id, exit: id }`, `kd`/`ke` (runner index holding the door / exit key, -1), `dop` (middle door open). State message adds `part, kd, ke, dop`.
- `RULES.interactTarget(R, x, y)` adds `{ k: 'mdoor', d }` within `R.keypadRange` of `R.door` (only when `R.door`). `RULES.promptText(R, t, st, me)` (new `me` = runner index): `mdoor` → open: `{ text: 'Middle door is open', done }`; `st.kd === me` → `{ text: 'Open the middle door', btn: 'USE' }`; else `{ text: 'Middle door: locked, it needs a key', done }`. In a `twoRoom` room `pad` → `st.ul` `'Exit is unlocked'` done; `st.ke === me` `'Unlock the exit'` (btn `USE`); else `'Exit: locked, it needs the key'` done.
- Part 1 interactions (`doInteract`): right container in the Exit room → `kd = ridx`, event `key` `{ i, id, key: 'door' }`; in the Back room → `ke = ridx`, event `key` `{ key: 'exit' }`; wrong container → as Classic but `noise` goes to that room's cat. `mdoor` with `kd === ridx` → `dop = true`, `kd = -1`, event `mdoor`. `pad` with `ke === ridx` → `unlocked = true`, `ke = -1`, event `unlock`.
- Collision `blocked(x, y, h, who)`: the `mdoor` solid is skipped only when `game.dop && who === 1` (Runner B). Cats and Runner A always treat it as solid.
- Exit in Part 1: a Runner on the exit mat with `unlocked` goes out (event `out`). Both out → `startPart2()`: Classic room via `Two.otherTheme(R.id)`, `tuneRoom(room, 2)`, new truth/clues/door code, one guard, Runners at `starts[0..1]`, `out = false`, `notes/op/cro/carrier/unlocked/keyCool/doorCool` reset; `timeLeft`, `alarm`, `stats`, `events`, `frames` kept; event `part2`; toast `"🚪 You're out of the two rooms! Now the café: find the 🥐 and crack the door code."`; `sendStart` to everyone.
- Drops in Two rooms: a Runner lost for `dropSeconds` always ends the round (`left`).
- `Score.scoreRound(st)` adds optional `keys` (count), `mdoor` (bool), `part1` (bool) → `🔑 n key(s) found` +15 each, `🚪 Middle door opened` +15, `🏃 Out of the two rooms` +30.
- End message: `reveal.keys = { door: name, exit: name, doorClues, exitClues }` in Two rooms; `replay.parts = [{ t0, room }]` (one entry in Classic, two after Part 2 starts); frames stay one list.

- [ ] **Step 1: Failing unit tests** (rules + score):

```js
const tr = Two.buildTwoRoom('kitchen', 0, false);
const atDoor = RULES.interactTarget(tr, tr.door.x - 1, tr.door.y);
ok(atDoor && atDoor.k === 'mdoor', 'next to the middle door targets it');
ok(RULES.promptText(tr, atDoor, { kd: 0 }, 0).btn === 'USE' && RULES.promptText(tr, atDoor, { kd: -1 }, 0).done, 'the middle door prompt depends on holding the key');
const two = Score.scoreRound({ win: false, keys: 2, mdoor: true, part1: true, wrong: 0, badCodes: 0, timeLeft: 0, maxAlarm: 50 });
ok(two.pts === 30 + 15 + 30, 'two-room progress scores: ' + two.pts);
```

- [ ] **Step 2: Failing flow tests** in `test/sim.js`, run with `CCH_ROOM` unset:
  - `twoRoomFlow()`: 4 clients; host sends `mode: 'two'` then `start`. Assert: `start.mode === 'two' && start.part === 1 && start.room.W === 23`; exactly 2 Runners with indexes 0 and 1; `start.timeLimit === 300`; clue keeper `keySets` cover both rooms and each set solves (`solveClues(Two.halfRoom(room, i), statements)` → the debug key id); `last.cats.length === 2`. A teleports to its key container, interacts → `last.kd === 0` and a `key` event; A opens the middle door → `last.dop === 1`. B gets the exit key → `last.ke === 1`; B teleports to the Exit room side of the door and walks through (input towards the exit room, then check `B.me().x` is on the other side); B unlocks the exit → `last.ul === 1`; both teleport onto the exit → everyone gets a second start with `part === 2`, `room.W === 16`, `tl < 300` and `al` equal to the alarm before. Then finish the Classic part exactly like `doorFlow` (notes → code → croissant → exit) and assert `end.win`, `end.score.parts` contains the key, middle-door and two-rooms lines, `end.replay.parts.length === 2`.
  - `twoRoomRules()`: 3 clients, Two rooms. Runner A walks into the closed door (blocked), B walks into the closed door (blocked); open it (debug teleport A to key, interact, interact at door); A walks at the open door from its side for 1 s → still in the Exit room; B teleported into the doorway can step both ways; a wrong container in the Back room puts `cats[1].a === 1` and leaves `cats[0].a === 0`.
  - `twoRoomFallback()`: 2 clients, host sends `mode: 'two'` then `start` → `start.mode === 'classic'` and a toast containing `needs 3 players`.
- [ ] **Step 3: Run** `node test/sim.js --quick` — the new tests FAIL.
- [ ] **Step 4: Implement** the interfaces above in `server.js`, `public/rules.js`, `scoring.js`. Keep Classic paths identical (Classic `game.part` is `undefined`).
- [ ] **Step 5: Run** `node test/sim.js` (full) — ALL PASSED.
- [ ] **Step 6: Hand over** changed files.

### Task 6: Browser: mode picker, Part 1 screens, light clipping, replay, docs

**Files:**
- Modify: `public/index.html`
- Modify: `public/render.js` (middle wall + door drawing, multi-cat Lookout/radar/mood, keys on runners, light clipped to the Runner's half, replay part switching)
- Modify: `README.md` (mode section, files list, test notes)
- Test: `test/ui.js` (new Two-rooms pass), `test/sim.js` (page id check already covers new ids)

**Interfaces:**
- Consumes: everything from Tasks 2, 4, 5 (`cats`, `part`, `kd`, `ke`, `dop`, `keySets`, `replay.parts`, `promptText(R, t, st, me)`).
- Lobby: host sees two buttons `#modeClassic`, `#modeTwo` (Two disabled with a note when fewer than 3 connected); everyone else sees the chosen mode in `#modeNote`.
- `drawShared(ctx, S, V, opts)`: in a `twoRoom` room each light is clipped to the half its Runner stands in (`x < 11` → x 1..11, else 11..22); the cat of the other half is never drawn for a Runner. Specialists see all lights (unclipped by half, still opaque elsewhere).
- Map and shared views draw the middle wall pieces as wall, the door closed/open (🔒/🚪), and a 🔑 bobbing next to a Runner who holds a key (`S.kd`/`S.ke`).
- Lookout: draws `data.routes` (one per cat, from `role` in Part 1) and one radar blip per `S.cats[i]`, mood label per cat above its half.
- HUD in Part 1: `#loot` shows key progress (`🔑 Find the keys` → `🔑 Middle-door key found` … `🚪 Middle door open` → `🔓 Exit open: both get out!`), `#notesPill`/`#doorPill` hidden; a `#partPill` shows `Part 1 of 2: two rooms` / `Part 2 of 2: the café`.
- Clue Keeper card in Part 1: one block per `keySets` entry headed `🔑 Middle-door key, in the Exit room` / `🔑 Exit key, in the Back room`.
- Runner hint text in Part 1 explains their own goal (A: find the middle-door key and let B in; B: find the exit key, come through and unlock the exit).
- Replay: picks the `replay.parts` entry for the current time, calls `D.drawReplay` with that room (the renderer swaps room and size for the call and restores them), resizing `#replayCv` when the part changes. End reveal lists the two key containers and their clues, then the Part 2 croissant/code/clues.

- [ ] **Step 1: Failing UI test.** Extend `test/ui.js` with a second server run (no `CCH_ROOM`, `CCH_CAT` off): 3 tabs; host clicks `#modeTwo`, then `#startBtn`. Assert: Runner tab shows `#partPill` text `Part 1 of 2`; the shared canvas `width / height` ratio is `23 / 10` (±0.01); the Clue Keeper tab shows 2 `🔑` key blocks when it is the only Clue Keeper; using the debug keys, play Part 1 through (same moves as `twoRoomFlow`, over the page WebSocket) and assert `#partPill` becomes `Part 2 of 2` and the canvas ratio becomes `16 / 10`; no page errors.
- [ ] **Step 2: Run** `npm run test:ui` — the new checks FAIL.
- [ ] **Step 3: Implement** the page and renderer changes listed above. Update `README.md`.
- [ ] **Step 4: Run** `npm run test:all` — ALL PASSED. Take screenshots (`SHOTS=…`) of Part 1 for the Runner, Mapper and Lookout and look at them.
- [ ] **Step 5: Hand over** changed files and the screenshot paths.
