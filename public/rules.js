// Rules shared by the server and the browser, so "what Space / E does" is decided the same way on both.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RULES = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // Everything within reach of (x, y): sticky notes, the door keypad, containers. The closest one wins.
  // Returns { k: 'note', i, d } | { k: 'pad', d } | { k: 'mdoor', d } | { k: 'cup', s, d } | null
  function interactTarget(R, x, y) {
    const cands = [];
    R.notes.forEach((n, i) => { const d = Math.hypot(x - n.x, y - n.y); if (d <= R.noteRange) cands.push({ k: 'note', i, d }); });
    const kd = Math.hypot(x - R.keypad.x, y - R.keypad.y);
    if (kd <= R.keypadRange) cands.push({ k: 'pad', d: kd });
    // two rooms: the middle door (opened with the key from the exit room)
    if (R.door) { const md = Math.hypot(x - R.door.x, y - R.door.y); if (md <= R.keypadRange) cands.push({ k: 'mdoor', d: md }); }
    for (const s of R.solids) {
      if (s.kind !== 'cupboard') continue;
      const d = Math.hypot(x - (s.x + s.w / 2), y - (s.y + s.h / 2));
      if (d <= R.interactRange) cands.push({ k: 'cup', s, d });
    }
    if (!cands.length) return null;
    cands.sort((a, b) => a.d - b.d);
    return cands[0];
  }

  // Short text for the "E: ..." prompt. st: the live state ({ nt, op, ul, kd, ke, dop }), me: my runner index
  function promptText(R, t, st, me) {
    if (!t) return null;
    st = st || {};
    if (t.k === 'note') return (st.nt && st.nt[t.i]) ? { text: 'Note ' + (t.i + 1) + ' (read)', done: true, btn: 'READ' } : { text: 'Read note ' + (t.i + 1), btn: 'READ' };
    if (t.k === 'mdoor') {
      if (st.dop) return { text: 'Middle door is open', done: true, btn: 'USE' };
      if (me != null && st.kd === me) return { text: 'Open the middle door', btn: 'USE' };
      return { text: 'Middle door: locked, it needs a key', done: true, btn: 'USE' };
    }
    if (t.k === 'pad' && R.twoRoom) {
      if (st.ul) return { text: 'Exit is unlocked', done: true, btn: 'USE' };
      if (me != null && st.ke === me) return { text: 'Unlock the exit', btn: 'USE' };
      return { text: 'Exit: locked, it needs the key', done: true, btn: 'USE' };
    }
    if (t.k === 'pad') return st.ul ? { text: 'Door is unlocked', done: true, btn: 'CODE' } : { text: 'Use the keypad', btn: 'CODE' };
    const noun = R.noun || 'cupboard';
    if (st.op && st.op[t.s.id]) return { text: t.s.name + ' ' + noun + ' (checked)', done: true, btn: 'OPEN' };
    return { text: 'Open the ' + t.s.name.toLowerCase() + ' ' + noun, btn: 'OPEN' };
  }

  // The "who is who" intro at the start of a round: one player after another, name first, then the role.
  // n players -> step: seconds between two players, role: seconds from a name to its role, total: the whole
  // intro (the round starts when it ends). About 1 s a player, quicker for a big crew so it never drags.
  function introTiming(n) {
    n = Math.max(1, n);
    const step = Math.min(1, Math.max(0.45, 6 / n));
    const role = 0.4, fade = 0.6, go = 1.9;
    const last = (n - 1) * step + role + fade; // the last role is solid
    return { step, role, fade, last, total: +(last + go).toFixed(2) };
  }

  return { interactTarget, promptText, introTiming };
});
