/* Bricks World: the home screen (the city) and the building screen (Agent C): booklet, brick box, placing bricks, camera, start card, persistence.
   Version 3: several sets. state = { v:2, current, sets:{ [id]: { step, page, pieces, cam, done } }, seenStart, sound, gfx, day, city, vehicles }.
   Version 15: state.city is the id of the selected map (BF.core.CITIES): the row of country buttons, the picture and the cards show that map.
   Everything on the building screen reads and writes the current set (`sub`); each set keeps its own undo history, brick in hand and pictures. */
window.BF = window.BF || {};
(function () {
  'use strict';
  var KEY = 'brickcastle.v1';
  var C = null, R = null;
  var GX = 48, GY = 96, GZ = 48, LY = 1 / 3, BS = 3;
  var PW = 48, PD = 48;          // the current set's own plate (studs); pieces live inside 0..PW, 0..PD
  var MAXD = 230;                // farthest camera distance (a 72 x 72 plate fits)
  var FOV = 40;
  var state = null, building = null, steps = [];
  var sub = { step: 0, page: 0, pieces: [], cam: null, done: false };   // the current set's sub-state (state.sets[state.current])
  var curId = '', RT = {};       // runtime per set: undo/redo, brick in hand, pictures, views (never shared between sets)
  var screen = 'home', walkFrom = 'home', savedUI = {};
  var el = {};
  var sel = { k: 'brick', si: 0, r: 0, u: 0, c: 1, none: true }, lastOri = {};   // lastOri: the orientation [r,u] last used per part
  var ui = { help: false, compare: false, finish: false, tool: 'place' };
  var undoStack = [], redoStack = [];
  var gl = null;
  var cam = { yaw: 0.8, pitch: 0.6, dist: 40, tx: 24, ty: 2, tz: 24, fov: FOV, anim: null };
  var dirty = { world: true, outlines: true, hover: false, render: true, compare: true };
  var buildVer = 0, camVer = 0;
  var pointer = { x: 0, y: 0, inside: false, type: 'mouse', alt: false };
  var gesture = null, touches = {};
  var hover = null;
  var note = null;
  var walking = false;
  var photo = null;   // version 12: photo mode in the building screen ({ cam, fov, night } while it is open)
  var rafId = 0, saveTimer = 0, camRestTimer = 0, armTimer = 0;
  var bakedPos = null, occOff = 0;
  var hiddenOutlines = 0, glowUntil = 0;
  var dbg = { renders: 0, places: 0, lastGhost: null, errors: [] };

  // ================================================================ small helpers
  function $(id) { return document.getElementById(id); }
  // ---- version 6: every text through BF.i18n (i18n.js); L() keeps a note's text as a function, so it follows a language switch
  var I = BF.i18n || null;
  function T(k, v) { return I ? I.t(k, v) : k; }
  function TN(k, n, v) { return I ? I.tn(k, n, v) : k; }
  function D(o, f) { return I ? I.d(o, f) : (o ? o[f] : ''); }
  function L(k, v) { return function () { return T(k, v); }; }
  function isTr() { return !!I && I.lang() === 'tr'; }
  function low(x) { return I ? I.lower(x) : String(x).toLowerCase(); }
  function txt(x) { return typeof x === 'function' ? x() : x; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function has(o, f) { return !!o && typeof o[f] === 'function'; }
  function mk(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function vy(y) { return y * LY; }
  function kind(k) { return C && C.KINDS ? C.KINDS[k] : null; }
  function kindIds() {
    if (!C || !C.KINDS) return [];
    var o = (Array.isArray(C.KIND_ORDER) ? C.KIND_ORDER : Object.keys(C.KINDS)).filter(function (k) { return !!C.KINDS[k]; });
    Object.keys(C.KINDS).forEach(function (k) { if (o.indexOf(k) < 0) o.push(k); });
    return o;
  }
  function colors() { return (C && Array.isArray(C.COLORS) && C.COLORS.length) ? C.COLORS : [{ name: 'Light stone', hex: '#c9c3b6' }]; }
  function colHex(i) { var c = colors()[i] || colors()[0]; return c.hex; }
  function colName(i) { var c = colors()[i] || colors()[0]; return low(D(c, 'name') || ''); }
  function isNarrow() { try { return window.matchMedia('(max-width:760px)').matches; } catch (e) { return false; } }
  function reduceMotion() { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } }
  function tapWord() { return pointer.type === 'touch' ? 'Tap' : 'Click'; }

  // ---- kinds, sizes and names
  function rotN(K) {
    if (!K) return 1;
    if (K.turn === false || K.turn === 0) return 1;
    if (typeof K.rot === 'number' && K.rot >= 1) return clamp(K.rot | 0, 1, 4);
    if (typeof K.turn === 'number') return clamp(K.turn | 0, 1, 4);
    return 4;
  }
  // version 8: a kind marked `plane` (the windmill sail) turns in its own upright plane: one stud across = three layers up
  function orient(s, r, k) { if (r & 1) { var K = k ? kind(k) : null; return K && K.plane ? [s[1] / 3, s[0] * 3, s[2]] : [s[2], s[1], s[0]]; } return [s[0], s[1], s[2]]; }
  function sizesOf(K) { return K && Array.isArray(K.sizes) && K.sizes.length ? K.sizes : [[1, 3, 1]]; }
  function boxOf(p) { return [p.sx, p.sy, p.sz]; }
  function sameBox(a, b) { return a[0] === b[0] && a[1] === b[1] && a[2] === b[2]; }
  // index of the size of kind K that, turned to p.r, gives p's box (-1 if none)
  function sizeIdxOf(p) {
    var K = kind(p.k); if (!K) return -1;
    var ss = sizesOf(K), b = boxOf(p), i;
    for (i = 0; i < ss.length; i++) if (sameBox(orient(ss[i], p.r | 0, p.k), b)) return i;
    for (i = 0; i < ss.length; i++) if (sameBox(orient(ss[i], (p.r | 0) + 1, p.k), b)) return i;
    return -1;
  }
  function baseOf(p) { var K = kind(p.k), i = sizeIdxOf(p); return i >= 0 ? sizesOf(K)[i].slice() : orient(boxOf(p), p.r | 0, p.k); }
  // the same kind and size, turned in any way
  function sameKindSize(k, base, E) {
    if (k !== E.k) return false;
    var b = boxOf(E);
    return sameBox(orient(base, 0, k), b) || sameBox(orient(base, 1, k), b);
  }
  function footTxt(s) { var a = Math.min(s[0], s[2]), b = Math.max(s[0], s[2]); return a + 'x' + b; }
  function hTxt(sy) {
    if (sy % BS === 0) { var n = sy / BS; return TN('piece.tallB', n); }
    return TN('piece.tallP', sy);
  }
  function needsH(K, s) { var f = footTxt(s); return sizesOf(K).some(function (t) { return footTxt(t) === f && t[1] !== s[1]; }); }
  function kname(K, s) {
    var sn = K && s && K.sizeNames ? K.sizeNames[s[0] + 'x' + s[1] + 'x' + s[2]] : null;   // version 8: a size with its own name (the sail hub)
    if (sn) return low(isTr() ? sn[1] : sn[0]);
    return low(String((K && (D(K, 'name') || K.id)) || 'piece'));
  }
  function sizeTxt(K, s) { return footTxt(s) + (needsH(K, s) ? ', ' + hTxt(s[1]) : ''); }
  // "2x4 brick", "1x1 column (2 bricks tall)"
  function pieceName(k, s) { var K = kind(k); return T('piece.name', { size: footTxt(s), kind: kname(K, s) }) + (needsH(K, s) ? T('piece.h', { h: hTxt(s[1]) }) : ''); }
  // "2x4 light stone brick"
  function pieceNameC(k, s, c) { var K = kind(k); if (K && K.colorable === false) return pieceName(k, s); return T('piece.nameC', { size: footTxt(s), colour: colName(c), kind: kname(K, s) + (needsH(K, s) ? T('piece.h', { h: hTxt(s[1]) }) : '') }); }
  function art(s, k) { if (k && /s$/.test(kname(kind(k)))) return 'the '; return /^(8|11|18|80)/.test(String(s)) ? 'an ' : 'a '; }   // "the 2x3 stairs"
  function defaultSizeIdx(K) {
    var ss = sizesOf(K), best = 0, bd = 1e9;
    ss.forEach(function (s, i) { var d = Math.abs(s[0] * s[2] - 8) + Math.abs(s[0] - s[2]) * 0.1 + (s[1] !== ss[0][1] ? 0.5 : 0); if (d < bd) { bd = d; best = i; } });
    return best;
  }
  function curKind() { return kind(sel.k); }
  function curBase() { var K = curKind(); var ss = sizesOf(K); return ss[clamp(sel.si, 0, ss.length - 1)]; }
  function curRot() { var n = rotN(curKind()); return ((sel.r % n) + n) % n; }
  function curFlip() { var K = curKind(); return K && K.flip ? (sel.u ? 1 : 0) : 0; }
  function curColor() { var K = curKind(); return K && K.colorable === false ? 0 : sel.c; }
  function curSize() { return orient(curBase(), curRot(), sel.k); }
  function heldPiece(x, y, z) { var s = curSize(); return { k: sel.k, x: x, y: y, z: z, sx: s[0], sy: s[1], sz: s[2], r: curRot(), u: curFlip(), c: curColor() }; }
  function inVolume(p) { return p.x >= 0 && p.y >= 0 && p.z >= 0 && p.x + p.sx <= PW && p.y + p.sy <= GY && p.z + p.sz <= PD; }

  // ================================================================ core access (every call guarded: the page must never crash)
  function cellsOf(p) {
    var out = [];
    try {
      var c = C.pieceCells(p);
      if (c && c.length) {
        for (var i = 0; i < c.length; i++) { var q = c[i]; out.push(Array.isArray(q) ? { x: q[0], y: q[1], z: q[2] } : q); }
        return out;
      }
    } catch (e) {}
    for (var x = p.x; x < p.x + p.sx; x++) for (var y = p.y; y < p.y + p.sy; y++) for (var z = p.z; z < p.z + p.sz; z++) out.push({ x: x, y: y, z: z });
    return out;
  }
  function fits(g) {
    if (!g || !inVolume(g)) return false;
    try { return !!C.canPlace(sub.pieces, g, building); } catch (e) { return false; }
  }
  function samePiece(a, b) {
    if (!a || !b) return false;
    if (has(C, 'samePiece')) { try { return !!C.samePiece(a, b); } catch (e) {} }
    return a.k === b.k && a.x === b.x && a.y === b.y && a.z === b.z && a.sx === b.sx && a.sy === b.sy && a.sz === b.sz && (a.r | 0) === (b.r | 0) && (a.u | 0) === (b.u | 0);
  }
  var occCache = null, occVer = -1;
  function getOcc() {
    if (occCache && occVer === buildVer) return occCache;
    try { occCache = C.occupancy(sub.pieces); } catch (e) { occCache = null; }
    if (!occCache) {
      occCache = new Int32Array(GX * GY * GZ); occCache.fill(-1);
      sub.pieces.forEach(function (p, i) { cellsOf(p).forEach(function (c) { if (c.x >= 0 && c.y >= 0 && c.z >= 0 && c.x < GX && c.y < GY && c.z < GZ) occCache[c.x + GX * (c.y + GY * c.z)] = i; }); });
    }
    occVer = buildVer;
    return occCache;
  }
  function occAt(x, y, z) {
    if (x < 0 || y < 0 || z < 0 || x >= GX || y >= GY || z >= GZ) return -1;
    var v = getOcc()[x + GX * (y + GY * z)];
    v = occOff ? v - 1 : v;
    return v >= 0 ? v : -1;
  }
  function detectOcc() {
    try {
      var K = kindIds()[0], s = orient(sizesOf(kind(K))[0], 0);
      var o = C.occupancy([{ k: K, x: 0, y: 0, z: 0, sx: s[0], sy: s[1], sz: s[2], r: 0, u: 0, c: 0 }]);
      occOff = (o && o[0] === 1 && o[o.length - 1] === 0) ? 1 : 0;
    } catch (e) { occOff = 0; }
  }

  // ---- steps and status
  function buildings() { return C && Array.isArray(C.BUILDINGS) ? C.BUILDINGS.filter(function (b) { return b && b.id && Array.isArray(b.pieces); }) : []; }
  function buildingById(id) { var l = buildings(); for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i]; return null; }
  // a set's plate: its own field, else the global volume (the gatehouse was designed on 48 x 48)
  function plateOf(b) {
    var w = b && b.plate && b.plate.w > 0 ? b.plate.w | 0 : (b && b.id === 'gatehouse' ? 48 : GX);
    var d = b && b.plate && b.plate.d > 0 ? b.plate.d | 0 : (b && b.id === 'gatehouse' ? 48 : GZ);
    return { w: Math.min(w, GX), d: Math.min(d, GZ) };
  }
  /* booklet pictures show the green base plate on steps whose new bricks sit directly on it */
  function plateNow() { return { w: PW, d: PD, b: building }; }
  function onPlate(m) { if (!m || !m.pieces) return false; for (var i = 0; i < m.pieces.length; i++) if (m.isNew && m.isNew[i] && m.pieces[i] && m.pieces[i].y === 0) return true; return false; }
  function stepsOf(b) {
    var out = [];
    if (b && Array.isArray(b.chapters)) b.chapters.forEach(function (ch, ci) {
      (ch.steps || []).forEach(function (s, j) { out.push({ ci: ci, j: j, ch: ch, s: s, n: out.length }); });
    });
    return out;
  }
  function loadBuilding() {
    building = buildingById(curId) || buildings()[0] || null;
    steps = stepsOf(building);
    var pl = plateOf(building); PW = pl.w; PD = pl.d;
    if (sub.step >= steps.length) sub.step = Math.max(0, steps.length - 1);
  }
  function expAt(si, i) { var S = steps[si]; return S ? building.pieces[S.s.pieces[i]] : null; }
  function overlapP(a, b) {
    if (!(a.x < b.x + b.sx && b.x < a.x + a.sx && a.y < b.y + b.sy && b.y < a.y + a.sy && a.z < b.z + b.sz && b.z < a.z + a.sz)) return false;
    var m = {}; cellsOf(a).forEach(function (c) { m[c.x + ',' + c.y + ',' + c.z] = 1; });
    return cellsOf(b).some(function (c) { return m[c.x + ',' + c.y + ',' + c.z]; });
  }
  function fallbackStatus(si, pieces) {
    var S = steps[si], res = { done: [], colour: [], missing: [], wrong: [], total: 0, ok: false };
    if (!S) return res;
    res.total = S.s.pieces.length;
    S.s.pieces.forEach(function (bi, i) {
      var e = building.pieces[bi], f = -1, cc = -1;
      pieces.forEach(function (p, j) { if (samePiece(p, e)) { if (p.c === e.c) f = j; else cc = j; } });
      if (f >= 0) res.done.push(i); else if (cc >= 0) res.colour.push({ i: i, placed: cc }); else res.missing.push(i);
    });
    pieces.forEach(function (p, j) { if (res.missing.some(function (i) { return overlapP(p, expAt(si, i)); })) res.wrong.push(j); });
    res.ok = res.done.length === res.total;
    return res;
  }
  var stCache = { ver: -1 };
  function stepSt(si) {
    if (stCache.ver !== buildVer) stCache = { ver: buildVer };
    if (stCache[si]) return stCache[si];
    var r = null;
    if (has(C, 'stepStatus')) { try { r = C.stepStatus(building, si, sub.pieces); } catch (e) { r = null; } }
    if (!r || !Array.isArray(r.done)) r = fallbackStatus(si, sub.pieces);
    r.missing = r.missing || []; r.colour = r.colour || []; r.wrong = r.wrong || [];
    if (r.total == null) r.total = steps[si] ? steps[si].s.pieces.length : 0;
    r.ok = r.done.length >= r.total;
    stCache[si] = r;
    return r;
  }
  var progCache = { ver: -1, v: null };
  function prog() {
    if (progCache.ver === buildVer && progCache.v) return progCache.v;
    var r = null;
    if (building && has(C, 'progress')) { try { r = C.progress(building, sub.pieces); } catch (e) { r = null; } }
    if (!r || r.total == null) {
      var done = 0, col = 0, total = 0, per = [], first = -1;
      steps.forEach(function (S, i) { var st = stepSt(i); done += st.done.length; col += st.colour.length; total += st.total; per.push({ done: st.done.length, total: st.total }); if (first < 0 && !st.ok) first = i; });
      r = { placed: done, total: total, match: total ? (done + 0.5 * col) / total : 0, perStep: per, firstOpenStep: first < 0 ? Math.max(0, steps.length - 1) : first };
    }
    progCache = { ver: buildVer, v: r };
    return r;
  }

  // ================================================================ sound
  function snd(name) { if (!state || !state.sound) return; try { if (BF.sound && BF.sound.play) BF.sound.play(name); } catch (e) {} }
  function soundUnlock() { try { if (BF.sound && BF.sound.unlock) BF.sound.unlock(); } catch (e) {} soundApply(); }
  function soundApply() {
    try { if (BF.sound && BF.sound.setEnabled) BF.sound.setEnabled(!!state.sound); } catch (e) {}
    [el.soundBtn, el.homeSound].forEach(function (b) { if (b) { b.setAttribute('aria-pressed', String(!!state.sound)); b.title = T(state.sound ? 'sound.on' : 'sound.off'); } });
  }

  // ================================================================ storage
  function legacyCore() { return !has(C, 'setState'); }
  // a set's sub-state inside a state object (made when missing; always well formed)
  function subOf(s, id) {
    var q = null;
    if (has(C, 'setState')) { try { q = C.setState(s, id); } catch (e) { q = null; } }
    if (!s.sets || typeof s.sets !== 'object' || Array.isArray(s.sets)) s.sets = {};
    if (!q || typeof q !== 'object') q = s.sets[id];
    if (!q || typeof q !== 'object' || Array.isArray(q)) q = {};
    s.sets[id] = q;
    if (!Array.isArray(q.pieces)) q.pieces = [];
    q.step = Math.max(0, q.step | 0); q.page = Math.max(0, q.page | 0);
    if (!q.cam || typeof q.cam !== 'object') q.cam = null;
    q.done = !!q.done;
    return q;
  }
  // whatever the core gave back, make it a version 2 state (a version 1 state keeps every brick, its step and camera in the gatehouse set)
  function toV2(s) {
    if (!(s.sets && typeof s.sets === 'object' && !Array.isArray(s.sets))) {
      var g = { step: s.step | 0, page: 0, pieces: Array.isArray(s.pieces) ? s.pieces : [], cam: s.cam || null, done: false };
      s = { v: 2, current: 'gatehouse', sets: { gatehouse: g }, seenStart: !!s.seenStart, sound: s.sound !== false, gfx: s.gfx || 'auto', day: s.day !== false,
        city: 'home' };
    }
    if (!buildingById(s.current)) s.current = buildings().length ? buildings()[0].id : 'gatehouse';
    buildings().forEach(function (b) { var q = subOf(s, b.id); q.pieces = q.pieces.filter(function (p) { return p && kind(p.k); }); });
    return s;
  }
  function load() {
    var raw = null;
    try { var t = localStorage.getItem(KEY); if (t) raw = JSON.parse(t); } catch (e) { raw = null; }
    /* keep an untouched copy of a pre-city save, once, so the old version can be restored */
    try { if (raw && raw.v !== 2 && !localStorage.getItem(KEY + '.backup')) localStorage.setItem(KEY + '.backup', t); } catch (e2) {}
    var s = null;
    if (has(C, 'sanitize')) { try { s = C.sanitize(raw); } catch (e) { s = null; } }
    if (!s && has(C, 'defaultState')) { try { s = C.defaultState(); } catch (e) { s = null; } }
    if (!s || typeof s !== 'object') s = { v: 2, current: 'gatehouse', sets: {}, seenStart: false, sound: true, gfx: 'auto', day: true, city: 'home' };
    state = toV2(s);
    // version 6: the player's language, else the browser's (an old save has no lang)
    if (I) I.setLang(state.lang === 'tr' || state.lang === 'en' ? state.lang : I.browserLang(), true);
    var u = raw && raw.ui && typeof raw.ui === 'object' ? raw.ui : {};
    ui.help = !!u.help; ui.compare = !!u.compare;
    if (BF.photo && u.photo) BF.photo.setFrame(u.photo);   // version 12: the last frame chosen in photo mode
    savedUI = { sets: u.sets && typeof u.sets === 'object' ? u.sets : {} };
    // a version 1 save kept the brick in hand and the finish page at the top: they belong to the gatehouse
    if (!u.sets && (u.sel || u.lastOri || u.finish)) savedUI.sets.gatehouse = { sel: u.sel, lastOri: u.lastOri, finish: u.finish };
    screen = u.screen === 'build' || u.screen === 'walk' ? u.screen : 'home';
    walkFrom = u.from === 'build' ? 'build' : 'home';
    if (!state.seenStart) screen = 'home';
  }
  function uiOfSet() { return { sel: { k: sel.k, si: sel.si, r: sel.r, u: sel.u, c: sel.c, none: sel.none }, lastOri: lastOri, finish: !!ui.finish }; }
  var noSave = false;   // set just before a reload that must keep what was written to storage (loading a backup)
  function saveNow() {
    clearTimeout(saveTimer); saveTimer = 0;
    if (!state || noSave) return;
    try {
      if (curId) { sub.page = curPage(); sub.done = isFinished(building, sub.pieces); savedUI.sets[curId] = uiOfSet(); }
      var o = {}; for (var k in state) o[k] = state[k];
      if (legacyCore() && state.sets.gatehouse) {   // an older core reads only the version 1 fields: keep them in step with the gatehouse
        var g = state.sets.gatehouse; o.building = 'gatehouse'; o.step = g.step; o.pieces = g.pieces; o.cam = g.cam;
      }
      o.ui = { help: ui.help, compare: ui.compare, screen: screen, from: walkFrom, sets: savedUI.sets };
      if (BF.photo && BF.photo.frame && BF.photo.frame !== 'tall') o.ui.photo = BF.photo.frame;
      localStorage.setItem(KEY, JSON.stringify(o));
    } catch (e) {}
  }
  function saveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 350); }

  // ================================================================ history
  function snapshot() { return JSON.stringify(sub.pieces); }
  function edit(fn) {
    var before = snapshot();
    fn();
    if (snapshot() === before) return false;
    undoStack.push(before); if (undoStack.length > 300) undoStack.shift();
    redoStack.length = 0;
    changed();
    return true;
  }
  function undo() {
    if (!undoStack.length) return;
    redoStack.push(snapshot()); sub.pieces = JSON.parse(undoStack.pop());
    changed(); setNote(null); snd('click');
  }
  function redo() {
    if (!redoStack.length) return;
    undoStack.push(snapshot()); sub.pieces = JSON.parse(redoStack.pop());
    changed(); setNote(null); snd('click');
  }
  function changed() {
    buildVer++;
    dirty.world = dirty.outlines = dirty.compare = dirty.hover = dirty.render = true;
    el.undoBtn.disabled = !undoStack.length; el.redoBtn.disabled = !redoStack.length;
    saveSoon(); renderGuide(); schedule(); checkHiddenSoon(); updateSlidePad();
  }

  // ================================================================ 3D setup
  function initGL() {
    if (typeof THREE === 'undefined') return false;
    try {
      var probe = document.createElement('canvas'), gx = null;
      try { gx = probe.getContext('webgl') || probe.getContext('experimental-webgl'); } catch (e2) { gx = null; }
      if (!gx) return false;
      var renderer = new THREE.WebGLRenderer({ canvas: el.gl, antialias: true });
      renderer.setClearColor(0xbfdcf0, 1);
      var scene = new THREE.Scene();
      var camera = new THREE.PerspectiveCamera(FOV, 1.6, 0.3, 600);
      gl = { renderer: renderer, scene: scene, camera: camera, w: 0, h: 0 };
      try { gl.sky = has(R, 'makeSky') ? R.makeSky(scene) : null; } catch (e) { gl.sky = null; }
      if (!gl.sky) {
        scene.background = new THREE.Color(0xbfdcf0);
        scene.add(new THREE.HemisphereLight(0xffffff, 0x667755, 0.85));
        var d = new THREE.DirectionalLight(0xffffff, 0.6); d.position.set(-20, 50, 30); scene.add(d);
      }
      try { if (gl.sky && gl.sky.setDay) gl.sky.setDay(state.day !== false, true); } catch (e) {}
      gl.groundG = new THREE.Group(); scene.add(gl.groundG);
      gl.worldG = new THREE.Group(); scene.add(gl.worldG);
      gl.outG = new THREE.Group(); scene.add(gl.outG);
      gl.cmpG = new THREE.Group(); scene.add(gl.cmpG);
      gl.ghostG = new THREE.Group(); scene.add(gl.ghostG);
      gl.rmBox = boxLines(0xd94a2c); gl.rmBox.visible = false; scene.add(gl.rmBox);
      gl.ghostCache = {}; gl.ghostKeys = [];
      gl.outCache = {};
      applyGfx();
      detectBaked();
      return true;
    } catch (e) { gl = null; return false; }
  }
  function fallbackGround() {
    var g = new THREE.Group();
    var m = new THREE.Mesh(new THREE.BoxGeometry(PW, 0.3, PD), new THREE.MeshLambertMaterial({ color: 0x4aa356 }));
    m.position.set(PW / 2, -0.15, PD / 2); g.add(m);
    return g;
  }
  // the current set's own baseplate (48 x 48 for the gatehouse, 72 x 72 for the castle)
  function setGround() {
    if (!gl) return;
    if (gl.groundKey === curId && gl.groundG.children.length) return;
    while (gl.groundG.children.length) {
      var o = gl.groundG.children[0]; gl.groundG.remove(o);
      try { o.traverse(function (n) { if (n.geometry) n.geometry.dispose(); }); } catch (e) {}
    }
    var gr = null;
    try { gr = has(R, 'makeGround') ? R.makeGround(building, { w: PW, d: PD }) : null; } catch (e) { gr = null; }
    gl.groundG.add(gr || fallbackGround());
    gl.groundKey = curId;
  }
  function boxLines(hex) {
    var geo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
    var l = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: hex, depthTest: false, transparent: true, opacity: 0.95 }));
    l.renderOrder = 50;
    var f = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity: 0.18, depthWrite: false }));
    var g = new THREE.Group(); g.add(f); g.add(l);
    return g;
  }
  function setBox(o, p, pad) {
    pad = pad || 0.04;
    o.scale.set(p.sx + 2 * pad, vy(p.sy) + 2 * pad, p.sz + 2 * pad);
    o.position.set(p.x + p.sx / 2, vy(p.y) + vy(p.sy) / 2, p.z + p.sz / 2);
    o.children.forEach(function (c) { c.position.set(0, 0, 0); });
  }
  function applyGfx() {
    try { if (has(R, 'setQuality')) R.setQuality(state.gfx || 'auto'); } catch (e) {}
    ['auto', 'low', 'high'].forEach(function (q) { var b = el['gfx' + q[0].toUpperCase() + q.slice(1)]; if (b) b.setAttribute('aria-pressed', String((state.gfx || 'auto') === q)); });
    if (!gl) return;
    var q = null; try { q = has(R, 'quality') ? R.quality() : null; } catch (e) { q = null; }
    var pr = Math.min(1.5, window.devicePixelRatio || 1, q && q.pixelRatio ? q.pixelRatio : 1.5);
    gl.renderer.setPixelRatio(pr);
    try { gl.renderer.shadowMap.enabled = !!(q && q.shadows); } catch (e) {}
    gl.w = 0; resize();
    dirty.world = true; schedule();
  }
  // does render.makePiece bake the piece's position into its geometry? (setting the object's position is right otherwise)
  function detectBaked() {
    bakedPos = false;
    if (!has(R, 'makePiece')) return;
    try {
      var K = kindIds()[0], s = orient(sizesOf(kind(K))[0], 0);
      var o = R.makePiece({ k: K, x: 9, y: 6, z: 11, sx: s[0], sy: s[1], sz: s[2], r: 0, u: 0, c: 0 }, { ghost: true });
      var b = new THREE.Box3().setFromObject(o);
      bakedPos = isFinite(b.min.x) && b.min.x > 5 && b.min.z > 7 && Math.abs(o.position.x) < 0.5 && Math.abs(o.position.z) < 0.5;   // position baked into the geometry itself
      disposeObj(o);
    } catch (e) { bakedPos = false; }
  }
  function disposeObj(o) {
    if (!o) return;
    try { if (o.userData && typeof o.userData.dispose === 'function') o.userData.dispose(); } catch (e) {}
  }
  function pieceObj(p, opts) {
    var o = null;
    if (has(R, 'makePiece')) { try { o = R.makePiece(p, opts || {}); } catch (e) { o = null; } }
    if (!o) {
      o = new THREE.Group();
      var hex = (opts && opts.bad) ? 0xd04030 : new THREE.Color(colHex(p.c)).getHex();
      var m = new THREE.Mesh(new THREE.BoxGeometry(p.sx - 0.04, vy(p.sy) - 0.02, p.sz - 0.04),
        new THREE.MeshLambertMaterial({ color: hex, transparent: !!(opts && (opts.ghost || opts.outline || opts.bad)), opacity: opts && opts.outline ? 0.3 : opts && (opts.ghost || opts.bad) ? 0.55 : 1, depthWrite: !(opts && opts.outline) }));
      m.position.set(p.sx / 2, vy(p.sy) / 2, p.sz / 2); o.add(m);
      o.userData.baked = false;
    } else o.userData.baked = bakedPos;
    return o;
  }
  function putAt(o, p) { if (o.userData.baked) o.position.set(0, 0, 0); else o.position.set(p.x, vy(p.y), p.z); }

  // ---- the world (placed bricks)
  function rebuildWorld() {
    if (!gl) return;
    if (gl.world) { try { gl.world.dispose(); } catch (e) {} gl.worldG.remove(gl.world.group); gl.world = null; }
    var h = null;
    if (has(R, 'buildWorld')) { try { h = R.buildWorld(sub.pieces, { day: state.day !== false }); } catch (e) { h = null; if (window.console) console.warn('Bricks World: buildWorld failed', e); } }
    if (!h || !h.group) {
      var g = new THREE.Group();
      sub.pieces.forEach(function (p) { var o = pieceObj(p, {}); putAt(o, p); g.add(o); });
      h = { group: g, update: function () {}, dispose: function () {} };
    }
    gl.world = h; gl.worldG.add(h.group);
  }

  // ---- outlines: the current step's missing pieces (bright), earlier steps' missing pieces (faint)
  var outlines = [];
  function outlineObj(bi, E, mode) {
    var key = bi + '|' + mode;
    if (gl.outCache[key]) return gl.outCache[key];
    var o;
    if (mode === 'xray') {
      o = outlineObj(bi, E, 'cur').clone();
      o.traverse(function (n) {
        if (!n.material) return;
        var ms = Array.isArray(n.material) ? n.material : [n.material];
        var cl = ms.map(function (m) { var c = m.clone(); c.depthTest = false; c.depthWrite = false; c.transparent = true; c.opacity = (m.opacity == null ? 1 : m.opacity) * 0.32; return c; });
        n.material = Array.isArray(n.material) ? cl : cl[0];
        n.renderOrder = 20;
      });
    } else {
      o = pieceObj(E, mode === 'dim' ? { outline: true, dim: true } : { outline: true });
      putAt(o, E);
    }
    gl.outCache[key] = o;
    return o;
  }
  // a blue frame (the tray's "in hand" colour) around each outline that the brick in hand fits
  function matchFrame(bi, E, faint) {
    var key = bi + (faint ? '|faint' : '|match');
    if (gl.outCache[key]) return gl.outCache[key];
    var g = new THREE.Group(), geo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
    (faint ? [0.1] : [0.05, 0.1, 0.15]).forEach(function (pad, n) {
      var l = faint ? new THREE.LineSegments(geo, new THREE.LineDashedMaterial({ color: 0x2a66b8, transparent: true, opacity: 0.45, depthWrite: false, dashSize: 0.3, gapSize: 0.22 }))
        : new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: n === 1 ? 0x2a66b8 : 0x5b9cf0, transparent: true, opacity: n === 1 ? 1 : 0.8, depthWrite: false }));
      if (faint) l.computeLineDistances();
      l.scale.set(E.sx + 2 * pad, vy(E.sy) + 2 * pad, E.sz + 2 * pad);
      l.renderOrder = 8; g.add(l);
    });
    g.position.set(E.x + E.sx / 2, vy(E.y) + vy(E.sy) / 2, E.z + E.sz / 2);
    gl.outCache[key] = g;
    return g;
  }
  // The owner's rule: the 3D world never shows where a brick goes. The booklet picture is the only guide.
  var SHOW_PLACES = false;
  // The owner's rule: the booklet shows no ticks or green numbers. The player judges his own work, as with a paper booklet.
  var SHOW_DONE = false;
  function rebuildOutlines() {
    outlines = [];
    if (gl) while (gl.outG.children.length) gl.outG.remove(gl.outG.children[0]);
    if (!SHOW_PLACES) return;
    if (!building || !steps.length || ui.finish) return;
    var cur = sub.step;
    for (var si = 0; si <= cur; si++) {
      var st = stepSt(si), S = steps[si];
      st.missing.forEach(function (i) {
        var bi = S.s.pieces[i], E = building.pieces[bi];
        if (!E) return;
        var isCur = si === cur, strong = isCur || ui.compare;
        var o = { E: E, bi: bi, si: si, i: i, cur: isCur, cells: cellsOf(E) };
        outlines.push(o);
        if (gl) {
          gl.outG.add(outlineObj(bi, E, strong ? 'cur' : 'dim'));
          if (isCur && !sel.none) {   // fits the brick in hand AS TURNED: blue frame; would fit once turned: a faint dashed frame
            if (fitsAsTurned(E)) gl.outG.add(matchFrame(bi, E)); else if (sameKindSize(sel.k, curBase(), E)) gl.outG.add(matchFrame(bi, E, true));
          }
          if (isCur && !has(R, 'makePiece')) gl.outG.add(outlineObj(bi, E, 'xray'));   // render.js draws its own faint edges where hidden
        }
      });
    }
  }

  // ---- Compare with the guide: amber marks on pieces that differ (steps up to the current one)
  function differing() {
    var wrong = {}, colour = {};
    if (!building) return { wrong: [], colour: [] };
    for (var si = 0; si <= Math.min(sub.step, steps.length - 1); si++) {
      var st = stepSt(si);
      st.wrong.forEach(function (j) { wrong[j] = 1; });
      st.colour.forEach(function (c) { if (c && c.placed != null) colour[c.placed] = 1; });
    }
    return { wrong: Object.keys(wrong).map(Number), colour: Object.keys(colour).map(Number) };
  }
  function rebuildCompare() {
    if (!gl) return;
    while (gl.cmpG.children.length) {
      var c = gl.cmpG.children[0]; gl.cmpG.remove(c);
      c.traverse(function (n) { if (n.geometry) n.geometry.dispose(); if (n.material) n.material.dispose(); });
    }
    if (!ui.compare) return;
    var d = differing(), all = {};
    d.wrong.concat(d.colour).forEach(function (j) { all[j] = 1; });
    // a brick that matches nothing in the booklet is marked too, wherever it stands
    if (has(C, 'differences')) { try { C.differences(building, sub.pieces).extra.forEach(function (j) { all[j] = 1; }); } catch (e) {} }
    Object.keys(all).forEach(function (j) {
      var p = sub.pieces[j]; if (!p) return;
      var b = boxLines(0xe8a020);
      b.children[0].material.opacity = 0.42;
      setBox(b, p, 0.06);
      gl.cmpG.add(b);
    });
  }

  // ---- ghost (the brick in hand, where it would go)
  function ghostObj(g, bad) {
    var key = [g.k, g.sx, g.sy, g.sz, g.r | 0, g.u | 0, g.c, bad ? 1 : 0].join('|');
    var o = gl.ghostCache[key];
    if (!o) {
      o = pieceObj({ k: g.k, x: 0, y: 0, z: 0, sx: g.sx, sy: g.sy, sz: g.sz, r: g.r, u: g.u, c: g.c }, bad ? { ghost: true, bad: true } : { ghost: true });
      o.userData.baked = false;   // made at the origin: positioned by us
      gl.ghostCache[key] = o; gl.ghostKeys.push(key);
      if (gl.ghostKeys.length > 40) { var old = gl.ghostKeys.shift(); disposeObj(gl.ghostCache[old]); delete gl.ghostCache[old]; }
    }
    return o;
  }
  function showGhost(g, bad) {
    if (!gl) return;
    while (gl.ghostG.children.length) gl.ghostG.remove(gl.ghostG.children[0]);
    if (!g) return;
    var o = ghostObj(g, bad);
    o.position.set(g.x, vy(g.y), g.z);
    gl.ghostG.add(o);
  }

  // ================================================================ camera
  function camBasis(yaw, pitch) {
    var o = new THREE.Vector3(Math.cos(pitch) * Math.cos(yaw), Math.sin(pitch), Math.cos(pitch) * Math.sin(yaw));
    var f = o.clone().negate();
    var r = new THREE.Vector3().crossVectors(f, new THREE.Vector3(0, 1, 0)).normalize();
    var u = new THREE.Vector3().crossVectors(r, f).normalize();
    return { o: o, r: r, u: u };
  }
  function fitPose(yaw, pitch, box) {
    var tx = (box[0] + box[3]) / 2, ty = (box[1] + box[4]) / 2, tz = (box[2] + box[5]) / 2;
    var B = camBasis(yaw, pitch);
    var aspect = gl && gl.camera.aspect ? gl.camera.aspect : 1.6;
    var tv = Math.tan(THREE.MathUtils.degToRad(FOV) / 2), th = tv * aspect;
    var d = 6;
    for (var i = 0; i < 8; i++) {
      var p = new THREE.Vector3(i & 1 ? box[3] : box[0], i & 2 ? box[4] : box[1], i & 4 ? box[5] : box[2]).sub(new THREE.Vector3(tx, ty, tz));
      var depth = p.dot(B.o);
      d = Math.max(d, depth + Math.abs(p.dot(B.r)) / th, depth + Math.abs(p.dot(B.u)) / tv);
    }
    return { yaw: yaw, pitch: pitch, dist: Math.min(d * 1.08, MAXD), tx: tx, ty: ty, tz: tz };
  }
  function boxOfPieces(list) {
    var b = null;
    list.forEach(function (p) {
      var y0 = vy(p.y), y1 = vy(p.y + p.sy);
      if (!b) b = [p.x, y0, p.z, p.x + p.sx, y1, p.z + p.sz];
      else { b[0] = Math.min(b[0], p.x); b[1] = Math.min(b[1], y0); b[2] = Math.min(b[2], p.z); b[3] = Math.max(b[3], p.x + p.sx); b[4] = Math.max(b[4], y1); b[5] = Math.max(b[5], p.z + p.sz); }
    });
    return b;
  }
  function wholeBox() {
    var b = boxOfPieces((building ? building.pieces : []).concat(sub.pieces));
    if (!b) { var cx = PW / 2, cz = PD / 2; return [cx - 10, 0, cz - 8, cx + 10, 4, cz + 8]; }
    return [b[0] - 1, 0, b[2] - 1, b[3] + 1, b[4] + 0.5, b[5] + 1];
  }
  function frontYaw() {
    var b = wholeBox(), cx = (b[0] + b[3]) / 2, cz = (b[2] + b[5]) / 2;
    try { if (has(C, 'spawn') && building) { var s = C.spawn(building); if (s && isFinite(s.x) && isFinite(s.z) && (Math.abs(s.x - cx) + Math.abs(s.z - cz)) > 0.5) return Math.atan2(s.z - cz, s.x - cx); } } catch (e) {}
    return Math.PI / 2;   // from the south (+Z)
  }
  function viewPose(name) {
    var b = wholeBox(), fy = frontYaw();
    switch (name) {
      case 'front': return fitPose(fy, 0.12, b);
      case 'side': return fitPose(fy + Math.PI / 2, 0.12, b);
      case 'top': return fitPose(fy, 1.5605, b);
      default: return fitPose(fy - 0.75, 0.55, b);
    }
  }
  function setViewBtns(name) {
    [['v3d', '3d'], ['vTop', 'top'], ['vFront', 'front'], ['vSide', 'side']].forEach(function (a) { el[a[0]].setAttribute('aria-pressed', String(a[1] === name)); });
  }
  function setView(name, instant) { cam.name = name; setViewBtns(name); animateTo(viewPose(name), instant); }
  function animateTo(to, instant) {
    if (instant || !gl || reduceMotion()) { cam.yaw = to.yaw; cam.pitch = to.pitch; cam.dist = to.dist; cam.tx = to.tx; cam.ty = to.ty; cam.tz = to.tz; cam.anim = null; camMoved(); }
    else {
      var dy = to.yaw - cam.yaw;
      while (dy > Math.PI) dy -= 2 * Math.PI;
      while (dy < -Math.PI) dy += 2 * Math.PI;
      to.yaw = cam.yaw + dy;
      cam.anim = { from: { yaw: cam.yaw, pitch: cam.pitch, dist: cam.dist, tx: cam.tx, ty: cam.ty, tz: cam.tz }, to: to, t0: performance.now(), dur: 650 };
    }
    hideHover(); dirty.render = true; schedule();
  }
  function stepAnim(now) {
    var a = cam.anim; if (!a) return false;
    var t = clamp((now - a.t0) / a.dur, 0, 1);
    var e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    ['yaw', 'pitch', 'dist', 'tx', 'ty', 'tz'].forEach(function (k) { cam[k] = a.from[k] + (a.to[k] - a.from[k]) * e; });
    if (t >= 1) { cam.anim = null; dirty.hover = true; camMoved(); }
    return true;
  }
  function userMoved() {
    if (cam.name) { cam.name = null; setViewBtns(null); }
    cam.anim = null; camMoved();
  }
  function camMoved() {
    camVer++;
    clearTimeout(camRestTimer);
    if (photo) return;
    camRestTimer = setTimeout(function () {
      camRestTimer = 0;
      sub.cam = { yaw: +cam.yaw.toFixed(4), pitch: +cam.pitch.toFixed(4), dist: +cam.dist.toFixed(3), tx: +cam.tx.toFixed(3), ty: +cam.ty.toFixed(3), tz: +cam.tz.toFixed(3) };
      saveSoon(); checkHidden();
    }, 260);
  }
  function applyCamera() {
    var c = gl.camera, cp = Math.cos(cam.pitch);
    c.fov = photo ? photo.fov : FOV;
    c.position.set(cam.tx + cam.dist * cp * Math.cos(cam.yaw), cam.ty + cam.dist * Math.sin(cam.pitch), cam.tz + cam.dist * cp * Math.sin(cam.yaw));
    c.up.set(0, 1, 0);
    c.lookAt(cam.tx, cam.ty, cam.tz);
    c.near = Math.max(0.2, cam.dist * 0.02); c.far = cam.dist + 500;

    c.updateProjectionMatrix();
    c.updateMatrixWorld();
  }
  function camPosOf(pose) {
    var cp = Math.cos(pose.pitch);
    return [pose.tx + pose.dist * cp * Math.cos(pose.yaw), pose.ty + pose.dist * Math.sin(pose.pitch), pose.tz + pose.dist * cp * Math.sin(pose.yaw)];
  }
  // sample points (view space) on the visible parts of a piece: its top cells and the centre of its box
  function samplesOf(p) {
    var cs = cellsOf(p), top = -1, out = [];
    cs.forEach(function (c) { if (c.y > top) top = c.y; });
    var tops = cs.filter(function (c) { return c.y === top; });
    var stride = Math.max(1, Math.ceil(tops.length / 4));
    for (var i = 0; i < tops.length; i += stride) out.push({ v: [tops[i].x + 0.5, vy(tops[i].y + 0.5), tops[i].z + 0.5], c: tops[i] });
    var mid = cs[Math.floor(cs.length / 2)];
    if (mid) out.push({ v: [mid.x + 0.5, vy(mid.y + 0.5), mid.z + 0.5], c: mid });
    return out;
  }
  // is the straight line from a camera position to a sample blocked by a placed brick?
  function blocked(from, s) {
    var o = [from[0], from[1] / LY, from[2]], d = [s.v[0] - from[0], (s.v[1] - from[1]) / LY, s.v[2] - from[2]];
    var hit = false;
    dda(o, d, 0, 1, function (x, y, z) {
      if (x === s.c.x && y === s.c.y && z === s.c.z) return true;
      if (occAt(x, y, z) >= 0) { hit = true; return true; }
      return false;
    });
    return hit;
  }
  function hiddenCountFrom(pos, list) {
    var n = 0;
    list.forEach(function (p) {
      var ss = samplesOf(p);
      if (ss.length && ss.every(function (s) { return blocked(pos, s); })) n++;
    });
    return n;
  }
  // frame the current step: its outlines in view and not behind what is built; prefer a turn close to the current one
  function frameStep(instant) {
    if (!gl) return;
    var S = steps[sub.step];
    if (!S || ui.finish) { setView('3d', instant); return; }
    var st = stepSt(sub.step);
    var focus = (st.missing.length ? st.missing : S.s.pieces.map(function (x, i) { return i; })).map(function (i) { return expAt(sub.step, i); }).filter(Boolean);
    var all = S.s.pieces.map(function (bi) { return building.pieces[bi]; }).filter(Boolean);
    var b = boxOfPieces(all.length ? all : focus);
    if (!b) { setView('3d', instant); return; }
    var cx = (b[0] + b[3]) / 2, cz = (b[2] + b[5]) / 2;
    var hx = Math.max(4.5, (b[3] - b[0]) / 2 + 1.5), hz = Math.max(4.5, (b[5] - b[2]) / 2 + 1.5);
    var box = [cx - hx, Math.max(0, b[1] - 0.5), cz - hz, cx + hx, b[4] + 1, cz + hz];
    var best = null, base = cam.yaw;
    var whole = wholeBox(), wcx = (whole[0] + whole[3]) / 2, wcz = (whole[2] + whole[5]) / 2;
    for (var k = 0; k < 8; k++) {
      var yaw = base + k * Math.PI / 4;
      [0.6, 0.9, 1.2].forEach(function (pitch) {
        var pose = fitPose(yaw, pitch, box);
        var cp = camPosOf(pose), hid = hiddenCountFrom(cp, focus), ns = 0, nb = 0;
        focus.forEach(function (E) { samplesOf(E).forEach(function (sm) { ns++; if (blocked(cp, sm)) nb++; }); });
        var dyaw = Math.abs(Math.atan2(Math.sin(yaw - base), Math.cos(yaw - base)));
        // looking from outside towards the middle of the building reads best
        var out = Math.cos(yaw - Math.atan2(cz - wcz, cx - wcx));
        // a long row of bricks reads best from the side, not end-on
        var lx = b[3] - b[0], lz = b[5] - b[2], along = lx > lz * 1.5 ? Math.abs(Math.cos(yaw)) : lz > lx * 1.5 ? Math.abs(Math.sin(yaw)) : 0;
        var score = hid * 10 + (ns ? 3 * nb / ns : 0) + along * 1.2 + dyaw * 0.5 + Math.abs(pitch - 0.6) * 1.2 - (Math.abs(cx - wcx) + Math.abs(cz - wcz) > 2 ? out * 0.6 : 0);
        if (!best || score < best.score) best = { score: score, pose: pose };
      });
    }
    cam.name = null; setViewBtns(null);
    animateTo(best.pose, instant);
  }

  // ---- hidden outlines: say so and offer "Show step"
  var hidTimer = 0;
  function checkHiddenSoon() { clearTimeout(hidTimer); hidTimer = setTimeout(checkHidden, 300); }
  function checkHidden() {
    if (!gl || !building || ui.finish || cam.anim) { hiddenOutlines = 0; renderStatus(); return; }
    var cur = outlines.filter(function (o) { return o.cur; }).map(function (o) { return o.E; });
    applyCamera();
    var p = gl.camera.position;
    var n = hiddenCountFrom([p.x, p.y, p.z], cur);
    // outlines outside the picture count as hidden too
    cur.forEach(function (E) { if (!blockedAll(E, [p.x, p.y, p.z]) && offFrame(E)) n++; });
    if (n !== hiddenOutlines) { hiddenOutlines = n; renderStatus(); }
  }
  function blockedAll(E, pos) { var ss = samplesOf(E); return ss.length && ss.every(function (s) { return blocked(pos, s); }); }
  function offFrame(p) {
    var v = new THREE.Vector3(), M = 1.0, out = 0;
    for (var c = 0; c < 8; c++) {
      v.set(c & 1 ? p.x + p.sx : p.x, vy(c & 2 ? p.y + p.sy : p.y), c & 4 ? p.z + p.sz : p.z).project(gl.camera);
      if (!(v.z < 1) || Math.abs(v.x) > M || Math.abs(v.y) > M) out++;
    }
    return out === 8;
  }

  // ================================================================ frame loop (render on demand)
  function resize() {
    if (!gl || walking || screen !== 'build') return;
    var w = el.view.clientWidth, h = el.view.clientHeight;
    if (!w || !h) return;
    if (w === gl.w && h === gl.h) return;
    gl.w = w; gl.h = h;
    gl.renderer.setSize(w, h, false);
    gl.camera.aspect = w / h;
    gl.camera.updateProjectionMatrix();
    if (cam.name && !cam.anim && !photo) setView(cam.name, true);
    dirty.render = true; frame(performance.now());
  }
  function schedule() { if (!rafId && !walking && screen === 'build') rafId = requestAnimationFrame(frame); }
  function frame(now) {
    rafId = 0;
    if (!gl || walking || screen !== 'build') return;
    now = now || performance.now();
    try {
      if (dirty.world) { dirty.world = false; rebuildWorld(); dirty.render = true; }
      if (dirty.outlines) { dirty.outlines = false; rebuildOutlines(); glowUntil = performance.now() + 3500; dirty.render = true; dirty.hover = true; }
      if (dirty.compare) { dirty.compare = false; rebuildCompare(); dirty.render = true; }
      var moving = stepAnim(now);
      if (moving) dirty.render = true;
      if (dirty.hover && !moving && !(gesture && (gesture.kind === 'orbit' || gesture.kind === 'pan' || gesture.kind === 'two'))) {
        dirty.hover = false; applyCamera(); updateHover(); dirty.render = true;
      }
      var night = photo ? photo.night : state.day === false;
      if (dirty.render || night || now < glowUntil) {
        dirty.render = false;
        applyCamera();
        try { if (gl.sky && gl.sky.update) gl.sky.update(now / 1000); } catch (e) {}
        var fg = gl.scene.fog;   // the sky's haze starts beyond the model however far the camera is (a 72 x 72 plate is seen from farther away)
        if (fg && fg.isFog && fg.near < cam.dist * 0.9) { fg.far = Math.max(fg.far, cam.dist * 0.9 + (fg.far - fg.near)); fg.near = cam.dist * 0.9; }
        try { if (gl.world && gl.world.update) gl.world.update(now / 1000, { day: !night, camera: gl.camera }); } catch (e) {}
        gl.renderer.render(gl.scene, gl.camera);
        placeLabel();
        dbg.renders++;
      }
      if (moving) schedule();
      else if (night || now < glowUntil) setTimeout(schedule, 80);   // torches flicker at night; outlines glow for a moment after a change
    } catch (e) {
      dbg.errors.push(String(e && e.message || e));
      if (window.console) console.warn('Bricks World frame', e);
    }
  }

  // ================================================================ rays and targets
  function rayAt(cx, cy) {
    var rect = el.view.getBoundingClientRect();
    var nx = ((cx - rect.left) / rect.width) * 2 - 1, ny = -((cy - rect.top) / rect.height) * 2 + 1;
    applyCamera();
    var rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2(nx, ny), gl.camera);
    return rc.ray;
  }
  // walk the grid cells along o + t d (grid space: x cells, y layers, z cells) between t0 and t1; visit(x,y,z,t,axis) returns true to stop
  function dda(o, d, tA, tB, visit) {
    var G = [GX, GY, GZ], t0 = tA, t1 = tB, ax0 = -1, a;
    for (a = 0; a < 3; a++) {
      if (Math.abs(d[a]) < 1e-12) { if (o[a] < 0 || o[a] > G[a]) return; continue; }
      var ta = (0 - o[a]) / d[a], tb = (G[a] - o[a]) / d[a];
      if (ta > tb) { var tt = ta; ta = tb; tb = tt; }
      if (ta > t0) { t0 = ta; ax0 = a; }
      if (tb < t1) t1 = tb;
    }
    if (t0 > t1) return;
    var cell = [], step = [], tMax = [], tDelta = [];
    for (a = 0; a < 3; a++) {
      cell[a] = clamp(Math.floor(o[a] + d[a] * (t0 + 1e-7)), 0, G[a] - 1);
      step[a] = d[a] > 0 ? 1 : d[a] < 0 ? -1 : 0;
      if (step[a] > 0) tMax[a] = (cell[a] + 1 - o[a]) / d[a];
      else if (step[a] < 0) tMax[a] = (cell[a] - o[a]) / d[a];
      else tMax[a] = Infinity;
      tDelta[a] = step[a] ? Math.abs(1 / d[a]) : Infinity;
    }
    var axis = ax0, t = t0;
    for (var n = 0; n < 400; n++) {
      if (visit(cell[0], cell[1], cell[2], t, axis, step)) return;
      var m = tMax[0] < tMax[1] ? (tMax[0] < tMax[2] ? 0 : 2) : (tMax[1] < tMax[2] ? 1 : 2);
      t = tMax[m];
      if (t > t1) return;
      cell[m] += step[m];
      if (cell[m] < 0 || cell[m] >= G[m]) return;
      tMax[m] += tDelta[m];
      axis = m;
    }
  }
  function gridRay(ray) { return { o: [ray.origin.x, ray.origin.y / LY, ray.origin.z], d: [ray.direction.x, ray.direction.y / LY, ray.direction.z] }; }
  // the first placed brick along the ray (or the build plate): { type:'piece'|'plate', t, idx, py, cell, n, adj, point }
  function march(ray, withPlate) {
    var gr = gridRay(ray), o = gr.o, d = gr.d, best = null;
    if (withPlate && Math.abs(d[1]) > 1e-9 && o[1] > 0) {
      var tp = -o[1] / d[1];
      if (tp > 0) {
        var px = o[0] + d[0] * tp, pz = o[2] + d[2] * tp;
        if (px >= 0 && pz >= 0 && px < PW && pz < PD) best = { type: 'plate', t: tp, idx: -1, cell: null, n: [0, 1, 0], adj: [Math.floor(px), 0, Math.floor(pz)], point: [px, 0, pz] };
      }
    }
    dda(o, d, 0, Infinity, function (x, y, z, t, axis, step) {
      if (best && t > best.t + 1e-6) return true;
      var idx = occAt(x, y, z);
      if (idx >= 0 && axis >= 0) {
        var nn = [0, 0, 0]; nn[axis] = -step[axis];
        var p = sub.pieces[idx];
        best = { type: 'piece', t: t, idx: idx, py: p ? p.y : y, cell: [x, y, z], n: nn, adj: [x + nn[0], y + nn[1], z + nn[2]], point: [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t] };
        return true;
      }
      return false;
    });
    return best;
  }
  // a raised brick whose edge the ray passes close to: place beside it at its height instead of dropping to the plate far below
  function edgeSnap(ray) {
    var gr = gridRay(ray), o = gr.o, d = gr.d, ps = sub.pieces, best = null;
    if (Math.abs(d[1]) < 1e-9) return null;
    for (var i = 0; i < ps.length; i++) {
      var p = ps[i]; if (!p || p.y <= 0) continue;
      var yc = p.y + p.sy / 2, t = (yc - o[1]) / d[1];
      if (!(t > 0)) continue;
      var px = o[0] + d[0] * t, pz = o[2] + d[2] * t;
      var dx = Math.max(p.x - px, 0, px - (p.x + p.sx)), dz = Math.max(p.z - pz, 0, pz - (p.z + p.sz));
      var dist = Math.max(dx, dz);
      if (dist <= 0 || dist > 0.9) continue;
      var n = [0, 0, 0], ax = dx >= dz ? 0 : 2;
      if (ax === 0) n[0] = px < p.x ? -1 : 1; else n[2] = pz < p.z ? -1 : 1;
      var ec = [clamp(Math.floor(px), p.x, p.x + p.sx - 1), p.y, clamp(Math.floor(pz), p.z, p.z + p.sz - 1)];
      var adj = [ec[0] + n[0], p.y, ec[2] + n[2]];
      if (adj[0] < 0 || adj[2] < 0 || adj[0] >= PW || adj[2] >= PD) continue;
      if (occAt(adj[0], adj[1], adj[2]) >= 0) continue;
      var score = dist + t * 1e-4;
      if (!best || score < best.score) best = { score: score, T: { type: 'piece', snap: true, t: t, idx: i, py: p.y, cell: ec, n: n, adj: adj, point: [px, yc, pz] } };
    }
    return best ? best.T : null;
  }
  // height of a piece put against a SIDE face: whole-brick pieces line up with the brick rows of the brick they touch
  function sideY(T, sy) {
    var y = T.adj[1];
    if (sy % BS === 0) { var base = T.py != null ? T.py : y; y = base + BS * Math.floor((y - base) / BS); }
    return y;
  }
  // free placement (away from outlines): the ghost touches the hovered face and grows away from it, centred on the pointer;
  // when it collides it slides (in the plane of that face) by the smallest shift that fits while still covering the pointed cell
  // Arrow keys slide the brick in hand one stud at a time from where the pointer put it, so a brick can bridge a gap
  // (an arch over the gate, a roof plate over a room) where there is nothing under its middle to point at.
  var nudge = { x: 0, z: 0, key: '' };
  function resetNudge() { nudge.x = nudge.z = 0; nudge.key = ''; }
  function slideDir(sx, sz) {   // sx: screen right (+1) / left (-1); sz: away from the camera (+1) / toward it (-1) -> one stud in x/z
    var fx = -Math.cos(cam.yaw), fz = -Math.sin(cam.yaw), dx, dz;
    if (Math.abs(fx) >= Math.abs(fz)) { dx = Math.sign(fx) * sz; dz = Math.sign(fx) * sx; }
    else { dz = Math.sign(fz) * sz; dx = -Math.sign(fz) * sx; }
    return [dx, dz];
  }
  function nudgeBy(sx, sz) {
    var d = slideDir(sx, sz);
    nudge.x += d[0]; nudge.z += d[1];
    dirty.hover = true; schedule();
  }
  // touch has no arrow keys and no hovering ghost: four small arrows slide the brick just placed one stud (an undoable edit)
  var lastPlaced = '';
  function lastIdx() { var i = sub.pieces.length - 1; return lastPlaced && i >= 0 && JSON.stringify(sub.pieces[i]) === lastPlaced ? i : -1; }
  function updateSlidePad() {
    if (!el.slidePad) return;
    el.slidePad.hidden = !(pointer.type === 'touch' && screen === 'build' && !walking && !sel.none && ui.tool === 'place' && lastIdx() >= 0);
  }
  function slideLast(sx, sz) {
    var i = lastIdx(); if (i < 0) { updateSlidePad(); return; }
    var p = sub.pieces[i], d = slideDir(sx, sz), q = clone(p), ok = false;
    q.x += d[0]; q.z += d[1];
    if (inVolume(q)) { try { ok = !!C.canPlace(sub.pieces.slice(0, i), q, building); } catch (e) { ok = false; } }
    if (!ok) { snd('error'); setNote(L('note.noRoom'), 'info'); return; }
    edit(function () { sub.pieces[i] = q; });
    lastPlaced = JSON.stringify(q); setNote(null); snd('place');
    updateSlidePad();
  }
  // Like a real brick settling onto studs: among the positions where the brick still sits on the pointed stud, take the one
  // that rests on the most studs (an arch lands on both gate posts, a roof plate on all its walls); ties go to the position
  // most centred on the pointer. This uses only what is already built, never the booklet.
  function restBest(s, mn, adj) {
    var y = mn[1], c0 = heldPiece(mn[0], y, mn[2]), cells = cellsOf(c0), foot = [], i;
    for (i = 0; i < cells.length; i++) if (cells[i].y === y) foot.push([cells[i].x - mn[0], cells[i].z - mn[2]]);
    if (!foot.length) return null;
    var best = null, bs = -1, bd = 1e9;
    for (var x = adj[0] - s[0] + 1; x <= adj[0]; x++) for (var z = adj[2] - s[2] + 1; z <= adj[2]; z++) {
      if (x < 0 || z < 0 || x + s[0] > PW || z + s[2] > PD) continue;
      var on = false, sup = 0;
      for (i = 0; i < foot.length; i++) {
        var fx = x + foot[i][0], fz = z + foot[i][1];
        if (fx === adj[0] && fz === adj[2]) on = true;
        if (y === 0 || occAt(fx, y - 1, fz) >= 0) sup++;
      }
      if (!on) continue;
      var d = Math.abs(x - mn[0]) + Math.abs(z - mn[2]);
      if (sup > bs || (sup === bs && d < bd)) { var g = heldPiece(x, y, z); if (fits(g)) { best = g; bs = sup; bd = d; } }
    }
    return best;
  }
  function freeGhost(T) {
    var s = curSize(), G = [PW, GY, PD], mn = [], a;
    var side = !T.n[1];
    var nk = T.adj.join(',') + '|' + T.n.join(',');
    if (nudge.key !== nk) { nudge.x = nudge.z = 0; nudge.key = nk; }
    for (a = 0; a < 3; a++) {
      if (T.n[a] > 0) mn[a] = T.adj[a];
      else if (T.n[a] < 0) mn[a] = T.adj[a] - s[a] + 1;
      else if (a === 1) mn[a] = sideY(T, s[1]);
      else mn[a] = T.adj[a] - Math.floor((s[a] - 1) / 2);
      mn[a] = clamp(mn[a], 0, G[a] - s[a]);
    }
    if (T.n[1] > 0 && !T.snap) {
      var best = restBest(s, mn, T.adj);
      if (best && !nudge.x && !nudge.z) return best;
      if (best) { mn[0] = best.x; mn[2] = best.z; }   // the arrow keys slide on from where the brick settled, one stud per press
    }
    if (nudge.x || nudge.z) {   // slid by hand: exactly there, no automatic sliding
      mn[0] = clamp(mn[0] + nudge.x, 0, G[0] - s[0]); mn[2] = clamp(mn[2] + nudge.z, 0, G[2] - s[2]);
      return heldPiece(mn[0], mn[1], mn[2]);
    }
    var g = heldPiece(mn[0], mn[1], mn[2]);
    if (T.snap) {   // beside a raised brick: stay within its span along the edge
      var p = sub.pieces[T.idx];
      if (p) { var bk = T.n[0] ? 'z' : 'x', bs = T.n[0] ? 'sz' : 'sx'; if (g[bs] <= p[bs]) g[bk] = clamp(g[bk], p[bk], p[bk] + p[bs] - g[bs]); g.y = p.y; }
    }
    if (fits(g)) return g;
    var cand = [], keys = ['x', 'y', 'z'], base = [g.x, g.y, g.z], lo = [], hi = [];
    for (a = 0; a < 3; a++) {
      if (T.n[a] || (a === 1 && side)) { lo[a] = hi[a] = base[a]; continue; }
      lo[a] = Math.max(0, T.adj[a] - s[a]); hi[a] = Math.min(G[a] - s[a], T.adj[a] + 1);
    }
    for (var x = lo[0]; x <= hi[0]; x++) for (var y = lo[1]; y <= hi[1]; y++) for (var z = lo[2]; z <= hi[2]; z++) {
      var pos = [x, y, z], beside = 0;
      for (a = 0; a < 3; a++) if (lo[a] !== hi[a] && (T.adj[a] < pos[a] || T.adj[a] >= pos[a] + s[a])) beside++;
      if (beside > 1) continue;
      cand.push([Math.abs(x - base[0]) + Math.abs(y - base[1]) + Math.abs(z - base[2]) + beside * 100, x, y, z]);
    }
    cand.sort(function (p, q) { return p[0] - q[0]; });
    for (var i = 0; i < cand.length; i++) {
      var t = clone(g); t[keys[0]] = cand[i][1]; t[keys[1]] = cand[i][2]; t[keys[2]] = cand[i][3];
      if (fits(t)) return t;
    }
    return g;   // nothing fits: shown as "no room"
  }

  // ---- outlines as targets
  function slab(o, d, b) {   // ray (view space) vs box [x0,y0,z0,x1,y1,z1] -> entry t or -1
    var t0 = 0, t1 = Infinity;
    for (var a = 0; a < 3; a++) {
      if (Math.abs(d[a]) < 1e-12) { if (o[a] < b[a] || o[a] > b[a + 3]) return -1; continue; }
      var ta = (b[a] - o[a]) / d[a], tb = (b[a + 3] - o[a]) / d[a];
      if (ta > tb) { var tt = ta; ta = tb; tb = tt; }
      if (ta > t0) t0 = ta; if (tb < t1) t1 = tb;
      if (t0 > t1) return -1;
    }
    return t0;
  }
  function outlineRayT(ray, o) {
    var or = [ray.origin.x, ray.origin.y, ray.origin.z], d = [ray.direction.x, ray.direction.y, ray.direction.z];
    var E = o.E;
    if (slab(or, d, [E.x, vy(E.y), E.z, E.x + E.sx, vy(E.y + E.sy), E.z + E.sz]) < 0) return -1;
    var best = -1;
    for (var i = 0; i < o.cells.length; i++) {
      var c = o.cells[i], t = slab(or, d, [c.x, vy(c.y), c.z, c.x + 1, vy(c.y + 1), c.z + 1]);
      if (t >= 0 && (best < 0 || t < best)) best = t;
    }
    return best;
  }
  // screen distance (px) from the pointer to the outline's projected box (0 inside); Infinity when behind the camera
  function hull(pts) {
    pts = pts.slice().sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
    function cross(o, a, b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }
    var lo = [], up = [], i;
    for (i = 0; i < pts.length; i++) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], pts[i]) <= 0) lo.pop(); lo.push(pts[i]); }
    for (i = pts.length - 1; i >= 0; i--) { while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], pts[i]) <= 0) up.pop(); up.push(pts[i]); }
    up.pop(); lo.pop();
    return lo.concat(up);
  }
  function screenDist(E, sx, sy) {
    var rect = el.view.getBoundingClientRect(), v = new THREE.Vector3(), pts = [];
    for (var c = 0; c < 8; c++) {
      v.set(c & 1 ? E.x + E.sx : E.x, vy(c & 2 ? E.y + E.sy : E.y), c & 4 ? E.z + E.sz : E.z).project(gl.camera);
      if (!(v.z < 1) || v.z < -1) return Infinity;
      pts.push([rect.left + (v.x + 1) / 2 * rect.width, rect.top + (1 - v.y) / 2 * rect.height]);
    }
    var h = hull(pts);
    if (h.length < 3) return Infinity;
    var inside = true, best = Infinity;
    for (var i = 0; i < h.length; i++) {
      var a = h[i], b = h[(i + 1) % h.length];
      var cr = (b[0] - a[0]) * (sy - a[1]) - (b[1] - a[1]) * (sx - a[0]);
      if (cr < 0) inside = false;
      var ux = b[0] - a[0], uy = b[1] - a[1], L = ux * ux + uy * uy || 1;
      var t = clamp(((sx - a[0]) * ux + (sy - a[1]) * uy) / L, 0, 1);
      best = Math.min(best, Math.hypot(sx - (a[0] + ux * t), sy - (a[1] + uy * t)));
    }
    return inside ? 0 : best;
  }
  // the brick in hand, exactly as the player turned it, fills this outline (never turned for the player)
  function fitsAsTurned(E) {
    if (sel.none) return false;
    var g = heldPiece(E.x, E.y, E.z);
    return g.sx === E.sx && g.sy === E.sy && g.sz === E.sz && samePiece(g, E);
  }
  function outlineGhost(E) {
    if (!fitsAsTurned(E)) return null;
    return { g: heldPiece(E.x, E.y, E.z), exact: true };
  }
  var NEAR_PX = 22;
  function targetAt(cx, cy) {
    var ray = rayAt(cx, cy);
    var hit = march(ray, true);
    var tOcc = hit && hit.type === 'piece' ? hit.t : Infinity;
    var near = pointer.type === 'touch' ? 30 : NEAR_PX;
    // 1. an outline right under the pointer (in front of any brick), current step first
    var direct = null, directDim = null;
    outlines.forEach(function (o) {
      var t = outlineRayT(ray, o);
      if (t < 0 || t > tOcc + 0.02) return;
      if (o.cur) { if (!direct || t < direct.t) direct = { o: o, t: t }; }
      else if (!directDim || t < directDim.t) directDim = { o: o, t: t };
    });
    // outlines stacked on each other (a pillar, a roof plate under its cone): the pointer meets the top one first,
    // but the brick goes on the lowest one still open, so nothing is ever placed before what it rests on
    if (direct) {
      var low = direct.o;
      outlines.forEach(function (o) {
        if (!o.cur || o === low) return;
        var A = o.E, B = direct.o.E;
        if (A.y < low.E.y && A.x < B.x + B.sx && B.x < A.x + A.sx && A.z < B.z + B.sz && B.z < A.z + A.sz) low = o;
      });
      if (low !== direct.o) direct = { o: low, t: direct.t };
    }
    var cands = [];
    if (direct) cands.push({ o: direct.o, direct: true });
    // 2. the nearest current outline within a few pixels (when it is not hidden behind bricks)
    var nearList = [];
    outlines.forEach(function (o) {
      if (!o.cur || (direct && o === direct.o)) return;
      var dpx = screenDist(o.E, cx, cy);
      if (dpx <= near) nearList.push({ o: o, d: dpx });
    });
    if (nearList.length) {
      applyCamera();
      var p = gl.camera.position, pos = [p.x, p.y, p.z];
      nearList.sort(function (a, b) { return a.d - b.d; });
      nearList.forEach(function (n) { if (!blockedAll(n.o.E, pos)) cands.push({ o: n.o, direct: false }); });
    }
    if (directDim) cands.push({ o: directDim.o, direct: true });
    if (sel.none) return null;
    // only an outline the brick in hand fills exactly, as it is turned now, catches the ghost
    for (var i = 0; i < cands.length; i++) {
      var c = cands[i], og = outlineGhost(c.o.E);
      if (!og) continue;
      if (fits(og.g)) return { mode: 'outline', o: c.o, g: og.g, exact: true, bad: false };
      if (c.direct && c.o.cur) return { mode: 'outline', o: c.o, g: og.g, exact: true, bad: true };
    }
    // 3. away from outlines (or on an outline the brick does not fill as turned): the face under the pointer, as in a normal brick editor
    var T = hit;
    if (!T || T.type === 'plate') { var E2 = edgeSnap(ray); if (E2) T = E2; }
    var over = direct && direct.o.cur ? direct.o : null;
    var turnIt = !!(over && sameKindSize(sel.k, curBase(), over.E));
    if (!T) return null;
    var g = freeGhost(T);
    return { mode: 'free', T: T, g: g, bad: !fits(g), over: over, turnIt: turnIt };
  }
  function pieceUnder(cx, cy) {
    var h = march(rayAt(cx, cy), false);
    return h && h.type === 'piece' ? h.idx : -1;
  }

  // ---- hover display
  function hideHover() {
    hover = null;
    if (hoverNote) { hoverNote = null; renderStatus(); }
    if (!gl) return;
    showGhost(null); gl.rmBox.visible = false; el.view.classList.remove('onpiece');
    setLabel(null);
    dirty.render = true; schedule();
  }
  function updateHover() {
    if (!gl) return;
    if (photo) { if (hover || gl.ghostG.children.length || gl.rmBox.visible) hideHover(); return; }
    if (!pointer.inside || walking || (gesture && gesture.kind !== 'press')) { if (!(gesture && gesture.kind === 'press')) hideHover(); return; }
    var erasing = ui.tool === 'erase' || pointer.alt;
    if (erasing) {
      var idx = pieceUnder(pointer.x, pointer.y);
      showGhost(null);
      if (idx >= 0) {
        var p = sub.pieces[idx];
        hover = { mode: pointer.alt ? 'pick' : 'erase', idx: idx };
        setBox(gl.rmBox, p, 0.05); gl.rmBox.visible = true;
        var col = pointer.alt ? 0x2a66b8 : 0xd94a2c;
        gl.rmBox.children.forEach(function (c) { c.material.color.setHex(col); });
        el.view.classList.add('onpiece');
        setLabel({ p: p, text: T(pointer.alt ? 'lbl.take' : 'lbl.remove', { name: pieceName(p.k, baseOf(p)) }), sub: pointer.alt ? T('lbl.left', { n: leftOf(partKeyOf(p)) }) : colName(p.c), cls: pointer.alt ? '' : 'rm' });
      } else { hover = null; gl.rmBox.visible = false; el.view.classList.remove('onpiece'); setLabel(null); }
      dirty.render = true;
      return;
    }
    gl.rmBox.visible = false; el.view.classList.remove('onpiece');
    var H = targetAt(pointer.x, pointer.y);
    hover = H;
    var hn = H && H.turnIt ? { text: L('lbl.turnIt'), key: 'turnIt', cls: 'warn', step: sub.step, part: null } : null;
    if ((hn ? hn.key : '') !== (hoverNote ? hoverNote.key : '')) { hoverNote = hn; renderStatus(); }
    if (!H) { showGhost(null); setLabel(null); return; }
    showGhost(H.g, H.bad);
    dbg.lastGhost = H.g ? clone(H.g) : null;
    if (H.mode === 'outline') {
      var E = H.o.E, need = T('lbl.needs', { name: pieceName(E.k, baseOf(E)) }), subT = colName(E.c), cls = '';
      if (H.bad) { subT = H.exact ? T('lbl.inWay') : T('lbl.noFit', { name: pieceName(sel.k, curBase()) }); cls = 'warn'; }
      else if (!H.exact) { subT = T('lbl.youHave', { art: art(footTxt(curBase()), sel.k), name: pieceName(sel.k, curBase()) }); cls = 'warn'; }
      else if (curColor() !== E.c) { subT = T('lbl.inColour', { colour: colName(E.c), mine: colName(curColor()) }); cls = 'warn'; }
      setLabel({ p: E, text: need, sub: subT, cls: cls });
    } else if (H.over) {
      var E2 = H.over.E;
      setLabel({ p: E2, text: T('lbl.needs', { name: pieceName(E2.k, baseOf(E2)) }), sub: H.turnIt ? T('lbl.turnIt') : colName(E2.c), cls: 'warn' });
    } else if (H.bad) {
      setLabel({ p: H.g, text: T('lbl.noRoom'), sub: '', cls: 'warn' });
    } else setLabel(null);
  }
  // one HTML label pinned above a piece, kept inside the view
  var labelReq = null;
  function setLabel(req) { labelReq = req; placeLabel(); }
  function placeLabel() {
    var L = el.vlabel;
    if (!labelReq || !gl || !gl.w) { L.hidden = true; return; }
    var p = labelReq.p;
    var v = new THREE.Vector3(p.x + p.sx / 2, vy(p.y + p.sy) + 0.25, p.z + p.sz / 2).project(gl.camera);
    if (!(v.z < 1)) { L.hidden = true; return; }
    L.className = 'vlabel' + (labelReq.cls ? ' ' + labelReq.cls : '');
    L.textContent = labelReq.text;
    if (labelReq.sub) { var s = mk('small', null, labelReq.sub); L.appendChild(s); }
    L.hidden = false;
    var w = L.offsetWidth, h = L.offsetHeight;
    var x = (v.x + 1) / 2 * gl.w, y = (1 - v.y) / 2 * gl.h - 8;
    x = clamp(x, w / 2 + 6, gl.w - w / 2 - 6); y = clamp(y, h + 44, gl.h - 6);
    L.style.left = x + 'px'; L.style.top = y + 'px';
  }

  // ================================================================ actions
  function findExpected(g) {
    if (!building) return null;
    var order = [sub.step];
    for (var i = 0; i < steps.length; i++) if (i !== sub.step) order.push(i);
    for (var k = 0; k < order.length; k++) {
      var S = steps[order[k]];
      for (var j = 0; j < S.s.pieces.length; j++) { var E = building.pieces[S.s.pieces[j]]; if (E && samePiece(E, g)) return { si: order[k], i: j, E: E }; }
    }
    return null;
  }
  // a missing expected piece that g sits on (current step first, then earlier, then later steps)
  function overlappedExpected(g, prefer) {
    if (prefer && overlapP(prefer, g)) return prefer;
    if (!building) return null;
    var order = [sub.step];
    for (var i = sub.step - 1; i >= 0; i--) order.push(i);
    for (i = sub.step + 1; i < steps.length; i++) order.push(i);
    for (var k = 0; k < order.length; k++) {
      var S = steps[order[k]];
      for (var j = 0; j < S.s.pieces.length; j++) { var E = building.pieces[S.s.pieces[j]]; if (E && !samePiece(E, g) && overlapP(E, g)) return E; }
    }
    return null;
  }
  // the amber note: short, with a picture of the brick the spot needs
  function diffText(E, g) {
    var eb = baseOf(E), gb = baseOf(g);
    if (!sameKindSize(g.k, gb, E)) return T('diff.needs', { name: pieceNameC(E.k, eb, E.c) });
    if (!sameBox(boxOf(g), boxOf(E)) || (g.r | 0) !== (E.r | 0) || (g.u | 0) !== (E.u | 0)) {
      if (!sameBox(boxOf(g), boxOf(E)) || kind(E.k).rot === 4 || (g.u | 0) !== (E.u | 0)) return T('diff.turned');
    }
    if (g.x !== E.x || g.y !== E.y || g.z !== E.z) return T('diff.off');
    if (g.c !== E.c) return T('diff.colour', { colour: colName(E.c) });
    return '';
  }
  function placeFromHover(H) {
    if (sel.none) { snd('error'); setNote(L('note.takeFirst'), 'info'); return false; }
    if (!H || !H.g) return false;
    if (leftOf(selKey()) <= 0) { snd('error'); noneLeft(selKey()); return false; }
    var g = clone(H.g);
    if (H.bad || !fits(g)) {
      snd('error');
      if (H.mode === 'outline') setNote(L('note.outlineBlocked'), 'warn', H.o.E);
      else setNote(L('note.noRoom'), 'warn');
      return false;
    }
    var stepWasOk = stepSt(sub.step).ok;
    edit(function () { sub.pieces.push({ k: g.k, x: g.x, y: g.y, z: g.z, sx: g.sx, sy: g.sy, sz: g.sz, r: g.r | 0, u: g.u | 0, c: g.c | 0 }); });
    dbg.places++; resetNudge();
    lastPlaced = JSON.stringify(sub.pieces[sub.pieces.length - 1]); updateSlidePad();
    var m = findExpected(g), st = stepSt(sub.step);
    if (m && m.E.c === g.c) {
      setNote(null);
      if (SHOW_DONE && m.si === sub.step && st.ok && !stepWasOk) { snd('done'); flashStep(sub.step); }
      else snd('place');
    } else if (!SHOW_PLACES) {
      snd('place'); setNote(null);          // no hints about where a brick belongs
    } else if (m) {
      snd('place'); setNote(function () { return diffText(m.E, g); }, 'warn', m.E);
    } else {
      var E = overlappedExpected(g, H.mode === 'outline' ? H.o.E : (H.over ? H.over.E : null));
      snd('place');
      if (E) setNote(function () { return diffText(E, g); }, 'warn', E);
      else setNote(null);
    }
    if (leftOf(selKey()) <= 0) pulse(el.handCount);
    return true;
  }
  function eraseIdx(i) {
    var p = sub.pieces[i]; if (!p) return;
    edit(function () { sub.pieces.splice(i, 1); });
    snd('erase');
    setNote(null);
    var t = tileOf(partKeyOf(p)); if (t) pulse(t, true);
  }
  // Alt+click a placed piece: one more of that part from the box (its orientation is the one last used for that part, never copied)
  function pickFrom(p) {
    if (!p || !kind(p.k)) return;
    var key = partKeyOf(p);
    if (!invByKey[key]) { snd('error'); setNote(L('note.notInBox'), 'info'); return; }
    if (leftOf(key) <= 0) { snd('error'); noneLeft(key); return; }
    selectTile(key);
  }
  function setTool(t) {
    ui.tool = t;
    el.eraseBtn.setAttribute('aria-pressed', String(t === 'erase'));
    el.view.classList.toggle('erasing', t === 'erase');
    dirty.hover = true; schedule(); renderStatus(); updateSlidePad();
  }

  // ================================================================ the brick box
  var inv = [], invByKey = {}, remCache = { ver: -1, v: null };
  function partKeyOf(p) {
    if (!p) return '';
    if (has(C, 'partKey')) { try { return C.partKey(p); } catch (e) {} }
    var b = baseOf(p), K = kind(p.k); return p.k + ':' + b.join('x') + ':' + (K && K.colorable === false ? 0 : p.c | 0);
  }
  function loadInventory() {
    inv = []; invByKey = {};
    if (!building) return;
    if (has(C, 'inventory')) { try { inv = C.inventory(building) || []; } catch (e) { inv = []; } }
    inv.forEach(function (e) { invByKey[e.key] = e; });
  }
  function remaining() {
    if (remCache.ver === buildVer && remCache.v) return remCache.v;
    var r = null;
    if (has(C, 'remaining')) { try { r = C.remaining(building, sub.pieces); } catch (e) { r = null; } }
    if (!r) { r = {}; inv.forEach(function (e) { r[e.key] = e.count; }); sub.pieces.forEach(function (p) { var k = partKeyOf(p); if (r.hasOwnProperty(k)) r[k]--; }); }
    remCache = { ver: buildVer, v: r };
    return r;
  }
  function leftOf(key) { var r = remaining(); return r.hasOwnProperty(key) ? Math.max(0, r[key]) : 0; }
  function selKey() { return sel.none ? '' : partKeyOf(heldPiece(0, 0, 0)); }
  function tileOf(key) { return key ? el.box.querySelector('.tile[data-key="' + key + '"]') : null; }
  function entryName(e) { return pieceNameC(e.k, [e.sx, e.sy, e.sz], e.c); }
  function noneLeft(key) {
    var e = invByKey[key]; if (!e) return;
    setNote(function () { return TN('note.noneLeft', e.count); }, 'info', { k: e.k, sx: e.sx, sy: e.sy, sz: e.sz, r: 0, u: 0, c: e.c });
    pulse(el.compareBtn);
  }
  function makeTile(e) {
    var b = mk('button', 'tile'); b.type = 'button'; b.dataset.key = e.key;
    b.title = entryName(e);
    var cv = mk('canvas'); sizeCanvas(cv, 58, 27); b.appendChild(cv);
    b.appendChild(mk('span', 'dim num', footTxt([e.sx, e.sy, e.sz]).replace('x', '\u00d7')));
    var n = mk('b', 'cnt num', e.count + 'x'); b.appendChild(n);
    b.addEventListener('click', function () { tileClick(e.key); });
    icon(cv, e.k, colHex(e.c), [e.sx, e.sy, e.sz], 0, 0);
    return b;
  }
  var BIG_BOX = 40;   // above this many tiles the box is laid out as a sorted tray: a block per kind, a row per colour, a column per size
  function renderBox() {
    var box = el.box; box.innerHTML = ''; box.scrollLeft = 0;
    var big = inv.length > BIG_BOX;
    el.tray.classList.toggle('big', big);
    if (el.boxNav) { el.boxNav.innerHTML = ''; el.boxNav.hidden = !big; }
    if (big) renderBigBox();
    else {
      var groups = Array.isArray(C.GROUPS) ? C.GROUPS : [], cur = null, grid = null;
      inv.forEach(function (e) {
        var K = kind(e.k), g = K ? K.group : '';
        if (groups.indexOf(g) >= 2) g = groups.slice(2).join(', ');   // the few roof, gate and detail parts share one block
        if (g !== cur) {
          cur = g;
          var wrap = mk('div', 'bgroup'); wrap.title = groups.indexOf(g) >= 0 ? groupName(g) : groups.slice(2).map(groupName).join(', '); wrap.dataset.g = groups.indexOf(g);
          grid = mk('div', 'bgrid'); wrap.appendChild(grid); box.appendChild(wrap);
        }
        grid.appendChild(makeTile(e));
      });
    }
    dbg.tiles = inv.length;
    updateBox();
  }
  function plural(n) { n = String(n || ''); return /s$/.test(n) ? n : n + 's'; }
  function kplural(k) { var K = kind(k); if (!K) return k; return isTr() && K.tr && K.tr.plural ? K.tr.plural : plural(K.name); }
  function groupName(g) { if (g === 'Other') return T('box.other'); return isTr() && C && C.GROUPS_TR && C.GROUPS_TR[g] ? C.GROUPS_TR[g] : g; }
  function renderBigBox() {
    var box = el.box, groups = Array.isArray(C.GROUPS) ? C.GROUPS : [], secs = [], bySec = {};
    inv.forEach(function (e) {
      var K = kind(e.k), g = K && K.group ? K.group : 'Other';
      var S = bySec[g]; if (!S) { S = bySec[g] = { g: g, kinds: [], byK: {} }; secs.push(S); }
      var KD = S.byK[e.k]; if (!KD) { KD = S.byK[e.k] = { k: e.k, list: [] }; S.kinds.push(KD); }
      KD.list.push(e);
    });
    secs.forEach(function (S, si) {
      var sec = mk('div', 'bsec'); sec.dataset.sec = si; box.appendChild(sec);
      var misc = [];
      S.kinds.forEach(function (KD) {
        var cols = [], sizes = [];
        KD.list.forEach(function (e) { var sk = e.sx + 'x' + e.sy + 'x' + e.sz; if (cols.indexOf(e.c) < 0) cols.push(e.c); if (sizes.indexOf(sk) < 0) sizes.push(sk); });
        if (cols.length < 2 || KD.list.length < 3) { misc = misc.concat(KD.list); return; }
        cols.sort(function (a, b) { return a - b; });
        for (var c0 = 0; c0 < cols.length; c0 += 4) {
          var part = cols.slice(c0, c0 + 4), here = sizes.filter(function (sk) { return KD.list.some(function (e) { return part.indexOf(e.c) >= 0 && e.sx + 'x' + e.sy + 'x' + e.sz === sk; }); });
          var blk = mk('div', 'bgroup cap'), cap = mk('span', 'bcap', kplural(KD.k)); blk.appendChild(cap);
          var grid = mk('div', 'bmat'); grid.style.gridTemplateColumns = 'repeat(' + here.length + ', auto)';
          part.forEach(function (c) {
            here.forEach(function (sk) {
              var e = null; KD.list.forEach(function (q) { if (q.c === c && q.sx + 'x' + q.sy + 'x' + q.sz === sk) e = q; });
              grid.appendChild(e ? makeTile(e) : mk('span', 'tslot'));
            });
          });
          blk.appendChild(grid); sec.appendChild(blk);
        }
      });
      if (misc.length) {
        var mk2 = []; misc.forEach(function (e) { if (mk2.indexOf(e.k) < 0) mk2.push(e.k); });
        var blk = mk('div', 'bgroup cap'); blk.appendChild(mk('span', 'bcap', mk2.length === 1 ? kplural(mk2[0]) : mk2.length === 2 ? mk2.map(kplural).join(', ') : groupName(S.g)));
        var grid = mk('div', 'bgrid'); misc.forEach(function (e) { grid.appendChild(makeTile(e)); });
        blk.appendChild(grid); sec.appendChild(blk);
      }
      if (el.boxNav) {
        var nb = mk('button', 'bnav', groupName(S.g)); nb.type = 'button'; nb.dataset.sec = si;
        nb.title = T('box.navTitle', { group: low(groupName(S.g)) });
        nb.addEventListener('click', function () { var t = box.querySelector('.bsec[data-sec="' + si + '"]'); if (t) scrollBoxTo(t.offsetLeft - 4); snd('click'); });
        el.boxNav.appendChild(nb);
      }
    });
    void groups;
    navMark();
  }
  function scrollBoxTo(x) { try { el.box.scrollTo({ left: x, behavior: reduceMotion() ? 'auto' : 'smooth' }); } catch (e) { el.box.scrollLeft = x; } }
  // the section of the box in view is marked in the row of section names
  function navMark() {
    if (!el.boxNav || el.boxNav.hidden) return;
    var box = el.box, mid = box.scrollLeft + 30, best = 0;
    Array.prototype.forEach.call(box.querySelectorAll('.bsec'), function (s, i) { if (s.offsetLeft <= mid) best = i; });
    if (box.scrollWidth > box.clientWidth + 2 && box.scrollLeft + box.clientWidth >= box.scrollWidth - 2) { var all = box.querySelectorAll('.bsec'), last = all.length - 1; if (last >= 0 && all[last].offsetLeft < box.scrollLeft + box.clientWidth - 40) best = Math.max(best, last); }
    Array.prototype.forEach.call(el.boxNav.children, function (b, i) { b.setAttribute('aria-current', String(i === best)); });
  }
  function updateBox() {
    if (!el.box) return;
    var r = remaining(), key = selKey(), need = {};
    if (ui.help && building && steps[sub.step] && !ui.finish) {
      var st = stepSt(sub.step);
      st.missing.concat(st.colour.map(function (c) { return c.i; })).forEach(function (i) { var E = expAt(sub.step, i); if (E) need[partKeyOf(E)] = 1; });
    }
    Array.prototype.forEach.call(el.box.querySelectorAll('.tile'), function (b) {
      var k = b.dataset.key, n = Math.max(0, r[k] | 0);
      var c = b.querySelector('.cnt'); if (c.textContent !== n + 'x') c.textContent = n + 'x';
      b.classList.toggle('empty', n <= 0);
      b.setAttribute('aria-disabled', String(n <= 0));
      b.setAttribute('aria-label', T('box.tileAria', { name: entryName(invByKey[k]), n: n }));
      b.setAttribute('aria-pressed', String(k === key));
      b.classList.toggle('need', !!need[k] && n > 0);
    });
  }
  function tileClick(key) {
    soundUnlock();
    if (leftOf(key) <= 0) { snd('error'); noneLeft(key); var t = tileOf(key); if (t) { t.classList.remove('shake'); void t.offsetWidth; t.classList.add('shake'); } return; }
    selectTile(key);
  }
  // take a part from the box; it keeps the orientation last used for that part (a new part starts unturned)
  function selectTile(key, quiet) {
    var e = invByKey[key]; if (!e) return;
    var K = kind(e.k), ss = sizesOf(K), si = 0;
    for (var i = 0; i < ss.length; i++) if (sameBox(ss[i], [e.sx, e.sy, e.sz])) si = i;
    if (!sel.none && selKey() && sel.k) lastOri[selKey()] = [sel.r | 0, sel.u | 0];
    var o = lastOri[key] || [0, 0];
    sel.k = e.k; sel.si = si; sel.c = e.c; sel.r = o[0] % rotN(K); sel.u = K.flip ? (o[1] ? 1 : 0) : 0; sel.none = false;
    selChanged(true);
    if (!quiet) snd('click');
    setNote(null);
  }
  function turn() {
    if (sel.none) { setNote(L('note.takeFirst'), 'info'); return; }
    var n = rotN(curKind()); if (n < 2) { setNote(L('note.sameAllWays'), 'info'); return; }
    sel.r = (curRot() + 1) % n; lastOri[selKey()] = [sel.r, sel.u]; selChanged(false); snd('click');
  }
  function flip() {
    if (sel.none) { setNote(L('note.takeFirst'), 'info'); return; }
    var K = curKind(); if (!K || !K.flip) { setNote(L('note.noFlip'), 'info'); return; }
    sel.u = sel.u ? 0 : 1; lastOri[selKey()] = [sel.r, sel.u]; selChanged(false); snd('click');
  }
  function selChanged(kindChanged) {
    renderHand(); updateBox();
    if (kindChanged) { keepInView(el.box, tileOf(selKey())); el.hand.classList.remove('bump'); void el.hand.offsetWidth; el.hand.classList.add('bump'); }
    dirty.hover = dirty.outlines = true; schedule(); renderStatus(); saveSoon();
  }

  // ================================================================ icons
  function dpr() { return Math.min(2, window.devicePixelRatio || 1); }
  function sizeCanvas(cv, w, h) { var r = dpr(); if (cv.width !== Math.round(w * r)) cv.width = Math.round(w * r); if (cv.height !== Math.round(h * r)) cv.height = Math.round(h * r); }
  function icon(cv, k, hex, size, r, u) {
    try {
      var ctx = cv.getContext('2d'); if (ctx) ctx.clearRect(0, 0, cv.width, cv.height);
      if (has(R, 'drawIcon')) R.drawIcon(cv, k, hex, size, r | 0, u | 0);
      else sketch(cv, hex);
    } catch (e) { sketch(cv, hex); }
  }
  function sketch(cv, hex) {
    var ctx = cv.getContext('2d'); if (!ctx) return;
    var W = cv.width, H = cv.height;
    ctx.fillStyle = hex; ctx.strokeStyle = 'rgba(0,0,0,.35)';
    ctx.fillRect(W * 0.2, H * 0.35, W * 0.6, H * 0.4); ctx.strokeRect(W * 0.2, H * 0.35, W * 0.6, H * 0.4);
  }
  function keepInView(box, n) {
    if (!n || !box) return;
    var r = n.getBoundingClientRect(), br = box.getBoundingClientRect();
    if (r.right > br.right - 4) box.scrollLeft += r.right - br.right + 24;
    else if (r.left < br.left + 4) box.scrollLeft -= br.left - r.left + 24;
  }
  function renderHand() {
    updateSlidePad();
    if (sel.none) {
      sizeCanvas(el.handIcon, 112, 60);
      var cx = el.handIcon.getContext('2d'); if (cx) cx.clearRect(0, 0, el.handIcon.width, el.handIcon.height);
      el.hand.classList.add('none');
      el.handCount.textContent = T('hand.take');
      el.handName.textContent = T('hand.nothing');
      el.turnBtn.disabled = true; el.flipBtn.disabled = true;
      el.hand.setAttribute('aria-label', T('hand.nothing')); el.hand.removeAttribute('title');
      return;
    }
    el.hand.classList.remove('none');
    var s = curSize(), n = leftOf(selKey());
    sizeCanvas(el.handIcon, 112, 60);
    icon(el.handIcon, sel.k, colHex(curColor()), s, curRot(), curFlip());
    el.handCount.textContent = n + 'x';
    el.handCount.classList.toggle('zero', n <= 0);
    el.handName.textContent = T('hand.in', { name: pieceNameC(sel.k, curBase(), curColor()) });
    var K = curKind();
    el.turnBtn.disabled = rotN(K) < 2;
    el.flipBtn.disabled = !(K && K.flip);
    el.flipBtn.setAttribute('aria-pressed', String(!!curFlip()));
    el.hand.title = T('hand.title', { name: pieceNameC(sel.k, curBase(), curColor()), n: n });
    el.hand.setAttribute('aria-label', T('hand.aria', { name: pieceNameC(sel.k, curBase(), curColor()), n: n }));
  }
  // "Show me this brick": scroll the box to the tile and pulse it once, without taking it
  function showMe(E) {
    var tile = tileOf(partKeyOf(E));
    if (tile) {
      keepInView(el.box, tile);
      try { el.tray.scrollIntoView({ block: 'nearest', behavior: reduceMotion() ? 'auto' : 'smooth' }); } catch (e) {}
      pulse(tile);
    }
    snd('click');
  }
  function pulse(n, short) { if (!n) return; n.classList.remove('pulse'); n.classList.remove('pulse1'); void n.offsetWidth; var c = short ? 'pulse1' : 'pulse'; n.classList.add(c); setTimeout(function () { n.classList.remove(c); }, short ? 900 : 1700); }

  // ================================================================ the booklet
  var pages = [], pageOfStep = [];
  function makePages() {
    pages = []; pageOfStep = [];
    if (!building) return;
    building.chapters.forEach(function (ch, ci) {
      var list = steps.filter(function (x) { return x.ci === ci; }).map(function (x) { return x.n; });
      if (!list.length) return;
      var np = Math.ceil(list.length / 3), at = 0;
      for (var p = 0; p < np; p++) {
        var take = Math.ceil((list.length - at) / (np - p));
        var pg = { ci: ci, first: p === 0, steps: list.slice(at, at + take) };
        pg.steps.forEach(function (n) { pageOfStep[n] = pages.length; });
        pages.push(pg); at += take;
      }
    });
  }
  function curPage() { return ui.finish ? pages.length : (pageOfStep[sub.step] || 0); }
  function pageCount() { return pages.length + 1; }   // the last page is the finish card
  // which way the booklet looks at the model for each step (prefer the previous view; turn when most new pieces would be hidden)
  // computed step by step and only as far as a page needs (a 180-step booklet never computes all of them at once)
  var views = null, vstate = null;
  function frontYawOf(b) {
    var bb = boxOfPieces(b.pieces) || [0, 0, 0, PW, 1, PD], cx = (bb[0] + bb[3]) / 2, cz = (bb[2] + bb[5]) / 2;
    try { var s = C.spawn(b); if (s && isFinite(s.x) && isFinite(s.z) && Math.abs(s.x - cx) + Math.abs(s.z - cz) > 0.5) return Math.atan2(s.z - cz, s.x - cx); } catch (e) {}
    return Math.PI / 2;
  }
  function bookFront() { return frontYawOf(building); }
  var PIC_PITCH = 0.6;
  function viewOf(n) { ensureViews(n); return views[n] || { yaw: bookFront() - Math.PI / 4, pitch: PIC_PITCH, vi: 0, turned: false }; }
  function computeViews() { ensureViews(steps.length - 1); return views; }
  function ensureViews(n) {
    if (!views) { views = []; vstate = null; }
    n = Math.min(n, steps.length - 1);
    if (n < views.length) return;
    if (!vstate) {
      var fy = bookFront();
      vstate = { yaws: [fy - Math.PI / 4, fy + Math.PI / 4, fy + 3 * Math.PI / 4, fy - 3 * Math.PI / 4], occ: new Int16Array(GX * GY * GZ), prev: 0 };
      vstate.occ.fill(-1);
    }
    var occ = vstate.occ, yaws = vstate.yaws;
    for (var k = views.length; k <= n; k++) {
      var S = steps[k];
      S.s.pieces.forEach(function (bi) { var E = building.pieces[bi]; if (E) cellsOf(E).forEach(function (c) { if (c.x >= 0 && c.y >= 0 && c.z >= 0 && c.x < GX && c.y < GY && c.z < GZ) occ[c.x + GX * (c.y + GY * c.z)] = bi; }); });
      var hid = yaws.map(function (y) { return hiddenNew(S, occ, y); });
      var prev = vstate.prev, pick = prev, nn = S.s.pieces.length;
      if (hid[prev] > 0 && hid[prev] * 2 >= nn) {
        var best = prev;
        [1, 3, 2].forEach(function (d) { var v = (prev + d) % 4; if (hid[v] < hid[best]) best = v; });
        pick = best;
      }
      views.push({ yaw: yaws[pick], pitch: PIC_PITCH, vi: pick, turned: k > 0 && pick !== prev, hidden: hid[pick], n: nn });
      vstate.prev = pick;
    }
    if (views.length >= steps.length) vstate.occ = null;
  }
  // how many of the step's pieces are mostly hidden behind the model when seen from yaw (rays from each cell toward the camera)
  function hiddenNew(S, occ, yaw) {
    var d = [Math.cos(PIC_PITCH) * Math.cos(yaw), Math.sin(PIC_PITCH) / LY, Math.cos(PIC_PITCH) * Math.sin(yaw)];
    var L = Math.hypot(d[0], d[1] * LY, d[2]), st = 0.3 / L, hidden = 0;
    S.s.pieces.forEach(function (bi) {
      var E = building.pieces[bi]; if (!E) return;
      var cs = cellsOf(E), seen = 0;
      cs.forEach(function (c) {
        var x = c.x + 0.5, y = c.y + 0.5, z = c.z + 0.5;
        for (var t = 0; t < 400; t++) {
          x += d[0] * st; y += d[1] * st; z += d[2] * st;
          var ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
          if (ix < 0 || iy < 0 || iz < 0 || ix >= GX || iy >= GY || iz >= GZ) { seen++; return; }
          var o = occ[ix + GX * (iy + GY * iz)];
          if (o >= 0 && o !== bi) return;
        }
        seen++;
      });
      if (seen < Math.max(1, cs.length * 0.25)) hidden++;
    });
    return hidden;
  }
  // model pictures: rendered lazily (current page first, then its neighbours), one per tick, cached as data URLs
  var pics = {}, picQueue = [], picTimer = 0, PIC_W = 286, PIC_H = 196;
  function stepModel(n) {
    var list = [], isNew = [], nw = {};
    steps[n].s.pieces.forEach(function (bi) { nw[bi] = 1; });
    for (var i = 0; i <= n; i++) steps[i].s.pieces.forEach(function (bi) { var E = building.pieces[bi]; if (E) { list.push(E); isNew.push(!!nw[bi]); } });
    return { pieces: list, isNew: isNew };
  }
  function wantPics(list) {
    list.forEach(function (n) { if (n >= 0 && n < steps.length && !pics[n] && picQueue.indexOf(n) < 0) picQueue.push(n); });
    if (!picTimer && picQueue.length) picTimer = setTimeout(picTick, 30);
  }
  var lastTurn = 0;
  function picTick() {
    picTimer = 0;
    var quiet = performance.now() - lastTurn;
    if (quiet < 280) { picTimer = setTimeout(picTick, 290 - quiet); return; }   // while the player leafs through, pictures wait: turning stays instant
    var n = picQueue.shift(); if (n == null) return;
    if (!pics[n]) {
      var url = '';
      try {
        var v = viewOf(n), m = stepModel(n), h = has(R, 'modelPicture') ? R.modelPicture(m.pieces, m.isNew) : null;
        if (h) {
          var cv = document.createElement('canvas'); cv.width = PIC_W * 2; cv.height = PIC_H * 2;
          h.draw(cv, v.yaw, v.pitch, onPlate(m) ? { plate: plateNow() } : null); h.dispose();
          url = cv.toDataURL('image/png');
        }
      } catch (e) { dbg.errors.push('pic ' + (e && e.message)); }
      pics[n] = { url: url || 'none' };
      dbg.pics = (dbg.pics || 0) + 1;
      var img = el.rows.querySelector('img[data-s="' + n + '"]');
      if (img && url) { img.src = url; img.parentNode.classList.remove('loading'); }
      if (n === steps.length - 1 && url && el.finPic) { el.finPic.src = url; el.finPic.hidden = false; }
    }
    if (picQueue.length) picTimer = setTimeout(picTick, 15);
  }
  // only the visible page and its two neighbours are asked for (the visible page first); a page left behind drops out of the queue
  function queueAround() {
    var p = curPage(), list = [];
    if (isNarrow() && !ui.finish) list = [sub.step, sub.step + 1, sub.step - 1];
    else [p, p + 1, p - 1].forEach(function (q) { if (pages[q]) list = list.concat(pages[q].steps); });
    if (ui.finish) list.push(steps.length - 1);
    picQueue = [];
    wantPics(list);
  }
  var TURN_SVG = '<svg viewBox="0 0 40 40" aria-hidden="true"><rect x="1.5" y="1.5" width="37" height="37" rx="8" fill="#f6cc2e" stroke="#1d2430" stroke-width="2"/>' +
    '<path d="M10 17a11 6 0 0 1 20 0" fill="none" stroke="#1d2430" stroke-width="3" stroke-linecap="round"/><path d="M30.5 11.5l.2 6.8-6.6-1.6z" fill="#1d2430"/>' +
    '<path d="M30 23a11 6 0 0 1-20 0" fill="none" stroke="#1d2430" stroke-width="3" stroke-linecap="round"/><path d="M9.5 28.5l-.2-6.8 6.6 1.6z" fill="#1d2430"/></svg>';
  var bookKey = '';
  function renderGuide() {
    if (!state) return;
    var p = steps.length ? prog() : null;
    var onPlate = SHOW_DONE && p ? p.placed : sub.pieces.length;   // without completed signs: simply how many bricks are out of the box
    el.progBricks.textContent = p ? T('top.prog', { n: onPlate, total: p.total }) : String(sub.pieces.length);
    el.progBar.style.width = p && p.total ? Math.min(100, Math.round(100 * onPlate / p.total)) + '%' : '0%';
    updateBox(); renderHand();
    if (!building || !steps.length) { el.rows.innerHTML = ''; el.pageNo.textContent = ''; renderStatus(); return; }
    var pg = curPage(), np = pageCount();
    el.pageNo.textContent = T('book.page', { p: pg + 1, n: np });
    el.pagePrev.disabled = pg <= 0; el.pageNext.disabled = pg >= np - 1;
    if (isNarrow() && !ui.finish) {   // phones show one step at a time and the arrows move by step
      el.pageNo.textContent = T('book.step', { s: sub.step + 1, n: steps.length });
      el.pagePrev.disabled = sub.step <= 0; el.pageNext.disabled = false;
    }
    el.finish.hidden = !ui.finish; el.rows.hidden = !!ui.finish;
    el.guide.classList.toggle('fin', !!ui.finish);
    if (ui.finish) { el.chStrip.hidden = true; renderFinish(p); bookKey = 'fin'; renderStatus(); queueAround(); return; }
    var P = pages[pg];
    if (bookKey !== 'p' + pg) { buildPage(P); bookKey = 'p' + pg; }
    updatePage(P);
    renderStatus();
    queueAround();
  }
  function buildPage(P) {
    var ch = building.chapters[P.ci];
    el.chStrip.hidden = !P.first;
    el.chStrip.innerHTML = '';
    el.chStrip.appendChild(mk('b', 'num', String(P.ci + 1))); el.chStrip.appendChild(mk('span', null, D(ch, 'name') || ''));
    el.rows.innerHTML = '';
    el.rows.className = 'rows n' + P.steps.length;
    P.steps.forEach(function (n) {
      var S = steps[n], row = mk('div', 'srow'); row.dataset.s = n;
      row.tabIndex = 0; row.setAttribute('role', 'button');
      row.title = T('book.rowTitle', { n: n + 1, title: D(S.s, 'title') || '' });
      var no = mk('span', 'sno num', String(n + 1)); row.appendChild(no);
      var box = mk('div', 'pbox');
      partGroups(S, stepSt(n)).forEach(function (g, gi) {
        var E = g.E, it = mk('button', 'pt'); it.type = 'button'; it.dataset.g = gi;
        it.title = T('book.partTitle', { name: pieceNameC(E.k, g.base, E.c) });
        var cv = mk('canvas'); sizeCanvas(cv, 72, 42); it.appendChild(cv);
        it.appendChild(mk('span', 'dim num', footTxt(g.base).replace('x', '\u00d7')));
        it.appendChild(mk('b', 'num', g.idx.length + 'x'));
        it.appendChild(mk('i', 'tick', '✓'));
        it.addEventListener('click', function (ev) { ev.stopPropagation(); partClick(n, E); });
        box.appendChild(it);
        icon(cv, E.k, colHex(E.c), orient(g.base, 0), 0, E.u | 0);
      });
      row.appendChild(box);
      var pic = mk('button', 'mpic' + (pics[n] && pics[n].url !== 'none' ? '' : ' loading')); pic.type = 'button';
      pic.title = T('book.picTitle');
      var img = mk('img'); img.dataset.s = n; img.alt = T('book.picAlt', { n: n + 1 });
      if (pics[n] && pics[n].url !== 'none') img.src = pics[n].url;
      pic.appendChild(img);
      var mg = mk('span', 'magsym'); mg.innerHTML = MAG_SVG; mg.setAttribute('aria-hidden', 'true'); pic.appendChild(mg);
      if (viewOf(n).turned) { var t = mk('span', 'turnsym'); t.innerHTML = TURN_SVG; t.title = T('book.turned'); pic.appendChild(t); }
      pic.addEventListener('click', function (ev) { ev.stopPropagation(); if (n !== sub.step) goStep(n); openLightbox(n); });
      row.appendChild(pic);
      row.addEventListener('click', function () { if (n !== sub.step) goStep(n); });
      row.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); goStep(n); } });
      el.rows.appendChild(row);
    });
  }
  function nextOpenAfter(n) { for (var i = n + 1; i < steps.length; i++) if (!stepSt(i).ok) return i; return -1; }
  function updatePage(P) {
    var cueStep = stepSt(sub.step).ok ? nextOpenAfter(sub.step) : -1;
    Array.prototype.forEach.call(el.rows.children, function (row) {
      var n = +row.dataset.s, st = stepSt(n), S = steps[n];
      row.classList.toggle('cur', n === sub.step);
      row.setAttribute('aria-current', String(n === sub.step));
      row.classList.toggle('ok', SHOW_DONE && st.ok);
      row.classList.toggle('cue', SHOW_DONE && n === cueStep);
      var groups = partGroups(S, st);
      Array.prototype.forEach.call(row.querySelectorAll('.pt'), function (it) {
        var g = groups[+it.dataset.g]; if (!g) return;
        it.classList.toggle('done', SHOW_DONE && g.done === g.idx.length);
        it.classList.toggle('help', ui.help);
      });
    });
    // the next unfinished step is on another page: the arrow says so
    el.pageNext.classList.toggle('cue', SHOW_DONE && cueStep >= 0 && P.steps.indexOf(cueStep) < 0 && pageOfStep[cueStep] > curPage());
  }
  function partClick(n, E) {
    if (n !== sub.step) goStep(n);
    if (ui.help) { var key = partKeyOf(E); if (leftOf(key) > 0) { selectTile(key); showMe(E); return; } noneLeft(key); return; }
    showMe(E);
  }
  function flashStep(n) {
    var row = el.rows.querySelector('.srow[data-s="' + n + '"]');
    if (row) { row.classList.remove('justdone'); void row.offsetWidth; row.classList.add('justdone'); }
  }
  function partGroups(S, st) {
    var groups = [], by = {};
    var doneSet = {}, colSet = {};
    st.done.forEach(function (i) { doneSet[i] = 1; });
    st.colour.forEach(function (c) { colSet[c.i] = 1; });
    S.s.pieces.forEach(function (bi, i) {
      var E = building.pieces[bi]; if (!E) return;
      var b = baseOf(E), key = partKeyOf(E);
      var g = by[key];
      if (!g) { g = by[key] = { E: E, base: b, idx: [], done: 0, col: 0 }; groups.push(g); }
      g.idx.push(i); if (doneSet[i]) g.done++; if (colSet[i]) g.col++;
    });
    return groups;
  }
  function renderFinish(p) {
    var m = p.match || 0, pct = m >= 0.9999 ? 100 : Math.min(99, Math.floor(100 * m));   // 100% only when every brick matches
    el.finPct.textContent = T('pct', { n: pct });
    el.finBar.style.width = pct + '%';
    var right = 0, col = 0, miss = 0;
    steps.forEach(function (S, i) { var st = stepSt(i); right += st.done.length; col += st.colour.length; miss += st.missing.length; });
    var nm = isTr() ? D(building, 'name') : shortName(building);
    el.finTitle.textContent = T(pct >= 100 ? 'fin.perfect' : 'fin.done', { name: nm });
    el.finList.innerHTML = '';
    var lines = [T(right ? 'fin.right' : 'fin.right0', { n: right, total: p.total })];
    if (col) lines.push(TN('fin.colour', col));
    var df = { missing: [], extra: [] };
    if (has(C, 'differences')) { try { df = C.differences(building, sub.pieces); } catch (e) {} }
    var moved = Math.min(miss, df.extra.length), absent = miss - moved, spare = df.extra.length - moved;
    if (moved) lines.push(TN('fin.moved', moved));
    if (absent) lines.push(TN('fin.absent', absent));
    if (spare > 0) lines.push(TN('fin.spare', spare));
    lines.forEach(function (l) { el.finList.appendChild(mk('li', null, l)); });
    // which ones: the part and its booklet step; a click opens that page
    if (df.missing.length) {
      var stepOfPiece = {};
      steps.forEach(function (S, si) { S.s.pieces.forEach(function (bi) { stepOfPiece[bi] = si; }); });
      df.missing.slice(0, 8).forEach(function (bi) {
        var E = building.pieces[bi], si = stepOfPiece[bi]; if (!E || si == null) return;
        var li = mk('li', 'findiff'), bt = mk('button', 'finstep'); bt.type = 'button';
        var cv = mk('canvas'); sizeCanvas(cv, 58, 27); bt.appendChild(cv);
        bt.appendChild(mk('span', 'num', T('fin.step', { n: si + 1 })));
        bt.title = T('fin.stepTitle', { n: si + 1 });
        bt.addEventListener('click', function (ev) { ev.stopPropagation(); goStep(si); });
        li.appendChild(bt); el.finList.appendChild(li);
        try { var bs = baseOf(E); icon(cv, E.k, colHex(E.c), orient(bs, 0), 0, E.u | 0); } catch (e2) {}
      });
      if (df.missing.length > 8) el.finList.appendChild(mk('li', null, T('fin.more', { n: df.missing.length - 8 })));
    }
    var last = pics[steps.length - 1];
    if (last && last.url !== 'none') { el.finPic.src = last.url; el.finPic.hidden = false; }
  }

  // ---- the slim status line under the build view: only what pictures cannot say
  var noteTimer = 0, hoverNote = null;
  function setNote(text, cls, part) {
    clearTimeout(noteTimer);
    note = text ? { text: text, cls: cls || 'info', step: sub.step, part: part || null } : null;
    if (note && note.cls !== 'warn') noteTimer = setTimeout(function () { note = null; renderStatus(); }, 5000);
    renderStatus();
  }
  var noteKey = '';
  function renderStatus() {
    if (!el.vnote || !state) return;
    if (note && note.step !== sub.step) note = null;
    var n = note || hoverNote;
    if (!n && ui.compare && building && !ui.finish) {
      var d = differing(), miss = 0;
      for (var si = 0; si <= sub.step; si++) miss += stepSt(si).missing.length;
      var un = {}; d.wrong.concat(d.colour).forEach(function (j) { un[j] = 1; });
      var nx = 0; if (has(C, 'differences')) { try { var ex = C.differences(building, sub.pieces).extra; nx = ex.length; ex.forEach(function (j) { un[j] = 1; }); } catch (e) {} }
      var nd = Object.keys(un).length; miss = Math.max(0, miss - nx);
      n = { text: (nd ? TN('cmp.differ', nd) : T('cmp.none')) + (miss ? ' · ' + T('cmp.missing', { n: miss }) : ''), cls: nd ? 'warn' : 'info' };
    }
    var ntext = n ? txt(n.text) : '';
    var key = n ? n.cls + '|' + ntext + '|' + (n.part ? partKeyOf(n.part) : '') : '';
    if (key !== noteKey) {
      noteKey = key;
      el.vnote.hidden = !n; el.vhelp.hidden = !!n;
      el.vnote.innerHTML = '';
      if (n) {
        el.vnote.className = 'vnote ' + n.cls;
        if (n.part) { var cv = mk('canvas'); sizeCanvas(cv, 38, 22); el.vnote.appendChild(cv); icon(cv, n.part.k, colHex(n.part.c), baseOf(n.part), 0, n.part.u | 0); }
        el.vnote.appendChild(mk('span', null, ntext));
      }
    }
    var hid = hiddenOutlines > 0 && !ui.finish && building && steps.length;
    el.showStepBtn.classList.toggle('nudge', !!hid);
  }

  // ---- moving through the booklet: only the player does this (nothing turns a page or changes the step by itself)
  function goStep(i, quiet) {
    if (!steps.length) return;
    i = clamp(i, 0, steps.length - 1);
    var was = sub.step, wasFin = ui.finish;
    lastTurn = performance.now();
    sub.step = i; ui.finish = false; note = null; hoverNote = null;
    dirty.outlines = dirty.compare = true;
    renderGuide(); saveSoon();
    if (!quiet) snd('click');
    if (gl) frameStep(was === i && !wasFin);
    checkHiddenSoon();
  }
  function turnPage(d) {
    if (!steps.length) return;
    if (isNarrow() && !ui.finish) {   // phones show one step at a time: the arrows move by step
      if (d > 0 && sub.step >= steps.length - 1) { showFinish(); return; }
      if (d < 0 && sub.step <= 0) return;
      goStep(sub.step + d); return;
    }
    var p = curPage() + d;
    if (p < 0 || p >= pageCount()) return;
    if (p >= pages.length) { showFinish(); return; }
    goStep(pages[p].steps[0]);
  }
  function showFinish() {
    ui.finish = true; note = null; dirty.outlines = dirty.compare = true;
    renderGuide(); saveSoon(); snd('done');
    if (gl) setView('3d', false);
  }

  // ---- the chapter overview: chapter names with their pages; choosing one opens its first page (the player's choice, like leafing through)
  function chapterRanges() {
    var out = [];
    pages.forEach(function (P, i) {
      var r = out[out.length - 1], last = P.steps[P.steps.length - 1];
      if (!r || r.ci !== P.ci) out.push({ ci: P.ci, name: (building.chapters[P.ci] && D(building.chapters[P.ci], 'name')) || T('book.chapter', { n: P.ci + 1 }), p0: i, p1: i, s0: P.steps[0], s1: last });
      else { r.p1 = i; r.s1 = last; }
    });
    return out;
  }
  function chaptersOpen() { return el.chPop && !el.chPop.hidden; }
  function openChapters() {
    if (!el.chPop || !building || !pages.length) return;
    var focusB = fillChapters();
    el.chPop.hidden = false; el.chBtn.setAttribute('aria-expanded', 'true');
    if (focusB) { try { focusB.scrollIntoView({ block: 'center' }); focusB.focus({ preventScroll: true }); } catch (e) {} }
    snd('click');
  }
  function fillChapters() {
    var list = el.chList, top = list.scrollTop; list.innerHTML = '';
    var here = ui.finish ? -1 : (pages[curPage()] ? pages[curPage()].ci : -1), narrow = isNarrow(), focusB = null;
    chapterRanges().forEach(function (r) {
      var b = mk('button', 'chitem'); b.type = 'button'; b.setAttribute('role', 'menuitem');
      b.appendChild(mk('b', 'num', String(r.ci + 1)));
      b.appendChild(mk('span', 'chname', r.name));
      b.appendChild(mk('small', 'num', narrow ? (r.s0 === r.s1 ? T('book.stepOne', { n: r.s0 + 1 }) : T('book.steps', { a: r.s0 + 1, b: r.s1 + 1 })) : (r.p0 === r.p1 ? T('book.pageOne', { n: r.p0 + 1 }) : T('book.pages', { a: r.p0 + 1, b: r.p1 + 1 }))));
      if (r.ci === here) { b.classList.add('here'); b.setAttribute('aria-current', 'true'); focusB = b; }
      b.addEventListener('click', function (ev) { ev.stopPropagation(); closeChapters(); goStep(r.s0); });
      list.appendChild(b);
    });
    list.scrollTop = top;
    return focusB;
  }
  function closeChapters() { if (!el.chPop) return; el.chPop.hidden = true; el.chBtn.setAttribute('aria-expanded', 'false'); }

  // ================================================================ pointer input
  function orbitBy(dx, dy) {
    userMoved();
    cam.yaw += dx * 0.008;
    cam.pitch = clamp(cam.pitch + dy * 0.008, -0.05, 1.5605);
    dirty.render = true; schedule();
  }
  function zoomBy(f) {
    userMoved();
    cam.dist = clamp(cam.dist * f, 4, MAXD);
    dirty.render = true; dirty.hover = true; schedule();
  }
  function panBy(dx, dy) {
    userMoved();
    var B = camBasis(cam.yaw, cam.pitch), k = 2 * cam.dist * Math.tan(THREE.MathUtils.degToRad(FOV) / 2) / Math.max(1, gl.h);
    cam.tx = clamp(cam.tx + (-B.r.x * dx + B.u.x * dy) * k, -10, PW + 10);
    cam.ty = clamp(cam.ty + (-B.r.y * dx + B.u.y * dy) * k, -2, GY * LY + 5);
    cam.tz = clamp(cam.tz + (-B.r.z * dx + B.u.z * dy) * k, -10, PD + 10);
    dirty.render = true; schedule();
  }
  function setPointer(e) {
    pointer.x = e.clientX; pointer.y = e.clientY; pointer.inside = true; pointer.alt = !!e.altKey;
    if (pointer.type !== e.pointerType) { pointer.type = e.pointerType; renderStatus(); updateSlidePad(); }
  }
  function capture(e) { try { el.gl.setPointerCapture(e.pointerId); } catch (er) {} }
  function onDown(e) {
    if (!gl) return;
    soundUnlock();
    setPointer(e);
    if (e.pointerType === 'touch') { onTouchDown(e); return; }
    if (gesture) return;
    e.preventDefault();
    try { el.view.focus({ preventScroll: true }); } catch (er) {}
    if (e.button === 2) { gesture = { kind: 'rclick', id: e.pointerId, x0: e.clientX, y0: e.clientY, lx: e.clientX, ly: e.clientY }; capture(e); return; }
    if (e.button === 1 || (e.button === 0 && e.shiftKey)) { gesture = { kind: 'pan', id: e.pointerId, lx: e.clientX, ly: e.clientY }; capture(e); el.view.classList.add('orbiting'); hideHover(); return; }
    if (e.button !== 0) return;
    // what the pointer shows right now is exactly what a click will place
    applyCamera(); updateHover();
    gesture = { kind: 'press', id: e.pointerId, x0: e.clientX, y0: e.clientY, lx: e.clientX, ly: e.clientY, H: hover, alt: e.altKey };
    capture(e);
  }
  function onMove(e) {
    if (!gl) return;
    if (e.pointerType === 'touch') { onTouchMove(e); return; }
    setPointer(e);
    var g = gesture;
    if (g && g.id === e.pointerId) {
      if (g.kind === 'press' || g.kind === 'rclick') {
        if (Math.hypot(e.clientX - g.x0, e.clientY - g.y0) > 5) { g.kind = 'orbit'; el.view.classList.add('orbiting'); hideHover(); orbitBy(e.clientX - g.lx, e.clientY - g.ly); }
        g.lx = e.clientX; g.ly = e.clientY; return;
      }
      if (g.kind === 'orbit') { orbitBy(e.clientX - g.lx, e.clientY - g.ly); g.lx = e.clientX; g.ly = e.clientY; return; }
      if (g.kind === 'pan') { panBy(e.clientX - g.lx, e.clientY - g.ly); g.lx = e.clientX; g.ly = e.clientY; return; }
      return;
    }
    if (!g) { dirty.hover = true; schedule(); }
  }
  function onUp(e) {
    if (!gl) return;
    if (e.pointerType === 'touch') { onTouchUp(e, false); return; }
    var g = gesture;
    if (!g || g.id !== e.pointerId) return;
    gesture = null;
    el.view.classList.remove('orbiting');
    if (g.kind === 'press') act(g.H, g.alt);
    else if (g.kind === 'rclick' && !photo) { var i = pieceUnder(e.clientX, e.clientY); if (i >= 0) eraseIdx(i); }
    dirty.hover = true; schedule();
  }
  function act(H, alt) {
    if (photo) return;
    if (alt) { if (H && H.idx != null && H.idx >= 0) pickFrom(sub.pieces[H.idx]); else setNote(L('note.alt'), 'info'); return; }
    if (ui.tool === 'erase') { if (H && H.mode === 'erase') eraseIdx(H.idx); return; }
    if (H) placeFromHover(H);
    else if (sel.none) { setNote(L('note.takeFirst'), 'info'); pulse(el.box, true); }
  }
  function onCancel(e) {
    if (e.pointerType === 'touch') { onTouchUp(e, true); return; }
    gesture = null; el.view.classList.remove('orbiting');
  }
  function onLeave(e) { if (e.pointerType === 'mouse' && !gesture) { pointer.inside = false; hideHover(); } }
  function onWheel(e) {
    if (!gl) return;
    e.preventDefault();
    var dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
    zoomBy(Math.exp(clamp(dy, -300, 300) * 0.0012));
  }
  // touch: a tap places (or removes), one finger drags to turn, two fingers slide and pinch to zoom
  function onTouchDown(e) {
    e.preventDefault();
    touches[e.pointerId] = { x: e.clientX, y: e.clientY };
    capture(e);
    var n = Object.keys(touches).length;
    if (n === 1) {
      if (gesture) return;
      applyCamera(); updateHover();
      gesture = { kind: 'press', id: e.pointerId, x0: e.clientX, y0: e.clientY, lx: e.clientX, ly: e.clientY, H: hover };
      dirty.render = true; schedule();
    } else if (n === 2) {
      var ids = Object.keys(touches), a = touches[ids[0]], b = touches[ids[1]];
      gesture = { kind: 'two', mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
      hideHover();
    }
  }
  function onTouchMove(e) {
    var tp = touches[e.pointerId]; if (!tp) return;
    tp.x = e.clientX; tp.y = e.clientY;
    var g = gesture; if (!g) return;
    if (g.kind === 'two') {
      var ids = Object.keys(touches); if (ids.length < 2) return;
      var a = touches[ids[0]], b = touches[ids[1]];
      var mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      panBy(mx - g.mx, my - g.my);
      if (Math.abs(d / g.d - 1) > 0.002) zoomBy(g.d / d);
      g.mx = mx; g.my = my; g.d = d;
      return;
    }
    if (g.id !== e.pointerId) return;
    setPointer(e);
    if (g.kind === 'press') {
      if (Math.hypot(e.clientX - g.x0, e.clientY - g.y0) > 9) { g.kind = 'orbit'; hideHover(); }
      else return;
    }
    if (g.kind === 'orbit') { orbitBy(e.clientX - g.lx, e.clientY - g.ly); g.lx = e.clientX; g.ly = e.clientY; }
  }
  function onTouchUp(e, cancel) {
    delete touches[e.pointerId];
    var g = gesture; if (!g) return;
    if (g.kind === 'two') { if (!Object.keys(touches).length) { gesture = null; } else gesture = { kind: 'ignore' }; return; }
    if (g.kind === 'ignore') { if (!Object.keys(touches).length) gesture = null; return; }
    if (g.id !== e.pointerId) return;
    gesture = null;
    if (g.kind === 'press' && !cancel) act(g.H, false);
    pointer.inside = false;
    setTimeout(function () { hideHover(); }, 350);
    dirty.render = true; schedule();
  }

  // ---- the large model picture: over the build view, drag to turn, click or Esc to close
  var lb = null;
  var MAG_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21M10.5 7.8v5.4M7.8 10.5h5.4"/></svg>';
  function openLightbox(n) {
    if (!has(R, 'modelPicture') || !steps[n]) return;
    closeLightbox();
    var v = viewOf(n), m = stepModel(n), h = null;
    try { h = R.modelPicture(m.pieces, m.isNew); } catch (e) { h = null; }
    if (!h) return;
    lb = { n: n, h: h, yaw: v.yaw, pitch: v.pitch, drag: null, raf: 0, plate: onPlate(m) ? plateNow() : null, zoom: 1, px: 0, py: 0, busy: false };
    lbPts = {}; if (el.lbZoom) el.lbZoom.textContent = T('pct', { n: 100 });
    el.lightbox.hidden = false; el.lbNo.textContent = String(n + 1);
    drawLightbox();
    snd('click');
  }
  function drawLightbox() {
    if (!lb) return;
    var r = el.lightbox.getBoundingClientRect(), k = Math.min(1.5, window.devicePixelRatio || 1) * (lb.busy ? 1 : 1.5);
    var W = Math.max(100, Math.round((r.width - 40) * k)), H = Math.max(80, Math.round((r.height - 60) * k));
    var cv = el.lbCanvas; cv.width = W; cv.height = H; cv.style.width = (W / k) + 'px'; cv.style.height = (H / k) + 'px';
    var o = { zoom: lb.zoom, panX: lb.px, panY: lb.py }; if (lb.plate) o.plate = lb.plate;
    try { lb.h.draw(cv, lb.yaw, lb.pitch, o); } catch (e) { dbg.errors.push('lb ' + (e && e.message)); }
    dbg.lbDraws = (dbg.lbDraws || 0) + 1;
  }
  function closeLightbox() {
    if (!lb) return;
    try { lb.h.dispose(); } catch (e) {}
    cancelAnimationFrame(lb.raf); clearTimeout(lbSharp); lb = null; lbPts = {}; el.lightbox.hidden = true;
  }
  /* the large picture: left drag turns, wheel / pinch / + - zoom, right drag or two fingers move; the X button or Esc closes */
  var lbPts = {}, lbSharp = 0;
  function lbRedraw() {
    if (!lb) return;
    lb.busy = true; clearTimeout(lbSharp);
    if (!lb.raf) lb.raf = requestAnimationFrame(function () { if (lb) { lb.raf = 0; drawLightbox(); } });
    lbSharp = setTimeout(function () { if (lb) { lb.busy = false; drawLightbox(); } }, 220);
    if (el.lbZoom) el.lbZoom.textContent = T('pct', { n: Math.round(lb.zoom * 100) });
  }
  function lbClampPan() { var m = 1 - 1 / lb.zoom; lb.px = clamp(lb.px, -m, m); lb.py = clamp(lb.py, -m, m); }
  /* zoom by a factor, keeping the point under (clientX, clientY) in place */
  function lbZoomAt(f, cx, cy) {
    if (!lb) return;
    var r = el.lbCanvas.getBoundingClientRect(), u = 0, v = 0;
    if (cx != null && r.width > 0) { u = clamp((cx - r.left) / r.width * 2 - 1, -1, 1); v = clamp(-((cy - r.top) / r.height * 2 - 1), -1, 1); }
    var z0 = lb.zoom, z1 = clamp(z0 * f, 1, 8);
    lb.px += u * (1 / z0 - 1 / z1); lb.py += v * (1 / z0 - 1 / z1); lb.zoom = z1;
    lbClampPan(); lbRedraw();
  }
  function lbPanBy(dx, dy) {
    var r = el.lbCanvas.getBoundingClientRect(); if (!r.width) return;
    lb.px -= dx / r.width * 2 / lb.zoom; lb.py += dy / r.height * 2 / lb.zoom; lbClampPan(); lbRedraw();
  }
  function lbDown(e) {
    if (!lb) return;
    if (e.target && e.target.closest && e.target.closest('.lbbar')) return;
    e.preventDefault();
    lbPts[e.pointerId] = { x: e.clientX, y: e.clientY };
    lb.drag = { x: e.clientX, y: e.clientY, pan: e.button === 2 || e.button === 1 || e.shiftKey, id: e.pointerId };
    try { el.lightbox.setPointerCapture(e.pointerId); } catch (er) {}
  }
  function lbMove(e) {
    if (!lb || !lbPts[e.pointerId]) return;
    var ids = Object.keys(lbPts), p = lbPts[e.pointerId], dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (ids.length >= 2) {   // two fingers: pinch zooms, moving together moves the picture
      var o = lbPts[ids[0] == e.pointerId ? ids[1] : ids[0]];
      var d0 = Math.hypot(p.x - o.x, p.y - o.y), d1 = Math.hypot(e.clientX - o.x, e.clientY - o.y);
      p.x = e.clientX; p.y = e.clientY;
      if (d0 > 8 && d1 > 8) lbZoomAt(d1 / d0, (p.x + o.x) / 2, (p.y + o.y) / 2);
      lbPanBy(dx / 2, dy / 2);
      return;
    }
    p.x = e.clientX; p.y = e.clientY;
    if (!lb.drag) return;
    if (lb.drag.pan) { lbPanBy(dx, dy); return; }
    lb.yaw += dx * 0.012; lb.pitch = clamp(lb.pitch + dy * 0.008, 0.08, 1.35);
    lbRedraw();
  }
  function lbUp(e) {
    if (e && e.pointerId != null) delete lbPts[e.pointerId]; else lbPts = {};
    if (!lb) return;
    if (!Object.keys(lbPts).length) lb.drag = null;
  }
  function lbWheel(e) { if (!lb) return; e.preventDefault(); lbZoomAt(e.deltaY < 0 ? 1.25 : 0.8, e.clientX, e.clientY); }

  // ---- version 12: photo mode. P or the Photo button: the 3D view fills the window (style.css body.photo-on), the booklet, the box,
  // the buttons, the brick in hand and every hover helper go away, and photo.js lays its frame and bar over the view. Orbit, pan and zoom
  // work as usual; a click never places or removes a brick. Leaving puts the camera, the field of view and the day setting back; nothing is saved.
  function enterPhoto() {
    if (photo || !gl || walking || screen !== 'build' || !BF.photo || typeof BF.photo.open !== 'function') return;
    if (lb || bkOv || !el.start.hidden) return;
    closeMenu(); closeChapters(); hideHover();
    if (camRestTimer) { clearTimeout(camRestTimer); camRestTimer = 0; sub.cam = camNow(); saveSoon(); }   // the camera as it rests now (what the timer would have kept)
    photo = { cam: { yaw: cam.yaw, pitch: cam.pitch, dist: cam.dist, tx: cam.tx, ty: cam.ty, tz: cam.tz, name: cam.name }, fov: FOV, night: state.day === false, glow: glowUntil };
    if (cam.anim) { var to = cam.anim.to; ['yaw', 'pitch', 'dist', 'tx', 'ty', 'tz'].forEach(function (k) { cam[k] = to[k]; photo.cam[k] = to[k]; }); cam.anim = null; }
    [gl.ghostG, gl.outG, gl.cmpG, gl.rmBox].forEach(function (g) { g.visible = false; });
    glowUntil = 0;
    document.body.classList.add('photo-on');
    gl.w = 0; resize();
    var ok = BF.photo.open({
      container: el.view, help: 'photo.helpBuild',
      size: function () { return { w: gl.w, h: gl.h }; },
      night: photo.night, setNight: function (b) { if (!photo) return; photo.night = !!b; try { if (gl.sky && gl.sky.setDay) gl.sky.setDay(!photo.night, true); } catch (e) {} dirty.render = true; schedule(); },
      zoom: 1, setZoom: function (z) { if (!photo) return; photo.fov = BF.photo.zoomFov(FOV, z); dirty.render = true; schedule(); },
      shoot: photoShoot,
      onClose: leavePhoto
    });
    if (!ok) { leavePhoto(); return; }
    dirty.render = true; schedule();
  }
  function leavePhoto() {
    var ph = photo; if (!ph) return;
    photo = null;
    document.body.classList.remove('photo-on');
    if (!gl) return;
    var c = ph.cam; cam.yaw = c.yaw; cam.pitch = c.pitch; cam.dist = c.dist; cam.tx = c.tx; cam.ty = c.ty; cam.tz = c.tz; cam.name = c.name; cam.anim = null;
    setViewBtns(cam.name || null);
    [gl.ghostG, gl.outG, gl.cmpG].forEach(function (g) { g.visible = true; });
    try { if (gl.sky && gl.sky.setDay) gl.sky.setDay(state.day !== false, true); } catch (e) {}
    gl.w = 0; resize();
    dirty.render = dirty.hover = true; schedule();
    try { el.view.focus({ preventScroll: true }); } catch (e) {}
  }
  // the framed part of the view at W x H: the same camera, cut to the frame (setViewOffset), drawn and copied in this task
  function photoShoot(W, H, rect, full) {
    var r = gl.renderer, c = gl.camera, pr = r.getPixelRatio(), night = photo ? photo.night : state.day === false, cv = null;
    applyCamera();
    c.aspect = full.w / full.h;
    c.setViewOffset(full.w, full.h, rect.x, rect.y, rect.w, rect.h);
    try {
      r.setPixelRatio(1); r.setSize(W, H, false);
      try { if (gl.world && gl.world.update) gl.world.update(performance.now() / 1000, { day: !night, camera: c }); } catch (e) {}
      r.render(gl.scene, c);
      cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      cv.getContext('2d').drawImage(r.domElement, 0, 0, W, H);
    } finally {
      c.clearViewOffset(); r.setSize(gl.w, gl.h, false); r.setPixelRatio(pr);
      r.render(gl.scene, c);
    }
    return cv;
  }

  // ---- keyboard
  function onKey(e) {
    if (walking || !state) return;
    var t = e.target, tag = t && t.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (!el.start.hidden) { if (e.key === 'Escape') closeStart(); return; }
    if (screen !== 'build') return;
    if (chaptersOpen()) { if (e.key === 'Escape') { closeChapters(); try { el.chBtn.focus({ preventScroll: true }); } catch (er) {} e.preventDefault(); } return; }
    var k = e.key, ctrl = e.ctrlKey || e.metaKey;
    if (lb) { if (k === 'Escape') { closeLightbox(); e.preventDefault(); } return; }
    if (!ctrl && !e.altKey && /^Arrow/.test(k) && !sel.none && ui.tool === 'place' && pointer.inside && hover && hover.mode === 'free' && !(t && t.closest && t.closest('.menu'))) {
      e.preventDefault();
      nudgeBy(k === 'ArrowRight' ? 1 : k === 'ArrowLeft' ? -1 : 0, k === 'ArrowUp' ? 1 : k === 'ArrowDown' ? -1 : 0);
      return;
    }
    if (!ctrl && !e.altKey && (k === 'PageDown' || k === 'PageUp' || ((k === 'ArrowRight' || k === 'ArrowLeft') && !(t && t.closest && t.closest('.menu'))))) {
      e.preventDefault(); turnPage(k === 'PageDown' || k === 'ArrowRight' ? 1 : -1); return;
    }
    if (k === 'Alt') { pointer.alt = true; dirty.hover = true; schedule(); e.preventDefault(); return; }
    if (ctrl && (k === 'z' || k === 'Z')) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (ctrl && (k === 'y' || k === 'Y')) { e.preventDefault(); redo(); return; }
    if (ctrl || e.altKey) return;
    if (k === 'p' || k === 'P') { if (!e.repeat) enterPhoto(); e.preventDefault(); return; }
    if (k === 'r' || k === 'R') { turn(); e.preventDefault(); }
    else if (k === 'f' || k === 'F') { flip(); e.preventDefault(); }
    else if (k === 'e' || k === 'E') { setTool(ui.tool === 'erase' ? 'place' : 'erase'); e.preventDefault(); }
    else if (k === 'Escape') { if (!el.menu.hidden) closeMenu(); else if (ui.tool !== 'place') setTool('place'); }
  }
  function onKeyUp(e) { if (e.key === 'Alt') { pointer.alt = false; dirty.hover = true; schedule(); } }

  // ================================================================ backup: save to a file or as text, and load it again
  function bkRaw() { saveNow(); var t = null; try { t = localStorage.getItem(KEY); } catch (e) {} if (!t) { try { t = JSON.stringify(state); } catch (e2) { t = null; } } return t; }
  function bkText() { var t = bkRaw(); if (!t) return null; return '{"app":"bricks-world","saved":"' + new Date().toISOString() + '","data":' + t + '}'; }
  function bkParse(text) {
    var o = null; try { o = JSON.parse(String(text || '').trim()); } catch (e) { return null; }
    if (!o || typeof o !== 'object') return null;
    var d = o.app === 'bricks-world' && o.data && typeof o.data === 'object' ? o.data : o;
    if (!d || typeof d !== 'object' || !(d.sets && typeof d.sets === 'object') && !Array.isArray(d.pieces)) return null;
    var sn = null; try { sn = toV2(C.sanitize(JSON.parse(JSON.stringify(d)))); } catch (e2) { sn = null; }
    if (!sn || !sn.sets) return null;
    var lines = [], total = 0;
    buildings().forEach(function (b) { var q = sn.sets[b.id], n = q && Array.isArray(q.pieces) ? q.pieces.length : 0; total += n; lines.push([b, n, b.pieces.length]); });
    return { data: d, lines: lines, total: total, saved: typeof o.saved === 'string' ? o.saved : '' };
  }
  function bkCountsNode(lines) {
    var ul = mk('ul', 'bk-list');
    lines.forEach(function (l) { var li = mk('li'); li.appendChild(mk('span', null, typeof l[0] === 'string' ? l[0] : D(l[0], 'name'))); li.appendChild(mk('b', 'num', T(l[1] ? 'bk.counts' : 'bk.counts0', { n: l[1], total: l[2] }))); ul.appendChild(li); });
    return ul;
  }
  function bkNow() { var lines = []; buildings().forEach(function (b) { var q = subOf(state, b.id); lines.push([b, q.pieces.length, b.pieces.length]); }); return lines; }
  var bkOv = null;
  function bkClose() { if (bkOv && bkOv.parentNode) bkOv.parentNode.removeChild(bkOv); bkOv = null; }
  /* a small card over the page: title, nodes, buttons [[label, class, fn]] */
  function bkDialog(title, nodes, buttons) {
    bkClose(); closeMenu();
    bkOv = mk('div', 'bk-ov'); var card = mk('div', 'bk-card'); card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', title);
    card.appendChild(mk('h2', null, title));
    nodes.forEach(function (n) { card.appendChild(typeof n === 'string' ? mk('p', null, n) : n); });
    var row = mk('div', 'bk-row');
    buttons.forEach(function (b) { var bt = mk('button', 'btn ' + (b[1] || ''), b[0]); bt.type = 'button'; bt.addEventListener('click', function () { b[2](); }); row.appendChild(bt); });
    card.appendChild(row); bkOv.appendChild(card);
    bkOv.addEventListener('mousedown', function (e) { if (e.target === bkOv) bkClose(); });
    document.body.appendChild(bkOv);
    return card;
  }
  function bkApply(data) {
    var cur = bkRaw();
    try { if (cur) localStorage.setItem(KEY + '.undo', cur); localStorage.setItem(KEY, JSON.stringify(data)); }
    catch (e) { bkDialog(T('bk.loadFail'), [T('bk.loadFailText')], [[T('close'), 'go', bkClose]]); return; }
    noSave = true; try { location.reload(); } catch (e2) {}
  }
  function bkOffer(text, what) {
    var r = bkParse(text);
    if (!r) { bkDialog(T('bk.notSave'), [T(what === 'file' ? 'bk.notSaveFile' : 'bk.notSaveText')], [[T('close'), 'go', bkClose]]); return; }
    var nodes = [];
    if (r.saved) { var dt = new Date(r.saved); if (!isNaN(dt.getTime())) nodes.push(T('bk.savedOn', { date: isTr() ? dt.toLocaleDateString('tr-TR') : dt.toLocaleDateString(), time: dt.toLocaleTimeString(isTr() ? ['tr-TR'] : [], { hour: '2-digit', minute: '2-digit' }) })); }
    nodes.push(mk('h3', null, T('bk.inSave'))); nodes.push(bkCountsNode(r.lines));
    nodes.push(mk('h3', null, T('bk.haveNow'))); nodes.push(bkCountsNode(bkNow()));
    nodes.push(T('bk.replaces'));
    bkDialog(T('bk.loadQ'), nodes, [[T('cancel'), '', bkClose], [T('bk.loadIt'), 'go', function () { bkApply(r.data); }]]);
  }
  function bkSaveFile() {
    closeMenu(); var t = bkText(); if (!t) return;
    var d = new Date(), pad = function (n) { return (n < 10 ? '0' : '') + n; };
    var name = 'bricks-world-save-' + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '.json';
    var ok = false;
    try {
      var url = URL.createObjectURL(new Blob([t], { type: 'application/json' })), a = document.createElement('a');
      a.href = url; a.download = name; a.style.display = 'none'; document.body.appendChild(a); a.click();
      setTimeout(function () { try { document.body.removeChild(a); URL.revokeObjectURL(url); } catch (e) {} }, 1500); ok = true;
    } catch (e) { ok = false; }
    var nodes = [ok ? T('bk.saving', { name: name }) : T('bk.noDownload'), bkCountsNode(bkNow())];
    if (ok) nodes.push(T('bk.blocked'));
    bkDialog(T(ok ? 'bk.savedTitle' : 'bk.saveFail'), nodes, [[T('close'), 'go', bkClose]]);
  }
  function bkLoadFile() {
    closeMenu();
    var inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json,text/plain'; inp.style.display = 'none';
    inp.addEventListener('change', function () {
      var f = inp.files && inp.files[0]; if (!f) return;
      var rd = new FileReader(); rd.onload = function () { bkOffer(rd.result, 'file'); }; rd.onerror = function () { bkOffer('', 'file'); }; rd.readAsText(f);
    });
    document.body.appendChild(inp); inp.click(); setTimeout(function () { try { document.body.removeChild(inp); } catch (e) {} }, 60000);
  }
  function bkCopy() {
    closeMenu(); var t = bkText(); if (!t) return;
    var ta = mk('textarea', 'bk-ta'); ta.value = t; ta.readOnly = true; ta.setAttribute('aria-label', T('bk.codeAria'));
    var note = mk('p', null, T('bk.copying'));
    bkDialog(T('bk.yourCode'), [note, ta, T('bk.keepIt')], [[T('bk.copyAgain'), '', function () { doCopy(); }], [T('close'), 'go', bkClose]]);
    function doCopy() {
      var done = function (ok) { note.textContent = ok ? T('bk.copied', { n: Math.round(t.length / 1024) }) : T('bk.copyFail'); };
      try { ta.focus(); ta.select(); } catch (e) {}
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(function () { done(true); }, function () { var ok = false; try { ok = document.execCommand('copy'); } catch (e) {} done(ok); });
      else { var ok = false; try { ok = document.execCommand('copy'); } catch (e) {} done(ok); }
    }
    doCopy();
  }
  function bkPaste() {
    closeMenu();
    var ta = mk('textarea', 'bk-ta'); ta.placeholder = T('bk.pastePh'); ta.setAttribute('aria-label', T('bk.codeAria'));
    bkDialog(T('bk.pasteTitle'), [ta], [[T('cancel'), '', bkClose], [T('bk.readIt'), 'go', function () { bkOffer(ta.value, 'text'); }]]);
    try { ta.focus(); } catch (e) {}
  }
  function bkHasUndo() { try { return !!localStorage.getItem(KEY + '.undo'); } catch (e) { return false; } }
  function bkUndo() {
    closeMenu(); var u = null; try { u = localStorage.getItem(KEY + '.undo'); } catch (e) {}
    var r = u ? bkParse(u) : null; if (!r) return;
    bkDialog(T('bk.undoQ'), [mk('h3', null, T('bk.wouldGet')), bkCountsNode(r.lines), mk('h3', null, T('bk.haveNow')), bkCountsNode(bkNow())],
      [[T('cancel'), '', bkClose], [T('bk.goBack'), 'go', function () { bkApply(r.data); }]]);
  }

  // ================================================================ menu, start screen, walk
  function openMenu() { if (el.mUndoLoad) el.mUndoLoad.hidden = !bkHasUndo(); el.menu.hidden = false; el.menuBtn.setAttribute('aria-expanded', 'true'); }
  function closeMenu() { el.menu.hidden = true; el.menuBtn.setAttribute('aria-expanded', 'false'); disarm(); }
  function disarm() { clearTimeout(armTimer); el.mReset.classList.remove('armed'); resetTexts(); }
  function resetTexts() { var a = el.mReset.classList.contains('armed'); el.mResetT.textContent = T(a ? 'menu.resetArmed' : 'menu.reset'); el.mResetS.textContent = T(a ? 'menu.resetArmedSub' : 'menu.resetSub'); }
  function resetClick() {
    if (!el.mReset.classList.contains('armed')) {
      el.mReset.classList.add('armed'); resetTexts();
      armTimer = setTimeout(disarm, 4500); return;
    }
    disarm(); closeMenu();
    edit(function () { sub.pieces = []; });
    ui.finish = false;
    goStep(0, true);
    setNote(L('note.restarted'), 'info');
    snd('erase');
  }
  // the start card: on a first visit it explains the three steps over the city and leads straight into the gatehouse; later it is "How to play"
  var startMode = 'first';
  function showStart(help) {
    startMode = help ? (screen === 'build' ? 'helpBuild' : 'helpHome') : 'first';
    el.start.hidden = false;
    el.howKeys.hidden = !help;
    startTexts();
    el.lookBtn.hidden = startMode !== 'first';
    drawStartPics();
    try { el.startBtn.focus({ preventScroll: true }); } catch (e) {}
  }
  function startTexts() {
    var first = buildings()[0];
    el.startBtn.textContent = startMode === 'helpBuild' ? T('start.back') : startMode === 'helpHome' ? T('close') : T('start.build', { name: isTr() ? D(first, 'nameAcc') || D(first, 'name') : shortName(first) });
  }
  function closeStart() {
    el.start.hidden = true;
    if (!state.seenStart) { state.seenStart = true; saveNow(); }
    if (screen === 'build') {
      try { el.view.focus({ preventScroll: true }); } catch (e) {}
      resize(); dirty.render = true; schedule(); checkHiddenSoon();
    }
  }
  function startClick() {
    soundUnlock();
    var mode = startMode;
    closeStart();
    if (mode === 'first') { var b = buildings()[0]; if (b) openSet(b.id); }
  }
  function drawStartPics() {
    var r = dpr();
    // 1: a booklet page: big step number, parts box with "2x", the model after the step
    var c1 = el.pic1; sizeCanvas(c1, 150, 100); var x = c1.getContext('2d');
    if (x) {
      x.setTransform(r, 0, 0, r, 0, 0); x.clearRect(0, 0, 150, 100);
      x.fillStyle = '#dcdbe6'; roundRect(x, 6, 6, 138, 88, 6); x.fill();
      x.fillStyle = '#1d2430'; x.font = '700 30px Fredoka, sans-serif'; x.textBaseline = 'top'; x.fillText('3', 13, 12);
      x.fillStyle = '#fff'; x.strokeStyle = '#1d2430'; x.lineWidth = 1.2; x.fillRect(36, 13, 40, 40); x.strokeRect(36, 13, 40, 40);
      var tc = document.createElement('canvas'); tc.width = 72 * r; tc.height = 44 * r;
      icon(tc, 'brick', colHex(1), [4, 3, 1], 0, 0); x.drawImage(tc, 39, 16, 34, 21);
      x.fillStyle = '#1d2430'; x.font = '800 10px Nunito, sans-serif'; x.fillText('2x', 49, 40);
      isoBox(x, 108, 72, 46, 22, 8, '#e4e0d6', 'rgba(0,0,0,.3)');
      isoBox(x, 102, 61, 24, 12, 9, colHex(1), '#1d2430');
      isoBox(x, 116, 68, 24, 12, 9, colHex(1), '#1d2430');
    }
    // 2: the brick box: tiles with counts, one found
    var c2 = el.pic2; sizeCanvas(c2, 150, 100); x = c2.getContext('2d');
    if (x) {
      x.setTransform(r, 0, 0, r, 0, 0); x.clearRect(0, 0, 150, 100);
      x.fillStyle = '#fff'; x.strokeStyle = '#cfc8ba'; x.lineWidth = 2; roundRect(x, 6, 10, 138, 82, 10); x.fill(); x.stroke();
      var tc2 = document.createElement('canvas'); tc2.width = 60 * r; tc2.height = 30 * r;
      var parts = [['brick', [2, 3, 1], 3, '12x'], ['brick', [4, 3, 1], 1, '4x'], ['plate', [4, 1, 2], 2, '2x'], ['brick', [3, 3, 1], 4, '6x'], ['slope', [2, 3, 2], 6, '3x'], ['brick', [2, 3, 1], 0, '0x']];
      parts.forEach(function (q, i) {
        var tx = 12 + (i % 3) * 43, ty = 16 + Math.floor(i / 3) * 37, hot = i === 1;
        x.fillStyle = hot ? '#e3edf9' : '#f4f1ea'; x.strokeStyle = hot ? '#2a66b8' : 'transparent'; x.lineWidth = 2; roundRect(x, tx, ty, 38, 33, 6); x.fill(); if (hot) x.stroke();
        if (!kind(q[0])) return;
        tc2.getContext('2d').clearRect(0, 0, tc2.width, tc2.height);
        icon(tc2, q[0], colHex(q[2]), q[1], 0, 0);
        x.globalAlpha = q[3] === '0x' ? 0.35 : 1; x.drawImage(tc2, tx + 1, ty + 1, 36, 18); x.globalAlpha = 1;
        x.fillStyle = q[3] === '0x' ? '#9a9a9a' : '#1d2430'; x.font = '800 10px Nunito, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'top'; x.fillText(q[3], tx + 19, ty + 21); x.textAlign = 'start';
      });
      x.strokeStyle = '#1d2430'; x.lineWidth = 4; x.beginPath(); x.arc(84, 38, 13, 0, 7); x.stroke();
      x.lineWidth = 6; x.lineCap = 'round'; x.beginPath(); x.moveTo(94, 48); x.lineTo(106, 60); x.stroke(); x.lineCap = 'butt';
    }
    // 3: the glowing outline and the brick going in
    var c3 = el.pic3; sizeCanvas(c3, 150, 100); x = c3.getContext('2d');
    if (x) {
      x.setTransform(r, 0, 0, r, 0, 0); x.clearRect(0, 0, 150, 100);
      isoBox(x, 75, 78, 44, 22, 18, null, '#36c6e8');
      isoBox(x, 75, 44, 44, 22, 18, colHex(1), 'rgba(0,0,0,.35)');
      x.strokeStyle = '#3a8f4b'; x.fillStyle = '#3a8f4b'; x.lineWidth = 3; x.beginPath(); x.moveTo(128, 30); x.lineTo(128, 62); x.stroke();
      x.beginPath(); x.moveTo(121, 58); x.lineTo(135, 58); x.lineTo(128, 68); x.fill();
    }
  }
  function roundRect(x, a, b, w, h, rr) { x.beginPath(); x.moveTo(a + rr, b); x.arcTo(a + w, b, a + w, b + h, rr); x.arcTo(a + w, b + h, a, b + h, rr); x.arcTo(a, b + h, a, b, rr); x.arcTo(a, b, a + w, b, rr); x.closePath(); }
  function isoBox(x, cx, by, w, d, h, fill, stroke) {
    var A = [cx - w / 2, by - d / 4], B = [cx + w / 2 - d / 2, by + d / 4], Cc = [cx + w / 2, by - d / 4 + 0], D = [cx + d / 2 - w / 2 + w / 2 - d / 2, by - d / 2];
    var top = [[cx - w / 2, by - h], [cx, by - h + d / 2], [cx + w / 2, by - h], [cx, by - h - d / 2]];
    var front = [[cx - w / 2, by - h], [cx, by - h + d / 2], [cx, by + d / 2], [cx - w / 2, by]];
    var side = [[cx, by - h + d / 2], [cx + w / 2, by - h], [cx + w / 2, by], [cx, by + d / 2]];
    [[top, 1.12], [front, 0.82], [side, 0.68]].forEach(function (f) {
      x.beginPath(); f[0].forEach(function (p, i) { if (i) x.lineTo(p[0], p[1]); else x.moveTo(p[0], p[1]); }); x.closePath();
      if (fill) { x.fillStyle = shade(fill, f[1]); x.fill(); }
      else { x.fillStyle = 'rgba(54,198,232,.15)'; x.fill(); x.setLineDash([4, 3]); }
      x.strokeStyle = stroke; x.lineWidth = fill ? 1 : 2.5; x.stroke(); x.setLineDash([]);
    });
    void A; void B; void Cc; void D;
  }
  function shade(hex, f) { var n = parseInt(String(hex).replace('#', ''), 16); return 'rgb(' + [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(function (v) { return Math.min(255, Math.round(v * f)); }).join(',') + ')'; }

  // ================================================================ screens: home (the city), building, walking
  function shortName(b) { var n = String((b && b.name) || 'set'); return b && b.properName ? n : n.replace(/^castle\s+/i, '').toLowerCase(); }   // version 4: a proper name keeps its capitals
  function setTitle(b) { return String((b && D(b, 'name')) || 'Set'); }
  // bricks out of the box (never more than the box holds), the box size, and how closely the set matches its booklet
  function setNumbers(b, pieces) {
    var total = b.pieces.length, left = null, match = 0;
    if (has(C, 'remaining')) { try { left = C.remaining(b, pieces); } catch (e) { left = null; } }
    var out = 0;
    if (left) { var inBox = 0; Object.keys(left).forEach(function (k) { inBox += Math.max(0, left[k]); }); out = total - inBox; }
    else out = Math.min(total, pieces.length);
    if (has(C, 'progress')) { try { var p = C.progress(b, pieces); match = p && isFinite(p.match) ? p.match : 0; } catch (e) { match = 0; } }
    return { out: out, total: total, match: match };
  }
  function isFinished(b, pieces) { if (!b) return false; var n = setNumbers(b, pieces); return n.total > 0 && n.out >= n.total && n.match >= 0.9999; }

  function showScreen(name) {
    screen = name;
    el.home.hidden = name !== 'home';
    el.build.hidden = name !== 'build';
    el.walkView.hidden = name !== 'walk';
    document.body.dataset.screen = name;
  }
  // ---- the building screen for one set
  function stashSet() {
    if (!curId) return;
    clearTimeout(camRestTimer);
    if (gl && building && !camPending) sub.cam = camNow();
    sub.page = curPage();
    RT[curId] = { undo: undoStack, redo: redoStack, sel: sel, lastOri: lastOri, finish: ui.finish, pics: pics, views: views, vstate: vstate, scroll: el.box ? el.box.scrollLeft : 0 };
    savedUI.sets[curId] = uiOfSet();
  }
  function camNow() { return { yaw: +cam.yaw.toFixed(4), pitch: +cam.pitch.toFixed(4), dist: +cam.dist.toFixed(3), tx: +cam.tx.toFixed(3), ty: +cam.ty.toFixed(3), tz: +cam.tz.toFixed(3) }; }
  function enterSet(id) {
    if (!buildingById(id)) id = buildings().length ? buildings()[0].id : id;
    if (curId === id && building) return;
    stashSet();
    closeLightbox(); closeChapters(); hideHover(); resetNudge();
    note = null; hoverNote = null; clearTimeout(picTimer); picTimer = 0; picQueue = [];
    curId = id; state.current = id; sub = subOf(state, id); lastPlaced = '';
    loadBuilding(); loadInventory(); makePages();
    var r = RT[id];
    if (r) { undoStack = r.undo; redoStack = r.redo; sel = r.sel; lastOri = r.lastOri; ui.finish = r.finish; pics = r.pics; views = r.views; vstate = r.vstate; }
    else {
      undoStack = []; redoStack = []; pics = {}; views = null; vstate = null; lastOri = {};
      sel = { k: 'brick', si: 0, r: 0, u: 0, c: 1, none: true };
      ui.finish = pages.length > 0 && sub.page >= pages.length;
      var u = savedUI.sets[id];
      if (u && typeof u === 'object') {
        if (u.sel && kind(u.sel.k) && !u.sel.none) {
          sel.k = u.sel.k; sel.si = clamp(u.sel.si | 0, 0, sizesOf(kind(sel.k)).length - 1);
          sel.r = u.sel.r | 0; sel.u = u.sel.u ? 1 : 0; sel.c = clamp(u.sel.c | 0, 0, colors().length - 1); sel.none = false;
        }
        if (u.lastOri && typeof u.lastOri === 'object') Object.keys(u.lastOri).forEach(function (k) { var o = u.lastOri[k]; if (Array.isArray(o)) lastOri[k] = [o[0] | 0, o[1] ? 1 : 0]; });
        if (u.finish) ui.finish = true;
      }
    }
    if (!sel.none && !invByKey[selKey()]) sel.none = true;
    buildVer++; occCache = null; stCache = { ver: -1 }; progCache = { ver: -1, v: null }; remCache = { ver: -1, v: null }; bookKey = ''; noteKey = '#';
    if (gl) { gl.outCache = {}; setGround(); }
    dirty.world = dirty.outlines = dirty.compare = dirty.render = dirty.hover = true;
    el.undoBtn.disabled = !undoStack.length; el.redoBtn.disabled = !redoStack.length;
    setNameTexts();
    renderBox(); renderHand(); renderGuide();
    if (r && r.scroll) el.box.scrollLeft = r.scroll;
    camPending = true;
  }
  function setNameTexts() { el.setName.textContent = setTitle(building); el.setName.title = building && building.blurb ? D(building, 'blurb') : ''; }
  // the camera of a set is restored (or the step framed) once the building screen has its size
  var camPending = false;
  function applySetCamera() {
    if (!gl || !camPending) return;
    resize();
    if (!gl.w) return;
    camPending = false;
    var c = sub.cam;
    cam.anim = null; cam.name = null; setViewBtns(null);
    if (c && isFinite(c.yaw) && isFinite(c.pitch) && isFinite(c.dist) && isFinite(c.tx) && isFinite(c.ty) && isFinite(c.tz)) {
      cam.yaw = c.yaw; cam.pitch = clamp(c.pitch, -0.05, 1.5605); cam.dist = clamp(c.dist, 4, MAXD);
      cam.tx = clamp(c.tx, -10, PW + 10); cam.ty = c.ty; cam.tz = clamp(c.tz, -10, PD + 10);
    } else frameStep(true);
    dirty.render = true; schedule();
  }
  function openSet(id) {
    enterSet(id);
    showScreen('build');
    gl && (gl.w = 0);
    applySetCamera();
    keepInView(el.box, tileOf(selKey())); navMark();
    dirty.render = dirty.hover = true; schedule(); checkHiddenSoon();
    saveSoon();
    try { el.view.focus({ preventScroll: true }); } catch (e) {}
  }
  function goHome() {
    if (screen === 'build') { stashSet(); hideHover(); closeLightbox(); closeChapters(); closeMenu(); var hm = C.cityOf && C.cityOf(curId); if (hm) state.city = hm.id; }   // version 15: the map this set stands on
    showScreen('home');
    renderHome();
    saveNow();
    snd('click');
  }

  // ---- the home screen: the city picture, a card per plot, "Walk in the city"
  var homePics = {}, homeQueue = [], homeTimer = 0, mapTimer = 0;
  // version 15: the maps, the selected one (state.city) and the one a set stands on
  function mapNow() { return C && C.cityById && state ? C.cityById(state.city) || C.CITY : C && C.CITY || null; }
  function selectMap(id, quiet) {
    if (!C || !C.cityById || !C.cityById(id)) return;
    var same = state.city === id; state.city = id;
    if (screen !== 'home') return;
    if (!same) { renderHome(true); el.plots.scrollTop = 0; saveSoon(); }
    if (!quiet) snd('click');
  }
  function renderMapRow() {
    if (!el.mapRow) return;
    var maps = C && C.CITIES || [], now = mapNow(), had = document.activeElement && el.mapRow.contains(document.activeElement) ? document.activeElement.dataset.map : null;
    el.mapRow.hidden = maps.length < 2; el.mapRow.innerHTML = '';
    maps.forEach(function (m) {
      var b = mk('button', 'mapbtn'); b.type = 'button'; b.dataset.map = m.id; b.setAttribute('aria-pressed', String(m === now));
      if (has(R, 'mapIcon')) b.innerHTML = R.mapIcon(m.id);
      b.appendChild(mk('span', null, D(m, 'name')));
      vehicleMarks(b, m.id);
      b.addEventListener('click', function () { soundUnlock(); selectMap(m.id); });
      el.mapRow.appendChild(b); if (had === m.id) b.focus();
    });
  }
  // version 16: a small car and/or boat (version 17: and plane) on the button of the map that vehicle is in (once its set is finished)
  var VMARK = {
    car: '<path d="M1.5 12.2V9.4q0-1 1-1.2l2.3-.4L7 4.6Q7.4 4 8.1 4h5.3q.7 0 1.2.6l2.4 3 3.2.6q1.3.3 1.3 1.6v2.4z"/><circle cx="6.4" cy="12.4" r="2.3"/><circle cx="16.8" cy="12.4" r="2.3"/><path d="M8.3 5.4h2.5v2.3H6.7zM12 5.4h1.6l1.8 2.3H12z" fill="#fff"/><circle cx="6.4" cy="12.4" r=".9" fill="#fff"/><circle cx="16.8" cy="12.4" r=".9" fill="#fff"/>',
    boat: '<path d="M1.5 9h20l-3 5.2h-14z"/><path d="M6 4.6h6v3.6H6zM14 1.2h1.1v7H14z"/><path d="M15.1 1.2l4.4 1.9-4.4 1.9z"/><path d="M7.4 5.7h1.4V7H7.4zM9.8 5.7h1.4V7H9.8z" fill="#fff"/>',
    plane: '<path d="M2.2 1.6h2.9l2.5 4.2h8.2q3.4 0 3.9 2.5.2 1.7-2 1.9l-10.4.6Q3.9 10.7 3 8z"/><path d="M8.2 9.2h6.6l-3.4 5H8.7z"/><path d="M20.2 3.4h1.1v10h-1.1z"/><path d="M12.6 5.9q.3-2.3 2.6-2.3v2.3z"/><path d="M8.6 7.4h4.8v1H8.6z" fill="#fff"/>'
  };
  function vehicleMarks(btn, map) {
    if (!C || !C.vehicleState) return;
    var box = null;
    buildings().filter(function (b) { return b.vehicle; }).sort(function (a, b) { var o = { car: 0, boat: 1, plane: 2 }; return o[a.vehicle.type] - o[b.vehicle.type]; }).forEach(function (b) {
      var q = null; try { q = C.vehicleState(state, b.id); } catch (e) {}
      if (!q || (q.city || 'home') !== map) return;
      var t = b.vehicle.type, txt = T('home.' + t + 'Here'), m = mk('i', 'vmark v' + t);
      m.title = txt; m.setAttribute('role', 'img'); m.setAttribute('aria-label', txt); m.dataset.v = t;
      m.innerHTML = '<svg viewBox="0 0 23 16" aria-hidden="true" focusable="false" fill="currentColor">' + VMARK[t] + '</svg>';
      if (!box) { box = mk('span', 'vmarks'); btn.appendChild(box); }
      box.appendChild(m);
    });
  }
  function plotsList() {
    var m = mapNow(), CI = m && Array.isArray(m.plots) ? m.plots.filter(function (p) { return !p.plain; }) : null;
    if (CI) return CI;
    return buildings().map(function (b, i) { return { id: 'plot' + (i + 1), set: b.id, name: b.name }; });   // before the city exists: one plot per set
  }
  function renderHome(later) {
    if (!state) return;
    if (C && C.homeUnfinished) C.homeUnfinished(state);   // version 16: a vehicle taken apart again is on its plot in Home Town
    renderMapRow();
    var list = el.plots; list.innerHTML = '';
    var seen = {};
    plotsList().forEach(function (pl) {
      var b = pl.set ? buildingById(pl.set) : null;
      if (pl.set && !b) b = null;
      if (b && seen[b.id]) b = null;
      if (b) seen[b.id] = 1;
      if (!b) {
        var e = mk('div', 'pcard empty'); e.appendChild(mk('span', 'pname', D(pl, 'name') || T('home.emptyPlot')));
        list.appendChild(e); return;
      }
      var q = subOf(state, b.id), n = setNumbers(b, q.pieces), fin = n.total > 0 && n.out >= n.total && n.match >= 0.9999;
      var card = mk('article', 'pcard set'); card.dataset.id = b.id;
      var pic = mk('button', 'ppic' + (homePics[b.id] ? '' : ' loading')); pic.type = 'button'; pic.title = T('home.open', { name: isTr() ? D(b, 'name') : shortName(b) });
      var img = mk('img'); img.alt = ''; if (homePics[b.id]) img.src = homePics[b.id]; pic.appendChild(img);
      pic.addEventListener('click', function () { soundUnlock(); snd('click'); openSet(b.id); });
      card.appendChild(pic);
      var info = mk('div', 'pinfo');
      info.appendChild(mk('h3', null, setTitle(b)));
      if (b.blurb) info.appendChild(mk('p', 'pblurb', D(b, 'blurb')));
      var cnt = mk('p', 'pcount');
      var bt2 = T('home.bricks').split('{n}'); if (bt2[0]) cnt.appendChild(document.createTextNode(bt2[0])); cnt.appendChild(mk('b', 'num', String(n.total))); cnt.appendChild(document.createTextNode(bt2[1] || ''));
      info.appendChild(cnt);
      if (n.out > 0) {
        var pr = mk('div', 'pprog');
        pr.appendChild(mk('span', 'num', T('home.out', { n: n.out, total: n.total })));
        var bar = mk('span', 'pbar2'), fill = mk('i'); fill.style.width = Math.round(100 * n.out / Math.max(1, n.total)) + '%'; bar.appendChild(fill); pr.appendChild(bar);
        info.appendChild(pr);
      }
      if (fin) info.appendChild(mk('p', 'pfin', T('home.finished')));
      card.appendChild(info);
      var go = mk('button', 'btn go pgo', T(n.out > 0 ? 'home.keep' : 'home.build')); go.type = 'button';
      go.addEventListener('click', function () { soundUnlock(); snd('click'); openSet(b.id); });
      card.appendChild(go);
      list.appendChild(card);
      if (!homePics[b.id] && homeQueue.indexOf(b.id) < 0) homeQueue.push(b.id);
    });
    // another map: the cards and the pressed button show at once, its picture (which has to be built) a moment later
    clearTimeout(mapTimer); mapTimer = 0;
    if (later) { el.cityPic.classList.add('changing'); mapTimer = setTimeout(drawCity, 40); } else drawCity();
    if (homeQueue.length && !homeTimer) homeTimer = setTimeout(homePicTick, 60);
    if (!clockTimer) clockTimer = setInterval(clockTick, 5000);
  }
  // version 13: the city picture shows the time on a placed clock dial (Big Ben): drawn again when the minute has changed, only while the
  // home screen is open and only when there is such a dial
  var clockTimer = 0, clockMin = -1;
  function clockTick() {
    if (screen !== 'home' || document.hidden) return;
    var m = new Date().getMinutes(); if (m === clockMin) return;
    if (has(R, 'clockShown') && R.clockShown(state, mapNow())) drawCity(); else clockMin = m;
  }
  // the box picture of a set: the finished model, as on the lid of a real box
  function homePicTick() {
    homeTimer = 0;
    var id = homeQueue.shift(); if (!id) return;
    var b = buildingById(id), url = '';
    if (b && has(R, 'modelPicture')) {
      try {
        var h = R.modelPicture(b.pieces, b.pieces.map(function () { return true; }));
        if (h) { var cv = document.createElement('canvas'); cv.width = 360; cv.height = 240; h.draw(cv, frontYawOf(b) - Math.PI / 4, 0.55); h.dispose(); url = cv.toDataURL('image/png'); }
      } catch (e) { url = ''; }
    }
    homePics[id] = url || 'none';
    var card = el.plots.querySelector('.pcard[data-id="' + id + '"] .ppic');
    if (card) { card.classList.remove('loading'); if (url) card.querySelector('img').src = url; else card.classList.add('nopic'); }
    if (homeQueue.length) homeTimer = setTimeout(homePicTick, 30);
  }
  function drawCity() {
    var box = el.cityPic, cv = el.cityCanvas;
    if (!box || screen !== 'home') return;
    clockMin = new Date().getMinutes();
    var w = Math.max(50, box.clientWidth), h = Math.max(50, box.clientHeight), k = Math.min(2, window.devicePixelRatio || 1);
    var W = Math.round(w * k), H = Math.round(h * k), src = null;
    if (has(R, 'cityPicture')) { try { src = R.cityPicture(state, W, H, mapNow()); } catch (e) { src = null; if (window.console) console.warn('Bricks World: cityPicture failed', e); } }
    box.classList.remove('changing');
    if (cv.width !== W) cv.width = W; if (cv.height !== H) cv.height = H;
    var x = cv.getContext('2d'); if (!x) return;
    x.clearRect(0, 0, W, H);
    if (src && src.width) {
      var f = Math.min(W / src.width, H / src.height), dw = src.width * f, dh = src.height * f;
      x.drawImage(src, (W - dw) / 2, (H - dh) / 2, dw, dh);
      box.classList.remove('waiting');
    } else { drawCityFallback(x, W, H); box.classList.add('waiting'); }
    dbg.city = (dbg.city || 0) + 1;
  }
  // until the real city picture exists: the plots as a plan, each set's bricks seen from above
  function drawCityFallback(x, W, H) {
    var CI = mapNow(); if (CI && !CI.size) CI = null;
    x.fillStyle = '#9ccc7d'; x.fillRect(0, 0, W, H);
    if (!CI) return;
    var k = Math.min(W / CI.size.w, H / CI.size.d) * 0.96, ox = (W - CI.size.w * k) / 2, oz = (H - CI.size.d * k) / 2;
    x.fillStyle = '#d6c49b'; (CI.road || []).forEach(function (r) { x.fillRect(ox + r.x * k, oz + r.z * k, r.w * k, r.d * k); });
    (CI.plots || []).forEach(function (p) {
      x.fillStyle = p.set ? '#3e9a4f' : '#6cb26c'; x.fillRect(ox + p.x * k, oz + p.z * k, p.w * k, p.d * k);
      var q = p.set && state.sets[p.set] ? state.sets[p.set].pieces : [];
      q.slice().sort(function (a, b) { return a.y + a.sy - b.y - b.sy; }).forEach(function (pc) { x.fillStyle = colHex(pc.c); x.fillRect(ox + (p.x + pc.x) * k, oz + (p.z + pc.z) * k, pc.sx * k, pc.sz * k); });
    });
  }

  // ---- walking in the city (from the home screen, or from a set's plot)
  function startWalk(fromScreen, auto) {
    if (!auto) soundUnlock();
    if (!BF.walk || typeof BF.walk.start !== 'function') { if (screen === 'build') setNote(L('note.walkNotReady'), 'info'); return; }
    var from = fromScreen || screen;
    if (from === 'build') stashSet();
    walkFrom = from === 'build' ? 'build' : 'home';
    walking = true;
    hideHover(); closeLightbox(); closeChapters();
    showScreen('walk');
    saveNow();
    // "Walk inside" starts at this set's plot (the plot's id; the set's id when there is no city yet)
    var at = undefined;
    // (version 15: on the map that set stands on; "Walk in the city" walks the selected map. auto: the page was reloaded during a walk)
    if (walkFrom === 'build' && curId) at = curId;
    var opts = { container: el.walkView, state: state, save: saveNow, onExit: exitWalk, city: state.city, resume: !!auto };
    // after a journey "Back" leads to the home screen, on the map where the player is now
    opts.onTravel = function () { walkFrom = 'home'; };
    if (at) opts.at = at;
    // for a walk that does not know the city yet: this set's own plate
    var wid = (walkFrom === 'build' && curId) || state.current || 'gatehouse'; opts.pieces = subOf(state, wid).pieces.slice(); opts.building = buildingById(wid);
    try { BF.walk.start(opts); }
    catch (e) {
      if (window.console) console.warn('Bricks World: walk failed to start', e);
      exitWalk();
      if (screen === 'build') setNote(L('note.walkFailed'), 'warn');
    }
  }
  function exitWalk() {
    if (!walking) return;
    walking = false;
    try { if (BF.walk && BF.walk.stop) BF.walk.stop(); } catch (e) {}
    el.walkView.innerHTML = '';
    soundApply();
    if (walkFrom === 'build' && curId) {
      showScreen('build');
      try { if (gl && gl.sky && gl.sky.setDay) gl.sky.setDay(state.day !== false, true); } catch (e) {}
      if (gl) { gl.w = 0; resize(); dirty.world = true; dirty.render = true; schedule(); }
      try { el.walkBtn.focus({ preventScroll: true }); } catch (e) {}
    } else {
      showScreen('home'); renderHome();
      try { el.cityWalkBtn.focus({ preventScroll: true }); } catch (e) {}
    }
    saveNow();
  }

  // ================================================================ language (version 6): the switch updates every text at once; nothing else changes
  function langBtns() {
    var l = I ? I.lang() : 'en';
    Array.prototype.forEach.call(document.querySelectorAll('button[data-lang]'), function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-lang') === l)); });
  }
  function setLanguage(l) {
    if (!I || !state) return;
    l = l === 'tr' ? 'tr' : 'en';
    state.lang = l; saveSoon();
    if (!I.setLang(l)) langBtns();
  }
  function relang() {
    if (!state) return;
    try { I.applyStatic(document); } catch (e) {}
    langBtns(); soundApply(); resetTexts();
    if (!el.start.hidden) startTexts();
    if (curId && building) {
      var sc = el.box.scrollLeft;
      setNameTexts(); renderBox(); el.box.scrollLeft = sc; navMark();
      bookKey = ''; noteKey = '#'; renderGuide();
      if (chaptersOpen()) fillChapters();
      if (lb && el.lbZoom) el.lbZoom.textContent = T('pct', { n: Math.round(lb.zoom * 100) });
      dirty.hover = true; dirty.render = true; schedule();
    }
    if (screen === 'home') renderHome();
    saveSoon();
  }

  // ================================================================ init
  function grab() {
    ['build', 'walkView', 'home', 'plots', 'cityPic', 'cityCanvas', 'mapRow', 'cityWalkBtn', 'homeHow', 'homeSound', 'cityBtn', 'setName',
      'progBricks', 'progBar', 'walkBtn', 'soundBtn', 'photoBtn', 'menuBtn', 'menu', 'mHow', 'mReset', 'mResetT', 'mResetS', 'mSave', 'mLoad', 'mCopy', 'mPaste', 'mUndoLoad', 'gfxAuto', 'gfxLow', 'gfxHigh',
      'guide', 'page', 'chStrip', 'rows', 'pagePrev', 'pageNext', 'pageNo', 'chBtn', 'chPop', 'chList',
      'finish', 'finTitle', 'finPic', 'finPct', 'finBar', 'finList', 'finWalk', 'helpFind',
      'view', 'gl', 'labels', 'undoBtn', 'redoBtn', 'eraseBtn', 'compareBtn', 'v3d', 'vTop', 'vFront', 'vSide', 'showStepBtn', 'vhelp', 'vnote', 'nogl', 'slidePad',
      'lightbox', 'lbCanvas', 'lbNo', 'lbClose', 'lbIn', 'lbOut', 'lbZoom',
      'tray', 'hand', 'handIcon', 'handCount', 'handName', 'turnBtn', 'flipBtn', 'box', 'boxNav',
      'start', 'howKeys', 'startBtn', 'lookBtn', 'pic1', 'pic2', 'pic3'].forEach(function (id) { el[id] = $(id); });
    el.vlabel = mk('div', 'vlabel'); el.vlabel.hidden = true; el.labels.appendChild(el.vlabel);
  }
  function wire() {
    el.walkBtn.addEventListener('click', function () { startWalk('build'); });
    el.finWalk.addEventListener('click', function () { startWalk('build'); });
    el.cityWalkBtn.addEventListener('click', function () { startWalk('home'); });
    el.cityBtn.addEventListener('click', goHome);
    el.homeHow.addEventListener('click', function () { showStart(true); snd('click'); });
    function toggleSound() { state.sound = !state.sound; soundUnlock(); soundApply(); saveSoon(); snd('click'); }
    el.soundBtn.addEventListener('click', toggleSound);
    if (el.photoBtn) { if (!BF.photo || !BF.photo.open) el.photoBtn.hidden = true; el.photoBtn.addEventListener('click', function (e) { e.stopPropagation(); soundUnlock(); enterPhoto(); }); }
    el.homeSound.addEventListener('click', toggleSound);
    el.menuBtn.addEventListener('click', function (e) { e.stopPropagation(); if (el.menu.hidden) openMenu(); else closeMenu(); });
    document.addEventListener('click', function (e) {
      if (!el.menu.hidden && !el.menu.contains(e.target) && e.target !== el.menuBtn) closeMenu();
      if (chaptersOpen() && !el.chPop.contains(e.target) && e.target !== el.chBtn && !el.chBtn.contains(e.target)) closeChapters();
    });
    el.mHow.addEventListener('click', function () { closeMenu(); showStart(true); });
    Array.prototype.forEach.call(document.querySelectorAll('button[data-lang]'), function (b) {
      b.addEventListener('click', function (e) { e.stopPropagation(); setLanguage(b.getAttribute('data-lang')); snd('click'); });
    });
    el.mReset.addEventListener('click', function (e) { e.stopPropagation(); resetClick(); });
    if (el.mSave) el.mSave.addEventListener('click', bkSaveFile);
    if (el.mLoad) el.mLoad.addEventListener('click', bkLoadFile);
    if (el.mCopy) el.mCopy.addEventListener('click', bkCopy);
    if (el.mPaste) el.mPaste.addEventListener('click', bkPaste);
    if (el.mUndoLoad) el.mUndoLoad.addEventListener('click', bkUndo);
    window.addEventListener('keydown', function (e) { if (bkOv && e.key === 'Escape') { e.stopPropagation(); bkClose(); } }, true);
    [['gfxAuto', 'auto'], ['gfxLow', 'low'], ['gfxHigh', 'high']].forEach(function (a) { el[a[0]].addEventListener('click', function (e) { e.stopPropagation(); state.gfx = a[1]; applyGfx(); saveSoon(); }); });
    el.pagePrev.addEventListener('click', function () { turnPage(-1); });
    el.pageNext.addEventListener('click', function () { turnPage(1); });
    el.chBtn.addEventListener('click', function (e) { e.stopPropagation(); if (chaptersOpen()) closeChapters(); else openChapters(); });
    el.lightbox.addEventListener('pointerdown', lbDown);
    el.lightbox.addEventListener('pointermove', lbMove);
    el.lightbox.addEventListener('pointerup', lbUp);
    el.lightbox.addEventListener('pointercancel', lbUp);
    el.lightbox.addEventListener('wheel', lbWheel, { passive: false });
    el.lightbox.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    if (el.lbClose) el.lbClose.addEventListener('click', function (e) { e.stopPropagation(); closeLightbox(); });
    if (el.lbIn) el.lbIn.addEventListener('click', function (e) { e.stopPropagation(); lbZoomAt(1.5); });
    if (el.lbOut) el.lbOut.addEventListener('click', function (e) { e.stopPropagation(); lbZoomAt(1 / 1.5); });
    el.showStepBtn.addEventListener('click', function () { frameStep(false); snd('click'); });
    el.helpFind.addEventListener('change', function () { ui.help = el.helpFind.checked; renderGuide(); saveSoon(); snd('click'); });
    el.undoBtn.addEventListener('click', undo);
    el.redoBtn.addEventListener('click', redo);
    el.eraseBtn.addEventListener('click', function () { setTool(ui.tool === 'erase' ? 'place' : 'erase'); });
    el.compareBtn.addEventListener('click', function () {
      ui.compare = !ui.compare; el.compareBtn.setAttribute('aria-pressed', String(ui.compare));
      note = null; dirty.outlines = dirty.compare = true; schedule(); renderStatus(); saveSoon(); snd('click');
    });
    [['v3d', '3d'], ['vTop', 'top'], ['vFront', 'front'], ['vSide', 'side']].forEach(function (a) { el[a[0]].addEventListener('click', function () { setView(a[1], false); snd('click'); }); });
    if (el.slidePad) Array.prototype.forEach.call(el.slidePad.querySelectorAll('button'), function (b) {
      b.addEventListener('click', function () { var d = b.dataset.d; slideLast(d === 'r' ? 1 : d === 'l' ? -1 : 0, d === 'u' ? 1 : d === 'd' ? -1 : 0); });
    });
    el.turnBtn.addEventListener('click', turn);
    el.flipBtn.addEventListener('click', flip);
    el.startBtn.addEventListener('click', startClick);
    el.lookBtn.addEventListener('click', function () { closeStart(); startWalk('home'); });
    el.box.addEventListener('scroll', function () { if (!navRaf) navRaf = requestAnimationFrame(function () { navRaf = 0; navMark(); }); }, { passive: true });
    el.box.addEventListener('wheel', function (e) {   // a mouse wheel over the box slides it sideways
      if (el.box.scrollWidth <= el.box.clientWidth + 2 || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault(); el.box.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 16 : 1);
    }, { passive: false });
    var v = el.gl;
    v.addEventListener('pointerdown', onDown);
    v.addEventListener('pointermove', onMove);
    v.addEventListener('pointerup', onUp);
    v.addEventListener('pointercancel', onCancel);
    v.addEventListener('pointerleave', onLeave);
    v.addEventListener('wheel', onWheel, { passive: false });
    v.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    document.addEventListener('keydown', onKey);
    document.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', function () { pointer.alt = false; });
    window.addEventListener('resize', function () {
      resize(); placeLabel();
      if (screen === 'home') { clearTimeout(cityTimer); cityTimer = setTimeout(drawCity, 120); }
      if (screen === 'build' && curId) { renderGuide(); keepInView(el.box, tileOf(selKey())); }
    });
    if (typeof ResizeObserver !== 'undefined') { try { new ResizeObserver(function () { resize(); applySetCamera(); }).observe(el.view); } catch (e) {} }
    window.addEventListener('beforeunload', saveNow);
    window.addEventListener('pagehide', saveNow);
    document.addEventListener('visibilitychange', function () { if (document.hidden) saveNow(); });
  }
  var navRaf = 0, cityTimer = 0;
  function init() {
    grab();
    C = BF.core || null; R = BF.render || null;
    if (!C || !C.KINDS) {
      el.plots.textContent = T('home.noFiles');
      showScreen('home');
      return;
    }
    GX = C.GX || GX; GY = C.GY || GY; GZ = C.GZ || GZ; LY = C.LY || LY;
    detectOcc();
    load();
    if (I) { I.applyStatic(document); I.onChange(relang); }
    langBtns(); resetTexts();
    wire();
    el.helpFind.checked = ui.help;
    el.compareBtn.setAttribute('aria-pressed', String(ui.compare));
    soundApply();
    var ok = initGL();
    if (!ok) { el.nogl.hidden = false; el.vhelp.hidden = true; }
    enterSet(state.current);
    var s0 = screen;
    if (s0 === 'build') openSet(curId);
    else if (s0 === 'walk') { showScreen(walkFrom === 'build' ? 'build' : 'home'); if (walkFrom === 'home') renderHome(); startWalk(walkFrom, true); }
    else { showScreen('home'); renderHome(); }
    if (!state.seenStart) showStart(false);
    dbg.ready = true;
  }

  BF.ui = {
    init: init,
    refresh: function () { dirty.world = dirty.outlines = dirty.compare = dirty.render = true; renderGuide(); schedule(); },
    _dbg: dbg,
    _t: {
      // version 8: how many turning groups the building screen's 3D view holds (it must be 0: the sails stand still here)
      spinning: function () { var n = 0; if (gl && gl.scene) gl.scene.traverse(function (o) { if (o.name === 'spin') n++; }); return n; },
      // version 9: how many objects of the building screen are drawn sheared (a leaning set leans only in the city and walk mode)
      leaning: function () { var n = 0, all = 0; if (gl && gl.scene) { gl.scene.updateMatrixWorld(true); gl.scene.traverse(function (o) { all++; var e = o.matrixWorld.elements, lx = Math.hypot(e[0], e[1], e[2]), ly = Math.hypot(e[4], e[5], e[6]); if (lx > 1e-9 && ly > 1e-9 && Math.abs(e[0] * e[4] + e[1] * e[5] + e[2] * e[6]) / (lx * ly) > 1e-4) n++; }); } return { objects: all, sheared: n }; },
      state: function () { return state; },
      sub: function () { return sub; },
      screen: function () { return screen; },
      cur: function () { return curId; },
      undoLen: function () { return [undoStack.length, redoStack.length]; },
      plate: function () { return [PW, PD]; },
      openSet: function (id) { openSet(id); },
      chapters: function () { return chapterRanges(); },
      picsFor: function () { return Object.keys(pics).map(Number); },
      queue: function () { return picQueue.slice(); },
      sel: function () { return clone(sel); },
      ui: function () { return clone(ui); },
      steps: function () { return steps.length; },
      hover: function () { return hover ? { mode: hover.mode, g: hover.g ? clone(hover.g) : null, exact: !!hover.exact, bad: !!hover.bad, idx: hover.idx } : null; },
      outlines: function () { return outlines.map(function (o) { return { E: clone(o.E), cur: o.cur, si: o.si, i: o.i }; }); },
      status: function (i) { return clone(stepSt(i == null ? sub.step : i)); },
      prog: function () { return clone(prog()); },
      hidden: function () { return hiddenOutlines; },
      cam: function () { return { yaw: cam.yaw, pitch: cam.pitch, dist: cam.dist, tx: cam.tx, ty: cam.ty, tz: cam.tz, anim: !!cam.anim }; },
      // version 12: photo mode in the building screen
      photo: function () { return photo ? { night: photo.night, fov: photo.fov, ghost: gl.ghostG.visible, hover: !!hover, label: !el.vlabel.hidden, camFov: gl.camera.fov, w: gl.w, h: gl.h } : null; },
      enterPhoto: function () { enterPhoto(); },
      // screen point (client px) of a view-space point, for tests that then use the real mouse
      project: function (x, y, z) {
        if (!gl) return null; applyCamera();
        var v = new THREE.Vector3(x, y, z).project(gl.camera), r = el.view.getBoundingClientRect();
        return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height, z: v.z };
      },
      // client px of the visible top-centre of a piece (grid coords) or null when it is hidden
      pieceScreen: function (p) {
        if (!gl) return null; applyCamera();
        var cs = cellsOf(p), top = -1; cs.forEach(function (c) { if (c.y > top) top = c.y; });
        var tops = cs.filter(function (c) { return c.y === top; });
        var cx = 0, cz = 0; tops.forEach(function (c) { cx += c.x + 0.5; cz += c.z + 0.5; }); cx /= tops.length; cz /= tops.length;
        var v = new THREE.Vector3(cx, vy(top + 1) - 0.02, cz).project(gl.camera), r = el.view.getBoundingClientRect();
        return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
      },
      sel2: function () { return { none: sel.none, key: selKey(), r: sel.r, u: sel.u }; },
      box: function () { return Array.prototype.map.call(el.box.querySelectorAll('.tile'), function (b) { return { key: b.dataset.key, n: parseInt(b.querySelector('.cnt').textContent, 10), empty: b.classList.contains('empty'), pressed: b.getAttribute('aria-pressed') === 'true' }; }); },
      remaining: function () { return clone(remaining()); },
      inventory: function () { return clone(inv); },
      partKey: function (p) { return partKeyOf(p); },
      page: function () { return { page: curPage(), of: pageCount(), steps: pages[curPage()] ? pages[curPage()].steps.slice() : [], finish: !!ui.finish }; },
      views: function () { return clone(computeViews()); },
      pics: function () { return Object.keys(pics).length; },
      lightbox: function () { return lb ? { n: lb.n, yaw: lb.yaw, pitch: lb.pitch, zoom: lb.zoom, px: lb.px, py: lb.py } : null; },
      note: function () { return el.vnote.hidden ? '' : el.vnote.textContent; },
      kindsInfo: function () { return kindIds().map(function (k) { var K = kind(k); return { k: k, sizes: sizesOf(K), name: K.name }; }); },
      pieceName: function (p) { return pieceName(p.k, baseOf(p)); }
    }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
