# Two-room mode (design)

Date: 2026-12-05 · Branch: `two-room-mode`

## Intent

Add a second way to play, picked in the lobby before the heist starts:

- **Classic**: exactly the game as it is today (one room, 1+ Runners, croissant + door code).
- **Two rooms**: a two-part heist for exactly **2 Runners** who depend on each other.

Why: in Classic the Runners never really need each other. In Two rooms neither Runner can get out alone,
so they have to coordinate (and so do the specialists helping them).

Also, in both modes: the darkness outside a Runner's light becomes fully opaque.

## The round in Two-rooms mode

**Part 1: two rooms.** The playfield is a bit wider than today and split in half by a wall with a door in the middle.

- **Runner A** starts in the room with the exit (the *Exit room*). They look for the **middle-door key**
  in that room's containers, then open the middle door. Runner A can never walk through the middle door.
- **Runner B** starts in the other room (the *Back room*). They look for the **exit key** in that room's containers.
  Once the middle door is open, B walks through into the Exit room and unlocks the exit with the key.
- Each room has its own cat, with today's behaviour (patrol, ❓, chase, touch, investigate noise). Cats stay in their own room.
  Once B is in the Exit room, that room's cat can chase B too.
- No croissant, sticky notes or keypad in Part 1: the keys take their place.
- Part 1 ends when **both** Runners have gone out through the exit.

**Part 2: a Classic room.** Both Runners appear at the start spots of a random Classic room and layout, and it plays
exactly like Classic with 2 Runners: croissant, 3 notes, decoder card, keypad, one cat. The round is won when the
croissant carrier gets out.

**One game:** one timer for the whole round (**5:00**, can be stretched later), the alarm carries over from Part 1
into Part 2 (and keeps cooling down as usual), one replay and one score covering both parts.

## Players and roles

- Two rooms needs **3+ players** (2 Runners + at least one specialist). With fewer, the option is greyed out in the
  lobby; if players drop below 3 before "Next round", the server falls back to Classic and says so.
- Always exactly 2 Runners. Roles rotate as today: the next two players in the rotation are Runners, the rest
  cycle Clue Keeper, Mapper, Lookout. With 1 specialist they get all three screens; with 2 they split Clue / Map+Lookout.
- **Clue Keepers**: in Part 1 they hold clues for the two keys (one clue set per room). With 2+ Clue Keepers each
  takes one room (a 3rd gets a copy). In Part 2 they get the usual croissant clues and decoder card.
- **Mapper** sees both rooms. **Lookout** gets both cats' routes and/or both radars (split as today with 2+ Lookouts).

## Cat meows (removed)

Planned: a synthesized meow every 3 to 4 seconds. Built twice and removed on 2026-12-05: the user found that neither
synthesized version sounded like a cat. Don't add it back without a real recording.

## Darkness (both modes)

The dark area outside the Runners' lights is fully opaque (today it is drawn at 99.2%, which lets the room show
through on bright screens). In Part 1 a Runner's light also stops at the middle wall, so nobody sees into the other room.

## Approaches considered

1. **Hand-drawn two-room layouts, 23 × 10 tiles** (chosen). Same ASCII format as today's layouts, 21 floor columns
   with a wall column in the middle. Fits the existing builder/validator, and every layout is checked for fairness.
2. Split today's 16 × 10 rooms in half automatically. Rejected: halves would be 6 × 8 tiles, too cramped to run from a cat,
   and the existing furniture would not fit.
3. Join two existing layouts side by side. Rejected: their exits sit on random walls, so the doors would not line up
   without rotating maps, and the result would be 30+ tiles wide (too small on screen).

## Builder's calls (made by Claude, open to change)

- **Size**: 23 × 10 tiles (Classic stays 16 × 10). Each room has 10 × 8 floor tiles, 4 containers, 1-2 hiding boxes,
  some furniture, one start spot. The middle wall is solid wall pieces; the middle door is 2 tiles tall.
- **Container colors**: 8 colors so every container in Part 1 has a unique name (today's 6 plus Teal and Pink).
- **Layouts**: 2 per theme (Kitchen, Back Office, Storeroom) = 6, each randomly mirrored left-right, so the Exit room
  can be on either side. Part 2 picks a different theme from Part 1 when possible.
- **Clues with 4 containers**: a clue set must contain at least one furniture or wall clue (never only "NOT the red one"),
  so the Mapper is still needed. Classic clue sets are unchanged.
- **Cat tuning in Part 1**: view range 3.6, narrower cone, +30 alarm per touch, whole route in a loop (rooms are small).
- **Using keys**: Space / E next to a container opens it (as now); next to the middle door or the exit with the right key, it unlocks.
  A wrong container costs +25 alarm and alerts the cat of that room, as today.
- **Scoring**: today's points, plus +15 per key found, +15 middle door opened, +30 both Runners out of Part 1.
- **Disconnects**: a Runner who is lost for 60 s calls the round off in Two rooms (both are needed). The host hand-over works as today.
- **Replay**: plays Part 1 then Part 2 in one timeline, switching maps at the moment Part 2 started.

## Non-goals

- No change to Classic gameplay, numbers or layouts (apart from the darkness).
- No new sound files (sounds are synthesized in `public/sound.js`).
- No more than 2 Runners in Two rooms.
