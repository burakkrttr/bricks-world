/* Bricks World - walk.js (Agent B)
   BF.walk.start({ container, state, save, onExit, at }) / BF.walk.stop()
   Version 3: walks the CITY when BF.core.CITY, BF.core.cityOccupancy and BF.render.makeCity exist: every plot's bricks at its offset, collision
   through cityOccupancy (plus the raised ground and the sea as drawn by render), starting at plot `at`'s gate, else at the map's spawn;
   a label names the plot underfoot. Version 15: one of the six maps of BF.core.CITIES: the one plot `at` stands on, else o.city (its id), else
   state.city; only that map is built. s.map is the map, travel() goes to another one (see "travelling" below). Without the city API it walks one building as before
   (BF.walk.start({ container, pieces, building, state, save, onExit })).
   Walk around the built castle as a small toy figure. Own DOM, renderer and loop inside the container (<section id="walkView">).
   Collision uses BF.core.occupancy + BF.core.solid only. Units: x, z in cells (studs); the figure's height y is kept in LAYERS.
   Body: 1.6 cells wide (a square 1.6 x 1.6), 13.5 layers tall, eye 12 layers. Climbs steps up to 3 layers (one brick) by itself.
   Yaw: three.js convention (0 looks toward -Z; forward = (-sin yaw, 0, -cos yaw)), the same as BF.core.spawn. */
window.BF = window.BF || {};
(function () {
  'use strict';
  var BF = window.BF;
  var R = 0.8, HL = 13.5, EYE_L = 12, STEP_L = 3, PAD = 5, CITY_PAD = 14, LAND_PAD = 10;   // LAND_PAD: a country's edge (inside the drawn margin, so nobody walks round the end of a river)
  var WALK = 5.2, RUN = 8.6, ACC_G = 38, ACC_A = 10, GRAV_L = 96, JUMP_V = Math.sqrt(2 * GRAV_L * 4.6), MAXFALL = 110;
  var S = null;   // the running session

  function C() { return BF.core || null; }
  function LY() { var c = C(), l = c && c.LY; return (typeof l === 'number' && l > 0 && l <= 1) ? l : 1 / 3; }
  function dims() { var c = C() || {}; return { GX: c.GX || 48, GY: c.GY || 96, GZ: c.GZ || 48 }; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function snd(name, o) { try { if (BF.sound && BF.sound.play) BF.sound.play(name, o); } catch (e) {} }
  function now() { return (window.performance && performance.now) ? performance.now() : Date.now(); }
  // version 6: every text through BF.i18n (i18n.js)
  function T(k, v) { return BF.i18n ? BF.i18n.t(k, v) : k; }
  function D(o, f) { return BF.i18n ? BF.i18n.d(o, f) : (o ? o[f] : ''); }
  function el(tag, cls, parent, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; if (parent) parent.appendChild(e); return e; }
  function isTouch() { try { return window.matchMedia('(hover:none),(pointer:coarse)').matches; } catch (e) { return false; } }
  function hasWebGL() {
    try { var c = document.createElement('canvas'), g = c.getContext('webgl') || c.getContext('experimental-webgl'); if (!g) return false; var x = g.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); return true; } catch (e) { return false; }
  }

  /* ---------- collision (cells of the occupancy grid; y in layers) ---------- */
  function makeSolid(occ) {
    var c = C(), d = dims();
    var fn = c && typeof c.solid === 'function' ? c.solid : null;
    var pa = c && typeof c.pieceAt === 'function' ? c.pieceAt : null;
    return function (x, y, z) {
      if (y < 0) return true;                                        // the ground, everywhere the figure may go
      if (x < 0 || z < 0 || x >= d.GX || z >= d.GZ || y >= d.GY) return false;
      if (!occ) return false;
      try { return fn ? !!fn(occ, x, y, z) : pa ? pa(occ, x, y, z) >= 0 : occ[x + d.GX * (y + d.GY * z)] >= 0; } catch (e) { return false; }
    };
  }
  // does the body with feet at (x, yl, z) overlap anything solid?
  function hits(s, x, yl, z) {
    var x0 = Math.floor(x - R + 1e-4), x1 = Math.floor(x + R - 1e-4), z0 = Math.floor(z - R + 1e-4), z1 = Math.floor(z + R - 1e-4);
    var y0 = Math.floor(yl + 1e-4), y1 = Math.floor(yl + HL - 1e-4);
    for (var y = y0; y <= y1; y++) for (var zz = z0; zz <= z1; zz++) for (var xx = x0; xx <= x1; xx++) if (s.solid(xx, y, zz)) return true;
    return false;
  }
  // the highest support top (in layers) under the footprint within `depth` layers below yl, or null
  function supportBelow(s, x, yl, z, depth) {
    var x0 = Math.floor(x - R + 1e-4), x1 = Math.floor(x + R - 1e-4), z0 = Math.floor(z - R + 1e-4), z1 = Math.floor(z + R - 1e-4);
    var yTop = Math.floor(yl + 1e-4) - 1;
    for (var y = yTop; y >= yTop - depth + 1; y--) {
      for (var zz = z0; zz <= z1; zz++) for (var xx = x0; xx <= x1; xx++) if (s.solid(xx, y, zz)) return y + 1;
    }
    return null;
  }

  /* ---------- the figure (a generic toy person) ---------- */
  function makeFigure() {
    var g = new THREE.Group(), ly = LY(), H = HL * ly;   // 4.5 cells tall
    function mat(hex, sh) { return new THREE.MeshPhongMaterial({ color: hex, shininess: sh === undefined ? 50 : sh, specular: 0x2a2a2a }); }
    var tunic = mat('#2a66b8'), trim = mat('#f2c230'), pants = mat('#5a4632'), boots = mat('#3a2a20'), skin = mat('#f0c48e'), hair = mat('#6b3e1f'), dark = mat('#1d2430', 10), belt = mat('#4a2f1c');
    function mesh(geo, m, x, y, z, parent) { var o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = true; (parent || g).add(o); return o; }
    var rb = function (w, h, d, b) { var c = BF.render && BF.render._chamferBox; if (c) { var geo = c(w, h, d, b).clone(); geo.translate(-w / 2, -h / 2, -d / 2); return geo; } return new THREE.BoxGeometry(w, h, d); };
    // legs hang from hip pivots
    var hipY = H * 0.36, legs = [];
    [-1, 1].forEach(function (sd) {
      var piv = new THREE.Group(); piv.position.set(sd * 0.32, hipY, 0); g.add(piv);
      mesh(rb(0.56, hipY - 0.32, 0.62, 0.08), pants, 0, -(hipY - 0.32) / 2, 0, piv);
      mesh(rb(0.6, 0.34, 0.76, 0.08), boots, 0, -hipY + 0.17, -0.06, piv);
      legs.push(piv);
    });
    mesh(rb(1.3, 0.36, 0.68, 0.08), pants, 0, hipY + 0.1, 0);
    var torsoH = H * 0.33, ty = hipY + 0.28 + torsoH / 2;
    var tg = new THREE.CylinderGeometry(0.55, 0.7, torsoH, 4, 1); tg.rotateY(Math.PI / 4);
    var torso = mesh(tg, tunic, 0, ty, 0); torso.scale.set(1.08, 1, 0.62);
    mesh(rb(1.42, 0.16, 0.74, 0.05), belt, 0, hipY + 0.34, 0);
    mesh(rb(0.22, 0.2, 0.06, 0.03), trim, 0, hipY + 0.34, -0.38);
    // a little emblem on the chest (front = -z)
    mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.05, 12), trim, 0, ty + 0.12, -0.33).rotation.x = Math.PI / 2;
    var shY = ty + torsoH / 2 - 0.12, arms = [];
    [-1, 1].forEach(function (sd) {
      var piv = new THREE.Group(); piv.position.set(sd * 0.72, shY, 0); g.add(piv);
      mesh(new THREE.SphereGeometry(0.24, 12, 8), tunic, 0, 0, 0, piv);
      var arm = mesh(new THREE.CylinderGeometry(0.19, 0.17, 1.05, 10), tunic, sd * 0.06, -0.55, 0, piv); arm.rotation.z = sd * 0.08;
      mesh(new THREE.SphereGeometry(0.17, 10, 8), skin, sd * 0.1, -1.12, 0, piv);
      arms.push(piv);
    });
    mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.18, 10), skin, 0, ty + torsoH / 2 + 0.06, 0);
    var headY = H - 0.55, head = new THREE.Group(); head.position.set(0, headY, 0); g.add(head);
    mesh(new THREE.SphereGeometry(0.5, 20, 14), skin, 0, 0, 0, head).scale.set(1, 1.05, 0.98);
    var cap = mesh(new THREE.SphereGeometry(0.53, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.52), hair, 0, 0.04, 0.04, head); cap.rotation.x = -0.25;
    mesh(new THREE.SphereGeometry(0.06, 8, 6), dark, -0.17, 0.05, -0.46, head); mesh(new THREE.SphereGeometry(0.06, 8, 6), dark, 0.17, 0.05, -0.46, head);
    var smile = mesh(new THREE.TorusGeometry(0.13, 0.025, 6, 12, Math.PI), dark, 0, -0.14, -0.45, head); smile.rotation.z = Math.PI;
    // a soft round shadow blob under the feet (helps reading the height while jumping)
    var cv = document.createElement('canvas'); cv.width = cv.height = 64;
    var cx = cv.getContext('2d'), rg = cx.createRadialGradient(32, 32, 2, 32, 32, 30); rg.addColorStop(0, 'rgba(0,0,0,.4)'); rg.addColorStop(1, 'rgba(0,0,0,0)'); cx.fillStyle = rg; cx.fillRect(0, 0, 64, 64);
    var blob = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 2.2), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false }));
    blob.rotation.x = -Math.PI / 2; blob.renderOrder = 1;
    g.traverse(function (o) { if (o.isMesh) o.userData.fig = true; });
    return { group: g, legs: legs, arms: arms, head: head, blob: blob, mats: [tunic, trim, pants, boots, skin, hair, dark, belt] };
  }

  /* ---------- DOM ---------- */
  function buildDom(container) {
    container.innerHTML = '';
    var root = el('div', 'bw-root', container);
    var stage = el('div', 'bw-stage', root);
    stage.setAttribute('tabindex', '-1');
    var top = el('div', 'bw-top', root);
    var back = el('button', 'bw-btn bw-back', top, T('walk.backBuild')); back.type = 'button';
    back.insertBefore(el('span', 'bw-arrow', null, '←'), back.firstChild);
    var right = el('div', 'bw-right', top);
    var langSw = el('div', 'bw-langsw', right); langSw.setAttribute('role', 'group');
    ['tr', 'en'].forEach(function (l) { var b = el('button', 'bw-btn bw-lang', langSw, l.toUpperCase()); b.type = 'button'; b.setAttribute('data-lang', l); b.setAttribute('lang', l); });
    var dayBtn = el('button', 'bw-btn bw-day', right, T('walk.night')); dayBtn.type = 'button';
    var viewBtn = el('button', 'bw-btn bw-viewbtn', right, T('walk.first')); viewBtn.type = 'button';
    var capBtn = el('button', 'bw-btn bw-capture', right, T('walk.capture')); capBtn.type = 'button';
    // version 12: photo mode (photo.js), with the other small buttons
    var photoBtn = el('button', 'bw-btn bw-photobtn', right); photoBtn.type = 'button';
    if (BF.photo && BF.photo.ICON) photoBtn.insertAdjacentHTML('beforeend', BF.photo.ICON);
    el('span', null, photoBtn, T('photo.btn'));
    if (!BF.photo || !BF.photo.open) photoBtn.hidden = true;
    var hint = el('div', 'bw-hint', root);
    var lockNote = el('div', 'bw-locknote', root, ''); lockNote.hidden = true;
    var place = el('div', 'bw-place', root); place.hidden = true;
    var readBtn = el('button', 'bw-btn bw-read', root, ''); readBtn.type = 'button'; readBtn.hidden = true;
    readBtn.insertBefore(el('b', null, null, 'E'), readBtn.firstChild);
    // version 10: "E · Get in" / "E · Get out" by a boat or a landing, and a short note ("Sail to a pier to get out")
    var rideBtn = el('button', 'bw-btn bw-read bw-ride', root, ''); rideBtn.type = 'button'; rideBtn.hidden = true;
    rideBtn.appendChild(el('b', null, null, 'E')); rideBtn.appendChild(document.createTextNode(''));
    var note = el('div', 'bw-locknote bw-note', root, ''); note.hidden = true;
    var infoBox = el('div', 'bw-info', root); infoBox.hidden = true;
    var tripBox = el('div', 'bw-info bw-trip', root); tripBox.hidden = true;                 // version 15: "Where to?"
    var fade = el('div', 'bw-fadeout', root); fade.hidden = true; el('p', null, fade, '');   // ... and the crossing
    var touch = el('div', 'bw-touch', root);
    var stick = el('div', 'bw-stick', touch);
    var knob = el('div', 'bw-knob', stick);
    var tbtns = el('div', 'bw-tbtns', touch);
    var jumpBtn = el('button', 'bw-btn bw-jump', tbtns, ''); jumpBtn.type = 'button';
    var tview = el('button', 'bw-btn bw-tview', tbtns, ''); tview.type = 'button';
    // version 17: in the plane, climb and descend (held), in place of Jump
    var upBtn = el('button', 'bw-btn bw-fly bw-up', tbtns, ''), dnBtn = el('button', 'bw-btn bw-fly bw-dn', tbtns, ''); upBtn.type = dnBtn.type = 'button';
    var d = { root: root, stage: stage, back: back, langSw: langSw, dayBtn: dayBtn, viewBtn: viewBtn, capBtn: capBtn, photoBtn: photoBtn, hint: hint, lockNote: lockNote, place: place, readBtn: readBtn, rideBtn: rideBtn, note: note, infoBox: infoBox, tripBox: tripBox, fade: fade, touch: touch, stick: stick, knob: knob, jumpBtn: jumpBtn, tview: tview, upBtn: upBtn, dnBtn: dnBtn };
    staticTexts(d);
    return d;
  }
  // the texts that do not depend on the walk's state (again on a language switch)
  function staticTexts(d) {
    d.capBtn.title = T('walk.captureTitle');
    d.photoBtn.title = T('photo.title'); d.photoBtn.lastChild.textContent = T('photo.btn');
    d.lockNote.textContent = T('walk.locked');
    if (!d.readBtn.lastChild || d.readBtn.lastChild.nodeType !== 3) d.readBtn.appendChild(document.createTextNode(''));
    d.readBtn.lastChild.textContent = T('walk.read');
    d.stick.setAttribute('aria-label', T('walk.move'));
    d.jumpBtn.textContent = T('walk.jump');
    d.tview.textContent = T('walk.view');
    d.upBtn.textContent = '\u25b2 ' + T('walk.up'); d.dnBtn.textContent = '\u25bc ' + T('walk.down');
    d.langSw.setAttribute('aria-label', T('lang'));
    var l = BF.i18n ? BF.i18n.lang() : 'en';
    Array.prototype.forEach.call(d.langSw.children, function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-lang') === l)); });
  }
  function backText(s) { return s.cityMode ? (s.o.backLabel || T('walk.back')) : T('walk.backBuild'); }
  // a language switch while walking: every text, the board faces and signs in the city, an open information card
  function relang() {
    var s = S; if (!s || !s.dom) return;
    staticTexts(s.dom);
    s.dom.back.lastChild.textContent = backText(s);
    if (s.sky) updateButtons(s);
    s.dom.capBtn.textContent = T(s.locked ? 'walk.release' : 'walk.capture');
    var faded = s.hintGone; setHint(s); if (faded) s.dom.hint.classList.add('bw-fade');
    s.placeText = null; s.placeAt = 0; s.rideText = undefined;
    if (s.world && typeof s.world.relabel === 'function') { try { s.world.relabel(); } catch (e) {} }
    if (s.infoOpen && s.infoB) openInfo(s, s.infoB, true);
    if (s.trip && !s.trip.phase) openTravel(s, s.trip.by, true);
  }
  function setHint(s) {
    var t = s.touchMode;
    s.dom.hint.innerHTML = '';
    var fly = s.ride && s.ride.type === 'plane'; s.dom.root.classList.toggle('bw-flying', !!fly);
    var items = fly ? (t ? [[T('walk.k.stick'), T('walk.h.flyTouch')], ['\u25b2 \u25bc', T('walk.h.upDown')], [T('walk.k.drag'), T('walk.h.look')], [T('walk.k.viewBtn'), T('walk.h.person')]]
      : [['W S', T('walk.h.speed')], ['A D', T('walk.h.steer')], [T('walk.k.space'), T('walk.h.up')], ['Shift', T('walk.h.down')], ['E', T('walk.h.getOutLand')], ['V', T('walk.h.view')], ['N', T('walk.h.night')], ['P', T('walk.h.photo')], ['Esc', T('walk.h.back')]]) : s.ride ? (t ? [[T('walk.k.stick'), T(s.ride.type === 'car' ? 'walk.h.driveTouch' : 'walk.h.sailTouch')], [T('walk.k.drag'), T('walk.h.look')], [T('walk.k.viewBtn'), T('walk.h.person')]]
      : [['W S', T('walk.h.sail')], ['A D', T('walk.h.steer')], ['E', T('walk.h.getOut')], ['V', T('walk.h.view')], ['N', T('walk.h.night')], ['P', T('walk.h.photo')], ['Esc', T('walk.h.back')]]) : t ? [[T('walk.k.stick'), T('walk.h.walk')], [T('walk.k.drag'), T('walk.h.look')], [T('walk.k.jumpBtn'), T('walk.h.jump')], [T('walk.k.viewBtn'), T('walk.h.person')]]
      : [['W A S D', T('walk.h.walk')], [T('walk.k.drag'), T('walk.h.look')], [T('walk.k.space'), T('walk.h.jump')], ['Shift', T('walk.h.run')], ['V', T('walk.h.view')], ['N', T('walk.h.night')], ['P', T('walk.h.photo')], ['Esc', T('walk.h.back')]];
    items.forEach(function (it) { var sp = el('span', 'bw-hk', s.dom.hint); el('b', null, sp, it[0]); sp.appendChild(document.createTextNode(' ' + it[1])); });
    s.dom.hint.classList.remove('bw-fade');
    s.hintAt = now();
  }

  /* ---------- start / stop ---------- */
  function start(o) {
    o = o || {};
    if (S) stop();
    var container = o.container || document.getElementById('walkView');
    if (!container) return false;
    var s = S = { o: o, container: container, keys: {}, touch: { x: 0, y: 0 }, listeners: [], raf: 0, alive: true };
    s.dom = buildDom(container);
    s.touchMode = isTouch();
    s.dom.root.classList.toggle('bw-is-touch', s.touchMode);
    on(s.dom.back, 'click', function () { snd('click'); exit(); });
    on(s.dom.readBtn, 'click', function (e) { e.stopPropagation(); if (s.nearB) openInfo(s, s.nearB); });
    on(s.dom.rideBtn, 'click', function (e) { e.stopPropagation(); rideAction(s); try { s.dom.stage.focus({ preventScroll: true }); } catch (er) {} });
    Array.prototype.forEach.call(s.dom.langSw.children, function (b) {
      on(b, 'click', function (e) {
        e.stopPropagation(); var l = b.getAttribute('data-lang'), st = s.o.state;
        if (st && typeof st === 'object') st.lang = l;
        if (BF.i18n) BF.i18n.setLang(l);
        if (typeof s.o.save === 'function') { try { s.o.save(st); } catch (er) {} }
        snd('click'); try { s.dom.stage.focus({ preventScroll: true }); } catch (er) {}
      });
    });
    if (BF.i18n) { BF.i18n.onChange(relang); s.offLang = function () { BF.i18n.offChange(relang); }; }
    if (typeof THREE === 'undefined' || !hasWebGL()) {
      var msg = el('div', 'bw-nogl', s.dom.root);
      el('p', null, msg, T('walk.noGl'));
      s.dom.hint.hidden = true; s.dom.touch.hidden = true; s.dom.dayBtn.hidden = s.dom.viewBtn.hidden = s.dom.capBtn.hidden = true;
      on(window, 'keydown', function (e) { if (e.key === 'Escape') exit(); });
      return true;
    }
    try { setup(s); } catch (err) {
      try { console.warn('walk: setup failed', err); } catch (e2) {}
      var m2 = el('div', 'bw-nogl', s.dom.root); el('p', null, m2, T('walk.failed'));
      return true;
    }
    return true;
  }
  function on(target, type, fn, opt) { target.addEventListener(type, fn, opt || false); if (S) S.listeners.push([target, type, fn, opt || false]); }

  function cityReady(o) {
    var c = C();
    return !!(c && c.CITY && c.CITIES && Array.isArray(c.CITY.plots) && typeof c.cityOccupancy === 'function' && BF.render && typeof BF.render.makeCity === 'function' && o && o.state && typeof o.state === 'object');
  }
  // collision in the city: the ground, the raised ground and the sea as render draws them, then the bricks through cityOccupancy
  function topAt(s, x, z) { return BF.render._cityTop ? BF.render._cityTop(x, z, s.map) : 0; }
  function wetAt(s, x, z) { return BF.render._cityWet ? BF.render._cityWet(x, z, s.map) : false; }
  function makeCitySolid(s, occ, forCamera) {
    var map = s.map, top = BF.render._cityTop && function (x, z) { return BF.render._cityTop(x, z, map); }, wet = BF.render._cityWet && function (x, z) { return BF.render._cityWet(x, z, map); }, fn = occ && typeof occ.solid === 'function' ? occ.solid : null;
    return function (x, y, z) {
      if (y < 0) return true;
      if (wet && wet(x, z)) return !forCamera && y < 60;                 // the sea: the walker stops at the shore; the camera may pass over it
      if (top && y < top(x, z)) return true;
      if (!fn) return false;
      try { return !!fn(x, y, z); } catch (e) { return false; }
    };
  }
  function plotById(id, map) {
    var c = C(), P = (map || c && c.CITY || {}).plots || [];
    if (id && typeof id === 'object') id = id.id;
    for (var i = 0; i < P.length; i++) if (P[i].id === id) return P[i];
    for (i = 0; i < P.length; i++) if (P[i].set === id) return P[i];
    return null;
  }
  function plotName(p) {
    var c = C(), b = p && p.set && c && c.BUILDINGS ? c.BUILDINGS.filter(function (x) { return x.id === p.set; })[0] : null;
    return (p && D(p, 'name')) || (b && D(b, 'name')) || '';
  }
  // version 15: the map a walk is in: the one with plot (or set) `at`, else o.city, else the selected one, else Home Town
  function mapFor(o) {
    var c = C(), m = null;
    // version 16: "Walk inside" from a finished vehicle's own building screen: the map the vehicle is in
    if (o.at && c.vehicleState) { var vs = null; try { vs = c.vehicleState(o.state, o.at && o.at.id || o.at); } catch (e) {} if (vs && vs.city && vs.city !== 'home') return c.cityById(vs.city) || c.CITY; }
    if (o.at) c.CITIES.forEach(function (q) { if (!m && plotById(o.at, q)) m = q; });
    return m || c.cityById(o.city) || c.cityById(o.state && o.state.city) || c.CITY;
  }
  // where a city walk starts: the gate of plot `at`, else the map's spawn
  function citySpawn(s, at) {
    var c = C(), CY = s.map, R2 = BF.render, plot = at ? plotById(at, CY) : null, sp = null;
    if (plot) {
      var b = plot.set && c.BUILDINGS ? c.BUILDINGS.filter(function (x) { return x.id === plot.set; })[0] : null, raise = R2.plotRaise ? R2.plotRaise(plot) : 0, bs = null;
      if (b && c.spawn) { try { bs = c.spawn(b); } catch (e) { bs = null; } }
      if (bs && isFinite(bs.x) && isFinite(bs.z)) sp = { x: plot.x + +bs.x, y: (+bs.y || 0) + raise, z: plot.z + +bs.z, yaw: isFinite(+bs.yaw) ? +bs.yaw : 0 };
      else sp = { x: plot.x + plot.w / 2, y: raise, z: plot.z + plot.d - 3, yaw: 0 };
    }
    if (!sp && CY.spawn && isFinite(CY.spawn.x) && isFinite(CY.spawn.z)) sp = { x: +CY.spawn.x, y: +CY.spawn.y || 0, z: +CY.spawn.z, yaw: isFinite(+CY.spawn.yaw) ? +CY.spawn.yaw : 0 };
    if (!sp) sp = { x: 4, y: 0, z: 4, yaw: 0 };
    sp.y = Math.max(sp.y, topAt(s, sp.x, sp.z));
    return sp;
  }

  /* version 9: a leaning set (building.lean, the Leaning Tower of Pisa) is drawn sheared in the city (render.js setLean). The walker keeps
     to the straight grid; what is drawn of it (the figure, its shadow blob and the camera) goes through the same shear while it is in or
     on the tower, so it stands on the leaning floors it walks on. The shear of the figure fades out over a few studs round the tower,
     and the move is zero at the foot of the lean (the top of the lawn), so nothing jumps at the door. */
  var LEAN_R0 = 10, LEAN_R1 = 15;
  function cityLeans(map) {
    var c = C(), out = [];
    ((map && map.plots) || []).forEach(function (p) {
      var b = p.set && c.BUILDINGS ? c.BUILDINGS.filter(function (x) { return x.id === p.set; })[0] : null, L = b && b.lean;
      if (!L || !+L.deg) return;
      var n = Math.hypot(+L.dx || 0, +L.dz || 0) || 1, t = Math.tan(+L.deg * Math.PI / 180), raise = BF.render.plotRaise ? BF.render.plotRaise(p) : 0;
      out.push({ plot: p.id, x0: p.x, z0: p.z, x1: p.x + p.w, z1: p.z + p.d, ax: p.x + (+L.x || 0), az: p.z + (+L.z || 0), dx: (+L.dx || 0) / n, dz: (+L.dz || 0) / n, t: t, y0: ((+L.y || 0) + raise) * LY(), deg: +L.deg });
    });
    return out;
  }
  // the shear at the walker's straight-grid position (x, z): { a, c, y0 } (world x += a * (Y - y0), z += c * (Y - y0)) or null
  function leanAt(s, x, z) {
    if (!s.leans || !s.leans.length) return null;
    for (var i = 0; i < s.leans.length; i++) {
      var L = s.leans[i]; if (x < L.x0 - 2 || z < L.z0 - 2 || x > L.x1 + 2 || z > L.z1 + 2) continue;
      var d = Math.hypot(x - L.ax, z - L.az), k = clamp((LEAN_R1 - d) / (LEAN_R1 - LEAN_R0), 0, 1);
      if (k <= 0) return null;
      return { a: L.t * k * L.dx, c: L.t * k * L.dz, y0: L.y0, k: k, plot: L.plot, deg: L.deg };
    }
    return null;
  }
  var _lm = new THREE.Matrix4(), _ls = new THREE.Matrix4(), _lv = new THREE.Vector3(), _lt = new THREE.Vector3();
  function leanPoint(ln, v) { if (ln) { var h = v.y - ln.y0; v.x += ln.a * h; v.z += ln.c * h; } return v; }

  /* version 15: build one map into the running session: its world, collision, bounds, the sky over its middle, the lean, the vehicles (Home Town).
     unbuildMap takes all of it away again (render.js disposes every mesh, texture and board). */
  function buildMap(s, map, resume) {
    var c = C(), o = s.o, occ = null;
    s.map = map;
    try { occ = c.cityOccupancy(o.state, false, map); } catch (e) { occ = null; }
    s.solid = makeCitySolid(s, occ, false); s.camSolid = makeCitySolid(s, occ, true);
    s.world = BF.render.makeCity(o.state, { shadows: !!s.renderer.shadowMap.enabled, city: map });
    if (!s.world) return false;
    var bnd = s.world.bounds, W = +map.size.w || bnd.x1, D = +map.size.d || bnd.z1, pad = map.id === 'home' ? CITY_PAD : LAND_PAD;
    s.bounds = { x0: Math.min(0, bnd.x0 + 12) - pad, z0: Math.min(0, bnd.z0 + 12) - pad, x1: Math.max(W, bnd.x1 - 12) + pad, z1: Math.max(D, bnd.z1 - 12) + pad };
    if (!s.sky) s.sky = BF.render.makeSky(s.scene, { center: [W / 2, D / 2] }); else if (s.sky.center) s.sky.center(W / 2, D / 2);
    s.scene.add(s.world.group);
    s.leans = cityLeans(map); s.photoLim = null;
    setupVehicles(s, resume);   // version 10: the boat; version 11: the car
    return true;
  }
  function unbuildMap(s) {
    var F = s.fig && s.fig.group;
    if (F && F.parent !== s.scene) { if (F.parent) F.parent.remove(F); s.scene.add(F); F.rotation.set(0, 0, 0); }   // out of the vehicle first
    if (s.world) s.world.dispose();
    s.world = null; s.vehs = []; s.boat = s.car = s.plane = s.ride = null; s.air = null; s.ringOn = false; s.leans = []; s.leanNow = null; s.nearB = null; s.rideNear = null;
  }

  function setup(s) {
    var o = s.o, c = C(), d = dims(), ly = LY();
    s.cityMode = cityReady(o);
    // renderer
    var q = BF.render && BF.render.quality ? BF.render.quality() : { pixelRatio: 1, shadows: false };
    var rd = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    rd.setPixelRatio(Math.min(1.5, q.pixelRatio || 1));
    rd.shadowMap.enabled = !!q.shadows; rd.shadowMap.type = THREE.PCFSoftShadowMap;
    rd.domElement.className = 'bw-canvas';
    s.dom.stage.appendChild(rd.domElement);
    s.renderer = rd;
    var scene = s.scene = new THREE.Scene();
    var cam = s.cam = new THREE.PerspectiveCamera(60, 1, 0.06, 1400);
    var t0 = now(), sp = null;
    if (s.cityMode) { s.cityMode = buildMap(s, mapFor(o), !!o.resume); }
    if (s.cityMode) {
      s.dom.back.lastChild.textContent = backText(s);
      sp = citySpawn(s, o.at);
    } else {
      s.pieces = Array.isArray(o.pieces) ? o.pieces : (o.state && Array.isArray(o.state.pieces) ? o.state.pieces : []);
      s.building = o.building || (c && c.BUILDINGS && c.BUILDINGS[0]) || null;
      var occ1 = null;
      try { occ1 = c && c.occupancy ? c.occupancy(s.pieces) : null; } catch (e) { occ1 = null; }
      s.solid = s.camSolid = makeSolid(occ1);
      var pw = s.building && s.building.plate && s.building.plate.w || d.GX, pd = s.building && s.building.plate && s.building.plate.d || d.GZ;
      s.bounds = { x0: -PAD, z0: -PAD, x1: pw + PAD, z1: pd + PAD };
      s.plate = { w: pw, d: pd };
      s.sky = BF.render.makeSky(scene, { center: [pw / 2, pd / 2] });
      s.ground = BF.render.makeGround(s.building || undefined); scene.add(s.ground);
      s.world = BF.render.buildWorld(s.pieces); scene.add(s.world.group);
      try { sp = c && c.spawn ? c.spawn(s.building) : null; } catch (e) { sp = null; }
      if (!sp || !isFinite(sp.x) || !isFinite(sp.z)) sp = { x: pw / 2, y: 0, z: pd - 4, yaw: 0 };
    }
    s.fig = makeFigure(); scene.add(s.fig.group); scene.add(s.fig.blob);
    s.buildMs = now() - t0;
    var day = !(o.state && o.state.day === false);
    s.sky.setDay(day, true);
    s.day = day;
    s.spawn = { x: +sp.x, y: Math.max(0, +sp.y || 0), z: +sp.z, yaw: isFinite(+sp.yaw) ? +sp.yaw : 0 };
    respawn(s);
    (s.vehs || []).some(function (vh) { if (vh.wantAboard) { getIn(s, vh, true); return true; } return false; });   // back aboard where the walk was left
    s.openK = 0; s.openAt = 0; s.placeAt = 0; s.saveAt = now(); s.placeText = null; s.zoneArmed = false;
    s.view = 3; s.camDist = 7.5; s.wantDist = 7.5; s.curDist = 7.5;
    s.pitch = -0.2;
    s.walkPhase = 0; s.lastFootSign = 0; s.smoothY = 0; s.groundDrop = 0;
    s.frames = []; s.cpu = []; s.lastFrame = now(); s.started = now(); s.autoChecked = false;
    updateButtons(s);
    setHint(s);
    // input
    on(window, 'keydown', function (e) { onKey(s, e, true); });
    on(window, 'keyup', function (e) { onKey(s, e, false); });
    on(window, 'blur', function () { s.keys = {}; s.touch.x = s.touch.y = s.touch.c = 0; });
    lookInput(s);
    stickInput(s);
    on(s.dom.dayBtn, 'click', function () { snd('click'); toggleDay(s); });
    on(s.dom.viewBtn, 'click', function () { snd('click'); toggleView(s); });
    on(s.dom.tview, 'click', function () { snd('click'); toggleView(s); });
    on(s.dom.jumpBtn, 'pointerdown', function (e) { e.preventDefault(); e.stopPropagation(); if (!s.ride) s.jumpReq = true; s.firstInput = s.firstInput || now(); });
    [[s.dom.upBtn, 1], [s.dom.dnBtn, -1]].forEach(function (q) {
      on(q[0], 'pointerdown', function (e) { e.preventDefault(); e.stopPropagation(); s.touch.c = q[1]; try { q[0].setPointerCapture(e.pointerId); } catch (er) {} s.firstInput = s.firstInput || now(); });
      ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (n) { on(q[0], n, function () { if (s.touch.c === q[1]) s.touch.c = 0; }); });
    });
    on(s.dom.photoBtn, 'click', function (e) { e.stopPropagation(); enterPhoto(s); });
    on(s.dom.capBtn, 'click', function () {
      snd('click');
      try { if (document.pointerLockElement === s.dom.stage) document.exitPointerLock(); else if (s.dom.stage.requestPointerLock) s.dom.stage.requestPointerLock(); } catch (e) {}
    });
    on(document, 'pointerlockchange', function () { var lk = document.pointerLockElement === s.dom.stage; s.locked = lk; if (lk) s.lockedAt = now(); s.dom.lockNote.hidden = !lk; s.dom.capBtn.textContent = T(lk ? 'walk.release' : 'walk.capture'); });
    on(document, 'mousemove', function (e) {
      if (!s.locked) return;
      var mx = e.movementX || 0, my = e.movementY || 0;
      if (now() - (s.lockedAt || 0) < 150) return;                 // the browser often reports one wild jump right after capture
      if (Math.abs(mx) > 160 || Math.abs(my) > 160) return;        // ...and now and then later: ignore jumps no hand makes
      turn(s, mx * 0.0019, my * 0.0016);
    });
    // a click gives the mouse back, as Esc does
    on(document, 'mousedown', function () { if (s.locked && now() - (s.lockedAt || 0) > 400) { try { document.exitPointerLock(); } catch (e) {} } });
    on(s.dom.stage, 'wheel', function (e) { e.preventDefault(); if (s.photo) return; s.wantDist = clamp(s.wantDist * (e.deltaY > 0 ? 1.12 : 0.89), 3.5, 16); }, { passive: false });
    on(s.dom.root, 'contextmenu', function (e) { e.preventDefault(); });
    // first touch anywhere switches to the touch layout (and a mouse move back)
    on(s.dom.root, 'pointerdown', function (e) { var t = e.pointerType === 'touch'; if (t !== s.touchMode && (t || e.pointerType === 'mouse')) { s.touchMode = t; s.dom.root.classList.toggle('bw-is-touch', t); setHint(s); } });
    // size
    s.resize = function () {
      if (!s.alive) return;
      var w = Math.max(1, s.dom.stage.clientWidth || s.container.clientWidth || 1), h = Math.max(1, s.dom.stage.clientHeight || s.container.clientHeight || 1);
      if (w === s.w && h === s.h) return;
      s.w = w; s.h = h; rd.setSize(w, h, false); cam.aspect = w / h; cam.fov = w < h ? 70 : 60; cam.updateProjectionMatrix();
    };
    if (window.ResizeObserver) { s.ro = new ResizeObserver(function () { s.resize(); }); s.ro.observe(s.dom.stage); }
    on(window, 'resize', function () { s.resize(); });
    s.resize();
    try { s.dom.stage.focus({ preventScroll: true }); } catch (e) {}
    s.raf = requestAnimationFrame(function loop() { if (!s.alive) return; s.raf = requestAnimationFrame(loop); frame(s); });
  }

  function respawn(s) {
    var sp = s.spawn, x = sp.x, z = sp.z, yl = Math.round(sp.y);
    // find a free spot: straight up first, then rings around
    var found = false;
    // version 16: a car parked on the spot: beside it on the ground, not on its roof
    var c = C(), car = s.car && !s.car.aboard && c.carDist(s.car.v, s.car.st, x, z) < 1.6;
    if (car) for (var rr = 1; rr <= 14 && !found; rr++) for (var aa = 0; aa < rr * 8 && !found; aa++) {
      var an = aa / (rr * 8) * Math.PI * 2, x2 = x + Math.cos(an) * rr, z2 = z + Math.sin(an) * rr;
      if (topAt(s, x2, z2) <= yl + 1 && !hits(s, x2, yl, z2)) { x = x2; z = z2; found = true; }
    }
    for (var ring = 0; ring <= 6 && !found; ring++) {
      for (var a = 0; a < Math.max(1, ring * 8) && !found; a++) {
        var ang = a / Math.max(1, ring * 8) * Math.PI * 2, xx = x + Math.cos(ang) * ring, zz = z + Math.sin(ang) * ring;
        for (var y = yl; y < yl + 60; y++) if (!hits(s, xx, y, zz)) { x = xx; z = zz; yl = y; found = true; break; }
      }
    }
    s.p = { x: x, y: yl, z: z }; s.v = { x: 0, y: 0, z: 0 };
    s.yaw = sp.yaw; s.figYaw = sp.yaw; s.grounded = false; s.coyote = 0; s.smoothY = 0;
  }

  function stop() {
    var s = S; if (!s) return;
    s.alive = false; S = null;
    if (s.photo) { s.photo = null; try { if (BF.photo) BF.photo.close(true); } catch (e) {} }
    try { if (BF.sound && BF.sound.engine) BF.sound.engine(0); } catch (e) {}
    try { if (s.offLang) s.offLang(); } catch (e) {}
    try { cancelAnimationFrame(s.raf); } catch (e) {}
    s.listeners.forEach(function (l) { try { l[0].removeEventListener(l[1], l[2], l[3]); } catch (e) {} });
    try { if (document.pointerLockElement && s.dom && document.pointerLockElement === s.dom.stage) document.exitPointerLock(); } catch (e) {}
    try { if (s.ro) s.ro.disconnect(); } catch (e) {}
    try {
      if (s.world) s.world.dispose();
      if (s.sky && s.sky.dispose) s.sky.dispose();
      if (s.scene) s.scene.traverse(function (o) {
        if (o.geometry && !(o.geometry.userData && o.geometry.userData.shared)) o.geometry.dispose();
        if (o.userData && o.userData.fig && o.material) o.material.dispose();
      });
      if (s.renderer) { s.renderer.dispose(); if (s.renderer.forceContextLoss) s.renderer.forceContextLoss(); }
    } catch (e) {}
    try { s.container.innerHTML = ''; } catch (e) {}
  }
  function exit() {
    var s = S; if (!s) return;
    var cb = s.o.onExit;
    if (s.cityMode && s.p && s.o.state && typeof s.o.state === 'object') {
      storeVehicles(s);
      if (typeof s.o.save === 'function') { try { s.o.save(s.o.state); } catch (e) {} }
    }
    stop();
    if (typeof cb === 'function') { try { cb(); } catch (e) {} }
  }

  /* ---------- input ---------- */
  function isTyping(t) { return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable); }
  var MOVE_CODES = { KeyW: 1, KeyA: 1, KeyS: 1, KeyD: 1, ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1 };
  function onKey(s, e, down) {
    if (isTyping(e.target)) return;
    var code = e.code || '', key = e.key || '';
    if (!code && key.indexOf('Arrow') === 0) code = key;
    if (s.trip) { travelKey(s, e, down); return; }
    if (s.infoOpen) { if (down && (key === 'Escape' || code === 'Escape' || code === 'KeyE' || code === 'Enter')) { e.preventDefault(); closeInfo(s); } return; }
    if (down && (key === 'Escape' || code === 'Escape')) { if (!s.locked) { e.preventDefault(); exit(); } return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var handled = true;
    if (MOVE_CODES[code]) { s.keys[code] = down; if (down) s.firstInput = s.firstInput || now(); }
    else if (code === 'ShiftLeft' || code === 'ShiftRight' || key === 'Shift') s.keys.shift = down;
    else if (code === 'Space' || key === ' ') { s.keys.space = down; if (down && !e.repeat && !s.ride) s.jumpReq = true; }
    else if (code === 'KeyQ' && s.ride && s.ride.type === 'plane' || code === 'KeyQ' && !down) s.keys.KeyQ = down;   // version 17: a second key for down (five taps on Shift bring up a question in Windows)
    else if (code === 'KeyV') { if (down && !e.repeat) toggleView(s); }
    else if (code === 'KeyN') { if (down && !e.repeat) toggleDay(s); }
    else if (code === 'KeyE') { if (down && !e.repeat) { if (s.ride || s.rideText) rideAction(s); else if (s.nearB) openInfo(s, s.nearB); } }
    else if (code === 'KeyP') { if (down && !e.repeat) enterPhoto(s); }
    else handled = false;
    if (handled) e.preventDefault();
  }
  function turn(s, dx, dy) {
    s.yaw -= dx; s.pitch = clamp(s.pitch - dy, -1.25, 0.95); s.lookAt = now();
  }
  function lookInput(s) {
    var st = s.dom.stage, id = null, lx = 0, ly = 0, kind = 'mouse';
    on(st, 'pointerdown', function (e) {
      if (id !== null || s.locked || s.photo) return;
      id = e.pointerId; lx = e.clientX; ly = e.clientY; kind = e.pointerType;
      try { st.setPointerCapture(e.pointerId); } catch (er) {}
      st.classList.add('bw-dragging');
      try { st.focus({ preventScroll: true }); } catch (er) {}
    });
    on(st, 'pointermove', function (e) {
      if (e.pointerId !== id) return;
      if (s.photo) { id = null; return; }
      var dx = e.clientX - lx, dy = e.clientY - ly; lx = e.clientX; ly = e.clientY;
      var k = kind === 'touch' ? 0.0068 : 0.0048;
      turn(s, dx * k, dy * k * 0.85);
    });
    function end(e) { if (e.pointerId !== id) return; id = null; st.classList.remove('bw-dragging'); }
    on(st, 'pointerup', end); on(st, 'pointercancel', end); on(st, 'lostpointercapture', end);
  }
  function stickInput(s) {
    var stick = s.dom.stick, knob = s.dom.knob, id = null;
    function set(e) {
      var r = stick.getBoundingClientRect(), Rr = r.width / 2;
      var dx = (e.clientX - (r.left + Rr)) / Rr, dy = (e.clientY - (r.top + Rr)) / Rr, l = Math.hypot(dx, dy);
      if (l > 1) { dx /= l; dy /= l; }
      knob.style.transform = 'translate(' + (dx * Rr * 0.55) + 'px,' + (dy * Rr * 0.55) + 'px)';
      s.touch.x = dx; s.touch.y = -dy;
    }
    function end() { id = null; s.touch.x = s.touch.y = 0; knob.style.transform = ''; stick.classList.remove('bw-on'); }
    on(stick, 'pointerdown', function (e) { e.preventDefault(); e.stopPropagation(); id = e.pointerId; stick.classList.add('bw-on'); try { stick.setPointerCapture(e.pointerId); } catch (er) {} set(e); s.firstInput = s.firstInput || now(); });
    on(stick, 'pointermove', function (e) { if (e.pointerId === id) set(e); });
    on(stick, 'pointerup', end); on(stick, 'pointercancel', end); on(stick, 'lostpointercapture', end);
  }
  function toggleView(s) { s.view = s.view === 3 ? 1 : 3; updateButtons(s); }
  function toggleDay(s) {
    s.day = !s.day; s.sky.setDay(s.day, false);
    var st = s.o.state;
    if (st && typeof st === 'object') { st.day = s.day; if (typeof s.o.save === 'function') { try { s.o.save(st); } catch (e) {} } }
    updateButtons(s);
  }
  function updateButtons(s) {
    s.dom.dayBtn.textContent = T(s.day ? 'walk.night' : 'walk.day');
    s.dom.dayBtn.setAttribute('aria-label', T(s.day ? 'walk.makeNight' : 'walk.makeDay'));
    s.dom.viewBtn.textContent = T(s.view === 3 ? 'walk.first' : 'walk.third');
    s.dom.tview.textContent = T(s.view === 3 ? 'walk.first1' : 'walk.third3');
    s.dom.root.classList.toggle('bw-night', !s.day);
  }

  /* ---------- physics ---------- */
  function physics(s, dt) {
    var k = s.keys, d = dims();
    var f = (k.KeyW || k.ArrowUp ? 1 : 0) - (k.KeyS || k.ArrowDown ? 1 : 0) + s.touch.y;
    var r = (k.KeyD || k.ArrowRight ? 1 : 0) - (k.KeyA || k.ArrowLeft ? 1 : 0) + s.touch.x;
    var m = Math.hypot(f, r); if (m > 1) { f /= m; r /= m; m = 1; }
    var run = k.shift || (s.touch.x * s.touch.x + s.touch.y * s.touch.y > 0.85);
    var sp = (run ? RUN : WALK) * m * (1 + 0.2 * (s.openK || 0));   // a little quicker out in the open (the city's roads are long)
    var sy = Math.sin(s.yaw), cy = Math.cos(s.yaw);
    // forward = (-sin yaw, -cos yaw); right = (cos yaw, -sin yaw)
    var wx = (-sy * f + cy * r), wz = (-cy * f - sy * r), wl = Math.hypot(wx, wz);
    if (wl > 1e-6) { wx = wx / wl * sp; wz = wz / wl * sp; } else { wx = 0; wz = 0; }
    var acc = s.grounded ? ACC_G : ACC_A;
    var dvx = wx - s.v.x, dvz = wz - s.v.z, dl = Math.hypot(dvx, dvz), mx = acc * dt;
    if (dl > mx) { dvx *= mx / dl; dvz *= mx / dl; }
    s.v.x += dvx; s.v.z += dvz;
    // jump (with a short grace time after leaving a ledge)
    if (s.jumpReq) {
      if (s.grounded || s.coyote > 0) { s.v.y = JUMP_V; s.grounded = false; s.coyote = 0; snd('jump', { level: 0.8 }); }
      s.jumpReq = false;
    }
    var p = s.p, ox = p.x, oz = p.z;
    moveAxis(s, 'x', s.v.x * dt, wx, wz);
    moveAxis(s, 'z', s.v.z * dt, wx, wz);
    // stay near the plate
    var B = s.bounds, nx = clamp(p.x, B.x0, B.x1), nz = clamp(p.z, B.z0, B.z1);
    if (nx !== p.x) { p.x = nx; s.v.x = 0; } if (nz !== p.z) { p.z = nz; s.v.z = 0; }
    // vertical
    var wasGround = s.grounded;
    s.v.y = Math.max(-MAXFALL, s.v.y - GRAV_L * dt);
    var ny = p.y + s.v.y * dt;
    if (s.v.y <= 0) {
      if (hits(s, p.x, ny, p.z)) {
        var land = Math.floor(ny + 1e-4) + 1, guard = 0;
        while (hits(s, p.x, land, p.z) && guard++ < 6) land++;
        if (!hits(s, p.x, land, p.z) && land <= p.y + 1e-3 + 1) {
          if (!wasGround && s.v.y < -40) snd('land', { level: Math.min(1, -s.v.y / 110) });
          p.y = land; s.v.y = 0; s.grounded = true;
        } else { s.v.y = 0; s.grounded = true; }
      } else {
        // walking down a step: snap to the support just below instead of falling (keeps stairs smooth)
        var snap = wasGround ? supportBelow(s, p.x, p.y, p.z, STEP_L) : null;
        if (snap !== null && snap <= p.y + 1e-6) { s.smoothY += p.y - snap; p.y = snap; s.v.y = 0; s.grounded = true; }
        else { p.y = ny; s.grounded = false; }
      }
    } else {
      if (hits(s, p.x, ny, p.z)) { s.v.y = 0; } else p.y = ny;
      s.grounded = false;
    }
    if (wasGround && !s.grounded) s.coyote = 0.12; else s.coyote = Math.max(0, s.coyote - dt);
    if (p.y < -60) respawn(s);
    s.moved = Math.hypot(p.x - ox, p.z - oz);
  }
  function moveAxis(s, ax, dd, wx, wz) {
    if (!dd) return;
    var p = s.p, x = p.x, z = p.z;
    var tx = ax === 'x' ? x + dd : x, tz = ax === 'z' ? z + dd : z;
    if (!hits(s, tx, p.y, tz)) { p.x = tx; p.z = tz; return; }
    // automatic step up (one brick at most); in the air only a plate, so ledges never snag a jump
    var base = Math.floor(p.y + 1e-4), maxLift = (s.grounded || s.coyote > 0) ? STEP_L : 1;
    for (var kk = 1; kk <= 3; kk++) {
      var yl = base + kk;
      if (yl - p.y > maxLift + 1e-3) break;
      if (!hits(s, tx, yl, tz) && !hits(s, x, yl, z)) {
        s.smoothY -= yl - p.y; p.y = yl; p.x = tx; p.z = tz; if (s.v.y < 0) s.v.y = 0;
        s.grounded = true; return;
      }
    }
    // blocked: move up to the wall, then slide (the other axis moves on its own)
    var c;
    if (ax === 'x') {
      c = dd > 0 ? Math.floor(x + R + dd) - R - 1e-3 : Math.floor(x - R + dd) + 1 + R + 1e-3;
      if ((dd > 0 ? c > x : c < x) && !hits(s, c, p.y, z)) p.x = c;
      s.v.x = 0;
    } else {
      c = dd > 0 ? Math.floor(z + R + dd) - R - 1e-3 : Math.floor(z - R + dd) + 1 + R + 1e-3;
      if ((dd > 0 ? c > z : c < z) && !hits(s, x, p.y, c)) p.z = c;
      s.v.z = 0;
    }
    // doorway help: when the wanted way is blocked only by a corner, ease sideways into the opening
    var want = ax === 'x' ? wx : wz;
    if (Math.abs(want) < 0.5 || Math.sign(want) !== Math.sign(dd)) return;
    var probe = Math.sign(dd) * 0.12;
    for (var off = 0.06; off <= 0.62; off += 0.08) {
      for (var sg = -1; sg <= 1; sg += 2) {
        var o2 = off * sg, ax2 = ax === 'x' ? p.x + probe : p.x + o2, az2 = ax === 'x' ? p.z + o2 : p.z + probe;
        var sx = ax === 'x' ? p.x : p.x + o2, sz = ax === 'x' ? p.z + o2 : p.z;
        if (!hits(s, ax2, p.y, az2) && !hits(s, sx, p.y, sz)) {
          var stepAmt = Math.min(Math.abs(o2), 2.5 / 120) * sg;
          if (ax === 'x') { if (!hits(s, p.x, p.y, p.z + stepAmt)) p.z += stepAmt; } else { if (!hits(s, p.x + stepAmt, p.y, p.z)) p.x += stepAmt; }
          return;
        }
      }
    }
  }

  /* ---------- camera ---------- */
  function camFree(s, x, y, z) {   // y in cells; a small box around the camera
    var ly = LY(), rr = 0.22;
    for (var a = -1; a <= 1; a += 2) for (var b = -1; b <= 1; b += 2) for (var c = -1; c <= 1; c += 2)
      if (s.camSolid(Math.floor(x + a * rr), Math.floor((y + c * rr) / ly), Math.floor(z + b * rr))) return false;
    return true;
  }
  var _dir = new THREE.Vector3();
  function placeCamera(s, dt, fx, fy, fz) {
    var cam = s.cam, ly = LY(), cp = Math.cos(s.pitch);
    _dir.set(-Math.sin(s.yaw) * cp, Math.sin(s.pitch), -Math.cos(s.yaw) * cp);
    if (s.view === 1) {
      cam.position.set(fx, fy + EYE_L * ly, fz);
      cam.lookAt(fx + _dir.x, fy + EYE_L * ly + _dir.y, fz + _dir.z);
      s.curDist = 0;
      return;
    }
    var px = fx, py = fy + 3.7, pz = fz, want = s.wantDist * (1 + 0.4 * (s.openK || 0)), dist = want;   // pulled back a little out in the open
    // march from the head back toward the wanted camera spot; stop short of the first solid cell
    if (!camFree(s, px, py, pz)) dist = 0.4;
    else for (var t = 0.25; t <= want + 1e-6; t += 0.12) {
      if (!camFree(s, px - _dir.x * t, py - _dir.y * t, pz - _dir.z * t)) { dist = Math.max(0.4, t - 0.3); break; }
    }
    // in at once when something blocks, out gently when it clears
    if (dist < s.curDist) s.curDist = dist; else s.curDist += (dist - s.curDist) * (1 - Math.exp(-dt * 3.5));
    var cy = Math.max(0.35, py - _dir.y * s.curDist);
    cam.position.set(px - _dir.x * s.curDist, cy, pz - _dir.z * s.curDist);
    cam.lookAt(px + _dir.x * 2, py + _dir.y * 2 + 0.2, pz + _dir.z * 2);
  }

  /* ---------- frame ---------- */
  function frame(s) {
    var tn = now(), dt = Math.min(0.06, Math.max(0.001, (tn - s.lastFrame) / 1000)), t0 = tn;
    // version 8: the sails' own clock runs with real time while walk mode runs (a long gap, e.g. a hidden tab, counts as a quarter second)
    s.spinT = (s.spinT || 0) + Math.min(0.25, Math.max(0, (tn - s.lastFrame) / 1000));
    s.frames.push(tn - s.lastFrame); if (s.frames.length > 120) s.frames.shift();
    s.lastFrame = tn;
    if (s.trip && s.trip.phase) { if (tripFrame(s, tn)) { s.renderer.render(s.scene, s.cam); return; } }
    if (s.photo) { photoFrame(s, dt, tn); s.cpu.push(now() - t0); if (s.cpu.length > 120) s.cpu.shift(); return; }
    var bo = s.ride, aboard = !!bo, p = s.p, F = s.fig;
    if (s.trip) { s.v.x = s.v.z = 0; }   // the card is open: the figure and the vehicle wait
    else if (aboard) drive(s, dt);
    else { var n = Math.ceil(dt / (1 / 150)), h = dt / n; for (var i = 0; i < n; i++) physics(s, h); }
    if (aboard) rideFrame(s, dt, tn);
    else {
    var ly = LY(), d = dims(), sp2 = Math.hypot(s.v.x, s.v.z);
    // visual smoothing of step-ups and step-downs; the plate stands a little above the grass
    s.smoothY *= Math.exp(-dt * 13); if (Math.abs(s.smoothY) < 1e-3) s.smoothY = 0;
    var outside;
    if (s.cityMode) { var gnd = BF.render.cityGround(p.x, p.z, s.map); outside = p.y < gnd.top + 0.5 ? gnd.drop : 0; }
    else outside = (p.x < 0 || p.z < 0 || p.x > s.plate.w || p.z > s.plate.d) && p.y < 0.5 ? -0.3 : 0;
    s.groundDrop += (outside - s.groundDrop) * (1 - Math.exp(-dt * 10));
    var fx = p.x, fy = (p.y + s.smoothY) * ly + s.groundDrop, fz = p.z;
    // figure: face the way it walks (third person) or the view (first person)
    if (sp2 > 0.3) { var tyaw = Math.atan2(-s.v.x, -s.v.z), dy = tyaw - s.figYaw; while (dy > Math.PI) dy -= 2 * Math.PI; while (dy < -Math.PI) dy += 2 * Math.PI; s.figYaw += dy * (1 - Math.exp(-dt * 12)); }
    if (s.view === 1) s.figYaw = s.yaw;
    F.group.position.set(fx, fy, fz); F.group.rotation.y = s.figYaw;
    // walk cycle
    var amt = s.grounded ? Math.min(1, sp2 / WALK) : 0.35;
    s.walkPhase += dt * (s.grounded ? sp2 * 1.75 : 0);
    var sw = Math.sin(s.walkPhase) * 0.75 * amt;
    if (!s.grounded) sw = 0.45;
    F.legs[0].rotation.x = sw; F.legs[1].rotation.x = s.grounded ? -sw : -0.25;
    F.arms[0].rotation.x = s.grounded ? -sw * 0.8 : -0.9; F.arms[1].rotation.x = s.grounded ? sw * 0.8 : -0.9;
    F.group.position.y += s.grounded ? Math.abs(Math.cos(s.walkPhase)) * 0.06 * amt : 0;
    // version 9: in or on a leaning tower the figure goes through the tower's shear (feet moved with the floor, the body leaning with the walls)
    var ln = s.cityMode ? leanAt(s, p.x, p.z) : null;
    s.leanNow = ln;
    if (ln) {
      var gp = F.group.position, hh = gp.y - ln.y0;
      _ls.set(1, ln.a, 0, 0, 0, 1, 0, 0, 0, ln.c, 1, 0, 0, 0, 0, 1);
      _lm.makeRotationY(s.figYaw).premultiply(_ls);
      _lm.setPosition(gp.x + ln.a * hh, gp.y, gp.z + ln.c * hh);
      F.group.matrixAutoUpdate = false; F.group.matrix.copy(_lm); F.group.matrixWorldNeedsUpdate = true;
    } else if (!F.group.matrixAutoUpdate) F.group.matrixAutoUpdate = true;
    var sg = Math.sin(s.walkPhase) >= 0 ? 1 : -1;
    if (s.grounded && sp2 > 1 && sg !== s.lastFootSign) snd('foot', { level: sp2 > WALK + 0.5 ? 0.9 : 0.65 });
    s.lastFootSign = sg;
    // shadow blob on the support below
    var sup = supportBelow(s, p.x, p.y + 0.5, p.z, 96), by = sup === null ? 0 : sup;
    F.blob.position.set(fx, by * ly + 0.02 + (sup === null || (s.cityMode ? by <= topAt(s, p.x, p.z) : sup === 0) ? s.groundDrop : 0) + 0.17, fz);
    var hgt = Math.max(0, p.y - by) * ly; F.blob.material.opacity = Math.max(0.15, 1 - hgt * 0.12); F.blob.scale.setScalar(Math.max(0.55, 1 - hgt * 0.05));
    if (ln) leanPoint(ln, F.blob.position);
    placeCamera(s, dt, fx, fy, fz);
    if (ln) {   // the camera through the same shear: its spot and the spot it looks at
      s.cam.getWorldDirection(_lt); _lt.multiplyScalar(4).add(s.cam.position);
      leanPoint(ln, s.cam.position); leanPoint(ln, _lt); s.cam.lookAt(_lt);
    }
    }
    // close to a wall the camera comes in behind the head: fade the figure out smoothly (a first-person-like view) instead of popping it away
    var fade = s.view === 3 ? clamp((s.curDist - 0.9) / 1.5, 0, 1) : 0;
    if (Math.abs(fade - (s.figFade == null ? -1 : s.figFade)) > 0.01 || (fade === 1 && s.figFade !== 1) || (fade === 0 && s.figFade !== 0)) {
      var tr = fade < 0.999;
      F.mats.forEach(function (m) { if (m.transparent !== tr) { m.transparent = tr; m.needsUpdate = true; } m.opacity = fade; m.depthWrite = !tr; });
      s.figFade = fade;
    }
    F.group.visible = fade > 0.02;
    F.blob.visible = s.view === 3 && !aboard;
    // sky, torches
    var t = (tn - s.started) / 1000;
    s.sky.update(t);
    if (s.sky.follow) s.sky.follow(p.x, p.z);
    // version 17: from high up one sees further (the haze and the studs move out); the border in the air shows while the plane flies
    var flying = aboard && bo.type === 'plane' && bo.st.air, rk = flying ? clamp((bo.st.y - 5) / 30, 0, 1) : 0;
    s.reachK = (s.reachK || 0) + (rk - (s.reachK || 0)) * (1 - Math.exp(-dt * 2.5)); if (Math.abs(rk - s.reachK) < 0.003) s.reachK = rk;
    if (s.sky.reach) s.sky.reach(s.reachK);
    if (s.world.border && flying !== !!s.ringOn) { s.ringOn = flying; s.world.border(flying); }
    s.world.update(t, { night: s.sky.night(), camera: s.cam, focus: p, spin: s.spinT, reach: 1 + 1.4 * s.reachK });
    cityTick(s, tn);
    rideTick(s, tn);
    if (BF.sound && BF.sound.engine) { var ek = aboard ? Math.min(1, Math.abs(bo.st.u) / bo.v.speed) : 0; try { BF.sound.engine(aboard ? 0.35 + 0.65 * ek : 0, ek, aboard ? bo.type : undefined); } catch (e) {} }
    // hint fades after the first moves or after a while
    if (!s.hintGone && ((s.firstInput && tn - s.firstInput > 3500) || tn - s.hintAt > 9000)) { s.hintGone = true; s.dom.hint.classList.add('bw-fade'); }
    s.renderer.render(s.scene, s.cam);
    s.cpu.push(now() - t0); if (s.cpu.length > 120) s.cpu.shift();
    // 'auto' graphics: after a few seconds of slow frames, drop shadows and pixel ratio
    if (!s.autoChecked && !s.photo && tn - s.started > 4000 && s.frames.length >= 30) {
      s.autoChecked = true;
      var avg = s.frames.reduce(function (a, b) { return a + b; }, 0) / s.frames.length;
      var q = BF.render.quality();
      if (q.mode === 'auto' && avg > 40) {
        q = BF.render._autoDown(true);
        s.renderer.setPixelRatio(q.pixelRatio);
        if (!q.shadows && s.renderer.shadowMap.enabled) { s.renderer.shadowMap.enabled = false; s.scene.traverse(function (o) { if (o.material) { (Array.isArray(o.material) ? o.material : [o.material]).forEach(function (mm) { mm.needsUpdate = true; }); } }); }
        s.w = 0; s.resize(); s.autoDown = true;
      }
    }
  }


  /* ---------- vehicles: version 10 the boat, version 11 the car ----------
     A finished set with a `vehicle` (type 'boat' or 'car') stands in the city as one group (render.js makeCity: handle.vehicle(id) moves
     it). One record per vehicle ({ b, id, v, type, api, st: { x, z, yaw, u, s, w }, aboard, dock }); s.boat and s.car name them, s.ride
     is the one the figure is in. The same code gets in, gets out, saves, drives and places the camera for both; what differs by type:
     the physics and its ground (core.boatStep on the sea, core.carStep on the streets and grass, both through core.vehicleStep), where
     getting out is possible (a boat at a landing; a car anywhere with room beside it), the camera's distance and how the figure sits.
     Near a parked vehicle, "E · Get in" puts the figure in it; "E · Get out" puts it ashore (boat) or on the ground beside the car.
     Places are kept in state.vehicles[id]. Version 16: a vehicle is in one map (state.vehicles[id].city); s.vehs holds those in this one. */
  function wrapA(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }
  function setupVehicles(s, resume) {
    var c = C();
    s.vehs = []; s.boat = null; s.car = null; s.plane = null; s.ride = null; s.air = null;
    if (!s.cityMode || !c || !c.vehicleState || !s.world || typeof s.world.vehicle !== 'function') return;
    // the car's ground needs the trees and lamp posts render.js placed (version 11)
    if (c.setCityProps) { try { c.setCityProps({ trees: s.world.trees || [], lamps: (s.world.lamps || []).map(function (l) { return [l.x, l.z]; }) }, s.map); } catch (e) {} }
    (c.BUILDINGS || []).forEach(function (b) {
      if (!b.vehicle || (b.vehicle.type === 'car' && !c.carStep) || (b.vehicle.type === 'boat' && !c.boatStep) || (b.vehicle.type === 'plane' && !c.planeStep)) return;
      var vh = setupVehicle(s, b, resume); if (!vh) return;
      s.vehs.push(vh); if (!s[vh.type]) s[vh.type] = vh;
    });
    var first = null; s.vehs.forEach(function (vh) { if (vh.wantAboard) { if (first) vh.wantAboard = false; else first = vh; } });   // in one at a time
    // the walker cannot walk through a parked car (a solid box up to its roll bar): wrap the city's collision
    var base = s.solid;
    s.solid = function (x, y, z) {
      if (y >= 0 && y < 20) for (var i = 0; i < s.vehs.length; i++) { var vh = s.vehs[i]; if (vh.type !== 'boat' && !vh.aboard && c.carBlocks(vh.v, vh.st, x, z)) return true; }
      return base(x, y, z);
    };
  }
  function fitsAt(s, vh, pose) { var c = C();
    if (vh.type === 'plane') { var A = s.map.air.park; return pose.x === A.x && pose.z === A.z || c.planeGroundFree(s.map, pose.x, pose.z) && c.airField(s.o.state, s.map).roll(pose.x, pose.z); }   // version 17
    return vh.type === 'car' ? c.carFits(vh.v, pose, s.map) : c.boatFits(vh.v, pose, s.map); }
  function setupVehicle(s, b, resume) {
    var c = C(), o = s.o, st = o.state, api = s.world.vehicle(b.id), vs = c.vehicleState(st, b.id), kept = st && st.vehicles && st.vehicles[b.id];
    if (!vs) {   // not finished: it stands on its plot. A place kept from before goes back home, so a vehicle finished again waits at home
      if (kept) { var h = c.vehicleHome(b.id); if (kept.x !== h.x || kept.z !== h.z || kept.aboard || (kept.city || 'home') !== 'home') st.vehicles[b.id] = h; }
      return null;
    }
    if ((vs.city || 'home') !== s.map.id) {   // version 16: it is in another map; left there with the player aboard (the walk was closed), it is moored or parked
      if (kept && kept.aboard) st.vehicles[b.id] = b.vehicle.type !== 'boat' ? { city: vs.city, x: vs.x, z: vs.z, yaw: vs.yaw, dock: null, aboard: false } : c.vehicleRest(b.id, vs.city, vs.x, vs.z) || c.vehicleHome(b.id);
      return null;
    }
    if (!api) return null;
    var vh = { b: b, id: b.id, v: b.vehicle, type: b.vehicle.type, api: api, st: { x: +vs.x, z: +vs.z, yaw: +vs.yaw, u: 0, s: 0, w: 0 }, aboard: false, dock: vs.dock || null, wantAboard: !!vs.aboard, hits: 0, steer: 0 };
    function put(q) { vh.st.x = q.x; vh.st.z = q.z; vh.st.yaw = q.yaw; vh.dock = q.dock; }
    if (!fitsAt(s, vh, vh.st)) put(s.map.id === 'home' ? c.vehicleHome(b.id) : c.vehicleRest(b.id, s.map, vh.st.x, vh.st.z));
    if (vh.type === 'boat' ? !vh.dock && !(resume && vh.wantAboard) : vh.wantAboard && !resume) {
      // a walk begins on foot (version 15: always, but for a page reloaded aboard or an arrival in the vehicle): a boat left at sea drifts to the
      // nearest landing and waits there; a car stays where it was left
      if (vh.type === 'boat') { var rest = c.vehicleRest(b.id, s.map, vh.st.x, vh.st.z); if (rest) put(rest); }
      vh.wantAboard = false;
    }
    if (vh.type === 'plane') { vh.st.y = vh.st.vy = vh.st.bank = vh.st.pitch = 0; vh.st.air = vh.st.up = false; }
    show(vh);
    return vh;
  }
  // draw a vehicle where its state says (version 17: the plane with its height, its lean and its engine)
  function show(vh) { var t = vh.st; vh.api.drive(t.x, t.z, t.yaw, t.u, t.w, vh.steer || 0, vh.type === 'plane' ? { y: t.y || 0, pitch: t.pitch || 0, bank: t.bank || 0, on: vh.aboard ? 0.3 + 0.7 * Math.min(1, Math.abs(t.u) / vh.v.speed) : 0 } : undefined); }
  function storeVehicles(s) {
    var st = s.o.state; if (!s.vehs || !s.vehs.length || !st || typeof st !== 'object') return;
    if (!st.vehicles || typeof st.vehicles !== 'object') st.vehicles = {};
    s.vehs.forEach(function (vh) {
      if (vh.type === 'plane' && vh.st.air) { st.vehicles[vh.id] = C().vehicleRest(vh.id, s.map); return; }   // version 17: left in the air, it waits on this map's apron
      st.vehicles[vh.id] = { city: s.map.id, x: Math.round(vh.st.x * 100) / 100, z: Math.round(vh.st.z * 100) / 100, yaw: Math.round(wrapA(vh.st.yaw) * 1000) / 1000, dock: vh.aboard ? null : (vh.dock || null), aboard: !!vh.aboard };
    });
  }
  function storeBoat(s) { storeVehicles(s); }
  function saveNow(s) { storeVehicles(s); if (typeof s.o.save === 'function') { try { s.o.save(s.o.state); } catch (e) {} } }
  // is the figure standing next to this vehicle (on the ground beside it)? "Get in" is offered there
  function nearVehicle(s, vh) {
    var p = s.p, c = C();
    if (vh.type !== 'boat') {
      var top = topAt(s, p.x, p.z);
      return p.y <= top + 4 && c.carNear(vh.v, vh.st, p.x, p.z);
    }
    var fx = -Math.sin(vh.st.yaw), fz = -Math.cos(vh.st.yaw), dx = p.x - vh.st.x, dz = p.z - vh.st.z;
    var a = dx * fx + dz * fz, b = -dx * fz + dz * fx, ca = clamp(a, -vh.v.length / 2, vh.v.length / 2), cb = clamp(b, -vh.v.width / 2, vh.v.width / 2);
    if (p.y > 6) return false;
    // a moored boat may lie up to 3 studs off the landing (see core.landingNear), and the figure stands a little inside the edge:
    // so it is always in reach from the edge beside it, and from the spot where the figure stepped ashore
    if (Math.hypot(a - ca, b - cb) <= 5.2) return true;
    return !!(vh.outP && vh.dock && Math.hypot(p.x - vh.outP.x, p.z - vh.outP.z) <= 2.5);
  }
  function nearBoat(s) { return s.boat ? nearVehicle(s, s.boat) : false; }
  function rideAction(s) {
    if (s.infoOpen || s.trip) return;
    if (s.ride) getOut(s); else if (s.atGate) openTravel(s, null); else if (s.rideText && s.rideNear) getIn(s, s.rideNear);
  }
  function getIn(s, vh, resume) {
    if (!vh || vh.aboard || s.ride) return;
    vh.aboard = true; vh.dock = null; vh.outP = null; vh.outSide = null; vh.prevYaw = vh.st.yaw; vh.st.u = vh.st.s = vh.st.w = 0; vh.touching = false; vh.steer = 0;
    s.ride = vh;
    var F = s.fig, car = vh.type !== 'boat', pl = vh.type === 'plane'; F.group.matrixAutoUpdate = true; if (F.group.parent) F.group.parent.remove(F.group);
    vh.api.rocker.add(F.group); F.group.position.copy(vh.api.seat); F.group.rotation.set(0, -Math.PI / 2, 0);
    if (car) F.group.position.y -= HL * LY() * 0.36 - 0.02;   // seated: the hips on the cushion (render's figure has its hips at 36% of its height)
    s.v.x = s.v.y = s.v.z = 0; s.jumpReq = false; s.grounded = true; s.smoothY = 0; s.groundDrop = 0;
    s.yaw = vh.st.yaw; s.pitch = pl ? PLANE_PITCH : car ? -0.36 : -0.25; s.lookAt = 0; s.curDist = pl ? 14 : car ? 8 : 12;
    if (pl) startPlane(s, vh);
    s.hintGone = false; s.firstInput = 0; setHint(s); s.rideText = undefined; s.placeAt = 0;
    if (!resume) snd('click');
    saveNow(s);
  }
  // version 17: the air of this map (the sets as they are built now) and the car and the boat that stand in it
  var PLANE_PITCH = -0.33;
  function startPlane(s, vh) {
    var c = C(), F = s.air = c.airField(s.o.state, s.map); F.others = [];
    s.vehs.forEach(function (q) {
      if (q === vh) return;
      if (q.type === 'car') F.others.push({ x: q.st.x, z: q.st.z, r: 3.8, h: 6.4 });
      else [-6, 0, 6].forEach(function (a) { F.others.push({ x: q.st.x - Math.sin(q.st.yaw) * a, z: q.st.z - Math.cos(q.st.yaw) * a, r: 5, h: 11 }); });
    });
    if (!s.flown) { s.dom.note.textContent = T(s.touchMode ? 'walk.flyTipTouch' : 'walk.flyTip'); s.dom.note.hidden = false; s.noteUntil = now() + 9000; }
  }
  // where the figure may stand when it gets out of a car: the first of core.carExits where its body is free (not in the sea, not in
  // anything solid, not in the car itself, not up a ledge it could not have climbed), or null
  function carExitSpot(s, vh) {
    var c = C(), list = c.carExits(vh.v, vh.st), B = s.bounds;
    for (var i = 0; i < list.length; i++) {
      var x = list[i][0], z = list[i][1], top = topAt(s, x, z);
      if (x < B.x0 || z < B.z0 || x > B.x1 || z > B.z1 || top > 3) continue;
      if (wetAt(s, x - R, z - R) || wetAt(s, x + R, z - R) || wetAt(s, x - R, z + R) || wetAt(s, x + R, z + R)) continue;
      if (hits(s, x, top, z) || !c.carNear(vh.v, vh.st, x, z)) continue;
      return { x: x, z: z, y: top, side: list[i][2] };
    }
    return null;
  }
  function getOut(s) {
    var vh = s.ride, c = C(); if (!vh) return false;
    var spot = null, near = null;
    if (vh.type === 'plane' && (vh.st.air || Math.abs(vh.st.u) > 2.5)) { s.dom.note.textContent = T(vh.st.air ? 'walk.landFirst' : 'walk.stopFirst'); s.dom.note.hidden = false; s.noteUntil = now() + 2600; return false; }
    if (vh.type !== 'boat') {
      vh.aboard = false;   // parked: its box is solid for the walker while the spot is tested
      spot = carExitSpot(s, vh);
      if (!spot) { vh.aboard = true; s.dom.note.textContent = T('walk.noRoom'); s.dom.note.hidden = false; s.noteUntil = now() + 2600; return false; }
    } else {
      near = c.landingNear(vh.v, vh.st, 0, s.map);
      if (!near) { s.dom.note.textContent = T('walk.dockHint'); s.dom.note.hidden = false; s.noteUntil = now() + 2600; return false; }
    }
    vh.aboard = false; s.ride = null; vh.dock = near ? near.landing.id : null; vh.st.u = vh.st.s = vh.st.w = 0; vh.steer = 0; show(vh);
    var F = s.fig; if (F.group.parent) F.group.parent.remove(F.group); s.scene.add(F.group); F.group.rotation.set(0, 0, 0);
    s.dom.note.hidden = true; s.noteUntil = 0;
    if (spot) {
      // the checked spot itself (no search round it): the figure stands there at once, and "Get in" is offered there
      s.p = { x: spot.x, y: spot.y, z: spot.z }; s.v = { x: 0, y: 0, z: 0 }; s.grounded = true; s.coyote = 0; s.smoothY = 0;
      s.yaw = s.figYaw = vh.st.yaw; vh.outSide = spot.side;
    } else {
      var top = topAt(s, near.out[0], near.out[1]);
      s.spawn = { x: near.out[0], y: top, z: near.out[1], yaw: vh.st.yaw };
      vh.outP = { x: near.out[0], z: near.out[1] };
      respawn(s); s.yaw = vh.st.yaw;
    }
    s.hintGone = false; s.firstInput = 0; setHint(s); s.rideText = undefined; s.placeAt = 0;
    snd('click'); saveNow(s);
    return true;
  }
  function drive(s, dt) {
    var vh = s.ride, k = s.keys, c = C();
    var f = clamp((k.KeyW || k.ArrowUp ? 1 : 0) - (k.KeyS || k.ArrowDown ? 1 : 0) + s.touch.y, -1, 1);
    var r = clamp((k.KeyD || k.ArrowRight ? 1 : 0) - (k.KeyA || k.ArrowLeft ? 1 : 0) + s.touch.x, -1, 1);
    var n = Math.ceil(dt / (1 / 120)), h = dt / n, hit = false, res = null;
    if (vh.type === 'plane') { flyPlane(s, vh, f, r, dt); return; }
    var was = [vh.st.x, vh.st.z, vh.st.yaw], pk = vh.type === 'car' && s.plane;
    for (var i = 0; i < n; i++) { res = c.vehicleStep(vh.v, vh.st, { f: f, r: r }, h, s.map); if (res.hit) hit = true; }
    if (pk) {   // version 17: the car stops at the parked plane (it may always move away from it)
      var gap = function (q) { var d = 1e9; vh.v.outline.forEach(function (o) { var pt = c.vehiclePoint(vh.v, q, o[0], o[1]); d = Math.min(d, c.carDist(pk.v, pk.st, pt[0], pt[1])); }); return d; };
      var g1 = gap(vh.st); if (g1 < 0.4 && g1 <= gap({ x: was[0], z: was[1], yaw: was[2] })) { vh.st.x = was[0]; vh.st.z = was[1]; vh.st.yaw = was[2]; vh.st.u = vh.st.s = vh.st.w = 0; hit = true; }
    }
    if (hit) { vh.hits++; if (!vh.touching && Math.abs(vh.st.u) + 1 > 2) snd('land', { level: 0.45 }); }
    vh.touching = hit; vh.road = res ? !!res.road : false;
    vh.steer += (-r - vh.steer) * (1 - Math.exp(-dt * 10));   // the front wheels follow the A / D keys (left positive)
    vh.api.drive(vh.st.x, vh.st.z, vh.st.yaw, vh.st.u, vh.st.w, vh.steer);
    checkExit(s, vh);
    s.p.x = vh.st.x; s.p.z = vh.st.z; s.p.y = 0; s.v.x = s.v.y = s.v.z = 0; s.moved = 0;
  }
  // version 17: one frame of flying (or rolling): W / S speed, A / D turn, Space up, Shift (or Q) down; the buttons on a touch screen
  function flyPlane(s, vh, f, r, dt) {
    var c = C(), k = s.keys, up = clamp((k.space ? 1 : 0) - (k.shift || k.KeyQ ? 1 : 0) + (s.touch.c || 0), -1, 1), n = Math.ceil(dt / (1 / 60)), h = dt / n, hit = false;
    for (var i = 0; i < n; i++) {
      var res = c.planeStep(vh.v, vh.st, { f: f, r: r, c: up }, h, s.air); if (res.hit) hit = true;
      if (res.touch) snd('land', { level: 0.6 });
      if (res.lift) { s.flown = true; s.noteUntil = 1; }
      if (vh.st.air && c.planeOut(s.map, vh.st.x, vh.st.z)) break;
    }
    if (hit) { vh.hits++; if (!vh.touching && now() - (vh.hitAt || 0) > 900) { vh.hitAt = now(); snd('land', { level: 0.35 }); } }
    vh.touching = hit; vh.road = !vh.st.air && s.air.paved(vh.st.x, vh.st.z);
    vh.steer += (-r - vh.steer) * (1 - Math.exp(-dt * 10)); show(vh);
    s.p.x = vh.st.x; s.p.z = vh.st.z; s.p.y = 0; s.v.x = s.v.y = s.v.z = 0; s.moved = 0;
    if (vh.st.air && !s.trip && c.planeOut(s.map, vh.st.x, vh.st.z)) openTravel(s, 'plane');
  }
  // aboard: the figure at the helm (standing in the boat, seated in the car); the camera behind and above (or at the figure's eyes)
  function rideFrame(s, dt, tn) {
    var vh = s.ride, F = s.fig, ly = LY(), cam = s.cam, car = vh.type !== 'boat', pl = vh.type === 'plane';
    F.legs[0].rotation.x = car ? -1.45 : 0; F.legs[1].rotation.x = car ? -1.45 : 0; F.arms[0].rotation.x = car ? -0.95 : -1.05; F.arms[1].rotation.x = car ? -0.95 : -1.05;
    if (!F.group.matrixAutoUpdate) F.group.matrixAutoUpdate = true;
    s.leanNow = null;
    // the view turns with the vehicle; in third person it settles behind it when the player has not looked round for a moment
    s.yaw += vh.st.yaw - (vh.prevYaw == null ? vh.st.yaw : vh.prevYaw); vh.prevYaw = vh.st.yaw;
    var pitch0 = pl ? PLANE_PITCH : car ? -0.36 : -0.25;
    if (s.view === 3 && !s.locked && tn - (s.lookAt || 0) > 1600) {
      s.yaw += wrapA(vh.st.yaw - s.yaw) * (1 - Math.exp(-dt * (car ? 2.2 : 1.6)));
      s.pitch += (pitch0 - s.pitch) * (1 - Math.exp(-dt * 1.2));
    }
    var cp = Math.cos(s.pitch);
    _dir.set(-Math.sin(s.yaw) * cp, Math.sin(s.pitch), -Math.cos(s.yaw) * cp);
    vh.api.root.updateMatrixWorld(true);
    if (s.view === 1) {
      if (car && vh.api.eye) _lv.copy(vh.api.eye); else { _lv.copy(vh.api.seat); _lv.y += EYE_L * ly; }
      vh.api.rocker.localToWorld(_lv);
      cam.position.copy(_lv); cam.lookAt(_lv.x + _dir.x, _lv.y + _dir.y + (pl ? Math.tan(vh.st.pitch || 0) * 0.7 + 0.12 : 0), _lv.z + _dir.z); s.curDist = 0;
      if (pl) cam.rotateZ((vh.st.bank || 0) * 0.7);   // the horizon leans with the plane
      return;
    }
    // behind the vehicle's middle and above it, the whole of it in view: about 26 studs for the boat (the line of sight passes under the
    // wheelhouse roof to the figure at the helm), 17 for the little car. The mouse wheel brings it nearer or further (as when walking).
    var px = vh.st.x, py = pl ? (vh.st.y || 0) + 4 : 2.0, pz = vh.st.z, want = (pl ? 27 : car ? 17 : 26) * s.wantDist / 7.5, dist = want;   // version 17: 27 for the plane
    for (var t = 2; t <= want + 1e-6; t += 0.25) if (!camFree(s, px - _dir.x * t, py - _dir.y * t, pz - _dir.z * t)) { dist = Math.max(2, t - 0.4); break; }
    if (dist < s.curDist) s.curDist = dist; else s.curDist += (dist - s.curDist) * (1 - Math.exp(-dt * 3));
    cam.position.set(px - _dir.x * s.curDist, Math.max(0.8, py - _dir.y * s.curDist), pz - _dir.z * s.curDist);
    cam.lookAt(px + _dir.x * 3, py + _dir.y * 3 + 0.3, pz + _dir.z * 3);
  }
  // the E prompt by a vehicle or (aboard a boat) a landing (one E prompt at a time; the nearest vehicle), and the short note
  function rideTick(s, tn) {
    if (s.noteUntil && tn > s.noteUntil) { s.noteUntil = 0; s.dom.note.hidden = true; }
    if (!s.cityMode) return;
    var txt = null, c = C(), nearV = null, G = s.map.gate || (s.map.exits && s.map.exits.car && s.map.exits.car.foot), atG = !!G && !s.ride && !s.infoOpen && s.grounded && s.p.y < 4 && Math.hypot(s.p.x - G.x, s.p.z - G.z) < (G.r || 6.5);
    s.atGate = atG;   // version 15: the arrival gate of a country; version 16: Home Town's highway exit, by its sign
    if (s.trip) { atG = s.atGate = false; }
    else if (s.ride) { if (s.ride.type === 'plane' ? !s.ride.st.air && Math.abs(s.ride.st.u) < 2.5 : s.ride.type === 'car' || c.landingNear(s.ride.v, s.ride.st, 0, s.map)) txt = T('walk.getOut'); }
    else if (!s.infoOpen && s.grounded) {
      var bd = 1e9;
      s.vehs.forEach(function (vh) { if (nearVehicle(s, vh)) { var d = Math.hypot(vh.st.x - s.p.x, vh.st.z - s.p.z); if (d < bd) { bd = d; nearV = vh; } } });
      if (nearV) { txt = T('walk.getIn'); s.atGate = false; } else if (atG) txt = T('travel.go');
    }
    s.rideNear = nearV;
    if (txt !== s.rideText) { s.rideText = txt; s.dom.rideBtn.hidden = !txt; if (txt) s.dom.rideBtn.lastChild.textContent = txt; if (txt) s.dom.readBtn.hidden = true; }
  }

  /* ---------- version 15: travelling between the maps ----------
     Driving the car into a map's road exit (Home Town's highway exit, a country's gate) or sailing the boat into its sea exit stops it and
     opens the "Where to?" card (openTravel); on foot E at the gate (Home Town: by the highway exit's sign) opens the same card. Choosing a map
     starts a crossing: s.trip.phase 'out' (fade to dark with one line), 'load' (the old map is taken away, the new one built), 'in'. Close /
     Esc: the vehicle is put just inside the exit, turned back into the map. Version 16: the vehicle goes along: the player arrives in it, just
     inside the exit of the new map; on foot he arrives at the gate (Home Town: its spawn) and the vehicles stay where they are. */
  var FADE = 420;
  function inRect(r, x, z) { return x >= r.x && x < r.x + r.w && z >= r.z && z < r.z + r.d; }
  function checkExit(s, vh) {
    var ex = s.map.exits && s.map.exits[vh.type]; if (!ex || s.trip) return;
    if (!inRect(ex.zone, vh.st.x, vh.st.z)) { s.zoneArmed = true; return; }
    if (!s.zoneArmed) return;             // it has to come in from outside
    vh.st.u = vh.st.s = vh.st.w = 0; vh.steer = 0; show(vh);
    openTravel(s, vh.type);
  }
  function noWay(by, map) { return !!by && (by === 'boat' && !map.seaRoute || !(map.exits && map.exits[by])); }
  // by: 'car', 'boat' or null (on foot, at a gate)
  function openTravel(s, by, again) {
    var c = C(), box = s.dom.tripBox, first = null, was = again && document.activeElement && document.activeElement.getAttribute('data-map');
    if (s.photo || s.infoOpen || s.trip && !again) return;
    s.trip = { by: by };
    try { if (document.pointerLockElement === s.dom.stage) document.exitPointerLock(); } catch (e) {}
    s.keys = {}; s.touch.x = s.touch.y = s.touch.c = 0; s.jumpReq = false; s.v.x = s.v.y = s.v.z = 0;
    box.innerHTML = '';
    var card = el('div', 'bw-tripcard', box); card.setAttribute('role', 'dialog'); card.setAttribute('aria-modal', 'true'); card.setAttribute('aria-label', T('travel.title'));
    el('h2', null, card, T('travel.title'));
    var x = el('button', 'bw-btn bw-x', card, '\u00d7'); x.type = 'button'; x.title = T('closeEsc'); x.setAttribute('aria-label', T('close'));
    x.addEventListener('click', function (e) { e.stopPropagation(); cancelTravel(s); });
    var grid = el('div', 'bw-maps', card);
    c.CITIES.forEach(function (m) {
      var here = m === s.map, no = noWay(by, m), b = el('button', 'bw-map' + (here ? ' bw-here' : ''), grid); b.type = 'button'; b.setAttribute('data-map', m.id);
      if (BF.render.mapIcon) b.insertAdjacentHTML('beforeend', BF.render.mapIcon(m.id));
      el('b', null, b, D(m, 'name'));
      if (here || no) { b.disabled = true; el('small', null, b, T(here ? 'travel.here' : 'travel.noSea')); }
      else if (!first || was === m.id) first = b;
      b.addEventListener('click', function (e) { e.stopPropagation(); travel(s, m); });
    });
    var cl = el('button', 'bw-btn bw-tripclose', card, T('close')); cl.type = 'button'; cl.addEventListener('click', function (e) { e.stopPropagation(); cancelTravel(s); });
    box.hidden = false; box.onclick = function (e) { if (e.target === box) cancelTravel(s); };
    s.dom.readBtn.hidden = true; s.dom.rideBtn.hidden = true; s.rideText = undefined;
    try { if (BF.sound && BF.sound.engine) BF.sound.engine(0); } catch (e) {}
    if (first) try { first.focus({ preventScroll: true }); } catch (e) {}
    if (!again) snd('click');
  }
  function closeCard(s) { s.dom.tripBox.hidden = true; s.dom.tripBox.innerHTML = ''; s.keys = {}; s.placeAt = 0; try { s.dom.stage.focus({ preventScroll: true }); } catch (e) {} }
  // arrows move among the six buttons (three in a row), Tab stays in the card, Enter / Space press (the browser does), Esc closes
  function travelKey(s, e, down) {
    if (!down) return;
    var key = e.key || '', code = e.code || '';
    if (s.trip.phase) return;
    if (key === 'Escape' || code === 'Escape') { e.preventDefault(); cancelTravel(s); return; }
    var all = Array.prototype.slice.call(s.dom.tripBox.querySelectorAll('button')).filter(function (b) { return !b.disabled; });
    var maps = Array.prototype.slice.call(s.dom.tripBox.querySelectorAll('.bw-map')), i = maps.indexOf(document.activeElement), a = all.indexOf(document.activeElement);
    if (key === 'Tab') { e.preventDefault(); if (all.length) all[((a < 0 ? (e.shiftKey ? 0 : -1) : a) + (e.shiftKey ? -1 : 1) + all.length) % all.length].focus(); return; }
    var cols = 3; if (maps.length > 1) { var t0 = maps[0].getBoundingClientRect().top; cols = maps.filter(function (b) { return Math.abs(b.getBoundingClientRect().top - t0) < 4; }).length; }
    var d = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[key || code];
    if (!d) return;
    e.preventDefault();
    if (i < 0) { for (i = 0; i < maps.length; i++) if (!maps[i].disabled) { maps[i].focus(); break; } return; }
    for (var k = i + d; k >= 0 && k < maps.length; k += d) if (!maps[k].disabled) { maps[k].focus(); return; }
  }
  function cancelTravel(s) {
    if (!s.trip || s.trip.phase) return;
    var by = s.trip.by; s.trip = null; closeCard(s); snd('click');
    if (by && s.ride) { putAtExit(s, s.ride); saveNow(s); }
  }
  // the vehicle just inside its exit, turned toward the town, the view behind it
  // version 17: a plane is in the air there: back from the border (turned inward, a little inside it), or, arriving, on the line of the runway
  function putAtExit(s, vh, arriving) {
    if (vh.type === 'plane') {
      var t = vh.st, q = arriving ? s.map.air.arrive : C().planeBack(s.map, t.x, t.z);
      t.x = q.x; t.z = q.z; t.yaw = q.yaw; t.y = arriving ? q.y : Math.max(t.y, s.air.soft(q.x, q.z), C().planeFloor(s.air, q.x, q.z)); t.air = true; t.up = false; t.u = arriving ? 17 : Math.max(18, Math.min(24, t.u)); t.w = t.s = t.vy = t.bank = t.pitch = 0;
      vh.touching = false; vh.prevYaw = t.yaw; show(vh); s.p.x = t.x; s.p.z = t.z; s.p.y = 0; s.yaw = t.yaw; s.lookAt = 0; return;
    }
    var bk = s.map.exits[vh.type].back;
    vh.st.x = bk.x; vh.st.z = bk.z; vh.st.yaw = bk.yaw; vh.st.u = vh.st.s = vh.st.w = 0; vh.steer = 0; vh.touching = false; vh.prevYaw = bk.yaw;
    show(vh); s.p.x = bk.x; s.p.z = bk.z; s.p.y = 0; s.yaw = bk.yaw; s.lookAt = 0; s.zoneArmed = true;
  }
  function travel(s, to) {
    if (!s.trip || s.trip.phase || !to || to === s.map || noWay(s.trip.by, to)) return;
    s.dom.fade.firstChild.textContent = T('travel.arrow', { from: D(s.map, 'name'), to: D(to, 'name') });
    s.trip.to = to; s.trip.phase = 'out'; s.trip.t = now(); closeCard(s);
    s.dom.fade.hidden = false; s.dom.fade.style.opacity = '0'; snd('click');
  }
  // one frame of a crossing; true while nothing else should run
  function tripFrame(s, tn) {
    var tr = s.trip, k = clamp((tn - tr.t) / FADE, 0, 1), fd = s.dom.fade;
    if (tr.phase === 'out') { fd.style.opacity = String(k); if (k >= 1) tr.phase = 'dark'; return true; }
    if (tr.phase === 'dark') { tr.phase = 'load'; return true; }   // one frame more, so the line is on the screen while the map is built
    if (tr.phase === 'load') { arrive(s, tr); tr.phase = 'in'; tr.t = now() + 60; s.lastFrame = now(); return false; }
    fd.style.opacity = String(1 - k);
    if (k >= 1) { fd.hidden = true; s.trip = null; }
    return false;
  }
  function arrive(s, tr) {
    var st = s.o.state, to = tr.to, G = to.gate, by = tr.by && s.ride ? s.ride : null, id = by && by.id;
    storeVehicles(s);
    if (by) { var bk = by.type === 'plane' ? to.air.park : to.exits[by.type].back; st.vehicles[id] = { city: to.id, x: bk.x, z: bk.z, yaw: bk.yaw, dock: null, aboard: true }; }   // it comes along
    unbuildMap(s); buildMap(s, to, !!by);
    st.city = to.id;
    var vh = null; if (by) s.vehs.forEach(function (q) { if (q.id === id) vh = q; });
    var a = G ? G.at : to.spawn;
    s.spawn = { x: a.x, y: a.y || 0, z: a.z, yaw: a.yaw || 0 }; s.pitch = -0.2; respawn(s);
    s.fig.group.matrixAutoUpdate = true; s.curDist = s.wantDist; s.figFade = null;
    s.placeText = null; s.placeAt = 0; s.rideText = undefined; s.hintGone = false; s.firstInput = 0; s.zoneArmed = false; s.groundDrop = 0;
    if (vh) { if (vh.type === 'plane') s.flown = true; getIn(s, vh, true); putAtExit(s, vh, true); }
    else setHint(s);
    if (s.o.onTravel) { try { s.o.onTravel(to.id); } catch (e) {} }
    saveNow(s);
  }

  /* ---------- version 12: photo mode ----------
     P or the Photo button: the buttons, labels, prompts, hints and the card go away (walk.css .bw-photo) and photo.js lays its frame and bar
     over the view. A free camera starts exactly at the current view (its place and direction); W A S D / arrows move it, E / Space up,
     Q / Shift down, drag looks, the wheel zooms (field of view). The figure, the car and the boat stay where they are (no physics, no driving:
     the keys go to the camera), the world keeps living (sails, water, torches). Leaving puts back the day setting, the view, the figure, the
     captured mouse; nothing of it is saved. The picture is rendered by the same renderer at the frame's fixed size and read in the same task. */
  function enterPhoto(s) {
    if (s.photo || s.trip || !s.alive || !s.sky || !s.renderer || s.infoOpen || !BF.photo || typeof BF.photo.open !== 'function') return;
    var cam = s.cam, F = s.fig; cam.updateMatrixWorld(); cam.getWorldDirection(_lt);
    var ph = { x: cam.position.x, y: cam.position.y, z: cam.position.z, yaw: Math.atan2(-_lt.x, -_lt.z), pitch: Math.asin(clamp(_lt.y, -1, 1)), vx: 0, vy: 0, vz: 0,
      zoom: 1, night: !s.day, fig: !!(F.group.visible && (s.figFade == null || s.figFade > 0.5)), wasLocked: !!s.locked, start: cam.position.toArray(), startDir: _lt.toArray() };
    try { if (s.locked && document.pointerLockElement === s.dom.stage) document.exitPointerLock(); } catch (e) {}
    s.keys = {}; s.touch.x = s.touch.y = s.touch.c = 0; s.jumpReq = false;
    s.photo = ph;
    try { if (BF.sound && BF.sound.engine) BF.sound.engine(0); } catch (e) {}
    s.dom.root.classList.add('bw-photo');
    var ok = BF.photo.open({
      container: s.dom.root, gestures: s.dom.stage, help: 'photo.helpWalk',
      size: function () { return { w: s.w, h: s.h }; },
      night: ph.night, setNight: function (b) { ph.night = !!b; s.sky.setDay(!ph.night, true); },
      figure: ph.fig, setFigure: function (b) { ph.fig = !!b; },
      zoom: 1, setZoom: function (z) { ph.zoom = z; },
      look: function (dx, dy) { ph.yaw -= dx; ph.pitch = clamp(ph.pitch - dy, -1.5, 1.5); },
      shoot: function (W, H, rect, full) { return photoShoot(s, W, H, rect, full); },
      onClose: function () { leavePhoto(s); }
    });
    if (!ok) leavePhoto(s);
  }
  function leavePhoto(s) {
    var ph = s.photo; if (!ph) return;
    s.photo = null;
    s.dom.root.classList.remove('bw-photo');
    if (!s.alive) return;
    s.sky.setDay(s.day, true);                       // the day setting as it was (and the sky's own haze)
    s.cam.fov = s.w < s.h ? 70 : 60; s.cam.updateProjectionMatrix();
    s.figFade = null;                                // the figure's fade is worked out again on the next frame
    s.keys = {}; s.touch.x = s.touch.y = s.touch.c = 0; s.jumpReq = false; s.lastFrame = now();
    s.placeText = null; s.placeAt = 0; s.rideText = undefined;
    if (ph.wasLocked) { try { if (s.dom.stage.requestPointerLock) s.dom.stage.requestPointerLock(); } catch (e) {} }
    try { s.dom.stage.focus({ preventScroll: true }); } catch (e) {}
  }
  function photoLimits(s) {
    if (s.photoLim) return s.photoLim;
    var B = s.bounds, ly = LY(), top = function (x, z) { return topAt(s, x, z); };
    return (s.photoLim = { x0: B.x0, z0: B.z0, x1: B.x1, z1: B.z1, top: 320,
      floor: function (x, z) { var t = s.cityMode && top ? top(x, z) * ly : 0; return Math.max(0, t) + 0.3; } });
  }
  function photoFrame(s, dt, tn) {
    var ph = s.photo, cam = s.cam, F = s.fig;
    BF.photo.stepCam(ph, BF.photo.keys, dt, photoLimits(s));
    var cp = Math.cos(ph.pitch);
    cam.position.set(ph.x, ph.y, ph.z);
    cam.lookAt(ph.x - Math.sin(ph.yaw) * cp, ph.y + Math.sin(ph.pitch), ph.z - Math.cos(ph.yaw) * cp);
    var fov = BF.photo.zoomFov(s.w < s.h ? 70 : 60, ph.zoom);
    if (Math.abs(cam.fov - fov) > 1e-9) { cam.fov = fov; cam.updateProjectionMatrix(); }
    // the figure stands as it was: shown whole (also after first person) or hidden
    if (ph.fig && s.figFade !== 1) { F.mats.forEach(function (m) { if (m.transparent) { m.transparent = false; m.needsUpdate = true; } m.opacity = 1; m.depthWrite = true; }); s.figFade = 1; }
    F.group.visible = !!ph.fig; F.blob.visible = !!ph.fig && !s.ride;
    // the sun's shadow box, the near studs and the nearest lights go where the camera looks: the ground it points at, 8 to 45 studs ahead
    var hd = ph.pitch < -0.05 ? clamp(ph.y / Math.tan(-ph.pitch), 8, 45) : 30;
    var t = (tn - s.started) / 1000, fx = ph.x - Math.sin(ph.yaw) * hd, fz = ph.z - Math.cos(ph.yaw) * hd;
    s.sky.update(t);
    if (s.sky.follow) s.sky.follow(fx, fz);
    s.world.update(t, { night: s.sky.night(), camera: cam, focus: { x: fx, z: fz }, spin: s.spinT });
    // high above the city the haze starts further out (the sky puts its own values back on leaving)
    var fog = s.scene.fog;
    if (fog && fog.isFog) {
      var fs = ph.fogS || (ph.fogS = {});
      if (fog.near !== fs.setN || fog.far !== fs.setF) { fs.n = fog.near; fs.f = fog.far; }
      var extra = Math.max(0, ph.y - 15) * 1.6;
      fog.near = fs.n + extra; fog.far = fs.f + extra * 1.3; fs.setN = fog.near; fs.setF = fog.far;
    }
    s.renderer.render(s.scene, cam);
  }
  // the framed part of the view at W x H: the same camera, its view cut to the frame (setViewOffset), drawn and copied in this task
  function photoShoot(s, W, H, rect, full) {
    var rd = s.renderer, cam = s.cam, pr = rd.getPixelRatio(), cv = null;
    cam.aspect = full.w / full.h;
    cam.setViewOffset(full.w, full.h, rect.x, rect.y, rect.w, rect.h);
    try {
      rd.setPixelRatio(1); rd.setSize(W, H, false);
      rd.render(s.scene, cam);
      cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      cv.getContext('2d').drawImage(rd.domElement, 0, 0, W, H);
    } finally {
      cam.clearViewOffset(); rd.setSize(s.w, s.h, false); rd.setPixelRatio(pr);
      rd.render(s.scene, cam);
    }
    return cv;
  }

  /* ---------- information boards of real places ---------- */
  function nearBoard(s) {
    var B = s.world && s.world.boards || [], best = null, bd = 9 * 9;
    for (var i = 0; i < B.length; i++) { var dx = B[i].x - s.p.x, dz = B[i].z - s.p.z, d2 = dx * dx + dz * dz; if (d2 < bd) { bd = d2; best = B[i]; } }
    return best;
  }
  function openInfo(s, bd, quiet) {
    if (s.trip || !bd || !bd.building || !bd.building.info) return;
    var I = bd.building.info, box = s.dom.infoBox; box.innerHTML = ''; s.infoB = bd;
    try { if (document.pointerLockElement === s.dom.stage) document.exitPointerLock(); } catch (e) {}
    for (var k in s.keys) s.keys[k] = false;
    var card = el('div', 'bw-card', box);
    var x = el('button', 'bw-btn bw-x', card, '\u00d7'); x.type = 'button'; x.title = T('closeEsc'); x.setAttribute('aria-label', T('close'));
    x.addEventListener('click', function (e) { e.stopPropagation(); closeInfo(s); });
    var fig = el('div', 'bw-fig', card), cv = document.createElement('canvas'); cv.width = 720; cv.height = 480; fig.appendChild(cv);
    var draw = function (img) { try { BF.render.infoPicture(bd.building, cv, img); } catch (e) {} };
    draw(null);
    if (I.photo) { var im = new Image(); im.onload = function () { var k = Math.min(1, 900 / Math.max(im.width, im.height)); cv.width = Math.round(im.width * k); cv.height = Math.round(im.height * k); draw(im); }; im.src = I.photo; if (I.photoCredit) el('span', 'bw-credit', fig, D(I, 'photoCredit')); }
    else el('span', 'bw-credit', fig, T('walk.model'));
    var tx = el('div', 'bw-tx', card);
    el('h2', null, tx, D(I, 'title') || D(bd.building, 'name'));
    if (I.subtitle) el('p', 'bw-sub', tx, D(I, 'subtitle'));
    var dl = el('dl', null, tx);
    (D(I, 'facts') || []).forEach(function (f) { el('dt', null, dl, f[0]); el('dd', null, dl, f[1]); });
    (D(I, 'text') || []).forEach(function (t) { el('p', null, tx, t); });
    if (I.sources && I.sources.length) el('p', 'bw-src', tx, T('walk.sources') + I.sources.join(' · '));
    box.hidden = false; s.infoOpen = true; s.dom.readBtn.hidden = true;
    box.onclick = function (e) { if (e.target === box) closeInfo(s); };
    if (!quiet) snd('click');
  }
  function closeInfo(s) { s.dom.infoBox.hidden = true; s.dom.infoBox.innerHTML = ''; s.infoOpen = false; s.infoB = null; s.placeAt = 0; try { s.dom.stage.focus({ preventScroll: true }); } catch (e) {} }

  // a few times a second: how open the surroundings are (camera pull-back, pace), the plot label, the saved position
  function cityTick(s, tn) {
    var p = s.p;
    if (tn - s.openAt > 250) {
      s.openAt = tn;
      var open = 1, y0 = Math.floor(p.y), n = 0;
      for (var dz = -6; dz <= 6 && open; dz += 2) for (var dx = -6; dx <= 6; dx += 2) {
        for (var y = y0 + 3; y <= y0 + 21; y += 6) if (s.camSolid(Math.floor(p.x + dx), y, Math.floor(p.z + dz))) { n++; break; }
        if (n > 1) { open = 0; break; }
      }
      s.openTarget = open;
    }
    s.openK += ((s.openTarget || 0) - s.openK) * 0.03;
    if (!s.cityMode) return;
    if (tn - s.placeAt > 300) {
      s.placeAt = tn;
      var g = BF.render.cityGround(p.x, p.z, s.map), txt = '', ab = !!s.ride;
      if (ab) txt = D(s.ride.b, 'name');
      else if (g.plot) txt = plotName(g.plot);
      else if (g.kind === 'road') txt = T('walk.road');
      else if (g.kind === 'pier') txt = T('walk.pier');
      else if (g.kind === 'runway') txt = T('walk.runway');
      if (txt !== s.placeText) { s.placeText = txt; s.dom.place.textContent = txt; s.dom.place.hidden = !txt; }
      var nb = s.infoOpen || ab || s.trip ? null : nearBoard(s); s.nearB = nb || (s.infoOpen ? s.nearB : null); s.dom.readBtn.hidden = !nb || !!s.rideText;
      var st = s.o.state;
      storeVehicles(s);
      if (tn - s.saveAt > 10000 && typeof s.o.save === 'function') { s.saveAt = tn; try { s.o.save(st); } catch (e) {} }
    }
  }
  function info() {
    var s = S; if (!s || !s.p) return null;
    var avg = function (a) { return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : 0; };
    return { x: s.p.x, y: s.p.y, z: s.p.z, yaw: s.yaw, pitch: s.pitch, figYaw: s.figYaw, view: s.view, grounded: s.grounded, day: s.day, night: s.sky ? s.sky.night() : 0,
      map: s.map ? s.map.id : null, atGate: !!s.atGate, trip: s.trip ? { by: s.trip.by, phase: s.trip.phase || 'card', to: s.trip.to ? s.trip.to.id : null } : null, camDist: s.curDist, cam: s.cam ? s.cam.position.toArray() : null, city: !!s.cityMode, place: s.placeText || '', open: s.openK, frameMs: avg(s.frames), cpuMs: avg(s.cpu), buildMs: s.buildMs, autoDown: !!s.autoDown, touch: s.touchMode,
      studs: s.world ? s.world.studCount : 0, spinT: s.spinT || 0, spin: s.world && s.world.stats ? s.world.stats().spin : null, clock: s.world && s.world.stats ? s.world.stats().clock : null,
      // version 9: the shear applied to what is drawn of the walker here (null off a leaning tower) and how far its feet were moved (studs)
      boat: s.boat ? { id: s.boat.id, aboard: s.boat.aboard, x: s.boat.st.x, z: s.boat.st.z, yaw: s.boat.st.yaw, u: s.boat.st.u, s: s.boat.st.s, w: s.boat.st.w, dock: s.boat.dock, hits: s.boat.hits,
        fits: C().boatFits(s.boat.v, s.boat.st, s.map), near: (C().landingNear(s.boat.v, s.boat.st, 0, s.map) || { landing: { id: null } }).landing.id, prompt: s.rideText || null, note: s.dom.note.hidden ? null : s.dom.note.textContent,
        fig: s.fig ? new THREE.Vector3().setFromMatrixPosition(s.fig.group.matrixWorld).toArray() : null, camDist: s.curDist } : null,
      // version 11: the car (as the boat); prompt: the E prompt shown now (for whichever vehicle), near: Get in is offered for the car here
      car: s.car ? { id: s.car.id, aboard: s.car.aboard, x: s.car.st.x, z: s.car.st.z, yaw: s.car.st.yaw, u: s.car.st.u, s: s.car.st.s, w: s.car.st.w, hits: s.car.hits, road: !!s.car.road,
        near: !s.car.aboard && nearVehicle(s, s.car), prompt: s.rideText || null, note: s.dom.note.hidden ? null : s.dom.note.textContent, out: s.car.outSide || null, wheels: s.car.api.wheels ? s.car.api.wheels.map(function (w) { return [w.spin.rotation.z, w.steer.rotation.y]; }) : null,
        fig: s.fig ? new THREE.Vector3().setFromMatrixPosition(s.fig.group.matrixWorld).toArray() : null, camDist: s.curDist, fits: C().carFits(s.car.v, s.car.st, s.map) } : null,
      // version 17: the plane (st: its height y, speed u ...), and how it stands to what is under it
      plane: s.plane ? { id: 'plane', aboard: s.plane.aboard, x: s.plane.st.x, z: s.plane.st.z, y: s.plane.st.y || 0, yaw: s.plane.st.yaw, u: s.plane.st.u, w: s.plane.st.w, vy: s.plane.st.vy || 0, bank: s.plane.st.bank || 0, pitch: s.plane.st.pitch || 0, air: !!s.plane.st.air, hits: s.plane.hits, road: !!s.plane.road,
        near: !s.plane.aboard && nearVehicle(s, s.plane), prompt: s.rideText || null, note: s.dom.note.hidden ? null : s.dom.note.textContent, out: s.plane.outSide || null, prop: s.plane.api.prop ? s.plane.api.prop() : null, reach: s.reachK || 0, border: !!s.ringOn,
        fits: !s.air ? null : s.plane.st.air ? s.plane.st.y >= C().planeFloor(s.air, s.plane.st.x, s.plane.st.z) - 1e-3 : s.air.roll(s.plane.st.x, s.plane.st.z), fig: s.fig ? new THREE.Vector3().setFromMatrixPosition(s.fig.group.matrixWorld).toArray() : null, camDist: s.curDist } : null,
      ride: s.ride ? s.ride.id : null,
      photo: s.photo ? { x: s.photo.x, y: s.photo.y, z: s.photo.z, yaw: s.photo.yaw, pitch: s.photo.pitch, zoom: s.photo.zoom, night: s.photo.night, fig: s.photo.fig, fov: s.cam.fov,
        figVisible: s.fig.group.visible, figPos: new THREE.Vector3().setFromMatrixPosition(s.fig.group.matrixWorld).toArray(), skyNight: s.sky.night(), fog: s.scene.fog ? [s.scene.fog.near, s.scene.fog.far] : null } : null,
      fov: s.cam ? s.cam.fov : null, locked: !!s.locked, figShown: s.fig ? s.fig.group.visible : null, keysDown: Object.keys(s.keys).filter(function (k) { return s.keys[k]; }),
      lean: s.leanNow ? { plot: s.leanNow.plot, deg: s.leanNow.deg, k: s.leanNow.k, a: s.leanNow.a, c: s.leanNow.c, shift: Math.hypot(s.leanNow.a, s.leanNow.c) * (s.p.y * LY() - s.leanNow.y0),
        fig: s.fig ? new THREE.Vector3().setFromMatrixPosition(s.fig.group.matrixWorld).toArray() : null } : null };
  }
  // test hook: put the figure somewhere (x, z in cells, y in layers)
  function teleport(x, y, z, yaw) { var s = S; if (!s) return; s.p.x = x; s.p.y = y; s.p.z = z; s.v.x = s.v.y = s.v.z = 0; if (yaw !== undefined) s.yaw = yaw; s.smoothY = 0; }

  // test hook (version 10): put the boat somewhere in the sea (x, z studs, yaw), at rest; refused where it does not fit
  function boatPose(x, z, yaw) {
    var s = S, c = C(); if (!s || !s.boat || !c.boatFits(s.boat.v, { x: x, z: z, yaw: yaw }, s.map)) return false;
    var b = s.boat; b.st.x = x; b.st.z = z; b.st.yaw = yaw; b.st.u = b.st.s = b.st.w = 0; b.prevYaw = yaw; b.api.drive(x, z, yaw, 0, 0); return true;
  }
  // test hook (version 11): put the car somewhere (x, z studs, yaw), at rest; refused where it does not fit
  function carPose(x, z, yaw) {
    var s = S, c = C(); if (!s || !s.car || !c.carFits(s.car.v, { x: x, z: z, yaw: yaw }, s.map)) return false;
    var b = s.car; b.st.x = x; b.st.z = z; b.st.yaw = yaw; b.st.u = b.st.s = b.st.w = 0; b.prevYaw = yaw; b.api.drive(x, z, yaw, 0, 0, 0); return true;
  }
  // test hook (version 17): put the plane in the air at (x, z), y studs up, with speed u (y 0: on the ground, at rest)
  function planePose(x, z, yaw, y, u) {
    var s = S; if (!s || !s.plane || !s.air) return false; var t = s.plane.st; t.x = x; t.z = z; t.yaw = yaw; t.y = y || 0; t.air = y > 0; t.up = false; t.u = u || 0; t.w = t.vy = t.bank = t.pitch = 0; s.plane.prevYaw = yaw; s.yaw = yaw; show(s.plane); return true;
  }
  // test hook (version 12): place the photo camera (x, y, z world units, yaw, pitch), only while photo mode is on
  function photoCam(x, y, z, yaw, pitch) { var s = S; if (!s || !s.photo) return false; var ph = s.photo; ph.x = x; ph.y = y; ph.z = z; ph.yaw = yaw; ph.pitch = pitch; ph.vx = ph.vy = ph.vz = 0; return true; }
  BF.walk = { start: start, stop: stop, active: function () { return !!S; }, _info: info, _teleport: teleport, _photoCam: photoCam, _clockAt: function (h, m, sec) { BF.render._clockAt(h, m, sec); }, _hits: function (x, y, z) { return S ? hits(S, x, y, z) : null; }, _boatPose: boatPose, _carPose: carPose, _planePose: planePose };
})();
