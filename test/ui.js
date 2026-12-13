// Browser test: 3 real browser tabs (headless Chromium) play through the page.
// Checks the "E: ..." prompt, events, the end screen with replay and scores, the host hand-over
// when a Runner drops, reactions, and that the page logs no errors.
//   npm run test:ui                 (needs: npx playwright install chromium)
//   SHOTS=some/folder npm run test:ui   also saves screenshots
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs');

const PORT = 3199;
const SHOTS = process.env.SHOTS || '';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) fails++; };
const RULES = require('../public/rules.js');
const Rooms = require('../rooms/index.js');

// Where the test Runner stands to open container s: free spots next to it from which E opens s (not a closer one)
function spotsBeside(R, s) {
  const h = R.runner.half;
  const blocked = (x, y) => x - h < 1 || x + h > R.W - 1 || y - h < 1 || y + h > R.H - 1 ||
    R.solids.some(q => x + h > q.x && x - h < q.x + q.w && y + h > q.y && y - h < q.y + q.h);
  return [[0.5, 1.5], [0.5, -0.5], [-0.5, 0.5], [1.5, 0.5]].map(([dx, dy]) => [s.x + dx, s.y + dy])
    .filter(([x, y]) => { if (blocked(x, y)) return false; const t = RULES.interactTarget(R, x, y); return t && t.k === 'cup' && t.s.id === s.id; });
}
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: SHOTS + '/' + name + '.png', fullPage: true }); };

// Two rooms: 5 tabs on their own server (blind cat, random layouts). The host picks the mode,
// Part 1 is played through over the page's WebSocket, then Part 2 must show a Classic room.
async function twoRooms(browser) {
  console.log('\n--- two rooms in the browser ---');
  const port = PORT - 1;
  const srv = spawn('node', ['server.js'], { cwd: __dirname + '/..', env: { ...process.env, PORT: port, CCH_DEBUG: '1', CCH_INTRO: '1' } });
  await new Promise((res, rej) => {
    let log = '';
    const t = setTimeout(() => rej(new Error('server did not start: ' + log)), 10000);
    srv.stdout.on('data', d => { log += d; if (log.includes('is running')) { clearTimeout(t); res(); } });
  });
  const errors = [];
  const tabs = [];
  try {
    const open = async name => {
      const bctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const page = await bctx.newPage();
      const T = { name, page, start: null, last: null, server: null, starts: 0 };
      page.on('console', m => { if (m.type() === 'error') errors.push(name + ': ' + m.text()); });
      page.on('pageerror', e => errors.push(name + ': ' + e.message));
      await page.routeWebSocket(/\/ws$/, ws => {
        const server = ws.connectToServer(); T.server = server;
        ws.onMessage(m => server.send(m));
        server.onMessage(m => {
          const j = JSON.parse(m);
          if (j.t === 'start') { T.start = j; T.starts++; } else if (j.t === 's') T.last = j;
          ws.send(m);
        });
      });
      await page.goto('http://localhost:' + port);
      await page.fill('#nameInput', name);
      await page.click('#joinBtn');
      await sleep(300);
      tabs.push(T);
    };
    for (const name of ['Ana', 'Ben', 'Cleo', 'Dev']) await open(name);
    const [host] = tabs;
    await sleep(300);
    ok(await host.page.isDisabled('#modeTwo'), 'with 4 players Two rooms cannot be picked');
    await open('Eli'); await sleep(300);
    ok(await host.page.isVisible('#modeTwo') && await host.page.isEnabled('#modeTwo'), 'the host can pick Two rooms with 5 players');
    await host.page.click('#modeTwo'); await sleep(300);
    ok((await tabs[1].page.textContent('#modeNote')).includes('Two rooms'), 'the other players see the picked mode');
    await shot(host.page, '8-two-lobby');
    await host.page.click('#startBtn'); await sleep(600);
    // the "who is who" intro: everyone sees every player, one after another, name first and then the role
    ok(await tabs[2].page.isVisible('#introOverlay'), 'every player sees the who-is-who intro');
    ok((await host.page.$$('#introList .iname')).length === 5 && (await host.page.$$('#introList .irole')).length === 5, 'it lists all 5 players with a role each');
    const op = (page, sel) => page.$eval(sel, e => +getComputedStyle(e).opacity);
    ok(await op(host.page, '#introList .iname') > 0.5 && await op(host.page, '#introList li:last-child .irole') < 0.05, 'the first name is already there while the last role has not appeared yet');
    const roles = await host.page.$$eval('#introList .irole', es => es.map(e => e.textContent));
    ok(/Runner A/.test(roles[0]) && /Runner B/.test(roles[1]) && roles.some(r => /Clue Keeper/.test(r)) && roles.some(r => /Mapper · exit room/.test(r)) && roles.some(r => /Mapper · back room/.test(r)), 'Runners come first, then the jobs with their rooms: ' + roles.join(' | '));
    ok((await tabs[3].page.textContent('#introList')).includes('(you)'), 'your own name is marked');
    await sleep(3500);
    await shot(host.page, '7b-intro');
    await host.page.waitForSelector('#introOverlay', { state: 'hidden', timeout: 15000 });
    ok(true, 'the intro goes away by itself');
    await sleep(400);
    const R = host.start.room, keys = host.start.debug.keys;
    const A = tabs.find(t => t.start.role.isRunner && t.start.role.runnerIndex === 0);
    const B = tabs.find(t => t.start.role.isRunner && t.start.role.runnerIndex === 1);
    const advOf = T => T.start.role.advisors || [];
    const spec = tabs.find(t => advOf(t).some(a => a.type === 'clue'));
    const maps = tabs.filter(t => advOf(t).some(a => a.type === 'map'));
    ok(A && B && spec && maps.length === 2 && R.twoRoom, 'two Runners, a Clue Keeper and two Mappers in a two-room map');
    ok((await A.page.textContent('#partPill')).includes('Part 1 of 3'), 'the HUD says Part 1 of 3');
    const ratio = async (page, sel) => page.$eval(sel, c => c.width / c.height);
    ok(Math.abs(await ratio(A.page, '#shared') - 2.3) < 0.01, 'the Runner view is 23 x 10');
    ok((await spec.page.$$('.keyset')).length === 2, 'the only Clue Keeper sees clues for both keys');
    for (const M of maps) {
      const half = advOf(M).find(a => a.type === 'map').half;
      const head = await M.page.textContent('#panels h3');
      ok(head.includes(half === 0 ? 'exit room' : 'back room'), 'Mapper ' + M.name + ' is told which room they have: ' + head);
      // the other room is covered: sample a pixel in it, and one in their own room
      const px = (x, y) => M.page.$eval('#panels canvas', (c, p) => {
        const k = c.width / p.W; const d = c.getContext('2d').getImageData(Math.floor(p.x * k), Math.floor(p.y * k), 1, 1).data;
        return d[0] < 60 && d[1] < 60 && d[2] < 80;
      }, { W: R.W, x, y });
      const other = R.halves[1 - half], mine = R.halves[half];
      ok(await px(other.x0 + 0.3, 1.3) && !(await px(mine.x0 + 0.3, 1.3)), 'Mapper ' + M.name + ' does not see the other room, but sees their own');
    }
    await shot(maps[0].page, '10b-two-mapper');
    ok((await A.page.textContent('#hint')).includes('middle door') && (await B.page.textContent('#hint')).includes('exit key'), 'each Runner is told their own goal');
    await shot(A.page, '9-two-runnerA');
    await shot(spec.page, '10-two-specialist');

    const tp = async (T, x, y) => { T.server.send(JSON.stringify({ t: 'tp', x, y })); await sleep(250); };
    const use = async T => { T.server.send(JSON.stringify({ t: 'interact' })); await sleep(300); };
    const meOf = T => T.last.rs[T.start.role.runnerIndex];
    const besides = async (T, s) => {
      for (const [dx, dy] of [[0.5, 1.5], [0.5, -0.5], [-0.5, 0.5], [1.5, 0.5]]) {
        await tp(T, s.x + dx, s.y + dy);
        if (Math.abs(meOf(T).x - (s.x + dx)) < 0.01 && Math.abs(meOf(T).y - (s.y + dy)) < 0.01) return;
      }
    };
    const side = i => (R.halves[i].x0 > R.middle ? R.middle + 1.5 : R.middle - 0.5);
    await besides(A, R.solids.find(s => s.id === keys.door)); await use(A);
    await besides(B, R.solids.find(s => s.id === keys.exit)); await use(B);
    ok(A.last.kd === 0 && B.last.ke === 1, 'both keys found');
    await tp(A, side(0), R.door.y); await sleep(200);
    ok(await A.page.$eval('#actBtn', b => b.textContent) === 'USE', 'next to the middle door with the key the button says USE');
    await A.page.keyboard.press('e'); await sleep(300);
    ok(A.last.dop === 1, 'pressing E opens the middle door');
    await shot(spec.page, '11-two-door-open');
    await tp(B, side(1), R.door.y);
    const dir = R.halves[0].x0 > R.middle ? 1 : -1;
    B.server.send(JSON.stringify({ t: 'input', dx: dir, dy: 0 })); await sleep(900);
    B.server.send(JSON.stringify({ t: 'input', dx: 0, dy: 0 })); await sleep(200);
    const nearExit = { left: [1, 0], right: [-1, 0], top: [0, 1], bottom: [0, -1] }[R.exit.side];
    await tp(B, R.keypad.x + nearExit[0], R.keypad.y + nearExit[1]); await use(B);
    ok(B.last.ul === 1, 'Runner B unlocks the exit');
    await tp(A, R.exit.x + R.exit.w / 2, R.exit.y + R.exit.h / 2);
    await tp(B, R.exit.x + R.exit.w / 2, R.exit.y + R.exit.h / 2);
    await sleep(900);
    ok(tabs.every(t => t.starts === 2 && t.start.part === 2), 'both out: Part 2 starts');
    ok((await A.page.textContent('#partPill')).includes('Part 2 of 3'), 'the HUD says Part 2 of 3');
    ok(Math.abs(await ratio(A.page, '#shared') - 1.6) < 0.01, 'the Runner view is back to 16 x 10');
    ok((await spec.page.$$('.keyset')).length === 0 && (await spec.page.$$('.decoder')).length === 1, 'the Clue Keeper now has croissant clues and the decoder card');
    ok(maps.every(M => advOf(M).find(a => a.type === 'map').half == null), 'in Part 2 both Mappers see the whole café');
    await shot(A.page, '12-two-part2');
    // end it quickly (bust): the end screen must replay both parts without errors
    const P2 = host.start.room, dbg2 = host.start.debug;
    const np = { left: [1, 0], right: [-1, 0], top: [0, 1], bottom: [0, -1] }[P2.exit.side];
    for (const c of P2.solids.filter(s => s.kind === 'cupboard' && s.id !== dbg2.truth)) {
      if (await host.page.isVisible('#endOverlay')) break;
      await besides(A, c); await use(A);
    }
    for (let i = 0; i < 4 && !(await host.page.isVisible('#endOverlay')); i++) {
      await tp(A, P2.keypad.x + np[0], P2.keypad.y + np[1]);
      A.server.send(JSON.stringify({ t: 'code', code: dbg2.code === '111' ? '222' : '111' })); await sleep(3300);
    }
    ok(await host.page.isVisible('#endOverlay'), 'the round ends');
    ok(tabs.every(t => t.starts === 2), 'a lost café has no Part 3');
    ok((await host.page.textContent('#reveal')).includes('key'), 'the end screen says where the keys were');
    await sleep(1500);
    await shot(host.page, '13-two-end');
    ok(errors.length === 0, 'no errors in the browser console (two rooms)' + (errors.length ? ': ' + errors.join(' | ') : ''));
  } finally {
    for (const t of tabs) await t.page.context().close();
    srv.kill();
  }
}

// Two rooms, Part 3 in the browser: 5 tabs, the host skips to the Snake Pit (test mode), one critter escapes
async function snakePit(browser) {
  console.log('\n--- the Snake Pit in the browser ---');
  const port = PORT - 2;
  const srv = spawn('node', ['server.js'], { cwd: __dirname + '/..', env: { ...process.env, PORT: port, CCH_DEBUG: '1', CCH_SNAKE_TIME: '14' } });
  await new Promise((res, rej) => {
    let log = '';
    const t = setTimeout(() => rej(new Error('server did not start: ' + log)), 10000);
    srv.stdout.on('data', d => { log += d; if (log.includes('is running')) { clearTimeout(t); res(); } });
  });
  const errors = [], tabs = [];
  try {
    for (const name of ['Pia', 'Quin', 'Rae', 'Sol', 'Tad']) {
      const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
      const T = { name, page, start: null, last: null, server: null, starts: 0, sent: [] };
      page.on('console', m => { if (m.type() === 'error') errors.push(name + ': ' + m.text()); });
      page.on('pageerror', e => errors.push(name + ': ' + e.message));
      await page.routeWebSocket(/\/ws$/, ws => {
        const server = ws.connectToServer(); T.server = server;
        ws.onMessage(m => { T.sent.push(m); server.send(m); });
        server.onMessage(m => {
          const j = JSON.parse(m);
          if (j.t === 'start') { T.start = j; T.starts++; } else if (j.t === 's') T.last = j;
          ws.send(m);
        });
      });
      await page.goto('http://localhost:' + port);
      await page.fill('#nameInput', name);
      await page.click('#joinBtn');
      await sleep(300);
      tabs.push(T);
    }
    const host = tabs[0];
    await sleep(300);
    await host.page.click('#modeTwo'); await sleep(300);
    await host.page.click('#startBtn'); await sleep(900);
    host.server.send(JSON.stringify({ t: 'part3' })); await sleep(900);
    ok(tabs.every(t => t.start && t.start.part === 3), 'everyone is in Part 3');
    for (const t of tabs) ok((await t.page.textContent('#partPill')).includes('Part 3 of 3'), t.name + ' sees "Part 3 of 3"');
    const R = host.start.room;
    ok(Math.abs(await host.page.$eval('#shared', c => c.width / c.height) - R.W / R.H) < 0.01, 'one big 20 x 12 view');
    ok(await host.page.$eval('#layout', e => e.classList.contains('solo')) && (await host.page.$$('#panels .card')).length === 0, 'no specialist screens');
    const mint = await host.page.$eval('#shared', (c, p) => {
      const k = c.width / p.W, d = c.getContext('2d');
      return p.pts.some(([x, y]) => { const v = d.getImageData(Math.floor(x * k), Math.floor(y * k), 1, 1).data; return v[1] > v[0] && v[1] > v[2]; });
    }, { W: R.W, pts: host.last.sn.slice(0, 4) });
    ok(mint, 'the snake is drawn mint green');
    ok((await host.page.textContent('#loot')).includes('0/3'), 'my crumbs are in the HUD: ' + await host.page.textContent('#loot'));
    await shot(host.page, '14-snake-pit');
    ok(!(await host.page.$eval('#actBtn', e => e.classList.contains('on'))) && await host.page.$eval('#dpad', e => e.classList.contains('on')), 'touch: the arrows show, the OPEN button does not');
    host.sent.length = 0;
    await host.page.keyboard.press('Space'); await host.page.keyboard.press('e'); await sleep(200);
    ok(!host.sent.some(m => m.includes('"interact"')), 'Space / E do nothing in the Snake Pit');
    // Quin grabs 3 crumbs and dives into the left hole
    const Q = tabs.find(t => t.start.role.runnerIndex === 1);
    const tp = async (x, y) => { Q.server.send(JSON.stringify({ t: 'tp', x, y })); await sleep(250); };
    for (let i = 0; i < 3; i++) {
      const hd = Q.last.sn[0];
      const cr = Q.last.cr.slice().sort((a, b) => Math.hypot(b[0] - hd[0], b[1] - hd[1]) - Math.hypot(a[0] - hd[0], a[1] - hd[1]))[0];
      await tp(cr[0], cr[1]);
    }
    ok(Q.last.rs[1].k === 3, 'Quin has 3 crumbs');
    { const hd = Q.last.sn[0]; const cr = Q.last.cr.slice().sort((a, b) => Math.hypot(b[0] - hd[0], b[1] - hd[1]) - Math.hypot(a[0] - hd[0], a[1] - hd[1]))[0]; await tp(cr[0], cr[1]); }
    const loot4 = await Q.page.textContent('#loot');
    ok(loot4.includes('3/3') && !loot4.includes('4/3'), 'a 4th crumb does not count past 3: ' + loot4);
    await tp(1.5, R.H / 2);
    await sleep(300);
    ok(await Q.page.isVisible('#pitBanner') && (await Q.page.textContent('#pitBanner')).includes('You escaped!'), 'Quin sees "You escaped!": ' + await Q.page.textContent('#pitBanner'));
    await shot(Q.page, '15-snake-escaped');
    await sleep(2600);
    ok(!(await Q.page.isVisible('#pitBanner')) && (await Q.page.textContent('#roleBadge')).includes('✅ Safe'), 'then a small "✅ Safe" badge stays');
    await Q.page.reload(); await sleep(1200);
    ok(!(await Q.page.isVisible('#pitBanner')) && (await Q.page.textContent('#roleBadge')).includes('✅ Safe'), 'after a reload: no banner again, the "✅ Safe" badge is back');
    // Tad drops: the host gets no hand-over buttons in Part 3
    const tad = tabs.find(t => t.name === 'Tad');
    tabs.splice(tabs.indexOf(tad), 1);
    await tad.page.context().close(); await sleep(900);
    const drop = await host.page.textContent('#dropBox');
    ok(await host.page.isVisible('#dropBox') && drop.includes('10 s') && (await host.page.$$('#dropBox button')).length === 0, 'a dropped critter: "back within 10 s", no hand-over buttons: ' + drop);
    const rows = await host.page.textContent('#pitRows');
    ok(rows.includes('🥇') && rows.includes('Quin'), 'everyone sees Quin in the Safe row with 🥇: ' + rows);
    // the end: the snake result, the tally, and Reset scores clears it
    await host.page.waitForSelector('#endOverlay', { state: 'visible', timeout: 20000 });
    await sleep(300);
    ok(!(await host.page.isVisible('#pitBanner')), 'time ran out: no "Caught!" banner over the end screen for someone who was not caught');
    const card = await host.page.textContent('#snakeCard');
    ok(await host.page.isVisible('#snakeCard') && card.includes('Snake stage') && /🥇[^·]*Quin/.test(card), 'the end screen has the Snake stage card with Quin 🥇: ' + card);
    ok(/Left behind/.test(card) && /Pia/.test(card), 'and who was left behind');
    ok((await host.page.textContent('#endSnake')).includes('Quin 1/1'), 'the escape tally on the end screen: ' + await host.page.textContent('#endSnake'));
    await sleep(800); await shot(host.page, '16-snake-end');
    await host.page.click('#endBtns .ghost'); await sleep(600);
    ok(await host.page.isVisible('#boardSnake') && (await host.page.textContent('#boardSnake')).includes('Quin 1/1'), 'the waiting room shows the snake escapes: ' + await host.page.textContent('#boardSnake'));
    host.page.once('dialog', d => d.accept());
    await host.page.click('#resetBtn'); await sleep(600);
    ok(!(await host.page.isVisible('#boardSnake')), 'Reset scores clears the snake escapes');
    ok(errors.length === 0, 'no errors in the browser console (Snake Pit)' + (errors.length ? ': ' + errors.join(' | ') : ''));
  } finally {
    for (const t of tabs) await t.page.context().close();
    srv.kill();
  }
}

// Mafia in the browser: 5 tabs at 1280 x 720 on their own server (blind cat, intro on, a 1 s café "minute" so a
// round can be lost quickly). The lobby switch, the side card, the Runner panel, lights-out, the lock-up vote, the reveal.
async function mafiaPage(browser) {
  console.log('\n--- mafia in the browser ---');
  const port = PORT - 3;
  const srv = spawn('node', ['server.js'], { cwd: __dirname + '/..', env: { ...process.env, PORT: port, CCH_DEBUG: '1', CCH_INTRO: '1', CCH_MAFIA_MINUTE: '1' } });
  await new Promise((res, rej) => {
    let log = '';
    const t = setTimeout(() => rej(new Error('server did not start: ' + log)), 10000);
    srv.stdout.on('data', d => { log += d; if (log.includes('is running')) { clearTimeout(t); res(); } });
  });
  const errors = [], tabs = [];
  try {
    const open = async name => {
      const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
      const T = { name, page, start: null, last: null, secret: null, server: null, starts: 0, id: null };
      page.on('console', m => { if (m.type() === 'error') errors.push(name + ': ' + m.text()); });
      page.on('pageerror', e => errors.push(name + ': ' + e.message));
      await page.routeWebSocket(/\/ws$/, ws => {
        const server = ws.connectToServer(); T.server = server;
        ws.onMessage(m => server.send(m));
        server.onMessage(m => {
          const j = JSON.parse(m);
          if (j.t === 'start') { T.start = j; T.starts++; } else if (j.t === 's') T.last = j;
          else if (j.t === 'secret') T.secret = j;
          else if (j.t === 'lobby') T.id = j.you;
          ws.send(m);
        });
      });
      await page.goto('http://localhost:' + port);
      await page.fill('#nameInput', name);
      await page.click('#joinBtn');
      await sleep(300);
      tabs.push(T);
    };
    for (const name of ['Ana', 'Ben', 'Cleo', 'Dev']) await open(name);
    const [host] = tabs;
    await sleep(300);
    ok(await host.page.isDisabled('#mafiaBtn') && (await host.page.getAttribute('#mafiaBtn', 'title')) === 'Mafia needs at least 5 players', 'with 4 players the Mafia switch is greyed out');
    await open('Eli'); await sleep(300);
    ok(await host.page.isEnabled('#mafiaBtn'), 'with 5 players the host can switch Mafia on');
    ok(await tabs[1].page.isDisabled('#mafiaBtn'), 'only the host can click it');
    await host.page.click('#mafiaBtn'); await sleep(400);
    for (const t of tabs) {
      ok((await t.page.textContent('#mafiaBtn')).includes('on') && (await t.page.textContent('#modeNote')).includes('😈 Mafia'), t.name + ' sees Mafia on');
    }
    await shot(host.page, '20-mafia-lobby');

    const R0 = () => host.start.room;
    const runnersOf = () => tabs.filter(t => t.start.role.isRunner);
    const tp = async (T, x, y) => { T.server.send(JSON.stringify({ t: 'tp', x, y })); await sleep(200); };
    const use = async T => { T.server.send(JSON.stringify({ t: 'interact' })); await sleep(250); };
    const besides = async (T, s) => { const sp = spotsBeside(R0(), s)[0]; if (sp) await tp(T, sp[0], sp[1]); };
    const ended = () => host.page.isVisible('#endOverlay');
    // lose the round: every free Runner opens wrong crates (one a "minute" each) until the alarm is full
    const bust = async () => {
      const truth = host.start.debug.truth;
      const empty = R0().solids.filter(s => s.kind === 'cupboard' && s.id !== truth);
      const kp = R0().keypad, np = { left: [1, 0], right: [-1, 0], top: [0, 1], bottom: [0, -1] }[R0().exit.side];
      // (a crate "minute" is 1 s here: wait for the next one, so no crate is refused; a wrong code blocks that Runner's keypad for 30 s)
      const t0 = Date.now();
      for (let i = 0; Date.now() - t0 < 90000 && !(await ended()); i++) {
        const free = runnersOf().filter(t => !(host.last.lk || []).includes(t.id));
        const T = free[i % free.length];
        if (i < empty.length) { await besides(T, empty[i]); await use(T); await sleep(1100); }
        else { await tp(T, kp.x + np[0], kp.y + np[1]); T.server.send(JSON.stringify({ t: 'code', code: host.start.debug.code === '111' ? '222' : '111' })); await sleep(400); }
      }
    };
    const waitSide = async () => {
      await Promise.all(tabs.map(t => t.page.waitForSelector('#sideCard', { state: 'visible', timeout: 20000 })));
    };

    // play rounds until a villain is a Runner (the lights-out trick needs one)
    let round = 0, villain = null;
    for (; round < 8; round++) {
      const before = host.starts;
      if (round === 0) await host.page.click('#startBtn');
      else await host.page.click('#endBtns .btn.primary');
      await sleep(600);
      ok(tabs.every(t => t.starts === before + 1 && t.start.mafia === 1), 'round ' + (round + 1) + ' is a mafia round');
      await waitSide();
      const vids = host.start.debug.mafia.villains;
      if (round === 0) {
        for (const t of tabs) {
          const txt = await t.page.textContent('#sideCard');
          ok(vids.includes(t.id) ? txt.includes('😈 You are a villain') : txt.includes('😇 You are crew'), t.name + ' sees their side after the who-is-who: ' + txt.trim());
        }
        await shot(tabs.find(t => vids.includes(t.id)).page, '21-mafia-side-villain');
        await shot(tabs.find(t => !vids.includes(t.id)).page, '21b-mafia-side-crew');
      }
      await tabs[0].page.waitForSelector('#sideCard', { state: 'hidden', timeout: 6000 });
      villain = tabs.find(t => t.id === vids[0] && t.start.role.isRunner);
      if (villain) break;
      await bust();
      ok(await ended(), 'round ' + (round + 1) + ' is lost (no villain Runner this time)');
      ok(await host.page.isVisible('#villainsCard'), 'the end screen shows the villains');
    }
    ok(!!villain, 'a villain is a Runner (after ' + (round + 1) + ' rounds)');
    if (!villain) return;
    await sleep(500);
    const R = R0();
    const crew = runnersOf().filter(t => t !== villain);
    const c1 = crew[0];
    const mapper = tabs.find(t => (t.start.role.advisors || []).some(a => a.type === 'map'));
    const keeper = tabs.find(t => (t.start.role.advisors || []).some(a => a.type === 'clue'));

    // the Runner panel
    ok(await c1.page.isVisible('#secretPanel'), 'a Runner has the secret panel');
    ok((await c1.page.textContent('#secretPanel')).includes(c1.secret.fact.text), 'it shows their fact: ' + c1.secret.fact.text);
    ok(!(await c1.page.textContent('#secretPanel')).includes('Villain trick'), 'a crew Runner has no trick box');
    ok(await c1.page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 2), 'the Runner view fits 1280 x 720 without scrolling');
    const vtxt = await villain.page.textContent('#secretPanel');
    ok(vtxt.includes('💡 Villain trick') && vtxt.includes(villain.secret.trick.text) && vtxt.includes('(2 left)'), 'the villain sees their trick: ' + villain.secret.trick.text);
    ok(await mapper.page.isVisible('#roleBadge .sidebadge') && !(await mapper.page.isVisible('#secretPanel')), 'the Mapper has a side badge and no panel');
    await shot(c1.page, '22-mafia-runner');
    await shot(villain.page, '22b-mafia-villain');
    await shot(mapper.page, '22c-mafia-mapper');

    // lights-out: the villain does their trigger
    const darkAt = (T, sel, x, y) => T.page.$eval(sel, (c, p) => {
      const k = c.width / p.W, d = c.getContext('2d').getImageData(Math.floor(p.x * k), Math.floor(p.y * k), 1, 1).data;
      return d[0] < 60 && d[1] < 60 && d[2] < 80;
    }, { W: R.W, x, y });
    const posOf = T => T.last.rs[T.start.role.runnerIndex];
    const near = T => { const p = posOf(T); return [p.x + (p.x < R.W / 2 ? 0.8 : -0.8), p.y]; };
    ok(!(await darkAt(c1, '#shared', ...near(c1))), 'before: the crew Runner\'s own light is on');
    const trig = host.start.debug.mafia.tricks[villain.id].trig;
    if (trig.k === 'cup') await besides(villain, R.solids.find(s => s.id === trig.id));
    else if (trig.k === 'note') await tp(villain, R.notes[trig.i].x, R.notes[trig.i].y);
    else if (trig.k === 'pad') { const np = { left: [1, 0], right: [-1, 0], top: [0, 1], bottom: [0, -1] }[R.exit.side]; await tp(villain, R.keypad.x + np[0], R.keypad.y + np[1]); }
    if (trig.k === 'box') { const b = R.boxes[trig.i]; await tp(villain, b.x + (b.w || 1) / 2, b.y + (b.h || 1) / 2); } else await use(villain);
    for (let i = 0; i < 20 && c1.last.lo !== 1; i++) await sleep(50);
    await sleep(150);
    ok(c1.last.lo === 1, 'the lights went out (' + trig.k + ')');
    ok(await darkAt(c1, '#shared', ...near(c1)), 'a crew Runner\'s screen is dark, their own light too');
    ok(await darkAt(mapper, '#panels canvas', R.W / 2, R.H / 2), 'the Mapper\'s map is dark');
    const vp = posOf(villain), vx = vp.x + (vp.x < R.W / 2 ? 0.8 : -0.8);
    ok(!(await darkAt(villain, '#shared', vx, vp.y)), 'the villain still sees their own light');
    await shot(c1.page, '23-mafia-dark');
    await shot(mapper.page, '23b-mafia-dark-map');
    await villain.page.keyboard.press('Escape');
    await sleep(3200);

    // the lock-up vote: the Clue Keeper accuses the villain, two others vote yes
    await keeper.page.click('#lockBtn'); await sleep(200);
    ok(await keeper.page.isVisible('#lockList'), 'the Lock up button opens a player list');
    await keeper.page.click('#lockList button[data-id="' + villain.id + '"]'); await sleep(500);
    const vname = villain.name;
    for (const t of tabs) ok(await t.page.isVisible('#voteCard') && (await t.page.textContent('#voteCard')).includes(vname), t.name + ' sees the vote on ' + vname);
    ok(!(await villain.page.isVisible('#voteCard .yes')), 'the accused cannot vote');
    ok(!(await keeper.page.isVisible('#voteCard .yes')), 'the one who started it already counts as yes');
    ok(/\d+ s/.test(await c1.page.textContent('#voteCard')), 'the vote card shows the seconds left');
    await shot(c1.page, '24-mafia-vote');
    const voters = tabs.filter(t => t !== villain && t !== keeper).slice(0, 2);
    for (const t of voters) { await t.page.click('#voteCard .yes'); await sleep(300); }
    ok((host.last.lk || []).includes(villain.id), 'two yes votes (and the starter) lock the villain up');
    ok(!(await c1.page.isVisible('#voteCard')), 'the vote card goes away');
    await shot(mapper.page, '25-mafia-locked');

    // a locked-up Clue Keeper or Mapper hands over their screen to the Runner who started the vote
    const lockBy = async (by, target) => {
      await by.page.click('#lockBtn'); await sleep(200);
      await by.page.click('#lockList button[data-id="' + target.id + '"]'); await sleep(400);
      for (const t of tabs) {
        if ((host.last.lk || []).includes(target.id)) break;
        if (t !== by && await t.page.isVisible('#voteCard .yes')) { await t.page.click('#voteCard .yes'); await sleep(300); }
      }
      await sleep(600);
    };
    await lockBy(c1, keeper);
    ok((host.last.lk || []).includes(keeper.id), 'the Clue Keeper is locked up');
    ok((await c1.page.textContent('#secretPanel')).includes('📜 Clues'), 'the Runner who started it reads the clues in their right panel');
    ok(await c1.page.evaluate(() => document.body.classList.contains('mafiarun')) && (await c1.page.$$('#panels .card')).length === 0, 'and keeps the Runner layout (no clue card)');
    ok(!(await c1.page.isVisible('#sideCard')), 'no "who you are" card again');
    ok((await keeper.page.textContent('#roleBadge')).includes('Locked up') && (await keeper.page.$$('#panels .card')).length === 0, 'the Clue Keeper\'s screen is gone');
    await shot(c1.page, '25b-mafia-clues-runner');
    const c2 = crew[1];
    if (c2) {
      await lockBy(c2, mapper);
      ok((host.last.lk || []).includes(mapper.id), 'the Mapper is locked up');
      ok(await c2.page.isVisible('#panels canvas'), 'the Runner who started it has the map under their view');
      ok((await mapper.page.$$('#panels .card')).length === 0, 'the Mapper\'s map is gone');
      await c2.page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await sleep(300);
      await shot(c2.page, '25c-mafia-map-runner');
      await c2.page.evaluate(() => window.scrollTo(0, 0));
    }

    // the end: villains revealed, personal points, the leaderboard
    await bust();
    ok(await ended(), 'the round ends');
    await sleep(500);
    const vc = await host.page.textContent('#villainsCard');
    ok(await host.page.isVisible('#villainsCard') && vc.includes(vname) && vc.includes('locked up') && vc.includes('villains win'), 'the villains card: ' + vc);
    const pts = await host.page.textContent('#points');
    ok(pts.includes('🏅 Personal points') && tabs.every(t => pts.includes(t.name)), 'the personal points list everyone');
    ok(!pts.includes('Round total'), 'instead of the team\'s points list');
    ok((await host.page.textContent('#endMafia')).includes('😈'), 'the end screen has the personal leaderboard');
    await sleep(800);
    await shot(host.page, '26-mafia-end');
    await host.page.click('#endBtns .ghost'); await sleep(600);
    ok(await host.page.isVisible('#boardMafia') && (await host.page.textContent('#boardMafia')).includes(vname), 'the waiting room shows the personal leaderboard');
    await shot(host.page, '27-mafia-board');
    ok(errors.length === 0, 'no errors in the browser console (mafia)' + (errors.length ? ': ' + errors.join(' | ') : ''));
  } finally {
    for (const t of tabs) await t.page.context().close();
    srv.kill();
  }
}

(async () => {
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  // test mode with a seeing guard, always the first kitchen layout
  const srv = spawn('node', ['server.js'], {
    cwd: __dirname + '/..',
    env: { ...process.env, PORT, CCH_DEBUG: '1', CCH_CAT: '1', CCH_ROOM: 'kitchen:0' }
  });
  await new Promise((res, rej) => {
    let log = '';
    const t = setTimeout(() => rej(new Error('server did not start: ' + log)), 10000);
    srv.stdout.on('data', d => { log += d; if (log.includes('is running')) { clearTimeout(t); res(); } });
  });
  // the test's own helper: from the spot it picks, E opens that container (not a closer one, not the keypad)
  const misses = [];
  for (const L of Rooms.LIST) {
    const R = Rooms.getRoom(L.key, L.index);
    for (const c of R.solids.filter(q => q.kind === 'cupboard')) {
      const sp = spotsBeside(R, c)[0], t = sp && RULES.interactTarget(R, sp[0], sp[1]);
      if (!t || t.k !== 'cup' || t.s.id !== c.id) misses.push(L.key + ' ' + L.index + ' ' + c.id);
    }
  }
  ok(misses.length === 0, 'the test Runner can open every container in every room' + (misses.length ? ': misses ' + misses.join(', ') : ''));
  const browser = await chromium.launch();
  const errors = [];
  const tabs = [];
  try {
    for (const name of ['Olga', 'Bea', 'Cy']) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const page = await ctx.newPage();
      // listen in on the page's WebSocket so the test knows the secrets (test mode) and can teleport the Runner
      const T = { name, page, start: null, last: null, server: null, evs: [] };
      page.on('console', m => { if (m.type() === 'error') errors.push(name + ': ' + m.text()); });
      page.on('pageerror', e => errors.push(name + ': ' + e.message));
      await page.routeWebSocket(/\/ws$/, ws => {
        const server = ws.connectToServer(); T.server = server;
        ws.onMessage(m => server.send(m));
        server.onMessage(m => {
          const j = JSON.parse(m);
          if (j.t === 'start') T.start = j;
          else if (j.t === 's') T.last = j;
          else if (j.t === 'ev') T.evs.push(j);
          ws.send(m);
        });
      });
      await page.goto('http://localhost:' + PORT);
      await page.fill('#nameInput', name);
      await page.click('#joinBtn');
      await sleep(250);
      tabs.push(T);
    }
    const [host] = tabs;
    ok(await host.page.isVisible('#startBtn'), 'the first player is the host and can start');
    ok((await host.page.textContent('#soundBtn')).includes('off'), 'sound starts muted');
    await host.page.click('#soundBtn');
    ok((await host.page.textContent('#soundBtn')).includes('on'), 'the sound button turns sound on');
    await shot(host.page, '1-lobby');
    await host.page.click('#startBtn');
    await sleep(700);

    const R = host.start.room, dbg = host.start.debug;
    const run = tabs.find(t => t.start.role.isRunner);
    const spec = tabs.find(t => !t.start.role.isRunner);
    let cur = run; // the tab that teleports
    const tp = async (x, y) => { cur.server.send(JSON.stringify({ t: 'tp', x, y })); await sleep(250); };
    const me = () => cur.last.rs[cur.start.role.runnerIndex];
    const besides = async s => {
      for (const [x, y] of spotsBeside(R, s)) {
        await tp(x, y);
        if (Math.abs(me().x - x) < 0.01 && Math.abs(me().y - y) < 0.01) return;
      }
    };

    // the prompt shows what E will do (drawn on the canvas, so check the touch button label too)
    const wrong = R.solids.find(s => s.kind === 'cupboard' && s.id !== dbg.truth);
    await besides(wrong);
    await sleep(200);
    ok(await run.page.$eval('#actBtn', b => b.textContent) === 'OPEN', 'next to a container the action button says OPEN');
    ok(!(await run.page.$eval('#actBtn', b => b.classList.contains('dim'))), 'and is not dimmed');
    await shot(run.page, '2-prompt');
    await run.page.keyboard.press('e');
    await sleep(400);
    ok(spec.evs.some(e => e.k === 'wrong'), 'opening a wrong container sends an event');
    ok(!(await spec.page.isHidden('#catPill')), 'the HUD says the cat heard something');
    await shot(spec.page, '3-noise');

    // walk into the cat: it spots, chases and touches ("pounce" event)
    for (let k = 0; k < 10 && !run.evs.some(e => e.k === 'pounce'); k++) { await tp(run.last.gx + 0.3, run.last.gy); await sleep(150); }
    ok(run.evs.some(e => e.k === 'pounce'), 'the cat pounces on a Runner standing right next to it');
    ok((await run.page.$eval('#catPill', e => e.textContent)).includes('paws'), 'the HUD shows the cat washing its paws');
    await shot(run.page, '4-pounce');

    // drama: high alarm turns the screen edge red
    const vig = await run.page.$eval('#vignette', e => +e.style.opacity);
    ok(run.last.al < 55 || vig > 0, 'the red vignette shows when the alarm is high (alarm ' + Math.round(run.last.al) + ', vignette ' + vig + ')');

    // the cat has shown what it can do: blind it, so walking around for the win is not left to chance
    run.server.send(JSON.stringify({ t: 'see', on: false }));
    await sleep(100);

    // win the round
    for (let i = 0; i < 3; i++) { await tp(R.notes[i].x, R.notes[i].y); ok((await run.page.$eval('#actBtn', b => b.textContent)) === 'READ', 'on note ' + (i + 1) + ' the action button says READ'); await run.page.keyboard.press('e'); await sleep(200); }
    await besides(R.solids.find(s => s.id === dbg.truth));
    await run.page.keyboard.press('e'); await sleep(300);
    // what happened on the way to the exit: printed only if the round does not end (this step failed once in ~8 runs)
    const diag = [];
    diag.push('after croissant ' + JSON.stringify({ cro: run.last.cro, car: run.last.car, me: me(), truth: dbg.truth, al: run.last.al, gm: run.last.gm, op: run.last.op }));
    const nearPad = { left: [1, 0], right: [-1, 0], top: [0, 1], bottom: [0, -1] }[R.exit.side];
    await tp(R.keypad.x + nearPad[0], R.keypad.y + nearPad[1]);
    await run.page.keyboard.press('e'); await sleep(300);
    ok(await run.page.isVisible('#keypad'), 'E next to the door opens the keypad');
    for (const ch of dbg.code) await run.page.keyboard.press(ch);
    await run.page.keyboard.press('Enter'); await sleep(300);
    diag.push('after code ' + JSON.stringify({ ul: run.last.ul, nt: run.last.nt, keypad: await run.page.isVisible('#keypad'), al: run.last.al }));
    await tp(R.exit.x + R.exit.w / 2, R.exit.y + R.exit.h / 2); await sleep(1500);
    diag.push('after exit ' + JSON.stringify({ me: me(), exit: R.exit, al: run.last.al, cro: run.last.cro, ul: run.last.ul }));
    const ended = await host.page.isVisible('#endOverlay');
    if (!ended) console.log('DIAG (the round did not end):\n  ' + diag.join('\n  '));
    ok(ended, 'the end screen shows');
    ok((await host.page.textContent('#endTitle')).includes('success'), 'the heist is a success');
    ok((await host.page.$$('#endStars i.on')).length >= 1, 'the end screen shows stars');
    ok((await host.page.textContent('#reveal')).includes(R.solids.find(s => s.id === dbg.truth).name.toLowerCase()), 'the end screen reveals the right container');
    ok((await host.page.textContent('#points')).includes('Round total'), 'the end screen lists the points');
    ok(await host.page.isVisible('#replayCv'), 'the replay is shown');
    await sleep(2500); // a short test round: the 4x replay is over by now
    const t1 = await host.page.textContent('#rpTime');
    await host.page.click('#rpPlay'); // play again from the start
    await sleep(300);
    const t2 = await host.page.textContent('#rpTime');
    ok(t1 !== t2 && t2.startsWith('0:0'), 'the replay can be played again (' + t1 + ' -> ' + t2 + ')');
    await host.page.click('#rpSpeed');
    ok((await host.page.textContent('#rpSpeed')) === '8×', 'the replay speed can change');
    await shot(host.page, '5-end');

    // next round: a Runner drops and the host hands over the critter
    await host.page.click('#endBtns .btn.primary'); await sleep(800);
    ok((await host.page.textContent('#scorePill')).match(/Team [1-9]/), 'the team score carries over to the next round');
    let run2 = tabs.find(t => t.start.role.isRunner);
    if (run2 === host) {
      // the host must stay: get busted quickly so somebody else runs next round
      cur = run2;
      for (let i = 0; i < 6 && !(await host.page.isVisible('#endOverlay')); i++) {
        const c = R.solids.filter(s => s.kind === 'cupboard' && s.id !== host.start.debug.truth)[i];
        if (c) { await besides(c); run2.server.send(JSON.stringify({ t: 'interact' })); await sleep(300); }
        else { await tp(R.keypad.x + nearPad[0], R.keypad.y + nearPad[1]); run2.server.send(JSON.stringify({ t: 'code', code: '000' })); await sleep(400); }
      }
      await host.page.click('#endBtns .btn.primary'); await sleep(800);
      run2 = tabs.find(t => t.start.role.isRunner);
    }
    ok(run2 !== host, 'a non-host is the Runner');
    await run2.page.context().close();
    await sleep(800);
    ok(await host.page.isVisible('#dropBox'), 'the host sees that the Runner dropped');
    const btns = await host.page.$$('#dropBox .btn');
    ok(btns.length >= 1, 'the host gets "Make X the Runner" buttons (' + btns.length + ')');
    await shot(host.page, '6-drop');
    // the countdown ticks while we look: the buttons must survive it
    const first = await host.page.$('#dropBox .btn');
    await sleep(2200);
    ok(await first.evaluate(b => b.isConnected), 'the buttons stay put while the countdown ticks');
    await host.page.locator('#dropBox .btn').first().click(); await sleep(800);
    const newRunner = tabs.find(t => t !== run2 && t.start.role.isRunner);
    ok(!!newRunner, 'the chosen player is the Runner now (' + (newRunner && newRunner.name) + ')');
    ok(await host.page.isHidden('#dropBox'), 'the drop box goes away');
    await shot(newRunner.page, '7-new-runner');

    // reactions
    await host.page.click('#reacts button');
    await sleep(300);
    const other = tabs.find(t => t !== host && t !== run2);
    ok((await other.page.$$('.floater')).length === 1, 'a reaction floats up on the other screens');
    ok(errors.length === 0, 'no errors in the browser console' + (errors.length ? ': ' + errors.join(' | ') : ''));
    await twoRooms(browser);
    await snakePit(browser);
    await mafiaPage(browser);
  } catch (e) { console.error(e); fails++; }
  await browser.close();
  srv.kill();
  console.log(fails ? '\n' + fails + ' FAILED' : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})();
