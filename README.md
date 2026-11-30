# 🐭🥐 Critter Cafe Heist (v0.4: a cat that chases, team scores, replays)

A co-op coffee-break game for remote teams. 1 to 15 players, about 5 minutes per round.
One player is the **Runner**, a tiny critter (the animal they picked) sneaking through a cafe at night.
Everyone else is a **specialist with a private screen**, and you only win by talking (on Google Meet).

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
(the 👑 host) clicks **Start the heist!**.

- Up to **15 players**. Number 16 sees "Lobby full" and can try again when someone leaves.
- Late? Open the link anyway. If a round is running you watch it (⏳ in the crew list) and get a role as soon as the host starts the next round.

If everyone is on the same office network you can also share the `Same network` address printed by `npm start`.

## How a round works

| Role | Sees | Does NOT know |
| --- | --- | --- |
| **Runner** | only a small flashlight circle around themselves | where things are, which cupboard is right, the door code, where the guard is |
| 📜 **Clue Keeper** | clues about which cupboard hides the 🥐, plus the **decoder card** for the door code | the map |
| 🗺️ **Mapper** | the whole kitchen, the Runners' live positions, the 📝 note spots and the 🔢 keypad | which cupboard is right |
| 🔭 **Lookout** | the guard cat's patrol route and/or a fuzzy **radar** blip of the cat | where the Runners are |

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
4. The cat sees a Runner if they stand in its (invisible to the Lookout) view cone with a clear line of sight. It only senses you all around when you're right next to it (0.4 tiles), so you can sneak behind it. Hide inside a 📦 box and it can't see you at all.
5. When the cat first spots someone it shows ❓ for half a second: duck away and nothing happens. After that it shows ❗ and **chases** that Runner. Being chased costs nothing: the cat (3.0 tiles/s) is slower than a Runner (3.8), and it gives up after 1.5 s without seeing you (hiding in a 📦 box counts) or after 8 s. Only a **touch** raises the alarm (+34 with one Runner). Then the cat sits down for 3 s to wash its paws, walks back to its route and ignores everyone for 2 s.
6. The alarm only goes up from touches, wrong containers and wrong codes. It cools down slowly (2% per second) while the cat is calm, but not while it chases someone or washes its paws. Alarm at 100%, or the timer running out, and you lose.

### More Runners

Roles go round in a circle: Runner, Clue Keeper, Mapper, Lookout, Runner, Clue Keeper, ...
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

Above the maps, the 🧩 **Team** strip shows every player and exactly what they hold (for example `📜 clues 1/2 · 🔢 🍓🐟🌙`, `🗺️ map`, `🔭 radar`). Runner chips light up red while the cat chases them, and when they carry the croissant. A pill lists the containers that already turned out empty.

### The Lookout's radar

The Lookout no longer sees the cat's red view cone. Their live view is a green blip that shows roughly where the cat was at the last ping (every 4 seconds, with a bit of random fuzz) and fades until the next one, with a dotted circle where it was before. The numbered patrol route tells them where the cat is going and how long it waits at each stop. With 2+ Lookouts one gets the route and the other the radar, so they have to talk.

Roles rotate every round ("Next round" button). With 3 players: Runner, Clue Keeper, Mapper+Lookout.
With 2 players: Runner and one player who sees every specialist screen. With 1 player (solo test) you are the Runner and also see every specialist screen.
With 2+ Clue Keepers, the clues and the decoder card are split in two halves (a 3rd keeper gets a copy). Every Mapper sees the full map.
If a Clue Keeper loses their connection for 5 seconds, their clues and decoder card show up on another Clue Keeper's screen, or else the Mapper's, or else on any other player's who is not a Runner, so the team can still finish.

## Controls (Runner)

WASD or arrow keys to move. Space or E opens a cupboard, reads a sticky note, or opens the door keypad (depending on what you stand next to). In the keypad: type digits, Backspace, Enter to confirm, Esc to close. While the keypad is open you stand still, so be quick. On phones/tablets there are on-screen buttons.

## Files

- `server.js` game server (lobby, roles, movement, guard cat, alarm, events, replay recording, hand-over)
- `scoring.js` round points, stars and the team scoreboard
- `clues.js` clue generator (always gives 2 or 3 clues that point to exactly one cupboard)
- `door.js` door-code generator (symbols, decoder card, 3-digit code)
- `public/room.js` shared timings and defaults
- `rooms/index.js` room builder, validator and random picker; `rooms/kitchen.js`, `office.js`, `storeroom.js` hold the ASCII layouts (legend at the top of index.js). Add a new room by adding a file and listing it in index.js
- `public/rules.js` what Space / E does, shared by the server and the browser
- `public/render.js` all the cartoon drawing, including the replay
- `public/sound.js` the synthesized sound effects
- `public/index.html` the page players see
- `test/sim.js` automated multiplayer test, incl. a full door-code run with 2 runners in every layout
- `test/ui.js` browser test with 3 real (headless) browser tabs
- `.github/workflows/test.yml` runs all of it on GitHub for every push

## Testing

`node test/sim.js` (add `--quick` for a faster run). `CCH_DEBUG=1` enables test mode (the cat is blind unless `CCH_CAT=1`); `CCH_ROOM=kitchen:3` forces a room and layout (debug only).

## Known limits of v0.4

- One lobby per server. Everyone who opens the link joins the same game.
- Hidden information is hidden on screen, not cryptographically: a teammate who opens browser dev tools can peek. It's a coffee break, so it runs on trust.
- The team scoreboard is kept in memory: restarting the server resets it.
