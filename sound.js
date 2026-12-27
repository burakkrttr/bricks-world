/* Bricks World - sound.js (Agent B)
   BF.sound = { unlock(), setEnabled(bool), enabled, play(name, opts) }: every sound is synthesised with WebAudio (no files).
   The AudioContext is created only in unlock(), which the page calls from a click. Every call is safe before unlock, while muted
   and without audio support. Names: 'place' 'erase' 'error' 'click' 'step' 'done' 'foot' 'jump' (+ 'match', 'land').
   opts: { level: 0..1.5 (default 1), delay: seconds }. Quiet by design. */
window.BF = window.BF || {};
(function () {
  'use strict';
  var BF = window.BF;
  var VOL = 0.38, MAX_VOICES = 14;
  var ctx = null, master = null, noiseBuf = null, failed = false, voices = [], resuming = false, pend = [], footN = 0;

  var api = {
    enabled: true,
    unlock: unlock, setEnabled: setEnabled, play: play, stopAll: stopAll, engine: engine,
    _stats: function () { return { ctx: ctx ? ctx.state : 'none', voices: voices.length, failed: failed, engine: !!eng, engineType: eng ? eng.type : null }; }
  };
  BF.sound = api;

  function unlock() {
    if (failed) return false;
    try {
      if (!ctx) {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) { failed = true; return false; }
        ctx = new AC();
        var comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -16; comp.knee.value = 10; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.2;
        master = ctx.createGain(); master.gain.value = api.enabled ? VOL : 0;
        master.connect(comp); comp.connect(ctx.destination);
        var n = Math.floor(ctx.sampleRate * 1.5), b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0), last = 0;
        for (var i = 0; i < n; i++) { var w = Math.random() * 2 - 1; last = last * 0.35 + w * 0.65; d[i] = last; }
        noiseBuf = b;
      }
      if (ctx.state === 'suspended' && ctx.resume && !resuming) {
        var pr = ctx.resume();
        if (pr && pr.then) {
          resuming = true;
          pr.then(function () { resuming = false; pend.splice(0).forEach(function (e) { play(e[0], e[1]); }); }, function () { resuming = false; pend.length = 0; });
        }
      }
      return true;
    } catch (e) { failed = true; ctx = null; return false; }
  }
  function ready() { return !!(ctx && master && api.enabled && ctx.state === 'running'); }
  function setEnabled(on) {
    api.enabled = !!on;
    if (!ctx || !master) return;
    try {
      var t = ctx.currentTime;
      master.gain.cancelScheduledValues(t); master.gain.setValueAtTime(master.gain.value, t);
      master.gain.linearRampToValueAtTime(api.enabled ? VOL : 0, t + 0.05);
      if (!api.enabled) stopAll();
    } catch (e) {}
  }

  /* ---------- node helpers ---------- */
  function track(v, node) { v.nodes.push(node); return node; }
  function release(v) {
    if (v.dead) return; v.dead = true;
    v.nodes.forEach(function (n) { try { if (n.stop && n.__started) n.stop(); } catch (e) {} try { n.disconnect(); } catch (e) {} });
    v.nodes.length = 0;
  }
  function osc(v, type, f) { var o = track(v, ctx.createOscillator()); o.type = type; o.frequency.value = f; return o; }
  function noise(v) { var s = track(v, ctx.createBufferSource()); s.buffer = noiseBuf; return s; }
  function gain(v, g) { var n = track(v, ctx.createGain()); n.gain.value = g; return n; }
  function filt(v, type, f, q) { var n = track(v, ctx.createBiquadFilter()); n.type = type; n.frequency.value = f; if (q !== undefined) n.Q.value = q; return n; }
  function start(src, t, dur) {
    if (src.buffer) src.start(t, Math.random() * Math.max(0, src.buffer.duration - (dur || 0) - 0.05)); else src.start(t);
    src.__started = true;
    if (dur !== undefined) src.stop(t + dur);
  }
  function env(g, t, a, peak, d) { g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); }
  // a short filtered noise tick (plastic contact)
  function tick(v, out, t, f, q, peak, dec) { var n = noise(v), fl = filt(v, 'bandpass', f, q), g = gain(v, 0); env(g, t, 0.001, peak, dec); n.connect(fl); fl.connect(g); g.connect(out); start(n, t, dec + 0.03); }
  function tone(v, out, t, type, f0, f1, peak, dec, a) {
    var o = osc(v, type, f0), g = gain(v, 0);
    if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dec);
    env(g, t, a || 0.003, peak, dec); o.connect(g); g.connect(out); start(o, t, (a || 0.003) + dec + 0.02);
  }
  function chime(v, out, t, notes, step, peak, dec) {
    notes.forEach(function (fr, i) { var t0 = t + i * step; tone(v, out, t0, 'sine', fr, fr, peak, dec || 0.3, 0.004); tone(v, out, t0, 'sine', fr * 2.01, fr * 2.01, peak * 0.22, (dec || 0.3) * 0.7, 0.004); });
    return notes.length * step + (dec || 0.3) + 0.05;
  }

  var RECIPES = {
    click: function (v, out, t) { tone(v, out, t, 'sine', 1700, 900, 0.1, 0.045, 0.002); return 0.07; },
    shutter: function (v, out, t) {   // a camera: the shutter snaps open, a tiny pause, it snaps shut, with a soft mechanical body
      tick(v, out, t, 4200, 3, 0.26, 0.022); tick(v, out, t + 0.004, 1500, 1.5, 0.16, 0.04);
      tone(v, out, t, 'triangle', 240, 150, 0.08, 0.05, 0.002);
      tick(v, out, t + 0.085, 3600, 3, 0.2, 0.03); tick(v, out, t + 0.09, 1200, 1.5, 0.14, 0.05);
      tone(v, out, t + 0.085, 'triangle', 200, 120, 0.07, 0.06, 0.002);
      return 0.2;
    },
    place: function (v, out, t) {   // a soft plastic click: two clacks as the studs press in, and a little body
      tick(v, out, t, 2300, 4, 0.2, 0.035); tick(v, out, t + 0.03, 3200, 5, 0.12, 0.03);
      tone(v, out, t, 'triangle', 560, 380, 0.09, 0.06);
      return 0.11;
    },
    match: function (v, out, t) {   // a brighter click: the piece fits the outline
      tick(v, out, t, 2800, 4, 0.2, 0.03); tick(v, out, t + 0.028, 4000, 5, 0.13, 0.03);
      tone(v, out, t + 0.01, 'sine', 1320, 1320, 0.08, 0.14, 0.003); tone(v, out, t + 0.06, 'sine', 1760, 1760, 0.06, 0.18, 0.003);
      return 0.26;
    },
    erase: function (v, out, t) { tone(v, out, t, 'triangle', 720, 260, 0.1, 0.11, 0.004); tick(v, out, t, 2600, 2, 0.05, 0.05); return 0.14; },
    error: function (v, out, t) {   // gentle, never harsh: two low soft notes
      tone(v, out, t, 'triangle', 247, 247, 0.12, 0.12, 0.008); tone(v, out, t + 0.12, 'triangle', 208, 208, 0.12, 0.14, 0.008);
      return 0.3;
    },
    step: function (v, out, t) { tick(v, out, t, 3000, 4, 0.12, 0.03); return chime(v, out, t + 0.02, [784, 988, 1175], 0.075, 0.075, 0.28); },
    done: function (v, out, t) {
      var d = chime(v, out, t, [523, 659, 784, 1047], 0.12, 0.09, 0.34), t2 = t + 0.5;
      [1047, 1319, 1568].forEach(function (f, i) {
        var s = osc(v, 'sine', f), g = gain(v, 0), lfo = osc(v, 'sine', 5 + i), lg = gain(v, 0.015);
        lfo.connect(lg); lg.connect(g.gain); env(g, t2, 0.03, 0.045, 1.1); s.connect(g); g.connect(out); start(s, t2, 1.2); start(lfo, t2, 1.2);
      });
      return Math.max(d, 1.75);
    },
    foot: function (v, out, t, o) {   // a soft step on plastic studs; alternating feet differ a little
      footN++;
      var k = footN % 2 ? 1 : 0.88, lv = o.level === undefined ? 1 : 1;
      tone(v, out, t, 'sine', 150 * k, 70 * k, 0.11 * lv, 0.07, 0.003);
      tick(v, out, t, 1300 * k + Math.random() * 300, 2.2, 0.05 * lv, 0.04);
      return 0.1;
    },
    land: function (v, out, t) { tone(v, out, t, 'sine', 120, 55, 0.18, 0.13, 0.003); tick(v, out, t, 900, 1.5, 0.08, 0.08); return 0.16; },
    jump: function (v, out, t) { tone(v, out, t, 'sine', 300, 560, 0.06, 0.12, 0.01); tick(v, out, t, 1100, 1.5, 0.04, 0.05); return 0.15; }
  };

  function play(name, opts) {
    opts = opts || {};
    try {
      if (!RECIPES[name]) return;
      if (ctx && master && api.enabled && ctx.state === 'suspended' && resuming && pend.length < 4) { pend.push([name, opts]); return; }
      if (!ready()) return;
      var now = ctx.currentTime;
      for (var i = voices.length - 1; i >= 0; i--) if (voices[i].end < now - 0.05) { release(voices[i]); voices.splice(i, 1); }
      if (voices.length >= MAX_VOICES) return;
      var v = { nodes: [], end: 0, dead: false };
      var out = gain(v, Math.max(0, Math.min(1.5, opts.level === undefined ? 1 : +opts.level || 0)));
      out.connect(master);
      var t = now + 0.005 + Math.max(0, Math.min(4, +opts.delay || 0));
      v.end = t + RECIPES[name](v, out, t, opts);
      voices.push(v);
      setTimeout(function () { var k = voices.indexOf(v); if (k >= 0) voices.splice(k, 1); release(v); }, (v.end - now) * 1000 + 120);
    } catch (e) {}
  }
  function stopAll() { try { voices.forEach(release); voices.length = 0; engine(0); } catch (e) {} }

  /* version 10: a boat's soft motor and the water along its hull, one continuous sound. engine(level 0..1, speed 0..1, type): call it every
     frame while it should sound; engine(0) fades it out. Silent when sound is off (the master gain), before unlock and without audio.
     version 11: type 'car' is a small petrol engine instead (a soft buzzing hum that rises with the speed, a little tyre noise); a change
     of type fades the old sound out and starts the new one. */
  var eng = null;
  function fadeOut(e0, t) {
    e0.out.gain.cancelScheduledValues(t); e0.out.gain.setValueAtTime(e0.out.gain.value, t); e0.out.gain.linearRampToValueAtTime(0, t + 0.25);
    setTimeout(function () { release(e0); }, 400);
  }
  function engine(level, speed, type) {
    try {
      level = +level || 0; speed = Math.max(0, Math.min(1, +speed || 0)); type = type === 'car' || type === 'plane' ? type : 'boat';
      if (!eng && (level <= 0.001 || !ready())) return;
      var t = ctx.currentTime;
      if (level <= 0.001 || !ready()) { var e0 = eng; eng = null; fadeOut(e0, t); return; }
      if (eng && eng.type !== type) { fadeOut(eng, t); eng = null; }
      if (!eng) {
        var v = { nodes: [], end: 0, dead: false }, out = gain(v, 0); out.connect(master);
        if (type !== 'boat') {
          var cn = noise(v); cn.loop = true; var cnf = filt(v, 'lowpass', 300, 0.5), cng = gain(v, 0.05); cn.connect(cnf); cnf.connect(cng); cng.connect(out);
          var o1 = osc(v, 'square', 60), o2 = osc(v, 'sawtooth', 60.7), clp = filt(v, 'lowpass', 420, 2), ccg = gain(v, 0.1), clfo = osc(v, 'sine', 22), clg = gain(v, 0.05);
          o1.connect(clp); o2.connect(clp); clp.connect(ccg); ccg.connect(out); clfo.connect(clg); clg.connect(ccg.gain);
          [cn, o1, o2, clfo].forEach(function (nd) { nd.start(t); nd.__started = true; });
          eng = { v: v, out: out, type: type, nf: cnf, ng: cng, o: o1, o2: o2, lp: clp, lfo: clfo, nodes: v.nodes };
        } else {
          var n = noise(v); n.loop = true; var nf = filt(v, 'bandpass', 500, 0.7), ng = gain(v, 0.2); n.connect(nf); nf.connect(ng); ng.connect(out);
          var o = osc(v, 'sawtooth', 40), lp = filt(v, 'lowpass', 240, 1), cg = gain(v, 0.18), lfo = osc(v, 'sine', 8), lg = gain(v, 0.12);
          o.connect(lp); lp.connect(cg); cg.connect(out); lfo.connect(lg); lg.connect(cg.gain);
          n.start(t); n.__started = true; o.start(t); o.__started = true; lfo.start(t); lfo.__started = true;
          eng = { v: v, out: out, type: 'boat', nf: nf, ng: ng, o: o, lfo: lfo, cg: cg, nodes: v.nodes };
        }
        eng.dead = false;
      }
      if (eng.type === 'plane') {   // version 17: a small propeller engine: lower than the car, with the beat of the blades and more air round it
        eng.out.gain.setTargetAtTime(0.45 * level, t, 0.2);
        eng.o.frequency.setTargetAtTime(46 + 44 * speed, t, 0.35); eng.o2.frequency.setTargetAtTime(46.9 + 44.6 * speed, t, 0.35);
        eng.lp.frequency.setTargetAtTime(300 + 420 * speed, t, 0.3); eng.lfo.frequency.setTargetAtTime(13 + 15 * speed, t, 0.35);
        eng.ng.gain.setTargetAtTime(0.06 + 0.4 * speed, t, 0.4); eng.nf.frequency.setTargetAtTime(320 + 620 * speed, t, 0.4);
        return;
      }
      if (eng.type === 'car') {
        eng.out.gain.setTargetAtTime(0.5 * level, t, 0.15);
        eng.o.frequency.setTargetAtTime(58 + 95 * speed, t, 0.25);
        eng.o2.frequency.setTargetAtTime(58.7 + 96 * speed, t, 0.25);
        eng.lp.frequency.setTargetAtTime(380 + 700 * speed, t, 0.25);
        eng.lfo.frequency.setTargetAtTime(18 + 30 * speed, t, 0.25);
        eng.ng.gain.setTargetAtTime(0.03 + 0.25 * speed, t, 0.3);
        eng.nf.frequency.setTargetAtTime(250 + 500 * speed, t, 0.3);
        return;
      }
      eng.out.gain.setTargetAtTime(0.55 * level, t, 0.2);
      eng.o.frequency.setTargetAtTime(34 + 26 * speed, t, 0.3);
      eng.lfo.frequency.setTargetAtTime(6 + 9 * speed, t, 0.3);
      eng.nf.frequency.setTargetAtTime(380 + 900 * speed, t, 0.3);
      eng.ng.gain.setTargetAtTime(0.08 + 0.55 * speed, t, 0.3);
    } catch (e) { eng = null; }
  }
})();
