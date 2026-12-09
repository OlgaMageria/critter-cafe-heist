# Two rooms, Part 3: the Snake finale

## Intent

Two rooms becomes three stages: the key hunt (Part 1), the café (Part 2), and a final boss stage, Part 3, played
only when the team wins the café. Parts 1 and 2 are team play built on talking. Part 3 is the opposite on purpose:
no cats, no talking needed, **every player gets a critter and it is every critter for themselves** against one big
snake. Not everyone gets out. Each player's escapes add up over the evening, so after 10 rounds you can see who
escaped most often.

## Decided with Olga

- Part 3 exists only in Two rooms mode, and only after the team **wins Part 2**. A lost round ends as today.
- The boss is a **snake, no cat** ("we have enough of the cats").
- **Everyone is a Runner** in Part 3: every player who was in the round (Parts 1 and 2), whatever their job was.
  Someone who joined *during* the round (a spectator) only watches.
- **Every critter for themselves.** The result is who escaped and in which order; the rest are left behind.
- Escaping is **not too easy, not too hard**: not everyone escapes.
- An escaped player must **clearly see they are safe**, then keeps watching the others.
- **Personal ranking, separate from the team score.** Each round shows the escape order (1st, 2nd, ...); across
  rounds each player's escapes are counted ("Ana 7 · Ben 4"). Finishing place does not add points.
- The snake is **smooth** (slithers, body follows the head like a rope), in the game's style:
  the **"Gummy Noodle"** look: mint-green round beads with a lighter shine, thick brown outline, big shiny eyes,
  pink cheeks, a flicking red tongue. Scary because of its size, not its face.

## How Part 3 plays

**Escaping: "feed yourself, not the snake".**
- Cookie crumbs 🍪 lie on the floor, a few at a time; when one is eaten a new one appears somewhere free.
- A critter walks over a crumb to pick it up. With **3 crumbs** the critter glows and the **mouse holes** open
  for it. Walking into any mouse hole = escaped.
- The snake eats crumbs too, and **every crumb it eats makes it one segment longer**. So every crumb is a race.
- If the snake (head or body) touches a critter, that critter is **caught**: out of this stage, left behind.
  Its crumbs are lost.
- When the timer runs out, everyone still inside is left behind.
- It gets harder by itself: early on the snake is short and escaping is easy; later it fills the room.

**The snake hunts.** It goes after the nearest critter that is still inside, but grabs a crumb when one is close
to its head. It steers smoothly with a limited turning speed (it cannot spin on the spot), so a critter can dodge
it with a quick sidestep. That turning limit is also what keeps it fair with 100-300 ms of lag. It never dies and
steers around its own body and the furniture.

**Starting numbers (to be tuned by playing; all in `public/room.js`):**

| Setting | Start value |
| --- | --- |
| Arena | about 20 x 12 tiles, open floor, a few pieces of furniture, fully lit (no flashlights) |
| Mouse holes | 4, one in the middle of each wall |
| Crumbs on the floor | 4, plus 1 for every 3 players (max 8) |
| Crumbs needed | 3 |
| Timer | 90 s, its own (does not use what is left of the 5:00) |
| Snake start length | 6 segments, +1 per crumb it eats |
| Snake speed | 2.6 tiles/s, +0.04 per segment, max 3.4 (critters: 3.8) |
| Snake turning | limited (about 200°/s), so it swings wide on turns |
| Catch distance | a bit smaller than the drawn body, so a near miss counts as a miss |
| Start | the snake starts in the middle; critters start spread along the walls, away from the holes |

**Start of Part 3.** After the "croissant got out" moment, everyone gets a short Part 3 intro (game paused, as
with the who-is-who screen): "🐍 Final stage: every critter for themselves! Grab 3 🍪, then dive into a mouse
hole." with a 3-2-1. No new who-is-who list: everyone has the same job.

## What players see

Everyone sees the same full arena: one big view, no specialist panels.

```
 ┌──────────────── 🐍 Part 3 of 3 · 1:12 · Safe 2 · Caught 1 · Inside 4 ────────────────┐
 │ #################### ●hole #####################                                         │
 │ #   🍪        🐭(🍪🍪)                    🍪    #     ← each critter shows its crumbs  │
 │ ●   ~~~~(o o)  the Gummy Noodle  ~~~~~        ● hole                                     │
 │ #          🐰✨ (3 🍪: glowing, holes open)    #                                         │
 │ ##################### ●hole ####################                                        │
 └──────────────────────────────────────────────────────────────────────────────────────────┘
   Safe: 🥇 🦊 Dev · 🥈 🐼 Ana          Caught: 🐸 Ben
```

- **Your own critter**: a ring and "you", plus your crumb count (`🍪 2/3`) big in the HUD.
- **Escaped**: a big banner, "🎉 You escaped! 2nd of 7", for about 2 s, then a small "✅ Safe · 2nd" badge stays,
  and your critter moves to the "Safe" row. You keep watching everyone.
- **Caught**: "🐍 Caught! You're left behind." the same way, then the "Caught" row.
- The holes look closed (dim) for you until you have 3 crumbs, then they pulse.

**End of the round.** Part 3 ends when nobody is left inside, or the timer runs out. The end screen shows what it
shows today for the team, plus a **🐍 Snake stage** card: the escape order (🥇🥈🥉 then 4th, ...) and who was
left behind. The scoreboard gets a **🐍 Snake escapes** list: every player and how many rounds they escaped
(and out of how many Part 3s they played), most escapes first. The waiting room shows it too.

## Rules around it

- **Team score**: decided when Part 2 is won, exactly as today. Part 3 adds nothing to it and cannot lose it.
- **Escape tally**: kept per player id (the same id that already survives reloads). Someone who did not play a
  Part 3 gets nothing for it. A late joiner starts at 0. The host's **Reset scores** clears it with the team score.
- **Disconnects**: a critter whose player drops stands still. Back within 10 s: play on. Not back: left behind.
  No host hand-over in Part 3 (it is personal).
- **Replay**: the end-of-round replay stays Parts 1 and 2 (the heist). Part 3 is summed up by its result card.
- **Classic mode**: unchanged.

## Approaches considered

1. **The snake is the boss, critters move as today (picked).** Players keep the controls they know; the snake is
   the only new thing. Personal, readable, fair with lag.
2. **Every player is a snake.** Most "Snake", but steering a non-stop snake with 300 ms of lag is painful, and
   15 tails in one room is chaos.
3. **One team conga-snake.** Charming, but only the head player really plays; and Olga wants every critter for
   themselves.

For the snake's movement: **smooth slithering (picked by Olga)** over classic tile-by-tile Snake. The turning limit
keeps the smooth snake readable.

## Non-goals

- No cats, alarm, clues, maps, keys or door codes in Part 3.
- No talking needed (talking is fine, it just isn't the point).
- No team points for Part 3.
- No Part 3 in Classic mode, and none after a lost Part 2.

## Anti-goals (it fails if...)

- Everyone escapes easily every time, or nobody ever does.
- A player with a slow connection gets caught by things they never saw coming.
- A player doesn't understand whether they escaped or got caught.
- It drags: an escaped or caught player waits a long time with nothing to watch (90 s cap).

## Left to the builder

- Snake movement and path-finding details (it must not get stuck on furniture or its own body).
- The arena layout(s), crumb spawn spots (free floor, not right next to the snake's head or a hole).
- Server message shape for Part 3 state (snake as a list of body points, crumbs, per-critter crumbs and status).
- How the client draws the snake from the body points (smooth, Gummy Noodle look, like the approved mockup).
- Tests: a headless flow (win Part 2 → Part 3 → escape / catch / timeout → tally), and a browser check of the
  Part 3 screen, the "You escaped" banner and the tally on the scoreboard.
