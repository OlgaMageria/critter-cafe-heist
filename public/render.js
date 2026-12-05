// Cartoon renderer. Pure drawing functions: they take a 2D context and plain data,
// so they work in the browser and can also be tested in Node with a canvas library.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./room.js'));
  else root.RENDER = factory(root.ROOM);
})(typeof self !== 'undefined' ? self : this, function (R0) {
  let R = R0; // the current room; replaced with setRoom() at the start of every round
  const T = 40;
  let W = R.W * T, H = R.H * T; // canvas size in pixels: follows the room (Classic 16 x 10, Two rooms 23 x 10)
  const INK = '#5a3e36';
  const FONT = '"Fredoka","Trebuchet MS",system-ui,sans-serif';
  const EMOJI = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';

  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function emoji(ctx, ch, x, y, size, alpha) {
    if (!ch) return;
    ctx.save();
    ctx.globalAlpha = alpha == null ? 1 : alpha;
    ctx.font = size + 'px ' + EMOJI;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ch, x, y + size * 0.05);
    ctx.restore();
  }
  function label(ctx, str, x, y, size, color) {
    ctx.save();
    ctx.font = '600 ' + size + 'px ' + FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.strokeText(str, x, y);
    ctx.fillStyle = color || INK;
    ctx.fillText(str, x, y);
    ctx.restore();
  }

  function drawBase(ctx, gray) {
    const th = R.theme || {};
    const ex = R.exit;
    ctx.fillStyle = gray ? '#a7b0ba' : (th.wall || '#c79a7a');
    ctx.fillRect(0, 0, W, H);
    // wall trim
    ctx.strokeStyle = gray ? '#8d96a0' : (th.trim || '#a87a5c');
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, W - 4, H - 4);
    // floor
    for (let j = 1; j < R.H - 1; j++) {
      for (let i = 1; i < R.W - 1; i++) {
        const even = (i + j) % 2 === 0;
        ctx.fillStyle = gray ? (even ? '#eef1f4' : '#e2e7ec') : (even ? (th.floorA || '#fff3e0') : (th.floorB || '#ffe8cc'));
        ctx.fillRect(i * T, j * T, T, T);
      }
    }
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.strokeRect(T, T, W - 2 * T, H - 2 * T);
    if (!gray) {
      // cute windows on the top wall (skipped where the exit door is)
      const doorX0 = ex && ex.side === 'top' ? ex.x : -9, doorX1 = ex && ex.side === 'top' ? ex.x + ex.w : -9;
      (th.windows || []).forEach(([wx, ww]) => {
        if (wx < doorX1 + 0.5 && wx + ww > doorX0 - 0.5) return;
        ctx.fillStyle = '#cdeeff';
        rr(ctx, wx * T + 4, 7, ww * T - 8, 24, 6); ctx.fill();
        ctx.lineWidth = 2.5; ctx.strokeStyle = INK; ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(wx * T + ww * T / 2, 7); ctx.lineTo(wx * T + ww * T / 2, 31);
        ctx.stroke();
      });
      if (th.deco && !(th.deco.x > doorX0 - 0.7 && th.deco.x < doorX1 + 0.7)) emoji(ctx, th.deco.emoji, th.deco.x * T, 20, 20);
    }
  }

  function drawBoxes(ctx, withLabel) {
    R.boxes.forEach(b => {
      const x = b.x * T, y = b.y * T;
      ctx.fillStyle = '#e0b57a';
      rr(ctx, x + 3, y + 5, T - 6, T - 8, 6); ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = INK; ctx.stroke();
      ctx.fillStyle = '#f0cf9d';
      ctx.fillRect(x + T / 2 - 4, y + 5, 8, T - 8);
      ctx.strokeStyle = INK; ctx.lineWidth = 1.5;
      ctx.strokeRect(x + T / 2 - 4, y + 5, 8, T - 8);
      if (withLabel) label(ctx, 'Box', x + T / 2, y + T + 7, 11);
    });
  }

  // Two rooms: the middle wall and its door (closed: 🔒, open: you can see the floor through it).
  // st: { dop: the middle door is open }
  function drawMiddle(ctx, st, gray, withLabel) {
    if (!R.twoRoom) return;
    const th = R.theme || {};
    R.solids.forEach(s => {
      const x = s.x * T, y = s.y * T, h = s.h * T;
      if (s.kind === 'wall') {
        ctx.fillStyle = gray ? '#a7b0ba' : (th.wall || '#c79a7a');
        ctx.fillRect(x, y, T, h);
        ctx.strokeStyle = INK; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + h); ctx.moveTo(x + T, y); ctx.lineTo(x + T, y + h); ctx.stroke();
      } else if (s.kind === 'door') {
        const open = !!(st && st.dop);
        if (open) {
          ctx.fillStyle = gray ? '#eef1f4' : (th.floorA || '#fff3e0');
          ctx.fillRect(x, y, T, h);
          ctx.setLineDash([5, 4]); ctx.strokeStyle = INK; ctx.lineWidth = 2;
          ctx.strokeRect(x + 2, y + 2, T - 4, h - 4); ctx.setLineDash([]);
          emoji(ctx, '🚪', x + T / 2, y + h / 2, 18, 0.7);
        } else {
          ctx.fillStyle = gray ? '#b4bcc6' : '#d3c3b4';
          rr(ctx, x + 4, y + 3, T - 8, h - 6, 7); ctx.fill();
          ctx.lineWidth = 3; ctx.strokeStyle = INK; ctx.stroke();
          emoji(ctx, '🔒', x + T / 2, y + h / 2, 18);
        }
      }
    });
    if (withLabel) {
      const d = R.solids.find(s => s.kind === 'door');
      if (d) label(ctx, 'Middle door', (d.x + 0.5) * T, (d.y + d.h) * T + 9, 11);
      // on the top wall, or on the bottom wall when the exit door is in the top wall of that room
      R.halves.forEach(hf => {
        const low = hf.exitRoom && R.exit.side === 'top';
        label(ctx, hf.exitRoom ? '🚪 Exit room' : '🔑 Back room', (hf.x0 + hf.x1 + 1) / 2 * T, low ? (R.H - 0.5) * T : T * 0.5, 13);
      });
    }
  }
  const isMiddle = s => s.kind === 'wall' || s.kind === 'door';
  // Two rooms: which side of the middle wall x is on (-1 left, 1 right, 0 in the doorway); Classic: always 0
  const sideOf = x => (!R.twoRoom ? 0 : x < R.middle ? -1 : x >= R.middle + 1 ? 1 : 0);
  const sameSide = (a, b) => sideOf(a) === 0 || sideOf(b) === 0 || sideOf(a) === sideOf(b);

  // state: { ul: door code accepted, cro: croissant found }
  // The door sits in the wall on R.exit.side (left, right, top or bottom); the mat is on the floor in front of it.
  function drawExit(ctx, st, withLabel, tm) {
    st = st || {};
    const e = R.exit;
    const side = e.side || 'left';
    const vertical = side === 'left' || side === 'right';
    const open = !!(st.ul && (st.cro || R.twoRoom)); // Two rooms, Part 1: the exit key is all it takes
    // floor mat (pulses green once the door is open and you carry the croissant)
    const pulse = open ? 0.4 + 0.2 * Math.sin((tm || 0) * 4) : 0;
    ctx.fillStyle = open ? 'rgba(90,210,140,' + pulse.toFixed(2) + ')' : 'rgba(200,180,170,0.35)';
    rr(ctx, e.x * T + 4, e.y * T + 4, e.w * T - 8, e.h * T - 8, 8); ctx.fill();
    ctx.setLineDash([5, 4]); ctx.lineWidth = 2; ctx.strokeStyle = INK; ctx.stroke(); ctx.setLineDash([]);
    // door in the wall
    let dx, dy, dw, dh;
    if (vertical) { dw = T - 8; dh = e.h * T - 6; dx = side === 'left' ? 4 : W - T + 4; dy = e.y * T + 3; }
    else { dw = e.w * T - 6; dh = T - 8; dx = e.x * T + 3; dy = side === 'top' ? 4 : H - T + 4; }
    ctx.fillStyle = open ? '#8fd3a4' : (st.ul ? '#e8dca8' : '#d3c3b4');
    rr(ctx, dx, dy, dw, dh, 8); ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = INK; ctx.stroke();
    // little keypad plate: red lights while locked, green once the code is in
    const pw = vertical ? dw - 10 : 26, ph = vertical ? 24 : dh - 10;
    const kx = dx + 5, ky = dy + 5;
    ctx.fillStyle = '#3d3a4f';
    rr(ctx, kx, ky, pw, ph, 4); ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = INK; ctx.stroke();
    for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) {
      ctx.fillStyle = st.ul ? '#7ddf9a' : '#ff8f8f';
      const lx = vertical ? kx + 6 + c * 8 : kx + 6 + c * 7, ly = vertical ? ky + 7 + r * 9 : ky + 6 + r * 9;
      ctx.beginPath(); ctx.arc(lx, ly, 2.2, 0, Math.PI * 2); ctx.fill();
    }
    emoji(ctx, open ? '🚪' : (st.ul ? '🔓' : '🔒'),
      vertical ? dx + dw / 2 : dx + dw - 22, vertical ? dy + dh - 22 : dy + dh / 2, 22);
    if (withLabel) {
      const txt = st.ul ? 'EXIT' : (R.twoRoom ? 'EXIT 🔑' : 'EXIT 🔢');
      if (vertical) label(ctx, txt, dx + dw / 2 + (side === 'left' ? 6 : -6), e.y * T - 8, 12);
      else label(ctx, txt, e.x * T + e.w * T / 2, side === 'top' ? (e.y + 1) * T + 9 : e.y * T - 9, 12);
    }
  }

  // Sticky notes on the floor: "?" until a Runner reads them, then the symbol
  function drawNotes(ctx, S, withLabel) {
    R.notes.forEach((n, i) => {
      const sym = S && S.nt && S.nt[i];
      const x = n.x * T, y = n.y * T;
      ctx.save();
      ctx.translate(x, y); ctx.rotate((i - 1) * 0.12);
      ctx.fillStyle = 'rgba(60,40,30,0.2)';
      rr(ctx, -10, -10, 24, 26, 3); ctx.fill();
      ctx.fillStyle = sym ? '#d9f5c4' : '#fff4a8';
      rr(ctx, -12, -13, 24, 26, 3); ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = INK; ctx.stroke();
      ctx.restore();
      if (sym) emoji(ctx, sym, x, y, 17);
      else label(ctx, '?', x, y, 16);
      if (withLabel) label(ctx, 'Note ' + (i + 1), x, y + 25, 11);
    });
  }

  function drawSolid(ctx, s, o) {
    o = o || {};
    const x = s.x * T, y = s.y * T, w = s.w * T, h = s.h * T;
    ctx.fillStyle = 'rgba(60,40,30,0.22)';
    rr(ctx, x + 3, y + 6, w - 4, h - 4, 10); ctx.fill();
    ctx.fillStyle = o.gray ? '#b4bcc6' : s.fill;
    rr(ctx, x + 2, y + 2, w - 4, h - 5, 10); ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = o.gray ? '#6f7882' : INK; ctx.stroke();
    if (!o.gray) {
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      rr(ctx, x + 8, y + 6, w - 16, 5, 3); ctx.fill();
    }
    if (s.kind === 'cupboard' && !o.gray && o.plain) {
      if (o.opened) { ctx.fillStyle = 'rgba(74,52,52,0.55)'; rr(ctx, x + 6, y + 8, w - 12, h - 17, 5); ctx.fill(); }
    } else if (s.kind === 'cupboard' && !o.gray) {
      const st = o.opened;
      if (st) {
        ctx.fillStyle = '#4a3434';
        rr(ctx, x + 7, y + 8, w - 14, h - 17, 5); ctx.fill();
        ctx.fillStyle = s.fill;
        ctx.fillRect(x + 3, y + 5, 6, h - 12);
        ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.strokeRect(x + 3, y + 5, 6, h - 12);
      } else {
        ctx.fillStyle = 'rgba(255,255,255,0.28)';
        rr(ctx, x + 7, y + 13, w - 14, h - 22, 5); ctx.fill();
        ctx.lineWidth = 2; ctx.strokeStyle = INK; ctx.stroke();
        ctx.fillStyle = INK;
        ctx.beginPath(); ctx.arc(x + w - 13, y + h / 2 + 2, 3, 0, Math.PI * 2); ctx.fill();
      }
    } else if (!o.noEmoji && s.emoji) {
      emoji(ctx, s.emoji, x + w / 2, y + (h - 3) / 2, Math.min(34, Math.min(w, h) * 0.65));
    }
    if (o.label) {
      // shrink long names so they fit on small pieces of furniture
      const base = s.w >= 2 ? 13 : (s.kind === 'cupboard' ? 10 : 12);
      const fit = Math.max(8, Math.min(base, (s.w * T - 4) / (String(o.label).length * 0.58)));
      label(ctx, o.label, x + w / 2, y + h / 2 - 1, fit);
    }
  }

  const RINGS = ['#ff7aa8', '#4f9dff', '#3fbf80', '#ffb020'];

  // rn: {x, y, avatar, name, idx}   o: {hid, carry, tm, popAge, tag}
  function drawRunner(ctx, rn, o) {
    o = o || {};
    const px = rn.x * T, py = rn.y * T;
    ctx.fillStyle = 'rgba(60,40,30,0.25)';
    ctx.beginPath(); ctx.ellipse(px, py + 11, 11, 5, 0, 0, Math.PI * 2); ctx.fill();
    if (o.tag) {
      // several runners: a colored ring under the feet and a name tag
      ctx.strokeStyle = RINGS[(rn.idx || 0) % RINGS.length]; ctx.lineWidth = 3.5;
      ctx.beginPath(); ctx.ellipse(px, py + 11, 15, 7, 0, 0, Math.PI * 2); ctx.stroke();
      label(ctx, rn.name || '', px, py + 27, 10);
    }
    emoji(ctx, rn.avatar || '🐭', px, py, 28, o.hid ? 0.55 : 1);
    if (o.hid) emoji(ctx, '🤫', px - 14, py - 20, 15);
    if (o.key) {
      // a key (Two rooms): small, golden, bobbing next to the critter
      const t = o.tm || 0;
      const kx = px + 15, ky = py - 20 + Math.sin(t * 5) * 2;
      ctx.fillStyle = 'rgba(255,214,90,0.55)';
      ctx.beginPath(); ctx.arc(kx, ky, 12, 0, Math.PI * 2); ctx.fill();
      emoji(ctx, '🔑', kx, ky, 17);
    }
    if (o.carry) {
      // the golden croissant: big, glowing, bobbing next to the mouse
      const t = o.tm || 0;
      const cx = px + 14, cy = py - 22 + Math.sin(t * 5) * 2.5;
      const g = ctx.createRadialGradient(cx, cy, 3, cx, cy, 26);
      g.addColorStop(0, 'rgba(255,214,90,0.95)');
      g.addColorStop(1, 'rgba(255,214,90,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(cx, cy, 26, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff1b8';
      ctx.beginPath(); ctx.arc(cx, cy, 15, 0, Math.PI * 2); ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = INK; ctx.stroke();
      emoji(ctx, '🥐', cx, cy, 24);
      emoji(ctx, '✨', cx - 15, cy - 13 + Math.sin(t * 7) * 2, 12);
      emoji(ctx, '✨', cx + 15, cy + 9 + Math.cos(t * 6) * 2, 10);
    }
    const popAge = o.popAge;
    if (popAge != null && popAge >= 0 && popAge < 1.5) {
      // "found it!" burst: expanding golden ring and a croissant floating up
      const k = popAge / 1.5;
      ctx.strokeStyle = 'rgba(255,190,40,' + (1 - k).toFixed(2) + ')';
      ctx.lineWidth = 2 + 6 * (1 - k);
      ctx.beginPath(); ctx.arc(px, py, 14 + k * 80, 0, Math.PI * 2); ctx.stroke();
      emoji(ctx, '🥐', px, py - 26 - k * 34, 30 + (1 - k) * 26, 1 - k * 0.6);
    }
  }

  // guard modes (same numbers as the server): 0 patrol, 1 chase, 2 investigate, 3 search, 4 return,
  // 5 sitting (it just caught someone and washes its paws for a moment)
  const GM = { patrol: 0, chase: 1, investigate: 2, search: 3, back: 4, sit: 5 };
  // o: { mode, alert, unsure, tm }   unsure: it is staring at someone but not sure yet
  function drawGuard(ctx, gx, gy, o) {
    o = o || {};
    const px = gx * T, py = gy * T, tm = o.tm || 0;
    const m = o.mode || 0;
    ctx.fillStyle = 'rgba(60,40,30,0.25)';
    ctx.beginPath(); ctx.ellipse(px, py + 12, 12, 5, 0, 0, Math.PI * 2); ctx.fill();
    const angry = m === GM.chase || o.alert;
    // a chasing cat bounces as it runs
    const bob = m === GM.chase ? Math.abs(Math.sin(tm * 14)) * -4 : 0;
    emoji(ctx, m === GM.sit ? '😼' : angry ? '😾' : '🐱', px, py + bob, 31);
    if (m === GM.chase) emoji(ctx, '‼️', px, py - 26 + bob, 18);
    else if (m === GM.sit) emoji(ctx, '🫧', px + 16, py - 18, 14);
    else if (o.unsure) emoji(ctx, '❓', px, py - 25, 18);
    else if (m === GM.investigate) emoji(ctx, '👂', px + 14, py - 22, 15);
    else if (m === GM.search) emoji(ctx, '❓', px, py - 26 + Math.sin(tm * 5) * 2, 17);
    else if (o.alert) emoji(ctx, '❗', px, py - 25, 18);
  }

  // Floating effects for game events: fx = [{x, y, e, t0, big}] (tiles, seconds)
  const FX_LIFE = 1.6;
  function drawFx(ctx, fx, now) {
    (fx || []).forEach(f => {
      const age = now - f.t0;
      if (age < 0 || age > FX_LIFE) return;
      const k = age / FX_LIFE;
      const px = f.x * T, py = f.y * T - 14 - k * 34;
      if (f.big) {
        ctx.strokeStyle = 'rgba(255,90,90,' + (1 - k).toFixed(2) + ')';
        ctx.lineWidth = 2 + 5 * (1 - k);
        ctx.beginPath(); ctx.arc(f.x * T, f.y * T, 10 + k * 60, 0, Math.PI * 2); ctx.stroke();
      }
      emoji(ctx, f.e, px, py, (f.big ? 30 : 22) * (1 + 0.3 * Math.sin(Math.min(1, age * 4) * Math.PI)), 1 - k * k);
    });
  }

  // "E: open the red cupboard" bubble over the Runner
  function drawPrompt(ctx, p) {
    if (!p || !p.text) return;
    const txt = (p.key || 'E') + ': ' + p.text;
    ctx.save();
    ctx.font = '600 13px ' + FONT;
    const w = ctx.measureText(txt).width + 16, h = 22;
    let x = p.x * T - w / 2, y = p.y * T - 52;
    x = Math.max(4, Math.min(W - w - 4, x)); y = Math.max(4, y);
    ctx.globalAlpha = p.done ? 0.75 : 1;
    ctx.fillStyle = p.done ? '#eee6df' : '#fff7cf';
    rr(ctx, x, y, w, h, 9); ctx.fill();
    ctx.lineWidth = 2.5; ctx.strokeStyle = INK; ctx.stroke();
    ctx.fillStyle = INK; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(txt, x + w / 2, y + h / 2 + 1);
    ctx.restore();
  }

  // The runners in a view: V.rs = [{x, y, avatar, name, idx, out}] (smoothed positions)
  function runnersOf(V) {
    if (V && V.rs && V.rs.length) return V.rs;
    return [{ x: R.start.x, y: R.start.y, avatar: '🐭', name: '', idx: 0, out: false }];
  }

  function darkLayer(ctx) {
    const c = ctx.canvas;
    if (!c || typeof document === 'undefined') return null;
    if (!c._dark || c._dark.width !== c.width || c._dark.height !== c.height) { const d = document.createElement('canvas'); d.width = c.width; d.height = c.height; c._dark = d; }
    return c._dark;
  }

  // darkness everywhere except a soft flashlight circle around each light
  function drawDarkness(ctx, lights) {
    const rad = R.light * T;
    const layer = darkLayer(ctx);
    if (layer) {
      const dc = layer.getContext('2d');
      const k = layer.width / W;
      dc.setTransform(k, 0, 0, k, 0, 0);
      dc.globalCompositeOperation = 'source-over';
      dc.clearRect(0, 0, W, H);
      dc.fillStyle = 'rgba(22,14,40,1)';
      dc.fillRect(0, 0, W, H);
      dc.globalCompositeOperation = 'destination-out';
      lights.forEach(l => {
        const px = l.x * T, py = l.y * T;
        const g = dc.createRadialGradient(px, py, rad * 0.55, px, py, rad);
        g.addColorStop(0, 'rgba(0,0,0,1)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        dc.save();
        const c = lightClip(l);
        if (c) { dc.beginPath(); dc.rect(c[0], 0, c[1] - c[0], H); dc.clip(); }
        dc.fillStyle = g;
        dc.fillRect(px - rad, py - rad, rad * 2, rad * 2);
        dc.restore();
      });
      dc.globalCompositeOperation = 'source-over';
      ctx.drawImage(layer, 0, 0, W, H);
    } else {
      lights.forEach(l => {
        const px = l.x * T, py = l.y * T;
        const g = ctx.createRadialGradient(px, py, rad * 0.55, px, py, rad);
        g.addColorStop(0, 'rgba(22,14,40,0)');
        g.addColorStop(1, 'rgba(22,14,40,1)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
      });
    }
    // a warm ring so the light looks like a torch
    ctx.strokeStyle = 'rgba(255,230,150,0.35)'; ctx.lineWidth = 2;
    lights.forEach(l => {
      ctx.save();
      const c = lightClip(l);
      if (c) { ctx.beginPath(); ctx.rect(c[0], 0, c[1] - c[0], H); ctx.clip(); }
      ctx.beginPath(); ctx.arc(l.x * T, l.y * T, rad * 0.97, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    });
  }
  // Two rooms: a light stops at the middle wall (the wall itself is lit), except in the doorway
  function lightClip(l) {
    const sd = sideOf(l.x);
    if (!sd) return null;
    return sd < 0 ? [0, (R.middle + 1) * T] : [R.middle * T, W];
  }
  // the cats in a view, with their live state: [{ x, y, m, a, w }]
  function catsOf(S, V) {
    if (!V) return [];
    if (V.cats && S && S.cats) return S.cats.map((c, i) => ({ x: V.cats[i] ? V.cats[i].x : c.x, y: V.cats[i] ? V.cats[i].y : c.y, m: c.m, a: c.a || c.m === 1, w: c.w, i }));
    return [{ x: V.gx, y: V.gy, m: S && S.gm, a: S && (S.seen || S.ag), w: S && S.gw, i: 0 }];
  }
  // Two rooms, Part 1: which key runner i holds ('door', 'exit' or null)
  const keyOf = (S, i) => (S && S.part === 1 ? (S.kd === i ? 'door' : S.ke === i ? 'exit' : null) : null);

  // ----- the shared "flashlight" view -----
  // opts.light: runner indexes whose flashlight is shown (a Runner sees only their own light);
  // leave it out to see all lights at once (what the specialists get).
  function drawShared(ctx, S, V, opts) {
    ctx.clearRect(0, 0, W, H);
    drawBase(ctx, false);
    drawBoxes(ctx, false);
    drawExit(ctx, S, false, V && V.t);
    drawNotes(ctx, S, false);
    R.solids.forEach(s => { if (!isMiddle(s)) drawSolid(ctx, s, { opened: S && S.op && S.op[s.id] }); });
    drawMiddle(ctx, S, false, false);
    const rs = runnersOf(V);
    const tag = rs.length > 1;
    rs.forEach((rn, i) => {
      if (rn.out) return;
      const carry = !!(S && S.cro && S.car === i);
      drawRunner(ctx, rn, { hid: S && S.rs && S.rs[i] && S.rs[i].h, carry, key: keyOf(S, i), tm: V && V.t, popAge: carry ? (V && V.pop) : null, tag });
    });
    let lights = rs.filter(r => !r.out);
    if (opts && opts.light && opts.light.length) {
      const only = lights.filter(r => opts.light.indexOf(r.idx) >= 0);
      if (only.length) lights = only;
    }
    // a cat shows up only inside a light on its own side of the middle wall
    catsOf(S, V).forEach(c => {
      if (lights.some(l => Math.hypot(c.x - l.x, c.y - l.y) < R.light + 0.4 && sameSide(c.x, l.x))) {
        drawGuard(ctx, c.x, c.y, { mode: c.m, alert: c.a, unsure: c.w, tm: V.t });
      }
    });
    if (V) drawFx(ctx, V.fx, V.t); // drawn under the darkness: you only see what happens in your light
    drawDarkness(ctx, lights);
    if (opts && opts.prompt) drawPrompt(ctx, opts.prompt);
  }

  // ----- Mapper: the whole room, labels, live runner dots -----
  function drawMap(ctx, S, V, data) {
    ctx.clearRect(0, 0, W, H);
    drawBase(ctx, false);
    drawBoxes(ctx, true);
    drawExit(ctx, S, true, V && V.t);
    drawNotes(ctx, S, true);
    const visible = new Set((data && data.labelIds) || []);
    R.solids.forEach(s => {
      if (isMiddle(s)) return;
      let lab;
      if (s.kind === 'cupboard') lab = s.name;
      else lab = visible.has(s.id) ? s.name : '❓';
      drawSolid(ctx, s, { noEmoji: true, plain: true, label: lab, opened: S && S.op && S.op[s.id] });
    });
    drawMiddle(ctx, S, false, true);
    const rs = runnersOf(V);
    const tag = rs.length > 1;
    rs.forEach((rn, i) => {
      if (rn.out) return;
      ctx.strokeStyle = 'rgba(255,120,160,0.9)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(rn.x * T, rn.y * T, 17, 0, Math.PI * 2); ctx.stroke();
      const carry = !!(S && S.cro && S.car === i);
      drawRunner(ctx, rn, { hid: S && S.rs && S.rs[i] && S.rs[i].h, carry, key: keyOf(S, i), tm: V && V.t, popAge: carry ? (V && V.pop) : null, tag });
      if (S && S.rs && S.rs[i] && S.rs[i].c === 0) emoji(ctx, '🔌', rn.x * T + 16, rn.y * T - 18, 16);
    });
    if (V) drawFx(ctx, (V.fx || []).filter(f => !f.cat), V.t);
  }

  // ----- Lookout: furniture as grey blocks, the guard route and/or a fuzzy cat "radar" -----
  function drawLookout(ctx, S, V, data) {
    ctx.clearRect(0, 0, W, H);
    drawBase(ctx, true);
    R.solids.forEach(s => { if (!isMiddle(s)) drawSolid(ctx, s, { gray: true }); });
    drawMiddle(ctx, S, true, !!R.twoRoom);
    const routes = data && data.showRoute ? (data.routes || (data.route ? [data.route] : [])) : [];
    routes.forEach(rt => {
      if (!rt || !rt.length) return;
      const loop = R.twoRoom || R.routeLoop !== false; // otherwise the cat walks back and forth
      ctx.setLineDash([8, 6]); ctx.lineWidth = 3.5; ctx.strokeStyle = '#ff6f91';
      ctx.beginPath();
      rt.forEach((p, i) => { i ? ctx.lineTo(p.x * T, p.y * T) : ctx.moveTo(p.x * T, p.y * T); });
      if (loop) ctx.closePath();
      ctx.stroke(); ctx.setLineDash([]);
      // direction arrows (both ways when it walks back and forth)
      const arrow = (mx, my, a) => {
        ctx.save(); ctx.translate(mx, my); ctx.rotate(a);
        ctx.fillStyle = '#ff6f91'; ctx.strokeStyle = INK; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(8, 0); ctx.lineTo(-6, -7); ctx.lineTo(-6, 7); ctx.closePath();
        ctx.fill(); ctx.stroke(); ctx.restore();
      };
      rt.forEach((p, i) => {
        if (!loop && i === rt.length - 1) return;
        const q = rt[(i + 1) % rt.length];
        const a = Math.atan2(q.y - p.y, q.x - p.x);
        if (loop) { arrow((p.x + q.x) / 2 * T, (p.y + q.y) / 2 * T, a); return; }
        arrow((p.x * 0.6 + q.x * 0.4) * T, (p.y * 0.6 + q.y * 0.4) * T, a + Math.PI);
        arrow((p.x * 0.4 + q.x * 0.6) * T, (p.y * 0.4 + q.y * 0.6) * T, a);
      });
      if (!loop) label(ctx, '↔ the cat walks back and forth', 3.2 * T, (R.H - 0.5) * T, 12, '#c2410c'); // left of the radar label (the cat's mood is at the top)
      rt.forEach((p, i) => {
        ctx.fillStyle = '#fff'; ctx.strokeStyle = INK; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.arc(p.x * T, p.y * T, 11, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        label(ctx, String(i + 1), p.x * T, p.y * T + 1, 13);
        label(ctx, 'waits ' + p.pause + 's', p.x * T, p.y * T + 23, 11, '#c2410c');
      });
    });
    if (data && data.showLive && V) {
      // Radar: each cat is only a fuzzy blip that refreshes every few seconds and fades in between.
      // No view cone and no exact facing: work out where it is heading yourself.
      const now = V.t || 0;
      const fade = R.radar.fade;
      const halo = R.radar.jitter * T * 1.3;
      const blips = V.cats && V.cats.length ? V.cats : [{ ping: V.ping, pingPrev: V.pingPrev }];
      blips.forEach(b => {
        if (b.pingPrev) {
          const q = b.pingPrev;
          ctx.strokeStyle = 'rgba(120,130,150,0.55)'; ctx.lineWidth = 2; ctx.setLineDash([3, 4]);
          ctx.beginPath(); ctx.arc(q.x * T, q.y * T, 9, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
          label(ctx, 'before', q.x * T, q.y * T + 20, 10, '#7a8794');
        }
        if (b.ping) {
          const p = b.ping;
          const age = Math.max(0, now - p.t0);
          const a = Math.max(0, 1 - age / fade);
          if (a > 0) {
            ctx.fillStyle = 'rgba(90,200,140,' + (0.22 * a).toFixed(3) + ')';
            ctx.beginPath(); ctx.arc(p.x * T, p.y * T, halo, 0, Math.PI * 2); ctx.fill();
            ctx.strokeStyle = 'rgba(60,170,110,' + (0.8 * a).toFixed(3) + ')'; ctx.lineWidth = 2.5;
            ctx.beginPath(); ctx.arc(p.x * T, p.y * T, halo, 0, Math.PI * 2); ctx.stroke();
            emoji(ctx, '🐾', p.x * T, p.y * T, 22, 0.35 + 0.65 * a);
          }
          if (age < 1) {
            ctx.strokeStyle = 'rgba(60,170,110,' + (1 - age).toFixed(2) + ')'; ctx.lineWidth = 3;
            ctx.beginPath(); ctx.arc(p.x * T, p.y * T, halo * (0.4 + age * 1.6), 0, Math.PI * 2); ctx.stroke();
          }
        }
      });
      label(ctx, '📡 radar ping every ' + R.radar.every + 's', W / 2, (R.H - 0.5) * T, 11, '#3d7a5a');
      // each cat's mood, above its own room
      const moods = S && S.cats ? S.cats : (S ? [{ m: S.gm, a: S.ag }] : []);
      moods.forEach((c, i) => {
        const hf = R.twoRoom && R.halves[i];
        const mx = hf ? (hf.x0 + hf.x1 + 1) / 2 * T : W / 2, my = hf ? 1.2 * T : 0.55 * T;
        const mood = { 1: '🙀 CHASING A RUNNER!', 2: '🐱 HEARD A NOISE, GOING TO LOOK', 3: '🐱 SEARCHING', 4: '🐱 WALKING BACK TO ITS ROUTE', 5: '😼 WASHING ITS PAWS' }[c.m];
        if (mood) label(ctx, mood, mx, my, hf ? 12 : 14, '#c2410c');
        else if (c.a) label(ctx, 'ALERT!', mx, my, 14, '#c2410c');
      });
    }
  }

  // ----- end-of-round replay: the whole room with everything revealed, trails and events -----
  // rp: { every, duration, frames: [{t, g: [x, y, mode], r: [[x, y, flags]]}], events, runners, route }
  // rv: { truth, noteSyms }   flags: 1 hiding, 2 seen, 4 out
  function frameAt(rp, t) {
    const fr = rp.frames;
    if (!fr.length) return null;
    let lo = 0, hi = fr.length - 1;
    if (t <= fr[0].t) return Object.assign({ idx: 0 }, fr[0]);
    if (t >= fr[hi].t) return Object.assign({ idx: hi }, fr[hi]);
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (fr[m].t <= t) lo = m; else hi = m; }
    const a = fr[lo], b = fr[hi], k = (t - a.t) / ((b.t - a.t) || 1);
    const mix = (p, q) => p + (q - p) * k;
    const ag = a.gs || [a.g], bg = b.gs || [b.g];
    return {
      idx: lo, t,
      g: [mix(a.g[0], b.g[0]), mix(a.g[1], b.g[1]), a.g[2]],
      gs: ag.map((ga, i) => { const gb = bg[i] || ga; return [mix(ga[0], gb[0]), mix(ga[1], gb[1]), ga[2]]; }),
      r: a.r.map((ra, i) => { const rb = b.r[i] || ra; return [mix(ra[0], rb[0]), mix(ra[1], rb[1]), ra[2]]; })
    };
  }
  const REPLAY_FX = { note: '📝', found: '🥐', wrong: '💥', badcode: '🚫', unlock: '🔓', out: '🚪', spotted: '‼️', lost: '❓', pounce: '💥', key: '🔑', mdoor: '🚪' };
  // Two rooms: the replay has a part per map (rp.parts = [{ t0, room }]); Classic: one part
  function partAt(rp, t) {
    const ps = rp.parts && rp.parts.length ? rp.parts : [{ t0: 0, room: R }];
    let k = 0;
    ps.forEach((p, i) => { if (t >= p.t0) k = i; });
    return { part: ps[k], t1: ps[k + 1] ? ps[k + 1].t0 : Infinity };
  }
  function replayRoom(rp, t) { return partAt(rp, t).part.room; }
  function drawReplay(ctx, rp, rv, t) {
    const saved = R;
    const { part, t1 } = partAt(rp, t);
    setRoom(part.room);
    try { drawReplayPart(ctx, rp, rv, t, part.t0, t1); } finally { setRoom(saved); }
  }
  function drawReplayPart(ctx, rp, rv, t, t0, t1) {
    ctx.clearRect(0, 0, W, H);
    const evs = rp.events.filter(e => e.at <= t && e.at >= t0 && e.at < t1 && e.k !== 'part2');
    const ul = evs.some(e => e.k === 'unlock');
    const foundEv = evs.filter(e => e.k === 'found').pop();
    drawBase(ctx, false);
    drawBoxes(ctx, false);
    drawExit(ctx, { ul, cro: !!foundEv }, true, t);
    if (!R.twoRoom) drawNotes(ctx, { nt: rv.noteSyms }, true);
    const op = {};
    evs.forEach(e => { if (e.k === 'wrong') op[e.id] = 'empty'; if (e.k === 'found') op[e.id] = 'croissant'; if (e.k === 'key') op[e.id] = 'key'; });
    R.solids.forEach(s => { if (!isMiddle(s)) drawSolid(ctx, s, { noEmoji: true, plain: true, label: s.name, opened: op[s.id] }); });
    drawMiddle(ctx, { dop: evs.some(e => e.k === 'mdoor') }, false, true);
    // the right containers glow gold: the croissant's, or (Two rooms, Part 1) the two keys'
    const glow = R.twoRoom ? [[rv.keys && rv.keys.doorId, '🔑'], [rv.keys && rv.keys.exitId, '🔑']] : [[rv.truth, '🥐']];
    glow.forEach(([id, em]) => {
      const tr = id && R.solids.find(s => s.id === id);
      if (!tr) return;
      ctx.strokeStyle = 'rgba(255,190,40,' + (0.65 + 0.3 * Math.sin(t * 4)).toFixed(2) + ')'; ctx.lineWidth = 5;
      rr(ctx, tr.x * T - 3, tr.y * T - 3, tr.w * T + 6, tr.h * T + 6, 12); ctx.stroke();
      emoji(ctx, em, tr.x * T + tr.w * T - 4, tr.y * T + 4, 18);
    });
    const f = frameAt(rp, t);
    if (!f) return;
    const fr = rp.frames;
    let first = 0;
    while (first < f.idx && fr[first].t < t0) first++;
    // each cat's last few seconds, dashed red
    const g0 = Math.max(first, f.idx - Math.round(6 / (rp.every || 0.25)));
    ctx.setLineDash([5, 5]); ctx.lineWidth = 2.5; ctx.strokeStyle = 'rgba(230,60,80,0.55)';
    f.gs.forEach((cur, ci) => {
      const at = i => (fr[i].gs || [fr[i].g])[ci];
      if (!at(g0)) return;
      ctx.beginPath(); ctx.moveTo(at(g0)[0] * T, at(g0)[1] * T);
      for (let i = g0 + 1; i <= f.idx; i++) if (at(i)) ctx.lineTo(at(i)[0] * T, at(i)[1] * T);
      ctx.lineTo(cur[0] * T, cur[1] * T); ctx.stroke();
    });
    ctx.setLineDash([]);
    // every Runner's whole path so far (in this part)
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    (rp.runners || []).forEach((_, i) => {
      ctx.strokeStyle = RINGS[i % RINGS.length]; ctx.globalAlpha = 0.75; ctx.lineWidth = 3.5;
      ctx.beginPath();
      let pen = false;
      for (let k = first; k <= f.idx; k++) {
        const r = fr[k].r[i]; if (!r || r[2] & 4) { pen = false; continue; }
        if (pen) ctx.lineTo(r[0] * T, r[1] * T); else { ctx.moveTo(r[0] * T, r[1] * T); pen = true; }
      }
      const cur = f.r[i]; if (pen && cur && !(cur[2] & 4)) ctx.lineTo(cur[0] * T, cur[1] * T);
      ctx.stroke(); ctx.globalAlpha = 1;
    });
    drawFx(ctx, evs.filter(e => t - e.at < FX_LIFE).map(e => ({ x: e.x, y: e.y, e: REPLAY_FX[e.k] || '✨', t0: e.at, big: e.k === 'pounce' || e.k === 'wrong' })), t);
    f.r.forEach((r, i) => {
      if (r[2] & 4) return;
      const info = (rp.runners || [])[i] || {};
      const holds = evs.some(e => e.k === 'key' && e.i === i) && !evs.some(e => (e.k === 'mdoor' || e.k === 'unlock') && e.i === i);
      drawRunner(ctx, { x: r[0], y: r[1], avatar: info.avatar, name: info.name, idx: i },
        { hid: r[2] & 1, carry: !!foundEv && foundEv.i === i, key: R.twoRoom && holds, tm: t, tag: true });
      if (r[2] & 2) emoji(ctx, '👀', r[0] * T - 16, r[1] * T - 18, 14);
    });
    f.gs.forEach(g => drawGuard(ctx, g[0], g[1], { mode: g[2], tm: t }));
  }

  function setRoom(r) { R = r; W = R.W * T; H = R.H * T; }
  function getRoom() { return R; }
  function size() { return { W, H }; }

  const api = { T, drawShared, drawMap, drawLookout, drawReplay, replayRoom, setRoom, getRoom, size };
  Object.defineProperty(api, 'W', { get: () => W });
  Object.defineProperty(api, 'H', { get: () => H });
  return api;
});
