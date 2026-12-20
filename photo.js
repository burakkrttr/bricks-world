/* Bricks World, version 12: photo mode, shared by walk mode (walk.js) and the building screen (builder.js).
   BF.photo.open(host) lays a photo layer over host.container: the frame (what will be saved is clear, the rest dimmed) and one small bar at the
   bottom (frame, day / night, figure, zoom, name tag, save, close). Nothing of the layer is ever drawn into the saved picture.
   The host does the 3D part; the module never touches the game state:
     host = { container, size() -> {w, h} (CSS px of the 3D view), shoot(W, H, rect, full) -> a canvas W x H (rendered and read in this task),
              night (bool), setNight(b), figure (bool, or undefined: no figure button), setFigure(b), zoom (1), setZoom(z),
              gestures (element: drag looks, pinch and wheel zoom; omit when the host keeps its own gestures), look(dx, dy) (radians),
              help (i18n key of the short hint), onClose() }
   Keys while open (a capture listener on window, so the game below sees none of them): Esc and P close; W A S D / arrows, Q / E,
   Space / Shift fill BF.photo.keys for the host's free camera. BF.photo.close() closes; BF.photo.active() tells whether it is open.
   Pure helpers (also in Node, test_a/run.js): FRAMES, fileName(date), fitFrame(W, H, frame, bottom, margin), zoomFov(fov, z), stepCam(...). */
var BF = (typeof window !== 'undefined') ? (window.BF = window.BF || {}) : {};
(function () {
  'use strict';
  var FRAMES = { tall: { w: 1080, h: 1920 }, square: { w: 1080, h: 1080 }, wide: { w: 1920, h: 1080 } }, ORDER = ['tall', 'square', 'wide'];
  var ZMIN = 0.6, ZMAX = 4, DEF = 'tall';
  var MOVE = { KeyW: 1, KeyA: 1, KeyS: 1, KeyD: 1, ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1, KeyQ: 1, KeyE: 1, Space: 1, ShiftLeft: 1, ShiftRight: 1 };
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function pad(n) { return (n < 10 ? '0' : '') + n; }

  /* ---------- pure helpers ---------- */
  // "bricks-world-2026-12-20-1432.png" (local time)
  function fileName(d) {
    d = d || new Date();
    return 'bricks-world-' + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + '.png';
  }
  function frameOf(f) { return Object.prototype.hasOwnProperty.call(FRAMES, f) ? f : DEF; }
  // the largest rectangle of the frame's exact shape inside a W x H view, `m` from the top and the sides and `bottom` from the bottom (the bar)
  function fitFrame(W, H, frame, bottom, m) {
    var F = FRAMES[frameOf(frame)], a = F.w / F.h;
    m = m == null ? 12 : m; bottom = Math.max(m, bottom || 0);
    var aw = Math.max(8, W - 2 * m), ah = Math.max(8, H - m - bottom), w = aw, h = aw / a;
    if (h > ah) { h = ah; w = ah * a; }
    return { x: (W - w) / 2, y: m + (ah - h) / 2, w: w, h: h };
  }
  // the vertical field of view (degrees) for a zoom factor: z = 2 shows half the height
  function zoomFov(fov, z) { return 2 * Math.atan(Math.tan(fov * Math.PI / 360) / clamp(+z || 1, 0.05, 50)) * 180 / Math.PI; }
  function zoomStep(z, k) { return clamp(Math.round(z * k * 100) / 100, ZMIN, ZMAX); }
  /* the free camera, one step: c = { x, y, z, yaw, pitch, vx, vy, vz } (world units, three.js yaw: 0 looks toward -Z); keys by KeyboardEvent.code;
     lim = { x0, z0, x1, z1, top, floor(x, z) -> the lowest the camera may be there }. W/S along the view's heading, A/D sideways, E/Space up, Q/Shift down;
     faster the higher it is, so a city overview is reached in a few seconds. */
  function stepCam(c, K, dt, lim) {
    K = K || {};
    var f = (K.KeyW || K.ArrowUp ? 1 : 0) - (K.KeyS || K.ArrowDown ? 1 : 0), r = (K.KeyD || K.ArrowRight ? 1 : 0) - (K.KeyA || K.ArrowLeft ? 1 : 0);
    var u = (K.KeyE || K.Space ? 1 : 0) - (K.KeyQ || K.ShiftLeft || K.ShiftRight ? 1 : 0);
    if (!f && !r && !u && Math.abs(c.vx || 0) + Math.abs(c.vy || 0) + Math.abs(c.vz || 0) < 1e-3) { c.vx = c.vy = c.vz = 0; return c; }   // at rest: exactly where it is
    var fl = lim.floor ? lim.floor(c.x, c.z) : 0, sp = clamp(9 * (1 + Math.max(0, c.y - fl) / 14), 9, 90);
    var sy = Math.sin(c.yaw), cy = Math.cos(c.yaw), wx = -sy * f + cy * r, wz = -cy * f - sy * r, wl = Math.hypot(wx, wz);
    if (wl > 1) { wx /= wl; wz /= wl; }
    var k = 1 - Math.exp(-dt * 9);
    c.vx = (c.vx || 0) + (wx * sp - (c.vx || 0)) * k; c.vz = (c.vz || 0) + (wz * sp - (c.vz || 0)) * k; c.vy = (c.vy || 0) + (u * sp * 0.75 - (c.vy || 0)) * k;
    c.x = clamp(c.x + c.vx * dt, lim.x0, lim.x1); c.z = clamp(c.z + c.vz * dt, lim.z0, lim.z1);
    var lo = lim.floor ? lim.floor(c.x, c.z) : 0;
    c.y = clamp(c.y + c.vy * dt, lo, Math.max(lo, lim.top || 300));
    if (c.y <= lo && c.vy < 0) c.vy = 0;
    return c;
  }
  // the small "Bricks World" caption, bottom right; drawn the same way into the saved picture and (scaled) into the frame on screen
  function drawTag(cx, W, H) {
    var u = Math.min(W, H), fs = u * 0.038, m = u * 0.035, txt = 'Bricks World';
    cx.save();
    cx.font = '600 ' + fs.toFixed(2) + "px Fredoka, 'Trebuchet MS', 'Segoe UI', sans-serif";
    var tw = cx.measureText(txt).width, st = fs * 0.27, gap = fs * 0.16, px = fs * 0.55, py = fs * 0.38;
    var bw = px * 2 + st * 4 + gap + fs * 0.42 + tw, bh = fs * 1.05 + py * 2, x = W - m - bw, y = H - m - bh, r = bh / 2;
    cx.shadowColor = 'rgba(0,0,0,.22)'; cx.shadowBlur = fs * 0.4; cx.shadowOffsetY = fs * 0.08;
    cx.fillStyle = 'rgba(255,255,255,.9)';
    cx.beginPath(); cx.moveTo(x + r, y); cx.lineTo(x + bw - r, y); cx.arc(x + bw - r, y + r, r, -Math.PI / 2, Math.PI / 2); cx.lineTo(x + r, y + bh); cx.arc(x + r, y + r, r, Math.PI / 2, Math.PI * 1.5); cx.closePath(); cx.fill();
    cx.shadowColor = 'rgba(0,0,0,0)';
    cx.fillStyle = '#c8321f';
    [0, 1].forEach(function (i) { cx.beginPath(); cx.arc(x + px + st + i * (2 * st + gap), y + bh / 2, st, 0, Math.PI * 2); cx.fill(); });
    cx.fillStyle = '#1d2430'; cx.textBaseline = 'middle';
    cx.fillText(txt, x + px + st * 4 + gap + fs * 0.42, y + bh / 2 + fs * 0.04);
    cx.restore();
    return { x: x, y: y, w: bw, h: bh };
  }

  var api = { FRAMES: FRAMES, ORDER: ORDER, ZMIN: ZMIN, ZMAX: ZMAX, fileName: fileName, frameOf: frameOf, fitFrame: fitFrame, zoomFov: zoomFov, zoomStep: zoomStep,
    stepCam: stepCam, drawTag: drawTag, keys: {}, frame: DEF };
  BF.photo = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  /* ---------- the layer and the bar ---------- */
  function T(k, v) { return BF.i18n ? BF.i18n.t(k, v) : k; }
  function el(tag, cls, parent, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; if (parent) parent.appendChild(e); return e; }
  function isTouch() { try { return window.matchMedia('(hover:none) and (pointer:coarse)').matches; } catch (e) { return false; } }
  function snd(n) { try { if (BF.sound && BF.sound.play) BF.sound.play(n); } catch (e) {} }
  var ICON = {
    cam: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M3 8.5A1.5 1.5 0 0 1 4.5 7h3l1.6-2.2h5.8L16.5 7h3A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5zM12 8.5a4.3 4.3 0 1 0 0 8.6a4.3 4.3 0 1 0 0-8.6zM12 10.6a2.2 2.2 0 1 1 0 4.4a2.2 2.2 0 1 1 0-4.4z"/></svg>',
    tall: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7.5" y="3" width="9" height="18" rx="1.6" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
    square: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4.5" y="4.5" width="15" height="15" rx="1.6" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
    wide: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="7.5" width="18" height="9" rx="1.6" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
    sun: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.2" fill="currentColor"/><path d="M12 2.5v2.6M12 18.9v2.6M2.5 12h2.6M18.9 12h2.6M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    moon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.5 3.5a8.5 8.5 0 1 0 5 13.2A7 7 0 0 1 15.5 3.5z" fill="currentColor"/></svg>',
    fig: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="3" fill="currentColor"/><path d="M7 10.5h10v5.5h-2.2V22h-5.6v-6H7z" fill="currentColor"/></svg>',
    tag: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="8" width="19" height="9" rx="4.5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="7.3" cy="12.5" r="1.4" fill="currentColor"/><path d="M11 12.5h7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>'
  };
  api.ICON = ICON.cam;
  var cur = null;

  function button(parent, cls, icon, text, title) {
    var b = el('button', 'ph-b' + (cls ? ' ' + cls : ''), parent); b.type = 'button';
    if (icon) b.insertAdjacentHTML('beforeend', ICON[icon]);
    if (text) { var s = el('span', 'ph-t', b); if (typeof text === 'string') s.textContent = text; else { el('span', 'ph-w', s, text[0]); s.appendChild(document.createTextNode(' ' + text[1])); } }
    if (title) b.title = title;
    b.setAttribute('aria-label', title || (typeof text === 'string' ? text : text.join(' ')));
    return b;
  }
  function on(t, type, fn, opt) { t.addEventListener(type, fn, opt || false); cur.listeners.push([t, type, fn, opt || false]); }

  function open(host) {
    if (cur) close(true);
    if (!host || !host.container || typeof host.shoot !== 'function') return false;
    var P = cur = { host: host, listeners: [], frame: frameOf(api.frame), night: !!host.night, fig: host.figure === undefined ? null : !!host.figure, zoom: +host.zoom || 1, tag: false, pts: {}, msgT: 0, noteT: 0 };
    api.keys = {};
    var L = P.layer = el('div', 'ph-layer', host.container);
    P.frameEl = el('div', 'ph-frame', L);
    P.tagCv = el('canvas', 'ph-tag', P.frameEl); P.tagCv.hidden = true;
    P.help = el('div', 'ph-help', L, T(isTouch() ? 'photo.helpTouch' : (host.help || 'photo.helpBuild')));
    P.note = el('div', 'ph-note', L); P.note.hidden = true; P.note.setAttribute('role', 'status');
    var bar = P.bar = el('div', 'ph-bar', L); bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', T('photo.bar'));
    // frame
    var gf = el('span', 'ph-grp', bar); gf.setAttribute('role', 'group'); gf.setAttribute('aria-label', T('photo.frame'));
    P.fb = {};
    ORDER.forEach(function (f) { var nm = T('photo.' + f), parts = nm.split(' '), b = button(gf, 'ph-seg', f, [parts.slice(0, -1).join(' '), parts[parts.length - 1]], nm); P.fb[f] = b; on(b, 'click', function (e) { setFrame(f); done(e); }); });
    // day / night
    var gd = el('span', 'ph-grp', bar); gd.setAttribute('role', 'group');
    P.dayB = button(gd, 'ph-seg', 'sun', T('photo.day')); P.nightB = button(gd, 'ph-seg', 'moon', T('photo.night'));
    on(P.dayB, 'click', function (e) { setNight(false); done(e); }); on(P.nightB, 'click', function (e) { setNight(true); done(e); });
    // the figure (walk mode only)
    if (P.fig !== null) { P.figB = button(bar, 'ph-tog', 'fig', T('photo.figure'), T('photo.figureTitle')); on(P.figB, 'click', function (e) { setFig(!P.fig); done(e); }); }
    // zoom
    var gz = el('span', 'ph-grp ph-zoom', bar); gz.setAttribute('role', 'group'); gz.setAttribute('aria-label', T('photo.zoom'));
    P.zOut = button(gz, 'ph-seg', null, '\u2212', T('photo.zoomOut')); P.zVal = el('span', 'ph-zv', gz); P.zIn = button(gz, 'ph-seg', null, '+', T('photo.zoomIn'));
    on(P.zOut, 'click', function (e) { setZoom(zoomStep(P.zoom, 1 / 1.15)); done(e); }); on(P.zIn, 'click', function (e) { setZoom(zoomStep(P.zoom, 1.15)); done(e); });
    // name tag
    P.tagB = button(bar, 'ph-tog', 'tag', T('photo.tag'), T('photo.tagTitle')); on(P.tagB, 'click', function (e) { P.tag = !P.tag; sync(); layout(); done(e); });
    // save, message, close
    P.saveB = button(bar, 'ph-save', 'cam', T('photo.save'), T('photo.saveTitle')); on(P.saveB, 'click', function (e) { save(); done(e, true); });
    P.msg = el('span', 'ph-msg', bar); P.msg.setAttribute('role', 'status'); P.msg.setAttribute('aria-live', 'polite');
    P.closeB = button(bar, 'ph-close', 'x', T('photo.close'), T('photo.closeTitle')); on(P.closeB, 'click', function () { close(); });
    // the bar's own pointer and wheel events never reach the 3D view below it
    ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'contextmenu', 'dblclick'].forEach(function (t) { on(bar, t, function (e) { e.stopPropagation(); if (t === 'contextmenu') e.preventDefault(); }); });
    on(window, 'keydown', onKeyDown, true); on(window, 'keyup', onKeyUp, true);
    on(window, 'blur', function () { api.keys = {}; });
    on(window, 'resize', layout);
    if (window.ResizeObserver) { P.ro = new ResizeObserver(function () { layout(); }); P.ro.observe(host.container); }
    if (host.gestures) gestures(host.gestures);
    sync(); layout();
    P.helpT = setTimeout(function () { if (cur === P) P.help.classList.add('ph-fade'); }, 6000);
    try { (host.gestures || host.container).focus({ preventScroll: true }); } catch (e) {}
    snd('click');
    return true;
  }
  // after a mouse click the focus leaves the button, so Space moves the camera instead of pressing it again
  function done(e, quiet) { if (e && e.detail > 0 && e.currentTarget && e.currentTarget.blur) { e.currentTarget.blur(); } if (!quiet) snd('click'); }   // quiet: Save has its own sound, the shutter
  function close(quiet) {
    var P = cur; if (!P) return;
    cur = null; api.keys = {};
    clearTimeout(P.helpT); clearTimeout(P.msgT); clearTimeout(P.noteT);
    P.listeners.forEach(function (l) { try { l[0].removeEventListener(l[1], l[2], l[3]); } catch (e) {} });
    try { if (P.ro) P.ro.disconnect(); } catch (e) {}
    try { if (P.layer.parentNode) P.layer.parentNode.removeChild(P.layer); } catch (e) {}
    if (!quiet) snd('click');
    if (typeof P.host.onClose === 'function') { try { P.host.onClose(); } catch (e) { if (window.console) console.warn('photo: close', e); } }
  }
  function sync() {
    var P = cur; if (!P) return;
    ORDER.forEach(function (f) { P.fb[f].setAttribute('aria-pressed', String(P.frame === f)); });
    P.dayB.setAttribute('aria-pressed', String(!P.night)); P.nightB.setAttribute('aria-pressed', String(P.night));
    if (P.figB) P.figB.setAttribute('aria-pressed', String(!!P.fig));
    P.tagB.setAttribute('aria-pressed', String(P.tag));
    P.zVal.textContent = P.zoom.toFixed(1) + '\u00d7';
    P.zOut.disabled = P.zoom <= ZMIN + 1e-6; P.zIn.disabled = P.zoom >= ZMAX - 1e-6;
  }
  function setFrame(f) { var P = cur; if (!P) return; P.frame = api.frame = frameOf(f); sync(); layout(); if (typeof P.host.onFrame === 'function') { try { P.host.onFrame(P.frame); } catch (e) {} } }
  function setNight(b) { var P = cur; if (!P) return; P.night = !!b; sync(); try { P.host.setNight(P.night); } catch (e) {} }
  function setFig(b) { var P = cur; if (!P || P.fig === null) return; P.fig = !!b; sync(); try { P.host.setFigure(P.fig); } catch (e) {} }
  function setZoom(z) { var P = cur; if (!P) return; P.zoom = clamp(+z || 1, ZMIN, ZMAX); sync(); try { P.host.setZoom(P.zoom); } catch (e) {} }
  // place the frame (above the bar) and the caption preview
  function layout() {
    var P = cur; if (!P) return;
    var S = P.host.size(), bh = P.bar.offsetHeight || 52, r = fitFrame(S.w, S.h, P.frame, bh + 22, 12);
    P.rect = r;
    var st = P.frameEl.style; st.left = r.x + 'px'; st.top = r.y + 'px'; st.width = r.w + 'px'; st.height = r.h + 'px';
    P.tagCv.hidden = !P.tag;
    if (P.tag) {
      var k = Math.min(2, window.devicePixelRatio || 1), cv = P.tagCv; cv.width = Math.max(1, Math.round(r.w * k)); cv.height = Math.max(1, Math.round(r.h * k));
      var cx = cv.getContext('2d'); cx.setTransform(k, 0, 0, k, 0, 0); cx.clearRect(0, 0, r.w, r.h); drawTag(cx, r.w, r.h);
    }
  }
  function say(t, ms) { var P = cur; if (!P) return; clearTimeout(P.msgT); P.msg.textContent = t || ''; if (t) P.msgT = setTimeout(function () { if (cur === P) P.msg.textContent = ''; }, ms || 2600); }
  function note(t, ms) { var P = cur; if (!P) return; clearTimeout(P.noteT); P.note.textContent = t; P.note.hidden = !t; P.help.classList.add('ph-fade'); if (t) P.noteT = setTimeout(function () { if (cur === P) P.note.hidden = true; }, ms || 7000); }

  /* ---------- saving ---------- */
  function save() {
    var P = cur; if (!P || P.busy) return;
    P.busy = true; P.saveB.disabled = true; say(T('photo.saving'), 20000);
    snd('shutter');   // the camera's click, at the press (the sound setting decides whether it is heard)
    // a touch device gets the picture in a new tab (a download link does nothing on some of them); the tab must open in the tap itself
    var tab = null;
    if (isTouch()) { try { tab = window.open('', '_blank'); } catch (e) { tab = null; } }
    setTimeout(function () { shootNow(P, tab); }, 30);   // the "Saving" text shows first
  }
  function shootNow(P, tab) {
    var F = FRAMES[P.frame], cv = null, name = fileName(new Date());
    var fin = function (msg, long) { P.busy = false; if (P.saveB) P.saveB.disabled = false; if (cur !== P) return; if (long) { say(''); note(msg); } else say(msg); };
    try { cv = P.host.shoot(F.w, F.h, P.rect, P.host.size()); } catch (e) { cv = null; if (window.console) console.warn('photo: shoot', e); }
    if (!cv) { if (tab) { try { tab.close(); } catch (e) {} } fin(T('photo.failed'), true); return; }
    if (P.tag) { try { drawTag(cv.getContext('2d'), F.w, F.h); } catch (e) {} }
    try {
      cv.toBlob(function (blob) {
        if (!blob) { if (tab) { try { tab.close(); } catch (e) {} } fin(T('photo.noRead'), true); return; }
        api._last = { name: name, w: cv.width, h: cv.height, bytes: blob.size, frame: P.frame, tag: P.tag, rect: P.rect, size: P.host.size() };
        fin.apply(null, deliver(blob, name, tab));
      }, 'image/png');
    } catch (e) {   // a canvas that cannot be read (file:// with photo boards) throws here
      if (tab) { try { tab.close(); } catch (e2) {} }
      api._last = { name: name, error: String(e && e.name || e) };
      fin(T('photo.noRead'), true);
    }
  }
  function deliver(blob, name, tab) {
    var url = URL.createObjectURL(blob);
    if (tab) {
      try {
        var d = tab.document; d.title = name;
        d.body.style.cssText = 'margin:0;background:#1d2430;color:#fff;font:16px sans-serif;text-align:center';
        d.body.innerHTML = '<p style="margin:12px">' + T('photo.longPress').replace(/[<>&]/g, '') + '</p><img alt="" style="max-width:100%;max-height:90vh" src="' + url + '">';
        return [T('photo.opened'), true];
      } catch (e) { try { tab.close(); } catch (e2) {} }
    }
    try {
      var a = document.createElement('a'); a.href = url; a.download = name; a.style.display = 'none'; document.body.appendChild(a); a.click();
      setTimeout(function () { try { document.body.removeChild(a); URL.revokeObjectURL(url); } catch (e) {} }, 4000);
      return [T('photo.saved'), false];
    } catch (e) { return [T('photo.noDownload'), true]; }
  }

  /* ---------- input while open ---------- */
  function onKeyDown(e) {
    if (!cur) return;
    var code = e.code || '', key = e.key || '';
    if (!code && key.indexOf('Arrow') === 0) code = key;
    if (key === 'Tab') return;
    var t = e.target, inBar = t && t.closest && t.closest('.ph-bar');
    e.stopPropagation();                                            // nothing reaches the game below (no brick turns, no walking, no undo)
    if (inBar && (key === 'Enter' || key === ' ')) return;         // the focused button works as usual
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (code === 'Escape' || key === 'Escape' || code === 'KeyP') { e.preventDefault(); if (!e.repeat) close(); return; }
    if (MOVE[code]) { api.keys[code] = true; e.preventDefault(); }
    else if (key === '+' || key === '=') { setZoom(zoomStep(cur.zoom, 1.15)); e.preventDefault(); }
    else if (key === '-' || key === '_') { setZoom(zoomStep(cur.zoom, 1 / 1.15)); e.preventDefault(); }
  }
  function onKeyUp(e) {
    if (!cur) return;
    var code = e.code || '', key = e.key || '';
    if (!code && key.indexOf('Arrow') === 0) code = key;
    if (key === 'Tab') return;
    e.stopPropagation();
    if (MOVE[code]) api.keys[code] = false;
  }
  // drag looks around; two fingers pinch; the wheel zooms
  function gestures(st) {
    var P = cur;
    on(st, 'pointerdown', function (e) {
      if (!cur) return;
      P.pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      try { st.setPointerCapture(e.pointerId); } catch (er) {}
      try { st.focus({ preventScroll: true }); } catch (er) {}
      st.classList.add('bw-dragging');
    });
    on(st, 'pointermove', function (e) {
      var p = P.pts[e.pointerId]; if (!p || !cur) return;
      var ids = Object.keys(P.pts), dx = e.clientX - p.x, dy = e.clientY - p.y;
      if (ids.length >= 2) {
        var o = P.pts[ids[0] == e.pointerId ? ids[1] : ids[0]], d0 = Math.hypot(p.x - o.x, p.y - o.y), d1 = Math.hypot(e.clientX - o.x, e.clientY - o.y);
        p.x = e.clientX; p.y = e.clientY;
        if (d0 > 8 && d1 > 8) setZoom(P.zoom * d1 / d0);
        return;
      }
      p.x = e.clientX; p.y = e.clientY;
      var k = (e.pointerType === 'touch' ? 0.0062 : 0.0042) / P.zoom;
      if (typeof P.host.look === 'function') P.host.look(dx * k, dy * k * 0.85);
    });
    var end = function (e) { delete P.pts[e.pointerId]; if (!Object.keys(P.pts).length) st.classList.remove('bw-dragging'); };
    on(st, 'pointerup', end); on(st, 'pointercancel', end); on(st, 'lostpointercapture', end);
    on(st, 'wheel', function (e) { if (!cur) return; e.preventDefault(); e.stopPropagation(); setZoom(zoomStep(P.zoom, e.deltaY < 0 ? 1.1 : 1 / 1.1)); }, { passive: false });
  }

  api.open = open; api.close = close;
  api.active = function () { return !!cur; };
  api.setFrame = function (f) { if (cur) setFrame(f); else api.frame = frameOf(f); };
  api._info = function () { var P = cur; return P ? { frame: P.frame, rect: P.rect, night: P.night, fig: P.fig, zoom: P.zoom, tag: P.tag, keys: api.keys } : null; };
  api._ui = function (n, v) {   // test hook: the same as the bar's buttons
    if (n === 'night') setNight(v); else if (n === 'fig') setFig(v); else if (n === 'zoom') setZoom(v); else if (n === 'frame') setFrame(v);
    else if (n === 'tag') { if (cur) { cur.tag = !!v; sync(); layout(); } } else if (n === 'save') save();
  };
})();
