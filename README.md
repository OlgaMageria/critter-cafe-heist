# 🐭🥐 Critter Cafe Heist

A co-op coffee-break game for remote teams. 1 to 15 players, about 5 minutes per round.
The **Runners** are tiny critters (the animal each player picked) sneaking through a cafe at night.
Everyone else is a **specialist with a private screen**, and you only win by talking (on Google Meet).

## Game modes

| Mode | Players | In short |
| --- | --- | --- |
| 🥐 **Classic** | 1+ | One café: find the golden croissant, crack the door code, get out before the alarm or the timer. |
| 🚪🚪 **Two rooms** | 5+ | Three parts in one round: **two rooms** joined by a middle door (keys instead of a croissant), then **the café**, then, if the café is won, **🐍 the Snake Pit**, every critter for themselves. |
| 😈 **Mafia** (a switch) | 5+ | Works with both modes. In the café, secret villains try to make the heist fail, every Runner holds a secret fact, the crew can vote to lock someone up, and everybody plays for **personal points**. |

The host picks the mode and the Mafia switch in the waiting room. With too few players, the round falls back to Classic or plays without Mafia, and the game says so.

## Run it

You need [Node.js](https://nodejs.org) 18 or newer.

```bash
npm install
npm start
```

Open `http://localhost:3000` on your laptop. That is your own copy of the game.

## Let remote teammates join

Your laptop is not reachable from the internet, so you need a tunnel that gives you a public link.
Keep `npm start` running, open a second terminal, and use ONE of these:

- **Cloudflare quick tunnel** (no account): install `cloudflared`, then run
  `cloudflared tunnel --url http://localhost:3000`
  It prints a `https://something.trycloudflare.com` link.
- **ngrok** (free account): `ngrok http 3000`
- **VS Code**: Ports tab, forward port 3000, set visibility to Public.

Paste the link into the Meet chat. Everyone opens it, picks a name and an animal, and the first person in
(the 👑 host) picks a mode (**🥐 Classic** or **🚪🚪 Two rooms**, see below), can flip the **😈 Mafia** switch (5+ players, see below) and clicks **Start the heist!**.

- Up to **15 players**. Number 16 sees "Lobby full" and can try again when someone leaves.
- Late? Open the link anyway. If a round is running you watch it (⏳ in the crew list) and get a role as soon as the host starts the next round.

If everyone is on the same office network you can also share the `Same network` address printed by `npm start`.

## How a round works

| Role | Sees | Does NOT know |
| --- | --- | --- |
| **Runner** | only a small flashlight circle around themselves | where things are, which cupboard is right, the door code, where the guard is |
| 📜 **Clue Keeper** | clues about which cupboard hides the 🥐, plus the **decoder card** for the door code | the map |
| 🗺️ **Mapper** | the whole kitchen, the Runners' live positions, the 📝 note spots and the 🔢 keypad | which cupboard is right, where the guard is |

Nobody but the Runners ever sees the guard cat, and they only see it when it walks into their flashlight.

### Rooms and layouts

Every round picks a random room and a random layout (never the same layout twice in a row):

| Room | Containers | Layouts |
| --- | --- | --- |
| The Kitchen | cupboards | Classic, Open plan, Galley, Corner counter, Island kitchen |
| The Back Office | cabinets | Open office, Cubicles, Boardroom, Lounge, Corridor |
| The Storeroom | crates | Aisles, Cold store, Maze, Loading bay, Wine cellar |

Layouts move the colored containers, furniture, hiding boxes, sticky notes, start spots, the guard's route and the **door** (it can be on any wall).
Clues can also say "NOT on the north wall" etc. A start-up check validates every layout (reachability, fair clues, guard route clear of furniture and away from the start spots).

1. The croissant hides in one of **6 colored containers** (cupboards, cabinets or crates). The Clue Keepers hold 2 or 3 short clues (like "it is right next to the sink" or "it is NOT the red cupboard"). The Mapper knows which cupboard is next to what, so clues and map have to be combined. Guide the Runner there and press **Space / E**.
   Don't brute-force it: a wrong cupboard is noisy (**+25 alarm**) and puts the guard cat on **alert for 8 seconds** (faster, fewer pauses, longer view). Noise (a wrong container or code) also makes the cat walk over to look and search around there for 3 s before it goes back to its route.
2. **The door has a keypad lock (3 digits).** Three sticky notes 📝 lie around the kitchen. The Runner reads one by standing on it and pressing Space / E. Each note shows a **symbol** (🍓 🐟 🌙 ⭐ 🍄 🔔), and everybody sees it once it is read. Only the Clue Keeper's decoder card knows which digit each symbol stands for. The code is the digits in note order 1, 2, 3. The Runner stands near the door, presses Space / E to open the keypad and types it in. A wrong code is loud: **+15 alarm** and the keypad is blocked for 3 seconds.
3. With the croissant AND the open door, the Runner **carrying the croissant** steps into the **EXIT** and you win. Other Runners may leave too, but they don't have to.
4. The cat sees a Runner if they stand in its (invisible) view cone with a clear line of sight. It only senses you all around when you're right next to it (0.4 tiles), so you can sneak behind it. Hide inside a 📦 box and it can't see you at all.
5. When the cat first spots someone it shows ❓ for half a second: duck away and nothing happens. After that it shows ❗ and **chases** that Runner. Being chased costs nothing: the cat (3.0 tiles/s) is slower than a Runner (3.8), and it gives up after 1.5 s without seeing you (hiding in a 📦 box counts) or after 8 s. Only a **touch** raises the alarm (+34 with one Runner). Then the cat sits down for 3 s to wash its paws, walks back to its route and ignores everyone for 2 s.
6. The alarm only goes up from touches, wrong containers and wrong codes. It cools down slowly (2% per second) while the cat is calm, but not while it chases someone or washes its paws. Alarm at 100%, or the timer running out, and you lose.
7. Outside a Runner's flashlight the room is completely dark.

### 🚪🚪 Two rooms

Picked by the host in the waiting room (needs **5+ players**: 2 Runners, a Clue Keeper and a Mapper for each room; with fewer the round is Classic). Exactly **2 Runners**, one timer of **5:00** for the whole round.

**Part 1: two rooms.** The map is a bit wider and split in half by a wall with a **middle door**. Each room has its own cat (view 3.6 tiles, +30 alarm per touch), 4 containers and a hiding box or two.

- **Runner A** starts in the room with the exit. The **key to the middle door** is in one of their 4 containers. With it, Runner A opens the middle door (Space / E next to it). Runner A can never walk through that door.
- **Runner B** starts in the back room (no exit). The **exit key** is in one of their 4 containers. Once the middle door is open, B comes through and unlocks the exit with it (Space / E next to the exit).
- Part 1 is done when **both** Runners have gone out. The cats stay in their own rooms, but once B is in the exit room, that room's cat can chase B too.
- Specialist roles go round: Clue Keeper, exit-room Mapper, back-room Mapper, Clue Keeper, ...
- The Clue Keepers hold clues for both keys (with 2 Clue Keepers each takes one room); clues about walls mean that room's own walls.
- **Each Mapper sees only their own room** (and the Runner in it); the other room is dark on their screen. If a Mapper loses their connection for 5 seconds, the other Mapper gets their room too.

**Part 2: the café.** Both Runners appear in a random Classic room (from another theme) and it plays exactly like Classic with 2 Runners: croissant, sticky notes, door code. Both Mappers now see the whole café. The timer and the alarm carry on from Part 1, and the round gets one score (keys +15 each, middle door +15, out of the two rooms +30, plus the usual points) and one replay of both parts. With **😈 Mafia** on, Part 2 is the mafia café instead: the jobs are dealt fresh (1 Mapper, 1 Clue Keeper, everyone else a Runner) with a new who-is-who screen (see 😈 Mafia below).

**Part 3: the Snake Pit** (only when the café is won), see below.

The two-room maps live in each theme file under `twoLayouts` (2 per theme, randomly mirrored, so the exit room can be on either side). `rooms/two.js` builds and checks them.

### 🐍 The Snake Pit (Two rooms, Part 3)

The team score is already in; now it's **every critter for themselves**. Every player of the round (not someone who joined during it) gets a critter in a fully lit 20 x 12 pit with one big snake and no cats. Walk over **3 🍪 crumbs**, then dive into one of the **4 mouse holes** (one in each wall; they glow once you have 3 crumbs). The snake hunts the nearest critter, eats crumbs too and grows one segment per crumb (and gets a little faster, but never as fast as you). Touch it and you're **left behind**. 90 seconds; whoever is still inside then is left behind too, and so is a player who loses their connection for more than 10 seconds. Escaping shows "🎉 You escaped! 2nd of 7", then you watch the others. The end screen lists the escape order (🥇🥈🥉…) and who was left behind, and the scoreboard keeps a **🐍 Snake escapes** tally per player (escapes / Part 3s played) until the host resets the scores. All the numbers live in `public/room.js` under `snake`.

### 😈 Mafia

A switch in the waiting room, next to the mode. The host flips it (it is greyed out under **5 players**). It works with **Classic** (the whole round is the mafia café) and with **Two rooms** (Part 1 and Part 3 stay as they are; Part 2, the café, is the mafia café). With the switch off, everything plays exactly as before.

If fewer than 5 players are left when a round starts (Classic) or when Part 2 starts (Two rooms), that round has no mafia and the game says so: `😈 Mafia needs 5 players, so this round is without it.`

**Who gets what.** Roles are dealt fresh: **1 Mapper, 1 Clue Keeper, everyone else a Runner.** Secret **villains** are mixed in, and they can have any seat:

| Players | Villains |
| --- | --- |
| 5-6 | 1 |
| 7-11 | 2 |
| 12+ | 3 |

A who-is-who screen shows only the public jobs, never sides. Then each player's own screen shows **😇 crew** or **😈 villain** (villains see who the other villains are). The villains want the heist to fail. The crew wants the croissant carrier out of the door.

**Secret information, so every claim can be a lie.**

- The Clue Keeper has all the croissant clues and **3 of the 6 decoder entries**. At least one symbol of the door code is not on that half.
- Every Runner has **one true secret fact**, like `NOT the pink crate` or `🍓 = 4`. Villains get true facts too; whether to tell the truth is their choice. Every round at least one Runner has a crate fact and at least one has a fact from the Clue Keeper's half, so you can check each other.
- **Sticky notes are private.** Only the Runner who reads a note sees its symbol. Everyone else sees `📝 Ana read note 2` and has to take their word for it.
- A Runner's game view fits the screen without scrolling, with a panel (about 20% of the width) on the right: side, secret fact, the villain's trick, and the notes they have read.

**What villains can do.**

- Normal actions on purpose: a wrong crate, a wrong code, wasting time, lying.
- **Lights-out (villain Runners only).** Each round every villain Runner gets a secret trigger: opening one particular crate (never the croissant's), reading one particular note, entering a hiding box, or opening the keypad. Doing it switches off **every Runner's flashlight for 3 s** (the Mapper's map goes dark too). Only the villain's own light stays on, and only on their own screen, so the others cannot tell who did it. A short 1 to 2 s delay passes first, so it cannot be linked to the action. Everybody just sees `💡 The lights went out!` (no name). A villain has **2 uses per round, at least 20 s apart**. A crate trigger still costs the usual alarm.

**Keeping sabotage in check.**

- **The croissant can be taken.** A Runner next to the carrier (within 1 tile) presses **Space / E** to take it: `🥐 Ben took the croissant from Ana`. A villain cannot grab it and stall.
- **One container per Runner per café minute.** Minutes count from when the café starts. A second try in the same minute does nothing, and only that Runner sees `🐾 You can open another one in 0:23`.
- **A wrong code blocks that Runner's keypad for 30 s.** Other Runners can still try (the usual 3 s block for everyone stays).
- The timer gets longer with more Runners: **5:00 + 40 s per Runner beyond the first, at most +2:00** (in Two rooms: 40 s per Runner beyond the second, added when Part 2 starts). The cat gets gentler as usual.

**The lock-up vote.** Any player who is not locked up can start `🔒 Lock up Ana?`. Everyone in the round votes except the accused and players already locked up. The accused is locked up when **yes votes are more than half** of the voters (`floor(voters / 2) + 1`). You have **20 s** to vote, only one vote can run at a time, and whoever started one has to wait **30 s** before starting another. A locked Runner sits in a cage where they stand, cannot move or act, and drops the croissant at their feet if they carry it (anyone picks it up with Space / E). A locked Mapper or Clue Keeper loses their screen: the map, or the clues with the decoder card, go to whoever started the vote (or, if they can't take it, to a random free Runner), and everybody is told who holds them now. A Runner who gets the clues reads them in their right panel; a map goes under their view (scroll down). A Mapper who gets the clues sees them under the map, and a Clue Keeper who gets the map sees it under the clues. The starter may be a villain: a crew that locks up an innocent Mapper might hand the map to the one who talked them into it. Locking up an innocent costs nothing extra, and the accused's side stays secret until the end.

**How it ends.** The **villains win** if the alarm hits 100% or the time runs out. The **crew wins** when the croissant carrier gets out. The end screen reveals the villains (and who switched the lights off, and when). If a round is called off (see More Runners), nobody's tally or points change, but the villains are still revealed.

**Personal points** (mafia rounds only). Everybody earns points for playing their role well, so being a villain pays off too. The end screen lists each player's points and what earned them, instead of the team's points list. The team score is still recorded in the team history. Every seat can reach about the same top score:

| What happened | 😇 Crew Runner | 😇 Crew Mapper / Clue Keeper | 😈 Villain Runner | 😈 Villain Mapper / Clue Keeper |
| --- | --- | --- | --- | --- |
| The heist is won (the carrier gets out) | **+40** | **+40** | | |
| The heist fails (alarm or time) | | | **+60** | **+60** |
| Found the croissant | **+30** | | | |
| Carried it out | **+30** | | | |
| First to read a note (each note) | **+5** | | | |
| Typed the right code | **+20** | | | |
| Clean heist: croissant found, at most 1 empty container opened in the café | | **+30** | | |
| The first code typed in the café was right | | **+20** | | |
| Voted yes on a lock-up that caught a villain (each; the starter counts as yes) | **+20** | **+20** | | |
| Voted yes on a lock-up of an innocent (each) | **-10** | **-10** | | |
| Each lights-out (2 per round) | | | **+10** | |
| Each empty crate or wrong code they caused (at most 4) | | | **+5** | |
| Each crew player locked up by a vote | | | **+20** | **+20** |
| Each empty container a crew Runner opened (at most 4) | | | | **+10** |
| Never locked up | | | **+30** | **+30** |
| **Best round** (1 villain; the crew catches them, or 1 innocent is locked up) | **155** | **110** | **150** | **150** |

**The tally.** The scoreboard has a **🏅 Personal points** leaderboard (each player's points total, plus 😇 crew wins / rounds as crew and 😈 villain wins / rounds as villain). Reset scores clears it. All the numbers live in `public/room.js` under `mafia` (and `mafia.points`).

### More Runners

Roles go round in a circle: Runner, Clue Keeper, Mapper, Clue Keeper, Runner, Clue Keeper, ...
So with 5 players the 5th is a **second Runner**, with 9 players a third, with 13 a fourth.
Every Runner has their own flashlight and sees only that; the specialists see all the flashlights at once, with each Runner's name and a colored ring.
The croissant is carried by whoever opens the right cupboard, the code and the alarm are shared, and **only the carrier has to get out**. A Runner who is out is safe and can help on Meet. If a Runner loses their connection, the host can hand their critter to another player within 60 seconds. If nobody takes over, a Runner without the croissant just leaves the room and the round goes on; if they carried it (or were the last one inside), the round is called off.
Every extra Runner adds 40 seconds to the 5:00 timer, and the cat gets gentler:

| Runners | Cat view range | Cone | Alarm per touch | Patrol |
| --- | --- | --- | --- | --- |
| 1 | 4.2 tiles | wide | +34 (3 touches = busted) | the whole route, in a loop |
| 2 | 3.6 | narrower | +30 | 3 neighbouring stops, back and forth |
| 3 | 3.2 | narrower | +25 | 3 neighbouring stops, back and forth |
| 4+ | 3.0 | narrowest | +25 | 3 neighbouring stops, back and forth |

On alert (after a wrong container) the cat patrols 1.25x faster and chases 1.1x faster (still slower than a Runner). The numbers live in `public/room.js` (`crowd` and the chase settings above it).

### Who has what

Above the maps, the 🧩 **Team** strip shows every player and exactly what they hold (for example `📜 clues 1/2 · 🔢 🍓🐟🌙`, `🗺️ map`, `🗺️ map: back room`). Runner chips light up red while the cat chases them, and when they carry the croissant. A pill lists the containers that already turned out empty.

Every round opens with a **who is who** screen: every player fades in one after another, name first and then their role (Runners first, then Clue Keepers and Mappers, with their room in Two rooms). The clock and the cat wait until it is over (about 1 second per player, at most about 9 seconds). Part 2 of Two rooms has no new intro: nobody changes job (with 😈 Mafia on it does, because the jobs are dealt fresh).

Roles rotate every round ("Next round" button). With 3 players: Runner, Clue Keeper, Mapper.
With 2 players: Runner and one player who sees every specialist screen. With 1 player (solo test) you are the Runner and also see every specialist screen.
With 2+ Clue Keepers, the clues and the decoder card are split in two halves (a 3rd keeper gets a copy). Every Mapper sees the full map.
If a Clue Keeper loses their connection for 5 seconds, their clues and decoder card show up on another Clue Keeper's screen, or else the Mapper's, or else on any other player's who is not a Runner, so the team can still finish.

## Controls (Runner)

WASD or arrow keys to move. Space or E opens a cupboard, reads a sticky note, or opens the door keypad (depending on what you stand next to). In the keypad: type digits, Backspace, Enter to confirm, Esc to close. While the keypad is open you stand still, so be quick. On phones/tablets there are on-screen buttons.

## Files

- `server.js` game server (lobby, roles, movement, guard cat, alarm, events, replay recording, hand-over, the Snake Pit)
- `snake.js` the Snake Pit (Two rooms, Part 3): arena, crumbs, the snake's steering, growth and catches
- `mafia.js` the Mafia café: sides, secret facts, lights-out, the lock-up vote, personal points and the tally
- `scoring.js` round points, stars and the team scoreboard
- `clues.js` clue generator (always gives 2 or 3 clues that point to exactly one cupboard)
- `door.js` door-code generator (symbols, decoder card, 3-digit code)
- `public/room.js` shared timings and defaults
- `rooms/two.js` Two-rooms mode: builds, mirrors and checks the two-room maps
- `rooms/index.js` room builder, validator and random picker; `rooms/kitchen.js`, `office.js`, `storeroom.js` hold the ASCII layouts (legend at the top of index.js). Add a new room by adding a file and listing it in index.js
- `public/rules.js` what Space / E does, shared by the server and the browser
- `public/render.js` all the cartoon drawing, including the replay
- `public/sound.js` the synthesized sound effects
- `public/index.html` the page players see
- `test/sim.js` automated multiplayer test, incl. a full door-code run with 2 runners in every layout
- `test/ui.js` browser test with real (headless) browser tabs: Classic, Two rooms and Mafia
- `.github/workflows/test.yml` runs all of it on GitHub for every push

## Testing

`node test/sim.js` (add `--quick` for a faster run). `CCH_DEBUG=1` enables test mode (the cat is blind unless `CCH_CAT=1`); `CCH_ROOM=kitchen:3` forces a room and layout (debug only). More test-mode switches (with `CCH_DEBUG=1`): `CCH_MAFIA_MINUTE` (seconds per crate window), `CCH_MAFIA_VOTE` (seconds to vote), `CCH_LO_DELAY` (seconds before the lights go out), `CCH_LO_WAIT` (seconds between two lights-outs) and `CCH_DROP_SECONDS` (seconds before a Runner-less round is called off).

## Known limits

- One lobby per server. Everyone who opens the link joins the same game.
- Hidden information is hidden on screen, not cryptographically: a teammate who opens browser dev tools can peek. It's a coffee break, so it runs on trust.
- The team scoreboard is kept in memory: restarting the server resets it.
