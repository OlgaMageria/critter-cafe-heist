// Shared constants for every room, plus an empty default room.
// The real rooms (3 themes x 5 layouts) live in ../rooms/ and are built on the server;
// the server sends the chosen one to every player at the start of a round.
// All positions are in "tiles". Every room is 16 x 10 tiles; the outer ring is wall,
// the playable floor is x 1..14, y 1..8.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ROOM = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  return {
    id: 'empty',
    title: '',
    noun: 'cupboard',
    W: 16,
    H: 10,
    layoutName: '',
    theme: { floorA: '#fff3e0', floorB: '#ffe8cc', wall: '#c79a7a', trim: '#a87a5c', windows: [], deco: null },
    // filled in per round by the server
    solids: [],
    boxes: [],
    exit: { x: 1, y: 4, w: 1, h: 2, side: 'left' },
    starts: [{ x: 14.5, y: 8.5 }],
    start: { x: 14.5, y: 8.5 },
    keypad: { x: 1.5, y: 5 },
    notes: [],
    route: [],
    routeLoop: true, // false: the cat walks its route back and forth instead of in a loop
    neighbors: {},
    walls: {},

    // ----- rules that are the same everywhere -----
    // the cat patrols its route; when it hears a noise it goes to look, searches a moment
    // and walks back to its route (the chase settings are below)
    guard: {
      speed: 2.2, range: 4.2, half: 0.66,
      investigateSpeed: 2.9,
      searchTime: 3          // seconds it looks around where it heard the noise
    },
    runner: { speed: 3.8, half: 0.28 },
    light: 2.8,
    interactRange: 1.35,
    keypadRange: 1.6,
    noteRange: 0.9,
    badCodePenalty: 15,
    keypadCooldown: 3,
    timeLimit: 300,
    // every extra runner means more ground to cover, so the team gets a bit more time
    extraRunnerTime: 40,
    // the cat senses a Runner all around only when this close (so you can sneak behind it)
    closeSense: 0.4,
    // the cat has to watch a Runner this long ("?" over its head) before it starts chasing
    spotDelay: 0.5,
    // the chase: slower than a Runner (3.8), so you can always get away. Being chased costs
    // nothing; only a touch raises the alarm.
    chaseSpeed: 3.0,
    touchRange: 0.55,
    chaseLose: 1.5, // seconds out of sight (or hidden in a box) before the cat gives up
    chaseMax: 8,    // the cat gives up after this long anyway
    sitTime: 3,     // after a touch the cat sits down to wash its paws
    calmTime: 2,    // after a chase the cat ignores everyone for a moment
    // the more Runners, the gentler the cat: [1 Runner, 2, 3, 4+]. zone = walks only part
    // of its route, back and forth, so the rest of the room is calm
    crowd: [
      { range: 4.2, half: 0.66, touchPenalty: 34, zone: false },
      { range: 3.6, half: 0.58, touchPenalty: 30, zone: true },
      { range: 3.2, half: 0.52, touchPenalty: 25, zone: true },
      { range: 3.0, half: 0.5, touchPenalty: 25, zone: true }
    ],
    touchPenalty: 34,
    zoneLength: 3,
    // Two-rooms mode, Part 1: each small room has its own cat, a bit gentler, walking its whole route
    twoRoomCat: { range: 3.6, half: 0.58, touchPenalty: 30 },
    // the whole Two-rooms round (both parts) has one timer
    twoRoomTime: 300,
    // Two rooms, Part 3: the Snake Pit (only after the café is won). Every critter for themselves:
    // grab `need` crumbs, then dive into a mouse hole. Lengths in tiles, speeds in tiles/s, turn in degrees/s.
    snake: {
      W: 20, H: 12, need: 3, time: 90, intro: 3.5, grace: 10,
      startLen: 6, seg: 0.32, segR: 0.42, headR: 0.5, catchScale: 0.75,
      speed: 2.6, speedPerSeg: 0.04, maxSpeed: 3.4, turn: 200,
      crumbBase: 4, crumbPer3: 1, crumbMax: 8,
      holeReach: 0.75, pickReach: 0.55, eatReach: 0.6
    },
    // Mafia: a few villain critters hide among the Runners (5+ players). Times in seconds, ranges in tiles.
    mafia: {
      min: 5, villains: [[5, 1], [7, 2], [12, 3]],
      loTime: 3, loUses: 2, loWait: 20, crateEvery: 60, padBlock: 30,
      extraRunnerTime: 40, extraCap: 120, voteTime: 20, voteCool: 30, takeRange: 1.0,
      // personal points, mafia rounds only
      points: { win: 40, catchVote: 20, found: 30, carried: 30, note: 5, code: 20, fail: 60, trick: 10, sabotage: 5, sabotageMax: 4, hidden: 30, innocent: 20, misled: 10, misledMax: 4, clean: 30, firstCode: 20, badVote: -10 }
    },
    // Opening a wrong container: alarm penalty, and the guard goes on alert for a while
    wrongPenalty: 25,
    alertSeconds: 8,
    alertSpeed: 1.25,
    alertRangeBonus: 0.8,
    // the alarm cools down this much per second while the cat is calm (not chasing, not washing its paws)
    alarmCool: 2,
    // a Clue Keeper who loses their connection: after this many seconds their clues go to someone else
    clueHandover: 5,
    // a Runner who loses their connection: the host can hand the critter to someone else;
    // if nobody takes over within this many seconds, the round is called off (or, if they don't
    // carry the croissant and another Runner is still inside, they just slip out)
    dropSeconds: 60,
    maxPlayers: 15
  };
});
