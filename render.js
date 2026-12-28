/* Bricks World - render.js (Agent B)
   BF.render: toy-brick meshes for every castle kind (three.js r128, global THREE), guide outlines and ghosts, tray icons,
   the ground (studded baseplate, grass, path, trees) and the sky (day/night, sun, moon, stars, lights).
   Units: 1 unit = 1 cell (one stud); heights in layers are scaled by LY (a brick = 3 layers = 1 unit).
   A piece fills [x,x+sx] x [y*LY,(y+sy)*LY] x [z,z+sz]. Static parts of a whole world are merged into one BufferGeometry per
   material; studs are one InstancedMesh; torch flames and flags are small separate meshes sharing cached geometry. */
window.BF = window.BF || {};
(function () {
  'use strict';
  var BF = window.BF;
  var PI = Math.PI;
  var G = 0.022;                       // gap between neighbouring pieces (shows the seams)
  var STUD_R = 0.3, STUD_H = 0.17;

  function core() { return BF.core || null; }
  function LYv() { var c = core(), l = c && c.LY; return (typeof l === 'number' && l > 0 && l <= 1) ? l : 1 / 3; }
  function GXv() { var c = core(); return (c && c.GX) || 48; }
  function GYv() { var c = core(); return (c && c.GY) || 96; }
  function GZv() { var c = core(); return (c && c.GZ) || 48; }
  function rmod(r) { return ((r | 0) % 4 + 4) % 4; }

  /* ---------- graphics quality ---------- */
  var QLEVELS = {
    high: { pixelRatio: 1.5, shadows: true, mapSize: 2048 },
    auto: { pixelRatio: 1.25, shadows: true, mapSize: 1024 },
    low: { pixelRatio: 1, shadows: false, mapSize: 512 }
  };
  var qMode = 'auto', autoDown = false;
  function setQuality(q) { qMode = (q === 'low' || q === 'high') ? q : 'auto'; if (qMode !== 'auto') autoDown = false; }
  function quality() {
    var L = QLEVELS[qMode === 'auto' && autoDown ? 'low' : qMode], dpr = 1;
    try { dpr = window.devicePixelRatio || 1; } catch (e) {}
    return { pixelRatio: Math.min(L.pixelRatio, dpr, 1.5), shadows: L.shadows, mapSize: L.mapSize, mode: qMode };
  }
  // walk.js: in 'auto', drop to the light level when frames are slow
  function _autoDown(on) { if (qMode === 'auto') autoDown = !!on; return quality(); }

  /* ---------- colours ---------- */
  var FALLBACK = ['#f2efe6', '#c9c3b6', '#8f949b', '#5b6068', '#dcc38f', '#a8432f', '#c0392b', '#5a3a24', '#23262b', '#2f6b3a', '#6fa8dc', '#f2c230', '#68727e', '#b8ab92', '#ece6d8', '#54463a', '#efe5c8', '#2d6cb5'];
  function colorHex(c) {
    var cols = core() && core().COLORS, e = cols && cols[c | 0];
    return (e && e.hex) || FALLBACK[(c | 0) % FALLBACK.length] || '#c9c3b6';
  }
  var colCache = {};
  function col(hex) { var c = colCache[hex]; if (!c) { c = new THREE.Color(hex); colCache[hex] = c; } return c; }
  function lighten(hex, k) { var c = new THREE.Color(hex); c.lerp(new THREE.Color(1, 1, 1), k); return '#' + c.getHexString(); }
  function darken(hex, k) { var c = new THREE.Color(hex); c.multiplyScalar(1 - k); return '#' + c.getHexString(); }
  function lum(hex) { var c = col(hex); return 0.3 * c.r + 0.59 * c.g + 0.11 * c.b; }
  var FIX = { wood: '#6b4528', woodDark: '#4a2f1c', iron: '#3a3d42', flameO: '#ff7a1a', flameY: '#ffe48a', pole: '#d8d2c4', gold: '#e0b440' };

  /* ---------- materials (shared) ---------- */
  var MAT = null;
  function mats() {
    if (MAT) return MAT;
    MAT = {
      plastic: new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 60, specular: 0x333333 }),
      glow: new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false }),
      // version 11: clear glass (the car's windscreen): the world shows through it
      glass: new THREE.MeshPhongMaterial({ vertexColors: true, transparent: true, opacity: 0.32, depthWrite: false, shininess: 110, specular: 0x99aabb, side: THREE.DoubleSide }),
      stud: new THREE.MeshPhongMaterial({ shininess: 60, specular: 0x333333 }),
      ghost: new THREE.MeshPhongMaterial({ vertexColors: true, transparent: true, opacity: 0.6, depthWrite: false, shininess: 60, specular: 0x333333 }),
      ghostStud: new THREE.MeshPhongMaterial({ transparent: true, opacity: 0.6, depthWrite: false }),
      bad: new THREE.MeshBasicMaterial({ color: 0xff3a24, transparent: true, opacity: 0.6, depthWrite: false }),
      dim: new THREE.MeshPhongMaterial({ vertexColors: true, transparent: true, opacity: 0.3, depthWrite: false }),
      dimStud: new THREE.MeshPhongMaterial({ transparent: true, opacity: 0.3, depthWrite: false }),
      halo: new THREE.PointsMaterial({ map: haloTex(), color: 0xffc070, size: 3.2, sizeAttenuation: true, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false })
    };
    return MAT;
  }
  function haloTex() {
    var cv = document.createElement('canvas'); cv.width = cv.height = 64;
    var g = cv.getContext('2d'), rg = g.createRadialGradient(32, 32, 1, 32, 32, 31);
    rg.addColorStop(0, 'rgba(255,255,255,1)'); rg.addColorStop(0.15, 'rgba(255,230,170,.8)'); rg.addColorStop(0.45, 'rgba(255,170,80,.22)'); rg.addColorStop(1, 'rgba(255,150,60,0)');
    g.fillStyle = rg; g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(cv);
  }

  /* ---------- cells: BF.core.pieceCells is the source of truth; the fallback mirrors test_b's stub ---------- */
  function fallbackFilled(k, L, H, W, a, j, b) {
    var span = L >= W ? a : b, n = L >= W ? L : W;
    if (k === 'arch') return j >= H - 3 || span === 0 || span === n - 1;
    if (k === 'door') return j >= H - 1 || span === 0 || span === n - 1;
    if (k === 'window') return j === 0 || j >= H - 1 || (n > 2 && (span === 0 || span === n - 1));
    if (k === 'crenel') return j < Math.max(1, H - 3) || span % 2 === 0;
    if (k === 'stair') return j < (a + 1) * Math.max(1, Math.round(H / Math.max(1, L)));
    return true;
  }
  function fallbackCells(p) {
    var out = [], r = rmod(p.r), sx = p.sx | 0 || 1, sy = p.sy | 0 || 1, sz = p.sz | 0 || 1, L = r % 2 ? sz : sx, W = r % 2 ? sx : sz;
    for (var dz = 0; dz < sz; dz++) for (var dy = 0; dy < sy; dy++) for (var dx = 0; dx < sx; dx++) {
      var a, b;
      if (r === 0) { a = dx; b = dz; } else if (r === 1) { a = dz; b = sx - 1 - dx; } else if (r === 2) { a = sx - 1 - dx; b = sz - 1 - dz; } else { a = sz - 1 - dz; b = dx; }
      if (fallbackFilled(p.k, L, sy, W, a, p.u ? sy - 1 - dy : dy, b)) out.push({ x: (p.x | 0) + dx, y: (p.y | 0) + dy, z: (p.z | 0) + dz });
    }
    return out;
  }
  function cellsOf(p) {
    var c = null, C = core();
    if (C && C.pieceCells && C.KINDS && C.KINDS[p.k]) { try { c = C.pieceCells(p); } catch (e) { c = null; } }
    return c && c.length ? c : fallbackCells(p);
  }

  /* ---------- geometry helpers ---------- */
  var geoCache = {};
  function cached(key, fn) { var g = geoCache[key]; if (!g) { g = fn(); g.userData = g.userData || {}; g.userData.shared = true; geoCache[key] = g; } return g; }
  function triGeo(tris, centre) {
    var pos = new Float32Array(tris.length * 9), nor = new Float32Array(tris.length * 9);
    var a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), m = new THREE.Vector3();
    for (var i = 0; i < tris.length; i++) {
      var t = tris[i];
      a.fromArray(t[0]); b.fromArray(t[1]); c.fromArray(t[2]);
      n.subVectors(c, b).cross(m.subVectors(a, b));
      if (centre) {
        m.copy(a).add(b).add(c).multiplyScalar(1 / 3).sub(centre);
        if (n.dot(m) < 0) { var tmp = b.clone(); b.copy(c); c.copy(tmp); n.negate(); }
      }
      n.normalize();
      a.toArray(pos, i * 9); b.toArray(pos, i * 9 + 3); c.toArray(pos, i * 9 + 6);
      for (var k = 0; k < 3; k++) n.toArray(nor, i * 9 + k * 3);
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    return g;
  }
  // chamfered box [0,w]x[0,h]x[0,d], bevel b: the bevels catch light and outline every brick
  /* version 14: every basic shape can name a cheaper twin (userData.low, made on first use) for sets seen from far away:
     a box without bevels, a round shape with fewer sides. lowOf(g) returns it, or g itself when there is none. */
  function withLow(g, fn) { if (!g.userData.low) g.userData.low = fn; return g; }
  function lowOf(g) { var f = g.userData && g.userData.low; if (!f) return g; if (typeof f === 'function') { f = f(); g.userData.low = f; } return f; }
  function plainBox(w, h, d) {
    return cached('pb' + w.toFixed(3) + ',' + h.toFixed(3) + ',' + d.toFixed(3), function () { var g = nonIdx(new THREE.BoxGeometry(w, h, d)); g.translate(w / 2, h / 2, d / 2); return g; });
  }
  function chamferBox(w, h, d, b) {
    b = Math.max(0.002, Math.min(b, w * 0.3, h * 0.3, d * 0.3));
    var key = 'cb' + w.toFixed(3) + ',' + h.toFixed(3) + ',' + d.toFixed(3) + ',' + b.toFixed(3);
    return withLow(chamferBoxFull(key, w, h, d, b), function () { return plainBox(w, h, d); });
  }
  function chamferBoxFull(key, w, h, d, b) {
    return cached(key, function () {
      var hs = [w / 2, h / 2, d / 2];
      function P(s, ax) { var p = [0, 0, 0]; for (var i = 0; i < 3; i++) p[i] = hs[i] + s[i] * (i === ax ? hs[i] : hs[i] - b); return p; }
      var tris = [], ax, sa, i, j;
      for (ax = 0; ax < 3; ax++) for (sa = -1; sa <= 1; sa += 2) {
        var o1 = (ax + 1) % 3, o2 = (ax + 2) % 3, q = [];
        [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(function (pr) { var s = [0, 0, 0]; s[ax] = sa; s[o1] = pr[0]; s[o2] = pr[1]; q.push(P(s, ax)); });
        tris.push([q[0], q[1], q[2]], [q[0], q[2], q[3]]);
      }
      for (i = 0; i < 3; i++) for (j = i + 1; j < 3; j++) {
        var c = 3 - i - j;
        for (var si = -1; si <= 1; si += 2) for (var sj = -1; sj <= 1; sj += 2) {
          var s0 = [0, 0, 0], s1 = [0, 0, 0]; s0[i] = s1[i] = si; s0[j] = s1[j] = sj; s0[c] = -1; s1[c] = 1;
          tris.push([P(s0, i), P(s1, i), P(s1, j)], [P(s0, i), P(s1, j), P(s0, j)]);
        }
      }
      for (var x = -1; x <= 1; x += 2) for (var y = -1; y <= 1; y += 2) for (var z = -1; z <= 1; z += 2) { var s = [x, y, z]; tris.push([P(s, 0), P(s, 1), P(s, 2)]); }
      return triGeo(tris, new THREE.Vector3(hs[0], hs[1], hs[2]));
    });
  }
  // convex polygon in the X-Y plane extruded along z from z0 to z1, with a small chamfer b on the two caps' rims
  function prism(poly, z0, z1, b) {
    var g = prismFull(poly, z0, z1, b);
    return b > 0 ? withLow(g, function () { return prismFull(poly, z0, z1, 0); }) : g;
  }
  function prismFull(poly, z0, z1, b) {
    var key = 'pr' + poly.map(function (q) { return q[0].toFixed(3) + ':' + q[1].toFixed(3); }).join(';') + '|' + z0.toFixed(3) + ',' + z1.toFixed(3) + ',' + (b || 0);
    return cached(key, function () {
      var tris = [], n = poly.length, i, cx = 0, cy = 0;
      for (i = 0; i < n; i++) { cx += poly[i][0] / n; cy += poly[i][1] / n; }
      b = Math.min(b || 0, (z1 - z0) * 0.3);
      var inn = b > 0 ? inset2(poly, b) : poly, za = z0 + b, zb = z1 - b;
      for (i = 1; i < n - 1; i++) {
        tris.push([[inn[0][0], inn[0][1], z0], [inn[i][0], inn[i][1], z0], [inn[i + 1][0], inn[i + 1][1], z0]]);
        tris.push([[inn[0][0], inn[0][1], z1], [inn[i][0], inn[i][1], z1], [inn[i + 1][0], inn[i + 1][1], z1]]);
      }
      for (i = 0; i < n; i++) {
        var a = poly[i], c = poly[(i + 1) % n], ia = inn[i], ic = inn[(i + 1) % n];
        tris.push([[a[0], a[1], za], [c[0], c[1], za], [c[0], c[1], zb]], [[a[0], a[1], za], [c[0], c[1], zb], [a[0], a[1], zb]]);
        if (b > 0) {
          tris.push([[ia[0], ia[1], z0], [ic[0], ic[1], z0], [c[0], c[1], za]], [[ia[0], ia[1], z0], [c[0], c[1], za], [a[0], a[1], za]]);
          tris.push([[ia[0], ia[1], z1], [ic[0], ic[1], z1], [c[0], c[1], zb]], [[ia[0], ia[1], z1], [c[0], c[1], zb], [a[0], a[1], zb]]);
        }
      }
      return triGeo(tris, new THREE.Vector3(cx, cy, (z0 + z1) / 2));
    });
  }
  function inset2(poly, b) {
    var n = poly.length, cx = 0, cy = 0, out = [], i;
    for (i = 0; i < n; i++) { cx += poly[i][0] / n; cy += poly[i][1] / n; }
    function nrm(a, c) { var dx = c[0] - a[0], dy = c[1] - a[1], l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l; if (nx * (cx - a[0]) + ny * (cy - a[1]) < 0) { nx = -nx; ny = -ny; } return [nx, ny]; }
    for (i = 0; i < n; i++) {
      var pv = poly[(i + n - 1) % n], pc = poly[i], pn = poly[(i + 1) % n], n1 = nrm(pv, pc), n2 = nrm(pc, pn), d = 1 + n1[0] * n2[0] + n1[1] * n2[1];
      var k = d > 0.15 ? b / d : b / 0.15;
      out.push([pc[0] + (n1[0] + n2[0]) * k, pc[1] + (n1[1] + n2[1]) * k]);
    }
    return out;
  }
  function nonIdx(g) { var n = g.index ? g.toNonIndexed() : g; if (!n.getAttribute('normal')) n.computeVertexNormals(); n.deleteAttribute('uv'); return n; }
  var LOW_SEG = 8;
  function cylY(seg) { var g = cached('cyl' + seg, function () { return nonIdx(new THREE.CylinderGeometry(1, 1, 1, seg, 1, false)); }); return seg > LOW_SEG ? withLow(g, function () { return cylY(LOW_SEG); }) : g; }
  function coneY(seg, open) { var g = cached('cone' + seg + (open ? 'o' : ''), function () { return nonIdx(new THREE.CylinderGeometry(0, 1, 1, seg, 1, !!open)); }); return seg > LOW_SEG ? withLow(g, function () { return coneY(LOW_SEG, open); }) : g; }
  function frustY(seg, k) { var g = cached('fr' + seg + '_' + k, function () { return nonIdx(new THREE.CylinderGeometry(k, 1, 1, seg, 1, false)); }); return seg > LOW_SEG ? withLow(g, function () { return frustY(LOW_SEG, k); }) : g; }
  function sphere(ws, hs) { var g = cached('sph' + ws + '_' + hs, function () { return nonIdx(new THREE.SphereGeometry(1, ws, hs)); }); return ws > LOW_SEG ? withLow(g, function () { return sphere(LOW_SEG, Math.min(hs, 5)); }) : g; }
  function torus(tube, rs, ts) { var g = cached('tor' + tube + '_' + rs + '_' + ts, function () { return nonIdx(new THREE.TorusGeometry(1, tube, rs, ts)); }); return (rs > 4 || ts > 12) ? withLow(g, function () { return torus(tube, Math.min(rs, 4), Math.min(ts, 12)); }) : g; }
  function mergeGeos(list) {
    var n = 0, i;
    for (i = 0; i < list.length; i++) n += list[i].getAttribute('position').count;
    var pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), o = 0;
    for (i = 0; i < list.length; i++) { pos.set(list[i].getAttribute('position').array, o); nor.set(list[i].getAttribute('normal').array, o); o += list[i].getAttribute('position').count * 3; }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    return g;
  }

  /* ---------- matrices ---------- */
  var _e = new THREE.Euler(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _s = new THREE.Vector3();
  function M(tx, ty, tz, sx, sy, sz, rx, ry, rz) {
    _e.set(rx || 0, ry || 0, rz || 0); _q.setFromEuler(_e);
    return new THREE.Matrix4().compose(_v.set(tx, ty, tz), _q, _s.set(sx === undefined ? 1 : sx, sy === undefined ? 1 : sy, sz === undefined ? 1 : sz));
  }
  // canonical frame -> local frame for pieces whose long side runs along local z: (xc, y, zc) -> (T - zc, y, xc)
  function spanMatrix(T) { return new THREE.Matrix4().makeTranslation(T, 0, 0).multiply(new THREE.Matrix4().makeRotationY(-PI / 2)); }

  /* ---------- part lists per kind ----------
     A piece is built in its local r=0 frame: box [0,L]x[0,H]x[0,W] (H in cells), +x = the piece's direction r.
     returns { parts:[{g, m, c, mat}], studs:[[x,y,z]], dyn:[{type, at, parts}] } */
  function box(x0, y0, z0, x1, y1, z1, b, c, mat) { return { g: chamferBox(x1 - x0, y1 - y0, z1 - z0, b), m: M(x0, y0, z0), c: c, mat: mat || 'plastic' }; }
  function part(g, m, c, mat) { return { g: g, m: m, c: c, mat: mat || 'plastic' }; }
  function topStuds(L, W, y, x0, z0) { var s = []; for (var i = x0 || 0; i < L; i++) for (var k = z0 || 0; k < W; k++) s.push([i + 0.5, y, k + 0.5]); return s; }
  function xform(list, m) { list.forEach(function (pt) { pt.m = new THREE.Matrix4().multiplyMatrices(m, pt.m); }); return list; }
  function xformPts(list, m) { var v = new THREE.Vector3(); return list.map(function (s) { v.fromArray(s).applyMatrix4(m); return [v.x, v.y, v.z]; }); }

  var K = {};
  K.brick = function (L, H, W, hex) { return { parts: [box(G, 0.004, G, L - G, H - 0.004, W - G, 0.05, hex)], studs: topStuds(L, W, H - 0.004) }; };
  K.plate = function (L, H, W, hex) { return { parts: [box(G, 0.004, G, L - G, H - 0.004, W - G, 0.04, hex)], studs: topStuds(L, W, H - 0.004) }; };
  K.tile = function (L, H, W, hex) {
    var g = Math.min(0.045, H * 0.15);
    return { parts: [box(G, g, G, L - G, H - 0.004, W - G, 0.035, hex), box(G + 0.04, 0.004, G + 0.04, L - G - 0.04, g + 0.02, W - G - 0.04, 0.01, darken(hex, 0.3))], studs: [] };
  };
  // wedge falling toward +x: a flat stud row at the back when the piece is 2 or more long, then the slope down to a small lip
  function wedge(L, H, W, hex, u, steep) {
    var lip = Math.min(LYv(), H * 0.34), back = L >= 2 ? 1 : 0, xb = back ? back - 0.004 : G + 0.06;   // core: a 1-layer lip at the far end
    var poly = [[G, 0.004], [L - G, 0.004], [L - G, lip], [xb, H - 0.004], [G, H - 0.004]];
    var parts = [part(prism(poly, G, W - G, 0.03), new THREE.Matrix4(), hex)];
    if (steep) {   // roof tiles: darker shingle lines across the slope
      var dx = L - G - xb, dy = lip - (H - 0.004), len = Math.hypot(dx, dy), nx = -dy / len, ny = dx / len, n = Math.max(2, Math.round(H * 1.6));
      if (ny < 0) { nx = -nx; ny = -ny; }
      for (var i = 1; i < n; i++) {
        var t = i / n, px = xb + dx * t, py = H - 0.004 + dy * t, w = 0.05;
        var a = [px, py], b2 = [px + dx / len * w, py + dy / len * w];
        parts.push(part(prism([a, b2, [b2[0] + nx * 0.035, b2[1] + ny * 0.035], [a[0] + nx * 0.035, a[1] + ny * 0.035]], G + 0.02, W - G - 0.02), new THREE.Matrix4(), darken(hex, 0.22)));
      }
    }
    var studs = u ? topStuds(L, W, 0.004) : (back ? topStuds(back, W, H - 0.004) : []);
    return { parts: parts, studs: studs };
  }
  K.slope = function (L, H, W, hex, u) { return wedge(L, H, W, hex, u, false); };
  K.roof = function (L, H, W, hex, u) { return wedge(L, H, W, hex, u, true); };
  // roof peak: the ridge line runs along the piece's direction (local x), the roof falls both ways across it (core: triangle across j)
  K.ridge = function (L, H, W, hex) {
    var swap = true, A = W, P = L, lip = Math.min(0.12, H * 0.1), c = Math.min(0.14, A * 0.08);
    var poly = [[G, 0.004], [A - G, 0.004], [A - G, lip], [A / 2 + c, H - 0.004], [A / 2 - c, H - 0.004], [G, lip]];
    var parts = [part(prism(poly, G, P - G, 0.03), new THREE.Matrix4(), hex)];
    // a rounded cap along the ridge
    parts.push(part(cylY(10), M(A / 2, H - 0.05, P / 2, 0.11, P - 2 * G - 0.04, 0.11, PI / 2, 0, 0), darken(hex, 0.12)));
    if (swap) xform(parts, spanMatrix(L));
    return { parts: parts, studs: [] };
  };
  K.cone = function (L, H, W, hex) {
    var rx = L / 2 - G, rz = W / 2 - G, ch = Math.min(0.28, H * 0.1), seg = 24, tip = Math.min(0.16, H * 0.05);
    var parts = [
      part(cylY(seg), M(L / 2, ch / 2 + 0.004, W / 2, rx, ch, rz), hex),
      part(frustY(seg, 0.02), M(L / 2, ch + (H - ch - tip) / 2, W / 2, rx * 0.97, H - ch - tip - 0.004, rz * 0.97), hex),
      part(sphere(10, 8), M(L / 2, H - tip, W / 2, tip, tip, tip), darken(hex, 0.1))
    ];
    // two darker bands like stacked roof rings
    [0.33, 0.62].forEach(function (f) { var y = ch + (H - ch) * f, k = 1 - f * 0.98; parts.push(part(frustY(seg, 0.93), M(L / 2, y, W / 2, rx * k * 1.025, 0.06, rz * k * 1.025), darken(hex, 0.2))); });
    return { parts: parts, studs: [] };
  };
  K.column = function (L, H, W, hex) {
    var r = Math.min(L, W) / 2 - 0.08, parts = [
      part(cylY(20), M(L / 2, H / 2, W / 2, r, H - 0.008, r), hex),
      part(cylY(20), M(L / 2, 0.07, W / 2, r + 0.05, 0.13, r + 0.05), lighten(hex, 0.12)),
      part(cylY(20), M(L / 2, H - 0.07, W / 2, r + 0.05, 0.13, r + 0.05), lighten(hex, 0.12))];
    return { parts: parts, studs: topStuds(L, W, H - 0.004) };
  };
  K.fence = function (L, H, W, hex) {   // canonical: span along x, thin across z
    var sw = L >= W, A = sw ? L : W, T = sw ? W : L, parts = [], studs = [], zc = T / 2, i;
    var posts = [0.5, A - 0.5]; if (A >= 4) posts.splice(1, 0, A / 2);
    posts.forEach(function (px) { parts.push(box(px - 0.3, 0.004, zc - 0.3, px + 0.3, H - 0.004, zc + 0.3, 0.04, hex)); studs.push([px, H - 0.004, zc]); });
    [0.35, 0.72].forEach(function (f) { parts.push(box(G + 0.05, H * f - 0.09, zc - 0.13, A - G - 0.05, H * f + 0.09, zc + 0.13, 0.03, hex)); });
    for (i = 1; i < A; i++) if (posts.indexOf(i + 0.5) < 0 && posts.indexOf(i - 0.5) < 0) { /* balusters between posts */ }
    for (i = 0; i < A - 1; i++) { var bx = i + 1; if (Math.abs(bx - A / 2) > 0.4) parts.push(box(bx - 0.06, 0.1, zc - 0.06, bx + 0.06, H * 0.72, zc + 0.06, 0.02, darken(hex, 0.08))); }
    if (!sw) { var m = spanMatrix(L); xform(parts, m); studs = xformPts(studs, m); }
    return { parts: parts, studs: studs };
  };
  // wall torch: bracket against the back (local x = 0), torch leaning out toward +x, flame on top
  K.torch = function (L, H, W, hex) {
    var zc = W / 2, h = Math.min(H, 2.2), y0 = Math.max(0.1, (H - h) / 2), parts = [
      box(G, y0 + h * 0.18, zc - 0.28, 0.14, y0 + h * 0.62, zc + 0.28, 0.03, FIX.iron),
      box(0.1, y0 + h * 0.3, zc - 0.07, 0.45, y0 + h * 0.4, zc + 0.07, 0.02, FIX.iron),
      part(cylY(10), M(0.44, y0 + h * 0.52, zc, 0.08, h * 0.55, 0.08, 0, 0, -0.28), FIX.wood),
      part(frustY(12, 1.6), M(0.53, y0 + h * 0.8, zc, 0.13, 0.16, 0.13, 0, 0, -0.28), FIX.iron)];
    var at = [0.57, y0 + h * 0.88, zc];
    return { parts: parts, studs: [], dyn: [{ type: 'flame', at: at, parts: [
      part(coneY(10, true), M(0, 0.22, 0, 0.15, 0.44, 0.15), FIX.flameO, 'glow'),
      part(coneY(8, true), M(0, 0.14, 0, 0.08, 0.28, 0.08), FIX.flameY, 'glow'),
      part(sphere(8, 6), M(0, 0.04, 0, 0.13, 0.1, 0.13), FIX.flameO, 'glow')] }] };
  };
  K.flag = function (L, H, W, hex) {
    // the pole stands at the centre of its pole cells (core: i < W): x = 0.5 for the 1x3 flag, the middle of the 2x2 for the 2x4 flag (on the spire)
    var pw = Math.max(1, Math.min(W, L)), px = pw / 2, pz = W / 2, ph = Math.max(1, H - 0.05), parts = [
      box(px - 0.35, 0.004, pz - 0.35, px + 0.35, 0.12, pz + 0.35, 0.03, darken(FIX.pole, 0.35)),
      part(cylY(10), M(px, ph / 2 + 0.05, pz, 0.06, ph - 0.1, 0.06), FIX.pole),
      part(sphere(10, 8), M(px, ph, pz, 0.11, 0.11, 0.11), FIX.gold)];
    var cloth, fh = Math.min(1.1, ph * 0.4), y1 = ph - 0.18, y0, fl;
    if (pw >= 2) {   // a plain rectangular flag, 3 by 2
      fh = Math.min(1.4, ph * 0.4); fl = Math.min(L - px - 0.2, fh * 1.5); y0 = y1 - fh;
      cloth = [part(prism([[0, 0], [fl, 0], [fl, fh], [0, fh]], -0.025, 0.025), new THREE.Matrix4(), hex)];
    } else {
      fl = Math.max(1.4, L - 0.45); y0 = y1 - fh;
      cloth = [part(prism([[0, 0], [fl, fh * 0.5], [0, fh]], -0.025, 0.025), new THREE.Matrix4(), hex),
        part(prism([[0.12, fh * 0.32], [fl * 0.55, fh * 0.5], [0.12, fh * 0.68]], -0.032, 0.032), new THREE.Matrix4(), lum(hex) > 0.55 ? darken(hex, 0.35) : lighten(hex, 0.45))];
    }
    return { parts: parts, studs: [], dyn: [{ type: 'flag', at: [px + 0.06, y0, pz], parts: cloth }] };
  };
  /* --- version 4 kinds (Kiz Kulesi) --- */
  // angled corner: a 2x2 brick with the local (i=0, j=0) corner cut away along i + j = 1.7 (core fills the three other cells)
  var CORNER_CUT = 1.7;
  K.corner = function (L, H, W, hex) {
    var c = CORNER_CUT, poly = [[c - G, G], [L - G, G], [L - G, W - G], [G, W - G], [G, c - G]];
    // the polygon is drawn in (i, -j) and turned up: rotation -90 degrees about x maps (x, y, z) to (x, z, -y)
    var neg = poly.map(function (q) { return [q[0], -q[1]]; }).reverse(), parts = [part(prism(neg, 0.004, H - 0.004, 0.04), M(0, 0, 0, 1, 1, 1, -PI / 2, 0, 0), hex)];
    if (H > 1.5) for (var y = 1; y < H - 0.5; y += 1) parts.push(part(prism(neg.map(function (q) { var dx = q[0] - 1.25, dz = q[1] + 1.25; return [1.25 + dx * 1.012, -1.25 + dz * 1.012]; }), y - 0.03, y + 0.03), M(0, 0, 0, 1, 1, 1, -PI / 2, 0, 0), darken(hex, 0.18)));
    var studs = []; for (var i = 0; i < L; i++) for (var j = 0; j < W; j++) if (i + j >= 1) studs.push([i + 0.5, H - 0.004, j + 0.5]);
    return { parts: parts, studs: studs };
  };
  // the dome kind: the brim (10x10, the broad eaves) and the dome (8x8), both round lathes centred on the box (core: domeR and BRIM_R)
  function domeR(t) { t = t < 0 ? 0 : t > 1 ? 1 : t; return 4 * (0.2 + 0.8 * Math.pow(1 - Math.pow(t, 2.5), 1.2)); }
  function lathe(pts, seg) {
    var key = 'la' + seg + ':' + pts.map(function (q) { return q[0].toFixed(3) + ',' + q[1].toFixed(3); }).join(';');
    var g = cached(key, function () { return nonIdx(new THREE.LatheGeometry(pts.map(function (q) { return new THREE.Vector2(q[0], q[1]); }), seg)); });
    if (seg <= LOW_SEG && pts.length <= 6) return g;
    return withLow(g, function () {   // fewer sides, and a long profile thinned to at most 6 points (both ends kept)
      var q = pts;
      if (pts.length > 6) { q = []; for (var i = 0; i < 6; i++) q.push(pts[Math.round(i * (pts.length - 1) / 5)]); }
      return lathe(q, Math.min(seg, LOW_SEG));
    });
  }
  K.dome = function (L, H, W, hex) {
    var parts = [], k = L / (L >= 10 ? 10 : 8), cx = L / 2, cz = W / 2, seg = 32;
    if (L >= 10) {   // the brim: sits on the kiosk at r 4.35, flares out to a wide lip (r 5.25) and slopes back in to r 4.2 at the top
      var pts = [[0, 0.004], [4.35 * k, 0.004], [4.6 * k, H * 0.12], [5.0 * k, H * 0.26], [5.25 * k, H * 0.36], [5.27 * k, H * 0.5], [5.1 * k, H * 0.6], [4.6 * k, H * 0.82], [4.2 * k, H - 0.004], [0, H - 0.004]];
      parts.push(part(lathe(pts, seg), M(cx, 0, cz), hex));
      parts.push(part(lathe([[0, H * 0.44], [5.32 * k, H * 0.44], [5.32 * k, H * 0.52], [0, H * 0.52]], seg), M(cx, 0, cz), darken(hex, 0.25)));
    } else {          // the dome: domeR from r 4 at the base to r 0.8 at the top, a small flat top for the spire
      var d = [[0, 0.004]];
      for (var i = 0; i <= 16; i++) { var t = i / 16; d.push([Math.max(0.05, domeR(t) * k - 0.03), Math.min(H - 0.004, Math.max(0.004, t * H))]); }
      d.push([0, H - 0.004]);
      parts.push(part(lathe(d, seg), M(cx, 0, cz), hex));
      // eight lead seams down the dome
      for (var a = 0; a < 8; a++) {
        var ang = a * PI / 4;
        for (var s2 = 0; s2 < 6; s2++) {
          var t0 = s2 / 6, t1 = (s2 + 1) / 6, r0 = domeR(t0) * k, r1 = domeR(t1) * k, y0 = t0 * H, y1 = t1 * H;
          var dv = new THREE.Vector3((r1 - r0) * Math.cos(ang), y1 - y0, (r1 - r0) * Math.sin(ang)), len = dv.length(), rm = (r0 + r1) / 2 + 0.01;
          var qq = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dv.normalize());
          parts.push(part(cylY(6), new THREE.Matrix4().compose(new THREE.Vector3(cx + Math.cos(ang) * rm, (y0 + y1) / 2, cz + Math.sin(ang) * rm), qq, new THREE.Vector3(0.05, len, 0.05)), darken(hex, 0.2)));
        }
      }
      parts.push(part(cylY(seg), M(cx, 0.06, cz, 4 * k + 0.02, 0.12, 4 * k + 0.02), darken(hex, 0.18)));
    }
    return { parts: parts, studs: [] };
  };
  // the spire: a round foot, a slender tapering pole with golden balls, at the centre of its 2x2
  K.spire = function (L, H, W, hex) {
    var cx = L / 2, cz = W / 2, gold = FIX.gold;
    return { parts: [
      part(cylY(16), M(cx, 0.12, cz, 0.75, 0.24, 0.75), darken(hex, 0.15)),
      part(frustY(12, 0.5), M(cx, 0.24 + (H - 0.5) / 2, cz, 0.2, H - 0.5, 0.2), hex),
      part(sphere(12, 10), M(cx, H * 0.3, cz, 0.34, 0.3, 0.34), gold),
      part(sphere(12, 10), M(cx, H * 0.55, cz, 0.27, 0.25, 0.27), gold),
      part(sphere(12, 10), M(cx, H * 0.76, cz, 0.2, 0.19, 0.2), gold),
      part(cylY(10), M(cx, H - 0.08, cz, 0.16, 0.16, 0.16), gold)], studs: [] };
  };

  /* --- version 5 kinds (Galata Kulesi): curved pieces, cone sections, a round railing --- */
  // a triangle soup with given normals; each triangle is turned so that it faces along its normal (front faces outward)
  function TriSoup() { this.p = []; this.n = []; }
  TriSoup.prototype.tri = function (a, b, c, na, nb, nc) {
    var ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    var fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx, m = [na[0] + nb[0] + nc[0], na[1] + nb[1] + nc[1], na[2] + nb[2] + nc[2]];
    if (fx * m[0] + fy * m[1] + fz * m[2] < 0) { var t = b; b = c; c = t; var tn = nb; nb = nc; nc = tn; }
    this.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); this.n.push(na[0], na[1], na[2], nb[0], nb[1], nb[2], nc[0], nc[1], nc[2]);
  };
  TriSoup.prototype.quad = function (a, b, c, d, na, nb, nc, nd) { this.tri(a, b, c, na, nb, nc); this.tri(a, c, d, na, nc, nd); };
  TriSoup.prototype.geo = function () {
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.p), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.n), 3));
    return g;
  };
  var DEG = PI / 180;
  var soupLow = false;   // version 14: while true, curved faces are cut three times coarser (kindParts makes each curved kind's far-away twin this way)
  // an annular sector round (cx, cz): radii r0..r1, angles a0..a1 (radians, from +x toward +z), heights y0..y1; smooth curved faces
  function sector(T, cx, cz, r0, r1, a0, a1, y0, y1, caps, step) {
    var n = Math.max(step ? 1 : 2, Math.ceil(Math.abs(a1 - a0) / ((step || 5) * (soupLow ? 3 : 1) * DEG))), i;
    function P(r, a, y) { return [cx + r * Math.cos(a), y, cz + r * Math.sin(a)]; }
    for (i = 0; i < n; i++) {
      var aa = a0 + (a1 - a0) * i / n, ab = a0 + (a1 - a0) * (i + 1) / n, oa = [Math.cos(aa), 0, Math.sin(aa)], ob = [Math.cos(ab), 0, Math.sin(ab)];
      var ia = [-oa[0], 0, -oa[2]], ib = [-ob[0], 0, -ob[2]], up = [0, 1, 0], dn = [0, -1, 0];
      T.quad(P(r1, aa, y0), P(r1, ab, y0), P(r1, ab, y1), P(r1, aa, y1), oa, ob, ob, oa);
      if (r0 > 0.01) T.quad(P(r0, aa, y0), P(r0, ab, y0), P(r0, ab, y1), P(r0, aa, y1), ia, ib, ib, ia);
      if (caps !== false) {
        T.quad(P(r0, aa, y1), P(r0, ab, y1), P(r1, ab, y1), P(r1, aa, y1), up, up, up, up);
        T.quad(P(r0, aa, y0), P(r0, ab, y0), P(r1, ab, y0), P(r1, aa, y0), dn, dn, dn, dn);
      }
    }
    [[a0, -1], [a1, 1]].forEach(function (e) {   // the two radial ends
      var a = e[0], nn = [-Math.sin(a) * e[1] * (a1 > a0 ? 1 : -1), 0, Math.cos(a) * e[1] * (a1 > a0 ? 1 : -1)];
      T.quad(P(r0, a, y0), P(r1, a, y0), P(r1, a, y1), P(r0, a, y1), nn, nn, nn, nn);
    });
  }
  // solid intervals of [a0, a1] after removing the open intervals (radians)
  function minusIv(a0, a1, open) {
    var iv = [[a0, a1]];
    open.forEach(function (o) {
      var nx = [];
      iv.forEach(function (r) { if (o[1] <= r[0] || o[0] >= r[1]) { nx.push(r); return; } if (o[0] > r[0]) nx.push([r[0], o[0]]); if (o[1] < r[1]) nx.push([o[1], r[1]]); });
      iv = nx;
    });
    return iv.filter(function (r) { return r[1] - r[0] > 1e-4; });
  }
  K.curve = function (L, H, W, hex, u, ctx) {
    var C = core(), ly = LYv(), sy = ctx && ctx.sy || Math.round(H / ly), sp = C && C.curveSpec ? C.curveSpec('curve', L, sy, W) : null;
    if (!sp) return K.brick(L, H, W, hex);
    var cx = sp.cx, cz = sp.cz, T = new TriSoup(), parts = [], studs = [], gap = 0.025;
    var A0 = sp.a0 * DEG, A1 = sp.a1 * DEG, rm = (sp.r0 + sp.r1) / 2, ga = gap / rm;
    if (sp.flat) {
      // a flat ring: smooth outer edge, inner edge along its cells (it lies flush with plates inside it); quarters only (the centre is the box corner)
      var shape = new THREE.Shape(), hgt = [], i2, j2;
      for (i2 = 0; i2 < L; i2++) { var h = 0; for (j2 = 0; j2 < W; j2++) { var dd = Math.hypot(i2 + 0.5, j2 + 0.5); if (dd < sp.r0) h = j2 + 1; } hgt.push(h); }
      var r1 = sp.r1 - G, pts = [];
      pts.push([r1, 0]);
      for (var k = 1; k <= 24; k++) { var a = (PI / 2) * k / 24; pts.push([r1 * Math.cos(a), r1 * Math.sin(a)]); }
      pts.push([0, hgt[0]]);
      for (i2 = 0; i2 < L; i2++) { if (i2 > 0 && hgt[i2] !== hgt[i2 - 1]) pts.push([i2, hgt[i2 - 1]], [i2, hgt[i2]]); }
      var last = 0; for (i2 = 0; i2 < L; i2++) if (hgt[i2] > 0) last = i2 + 1;
      pts.push([last, hgt[last - 1] || 0]); pts.push([last, 0]);
      // clean: drop repeated points
      var clean = []; pts.forEach(function (q) { var pr = clean[clean.length - 1]; if (!pr || Math.abs(pr[0] - q[0]) > 1e-6 || Math.abs(pr[1] - q[1]) > 1e-6) clean.push(q); });
      var tris = THREE.ShapeUtils.triangulateShape(clean.map(function (q) { return new THREE.Vector2(q[0], q[1]); }), []);
      var y0 = 0.004, y1 = H - 0.004, up = [0, 1, 0], dn = [0, -1, 0];
      tris.forEach(function (t) {
        var a1 = clean[t[0]], b1 = clean[t[1]], c1 = clean[t[2]];
        T.tri([a1[0], y1, a1[1]], [b1[0], y1, b1[1]], [c1[0], y1, c1[1]], up, up, up);
        T.tri([a1[0], y0, a1[1]], [b1[0], y0, b1[1]], [c1[0], y0, c1[1]], dn, dn, dn);
      });
      // the outer rim (smooth) and the straight edges (the inner steps and the two ends); outward normals from the polygon's winding
      var area2 = 0; clean.forEach(function (q, i4) { var nq = clean[(i4 + 1) % clean.length]; area2 += q[0] * nq[1] - nq[0] * q[1]; });
      var orient2 = area2 > 0 ? -1 : 1;
      for (var e = 0; e < clean.length; e++) {
        var A = clean[e], B = clean[(e + 1) % clean.length], onArc = Math.abs(Math.hypot(A[0], A[1]) - r1) < 1e-3 && Math.abs(Math.hypot(B[0], B[1]) - r1) < 1e-3;
        var na, nb;
        if (onArc) { na = [A[0] / r1, 0, A[1] / r1]; nb = [B[0] / r1, 0, B[1] / r1]; }
        else { var ex = B[0] - A[0], ez = B[1] - A[1], l2 = Math.hypot(ex, ez) || 1; na = nb = [orient2 * ez / l2, 0, -orient2 * ex / l2]; }
        T.quad([A[0], y0, A[1]], [B[0], y0, B[1]], [B[0], y1, B[1]], [A[0], y1, A[1]], na, nb, nb, na);
      }
      parts.push(part(T.geo(), M(cx, 0, cz), hex));
      sp.cells.forEach(function (q) { studs.push([q[0] + 0.5, H - 0.004, q[1] + 0.5]); });
      return { parts: parts, studs: studs };
    }
    // walls: horizontal slices; in each slice the open (arched) windows are cut out of the sector
    var cuts = [0, H], open = sp.open || [];
    open.forEach(function (o) {
      var yb = o.y0 * ly, yt = o.y1 * ly, d = o.d, ys = Math.max(yb, yt - d);
      cuts.push(yb, ys, yt);
      for (var k2 = 1; k2 < 8; k2++) cuts.push(ys + (yt - ys) * k2 / 8);
    });
    cuts = cuts.filter(function (v, i3, arr) { return v >= 0 && v <= H && arr.indexOf(v) === i3; }).sort(function (a, b) { return a - b; });
    for (var c2 = 0; c2 < cuts.length - 1; c2++) {
      var ya = cuts[c2], yb2 = cuts[c2 + 1]; if (yb2 - ya < 1e-4) continue;
      var ym = (ya + yb2) / 2, ivs = [];
      open.forEach(function (o) {
        var yb = o.y0 * ly, yt = o.y1 * ly, d = o.d, ys = Math.max(yb, yt - d);
        if (ym < yb || ym > yt) return;
        var hw = ym <= ys ? d : d * Math.sqrt(Math.max(0, 1 - Math.pow((ym - ys) / d, 2)));
        if (hw < 0.02) return;
        var ha = hw / rm, c = o.c * DEG; ivs.push([c - ha, c + ha]);
      });
      minusIv(A0 + ga, A1 - ga, ivs).forEach(function (r) { sector(T, 0, 0, sp.r0 + G, sp.r1 - G, r[0], r[1], Math.max(ya, 0.004), Math.min(yb2, H - 0.004)); });
    }
    parts.push(part(T.geo(), M(cx, 0, cz), hex));
    // course lines on tall pieces: a thin darker groove every brick
    if (sy > 3) { var Tg = new TriSoup(); for (var yy = 3; yy < sy; yy += 3) { var yl = yy * ly;
      var gopen = []; open.forEach(function (o) { if (yy > o.y0 && yy < o.y1) { var ha = o.d / rm; gopen.push([o.c * DEG - ha, o.c * DEG + ha]); } });
      minusIv(A0 + ga, A1 - ga, gopen).forEach(function (r) { sector(Tg, 0, 0, sp.r1 - G - 0.01, sp.r1 - G + 0.012, r[0], r[1], yl - 0.025, yl + 0.025); }); }
      parts.push(part(Tg.geo(), M(cx, 0, cz), darken(hex, 0.16))); }
    sp.cells.forEach(function (q) { studs.push([q[0] + 0.5, H - 0.004, q[1] + 0.5]); });
    return { parts: parts, studs: studs };
  };
  // a quarter of a round railing: posts on its cells, two curved rails
  K.rail = function (L, H, W, hex, u, ctx) {
    var C = core(), sp = C && C.curveSpec ? C.curveSpec('rail', L, ctx && ctx.sy || 6, W) : null;
    if (!sp) return K.fence(L, H, W, hex);
    var T = new TriSoup(), parts = [], studs = [], rm = (sp.r0 + sp.r1) / 2, A0 = sp.a0 * DEG + 0.02, A1 = sp.a1 * DEG - 0.02;
    sector(T, 0, 0, rm - 0.09, rm + 0.09, A0, A1, H - 0.2, H - 0.04);
    sector(T, 0, 0, rm - 0.06, rm + 0.06, A0, A1, H * 0.42, H * 0.42 + 0.1);
    sector(T, 0, 0, rm - 0.2, rm + 0.2, A0, A1, 0.004, 0.12);
    parts.push(part(T.geo(), M(sp.cx, 0, sp.cz), hex));
    var np = 7;
    for (var k = 0; k <= np; k++) { var a = A0 + (A1 - A0) * k / np, px = sp.cx + rm * Math.cos(a), pz = sp.cz + rm * Math.sin(a);
      parts.push(part(cylY(8), M(px, H / 2, pz, k % np === 0 ? 0.12 : 0.07, H - 0.06, k % np === 0 ? 0.12 : 0.07), hex)); }
    return { parts: parts, studs: studs };
  };
  // version 9: an arcade quarter (BF.core.ARCADE): a band of the ring r 7..8 with round arches between its five legs (the columns stand
  // under the legs); the half arches at both ends meet the neighbouring quarters' halves. Cut in thin horizontal slices like K.curve.
  K.arcade = function (L, H, W, hex) {
    var C = core(), sp = C && C.ARCADE;
    if (!sp || L !== sp.L || W !== sp.W) return K.brick(L, H, W, hex);
    var T = new TriSoup(), parts = [], studs = [], rm = (sp.r0 + sp.r1) / 2, A0 = sp.a0 * DEG, A1 = sp.a1 * DEG, ga = 0.025 / rm, legHw = 0.4 / rm;
    var legs = sp.legs.map(function (q) { return q[2] * DEG; }), all = [legs[legs.length - 1] - PI / 2].concat(legs, [legs[0] + PI / 2]);
    var gaps = [];
    for (var i = 0; i < all.length - 1; i++) {
      var g0 = all[i] + legHw, g1 = all[i + 1] - legHw, half = (g1 - g0) / 2, rise = Math.min(0.74, half * rm);
      gaps.push({ c: (g0 + g1) / 2, half: half, rise: rise });
    }
    var top = 0.78, cuts = [0], n = 6;   // few slices and coarse segments: twenty-eight of these stand in one tower
    for (var k = 1; k <= n; k++) cuts.push(top * Math.sin(k / n * PI / 2));
    cuts.push(H);
    for (var c2 = 0; c2 < cuts.length - 1; c2++) {
      var ya = cuts[c2], yb = cuts[c2 + 1]; if (yb - ya < 1e-4) continue;
      var ym = (ya + yb) / 2, ivs = [];
      gaps.forEach(function (gp) { if (ym >= gp.rise) return; var hw = gp.half * Math.sqrt(Math.max(0, 1 - Math.pow(ym / gp.rise, 2))); if (hw > 0.004) ivs.push([gp.c - hw, gp.c + hw]); });
      minusIv(A0 + ga, A1 - ga, ivs).forEach(function (r) { sector(T, 0, 0, sp.r0 + G, sp.r1 - G, r[0], r[1], Math.max(ya, 0.004), Math.min(yb, H - 0.004), true, 7.5); });
    }
    // a thin moulding along the top of the arches (the cornice line of each gallery)
    sector(T, 0, 0, sp.r1 - G - 0.02, sp.r1 - G + 0.06, A0 + ga, A1 - ga, H - 0.2, H - 0.1, true, 7.5);
    parts.push(part(T.geo(), M(sp.cx, 0, sp.cz), hex));
    legs.forEach(function (a) { parts.push(part(cylY(8), M(sp.cx + rm * Math.cos(a), 0.06, sp.cz + rm * Math.sin(a), 0.42, 0.12, 0.42), darken(hex, 0.06))); });
    sp.cells.forEach(function (q) { studs.push([q[0] + 0.5, H - 0.004, q[1] + 0.5]); });
    return { parts: parts, studs: studs };
  };
  // a cone section: a ring of the roof, narrowing by one stud of radius, with a darker lead seam at its foot
  K.roofsec = function (L, H, W, hex) {
    var rb = L / 2 - G, rt = L / 2 - 1 - G * 0.5, pts = [[0, 0.004], [rb, 0.004], [rt, H - 0.004], [0, H - 0.004]];
    var parts = [part(lathe(pts, 40), M(L / 2, 0, W / 2), hex)];
    parts.push(part(lathe([[0, 0.02], [rb + 0.03, 0.02], [rb + 0.03 - 0.1 / H, 0.14], [0, 0.14]], 40), M(L / 2, 0, W / 2), darken(hex, 0.22)));
    for (var a = 0; a < 12; a++) {   // standing seams of the lead roof
      var ang = a * PI / 6, dv = new THREE.Vector3((rt - rb) * Math.cos(ang), H, (rt - rb) * Math.sin(ang)), len = dv.length(), rmid = (rb + rt) / 2 + 0.01;
      var qq = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dv.normalize());
      parts.push(part(cylY(5), new THREE.Matrix4().compose(new THREE.Vector3(L / 2 + Math.cos(ang) * rmid, H / 2, W / 2 + Math.sin(ang) * rmid), qq, new THREE.Vector3(0.035, len, 0.035)), darken(hex, 0.2)));
    }
    return { parts: parts, studs: [] };
  };

  /* --- version 7 kinds (Belém Tower): a round turret with a ribbed dome, a shield battlement --- */
  // the turret's dome radius at height fraction t of its top 3 layers (core.js turretDomeR: the same curve)
  function turretDomeR(t) { t = t < 0 ? 0 : t > 1 ? 1 : t; return 1.02 * Math.pow(1 - t * t, 0.6); }
  // a round watch turret on a 2 x 2: a corbelled foot, the round body with slit windows on four sides, a twisted rope band,
  // a ribbed melon dome in a weathered grey and a small finial. Round and the same on all four sides: a turn changes nothing.
  K.turret = function (L, H, W, hex) {
    var cx = L / 2, cz = W / 2, R = Math.min(L, W) / 2 - 0.05, ly = LYv(), dh = 3 * ly, yb = H - dh, parts = [];
    var stone = darken(hex, 0.12), dome = '#' + new THREE.Color(darken(hex, 0.3)).lerp(new THREE.Color('#8b8f94'), 0.55).getHexString();
    // foot: a ring of corbels (a slightly narrower drum with a moulding), then the body
    parts.push(part(frustY(24, 1.04), M(cx, 0.17, cz, R * 0.9, 0.34, R * 0.9), stone));
    parts.push(part(cylY(24), M(cx, (0.3 + yb) / 2, cz, R, yb - 0.3, R), hex));
    parts.push(part(cylY(24), M(cx, 0.34, cz, R + 0.04, 0.09, R + 0.04), stone));
    for (var a = 0; a < 4; a++) {   // slit windows, one per side
      var an = a * PI / 2 + PI / 4, sx = Math.cos(an) * (R - 0.02), sz = Math.sin(an) * (R - 0.02);
      parts.push(part(cylY(6), M(cx + sx, yb * 0.55, cz + sz, 0.06, Math.min(0.55, yb * 0.3), 0.06), '#2a2a2e'));
    }
    // the twisted rope band under the dome (Manueline), a cornice and the dome
    parts.push(part(torus(0.065, 6, 28), M(cx, yb - 0.08, cz, R + 0.01, R + 0.01, R + 0.01, PI / 2, 0, 0), stone));
    parts.push(part(torus(0.05, 6, 28), M(cx, yb - 0.19, cz, R + 0.005, R + 0.005, R + 0.005, PI / 2, 0, 0.4), stone));
    parts.push(part(cylY(24), M(cx, yb + 0.04, cz, R + 0.07, 0.08, R + 0.07), stone));
    var top = H - 0.3, pts = [[0, yb + 0.004]];
    for (var i = 0; i <= 12; i++) { var t = i / 12; pts.push([Math.max(0.04, turretDomeR(t) * R - 0.02), yb + 0.08 + t * (top - yb - 0.08)]); }
    pts.push([0, top]);
    parts.push(part(lathe(pts, 24), M(cx, 0, cz), dome));
    for (var rb = 0; rb < 8; rb++) {   // eight ribs down the melon dome
      var ang = rb * PI / 4;
      for (var k = 0; k < 5; k++) {
        var t0 = k / 5, t1 = (k + 1) / 5, r0 = turretDomeR(t0) * R, r1 = turretDomeR(t1) * R, y0 = yb + 0.08 + t0 * (top - yb - 0.08), y1 = yb + 0.08 + t1 * (top - yb - 0.08);
        var dv = new THREE.Vector3((r1 - r0) * Math.cos(ang), y1 - y0, (r1 - r0) * Math.sin(ang)), len = dv.length(), rm = (r0 + r1) / 2;
        var qq = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dv.normalize());
        parts.push(part(cylY(6), new THREE.Matrix4().compose(new THREE.Vector3(cx + Math.cos(ang) * rm, (y0 + y1) / 2, cz + Math.sin(ang) * rm), qq, new THREE.Vector3(0.045, len, 0.045)), darken(dome, 0.18)));
      }
    }
    parts.push(part(sphere(10, 8), M(cx, top + 0.1, cz, 0.11, 0.11, 0.11), dome));
    parts.push(part(frustY(8, 0.15), M(cx, top + 0.22, cz, 0.05, 0.22, 0.05), dome));
    return { parts: parts, studs: [] };
  };
  // a battlement tooth shaped like a shield seen from every side: a flat top, straight sides, a curved point at the foot (on a small
  // square foot that sits on the stud), and a raised cross on each face (the cross of the Order of Christ, as on Belém Tower)
  K.shield = function (L, H, W, hex) {
    var cx = L / 2, cz = W / 2, T = new TriSoup(), prof = [[0.004, 0.1], [0.07, 0.1], [0.12, 0.15], [0.2, 0.23], [0.3, 0.31], [0.42, 0.38], [0.56, 0.42], [H - 0.1, 0.42], [H - 0.04, 0.44], [H - 0.004, 0.42]];
    var sides = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    function pt(side, y, hw, s) { var n = sides[side], t = [-n[1], n[0]]; return [cx + n[0] * hw + t[0] * hw * s, y, cz + n[1] * hw + t[1] * hw * s]; }
    for (var i = 0; i < prof.length - 1; i++) {
      var a = prof[i], b = prof[i + 1];
      for (var sd = 0; sd < 4; sd++) {
        var n = sides[sd], dy = b[0] - a[0], dw = b[1] - a[1], ln = Math.hypot(dy, dw) || 1, nn = [n[0] * dy / ln, -dw / ln, n[1] * dy / ln];
        T.quad(pt(sd, a[0], a[1], -1), pt(sd, a[0], a[1], 1), pt(sd, b[0], b[1], 1), pt(sd, b[0], b[1], -1), nn, nn, nn, nn);
      }
    }
    var tp = prof[prof.length - 1], bt = prof[0], up = [0, 1, 0], dn = [0, -1, 0];
    T.quad([cx - tp[1], tp[0], cz - tp[1]], [cx + tp[1], tp[0], cz - tp[1]], [cx + tp[1], tp[0], cz + tp[1]], [cx - tp[1], tp[0], cz + tp[1]], up, up, up, up);
    T.quad([cx - bt[1], bt[0], cz - bt[1]], [cx + bt[1], bt[0], cz - bt[1]], [cx + bt[1], bt[0], cz + bt[1]], [cx - bt[1], bt[0], cz + bt[1]], dn, dn, dn, dn);
    var parts = [part(T.geo(), new THREE.Matrix4(), hex)], cr = darken(hex, 0.2), ym = H * 0.6;
    for (var sd2 = 0; sd2 < 4; sd2++) {   // the cross, a little proud of each face
      var n2 = sides[sd2], fx = cx + n2[0] * 0.425, fz = cz + n2[1] * 0.425, along = n2[0] === 0;
      parts.push(box(fx - (along ? 0.04 : 0.02), ym - 0.2, fz - (along ? 0.02 : 0.04), fx + (along ? 0.04 : 0.02), ym + 0.2, fz + (along ? 0.02 : 0.04), 0.005, cr));
      parts.push(box(fx - (along ? 0.15 : 0.02), ym + 0.02, fz - (along ? 0.02 : 0.15), fx + (along ? 0.15 : 0.02), ym + 0.1, fz + (along ? 0.02 : 0.15), 0.005, cr));
    }
    return { parts: parts, studs: [[cx, H - 0.004, cz]] };
  };

  /* --- version 8 kinds (Kinderdijk windmill): sloped thatch walls, the boat-shaped cap, the sails and their hub --- */
  // a convex solid as faces (points + outward normal + tag), cut by planes n . p <= d (each cut adds a cap face with that plane's tag)
  function cvxBox(x0, y0, z0, x1, y1, z1) {
    var P = function (a, b, c) { return [a ? x1 : x0, b ? y1 : y0, c ? z1 : z0]; };
    return [
      { p: [P(0, 0, 0), P(0, 0, 1), P(0, 1, 1), P(0, 1, 0)], n: [-1, 0, 0], tag: 'cut' }, { p: [P(1, 0, 0), P(1, 1, 0), P(1, 1, 1), P(1, 0, 1)], n: [1, 0, 0], tag: 'cut' },
      { p: [P(0, 0, 0), P(1, 0, 0), P(1, 0, 1), P(0, 0, 1)], n: [0, -1, 0], tag: 'bot' }, { p: [P(0, 1, 0), P(0, 1, 1), P(1, 1, 1), P(1, 1, 0)], n: [0, 1, 0], tag: 'top' },
      { p: [P(0, 0, 0), P(0, 1, 0), P(1, 1, 0), P(1, 0, 0)], n: [0, 0, -1], tag: 'cut' }, { p: [P(0, 0, 1), P(1, 0, 1), P(1, 1, 1), P(0, 1, 1)], n: [0, 0, 1], tag: 'cut' }];
  }
  function cvxCut(faces, n, d, tag) {
    var out = [], cap = [], eps = 1e-7;
    function f(q) { return n[0] * q[0] + n[1] * q[1] + n[2] * q[2] - d; }
    faces.forEach(function (F) {
      var res = [], pts = F.p;
      for (var i = 0; i < pts.length; i++) {
        var a = pts[i], b = pts[(i + 1) % pts.length], fa = f(a), fb = f(b);
        if (fa <= eps) res.push(a);
        if ((fa < -eps && fb > eps) || (fa > eps && fb < -eps)) {
          var t = fa / (fa - fb), q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
          res.push(q); cap.push(q);
        } else if (Math.abs(fa) <= eps) cap.push(a);
      }
      if (res.length >= 3) out.push({ p: res, n: F.n, tag: F.tag });
    });
    if (cap.length >= 3) {   // the new face: the cut points in order round their centre
      var c = [0, 0, 0]; cap.forEach(function (q) { c[0] += q[0] / cap.length; c[1] += q[1] / cap.length; c[2] += q[2] / cap.length; });
      var ax = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], u = [n[1] * ax[2] - n[2] * ax[1], n[2] * ax[0] - n[0] * ax[2], n[0] * ax[1] - n[1] * ax[0]];
      var ul = Math.hypot(u[0], u[1], u[2]); u = [u[0] / ul, u[1] / ul, u[2] / ul];
      var v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
      var uniq = [];
      cap.forEach(function (q) { if (!uniq.some(function (r) { return Math.abs(r[0] - q[0]) + Math.abs(r[1] - q[1]) + Math.abs(r[2] - q[2]) < 1e-6; })) uniq.push(q); });
      uniq.sort(function (a, b) {
        var da = [a[0] - c[0], a[1] - c[1], a[2] - c[2]], db = [b[0] - c[0], b[1] - c[1], b[2] - c[2]];
        return Math.atan2(da[0] * v[0] + da[1] * v[1] + da[2] * v[2], da[0] * u[0] + da[1] * u[1] + da[2] * u[2]) - Math.atan2(db[0] * v[0] + db[1] * v[1] + db[2] * v[2], db[0] * u[0] + db[1] * u[1] + db[2] * u[2]);
      });
      if (uniq.length >= 3) out.push({ p: uniq, n: n.slice(), tag: tag });
    }
    return out;
  }
  // a sloped thatch wall: the part of its level's eight-sided ring (core THATCH) inside its box, cut from the eight wall segments;
  // outer faces in bands of thatch, the top lighter, the inner faces dark, the joints between pieces slightly darker
  K.thatch = function (L, H, W, hex, u, ctx) {
    var C = core(), sp = C && C.thatchSpec ? C.thatchSpec(L, ctx && ctx.sy || Math.round(H / LYv()), W) : null;
    if (!sp) return K.brick(L, H, W, hex);
    var half = sp.W / 2, ox = sp.ox, oz = sp.oz, T = sp.T;
    var groups = { out: new TriSoup(), out2: new TriSoup(), top: new TriSoup(), in: new TriSoup(), cut: new TriSoup(), bot: new TriSoup() };
    for (var k = 0; k < 8; k++) {
      var th = k * PI / 4, nx = Math.cos(th), nz = Math.sin(th), lo = th - PI / 8, hi = th + PI / 8;
      // canonical (x, z) = level (u - ox, v - oz); du = x + ox - half
      var c0 = nx * (ox - half) + nz * (oz - half);
      var F = cvxBox(G * 0.5, 0.004, G * 0.5, L - G * 0.5, H - 0.004, W - G * 0.5);
      F = cvxCut(F, [nx, 1 / H, nz], half - c0, 'out');                         // outside the outer face (apothem half - t)
      F = cvxCut(F, [-nx, -1 / H, -nz], -(half - T) + c0, 'in');                // inside the inner face
      F = cvxCut(F, [-Math.sin(hi), 0, Math.cos(hi)], -(-Math.sin(hi) * (ox - half) + Math.cos(hi) * (oz - half)), 'seam');
      F = cvxCut(F, [Math.sin(lo), 0, -Math.cos(lo)], -(Math.sin(lo) * (ox - half) - Math.cos(lo) * (oz - half)), 'seam');
      F.forEach(function (fc) {
        if (fc.tag === 'seam' || fc.p.length < 3) return;
        var g = fc.tag === 'out' ? groups.out : groups[fc.tag] || groups.cut, n = fc.n;
        if (fc.tag === 'out') {   // bands of thatch: split the outer face at every brick height, alternate the shade
          var nl = Math.hypot(n[0], n[1], n[2]), nn = [n[0] / nl, n[1] / nl, n[2] / nl];
          for (var yb = 0; yb < H - 1e-6; yb += 0.5) {
            var poly = [{ p: fc.p, n: nn, tag: 'x' }];
            poly = cvxCut(poly, [0, -1, 0], -yb, 'y'); poly = cvxCut(poly, [0, 1, 0], yb + 0.5, 'y');
            poly.forEach(function (pp) { if (pp.tag !== 'x' || pp.p.length < 3) return; var gg = (Math.round(yb * 2) % 2) ? groups.out2 : groups.out; for (var i = 1; i < pp.p.length - 1; i++) gg.tri(pp.p[0], pp.p[i], pp.p[i + 1], nn, nn, nn); });
          }
          return;
        }
        var l = Math.hypot(n[0], n[1], n[2]), m = [n[0] / l, n[1] / l, n[2] / l];
        for (var i = 1; i < fc.p.length - 1; i++) g.tri(fc.p[0], fc.p[i], fc.p[i + 1], m, m, m);
      });
    }
    var parts = [];
    [['out', hex], ['out2', darken(hex, 0.1)], ['top', lighten(hex, 0.12)], ['in', darken(hex, 0.35)], ['cut', darken(hex, 0.18)], ['bot', darken(hex, 0.3)]].forEach(function (e) {
      if (groups[e[0]].p.length) parts.push(part(groups[e[0]].geo(), new THREE.Matrix4(), e[1]));
    });
    // studs on the top cells (the next level or the cap sits on them)
    var studs = [], nly = Math.round(H / LYv()), C2 = core();
    for (var i2 = 0; i2 < L; i2++) for (var j2 = 0; j2 < W; j2++) if (C2.thatchIn(sp, ox + i2 + 0.5, oz + j2 + 0.5, (nly - 0.5) / nly)) studs.push([i2 + 0.5, H - 0.004, j2 + 0.5]);
    return { parts: parts, studs: studs };
  };
  // the cap: a rounded, boat-shaped thatched roof (core capIn: a superellipse plan narrowing to a ridge), a white beard board at its front
  // (+Z, where the windshaft comes out) and at its back, and a dark rim along its foot. It looks the same turned twice.
  K.cap = function (L, H, W, hex) {
    var key = 'capg' + L + ',' + H.toFixed(3) + ',' + W;
    var g = cached(key, function () {
      var N = 48, M = 10, pos = [], idx = [], cx = L / 2, cz = W / 2, i, j;
      for (j = 0; j <= M; j++) {
        var t = j / M, tt = 1 - Math.pow(1 - t, 1.6), y = tt * (H - 0.004) + 0.004 * (1 - tt), A = Math.sqrt(Math.max(0, 1 - tt * tt)) * (L / 2 - 0.03), B = (1 - 0.3 * tt * tt) * (W / 2 - 0.03);
        if (j === M) A = 0.02;
        for (i = 0; i < N; i++) {
          var a = i / N * PI * 2, c = Math.cos(a), s = Math.sin(a);
          pos.push(cx + A * Math.sign(c) * Math.sqrt(Math.abs(c)), y, cz + B * Math.sign(s) * Math.sqrt(Math.abs(s)));
        }
      }
      for (j = 0; j < M; j++) for (i = 0; i < N; i++) { var a0 = j * N + i, a1 = j * N + (i + 1) % N, b0 = a0 + N, b1 = a1 + N; idx.push(a0, b0, a1, a1, b0, b1); }
      var base = pos.length / 3; pos.push(cx, 0.004, cz);
      for (i = 0; i < N; i++) idx.push(base, i, (i + 1) % N);
      var bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); bg.setIndex(idx); bg.computeVertexNormals();
      return nonIdx(bg);
    });
    var parts = [part(g, new THREE.Matrix4(), hex)], white = '#f2eee4';
    // beard boards: a white board across the front and the back, low on the bow, with a green edge along its top
    [[W - 0.14, 1], [-0.16, -1]].forEach(function (e) {
      var z0 = e[0];
      parts.push(box(L / 2 - 2.6, 0.05, z0, L / 2 + 2.6, Math.min(1.15, H * 0.55), z0 + 0.3, 0.04, white));
      parts.push(box(L / 2 - 2.7, Math.min(1.1, H * 0.52), z0 - 0.02, L / 2 + 2.7, Math.min(1.24, H * 0.6), z0 + 0.32, 0.02, '#2a6b45'));
    });
    // a dark rim (the cap's foot ring) and a ridge piece along the top
    parts.push(box(-0.08, 0.004, 0.5, L + 0.08, 0.2, W - 0.5, 0.04, darken(hex, 0.4)));
    parts.push(box(L / 2 - 0.12, H - 0.25, W * 0.18, L / 2 + 0.12, H - 0.004, W * 0.82, 0.05, darken(hex, 0.25)));
    return { parts: parts, studs: [] };
  };
  // the sails (drawn lying along +x; the plane turn stands them up): a wooden stock along the middle and a cream lattice frame on both
  // sides of it, the same from end to end, so a sail turned end over end looks the same. The hub: a dark round boss with the stub of
  // each stock in a cross, the same whichever way it is turned.
  K.sail = function (L, H, W, hex) {
    var parts = [], wood = '#6e4a2c', cz = W / 2;
    if (L <= 2.5) {   // the hub
      var r = Math.min(L, H) / 2;
      parts.push(part(cylY(20), M(L / 2, H / 2, cz, r * 0.82, W * 0.9, r * 0.82, PI / 2, 0, 0), hex));
      parts.push(part(cylY(20), M(L / 2, H / 2, cz + W * 0.42, r * 0.95, 0.16, r * 0.95, PI / 2, 0, 0), lighten(hex, 0.15)));
      parts.push(box(0.02, H / 2 - 0.17, cz + 0.12, L - 0.02, H / 2 + 0.17, cz + 0.46, 0.03, wood));
      parts.push(box(L / 2 - 0.17, 0.02, cz + 0.12, L / 2 + 0.17, H - 0.02, cz + 0.46, 0.03, wood));
      parts.push(part(sphere(10, 8), M(L / 2, H / 2, cz + 0.55, 0.2, 0.2, 0.12), lighten(hex, 0.25)));
      return { parts: parts, studs: [] };
    }
    var y0 = 0.06, y1 = H - 0.06, x0 = 0.22, x1 = L - 0.22, rail = 0.11, dz0 = cz - 0.07, dz1 = cz + 0.07;   // the same at both ends; clear of the ground as it turns
    parts.push(box(0, H / 2 - 0.15, cz - 0.17, L - 0.02, H / 2 + 0.15, cz + 0.17, 0.04, wood));            // the stock (whip)
    parts.push(box(x0, y0, dz0, x1, y0 + rail, dz1, 0.02, hex));                                         // the two long rails
    parts.push(box(x0, y1 - rail, dz0, x1, y1, dz1, 0.02, hex));
    [0.32, 0.68].forEach(function (f) { parts.push(box(x0, H * f - 0.035, dz0 + 0.02, x1, H * f + 0.035, dz1 - 0.02, 0.01, hex)); });   // laths
    var n = Math.round((x1 - x0) / 0.72);
    for (var i = 0; i <= n; i++) { var x = x0 + (x1 - x0) * i / n; parts.push(box(x - 0.05, y0, dz0 - 0.01, x + 0.05, y1, dz1 + 0.01, 0.01, i === 0 || i === n ? darken(hex, 0.12) : hex)); }
    return { parts: parts, studs: [] };
  };


  /* --- version 10 kinds (the fishing boat): the pointed bow and the ship's wheel --- */
  // the bow: its plan (core bowHalf: an ogive closing to a point at local x = L) extruded through its height, a bevel on the rims;
  // studs on the cells core fills. Three heights stack into the bow of the hull (the low blue part, the red stripe, the white top).
  K.bow = function (L, H, W, hex) {
    var C = core(), bh = C && C.bowHalf ? C.bowHalf : function (t) { var u = t / L; return u >= 1 ? 0 : (W / 2) * (1 - u * u); };
    var N = 12, lo = [], hi = [], i;
    for (i = 0; i <= N; i++) { var t = i / N * L, hw = Math.max(0, bh(t, L, W) - G); if (i === N) break; lo.push([Math.max(G, t), W / 2 - hw]); hi.push([Math.max(G, t), W / 2 + hw]); }
    var poly = lo.concat([[L - 0.05, W / 2]], hi.reverse());          // in (i, j): along the low side to the tip, back along the high side
    var neg = poly.map(function (q) { return [q[0], -q[1]]; }).reverse();
    var parts = [part(prism(neg, 0.004, H - 0.004, Math.min(0.04, H * 0.2)), M(0, 0, 0, 1, 1, 1, -PI / 2, 0, 0), hex)];
    var studs = [];
    for (i = 0; i < L; i++) for (var j = 0; j < W; j++) if (Math.abs(j + 0.5 - W / 2) <= bh(i + 0.5, L, W) + 1e-9) studs.push([i + 0.5, H - 0.004, j + 0.5]);
    return { parts: parts, studs: studs };
  };
  // the ship's wheel: a post on a small foot, a round hub on an axle along the piece's direction (local x), eight spokes that end in
  // handles beyond a wooden rim; the wheel stands across the piece (in its y-z plane). The same turned twice.
  K.wheel = function (L, H, W, hex) {
    var parts = [], cz = W / 2, cx = L / 2, R = Math.min(W / 2 - 0.12, H * 0.42), hy = H - R - 0.12, dark = darken(hex, 0.25), brass = '#d8b04a';
    parts.push(box(G, 0.004, G, L - G, 0.14, W - G, 0.03, dark));                                     // foot
    parts.push(box(cx - 0.2, 0.1, cz - 0.2, cx + 0.2, hy, cz + 0.2, 0.04, hex));                       // post
    parts.push(part(cylY(12), M(cx, hy, cz, 0.13, L * 0.95, 0.13, 0, 0, PI / 2), dark));               // axle
    parts.push(part(cylY(14), M(cx + 0.18, hy, cz, 0.2, 0.2, 0.2, 0, 0, PI / 2), brass));              // hub
    parts.push(part(torus(0.12, 6, 24), M(cx + 0.18, hy, cz, R * 0.78, R * 0.78, R * 0.78, 0, PI / 2, 0), hex));   // rim
    for (var k = 0; k < 8; k++) {
      var a = k * PI / 4, dy = Math.sin(a), dz = Math.cos(a);
      parts.push(part(cylY(6), M(cx + 0.18, hy + dy * R * 0.5, cz + dz * R * 0.5, 0.045, R * 1.0, 0.045, -a + PI / 2 + PI, 0, 0), hex));   // spoke
      parts.push(part(sphere(6, 4), M(cx + 0.18, hy + dy * R * 1.02, cz + dz * R * 1.02, 0.08, 0.08, 0.08), dark));                          // handle
    }
    return { parts: parts, studs: [] };
  };

  /* --- version 11 kinds (the little car): the wheel with its tyre, the windscreen, the steering wheel --- */
  function axleZ(cx, cy, cz, r, w) { return M(cx, cy, cz, r, w, r, PI / 2, 0, 0); }   // a cylY standing on its side, its axis across the piece (z)
  // the wheel: a round tyre 2 studs across in the piece's length and height, a light hub on both faces with a dark cap and four bolts
  // (they show the wheel turning when the car rolls); the same turned twice
  K.tyre = function (L, H, W, hex) {
    var cx = L / 2, cy = H / 2, cz = W / 2, R = Math.min(L, H) / 2 - 0.03, hub = '#c9ccd1', dark = darken(hex, 0.35), parts = [];
    parts.push(part(cylY(28), axleZ(cx, cy, cz, R, W - 0.12), hex));                                   // the tyre
    parts.push(part(cylY(28), axleZ(cx, cy, cz, R * 0.93, W - 0.04), lighten(hex, 0.08)));              // its tread (a little proud of the sides)
    [-1, 1].forEach(function (sd) {
      var fz = cz + sd * (W / 2 - 0.03);
      parts.push(part(cylY(20), axleZ(cx, cy, fz, R * 0.56, 0.08), hub));                               // the hub
      parts.push(part(cylY(14), axleZ(cx, cy, fz + sd * 0.04, R * 0.2, 0.06), dark));                    // its cap
      for (var k = 0; k < 4; k++) { var a = k * PI / 2 + PI / 4; parts.push(part(sphere(6, 4), M(cx + Math.cos(a) * R * 0.36, cy + Math.sin(a) * R * 0.36, fz + sd * 0.04, 0.07, 0.07, 0.05), dark)); }
    });
    return { parts: parts, studs: [] };
  };
  // the windscreen: a dark frame (a sill, two posts and a top rail) with clear glass, leaning back from the front (+x) toward -x
  K.screen = function (L, H, W, hex) {
    var parts = [], t = 0.15, xb = L - 0.28, xt = 0.3, a = Math.atan2(xb - xt, H - 0.12), len = (H - 0.12) / Math.cos(a), glassHex = '#bfe3ff';
    parts.push(box(G + 0.25, 0.004, G, L - G, 0.16, W - G, 0.03, hex));                                  // the sill on the studs
    [G + 0.02, W - G - 0.02 - t].forEach(function (z0) { parts.push(part(chamferBox(t, len, t, 0.03), M(xb - t / 2, 0.1, z0, 1, 1, 1, 0, 0, a), hex)); });   // the posts
    parts.push(part(chamferBox(t, t, W - 2 * G, 0.03), M(xt - t / 2, H - 0.16, G, 1, 1, 1, 0, 0, a), hex));                                                    // the top rail
    parts.push(part(chamferBox(0.035, len - 0.1, W - 2 * G - 2 * t, 0.01), M(xb - 0.03, 0.14, G + 0.02 + t, 1, 1, 1, 0, 0, a), glassHex, 'glass'));          // the glass
    return { parts: parts, studs: [] };
  };
  // the steering wheel: a foot, a short column leaning back toward the driver (-x) and a round wheel with three spokes facing him
  K.steer = function (L, H, W, hex) {
    var parts = [], cz = W / 2, dark = darken(hex, 0.2), hx = 0.32, hy = H - 0.3, R = Math.min(0.46, W / 2 - 0.06), tilt = 0.55, Mx = THREE.Matrix4;
    parts.push(box(G + 0.15, 0.004, cz - 0.42, L - G - 0.05, 0.12, cz + 0.42, 0.03, dark));                                  // the foot
    var bx = L - 0.45, ca = Math.atan2(bx - hx, hy - 0.1), cl = Math.hypot(bx - hx, hy - 0.1);
    parts.push(part(cylY(10), new Mx().makeTranslation((bx + hx) / 2, (0.1 + hy) / 2, cz).multiply(new Mx().makeRotationZ(ca)).multiply(new Mx().makeScale(0.07, cl, 0.07)), dark));   // the column
    // the wheel's own frame: its plane is local x-y, its axis local z; turned so the axis points back toward the driver (-x) and a little up
    var base = new Mx().makeTranslation(hx, hy, cz).multiply(new Mx().makeRotationZ(-tilt)).multiply(new Mx().makeRotationY(PI / 2));
    function W2(m) { return base.clone().multiply(m); }
    parts.push(part(torus(0.16, 6, 24), W2(new Mx().makeScale(R, R, R)), hex));                                                // the rim
    parts.push(part(cylY(12), W2(new Mx().makeRotationX(PI / 2).multiply(new Mx().makeScale(0.12, 0.08, 0.12))), lighten(hex, 0.3)));   // the hub
    [PI / 2, PI / 2 + 2 * PI / 3, PI / 2 + 4 * PI / 3].forEach(function (an) {                                                 // three spokes
      parts.push(part(cylY(6), W2(new Mx().makeTranslation(Math.cos(an) * R / 2, Math.sin(an) * R / 2, 0).multiply(new Mx().makeRotationZ(an - PI / 2)).multiply(new Mx().makeScale(0.04, R, 0.04))), hex));
    });
    return { parts: parts, studs: [] };
  };

  /* --- the propeller (version 17, the little plane): two twisted blades with rounded, light tips, one up and one down, on a round metal hub whose
     axle runs along the piece's direction (local x), rounded at both ends. The same turned twice. --- */
  K.prop = function (L, H, W, hex) {
    var parts = [], cx = L / 2, cy = H / 2, cz = W / 2, R = H / 2 - 0.04, tw = 0.5, tip = '#f2c230', t = 0.075;
    var body = [[-0.17, 0.2], [0.17, 0.2], [0.4, R * 0.42], [0.4, R * 0.8], [-0.4, R * 0.8], [-0.4, R * 0.42]];
    var end = [[-0.4, R * 0.8], [0.4, R * 0.8], [0.33, R * 0.93], [0.16, R], [-0.16, R], [-0.33, R * 0.93]];
    [0, PI].forEach(function (a) {   // the blade, turned about its own length (its pitch), then up or down
      [[body, hex], [end, tip]].forEach(function (q) {
        var mm = new THREE.Matrix4().makeTranslation(cx, cy, cz).multiply(new THREE.Matrix4().makeRotationX(a)).multiply(new THREE.Matrix4().makeRotationY(PI / 2 + tw));
        parts.push(part(prism(q[0], -t, t, 0.03), mm, q[1]));
      });
    });
    parts.push(part(cylY(20), M(cx, cy, cz, 0.4, L * 0.62, 0.4, 0, 0, PI / 2), '#c9ccd1'));
    [-1, 1].forEach(function (sd) { parts.push(part(sphere(14, 10), M(cx + sd * L * 0.3, cy, cz, L * 0.19, 0.4, 0.4), '#c9ccd1')); });
    return { parts: parts, studs: [] };
  };

  /* --- the number plate (version 11, the owner's addition): a 1 x 2 brick whose face toward r (local +x) carries a Turkish plate print:
     a white plate with a dark rim, a blue strip at its left with a small white "TR", and "06 BK 06" in black. The print is geometry (flat
     quads in the vertex colours, a hand-made pixel font), so it shows the same in the box, the booklet, the hand, the city and the car.
     Seen from the front (+x), the viewer's right is local -z: the text runs from high z to low z. */
  var PLATE_TEXT = '06 BK 06';
  var GLYPH5 = {   // 5 x 7, rows top to bottom
    '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'], '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
    'B': ['11110', '10001', '10001', '11110', '10001', '10001', '11110'], 'K': ['10001', '10010', '10100', '11000', '10100', '10010', '10001'], ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'] };
  var GLYPH3 = { 'T': ['111', '010', '010', '010', '010'], 'R': ['110', '101', '110', '101', '101'] };   // 3 x 5, the small "TR"
  function quadX() { return cached('quadX', function () { var g = nonIdx(new THREE.PlaneGeometry(1, 1)); g.rotateY(PI / 2); return g; }); }   // faces +x, spans y and z
  function plateQuad(x, yc, zc, h, w, hex) { return part(quadX(), M(x, yc, zc, 1, h, w), hex); }
  K.numplate = function (L, H, W, hex) {
    var parts = [box(G, 0.004, G, L - G, H - 0.004, W - G, 0.04, hex)], x = L + 0.004;
    var pw = W - 0.16, ph = Math.min(H - 0.24, pw / 4.2), yc = H * 0.46, zc = W / 2, z1 = zc + pw / 2;   // z1: the plate's left edge (as seen from the front)
    parts.push(plateQuad(x, yc, zc, ph + 0.05, pw + 0.05, '#1d2430'));                                    // the dark rim
    parts.push(plateQuad(x + 0.002, yc, zc, ph, pw, '#f7f7f2'));                                           // the white plate
    var sw = pw * 0.13; parts.push(plateQuad(x + 0.004, yc, z1 - sw / 2, ph, sw, '#1f4fb4'));            // the blue strip
    var tp = Math.min(sw / 8.6, ph / 7.5);
    ['T', 'R'].forEach(function (ch, n) {                                                                    // "TR", small and white, low on the strip
      var gl = GLYPH3[ch], zl = z1 - sw / 2 + (n === 0 ? 3.5 : -0.5) * tp;
      for (var r = 0; r < 5; r++) for (var c = 0; c < 3; c++) if (gl[r][c] === '1') parts.push(plateQuad(x + 0.006, yc - ph / 2 + tp * 1.2 + (4 - r + 0.5) * tp, zl - (c + 0.5) * tp, tp * 1.02, tp * 1.02, '#ffffff'));
    });
    // "06 BK 06": 8 characters of 5 columns and 1 column of space each, across the rest of the plate, 7 rows tall
    var cols = PLATE_TEXT.length * 6 - 1, tz0 = z1 - sw - pw * 0.05, tw = pw - sw - pw * 0.1, cw = tw / cols, rh = Math.min(ph * 0.72 / 7, cw * 1.6), ty0 = yc + rh * 3.5;
    for (var k = 0; k < PLATE_TEXT.length; k++) {
      var gl = GLYPH5[PLATE_TEXT[k]] || GLYPH5[' '];
      for (var r = 0; r < 7; r++) {
        var c = 0;
        while (c < 5) {   // runs of filled pixels in a row become one quad
          if (gl[r][c] !== '1') { c++; continue; }
          var c0 = c; while (c < 5 && gl[r][c] === '1') c++;
          var za = tz0 - (k * 6 + c0) * cw, zb = tz0 - (k * 6 + c) * cw;
          parts.push(plateQuad(x + 0.006, ty0 - (r + 0.5) * rh, (za + zb) / 2, rh * 1.02, (za - zb) * 1.0, '#15181d'));
        }
      }
    }
    return { parts: parts, studs: topStuds(L, W, H - 0.004) };
  };

  /* --- the clock dial (version 13, Big Ben): a dark square frame with a gold edge that fills its place in the wall, and on both faces the
     same round white dial: a gold rim, a dark ring, twelve hour marks (twelve o'clock is a double one) and two hands at ten past ten.
     The hands are marked `hand`: build() leaves them out where the city draws moving ones (makeCity, building.clock).
     Seen from the front of a face, `right` is +x on the face toward +z and -x on the face toward -z, so both read clockwise. */
  var DIAL = { face: '#fbf9f0', gold: '#e2b43c', frame: '#262a35', mark: '#23262e', hand: '#1d2a4a', in: 0.2, hourZ: 0.2, minZ: 0.24 };   // in: how deep the frame's face lies in the wall; hourZ, minZ: the hands, out from that face
  function discZ(cx, cy, z, r, t, hex) { return part(cylY(40), M(cx, cy, z, r, t, r, PI / 2, 0, 0), hex); }
  // a hand on the face at z (looking toward sd * z): from `tail` behind the centre to `len`, turned `a` clockwise from twelve
  function handMatrix(cx, cy, z, sd, a, len, tail, w, t) {
    var mm = new THREE.Matrix4().makeTranslation(cx, cy, z);
    mm.multiply(new THREE.Matrix4().makeRotationZ(-sd * a));
    return mm.multiply(new THREE.Matrix4().makeTranslation(0, (len - tail) / 2, 0)).multiply(new THREE.Matrix4().makeScale(w, len + tail, t));
  }
  function ringXY() { return cached('ringXY', function () { return nonIdx(new THREE.RingGeometry(0.965, 1, 48)); }); }   // a thin ring of radius 1 facing +z
  function unitBox() { return cached('unitBox', function () { return nonIdx(new THREE.BoxGeometry(1, 1, 1)); }); }
  K.dial = function (L, H, W, hex) {
    var parts = [box(G, 0.004, DIAL.in, L - G, H - 0.004, W - DIAL.in, 0.04, DIAL.frame)], cx = L / 2, cy = H / 2, R = Math.min(L, H) / 2 - 0.2, b = 0.16;
    [1, -1].forEach(function (sd) {
      var zf = sd > 0 ? W - DIAL.in : DIAL.in;   // the frame's face; everything else is laid on it, each time far enough out to stay clean from across the city
      function at(k) { return zf + sd * k; }
      function bar(x0, y0, x1, y1, hexB) { var za = at(-0.05), zb = at(0.05); parts.push(box(x0, y0, Math.min(za, zb), x1, y1, Math.max(za, zb), 0.02, hexB)); }
      bar(G + 0.02, G, L - G - 0.02, G + b, DIAL.gold); bar(G + 0.02, H - G - b, L - G - 0.02, H - G, DIAL.gold);   // the square gold edge
      bar(G + 0.02, G + b, G + 0.02 + b, H - G - b, DIAL.gold); bar(L - G - 0.02 - b, G + b, L - G - 0.02, H - G - b, DIAL.gold);
      parts.push(discZ(cx, cy, at(0), R, 0.1, DIAL.gold), discZ(cx, cy, at(0.05), R - 0.17, 0.1, DIAL.face),
        part(ringXY(), M(cx, cy, at(0.145), R * 0.71, R * 0.71, 1, 0, sd > 0 ? 0 : PI, 0), DIAL.mark));
      for (var i = 0; i < 12; i++) {
        var a = i * PI / 6, big = i % 3 === 0, r0 = R * 0.75, r1 = R - 0.25, w = big ? 0.2 : 0.12;
        (i === 0 ? [-0.13, 0.13] : [0]).forEach(function (dx) {
          var mm = new THREE.Matrix4().makeTranslation(cx, cy, at(0.135)).multiply(new THREE.Matrix4().makeRotationZ(-sd * a)).multiply(new THREE.Matrix4().makeTranslation(dx, (r0 + r1) / 2, 0));
          parts.push(part(unitBox(), mm.multiply(new THREE.Matrix4().makeScale(i === 0 ? 0.14 : w, r1 - r0, 0.03)), DIAL.mark));
        });
      }
      [[(10 + 10 / 60) / 12 * 2 * PI, 1.45, 0.35, 0.3, DIAL.hourZ], [10 / 60 * 2 * PI, 2.25, 0.5, 0.19, DIAL.minZ]].forEach(function (h) {   // ten past ten
        var q = part(unitBox(), handMatrix(cx, cy, at(h[4]), sd, h[0], h[1], h[2], h[3], 0.03), DIAL.hand); q.hand = true; parts.push(q);
      });
      parts.push(discZ(cx, cy, at(0.14), 0.2, 0.28, DIAL.gold));
    });
    return { parts: parts, studs: topStuds(L, W, H - 0.004) };
  };

  /* --- kinds drawn from their real cells (openings, merlons, steps) --- */
  // grid of filled cells in the canonical frame: span along x (length A), thickness along z (T), layers j (n = H in layers)
  function canonGrid(ctx, L, W) {
    var sw = L >= W, A = sw ? L : W, T = sw ? W : L, ly = ctx.ly, nL = Math.max(1, Math.round(ctx.sy));
    var f = new Uint8Array(A * nL * T);
    ctx.local.forEach(function (c) {
      var i = Math.floor(c[0] + 1e-4), j = Math.floor(c[1] / ly + 1e-4), k = Math.floor(c[2] + 1e-4), si, tk;
      if (sw) { si = i; tk = k; } else { si = k; tk = (L - 1) - i; }
      if (si >= 0 && si < A && j >= 0 && j < nL && tk >= 0 && tk < T) f[si + A * (j + nL * tk)] = 1;
    });
    return { A: A, T: T, n: nL, ly: ly, f: f, sw: sw, m: sw ? null : spanMatrix(L), at: function (i, j, k) { return i >= 0 && j >= 0 && k >= 0 && i < A && j < nL && k < T && f[i + A * (j + nL * k)] === 1; } };
  }
  // greedy boxes over the filled cells; faces touching another filled cell of the same piece are pushed under it so no seam shows
  function greedyParts(gr, hex, studTop) {
    var A = gr.A, T = gr.T, n = gr.n, ly = gr.ly, used = new Uint8Array(A * n * T), parts = [], studs = [];
    function free(i, j, k) { return gr.at(i, j, k) && !used[i + A * (j + n * k)]; }
    for (var j = 0; j < n; j++) for (var k = 0; k < T; k++) for (var i = 0; i < A; i++) {
      if (!free(i, j, k)) continue;
      var i1 = i + 1; while (i1 < A && free(i1, j, k)) i1++;
      var k1 = k + 1, ok, a, b;
      for (; k1 < T; k1++) { ok = true; for (a = i; a < i1; a++) if (!free(a, j, k1)) { ok = false; break; } if (!ok) break; }
      var j1 = j + 1;
      for (; j1 < n; j1++) { ok = true; for (b = k; b < k1 && ok; b++) for (a = i; a < i1; a++) if (!free(a, j1, b)) { ok = false; break; } if (!ok) break; }
      for (var jj = j; jj < j1; jj++) for (b = k; b < k1; b++) for (a = i; a < i1; a++) used[a + A * (jj + n * b)] = 1;
      var e = 0.05;
      var x0 = i, x1 = i1, y0 = j * ly, y1 = j1 * ly, z0 = k, z1 = k1;
      var nx0 = gr.at(i - 1, j, k), nx1 = gr.at(i1, j, k), ny0 = gr.at(i, j - 1, k), ny1 = gr.at(i, j1, k);
      parts.push(box(nx0 ? x0 - e : x0 + G, ny0 ? y0 - e : y0 + 0.004, z0 + (z0 === 0 ? G : 0), nx1 ? x1 + e : x1 - G, ny1 ? y1 + e : y1 - 0.004, z1 - (z1 === T ? G : 0), 0.05, hex));
    }
    if (studTop) for (var kk = 0; kk < T; kk++) for (var ii = 0; ii < A; ii++) if (gr.at(ii, n - 1, kk)) studs.push([ii + 0.5, n * ly - 0.004, kk + 0.5]);
    return { parts: parts, studs: studs };
  }
  // the open rectangle (in span x layers) of an arch / window / door, or null
  function opening(gr) {
    var i0 = 1e9, i1 = -1, j0 = 1e9, j1 = -1;
    for (var j = 0; j < gr.n; j++) for (var i = 0; i < gr.A; i++) {
      var open = true; for (var k = 0; k < gr.T; k++) if (gr.at(i, j, k)) { open = false; break; }
      if (open) { i0 = Math.min(i0, i); i1 = Math.max(i1, i + 1); j0 = Math.min(j0, j); j1 = Math.max(j1, j + 1); }
    }
    return i1 < 0 ? null : { i0: i0, i1: i1, y0: j0 * gr.ly, y1: j1 * gr.ly };
  }
  function finish(gr, out) { if (gr.m) { xform(out.parts, gr.m); out.studs = xformPts(out.studs, gr.m); if (out.dyn) out.dyn.forEach(function (d) { d.at = xformPts([d.at], gr.m)[0]; }); } return out; }
  // rounded upper corners of an opening (arch curve): thin prisms between a quarter circle and the corner
  function archCurve(op, T, hex, rr) {
    var parts = [], N = 8, yb = op.y1 + 0.004;
    [[op.i0, 1], [op.i1, -1]].forEach(function (e) {
      var cx = e[0] + e[1] * rr, cy = yb - rr;
      for (var i = 0; i < N; i++) {
        var a0 = i / N * PI / 2, a1 = (i + 1) / N * PI / 2;
        var x0 = cx - e[1] * rr * Math.cos(a0), y0 = cy + rr * Math.sin(a0), x1 = cx - e[1] * rr * Math.cos(a1), y1 = cy + rr * Math.sin(a1);
        parts.push(part(prism([[x0, y0], [x1, y1], [x1, yb], [x0, yb]], G, T - G), new THREE.Matrix4(), hex));
      }
    });
    return parts;
  }
  // the open height (from the bottom) of every column of the opening
  function colTops(gr, op) {
    var out = [];
    for (var i = op.i0; i < op.i1; i++) {
      var j = 0;
      for (; j < gr.n; j++) { var f = false; for (var k = 0; k < gr.T; k++) if (gr.at(i, j, k)) { f = true; break; } if (f) break; }
      out.push(j * gr.ly);
    }
    return out;
  }
  // a smooth half-ellipse from the springline ys (lowest column top) up to yt, filled up to yt
  function archEllipse(op, T, hex, ys, yt) {
    var parts = [], N = 18, cx = (op.i0 + op.i1) / 2, rx = (op.i1 - op.i0) / 2, ry = yt - ys, top = yt + 0.004;
    function y(x) { var u = (x - cx) / rx; return ys + ry * Math.sqrt(Math.max(0, 1 - u * u)); }
    for (var i = 0; i < N; i++) {
      var x0 = op.i0 + (op.i1 - op.i0) * i / N, x1 = op.i0 + (op.i1 - op.i0) * (i + 1) / N;
      if (top - Math.min(y(x0), y(x1)) < 0.01) continue;
      parts.push(part(prism([[x0, y(x0)], [x1, y(x1)], [x1, top], [x0, top]], G, T - G), new THREE.Matrix4(), hex));
    }
    return parts;
  }
  K.arch = function (L, H, W, hex, u, ctx) {
    var gr = canonGrid(ctx, L, W), out = greedyParts(gr, hex, true), op = opening(gr);
    if (op) {
      var w = op.i1 - op.i0, h = op.y1 - op.y0, rr = Math.min(w / 2 - 0.01, h * 0.7, 3);
      var tops = colTops(gr, op), ys = Math.min.apply(null, tops), yt = Math.max.apply(null, tops);
      if (yt - ys > 0.2) out.parts = out.parts.concat(archEllipse(op, gr.T, hex, ys, yt));
      else if (rr > 0.1) out.parts = out.parts.concat(archCurve(op, gr.T, hex, rr));
      // a darker keystone
      var kx = (op.i0 + op.i1) / 2;
      out.parts.push(box(kx - 0.22, op.y1 - 0.02, -0.012, kx + 0.22, Math.min(H, op.y1 + 0.45), gr.T + 0.012, 0.03, darken(hex, 0.12)));
    }
    return finish(gr, out);
  };
  K.window = function (L, H, W, hex, u, ctx) {
    var gr = canonGrid(ctx, L, W), out = greedyParts(gr, hex, true), op = opening(gr), T = gr.T, tr = darken(hex, 0.25);
    if (op) {
      var t = 0.09, x0 = op.i0, x1 = op.i1, y0 = op.y0, y1 = op.y1, zc = T / 2;
      // inner frame, sill, a slim cross, arched top corners
      out.parts.push(box(x0, y0, zc - 0.16, x0 + t, y1, zc + 0.16, 0.02, tr), box(x1 - t, y0, zc - 0.16, x1, y1, zc + 0.16, 0.02, tr));
      out.parts.push(box(x0, y1 - t, zc - 0.16, x1, y1, zc + 0.16, 0.02, tr), box(x0, y0, zc - 0.16, x1, y0 + t, zc + 0.16, 0.02, tr));
      out.parts.push(box(x0 - 0.1, y0 - 0.06, -0.1, x1 + 0.1, y0 + 0.05, T + 0.1, 0.02, lighten(hex, 0.1)));
      out.parts.push(box((x0 + x1) / 2 - 0.035, y0, zc - 0.03, (x0 + x1) / 2 + 0.035, y1, zc + 0.03, 0.01, FIX.iron));
      out.parts.push(box(x0, (y0 + y1) / 2 - 0.035, zc - 0.03, x1, (y0 + y1) / 2 + 0.035, zc + 0.03, 0.01, FIX.iron));
      var rr = Math.min((x1 - x0) / 2 - 0.01, (y1 - y0) * 0.35);
      if (rr > 0.12) out.parts = out.parts.concat(archCurve(op, T, hex, rr));
    }
    return finish(gr, out);
  };
  K.door = function (L, H, W, hex, u, ctx) {
    var gr = canonGrid(ctx, L, W), out = greedyParts(gr, hex, true), op = opening(gr), T = gr.T;
    if (op) {
      var x0 = op.i0, x1 = op.i1, y0 = op.y0, y1 = op.y1, w = x1 - x0 - 0.06, h = y1 - y0 - 0.05, tr = darken(hex, 0.2);
      // trim around the opening on both faces
      [[-0.05, 0.04], [T - 0.04, T + 0.05]].forEach(function (zz) {
        out.parts.push(box(x0 - 0.16, y0, zz[0], x0 + 0.02, y1 + 0.16, zz[1], 0.015, tr), box(x1 - 0.02, y0, zz[0], x1 + 0.16, y1 + 0.16, zz[1], 0.015, tr));
        out.parts.push(box(x0 - 0.16, y1 - 0.02, zz[0], x1 + 0.16, y1 + 0.16, zz[1], 0.015, tr));
      });
      // the leaf, swung wide open against the outer face (+z), hinged at x0: never in the way
      var leaf = [], wood = lum(hex) < 0.3 ? '#7b5232' : FIX.wood, nb = Math.max(2, Math.round(w / 0.5)), bw = w / nb;
      for (var i = 0; i < nb; i++) leaf.push(box(i * bw + 0.012, 0, 0, (i + 1) * bw - 0.012, h, 0.12, 0.02, i % 2 ? wood : darken(wood, 0.08)));
      [0.2, 0.75].forEach(function (f) { leaf.push(box(0, h * f, -0.02, w * 0.92, h * f + 0.12, 0.14, 0.01, FIX.iron)); });
      leaf.push(part(torus(0.22, 6, 14), M(w * 0.78, h * 0.5, 0.15, 0.13, 0.13, 0.13), FIX.iron));
      xform(leaf, new THREE.Matrix4().makeTranslation(x0, y0 + 0.02, T + 0.04).multiply(new THREE.Matrix4().makeRotationY(-165 * PI / 180)));
      out.parts = out.parts.concat(leaf);
      if (y0 > 0.05) out.parts.push(box(x0, y0 - 0.02, -0.03, x1, y0 + 0.03, T + 0.03, 0.01, tr));
    }
    return finish(gr, out);
  };
  K.crenel = function (L, H, W, hex, u, ctx) { var gr = canonGrid(ctx, L, W); return finish(gr, greedyParts(gr, hex, true)); };
  K.stair = function (L, H, W, hex, u, ctx) {
    // stair rises toward +x: cells in the local frame directly (no span swap), smooth treads with a light nosing
    var ly = ctx.ly, nL = Math.max(1, Math.round(ctx.sy)), f = {}, parts = [];
    ctx.local.forEach(function (c) { f[Math.floor(c[0] + 1e-4) + ',' + Math.floor(c[1] / ly + 1e-4) + ',' + Math.floor(c[2] + 1e-4)] = 1; });
    var gr = { A: L, T: W, n: nL, ly: ly, at: function (i, j, k) { return !!f[i + ',' + j + ',' + k]; } };
    var out = greedyParts(gr, hex, false);
    for (var i = 0; i < L; i++) {
      var top = -1; for (var j = nL - 1; j >= 0; j--) if (f[i + ',' + j + ',0']) { top = j + 1; break; }
      if (top > 0) out.parts.push(box(i + G, top * ly - 0.05, G + 0.02, i + 1 - G, top * ly - 0.002, W - G - 0.02, 0.02, lighten(hex, 0.16)));
    }
    return out;
  };
  // kinds whose shape comes from their cells
  var LOCAL = { arch: 1, window: 1, door: 1, crenel: 1, stair: 1 };

  /* ---------- orientation ---------- */
  function orient(p) {
    var ly = LYv(), r = rmod(p.r), sx = p.sx || 1, sy = (p.sy || 1) * ly, sz = p.sz || 1, C = core(), kd = C && C.KINDS && C.KINDS[p.k];
    if (kd && kd.plane && (r & 1)) {   // version 8: a sail turned stands up in its own plane (the lying sail's length becomes the height)
      var mp = new THREE.Matrix4().makeTranslation((p.x || 0) + sx / 2, (p.y || 0) * ly + sy / 2, (p.z || 0) + sz / 2);
      mp.multiply(new THREE.Matrix4().makeRotationZ(PI / 2));
      mp.multiply(new THREE.Matrix4().makeTranslation(-sy / 2, -sx / 2, -sz / 2));
      return { m: mp, L: sy, H: sx, W: sz };
    }
    var L = r % 2 ? sz : sx, H = sy, W = r % 2 ? sx : sz;
    var m = new THREE.Matrix4().makeTranslation((p.x || 0) + sx / 2, (p.y || 0) * ly + sy / 2, (p.z || 0) + sz / 2);
    m.multiply(new THREE.Matrix4().makeRotationY(-r * PI / 2));
    if (p.u) m.multiply(new THREE.Matrix4().makeRotationX(PI));
    m.multiply(new THREE.Matrix4().makeTranslation(-L / 2, -H / 2, -W / 2));
    return { m: m, L: L, H: H, W: W };
  }

  /* ---------- batches: growable typed arrays ---------- */
  function Batch() { this.cap = 0; this.pos = null; this.nor = null; this.col = null; this.n = 0; }
  Batch.prototype.grow = function (need) {
    if (need <= this.cap) return;
    var cap = Math.max(need, this.cap * 2, 4096), p = new Float32Array(cap * 3), nn = new Float32Array(cap * 3), c = new Float32Array(cap * 3);
    if (this.pos) { p.set(this.pos.subarray(0, this.n * 3)); nn.set(this.nor.subarray(0, this.n * 3)); c.set(this.col.subarray(0, this.n * 3)); }
    this.pos = p; this.nor = nn; this.col = c; this.cap = cap;
  };
  var _nm = new THREE.Matrix3(), _mm = new THREE.Matrix4();
  Batch.prototype.add = function (geo, m, hex) {
    var P = geo.getAttribute('position').array, N = geo.getAttribute('normal').array, c = col(hex), cnt = P.length / 3;
    this.grow(this.n + cnt);
    _nm.getNormalMatrix(m);
    var e = m.elements, q = _nm.elements, o = this.n * 3, pos = this.pos, nor = this.nor, cl = this.col;
    for (var i = 0; i < P.length; i += 3, o += 3) {
      var x = P[i], y = P[i + 1], z = P[i + 2];
      pos[o] = e[0] * x + e[4] * y + e[8] * z + e[12]; pos[o + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]; pos[o + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
      x = N[i]; y = N[i + 1]; z = N[i + 2];
      var nx = q[0] * x + q[3] * y + q[6] * z, ny = q[1] * x + q[4] * y + q[7] * z, nz = q[2] * x + q[5] * y + q[8] * z, l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      nor[o] = nx / l; nor[o + 1] = ny / l; nor[o + 2] = nz / l;
      cl[o] = c.r; cl[o + 1] = c.g; cl[o + 2] = c.b;
    }
    var s = this.n; this.n += cnt; return s;
  };
  Batch.prototype.geometry = function () {
    var g = new THREE.BufferGeometry(), n = this.n * 3;
    g.setAttribute('position', new THREE.BufferAttribute(this.pos ? this.pos.slice(0, n) : new Float32Array(0), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nor ? this.nor.slice(0, n) : new Float32Array(0), 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.col ? this.col.slice(0, n) : new Float32Array(0), 3));
    g.computeBoundingSphere();
    return g;
  };

  var partCache = {};
  function kindParts(p, cells) {
    var o = orient(p), fn = K[p.k] || K.brick, hex = p.hex || colorHex(p.c), ly = LYv();
    var key = p.k + '|' + p.sx + ',' + p.sy + ',' + p.sz + '|' + rmod(p.r) + (p.u ? 'u' : '') + '|' + hex;
    var d = partCache[key];
    if (!d) {
      var ctx = { r: rmod(p.r), sy: p.sy || 1, ly: ly, local: null };
      if (LOCAL[p.k]) {   // cell centres in the piece's own r=0 frame: [x, y, z]
        var inv = new THREE.Matrix4().copy(o.m).invert(), v = new THREE.Vector3();
        ctx.local = (cells || cellsOf(p)).map(function (c) { v.set(c.x + 0.5, (c.y + 0.5) * ly, c.z + 0.5).applyMatrix4(inv); return [v.x, v.y, v.z]; });
      }
      d = fn(o.L, o.H, o.W, hex, p.u ? 1 : 0, ctx);
      // version 14: the same kind made once more with coarse curves; a part whose own geometry came out smaller gets it as its far-away twin
      var d2 = null; soupLow = true;
      try { d2 = fn(o.L, o.H, o.W, hex, p.u ? 1 : 0, ctx); } catch (e) { d2 = null; }
      soupLow = false;
      if (d2 && d2.parts && d2.parts.length === d.parts.length) for (var i = 0; i < d.parts.length; i++) {
        var g1 = d.parts[i].g, g2 = d2.parts[i].g;
        if (g1 === g2 || (g1.userData && (g1.userData.shared || g1.userData.low))) continue;
        if (g2.getAttribute('position').count < g1.getAttribute('position').count) { g1.userData = g1.userData || {}; g1.userData.low = g2; }
      }
      partCache[key] = d;
    }
    return { parts: d.parts, studs: d.studs, dyn: d.dyn, o: o, hex: hex };
  }

  /* ---------- the core builder (whole world or one piece) ---------- */
  var studGeo = null;
  function studGeometry() {
    if (studGeo) return studGeo;
    // a stud: cylinder with a slightly rounded top rim, base at y = 0, radius 1, height 1 (scaled per instance)
    var c = new THREE.CylinderGeometry(1, 1, 0.82, 16, 1, true); c.translate(0, 0.41, 0);
    var t = new THREE.CylinderGeometry(0.86, 1, 0.18, 16, 1, true); t.translate(0, 0.91, 0);
    var cap = new THREE.CircleGeometry(0.86, 16); cap.rotateX(-PI / 2); cap.translate(0, 1, 0);
    studGeo = mergeGeos([nonIdx(c), nonIdx(t), nonIdx(cap)]);
    studGeo.userData = { shared: true };
    return studGeo;
  }
  var studLowGeo = null;
  function studLowGeometry() {
    if (studLowGeo) return studLowGeo;
    var c = new THREE.CylinderGeometry(0.95, 1, 1, 6, 1, true); c.translate(0, 0.5, 0);
    var cap = new THREE.CircleGeometry(0.95, 6); cap.rotateX(-PI / 2); cap.translate(0, 1, 0);
    studLowGeo = mergeGeos([nonIdx(c), nonIdx(cap)]);
    studLowGeo.userData = { shared: true };
    return studLowGeo;
  }
  var studCapGeo = null;
  function studCapGeometry() {   // version 14: far away a stud is only its top, a flat six-sided disc
    if (studCapGeo) return studCapGeo;
    var cap = new THREE.CircleGeometry(0.95, 6); cap.rotateX(-PI / 2); cap.translate(0, 1, 0);
    studCapGeo = nonIdx(cap); studCapGeo.userData = { shared: true };
    return studCapGeo;
  }
  var NONE = {};
  function build(pieces, opts) {
    opts = opts || NONE;
    var m = mats(), group = new THREE.Group(), ly = LYv(), GX = GXv(), GY = GYv(), GZ = GZv();
    var batches = {}, studs = [], dyns = [], i, j, k;
    var lowB = opts.far ? {} : null;   // version 14: the same bricks from cheap shapes, shown when the whole set is far away
    var occ = opts.cover === false ? null : new Int32Array(GX * GY * GZ).fill(-1), cellList = new Array(pieces.length);
    for (i = 0; i < pieces.length; i++) {
      var q = pieces[i];
      if (!q || !q.k) continue;
      if (occ || LOCAL[q.k]) cellList[i] = cellsOf(q);
      if (occ) for (k = 0; k < cellList[i].length; k++) { var c = cellList[i][k]; if (c.x >= 0 && c.y >= 0 && c.z >= 0 && c.x < GX && c.y < GY && c.z < GZ) occ[c.x + GX * (c.y + GY * c.z)] = i; }
    }
    var tint = opts.tint || null;
    var _p = new THREE.Vector3();
    // version 8: pieces that turn in walk mode (opts.spin = { idx: [piece indices], pivot: [x, y, z] model units }) go into batches of their own
    var spinSet = null, spinB = {};
    if (opts.spin && opts.spin.idx && opts.spin.idx.length) { spinSet = {}; opts.spin.idx.forEach(function (q) { spinSet[q] = 1; }); }
    for (i = 0; i < pieces.length; i++) {
      var p = pieces[i];
      if (!p || !p.k) continue;
      var pp = p;
      if (tint && tint[i]) { pp = {}; for (var kk in p) pp[kk] = p[kk]; pp.hex = typeof tint[i] === 'string' ? tint[i] : '#f0a020'; }
      var d = kindParts(pp, cellList[i]), pm = d.o.m, into = spinSet && spinSet[i] ? spinB : batches;
      for (j = 0; j < d.parts.length; j++) {
        var pt = d.parts[j]; if (pt.hand && opts.noHands && opts.noHands[i]) continue;   // version 13: the city draws a dial's hands itself (they move)
        var bt = into[pt.mat] || (into[pt.mat] = new Batch());
        _mm.multiplyMatrices(pm, pt.m);
        bt.add(pt.g, _mm, pt.c);
        if (lowB && into === batches) (lowB[pt.mat] || (lowB[pt.mat] = new Batch())).add(lowOf(pt.g), _mm, pt.c);
      }
      for (j = 0; j < d.studs.length; j++) {
        _p.fromArray(d.studs[j]).applyMatrix4(pm);
        if (occ) {   // the layer right above the stud: a piece there hides it
          var cx = Math.floor(_p.x), cy = Math.round(_p.y / ly), cz = Math.floor(_p.z);
          if (cx >= 0 && cy >= 0 && cz >= 0 && cx < GX && cy < GY && cz < GZ) { var h = occ[cx + GX * (cy + GY * cz)]; if (h >= 0 && h !== i) continue; }
        }
        studs.push(_p.x, _p.y, _p.z, d.hex);
      }
      if (d.dyn) for (j = 0; j < d.dyn.length; j++) {
        var dd = d.dyn[j], anchor = new THREE.Object3D();
        _p.fromArray(dd.at);
        anchor.matrix.multiplyMatrices(pm, new THREE.Matrix4().makeTranslation(_p.x, _p.y, _p.z));
        anchor.matrix.decompose(anchor.position, anchor.quaternion, anchor.scale);
        if (dd.type === 'flame') anchor.quaternion.identity();   // flames always burn upward
        var key = p.k + ':' + dd.type + ':' + d.o.L + ',' + d.o.H.toFixed(3) + ',' + d.o.W + ':' + d.hex;
        var geos = dynGeometry(key, dd.parts), mover = new THREE.Object3D();
        anchor.add(mover);
        for (k = 0; k < geos.length; k++) {
          var mat = opts.matFor ? opts.matFor(geos[k].mat) : m[geos[k].mat];
          var mesh = new THREE.Mesh(geos[k].geo, mat);
          if (geos[k].mat !== 'glow' && opts.shadows) mesh.castShadow = true;
          mover.add(mesh);
        }
        group.add(anchor);
        dyns.push({ type: dd.type, piece: i, anchor: anchor, mover: mover, phase: (i * 0.618) % 1, pos: anchor.position.clone() });
      }
    }
    var meshes = [];
    ['plastic', 'glow', 'glass'].forEach(function (mk) {   // version 11: glass after the solid parts
      var bt = batches[mk];
      if (!bt || !bt.n) return;
      var mesh = new THREE.Mesh(bt.geometry(), opts.matFor ? opts.matFor(mk) : m[mk]);
      mesh.userData.mk = mk;
      if (mk === 'plastic') { mesh.castShadow = !!opts.shadows; mesh.receiveShadow = !!opts.shadows; }
      group.add(mesh); meshes.push(mesh);
    });
    var lowMeshes = [];
    if (lowB) ['plastic', 'glow', 'glass'].forEach(function (mk) {
      var bt = lowB[mk];
      if (!bt || !bt.n) return;
      var mesh = new THREE.Mesh(bt.geometry(), opts.matFor ? opts.matFor(mk) : m[mk]);
      mesh.userData.mk = mk; mesh.userData.low = true; mesh.visible = false;
      if (mk === 'plastic') { mesh.castShadow = !!opts.shadows; mesh.receiveShadow = !!opts.shadows; }
      group.add(mesh); lowMeshes.push(mesh);
    });
    // the turning pieces: one mesh round a pivot at the turning axis (the geometry moved so the axis is its origin)
    var spin = null;
    if (spinSet && spinB.plastic && spinB.plastic.n) {
      var pv = opts.spin.pivot, sg = spinB.plastic.geometry();
      sg.translate(-pv[0], -pv[1], -pv[2]); sg.computeBoundingSphere();
      var pivot = new THREE.Object3D(); pivot.position.set(pv[0], pv[1], pv[2]); pivot.name = 'spin';
      var smesh = new THREE.Mesh(sg, opts.matFor ? opts.matFor('plastic') : m.plastic);
      smesh.castShadow = !!opts.shadows; smesh.receiveShadow = !!opts.shadows; smesh.name = 'spinMesh';
      pivot.add(smesh); group.add(pivot);
      spin = { pivot: pivot, mesh: smesh, radius: sg.boundingSphere ? sg.boundingSphere.radius : 0 };
    }
    var studMesh = null, ns = studs.length / 4, chunks = null;
    if (ns && opts.chunk) {
      chunks = studChunks(studs, opts.chunk, opts.matFor ? opts.matFor('stud') : m.stud, !!opts.shadows);
      chunks.forEach(function (c) { group.add(c.full); group.add(c.low); group.add(c.cap); });
    } else if (ns) {
      studMesh = new THREE.InstancedMesh(studGeometry(), opts.matFor ? opts.matFor('stud') : m.stud, ns);
      var mm = new THREE.Matrix4();
      for (i = 0; i < ns; i++) {
        mm.makeScale(STUD_R, STUD_H, STUD_R); mm.setPosition(studs[i * 4], studs[i * 4 + 1], studs[i * 4 + 2]);
        studMesh.setMatrixAt(i, mm); studMesh.setColorAt(i, col(studs[i * 4 + 3]));
      }
      studMesh.instanceMatrix.needsUpdate = true;
      if (studMesh.instanceColor) studMesh.instanceColor.needsUpdate = true;
      studMesh.castShadow = !!opts.shadows; studMesh.receiveShadow = !!opts.shadows;
      studMesh.frustumCulled = false;   // r128 culls an InstancedMesh by its one-stud geometry at the origin: never right for a field of studs
      group.add(studMesh);
    }
    return { group: group, meshes: meshes, lowMeshes: lowMeshes, studMesh: studMesh, chunks: chunks, dyns: dyns, studCount: ns, spin: spin };
  }
  // studs split into square chunks, each with a full and a cheap (6-sided) version; buildWorld's update picks one per chunk by distance
  function studChunks(studs, size, mat, shadows) {
    var by = {}, keys = [], i, ns = studs.length / 4;
    for (i = 0; i < ns; i++) {
      var key = Math.floor(studs[i * 4] / size) + ',' + Math.floor(studs[i * 4 + 2] / size);
      if (!by[key]) { by[key] = []; keys.push(key); }
      by[key].push(i);
    }
    var mm = new THREE.Matrix4();
    return keys.map(function (key) {
      var list = by[key], box = new THREE.Box3(), v = new THREE.Vector3();
      var full = new THREE.InstancedMesh(studGeometry(), mat, list.length), low = new THREE.InstancedMesh(studLowGeometry(), mat, list.length), cap = new THREE.InstancedMesh(studCapGeometry(), mat, list.length);
      list.forEach(function (si, j) {
        var x = studs[si * 4], y = studs[si * 4 + 1], z = studs[si * 4 + 2], c = col(studs[si * 4 + 3]);
        mm.makeScale(STUD_R, STUD_H, STUD_R); mm.setPosition(x, y, z);
        full.setMatrixAt(j, mm); low.setMatrixAt(j, mm); cap.setMatrixAt(j, mm); full.setColorAt(j, c); low.setColorAt(j, c); cap.setColorAt(j, c);
        box.expandByPoint(v.set(x - 0.4, y, z - 0.4)); box.expandByPoint(v.set(x + 0.4, y + STUD_H, z + 0.4));
      });
      [full, low, cap].forEach(function (o) { o.instanceMatrix.needsUpdate = true; if (o.instanceColor) o.instanceColor.needsUpdate = true; o.frustumCulled = false; o.castShadow = false; o.receiveShadow = shadows; });
      low.visible = false; cap.visible = false;
      return { full: full, low: low, cap: cap, box: box, n: list.length };
    });
  }
  var dynGeoCache = {};
  function dynGeometry(key, parts) {
    var e = dynGeoCache[key];
    if (e) return e;
    var bs = {};
    parts.forEach(function (pt) { (bs[pt.mat] || (bs[pt.mat] = new Batch())).add(pt.g, pt.m, pt.c); });
    e = [];
    for (var mk in bs) { var g = bs[mk].geometry(); g.userData = { shared: true }; e.push({ mat: mk, geo: g }); }
    dynGeoCache[key] = e;
    return e;
  }

  /* ---------- public: buildWorld ---------- */
  // opts: { shadows (default: quality), tint: {pieceIndex: '#hex' | true} (e.g. amber for "differs from the guide"),
  //         lod: true -> studs in 24-stud chunks, full near the camera, 6-sided further, none far away (pass env.camera to update),
  //         far: true (with lod) -> version 14, the city: beyond 64 studs the whole set is drawn from cheap shapes (no bevels, 8-sided rounds, coarse curves)
  //                   and studs beyond 80 are flat discs. Not used where bricks are placed.
  //         lights: false -> no torch point lights (the city keeps one small pool of lights for every plot) }
  var LOD_FULL = 36, LOD_MID = 80, LOD_LOW = 170, SPIN_S = 14;
  var BODY_FAR = 64, BODY_NEAR = 56;   // version 14: beyond BODY_FAR studs a whole set is drawn from the cheap shapes, back to full under BODY_NEAR
  var _frus = new THREE.Frustum(), _pm = new THREE.Matrix4(), _wb = new THREE.Box3(), _cp = new THREE.Vector3();
  function buildWorld(pieces, opts) {
    opts = opts || {};
    pieces = Array.isArray(pieces) ? pieces : [];
    var t0 = (window.performance && performance.now()) || Date.now();
    var sh = opts.shadows !== undefined ? !!opts.shadows : quality().shadows;
    var tint = null;
    if (opts.tint) { tint = {}; if (Array.isArray(opts.tint)) opts.tint.forEach(function (i) { tint[i] = true; }); else for (var k in opts.tint) if (opts.tint[k]) tint[k] = opts.tint[k]; }
    var B = build(pieces, { shadows: sh, tint: tint, chunk: opts.lod ? 24 : 0, far: !!(opts.lod && opts.far), spin: opts.spin || null, noHands: opts.noHands || null });
    B.group.name = 'brickWorld';
    // torch light: halos (one point cloud) + up to 4 point lights placed at the first torches
    var torches = B.dyns.filter(function (d) { return d.type === 'flame'; }), halo = null, lights = [];
    if (torches.length) {
      var hg = new THREE.BufferGeometry(), ha = new Float32Array(torches.length * 3);
      torches.forEach(function (d, i) { ha[i * 3] = d.pos.x; ha[i * 3 + 1] = d.pos.y + 0.2; ha[i * 3 + 2] = d.pos.z; });
      hg.setAttribute('position', new THREE.BufferAttribute(ha, 3));
      halo = new THREE.Points(hg, mats().halo);
      halo.visible = false; halo.frustumCulled = false; halo.renderOrder = 5;
      B.group.add(halo);
      for (var i = 0; opts.lights !== false && i < Math.min(4, torches.length); i++) {
        var L = new THREE.PointLight(0xffa850, 0, 11, 1.6);
        L.position.copy(torches[i].pos).add(new THREE.Vector3(0, 0.35, 0));
        B.group.add(L); lights.push(L);
      }
    }
    // the whole world's box (local), for distance checks
    var box = new THREE.Box3();
    B.meshes.forEach(function (ms) { if (!ms.geometry.boundingBox) ms.geometry.computeBoundingBox(); box.union(ms.geometry.boundingBox); });
    if (B.chunks) B.chunks.forEach(function (c) { box.union(c.box); });
    if (B.spin) { var sp0 = B.spin.pivot.position, rr = B.spin.radius; box.union(new THREE.Box3(new THREE.Vector3(sp0.x - rr, sp0.y - rr, sp0.z - 1), new THREE.Vector3(sp0.x + rr, sp0.y + rr, sp0.z + 1))); }
    var buildMs = ((window.performance && performance.now()) || Date.now()) - t0;
    var far = false, lodCounts = { full: 0, low: 0, off: 0 }, bodyLow = false, bodyLod = !!opts.far, MID = opts.far ? LOD_MID : LOD_LOW;   // far-away versions only where asked for (the city)
    var reach = 1;   // version 17: from a plane high up the studs are drawn further away (env.reach), so none appear or go in view
    function lod(cam) {
      B.group.updateMatrixWorld();
      cam.updateMatrixWorld();
      _pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); _frus.setFromProjectionMatrix(_pm);
      _cp.setFromMatrixPosition(cam.matrixWorld);
      _wb.copy(box).applyMatrix4(B.group.matrixWorld);
      var dW = _wb.isEmpty() ? Infinity : _wb.distanceToPoint(_cp);
      far = dW > 150;
      if (B.lowMeshes.length && bodyLod) {
        if (!bodyLow && dW > BODY_FAR) bodyLow = true; else if (bodyLow && dW < BODY_NEAR) bodyLow = false;
        for (var q = 0; q < B.meshes.length; q++) B.meshes[q].visible = !bodyLow;
        for (q = 0; q < B.lowMeshes.length; q++) B.lowMeshes[q].visible = bodyLow;
      }
      lodCounts = { full: 0, low: 0, off: 0, body: bodyLow ? 'low' : 'full' };
      if (!B.chunks) return;
      for (var i = 0; i < B.chunks.length; i++) {
        var c = B.chunks[i];
        _wb.copy(c.box).applyMatrix4(B.group.matrixWorld);
        var d = _wb.distanceToPoint(_cp), vis = _frus.intersectsBox(_wb);
        c.full.visible = vis && d < LOD_FULL; c.low.visible = vis && d >= LOD_FULL && d < MID; c.cap.visible = vis && d >= MID && d < LOD_LOW * reach;
        if (c.full.visible) lodCounts.full++; else if (c.low.visible || c.cap.visible) lodCounts.low++; else lodCounts.off++;
      }
    }
    // version 8: the sails turn with the walk's own clock (env.spin, seconds; it stops when walk mode stops): one turn in SPIN_S seconds,
    // anticlockwise seen from the front as Dutch mills turn. Without env.spin they stand still.
    var spinAngle = 0;
    function update(t, env) {
      t = +t || 0;
      var night = envNight(env);
      if (B.spin && env && typeof env.spin === 'number' && isFinite(env.spin)) { spinAngle = (env.spin % SPIN_S) / SPIN_S * PI * 2; B.spin.pivot.rotation.z = spinAngle; }
      if (env && env.camera) { reach = env.reach || 1; lod(env.camera); }
      if (!far) for (var i = 0; i < B.dyns.length; i++) {
        var d = B.dyns[i];
        if (d.type === 'flame') {
          var f = 0.85 + 0.12 * Math.sin(t * 13 + d.phase * 17) + 0.08 * Math.sin(t * 29 + d.phase * 5);
          d.mover.scale.set(1 + 0.25 * night, f * (1 + 0.35 * night), 1 + 0.25 * night);
        } else if (d.type === 'flag') {
          d.mover.rotation.y = 0.22 * Math.sin(t * 1.7 + d.phase * 6) + 0.07 * Math.sin(t * 4.3 + d.phase);
        }
      }
      if (halo) {
        halo.visible = night > 0.04;
        halo.material.opacity = 0.9 * night;
        halo.material.size = 3.2 * (1 + 0.06 * Math.sin(t * 9));
      }
      for (var k = 0; k < lights.length; k++) lights[k].intensity = night * (1.25 + 0.18 * Math.sin(t * 11 + k * 2.1) + 0.1 * Math.sin(t * 23 + k));
    }
    function dispose() {
      B.meshes.forEach(function (ms) { ms.geometry.dispose(); });
      B.lowMeshes.forEach(function (ms) { ms.geometry.dispose(); });
      if (B.spin) B.spin.mesh.geometry.dispose();
      if (B.studMesh && B.studMesh.dispose) B.studMesh.dispose();
      if (B.chunks) B.chunks.forEach(function (c) { c.full.dispose(); c.low.dispose(); c.cap.dispose(); });
      if (halo) halo.geometry.dispose();
      if (B.group.parent) B.group.parent.remove(B.group);
    }
    update(0, undefined);
    return { group: B.group, update: update, dispose: dispose, torches: torches.map(function (d) { return d.pos.clone(); }), studCount: B.studCount, buildMs: buildMs,
      box: box, lodCounts: function () { return lodCounts; }, spinning: function () { return B.spin ? { angle: spinAngle, pieces: (opts.spin.idx || []).length } : null; } };
  }
  var skyNight = 0;
  function envNight(env) {
    if (env && typeof env.night === 'number') return Math.max(0, Math.min(1, env.night));
    if (env && typeof env.night === 'boolean') return env.night ? 1 : 0;
    if (env && typeof env.day === 'boolean') return env.day ? 0 : 1;
    return skyNight;
  }

  /* ---------- public: makePiece (held piece ghost, guide outline) ---------- */
  var outlineCache = {};
  function pieceKey(p) { return p.k + '|' + p.sx + ',' + p.sy + ',' + p.sz + '|' + rmod(p.r) + (p.u ? 'u' : ''); }
  function makePiece(piece, opts) {
    opts = opts || {};
    var p = {}; for (var k in piece) p[k] = piece[k];
    p.x = 0; p.y = 0; p.z = 0;
    var m = mats(), root;
    if (opts.outline) root = makeOutline(p, opts);
    else {
      var bad = !!opts.bad, dim = !!opts.dim;
      var matFor = function (mk) {
        if (bad) return m.bad;
        if (mk === 'glow') return m.glow;
        if (mk === 'glass') return dim ? m.dim : m.glass;
        if (mk === 'stud') return dim ? m.dimStud : m.ghostStud;
        return dim ? m.dim : m.ghost;
      };
      if (!opts.ghost && !bad && !dim) matFor = null;
      var B = build([p], { cover: false, matFor: matFor, shadows: false });
      root = B.group;
      root.traverse(function (o) { if (o.isMesh) o.renderOrder = 3; });
      root.userData.dispose = function () { B.meshes.forEach(function (ms) { ms.geometry.dispose(); }); };
    }
    root.name = opts.outline ? 'brickOutline' : 'brickPiece';
    root.position.set(piece.x || 0, (piece.y || 0) * LYv(), piece.z || 0);
    root.userData.piece = piece;
    return root;
  }
  // the guide's glowing outline: tinted see-through body, bright edges (faint where hidden behind bricks), slow pulse
  function makeOutline(p, opts) {
    var hex = p.hex || colorHex(p.c), key = pieceKey(p), e = outlineCache[key];
    if (!e) {
      var B = build([p], { cover: false });
      var geos = B.meshes.filter(function (ms) { return ms.userData.mk === 'plastic'; }).map(function (ms) { return ms.geometry; });
      var body = geos.length ? geos[0] : new THREE.BufferGeometry();
      var edges = new THREE.EdgesGeometry(body, 28);
      // studs as one merged geometry
      var studG = null;
      if (B.studMesh) {
        var sb = new Batch(), mm = new THREE.Matrix4();
        for (var i = 0; i < B.studMesh.count; i++) { B.studMesh.getMatrixAt(i, mm); sb.add(studGeometry(), mm, '#ffffff'); }
        studG = sb.geometry();
      }
      body.userData = { shared: true }; edges.userData = { shared: true }; if (studG) studG.userData = { shared: true };
      e = outlineCache[key] = { body: body, edges: edges, studs: studG };
    }
    var dim = !!opts.dim, g = new THREE.Group(), GOLD = new THREE.Color('#ffd84a');
    // body: the piece's colour pulled toward gold, so it reads on the green plate and on bricks of its own colour
    var tintC = new THREE.Color(hex).lerp(GOLD, 0.38).lerp(new THREE.Color(1, 1, 1), 0.12);
    var edgeC = new THREE.Color('#fff4b0');
    var bodyMat = new THREE.MeshBasicMaterial({ color: tintC, transparent: true, opacity: dim ? 0.12 : 0.5, depthWrite: false });
    var studMat = new THREE.MeshBasicMaterial({ color: tintC, transparent: true, opacity: dim ? 0.12 : 0.5, depthWrite: false });
    var lineMat = new THREE.LineBasicMaterial({ color: edgeC, transparent: true, opacity: dim ? 0.5 : 1, depthWrite: false });
    var hidMat = new THREE.LineBasicMaterial({ color: GOLD, transparent: true, opacity: dim ? 0.15 : 0.45, depthTest: false, depthWrite: false });
    var bodyMesh = new THREE.Mesh(e.body, bodyMat);
    // a slightly bigger back-face shell = a glowing golden rim around the silhouette
    var halo = new THREE.Mesh(e.body, new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity: dim ? 0.08 : 0.45, side: THREE.BackSide, depthWrite: false, blending: THREE.AdditiveBlending }));
    var bb = new THREE.Box3().setFromBufferAttribute(e.body.getAttribute('position')), ctr = bb.getCenter(new THREE.Vector3()), sz = bb.getSize(new THREE.Vector3());
    var rim = 0.09, kx = rim * 2 / Math.max(0.3, sz.x), ky = rim * 2 / Math.max(0.3, sz.y), kz = rim * 2 / Math.max(0.3, sz.z);
    halo.scale.set(1 + kx, 1 + ky, 1 + kz); halo.position.set(-ctr.x * kx, -ctr.y * ky, -ctr.z * kz);
    var lines = new THREE.LineSegments(e.edges, lineMat), hidden = new THREE.LineSegments(e.edges, hidMat);
    bodyMesh.renderOrder = 4; halo.renderOrder = 3; lines.renderOrder = 6; hidden.renderOrder = 7;
    g.add(halo); g.add(bodyMesh); g.add(lines); g.add(hidden);
    if (e.studs) { var sm = new THREE.Mesh(e.studs, studMat); sm.renderOrder = 4; g.add(sm); }
    if (!dim) {
      var phase = Math.random() * 0.2;
      bodyMesh.onBeforeRender = function () {
        var t = ((window.performance && performance.now()) || Date.now()) / 1000, k = 0.5 + 0.5 * Math.sin(t * 2.6 + phase);
        bodyMat.opacity = 0.36 + 0.24 * k; studMat.opacity = bodyMat.opacity;
        lineMat.opacity = 0.75 + 0.25 * k; halo.material.opacity = 0.25 + 0.35 * k;
      };
    }
    g.userData.dispose = function () { bodyMat.dispose(); studMat.dispose(); lineMat.dispose(); hidMat.dispose(); halo.material.dispose(); };
    return g;
  }

  /* ---------- public: makeGround ---------- */
  function seeded(seed) { var s = seed >>> 0 || 1; return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
  function canvasTex(w, h, draw) {
    var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    draw(cv.getContext('2d'), w, h);
    var t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
    return t;
  }
  // where is the gate? from the building (spawn point + footprint); falls back to the south side
  // the plate a ground is made for: makeGround(building) / makeGround({ plate:{w,d} }) / makeGround({w,d}) / makeGround(id); else the first set's plate
  function plateOf(arg, size) {
    var C = core(), b = null;
    if (size && size.w > 0 && size.d > 0) { var r0 = plateOf(arg); return { b: r0.b, w: size.w | 0, d: size.d | 0 }; }
    if (typeof arg === 'string' && C && C.BUILDINGS) b = C.BUILDINGS.filter(function (x) { return x.id === arg; })[0] || null;
    else if (arg && typeof arg === 'object' && (arg.pieces || arg.plate || arg.chapters)) b = arg;
    var pl = (b && b.plate) || (arg && isFinite(arg.w) && isFinite(arg.d) ? arg : null);
    if (!b && !pl && C && C.BUILDINGS && C.BUILDINGS[0]) { b = C.BUILDINGS[0]; pl = b.plate; }
    var w = pl && pl.w > 0 ? pl.w | 0 : (b ? 48 : GXv()), d = pl && pl.d > 0 ? pl.d | 0 : (b ? 48 : GZv());
    return { b: b && b.pieces ? b : null, w: w, d: d };
  }
  function gateInfo(arg, size) {
    var pl = plateOf(arg, size), GX = pl.w, GZ = pl.d, C = core(), b = pl.b, cx = GX / 2, cz = GZ / 2, sp = null, gate = null;
    var bb = { x0: cx - 10, x1: cx + 10, z0: cz - 7, z1: cz + 7 };
    if (b && Array.isArray(b.pieces) && b.pieces.length) {
      bb = { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9 };
      b.pieces.forEach(function (p) { bb.x0 = Math.min(bb.x0, p.x); bb.x1 = Math.max(bb.x1, p.x + p.sx); bb.z0 = Math.min(bb.z0, p.z); bb.z1 = Math.max(bb.z1, p.z + p.sz); });
    }
    if (C && C.spawn && b) { try { sp = C.spawn(b); } catch (e) { sp = null; } }
    if (b && b.gate && isFinite(b.gate.x0) && isFinite(b.gate.x1)) gate = b.gate;
    if (!sp || !isFinite(sp.x) || !isFinite(sp.z)) sp = { x: (bb.x0 + bb.x1) / 2, z: Math.min(GZ - 3, bb.z1 + 6) };
    var bx = (bb.x0 + bb.x1) / 2, bz = (bb.z0 + bb.z1) / 2, dx = sp.x - bx, dz = sp.z - bz;
    // outward direction: the main axis from the footprint centre toward the spawn point
    var dir = Math.abs(dx) > Math.abs(dz) ? [Math.sign(dx) || 1, 0] : [0, Math.sign(dz) || 1];
    if (gate && gate.side) dir = { south: [0, 1], north: [0, -1], east: [1, 0], west: [-1, 0] }[gate.side] || dir;
    return { sp: sp, bb: bb, dir: dir, gate: gate };
  }
  function drawGrass(cx, W, H) {
    cx.fillStyle = '#6ea84c'; cx.fillRect(0, 0, W, H);
    var r2 = seeded(11);
    for (var k = 0; k < 2600; k++) {
      var gx = r2() * W, gy = r2() * H, l = 2 + r2() * 5, t = r2();
      cx.strokeStyle = t < 0.33 ? 'rgba(60,120,45,.55)' : t < 0.66 ? 'rgba(140,190,90,.5)' : 'rgba(95,150,60,.5)';
      cx.lineWidth = 1; cx.beginPath(); cx.moveTo(gx, gy); cx.lineTo(gx + (r2() - 0.5) * 2, gy - l); cx.stroke();
    }
    for (k = 0; k < 40; k++) { cx.fillStyle = 'rgba(80,140,55,.18)'; cx.beginPath(); cx.arc(r2() * W, r2() * H, 6 + r2() * 18, 0, PI * 2); cx.fill(); }
  }
  // makeGround(building, size): size {w, d} overrides the building's plate
  /* the sand path on a set's plate, from the building's front edge to the plate edge: { x0, z0, w, d } in studs */
  function pathRect(arg, size) {
    var pl = plateOf(arg, size), GX = pl.w, GZ = pl.d, gi = gateInfo(arg, size), dir = gi.dir, pw = 4;
    var along = dir[0] !== 0, pc = Math.round((along ? gi.sp.z : gi.sp.x) - pw / 2), pa0, pa1;
    if (gi.gate) { if (along) { pc = gi.gate.z0; pw = gi.gate.z1 - gi.gate.z0 + 1; } else { pc = gi.gate.x0; pw = gi.gate.x1 - gi.gate.x0 + 1; } }
    if (along) { pa0 = dir[0] > 0 ? Math.ceil(gi.bb.x1) : 0; pa1 = dir[0] > 0 ? GX : Math.floor(gi.bb.x0); }
    else { pa0 = dir[1] > 0 ? Math.ceil(gi.bb.z1) : 0; pa1 = dir[1] > 0 ? GZ : Math.floor(gi.bb.z0); }
    return along ? { x0: pa0, z0: pc, w: pa1 - pa0, d: pw } : { x0: pc, z0: pa0, w: pw, d: pa1 - pa0 };
  }
  /* where a set's 8-stud lines start (0..7 studs from the plate's corner) */
  function gridOff(b) { var g = b && b.grid ? b.grid : null; return { x: g ? ((g.x | 0) % 8 + 8) % 8 : 0, z: g ? ((g.z | 0) % 8 + 8) % 8 : 0 }; }
  function makeGround(arg, size) {
    var pl = plateOf(arg, size), GX = pl.w, GZ = pl.d, g = new THREE.Group(), m = mats(), rnd = seeded(7);
    g.name = 'ground';
    var gi = gateInfo(arg, size), dir = gi.dir, pw = 4, R0 = Math.max(GX, GZ) / 2;
    // path across the plate: from the footprint edge out to the plate edge, along dir, under the gate (or centred on the spawn point)
    var along = dir[0] !== 0, pc = along ? gi.sp.z : gi.sp.x, pa0, pa1;
    pc = Math.round(pc - pw / 2);
    if (gi.gate) { if (along) { pc = gi.gate.z0; pw = gi.gate.z1 - gi.gate.z0 + 1; } else { pc = gi.gate.x0; pw = gi.gate.x1 - gi.gate.x0 + 1; } }
    if (along) { pa0 = dir[0] > 0 ? Math.ceil(gi.bb.x1) : 0; pa1 = dir[0] > 0 ? GX : Math.floor(gi.bb.x0); }
    else { pa0 = dir[1] > 0 ? Math.ceil(gi.bb.z1) : 0; pa1 = dir[1] > 0 ? GZ : Math.floor(gi.bb.z0); }
    function onPath(x, z) { var a = along ? x : z, c = along ? z : x; return a >= pa0 && a < pa1 && c >= pc && c < pc + pw; }
    // baseplate body
    var bt = new Batch();
    bt.add(chamferBox(GX, 0.3, GZ, 0.06), M(0, -0.3, 0), '#3e9a4f');
    // path tiles (smooth, sand) on the plate, in 2x2 tiles with seams
    for (var a = pa0; a < pa1; a += 2) for (var c = pc; c < pc + pw; c += 2) {
      var x0 = along ? a : c, z0 = along ? c : a;
      var tone = rnd() < 0.5 ? '#d9c69a' : '#cfbb8c';
      bt.add(chamferBox(2 - 0.06, 0.07, 2 - 0.06, 0.02), M(x0 + 0.03, 0, z0 + 0.03), tone);
    }
    // a faint line every 8 studs, like squares on graph paper: places can be counted in squares instead of single studs
    var gof = gridOff(arg);
    for (var gx8 = gof.x || 8; gx8 < GX; gx8 += 8) bt.add(chamferBox(0.14, 0.02, GZ, 0.004), M(gx8 - 0.07, 0, 0), '#2f7f3f');
    for (var gz8 = gof.z || 8; gz8 < GZ; gz8 += 8) bt.add(chamferBox(GX, 0.02, 0.14, 0.004), M(0, 0, gz8 - 0.07), '#2f7f3f');
    var body = new THREE.Mesh(bt.geometry(), m.plastic);
    body.receiveShadow = true;
    g.add(body);
    var list = [];
    for (var x = 0; x < GX; x++) for (var z = 0; z < GZ; z++) if (!onPath(x, z)) list.push(x, z);
    var studs = new THREE.InstancedMesh(studGeometry(), new THREE.MeshPhongMaterial({ color: 0x48a85a, shininess: 50, specular: 0x222222 }), list.length / 2);
    var mm = new THREE.Matrix4();
    for (var i = 0; i < list.length; i += 2) { mm.makeScale(STUD_R, STUD_H, STUD_R); mm.setPosition(list[i] + 0.5, -0.004, list[i + 1] + 0.5); studs.setMatrixAt(i / 2, mm); }
    studs.receiveShadow = true;
    g.add(studs);
    // grass all around
    var grassTex = canvasTex(256, 256, drawGrass);
    var gs = 420 + Math.max(0, GX - 48) * 2;
    grassTex.repeat.set(gs / 11.7, gs / 11.7);
    var grass = new THREE.Mesh(new THREE.PlaneGeometry(gs, gs), new THREE.MeshLambertMaterial({ map: grassTex }));
    grass.rotation.x = -PI / 2; grass.position.set(GX / 2, -0.32, GZ / 2); grass.receiveShadow = true;
    g.add(grass);
    // dirt path on the grass beyond the plate edge, gently winding away
    var deco = new Batch(), pathTex = '#c8b283';
    var ex = along ? (dir[0] > 0 ? GX : 0) : pc + pw / 2, ez = along ? pc + pw / 2 : (dir[1] > 0 ? GZ : 0);
    var px = ex, pz = ez, ang = Math.atan2(dir[1], dir[0]);
    for (var s = 0; s < 46; s++) {
      var a2 = ang + Math.sin(s * 0.18) * 0.35;
      var nx = px + Math.cos(a2) * 2.2, nz = pz + Math.sin(a2) * 2.2;
      var w = 4.2 + Math.sin(s * 0.7) * 0.4;
      deco.add(cylY(14), M((px + nx) / 2, -0.31, (pz + nz) / 2, w / 2 + 0.3, 0.02, w / 2 + 0.3), s % 2 ? pathTex : '#bfa877');
      px = nx; pz = nz;
    }
    // trees, rocks, bushes and flowers around the plate (never on it, never on the path)
    function farFromPath(x, z) {
      var ax = along ? (dir[0] > 0 ? x - GX : -x) : (dir[1] > 0 ? z - GZ : -z), c2 = along ? z - (pc + pw / 2) : x - (pc + pw / 2);
      return ax < -2 || Math.abs(c2 - Math.sin(Math.max(0, ax) / 2.2 * 0.18) * Math.max(0, ax) * 0.25) > 6;
    }
    function spot(r0, r1) {
      for (var tries = 0; tries < 40; tries++) {
        var aa = rnd() * PI * 2, rr = r0 + rnd() * (r1 - r0), x = GX / 2 + Math.cos(aa) * rr, z = GZ / 2 + Math.sin(aa) * rr;
        if ((x > -3 && x < GX + 3 && z > -3 && z < GZ + 3) || !farFromPath(x, z)) continue;
        return [x, z];
      }
      return null;
    }
    var greens = ['#2f7a3a', '#3b8b43', '#2a6b35', '#4a9a48'];
    for (i = 0; i < 34; i++) {
      var sp = spot(R0 + 6, R0 + 51); if (!sp) continue;
      var tx = sp[0], tz = sp[1], s2 = 0.8 + rnd() * 0.6, gr = greens[i % greens.length];
      deco.add(chamferBox(1, 3 * s2, 1, 0.06), M(tx - 0.5, -0.32, tz - 0.5), '#6b4528');
      if (rnd() < 0.5) {   // pine: stacked cones
        for (var l2 = 0; l2 < 3; l2++) deco.add(coneY(10), M(tx, -0.32 + (2.6 + l2 * 1.6) * s2, tz, (2.4 - l2 * 0.6) * s2, 2.6 * s2, (2.4 - l2 * 0.6) * s2), gr);
      } else {             // round tree: chunky blocks like a brick-built tree
        deco.add(chamferBox(4 * s2, 2.2 * s2, 4 * s2, 0.3), M(tx - 2 * s2, -0.32 + 2.6 * s2, tz - 2 * s2), gr);
        deco.add(chamferBox(3 * s2, 1.6 * s2, 3 * s2, 0.25), M(tx - 1.5 * s2, -0.32 + 4.7 * s2, tz - 1.5 * s2), lighten(gr, 0.1));
        deco.add(chamferBox(2 * s2, 1 * s2, 2 * s2, 0.2), M(tx - 1 * s2, -0.32 + 6.2 * s2, tz - 1 * s2), lighten(gr, 0.18));
      }
    }
    for (i = 0; i < 22; i++) {
      var rp = spot(R0 + 4, R0 + 56); if (!rp) continue;
      var rs = 0.6 + rnd() * 1.6;
      deco.add(chamferBox(rs * 1.6, rs, rs * 1.2, 0.18 * rs), M(rp[0], -0.4, rp[1], 1, 1, 1, 0, rnd() * PI, 0), rnd() < 0.5 ? '#9a9c9e' : '#86898c');
    }
    var flowers = ['#f2c230', '#ffffff', '#e8607a', '#b07ad8'];
    for (i = 0; i < 160; i++) {
      var fp = spot(R0 + 3, R0 + 36); if (!fp) continue;
      if (rnd() < 0.55) deco.add(sphere(6, 4), M(fp[0], -0.32, fp[1], 0.5 + rnd() * 0.6, 0.35 + rnd() * 0.3, 0.5 + rnd() * 0.6), greens[i % 4]);
      else { deco.add(cylY(6), M(fp[0], -0.1, fp[1], 0.04, 0.45, 0.04), '#3b8b43'); deco.add(sphere(6, 4), M(fp[0], 0.15, fp[1], 0.14, 0.1, 0.14), flowers[i % 4]); }
    }
    // low hills on the horizon (in the fog)
    for (i = 0; i < 14; i++) {
      var ha = i / 14 * PI * 2 + rnd() * 0.3, hr = 126 + R0 + rnd() * 50;
      deco.add(sphere(14, 8), M(GX / 2 + Math.cos(ha) * hr, -6, GZ / 2 + Math.sin(ha) * hr, 40 + rnd() * 30, 14 + rnd() * 16, 40 + rnd() * 30), i % 2 ? '#5e9a4a' : '#6aa452');
    }
    var decoMesh = new THREE.Mesh(deco.geometry(), m.plastic);
    decoMesh.castShadow = true; decoMesh.receiveShadow = true;
    g.add(decoMesh);
    g.userData.path = { along: along, dir: dir, c0: pc, c1: pc + pw, a0: pa0, a1: pa1 };
    g.userData.plate = { w: GX, d: GZ };
    return g;
  }

  /* ---------- public: makeSky ---------- */
  // opts: { center:[x, z] (dome, sun and moon), shadow: half size of the sun's shadow box (default 38) }; sky.follow(x, z) moves the shadow box
  function makeSky(scene, opts) {
    opts = opts || {};
    var GX = GXv(), GZ = GZv(), ctr = opts.center ? new THREE.Vector3(+opts.center[0] || 0, 0, +opts.center[1] || 0) : new THREE.Vector3(GX / 2, 0, GZ / 2);
    var lc = ctr.clone();
    var DAY = { top: new THREE.Color('#4f9be0'), hor: new THREE.Color('#cfe6f7'), fog: new THREE.Color('#cfe3f0') };
    var NIGHT = { top: new THREE.Color('#050b1c'), hor: new THREE.Color('#1b2a48'), fog: new THREE.Color('#152038') };
    var uni = { top: { value: DAY.top.clone() }, hor: { value: DAY.hor.clone() } };
    var dome = new THREE.Mesh(new THREE.SphereGeometry(600, 24, 12), new THREE.ShaderMaterial({
      uniforms: uni, side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 top; uniform vec3 hor; varying vec3 vP; void main(){ float h = clamp(vP.y, -0.2, 1.0); float k = pow(max(h,0.0), 0.55); vec3 c = mix(hor, top, k); if (h < 0.0) c = hor * 0.92; gl_FragColor = vec4(c, 1.0); }'
    }));
    dome.position.copy(ctr); dome.renderOrder = -10; dome.frustumCulled = false;
    // sun and moon discs with soft glows
    function disc(hex, size, glowHex) {
      var gg = new THREE.Group();
      var tex = canvasTex(64, 64, function (cx) { var rg = cx.createRadialGradient(32, 32, 1, 32, 32, 31); rg.addColorStop(0, 'rgba(255,255,255,1)'); rg.addColorStop(0.3, 'rgba(255,255,255,.35)'); rg.addColorStop(1, 'rgba(255,255,255,0)'); cx.fillStyle = rg; cx.fillRect(0, 0, 64, 64); });
      var gl = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: glowHex, transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }));
      gl.scale.set(size * 5, size * 5, 1); gg.add(gl);
      var d = new THREE.Mesh(new THREE.CircleGeometry(size, 24), new THREE.MeshBasicMaterial({ color: hex, fog: false, transparent: true }));
      gg.add(d); gg.userData.disc = d; gg.userData.glow = gl;
      return gg;
    }
    var sunDir = new THREE.Vector3(-0.45, 0.62, 0.64).normalize(), moonDir = new THREE.Vector3(0.5, 0.55, -0.67).normalize();
    var sunM = disc(0xfff4d6, 18, 0xffe2a0), moonM = disc(0xe8eef8, 11, 0x9fb4e0);
    sunM.position.copy(ctr).addScaledVector(sunDir, 520); moonM.position.copy(ctr).addScaledVector(moonDir, 520);
    // a crater or two on the moon
    var cr = new THREE.Mesh(new THREE.CircleGeometry(2.6, 12), new THREE.MeshBasicMaterial({ color: 0xc9d1de, fog: false, transparent: true }));
    cr.position.set(-3, 2, 0.1); moonM.userData.disc.add(cr);
    // stars
    var rs = seeded(5), sp = new Float32Array(700 * 3);
    for (var i = 0; i < 700; i++) {
      var u = rs() * 2 - 1, a = rs() * PI * 2, y = Math.abs(u) * 0.95 + 0.05, rr = Math.sqrt(1 - y * y);
      sp[i * 3] = ctr.x + Math.cos(a) * rr * 560; sp[i * 3 + 1] = y * 560; sp[i * 3 + 2] = ctr.z + Math.sin(a) * rr * 560;
    }
    var sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    var stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false }));
    stars.frustumCulled = false;
    // lights
    var hemi = new THREE.HemisphereLight(0xeaf4ff, 0x6a8a52, 0.62);
    var sun = new THREE.DirectionalLight(0xfff1dc, 0.82);
    var amb = new THREE.AmbientLight(0xffffff, 0.1);
    sun.target.position.copy(lc);
    var q = quality(), SH = opts.shadow || 38;
    if (q.shadows) {
      sun.castShadow = true;
      sun.shadow.mapSize.set(q.mapSize, q.mapSize);
      var sc = sun.shadow.camera; sc.left = -SH; sc.right = SH; sc.top = SH; sc.bottom = -SH; sc.near = 1; sc.far = 220;
      sun.shadow.bias = -0.0008; sun.shadow.normalBias = 0.02;
    }
    var fog = new THREE.Fog(DAY.fog.getHex(), 70, 300);
    if (scene) {
      [dome, sunM, moonM, stars, hemi, sun, sun.target, amb].forEach(function (o) { scene.add(o); });
      scene.fog = fog; scene.background = DAY.fog.clone();
    }
    var night = 0, target = 0, tmp = new THREE.Color(), farK = 0;
    function apply() {
      var n = night, s = n * n * (3 - 2 * n);
      uni.top.value.copy(DAY.top).lerp(NIGHT.top, s); uni.hor.value.copy(DAY.hor).lerp(NIGHT.hor, s);
      tmp.copy(DAY.fog).lerp(NIGHT.fog, s); fog.color.copy(tmp); if (scene && scene.background && scene.background.isColor) scene.background.copy(tmp);
      fog.near = (70 - 30 * s) * (1 + 1.6 * farK); fog.far = (300 - 120 * s) * (1 + 1.1 * farK);
      hemi.intensity = 0.62 - 0.4 * s; hemi.color.set(0xeaf4ff).lerp(tmp.set(0x8aa2d8), s); hemi.groundColor.set(0x6a8a52).lerp(tmp.set(0x1c2436), s);
      // the directional light is the sun by day and the moon by night
      var d = s < 0.5 ? sunDir : moonDir;
      sun.position.copy(lc).addScaledVector(d, 120); sun.target.position.copy(lc); sun.target.updateMatrixWorld();
      sun.intensity = s < 0.5 ? 0.82 * (1 - 2 * s) + 0.05 : 0.24 * (2 * s - 1) + 0.03;
      sun.color.set(s < 0.5 ? 0xfff1dc : 0xb4c8ff);
      amb.intensity = 0.1 + 0.04 * s; amb.color.set(s < 0.5 ? 0xffffff : 0x8090c0);
      sunM.visible = s < 0.95; sunM.userData.disc.material.opacity = 1 - s; sunM.userData.glow.material.opacity = 1 - s;
      sunM.position.copy(ctr).addScaledVector(sunDir, 520).add(new THREE.Vector3(0, -200 * s, 0));
      moonM.visible = s > 0.05; moonM.userData.disc.material.opacity = s; moonM.userData.glow.material.opacity = s * 0.8;
      stars.material.opacity = Math.max(0, s * 1.15 - 0.15);
      skyNight = n;
    }
    // version 17: how far one sees, 0 on the ground .. 1 high up in a plane (the haze moves out, so the whole map is in view)
    function reach(k) { if (Math.abs(k - farK) > 0.004 || (k !== farK && (k === 0 || k === 1))) { farK = k; apply(); } }
    var lastT = null;
    function setDay(day, instant) { target = day === false ? 1 : 0; if (instant) { night = target; apply(); } }
    function update(t) {
      t = +t || 0;
      var dt = lastT === null ? 0 : Math.max(0, Math.min(0.2, t - lastT)); lastT = t;
      if (night !== target) {
        var st = dt / 1.6;
        night = night < target ? Math.min(target, night + st) : Math.max(target, night - st);
        apply();
      }
      stars.rotation.y = t * 0.003;
    }
    apply();
    var lastDir = sunDir;
    function follow(x, z) {
      // move the shadow box with the walker in whole steps of 4 studs (no shimmering)
      var nx = Math.round(x / 4) * 4, nz = Math.round(z / 4) * 4;
      if (nx === lc.x && nz === lc.z) return;
      lc.set(nx, 0, nz);
      var s2 = night * night * (3 - 2 * night); lastDir = s2 < 0.5 ? sunDir : moonDir;
      sun.position.copy(lc).addScaledVector(lastDir, 120); sun.target.position.copy(lc); sun.target.updateMatrixWorld();
    }
    // version 15: the middle of another map (walk.js, a journey): the sky dome, the sun, the moon and the stars go there
    var c0 = ctr.clone();
    function center(x, z) { ctr.set(x, 0, z); dome.position.copy(ctr); stars.position.set(x - c0.x, 0, z - c0.z); apply(); }
    return { setDay: setDay, update: update, follow: follow, center: center, reach: reach, night: function () { return night; }, isDay: function () { return target === 0; }, sun: sun, hemi: hemi, ambient: amb, fog: fog,
      dispose: function () { [dome, sunM, moonM, stars, hemi, sun, sun.target, amb].forEach(function (o) { if (o.parent) o.parent.remove(o); }); } };
  }

  /* ---------- public: drawIcon ---------- */
  var icon = null;
  function iconRig() {
    if (icon) return icon;
    icon = { ok: false };
    try {
      var probe = document.createElement('canvas'), gx = null;
      try { gx = probe.getContext('webgl') || probe.getContext('experimental-webgl'); } catch (e2) { gx = null; }
      if (!gx || typeof THREE === 'undefined') return icon;
      try { var lose = gx.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext(); } catch (e3) {}
      var cv = document.createElement('canvas');
      var r = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true, preserveDrawingBuffer: true });
      r.setPixelRatio(1); r.setClearColor(0x000000, 0);
      var scene = new THREE.Scene();
      scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 0.7));
      var key = new THREE.DirectionalLight(0xffffff, 0.62); key.position.set(4, 10, 6); scene.add(key);
      var rim = new THREE.DirectionalLight(0xcfe0ff, 0.25); rim.position.set(-6, 3, -4); scene.add(rim);
      icon = { ok: true, r: r, scene: scene, cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200), cv: cv };
    } catch (e) { icon = { ok: false }; }
    return icon;
  }
  // icons share one scale for all small pieces (ICON_CELLS fit the tile), so a 2x3 brick looks shorter than a 2x4 and a plate thinner than a brick
  var ICON_CELLS = 3.4;
  function drawIcon(canvas, kindId, colorHex, size, r, u) {
    if (!canvas || !canvas.getContext) return;
    var W = canvas.width || 64, H = canvas.height || 64, C = core();
    var kd = C && C.KINDS && C.KINDS[kindId];
    var sz = size || (kd && kd.sizes && kd.sizes[0]) || [1, 3, 1];
    r = rmod(r);
    var sx = sz[0] || 1, syL = sz[1] || 1, szz = sz[2] || 1, sy = syL * LYv();
    var ctx = canvas.getContext('2d'), rig = iconRig();
    if (!rig.ok) { sketchIcon(ctx, W, H, colorHex || '#c9c3b6', sx, sy, szz); return; }
    var p = { k: kindId, x: 0, y: 0, z: 0, sx: sx, sy: syL, sz: szz, r: r, u: u ? 1 : 0, c: 0, hex: colorHex || '#c9c3b6' };
    var B = build([p], { cover: false }), obj = B.group;
    if (kd && kd.plane && Math.max(sx, sy) >= 6) {   // version 8: a long sail is shown slanting across the tile, so its lattice reads
      var piv = new THREE.Group(); piv.position.set(sx / 2, sy / 2, szz / 2); obj.position.set(-sx / 2, -sy / 2, -szz / 2); piv.add(obj); piv.rotation.z = (r & 1) ? -0.7 : 0.7; obj = piv;
    }
    rig.scene.add(obj);
    var cam = rig.cam, dir = new THREE.Vector3(1.0, 1.05, 1.35).normalize(), ctr = new THREE.Vector3(sx / 2, sy / 2, szz / 2);
    cam.position.copy(ctr).addScaledVector(dir, 80); cam.up.set(0, 1, 0); cam.lookAt(ctr); cam.updateMatrixWorld();
    var bb = new THREE.Box3().setFromObject(obj);
    bb.max.y = Math.max(bb.max.y, sy + STUD_H);
    var inv = cam.matrixWorldInverse, minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, v = new THREE.Vector3();
    for (var a = 0; a < 2; a++) for (var b = 0; b < 2; b++) for (var c = 0; c < 2; c++) {
      v.set(a ? bb.max.x : bb.min.x, b ? bb.max.y : bb.min.y, c ? bb.max.z : bb.min.z).applyMatrix4(inv);
      minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x); minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
    }
    var bw = maxX - minX, bh = maxY - minY, aspect = W / H, pad = 1.1;
    var hw = Math.max(bw, bh * aspect, ICON_CELLS * 0.92) / 2 * pad, hh = hw / aspect;
    var mx = (minX + maxX) / 2, my = (minY + maxY) / 2;
    cam.left = mx - hw; cam.right = mx + hw; cam.top = my + hh; cam.bottom = my - hh;
    cam.near = 1; cam.far = 200; cam.updateProjectionMatrix();
    var ss = 2;
    rig.r.setSize(W * ss, H * ss, false);
    rig.r.render(rig.scene, cam);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // a soft dark edge so light pieces read on a light card
    ctx.save(); ctx.shadowColor = 'rgba(29,36,48,.5)'; ctx.shadowBlur = Math.max(1.5, W / 36); ctx.shadowOffsetY = Math.max(0.5, W / 96);
    ctx.drawImage(rig.cv, 0, 0, W, H); ctx.restore();
    rig.scene.remove(obj);
    B.meshes.forEach(function (ms) { ms.geometry.dispose(); });
    if (B.studMesh && B.studMesh.dispose) B.studMesh.dispose();
  }
  function sketchIcon(ctx, W, H, hex, sx, sy, sz) {
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H);
    var k = Math.min(W, H) / Math.max(sx + sz + 1.5, ICON_CELLS + 1) * 0.95, ox = W / 2 - (sx - sz) * k * 0.43, oy = H / 2 + sy * k * 0.5;
    function P(x, y, z) { return [ox + (x - z) * k * 0.87, oy - y * k + (x + z) * k * 0.5 - (sx + sz) * k * 0.25]; }
    function face(pts, fill) { ctx.beginPath(); pts.forEach(function (q, i) { var s = P(q[0], q[1], q[2]); if (i) ctx.lineTo(s[0], s[1]); else ctx.moveTo(s[0], s[1]); }); ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.stroke(); }
    face([[0, sy, 0], [sx, sy, 0], [sx, sy, sz], [0, sy, sz]], lighten(hex, 0.25));
    face([[sx, 0, 0], [sx, sy, 0], [sx, sy, sz], [sx, 0, sz]], hex);
    face([[0, 0, sz], [sx, 0, sz], [sx, sy, sz], [0, sy, sz]], darken(hex, 0.25));
  }

  /* ---------- the city (version 3) ----------
     makeCity(state, opts) -> { group, update(t, env), rebuild(state), dispose(), stats() }
     Ground: grass, the roads (a brick-paved look, stone kerbs), every plot's green studded plate, low hedges on the sides and back of each plot,
     trees, lamp posts that glow at night, a signpost on each plot without bricks, the reserved high plot on a stepped mound, calm sea (CITY.water)
     with a sandy, rocky shore. Bricks: one buildWorld per plot (merged bodies, studs in 24-stud chunks with distance LOD, culled per chunk).
     The plate studs are a texture; real studs are drawn only around the camera (a small instanced pool refilled as it moves).
     env = { night (0..1 or bool), camera (for culling and LOD), focus:{x,z} (the walker; default: the camera) }. */
  function numOr(v, d) { v = +v; return isFinite(v) ? v : d; }
  // version 15: the map to draw: an id ('tr'), the map itself, or nothing (Home Town, core's CITY)
  function cityDef(city) {
    var C = core(), c = city && city.plots ? city : typeof city === 'string' && C && C.cityById ? C.cityById(city) : null;
    if (!c) c = C && C.CITY;
    return c && Array.isArray(c.plots) ? c : null;
  }
  // how high (in layers) a plot's ground is: an explicit field from core, else 9 layers (3 bricks) for the reserved high plot
  function plotRaise(p) {
    if (!p) return 0;
    var f = [p.raised, p.raise, p.ground, p.groundY, p.elevation, p.y];
    for (var i = 0; i < f.length; i++) if (typeof f[i] === 'number' && isFinite(f[i]) && f[i] > 0) return Math.min(30, Math.round(f[i]));
    if (p.high || p.higher || p.hill || /fortress/i.test((p.id || '') + ' ' + (p.name || ''))) return 9;
    return 0;
  }
  function buildingFor(id) { var C = core(); return id && C && C.BUILDINGS ? C.BUILDINGS.filter(function (b) { return b.id === id; })[0] || null : null; }
  function setPieces(state, id) {
    var C = core(), ss = null;
    if (!state || !id) return [];
    if (state.sets && state.sets[id]) ss = state.sets[id];
    return ss && Array.isArray(ss.pieces) ? ss.pieces : [];
  }
  // the cell map of the city: kind per stud (0 grass, 1 road, 2 plot, 3 water, 4 sand), plot index, ground height (layers) of the mound
  var GK = { GRASS: 0, ROAD: 1, PLOT: 2, WATER: 3, SAND: 4, PIER: 5, RUN: 6 };   // version 17: RUN, a runway and its apron   // version 10: a pier (a road rect with pier: true) over the water
  var gridCache = null, gridOld = {};   // the grid of the map in use (one), and of the big city Home Town's trees come from
  function cityGrid(city) {
    var CY = cityDef(city); if (!CY) return null;
    if (gridCache && gridCache.src === CY) return gridCache;
    var g = buildGrid(CY);
    // version 15: Home Town keeps its trees, rocks and lamp posts where the big city had them; version 17: every map where they were before it grew
    // for its runway (CY.frame, a map with its own size). g.old: that map's grid; g.v16: Home Town just before version 17
    if (CY.frame) g.old = g.v16 = gridOld[CY.id] || (gridOld[CY.id] = buildGrid(CY.frame));
    if (CY.frame16) g.v16 = gridOld[CY.id + '16'] || (gridOld[CY.id + '16'] = buildGrid(CY.frame16));
    return (gridCache = g);
  }
  function buildGrid(CY) {
    var rects = [].concat(CY.road || [], CY.plots || [], CY.water || []);
    var x0 = 0, z0 = 0, x1 = numOr(CY.size && CY.size.w, 200), z1 = numOr(CY.size && CY.size.d, 200);
    rects.forEach(function (r) { x0 = Math.min(x0, Math.floor(numOr(r.x, 0))); z0 = Math.min(z0, Math.floor(numOr(r.z, 0))); x1 = Math.max(x1, Math.ceil(numOr(r.x, 0) + numOr(r.w, 0))); z1 = Math.max(z1, Math.ceil(numOr(r.z, 0) + numOr(r.d, 0))); });
    var M = 12, bx0 = x0, bz0 = z0, bx1 = x1, bz1 = z1; x0 -= M; z0 -= M; x1 += M; z1 += M;
    // sea that touches the city's edge goes on to the horizon (drawn) and fills the margin of the map
    var sea = (CY.water || []).map(function (r) {
      var a = numOr(r.x, 0), b = numOr(r.z, 0), c = a + numOr(r.w, 0), d = b + numOr(r.d, 0);
      return { x0: a, z0: b, x1: c, z1: d, ex0: a <= bx0 ? a - 900 : a, ez0: b <= bz0 ? b - 900 : b, ex1: c >= bx1 ? c + 900 : c, ez1: d >= bz1 ? d + 900 : d };
    });
    var W = x1 - x0, D = z1 - z0, kind = new Uint8Array(W * D), pidx = new Uint8Array(W * D), hgt = new Uint8Array(W * D);
    function fill(r, fn) {
      var ax = Math.max(x0, Math.round(numOr(r.x, 0))), az = Math.max(z0, Math.round(numOr(r.z, 0))), bx = Math.min(x1, Math.round(numOr(r.x, 0) + numOr(r.w, 0))), bz = Math.min(z1, Math.round(numOr(r.z, 0) + numOr(r.d, 0)));
      for (var z = az; z < bz; z++) for (var x = ax; x < bx; x++) fn((x - x0) + W * (z - z0), x, z);
    }
    sea.forEach(function (r) { fill({ x: r.ex0, z: r.ez0, w: r.ex1 - r.ex0, d: r.ez1 - r.ez0 }, function (i) { kind[i] = GK.WATER; }); });
    // islets: CITY.islet (land in the sea) is sand; else a sandy rim around plots that stand in the water
    // version 7: CITY.islets lists every islet (Kiz Kulesi's and Belém Tower's rock); CITY.islet alone is the older form
    var isl = Array.isArray(CY.islets) ? CY.islets : CY.islet && isFinite(CY.islet.x) ? [CY.islet] : null;
    if (isl) isl.forEach(function (r) { fill(r, function (i) { kind[i] = GK.SAND; }); });
    else (CY.plots || []).forEach(function (p) {
      if (!p.water) return;
      fill({ x: p.x - 3, z: p.z - 3, w: p.w + 6, d: p.d + 6 }, function (i, x, z) { if (kind[i] === GK.WATER) kind[i] = GK.SAND; });
    });
    // raised ground: core's CITY.hills ({x,z,w,d,y layers}, solid from the ground up) and each plot's own y; without hills, a stepped
    // mound of one-brick tiers under a raised plot
    if (Array.isArray(CY.hills)) {
      CY.hills.forEach(function (r) { var t = Math.max(0, Math.round(numOr(r.y, 0))); fill(r, function (i) { if (kind[i] !== GK.WATER) hgt[i] = Math.max(hgt[i], t); }); });
      (CY.plots || []).forEach(function (p) { var t = Math.max(0, Math.round(numOr(p.y, 0))); if (t) fill(p, function (i) { hgt[i] = Math.max(hgt[i], t); }); });
    }
    else (CY.plots || []).forEach(function (p) {
      var h = plotRaise(p); if (!h) return;
      var n = Math.ceil(h / 3);
      for (var k = 0; k < n; k++) {
        var top = Math.min(h, (k + 1) * 3), m = (n - 1 - k) * 3 + 2;
        fill({ x: p.x - m, z: p.z - m, w: p.w + 2 * m, d: p.d + 2 * m }, function (i) { if (kind[i] !== GK.WATER) hgt[i] = Math.max(hgt[i], top); });
      }
    });
    (CY.road || []).concat(CY.stubs || []).forEach(function (r) { fill(r, function (i) { kind[i] = r.pier ? GK.PIER : r.air === 'runway' || r.air === 'apron' ? GK.RUN : GK.ROAD; }); });   // stubs: a street going on past the map's edge (version 15)
    (CY.plots || []).forEach(function (p, n) { fill(p, function (i) { kind[i] = GK.PLOT; pidx[i] = n + 1; }); });
    // version 7: the city as it was before Belém Tower's rock, footbridge and path (rects marked added / was). The random trees, flowers,
    // shore rocks and far hills are placed from this older map, so they stay exactly where the owner knows them.
    var kind0 = kind, sea0 = sea, was = [].concat(CY.road || [], CY.plots || [], CY.islets || []).filter(function (r) { return r && r.added && (r.was === 'water' || r.was === 'grass'); });
    if (was.length) {
      kind0 = kind.slice();
      was.forEach(function (r) { fill(r, function (i) { kind0[i] = r.was === 'water' ? GK.WATER : GK.GRASS; }); });
      sea0 = sea.concat(was.filter(function (r) { return r.was === 'water'; }).map(function (r) { return { x0: r.x, z0: r.z, x1: r.x + r.w, z1: r.z + r.d, ex0: r.x, ez0: r.z, ex1: r.x + r.w, ez1: r.z + r.d }; }));
    }
    // kind0, sea0, hgt: the map the trees are chosen on; kind, hgt: the one the lamp posts are chosen on (both of g.old where a map has one)
    var out = { src: CY, sea: sea, x0: x0, z0: z0, x1: x1, z1: z1, W: W, D: D, kind: kind, pidx: pidx, hgt: hgt, kind0: kind0, sea0: sea0 };
    out.old = out.v16 = out; return out;
  }
  // what is at city stud (x, z): { kind, plot, top (layers of raised ground: the walker stands on it), drop (visual surface offset in cells) }
  function cityGround(x, z, city) {
    var g = cityGrid(city); if (!g) return { kind: 'grass', plot: null, top: 0, drop: 0 };
    var ix = Math.floor(x) - g.x0, iz = Math.floor(z) - g.z0;
    if (ix < 0 || iz < 0 || ix >= g.W || iz >= g.D) return { kind: 'grass', plot: null, top: 0, drop: -0.25 };
    var i = ix + g.W * iz, k = g.kind[i], CY = g.src;
    var name = ['grass', 'road', 'plot', 'water', 'sand', 'pier', 'runway'][k];
    return { kind: name, plot: g.pidx[i] ? CY.plots[g.pidx[i] - 1] : null, top: g.hgt[i], drop: (k === GK.GRASS && !g.hgt[i]) ? -0.25 : k === GK.SAND ? -0.13 : k === GK.WATER ? -0.3 : 0 };
  }

  // fast lookups for walking: layers of raised ground at a stud (0 = none), and whether the stud is open sea
  function cityTop(x, z, city) { var g = cityGrid(city); if (!g) return 0; var ix = Math.floor(x) - g.x0, iz = Math.floor(z) - g.z0; return ix < 0 || iz < 0 || ix >= g.W || iz >= g.D ? 0 : g.hgt[ix + g.W * iz]; }
  function cityWet(x, z, city) { var g = cityGrid(city); if (!g) return false; var ix = Math.floor(x) - g.x0, iz = Math.floor(z) - g.z0; return ix >= 0 && iz >= 0 && ix < g.W && iz < g.D && g.kind[ix + g.W * iz] === GK.WATER; }
  var cityTex = null;
  function cityTextures() {
    if (cityTex) return cityTex;
    cityTex = {
      grass: canvasTex(256, 256, drawGrass),
      // one stud of a green plate, repeated per stud
      stud: canvasTex(32, 32, function (cx, W) {
        cx.fillStyle = '#3e9a4f'; cx.fillRect(0, 0, W, W);
        cx.fillStyle = 'rgba(0,0,0,.16)'; cx.beginPath(); cx.arc(W / 2 + 1.5, W / 2 + 2, W * 0.31, 0, PI * 2); cx.fill();
        cx.fillStyle = '#4aa95c'; cx.beginPath(); cx.arc(W / 2, W / 2, W * 0.3, 0, PI * 2); cx.fill();
        cx.fillStyle = 'rgba(255,255,255,.22)'; cx.beginPath(); cx.arc(W / 2 - 2.5, W / 2 - 2.5, W * 0.12, 0, PI * 2); cx.fill();
      }),
      // paving: running-bond bricks, 1 x 2 studs, in sand and warm grey; 8 x 8 studs per tile
      road: canvasTex(256, 256, function (cx, W) {
        var r = seeded(23), u = W / 8, tones = ['#cdb894', '#c3ad88', '#d6c4a2', '#b9aa92', '#c9b28c', '#bfb29c'];
        cx.fillStyle = '#8e8170'; cx.fillRect(0, 0, W, W);
        for (var row = 0; row < 8; row++) for (var c = -1; c < 4; c++) {
          var x = (c * 2 + (row % 2)) * u, y = row * u;
          cx.fillStyle = tones[Math.floor(r() * tones.length)];
          cx.fillRect(x + 1.5, y + 1.5, 2 * u - 3, u - 3);
          cx.fillStyle = 'rgba(255,255,255,.12)'; cx.fillRect(x + 2, y + 2, 2 * u - 4, 2);
        }
      }),
      water: canvasTex(128, 128, function (cx, W) {
        cx.fillStyle = '#3d86b8'; cx.fillRect(0, 0, W, W);
        var r = seeded(31);
        for (var k = 0; k < 70; k++) {
          var x = r() * W, y = r() * W, l = 6 + r() * 16;
          cx.strokeStyle = r() < 0.5 ? 'rgba(255,255,255,.22)' : 'rgba(20,60,110,.25)'; cx.lineWidth = 1.5;
          cx.beginPath(); cx.moveTo(x, y); cx.quadraticCurveTo(x + l / 2, y - 2, x + l, y); cx.stroke();
          cx.beginPath(); cx.moveTo(x - W, y); cx.quadraticCurveTo(x - W + l / 2, y - 2, x - W + l, y); cx.stroke();
        }
      })
    };
    for (var k in cityTex) cityTex[k].userData = { shared: true };
    return cityTex;
  }
  // a flat textured quad list (top faces), uv in studs / tile
  function QuadBatch() { this.p = []; this.u = []; }
  QuadBatch.prototype.add = function (x0, z0, x1, z1, y, tile) {
    var t = tile || 1, P = this.p, U = this.u;
    P.push(x0, y, z0, x0, y, z1, x1, y, z1, x0, y, z0, x1, y, z1, x1, y, z0);
    U.push(x0 / t, -z0 / t, x0 / t, -z1 / t, x1 / t, -z1 / t, x0 / t, -z0 / t, x1 / t, -z1 / t, x1 / t, -z0 / t);
  };
  QuadBatch.prototype.geometry = function () {
    var g = new THREE.BufferGeometry(), n = this.p.length / 3, nor = new Float32Array(n * 3);
    for (var i = 0; i < n; i++) nor[i * 3 + 1] = 1;
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.p), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.u), 2));
    g.computeBoundingSphere();
    return g;
  };
  // runs of equal value along rows of the grid -> rectangles (merges rows with identical runs)
  function gridRects(g, test) {
    var out = [], open = {};
    for (var z = 0; z <= g.D; z++) {
      var runs = {}, x = 0;
      while (z < g.D && x < g.W) {
        var v = test(x + g.W * z, x, z);
        if (v === false || v === null || v === undefined) { x++; continue; }
        var x2 = x + 1; while (x2 < g.W && test(x2 + g.W * z, x2, z) === v) x2++;
        runs[x + ':' + x2 + ':' + v] = { x: x, x2: x2, v: v }; x = x2;
      }
      for (var key in open) if (!runs[key]) { var o = open[key]; out.push({ x0: o.x + g.x0, x1: o.x2 + g.x0, z0: o.z + g.z0, z1: z + g.z0, v: o.v }); delete open[key]; }
      for (key in runs) if (!open[key]) { open[key] = runs[key]; open[key].z = z; }
    }
    return out;
  }
  /* version 6: texts in the city follow the language (BF.i18n; film.html has none: English) */
  function TL(k, en) { return BF.i18n ? BF.i18n.t(k) : en; }
  function DL(o, f) { return o ? (BF.i18n ? BF.i18n.d(o, f) : o[f]) : ''; }
  function langNow() { return BF.i18n ? BF.i18n.lang() : 'en'; }
  function dispFont() { return BF.i18n ? BF.i18n.display() : "Fredoka, 'Trebuchet MS', sans-serif"; }
  function dispW(w) { return BF.i18n ? BF.i18n.displayWeight(w) : w; }
  function upperL(x) { return BF.i18n ? BF.i18n.upper(x) : String(x).toUpperCase(); }
  function signTexture(text) {
    var cv = document.createElement('canvas'); cv.width = 512; cv.height = 160;
    drawSign(cv, text);
    var t = new THREE.CanvasTexture(cv); t.anisotropy = 4;
    return t;
  }
  function drawSign(cv, text) {
    var g = cv.getContext('2d'), SF = dispW(600) + ' ', FF = 'px ' + dispFont();
    g.clearRect(0, 0, 512, 160);
    g.fillStyle = '#7a5232'; g.fillRect(0, 0, 512, 160);
    for (var i = 0; i < 4; i++) { g.fillStyle = i % 2 ? '#86603d' : '#6f4a2c'; g.fillRect(0, i * 40, 512, 38); }
    g.strokeStyle = '#4a2f1c'; g.lineWidth = 10; g.strokeRect(5, 5, 502, 150);
    g.fillStyle = '#fff6e0'; g.textAlign = 'center'; g.textBaseline = 'middle';
    var fs = 66; g.font = SF + fs + FF;
    while (fs > 26 && g.measureText(text).width > 470) { fs -= 4; g.font = SF + fs + FF; }
    var words = String(text);
    if (g.measureText(words).width > 470) {   // two lines
      var parts = words.split(' '), a = '', b = '';
      parts.forEach(function (w) { if (!b && g.measureText((a ? a + ' ' : '') + w).width < 470) a = (a ? a + ' ' : '') + w; else b = (b ? b + ' ' : '') + w; });
      g.fillText(a, 256, 52); g.fillText(b, 256, 112);
    } else g.fillText(words, 256, 84);
  }

  /* the picture for a real place's information: its photo when there is one, else the brick model */
  function infoPicture(b, canvas, img) {
    var g = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    g.fillStyle = '#dfe8f2'; g.fillRect(0, 0, W, H);
    if (img && img.width) {
      var k = Math.max(W / img.width, H / img.height), w = img.width * k, h2 = img.height * k;
      g.drawImage(img, (W - w) / 2, (H - h2) / 2, w, h2); return true;
    }
    try {
      var tmp = document.createElement('canvas'); tmp.width = W; tmp.height = H;
      var hnd = modelPicture(b.pieces, b.pieces.map(function () { return true; }));
      hnd.draw(tmp, PI * 0.25, 0.42, { whole: true }); hnd.dispose();
      g.drawImage(tmp, 0, 0);
    } catch (e) {}
    return false;
  }
  function infoBoardDraw(cv, b, img) {
    var g = cv.getContext('2d'), W = cv.width, H = cv.height, I = b.info, F = dispFont(), N = "Nunito, 'Segoe UI', sans-serif", FW = dispW(600) + ' ';
    g.fillStyle = '#fbf6e8'; g.fillRect(0, 0, W, H);
    g.strokeStyle = '#4a2f1c'; g.lineWidth = 14; g.strokeRect(7, 7, W - 14, H - 14);
    var pc = document.createElement('canvas'); pc.width = 430; pc.height = 520; infoPicture(b, pc, img);
    g.drawImage(pc, 40, 60); g.strokeStyle = '#1d2430'; g.lineWidth = 4; g.strokeRect(40, 60, 430, 520);
    // the text column is centred between the picture and the frame, and the title shrinks until it fits
    var cx = 742, cw = (b.board && b.board.textW) || 470;   // version 13: a board with long lines may keep them a little further from the post
    g.fillStyle = '#1d2430'; g.textBaseline = 'alphabetic'; g.textAlign = 'center';
    var ts = 78, tt = DL(I, 'title') || DL(b, 'name'); g.font = FW + ts + 'px ' + F;
    while (ts > 40 && g.measureText(tt).width > cw) { ts -= 2; g.font = FW + ts + 'px ' + F; }
    g.fillText(tt, cx, 140);
    // the subtitle shrinks too when it is wider than the column (version 7: "Torre de Belém · Lisbon, Portugal"); shorter ones are unchanged
    var sub = DL(I, 'subtitle') || '', ss = 30; g.font = '800 ' + ss + 'px ' + N;
    while (ss > 20 && g.measureText(sub).width > cw) { ss -= 1; g.font = '800 ' + ss + 'px ' + N; }
    g.fillStyle = '#b5372c'; g.fillText(sub, cx, 190);
    // the facts; when they would run into the button (a longer language), they are set a little smaller until they fit
    var facts = (DL(I, 'facts') || []).slice(0, 3);
    function factsAt(k, draw) {
      var y = 262;
      facts.forEach(function (f) {
        g.fillStyle = '#7a6f5d'; g.font = '800 ' + Math.round(24 * k) + 'px ' + N; if (draw) g.fillText(upperL(String(f[0])), cx, y);
        g.fillStyle = '#1d2430'; g.font = '700 ' + Math.round(28 * k) + 'px ' + N;
        var words = String(f[1]).split(' '), line = '', yy = y + 34 * k;
        words.forEach(function (w) { if (g.measureText(line + ' ' + w).width > cw && line) { if (draw) g.fillText(line, cx, yy); yy += 34 * k; line = w; } else line = line ? line + ' ' + w : w; });
        if (draw) g.fillText(line, cx, yy); y = yy + 54 * k;
      });
      return y - 54 * k;
    }
    var fk = 1; while (fk > 0.7 && factsAt(fk, false) > 516) fk -= 0.05;
    factsAt(fk, true);
    try { (window.__boardK = window.__boardK || {})[b.id + ':' + langNow()] = +fk.toFixed(2); } catch (e) {}   // test hook: the scale used
    var more = TL('board.more', 'E · Read more'); g.font = '800 26px ' + N;
    var bw = Math.max(196, Math.ceil(g.measureText(more).width) + 24);   // the English button keeps its width; a longer text widens it
    g.fillStyle = '#1d2430'; g.fillRect(cx - bw / 2, 536, bw, 50); g.fillStyle = '#fff'; g.textAlign = 'center'; g.fillText(more, cx, 570);
  }

  /* version 9: the lean. A building with `lean` ({ x, z, y (layers), dx, dz, deg }) is drawn in the city and in walk mode as a SHEAR of its
     whole plot: a point at height Y (model units, one per brick) moves by tan(deg) * (Y - y * LY) toward (dx, dz). Floors stay level, the
     foot stays on the plate, and walk.js moves the figure and the camera by the same map (leanShift). One matrix per plot: nothing is rebuilt. */
  function leanOf(b) {
    var L = b && b.lean; if (!L || !isFinite(+L.deg) || !+L.deg) return null;
    var n = Math.hypot(+L.dx || 0, +L.dz || 0) || 1, ly = LYv();
    return { t: Math.tan(+L.deg * PI / 180), dx: (+L.dx || 0) / n, dz: (+L.dz || 0) / n, y0: (+L.y || 0) * ly, x: +L.x || 0, z: +L.z || 0, deg: +L.deg };
  }
  function setLean(group, b) {
    var ln = leanOf(b); if (!ln) return;
    var o = group.position, a = ln.t * ln.dx, c = ln.t * ln.dz;
    group.matrixAutoUpdate = false;
    group.matrix.set(1, a, 0, o.x - a * ln.y0, 0, 1, 0, o.y, 0, c, 1, o.z - c * ln.y0, 0, 0, 0, 1);
    group.matrixWorldNeedsUpdate = true;
    group.userData.lean = { deg: ln.deg, t: ln.t, top: ln.t * (38 - ln.y0) };
  }
  /* version 13: the clock. A building with `clock` (Big Ben) shows the player's local time on its placed dials (core.clockDials), in the city
     only: those dials are built without their fixed hands (build's noHands) and every hand is one instance of one small mesh, turned about
     its dial's centre at most once a second. One draw call for all of them, nothing is rebuilt; no other set is touched. */
  var clockFixed = null;   // a fixed time { h, m, s } for tests and pictures, null: the real time
  function clockAt(h, m, s) { clockFixed = h === null || h === undefined ? null : { h: +h || 0, m: +m || 0, s: +s || 0 }; }
  function clockNow() { if (clockFixed) return clockFixed; var d = new Date(); return { h: d.getHours(), m: d.getMinutes(), s: d.getSeconds() }; }
  function makeHands(b, pieces, dials) {
    var ck = b.clock, n = dials.length * 2, geo = new THREE.BoxGeometry(1, 1, 1), c = new THREE.Vector3(), i;
    var mat = new THREE.MeshPhongMaterial({ color: DIAL.hand, shininess: 40, specular: 0x222222 });
    var mesh = new THREE.InstancedMesh(geo, mat, n), last = '', angles = null, mm = new THREE.Matrix4();
    // one sphere round all the dials, so the hands are left out when the clock is out of sight (r128 culls by the geometry's own sphere)
    var box = new THREE.Box3(), ly = LYv();
    dials.forEach(function (d) { box.expandByPoint(c.set(d.x, d.y * ly, d.z)); });
    geo.boundingSphere = box.getBoundingSphere(new THREE.Sphere()); geo.boundingSphere.radius += 3.5;
    mesh.name = 'clockHands'; mesh.castShadow = false; mesh.receiveShadow = false;
    var frames = dials.map(function (d) {   // the dial's own frame, and which of its two faces looks outward
      var o = orient(pieces[d.i]), e = o.m.elements;
      return { o: o, sd: e[8] * d.nx + e[10] * d.nz > 0 ? 1 : -1 };
    });
    function update() {
      var t = clockNow(), key = t.h + ':' + t.m + ':' + t.s; if (key === last) return false;
      last = key; angles = core().clockAngles(t.h, t.m, t.s);
      frames.forEach(function (f, k) {
        [['hour', DIAL.hourZ], ['minute', DIAL.minZ]].forEach(function (q, j) {
          var H = ck[q[0]], z = f.sd > 0 ? f.o.W - DIAL.in + q[1] : DIAL.in - q[1];
          mm.multiplyMatrices(f.o.m, handMatrix(f.o.L / 2, f.o.H / 2, z, f.sd, angles[q[0]], H.len, H.tail, H.w, 0.03));
          mesh.setMatrixAt(k * 2 + j, mm);
        });
      });
      mesh.instanceMatrix.needsUpdate = true; return true;
    }
    update();
    return { mesh: mesh, update: update, dispose: function () { geo.dispose(); mat.dispose(); if (mesh.dispose) mesh.dispose(); if (mesh.parent) mesh.parent.remove(mesh); },
      // for tests: the time shown, the angles, and per dial the way it faces and where the tip of each hand really is (city studs / units)
      info: function () {
        mesh.updateMatrixWorld(true); var out = [];
        dials.forEach(function (d, k) {
          function tip(j) { mesh.getMatrixAt(k * 2 + j, mm); var v = new THREE.Vector3(0, 0.5, 0).applyMatrix4(mm).applyMatrix4(mesh.matrixWorld); return [v.x, v.y, v.z]; }
          var v0 = new THREE.Vector3(d.x, d.y * ly, d.z).applyMatrix4(mesh.matrixWorld);
          out.push({ n: [d.nx, d.nz], centre: [v0.x, v0.y, v0.z], hour: tip(0), minute: tip(1) });
        });
        return { time: last, angles: angles, dials: out };
      } };
  }
  /* version 15: the picture of a map for its buttons: a small drawn flag (inline SVG, 36 x 24), a little house for Home Town */
  function mapIcon(id) {
    var star = ''; for (var i = 0; i < 10; i++) { var a = PI + i * PI / 5, r = i % 2 ? 0.95 : 2.5; star += (i ? 'L' : 'M') + (20.4 + Math.cos(a) * r).toFixed(2) + ' ' + (12 + Math.sin(a) * r).toFixed(2); }
    var F = {
      home: '<rect width="36" height="24" fill="#bfe0f5"/><rect y="18" width="36" height="6" fill="#5f9a46"/><path d="M8 11.5L18 4l10 7.5z" fill="#c8321f"/><rect x="10.5" y="11" width="15" height="9" fill="#f6ecd2"/><rect x="16" y="14" width="4" height="6" fill="#6b4528"/><rect x="12" y="13" width="2.6" height="2.6" fill="#2a66b8"/><rect x="21.6" y="13" width="2.6" height="2.6" fill="#2a66b8"/>',
      tr: '<rect width="36" height="24" fill="#e30a17"/><circle cx="13" cy="12" r="6" fill="#fff"/><circle cx="14.5" cy="12" r="4.8" fill="#e30a17"/><path d="' + star + 'z" fill="#fff"/>',
      pt: '<rect width="36" height="24" fill="#da291c"/><rect width="14.4" height="24" fill="#046a38"/><circle cx="14.4" cy="12" r="5" fill="#ffe900"/><path d="M11.4 9h6v3.6a3 3 0 0 1-6 0z" fill="#da291c"/><path d="M12.7 10.2h3.4v2.4a1.7 1.7 0 0 1-3.4 0z" fill="#fff"/>',
      nl: '<rect width="36" height="24" fill="#fff"/><rect width="36" height="8" fill="#ae1c28"/><rect y="16" width="36" height="8" fill="#21468b"/>',
      it: '<rect width="36" height="24" fill="#fff"/><rect width="12" height="24" fill="#008c45"/><rect x="24" width="12" height="24" fill="#cd212a"/>',
      en: '<rect width="36" height="24" fill="#fff"/><path d="M15.6 0h4.8v9.6H36v4.8H20.4V24h-4.8v-9.6H0V9.6h15.6z" fill="#ce1124"/>'
    };
    return '<svg class="mapicon" viewBox="0 0 36 24" aria-hidden="true" focusable="false">' + (F[id] || F.home) + '</svg>';
  }
  // the face of a way out of town: an arrow and a picture of the vehicle that goes there, no words
  function drawWay(cv, kind) {
    var g = cv.getContext('2d'), W = cv.width, H = cv.height, sea = kind === 'boat';
    g.clearRect(0, 0, W, H); g.fillStyle = sea ? '#1f5f9e' : '#23713a'; g.fillRect(0, 0, W, H);
    g.strokeStyle = '#fff'; g.lineWidth = 12; g.strokeRect(16, 16, W - 32, H - 32);
    g.fillStyle = '#fff';
    var ax = W * 0.8, ay = H / 2;   // the arrow points up: straight on
    g.beginPath(); g.moveTo(ax, 62); g.lineTo(ax + 62, 150); g.lineTo(ax + 24, 150); g.lineTo(ax + 24, H - 62); g.lineTo(ax - 24, H - 62); g.lineTo(ax - 24, 150); g.lineTo(ax - 62, 150); g.closePath(); g.fill();
    if (sea) {
      g.beginPath(); g.moveTo(50, ay + 26); g.lineTo(350, ay + 26); g.lineTo(306, ay + 92); g.lineTo(92, ay + 92); g.closePath(); g.fill();   // hull
      g.fillRect(118, ay - 34, 96, 52); g.fillRect(236, ay - 104, 10, 122);                                                                    // wheelhouse, mast
      g.beginPath(); g.moveTo(246, ay - 104); g.lineTo(312, ay - 78); g.lineTo(246, ay - 52); g.closePath(); g.fill();                         // flag
      g.fillStyle = '#1f5f9e'; g.fillRect(134, ay - 20, 26, 22); g.fillRect(172, ay - 20, 26, 22);
      g.strokeStyle = '#fff'; g.lineWidth = 9; g.beginPath(); for (var x = 46; x <= 356; x += 4) { var y = ay + 116 + Math.sin(x / 12) * 7; if (x === 46) g.moveTo(x, y); else g.lineTo(x, y); } g.stroke();
    } else {
      g.beginPath(); g.moveTo(52, ay + 62); g.lineTo(52, ay + 14); g.quadraticCurveTo(54, ay - 2, 78, ay - 6); g.lineTo(116, ay - 12); g.lineTo(152, ay - 66); g.lineTo(256, ay - 66); g.lineTo(298, ay - 10); g.lineTo(338, ay - 2); g.quadraticCurveTo(352, ay + 2, 352, ay + 20); g.lineTo(352, ay + 62); g.closePath(); g.fill();
      g.fillStyle = '#23713a'; g.beginPath(); g.moveTo(138, ay - 14); g.lineTo(162, ay - 50); g.lineTo(196, ay - 50); g.lineTo(196, ay - 14); g.closePath(); g.fill();
      g.beginPath(); g.moveTo(210, ay - 50); g.lineTo(246, ay - 50); g.lineTo(274, ay - 14); g.lineTo(210, ay - 14); g.closePath(); g.fill();
      [120, 284].forEach(function (cx) { g.fillStyle = '#23713a'; g.beginPath(); g.arc(cx, ay + 62, 42, 0, PI * 2); g.fill(); g.fillStyle = '#fff'; g.beginPath(); g.arc(cx, ay + 62, 30, 0, PI * 2); g.fill(); g.fillStyle = '#23713a'; g.beginPath(); g.arc(cx, ay + 62, 11, 0, PI * 2); g.fill(); });
    }
  }
  var planeTex = null;   // version 17: the plane's shadow on the ground, one texture for every map
  var foamTex = null;   // the wake's foam, one texture for every map built (version 15: it was made again with each city)
  function makeCity(state, opts) {
    opts = opts || {};
    var CY = cityDef(opts.city); if (!CY || typeof THREE === 'undefined') return null;   // version 15: opts.city, the map (its id); without it Home Town
    var t0 = (window.performance && performance.now()) || Date.now();
    var g = cityGrid(CY), m = mats(), tex = cityTextures(), ly = LYv(), rnd = seeded(91);
    var sh = opts.shadows !== undefined ? !!opts.shadows : quality().shadows;
    var root = new THREE.Group(); root.name = 'city';
    var own = [];   // geometries / materials to dispose
    function keep(o) { own.push(o); return o; }
    function cell(x, z) { var ix = x - g.x0, iz = z - g.z0; return ix < 0 || iz < 0 || ix >= g.W || iz >= g.D ? -1 : ix + g.W * iz; }
    function kindAt(x, z) { var i = cell(x, z); return i < 0 ? GK.GRASS : g.kind[i]; }
    function hAt(x, z) { var i = cell(x, z); return i < 0 ? 0 : g.hgt[i]; }
    var O = g.old;   // version 17: the map as it was when its trees were placed (its own size)
    function cellIn(q, x, z) { var ix = x - q.x0, iz = z - q.z0; return ix < 0 || iz < 0 || ix >= q.W || iz >= q.D ? -1 : ix + q.W * iz; }

    /* grass: one big plane under everything */
    var gw = g.W + 1800, gd = g.D + 1800, cx0 = (g.x0 + g.x1) / 2, cz0 = (g.z0 + g.z1) / 2;
    var grassMat = keep(new THREE.MeshLambertMaterial({ map: tex.grass })), gt = tex.grass;
    gt.repeat.set(1, 1);
    var gq = new QuadBatch(); gq.add(cx0 - gw / 2, cz0 - gd / 2, cx0 + gw / 2, cz0 + gd / 2, -0.25, 11.7);
    var grass = new THREE.Mesh(keep(gq.geometry()), grassMat); grass.receiveShadow = sh; grass.name = 'grass';
    root.add(grass);

    /* sea: flat quads a little above the grass plane, reaching to the horizon where a water rectangle touches the city's edge */
    var water = null;
    if (g.sea.length) {
      var wq = new QuadBatch();
      g.sea.forEach(function (r) { wq.add(r.ex0, r.ez0, r.ex1, r.ez1, -0.16, 16); });
      (CY.road || []).forEach(function (r) { if (r.pier) wq.add(r.x, r.z, r.x + r.w, r.z + r.d, -0.24, 16); });   // version 10: the sea runs on under a pier (version 16: a little lower, or it covers the deck in the small pictures from far away)
      var wmat = keep(new THREE.MeshPhongMaterial({ map: tex.water, color: 0xffffff, shininess: 30, specular: 0x223344, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
      water = new THREE.Mesh(keep(wq.geometry()), wmat); water.receiveShadow = sh; water.name = 'water';
      root.add(water);
    }

    /* static boxes (plate bodies, kerbs, hedges, mound tiers, trees, lamp posts, sign posts, shore rocks): one merged mesh */
    var deco = new Batch(), lampAt = [];   // version 10: small lamps at the pier's end and at the landing steps
    // roads: paving quads at the ground height of each cell (steps where a road climbs the mound)
    var rq = new QuadBatch();
    gridRects(g, function (i) { return g.kind[i] === GK.ROAD ? g.hgt[i] + 1 : null; }).forEach(function (r) {
      var y = (r.v - 1) * ly; rq.add(r.x0, r.z0, r.x1, r.z1, y + 0.02, 8);
      deco.add(chamferBox(r.x1 - r.x0, 0.25 + y, r.z1 - r.z0, 0.02), M(r.x0, -0.25, r.z0), '#8e8170');
    });
    // kerbs: where a road cell meets grass or sand or water, a stone edge on the road's border
    var kerbs = [];
    for (var z = g.z0; z < g.z1; z++) for (var x = g.x0; x < g.x1; x++) {
      if (kindAt(x, z) !== GK.ROAD) continue;
      var y0 = hAt(x, z);
      [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) {
        var k2 = kindAt(x + d[0], z + d[1]);
        if (k2 === GK.ROAD || k2 === GK.PLOT || k2 === GK.RUN || hAt(x + d[0], z + d[1]) > y0) return;
        kerbs.push([x, z, d[0], d[1], k2 === GK.WATER, y0]);
      });
    }
    // merge neighbouring kerb cells facing the same way into long stones (at most 8 studs)
    var kmap = {};
    kerbs.forEach(function (k) { kmap[k[0] + ',' + k[1] + ',' + k[2] + ',' + k[3]] = k; });
    kerbs.forEach(function (k) {
      var key = k[0] + ',' + k[1] + ',' + k[2] + ',' + k[3];
      if (!kmap[key]) return;
      var ax = k[2] === 0 ? 1 : 0, az = 1 - ax, n = 1;
      var prev = (k[0] - ax) + ',' + (k[1] - az) + ',' + k[2] + ',' + k[3];
      if (kmap[prev] && kmap[prev][4] === k[4] && kmap[prev][5] === k[5]) return;   // not the start of a run
      delete kmap[key];
      while (n < 8) { var nk = (k[0] + ax * n) + ',' + (k[1] + az * n) + ',' + k[2] + ',' + k[3], q = kmap[nk]; if (!q || q[4] !== k[4] || q[5] !== k[5]) break; delete kmap[nk]; n++; }
      var x = k[0], z = k[1], wet = k[4], yb = wet ? -0.45 : -0.25, yt = k[5] * ly + 0.12, t = 0.28;
      var bx = k[2] > 0 ? x + 1 - t : x, bz = k[3] > 0 ? z + 1 - t : z, w = k[2] ? t : n, d = k[3] ? t : n;
      deco.add(chamferBox(w, yt - yb, d, 0.03), M(bx, yb, bz), (x + z) % 3 ? '#a7a39b' : '#9a968d');
    });
    // leftovers (runs longer than 8 continue here)
    Object.keys(kmap).forEach(function (key) {
      var k = kmap[key], x = k[0], z = k[1], yb = k[4] ? -0.45 : -0.25, yt = k[5] * ly + 0.12, t = 0.28;
      deco.add(chamferBox(k[2] ? t : 1, yt - yb, k[3] ? t : 1, 0.03), M(k[2] > 0 ? x + 1 - t : x, yb, k[3] > 0 ? z + 1 - t : z), '#a7a39b');
    });
    // version 7: a footbridge (a road rectangle with bridge: true) gets a plank deck, posts and rails along both sides and stone piers
    (CY.road || []).forEach(function (r) {
      if (!r.bridge) return;
      var alongX = r.w >= r.d, len = alongX ? r.w : r.d, wid = alongX ? r.d : r.w, wood = '#7a5232', dark = '#5a3a24';
      for (var a2 = 0; a2 < len; a2 += 1) {   // planks across the deck
        var tone = a2 % 3 === 0 ? dark : a2 % 3 === 1 ? wood : '#6b4528';
        if (alongX) deco.add(chamferBox(0.92, 0.08, wid - 0.5, 0.02), M(r.x + a2 + 0.04, 0.0, r.z + 0.25), tone);
        else deco.add(chamferBox(wid - 0.5, 0.08, 0.92, 0.02), M(r.x + 0.25, 0.0, r.z + a2 + 0.04), tone);
      }
      [0, 1].forEach(function (sd) {   // posts and two rails on each side
        var e = sd ? wid - 0.22 : 0.02;
        for (var a3 = 0; a3 <= len; a3 += 2) {
          var px = alongX ? r.x + Math.min(a3, len - 0.2) : r.x + e, pz = alongX ? r.z + e : r.z + Math.min(a3, len - 0.2);
          deco.add(chamferBox(0.2, 1.35, 0.2, 0.03), M(px, 0.05, pz), dark);
        }
        [0.7, 1.3].forEach(function (hy) {
          if (alongX) deco.add(chamferBox(len, 0.1, 0.14, 0.02), M(r.x, hy, r.z + e + 0.03), wood);
          else deco.add(chamferBox(0.14, 0.1, len, 0.02), M(r.x + e + 0.03, hy, r.z), wood);
        });
      });
      for (var a4 = 3; a4 < len - 1; a4 += 5) {   // stone piers in the water
        if (alongX) deco.add(chamferBox(1.2, 1.2, wid + 0.4, 0.08), M(r.x + a4, -1.1, r.z - 0.2), '#9a968d');
        else deco.add(chamferBox(wid + 0.4, 1.2, 1.2, 0.08), M(r.x - 0.2, r.cars ? -1.24 : -1.1, r.z + a4), '#9a968d');   // under the deck of a road bridge
      }
    });
    // version 10: a pier (a road rect with pier: true): a plank deck on posts over the water, bollards along its edges, a lamp at its end
    (CY.road || []).forEach(function (r) {
      if (!r.pier) return;
      var alongX = r.w >= r.d, len = alongX ? r.w : r.d, wid = alongX ? r.d : r.w, wood = '#8a5f3a', dark = '#5a3a24', light = '#9c6d44';
      function at(a, c, w, h, d, y, col) { if (alongX) deco.add(chamferBox(w, h, d, 0.02), M(r.x + a, y, r.z + c), col); else deco.add(chamferBox(d, h, w, 0.02), M(r.x + c, y, r.z + a), col); }
      for (var a2 = 0; a2 < len; a2 += 1) at(a2 + 0.04, 0.05, 0.92, 0.12, wid - 0.1, -0.1, a2 % 3 === 0 ? dark : a2 % 3 === 1 ? wood : light);   // planks across
      at(0, 0.0, len, 0.1, 0.2, -0.24, dark); at(0, wid - 0.2, len, 0.1, 0.2, -0.24, dark);                                                 // stringers
      for (var a3 = 1; a3 < len; a3 += 4) { at(a3, -0.05, 0.36, 1.6, 0.36, -1.8, dark); at(a3, wid - 0.31, 0.36, 1.6, 0.36, -1.8, dark); }       // posts into the water
      for (var a5 = 3; a5 < len - 1; a5 += 6) { at(a5, 0.08, 0.34, 0.5, 0.34, 0.02, '#3a3d42'); at(a5, wid - 0.42, 0.34, 0.5, 0.34, 0.02, '#3a3d42'); }   // bollards
      at(len - 0.6, 0.12, 0.3, 0.75, wid - 0.24, 0.02, dark);                                                                               // a low beam across the end
      lampAt.push(alongX ? [r.x + len - 1.2, r.z + wid - 0.6] : [r.x + wid - 0.6, r.z + len - 1.2]);
    });
    // landing stages on an islet's shore (CITY.landings[].steps): a small wooden deck over the shore, reaching a little over the water,
    // with posts, two bollards at its outer edge and a short lamp (the same look as the boatyard's pier)
    (CY.landings || []).forEach(function (L) {
      var st = L.steps; if (!st) return;
      var out = { east: [1, 0], west: [-1, 0], south: [0, 1], north: [0, -1] }[st.side] || [1, 0], alongX = out[0] === 0, ov = 0.4;
      var x0 = st.x - (out[0] < 0 ? ov : 0), x1 = st.x + st.w + (out[0] > 0 ? ov : 0), z0 = st.z - (out[1] < 0 ? ov : 0), z1 = st.z + st.d + (out[1] > 0 ? ov : 0);
      var wood = '#8a5f3a', dark = '#5a3a24', light = '#9c6d44', n = alongX ? Math.round(x1 - x0) : Math.round(z1 - z0), k;
      deco.add(chamferBox(x1 - x0, 0.5, z1 - z0, 0.04), M(x0, -0.52, z0), '#8f897c');                    // a stone footing under the deck
      for (k = 0; k < n; k++) {                                                                          // planks across the stage
        var tone = k % 3 === 0 ? dark : k % 3 === 1 ? wood : light;
        if (alongX) deco.add(chamferBox(0.92, 0.12, z1 - z0 - 0.08, 0.02), M(x0 + k + 0.04, -0.05, z0 + 0.04), tone);
        else deco.add(chamferBox(x1 - x0 - 0.08, 0.12, 0.92, 0.02), M(x0 + 0.04, -0.05, z0 + k + 0.04), tone);
      }
      var ox = out[0] > 0 ? x1 - 0.42 : out[0] < 0 ? x0 + 0.08 : null, oz = out[1] > 0 ? z1 - 0.42 : out[1] < 0 ? z0 + 0.08 : null;
      var ends = alongX ? [[x0 + 0.3, oz], [x1 - 0.64, oz]] : [[ox, z0 + 0.3], [ox, z1 - 0.64]];
      ends.forEach(function (q) {
        deco.add(chamferBox(0.34, 1.6, 0.34, 0.03), M(q[0], -1.5, q[1]), dark);                          // posts into the water
        deco.add(chamferBox(0.34, 0.5, 0.34, 0.05), M(q[0], 0.07, q[1]), '#3a3d42');                     // bollards
        deco.add(chamferBox(0.42, 0.1, 0.42, 0.03), M(q[0] - 0.04, 0.55, q[1] - 0.04), '#3a3d42');
      });
      lampAt.push(alongX ? [x0 + (x1 - x0) / 2, out[1] > 0 ? z0 + 0.6 : z1 - 0.6] : [out[0] > 0 ? x0 + 0.6 : x1 - 0.6, z0 + (z1 - z0) / 2]);
    });
    // the mound: tiers of stone with a grassy top
    gridRects(g, function (i) { return g.hgt[i] && g.kind[i] !== GK.ROAD && g.kind[i] !== GK.PLOT ? g.hgt[i] : null; }).forEach(function (r) {
      var top = r.v * ly;
      deco.add(chamferBox(r.x1 - r.x0, top + 0.25 - 0.12, r.z1 - r.z0, 0.05), M(r.x0, -0.25, r.z0), '#9b9a92');
      deco.add(chamferBox(r.x1 - r.x0, 0.14, r.z1 - r.z0, 0.04), M(r.x0, top - 0.14, r.z0), '#5f9a46');
    });
    // sandy islet rims and rocks along every shore
    gridRects(g, function (i) { return g.kind[i] === GK.SAND ? 1 : null; }).forEach(function (r) {
      deco.add(chamferBox(r.x1 - r.x0, 0.3, r.z1 - r.z0, 0.05), M(r.x0, -0.42, r.z0), '#dcc79a');
    });
    // rocks: chosen on the older map (same random numbers, same rocks), drawn only where the ground is still open shore; then the new
    // shores (round Belém Tower's rock and beside the footbridge) get rocks of their own from a second random stream
    function kindAt0(x, z) { var i = cellIn(O, x, z); return i < 0 ? GK.GRASS : O.kind0[i]; }
    function shore(kf, x, z) { var k0 = kf(x, z); if (k0 === GK.WATER || k0 === GK.ROAD || k0 === GK.PIER) return 0; return kf(x + 1, z) === GK.WATER || kf(x - 1, z) === GK.WATER || kf(x, z + 1) === GK.WATER || kf(x, z - 1) === GK.WATER ? (k0 === GK.SAND ? 2 : 1) : 0; }
    function rock(rn, x, z) { var rs = 0.5 + rn() * 0.9, ry = rn() * PI, rc = rn() < 0.5 ? '#9a9c9e' : '#868a8c'; return function () { deco.add(chamferBox(rs * 1.5, rs * 0.8, rs * 1.2, 0.15 * rs), M(x + 0.5, -0.5, z + 0.5, 1, 1, 1, 0, ry, 0), rc); }; }
    var rnd7 = seeded(917);
    function onStage(x, z) { return (CY.landings || []).some(function (L) { var r = L.steps; return r && x >= r.x - 2 && x < r.x + r.w + 2 && z >= r.z - 2 && z < r.z + r.d + 2; }); }
    for (z = g.z0; z < g.z1; z++) for (x = g.x0; x < g.x1; x++) {
      var s0 = cellIn(O, x, z) < 0 ? 0 : shore(kindAt0, x, z), s1 = shore(kindAt, x, z);
      if (s0 && rnd() <= (s0 === 2 ? 0.35 : 0.55)) { var dr = rock(rnd, x, z); if (s1 && kindAt(x, z) !== GK.PLOT && !onStage(x, z)) dr(); }   // version 10: none on the boatyard's plate or a landing
      else if (s1 && !s0 && rnd7() <= (s1 === 2 ? 0.35 : 0.55)) { var dr7 = rock(rnd7, x, z); if (!onStage(x, z)) dr7(); }
    }
    // version 17: the runway and its apron: smooth grey paving a hair above the grass, white edge lines, a dashed middle line, stripes at both
    // ends, and on the apron a yellow line from the parking cross to the runway
    if (CY.air) (function (A) {
      var R = A.runway, P = A.apron, zc = R.z + R.d / 2, x, k, white = '#f3f1e8', yel = '#f2c230';
      function flat(x0, z0, w, d, y, col) { deco.add(chamferBox(w, 0.03, d, 0.01), M(x0, y - 0.03, z0), col); }
      function slab(r, tone) { for (var a = 0; a < r.w; a += 8) deco.add(chamferBox(Math.min(8, r.w - a), 0.27, r.d, 0.02), M(r.x + a, -0.25, r.z), tone[(a / 8) % 2]); }
      slab(P, ['#8b9093', '#858a8d']); slab(R, ['#5c6168', '#595e65']);
      [R.z + 0.5, R.z + R.d - 0.9].forEach(function (z) { for (x = R.x; x < R.x + R.w; x += 8) flat(x, z, Math.min(8, R.x + R.w - x), 0.4, 0.05, white); });
      for (x = R.x + 12; x < R.x + R.w - 12; x += 8) flat(x, zc - 0.25, 4, 0.5, 0.05, white);
      [R.x + 1.5, R.x + R.w - 7.5].forEach(function (x0) { for (k = 0; k < 6; k++) flat(x0, R.z + 1.65 + k * 1.55, 6, 0.9, 0.05, white); });
      flat(P.x + 2, zc - 0.2, P.w - 2, 0.4, 0.05, yel); flat(A.park.x - 0.2, zc - 4, 0.4, 8, 0.05, yel);
      for (x = P.x; x < P.x + P.w; x += 8) [P.z, P.z + P.d - 0.4].forEach(function (z) { flat(x, z, 8, 0.4, 0.05, white); });
      flat(P.x, P.z, 0.4, P.d, 0.05, white);
      [R.z - 0.7, R.z + R.d + 0.2].forEach(function (z) { for (x = R.x + 4; x < R.x + R.w; x += 16) { deco.add(chamferBox(0.5, 0.3, 0.5, 0.05), M(x, -0.25, z), '#3a3d42'); deco.add(chamferBox(0.34, 0.22, 0.34, 0.08), M(x + 0.08, 0.04, z + 0.08), '#ffe9a8'); } });   // small lamps along the edges
    })(CY.air);
    // plots: plate bodies (their tops are a stud texture), hedges on the sides and back
    var pq = new QuadBatch(), hedge = [];
    CY.plots.forEach(function (p, n) {
      var h = plotRaise(p) * ly, x0 = numOr(p.x, 0), z0 = numOr(p.z, 0), w = numOr(p.w, 48), d = numOr(p.d, 48);
      deco.add(chamferBox(w, 0.25 + h, d, 0.06), M(x0, -0.25, z0), '#3e9a4f');
      pq.add(x0, z0, x0 + w, z0 + d, h + 0.003, 1);
      if (p.water) return;
      // hedge segments just outside the west, east and north edges, with gaps (never across a road)
      function seg(ax, az, bx, bz) {
        var len = Math.max(bx - ax, bz - az), alongX = bx - ax > bz - az;
        for (var s0 = 0; s0 < len; s0 += 10) {
          var s1 = Math.min(len, s0 + 8), ok = true, c;
          for (c = s0; c < s1; c++) { var cxk = alongX ? ax + c : ax, czk = alongX ? az : az + c; if (kindAt(Math.floor(cxk), Math.floor(czk)) !== GK.GRASS || hAt(Math.floor(cxk), Math.floor(czk)) !== hAt(Math.floor(x0), Math.floor(z0))) { ok = false; break; } }
          if (ok) hedge.push(alongX ? [ax + s0, az, s1 - s0, 1] : [ax, az + s0, 1, s1 - s0]);
        }
      }
      seg(x0 - 1, z0 - 1, x0 + w + 1, z0 - 1); seg(x0 - 1, z0, x0 - 1, z0 + d); seg(x0 + w, z0, x0 + w, z0 + d);
    });
    (CY.benches || []).forEach(function (b) {   // version 15: a wooden bench beside a street, in the style of those on Galata Kulesi's square, with a back
      var back = b.yaw ? b.z + b.d - 0.3 : b.z;
      [b.x + 0.2, b.x + b.w - 0.7].forEach(function (x) { deco.add(chamferBox(0.5, 1.15, b.d - 0.2, 0.05), M(x, -0.25, b.z + 0.1), '#4a2f1c'); deco.add(chamferBox(0.4, 1.3, 0.3, 0.04), M(x + 0.05, 0.9, back), '#4a2f1c'); });
      deco.add(chamferBox(b.w, 0.28, b.d, 0.05), M(b.x, 0.9, b.z), '#7a5232');
      deco.add(chamferBox(b.w, 0.7, 0.24, 0.05), M(b.x, 1.6, back + 0.03), '#7a5232');
    });
    if (CY.lawn) {   // version 15: the reserved lawn: mown grass inside a flat stone edge, a low post at each corner
      var LW = CY.lawn, ex = LW.x + LW.w, ez = LW.z + LW.d, li2;
      for (li2 = 0; li2 < LW.w; li2 += 8) deco.add(chamferBox(8, 0.12, LW.d, 0.01), M(LW.x + li2, -0.33, LW.z), li2 % 16 ? '#79b257' : '#6ea64c');
      for (li2 = 0; li2 < LW.w; li2 += 8) [LW.z - 1, ez].forEach(function (z) { deco.add(chamferBox(Math.min(8, LW.w - li2) - 0.06, 0.22, 1, 0.04), M(LW.x + li2, -0.3, z), li2 % 16 ? '#c9c2b2' : '#bbb4a4'); });
      for (li2 = 0; li2 < LW.d; li2 += 8) [LW.x - 1, ex].forEach(function (x) { deco.add(chamferBox(1, 0.22, Math.min(8, LW.d - li2) - 0.06, 0.04), M(x, -0.3, LW.z + li2), li2 % 16 ? '#c9c2b2' : '#bbb4a4'); });
      [[LW.x - 1, LW.z - 1], [ex, LW.z - 1], [LW.x - 1, ez], [ex, ez]].forEach(function (q) { deco.add(chamferBox(1, 1.1, 1, 0.08), M(q[0], -0.3, q[1]), '#a7a39b'); });
    }
    hedge.forEach(function (hd) {
      var hy = hAt(Math.floor(hd[0]), Math.floor(hd[1])) * ly;
      deco.add(chamferBox(hd[2] - 0.1, 0.75, hd[3] - 0.1, 0.18), M(hd[0] + 0.05, hy - 0.25, hd[1] + 0.05), '#3d7f3a');
      deco.add(chamferBox(hd[2] - 0.3, 0.18, hd[3] - 0.3, 0.06), M(hd[0] + 0.15, hy + 0.48, hd[1] + 0.15), '#4c9447');
    });
    // trees and bushes on open grass, away from roads, plots, water and the mound
    // (version 7: decided on the older map so every tree and flower stays where it was; one that the new path would cover is left out)
    function inSea(x, z, m, sea) { sea = sea || O.sea0; for (var i = 0; i < sea.length; i++) { var r = sea[i]; if (x > r.ex0 - m && x < r.ex1 + m && z > r.ez0 - m && z < r.ez1 + m) return true; } return false; }
    function clear(x, z, r, now) {
      var q = now === true ? g : now || O, kd = now ? q.kind : O.kind0, hg = q.hgt;   // now: true, or another grid (version 17)
      if (inSea(x, z, r + 1, now ? q.sea : O.sea0)) return false;
      for (var dz = -r; dz <= r; dz += 2) for (var dx = -r; dx <= r; dx += 2) { var i = cellIn(q, Math.floor(x + dx), Math.floor(z + dz)); if (i >= 0 && (kd[i] !== GK.GRASS || hg[i])) return false; }
      return true;
    }
    function boardNear(x, z, r) { return (cityBoards || []).some(function (q) { return Math.hypot(q.x - x, q.z - z) < r; }); }
    // version 15: nothing grows near a board, the gate, the signs of the ways out, or on Home Town's lawn
    var cityBoards = (CY.plots || []).map(function (p) { var b = buildingFor(p.set); return b && b.board && b.board.city ? { x: b.board.x, z: b.board.z } : null; }).filter(function (q) { return q; });
    if (CY.gate) cityBoards.push({ x: CY.gate.x, z: CY.gate.z - CY.gate.w / 2 }, { x: CY.gate.x, z: CY.gate.z + CY.gate.w / 2 });
    if (CY.exits && CY.exits.car && CY.exits.car.sign) cityBoards.push(CY.exits.car.sign);
    (CY.benches || []).forEach(function (b) { cityBoards.push({ x: b.x + 2, z: b.z + 0.8 }); });
    function onLawn(x, z, m) { return [CY.lawn, CY.bare].some(function (r) { return !!r && x > r.x - m && x < r.x + r.w + m && z > r.z - m && z < r.z + r.d + m; }); }
    function free(x, z, r, br, was) { return clear(x, z, r, was || true) && !boardNear(x, z, br) && !onLawn(x, z, r) && (!!was || !(CY.air && CY.air.clear.some(function (q) { return x > q.x && x < q.x + q.w && z > q.z && z < q.z + q.d; }))); }   // version 17: none round a runway
    var greens = ['#2f7a3a', '#3b8b43', '#2a6b35', '#4a9a48'], trees = 0, tries = 0, treeLog = [];
    var area = (O.W + 60) * (O.D + 60), want = Math.round(area / 1800);
    while (trees < want && tries++ < want * 30) {
      var tx = O.x0 - 30 + rnd() * (O.W + 60), tz = O.z0 - 30 + rnd() * (O.D + 60);
      if (!clear(tx, tz, 4)) continue;
      trees++;
      var s2 = 0.8 + rnd() * 0.6, gr = greens[trees % 4], pine = rnd() < 0.45;
      treeLog.push({ x: tx, z: tz, s: s2, pine: pine, shown: free(tx, tz, 3, 5), was: free(tx, tz, 3, 5, g.v16) });   // version 11: pine (the car keeps clear of its wider skirt)   // version 9: test hook (where every tree stands)
      if (!free(tx, tz, 3, 5)) continue;
      drawTree(tx, tz, s2, gr, pine);
    }
    function drawTree(tx, tz, s2, gr, pine) {
      deco.add(chamferBox(1, 3 * s2, 1, 0.06), M(tx - 0.5, -0.25, tz - 0.5), '#6b4528');
      if (pine) { for (var l2 = 0; l2 < 3; l2++) deco.add(coneY(8), M(tx, -0.25 + (2.6 + l2 * 1.6) * s2, tz, (2.4 - l2 * 0.6) * s2, 2.6 * s2, (2.4 - l2 * 0.6) * s2), gr); }
      else {
        deco.add(chamferBox(4 * s2, 2.2 * s2, 4 * s2, 0.3), M(tx - 2 * s2, -0.25 + 2.6 * s2, tz - 2 * s2), gr);
        deco.add(chamferBox(3 * s2, 1.6 * s2, 3 * s2, 0.25), M(tx - 1.5 * s2, -0.25 + 4.7 * s2, tz - 1.5 * s2), lighten(gr, 0.1));
        deco.add(chamferBox(2 * s2, 1 * s2, 2 * s2, 0.2), M(tx - 1 * s2, -0.25 + 6.2 * s2, tz - 1 * s2), lighten(gr, 0.18));
      }
    }
    // version 15: the ground of the sets that left Home Town is grass now: a few trees of their own there (a second random stream)
    if (CY.before) {
      var rnd15 = seeded(1505);
      CY.before.plots.forEach(function (p) {
        if (!p.set || p.water || CY.plots.indexOf(p) >= 0) return;
        for (var n = 0, k = 0, many = Math.max(2, Math.round(p.w * p.d / 420)); n < many && k < 200; k++) {
          var x = p.x + 3 + rnd15() * (p.w - 6), z = p.z + 3 + rnd15() * (p.d - 6), s = 0.8 + rnd15() * 0.5, pn = rnd15() < 0.45;
          if (!free(x, z, 4, 6, g.v16) || treeLog.some(function (t) { return t.was && Math.hypot(t.x - x, t.z - z) < 8; })) continue;
          n++; var now17 = free(x, z, 4, 6); if (now17) { trees++; drawTree(x, z, s, greens[(n + k) % 4], pn); }   // version 17: not on the hangar's plot
          treeLog.push({ x: x, z: z, s: s, pine: pn, shown: now17, was: true, added: 15 });
        }
      });
    }
    var flowers = ['#f2c230', '#ffffff', '#e8607a', '#b07ad8'];
    for (var fi = 0, ft = 0; fi < want * 1.5 && ft < want * 20; ft++) {
      var fx = O.x0 - 10 + rnd() * (O.W + 20), fz = O.z0 - 10 + rnd() * (O.D + 20);
      if (!clear(fx, fz, 1)) continue; fi++;
      var show = clear(fx, fz, 1, true) && !boardNear(fx, fz, 2);
      if (rnd() < 0.55) { var bsx = 0.5 + rnd() * 0.6, bsy = 0.35 + rnd() * 0.3, bsz = 0.5 + rnd() * 0.6; if (show) deco.add(sphere(6, 4), M(fx, -0.25, fz, bsx, bsy, bsz), greens[fi % 4]); }
      else if (show) { deco.add(cylY(5), M(fx, -0.05, fz, 0.04, 0.45, 0.04), '#3b8b43'); deco.add(sphere(5, 4), M(fx, 0.2, fz, 0.14, 0.1, 0.14), flowers[fi % 4]); }
    }
    // low hills far away (in the fog)
    var hillB = new Batch();
    for (var hi = 0; hi < 16; hi++) {
      var ha = hi / 16 * PI * 2 + rnd() * 0.3, hr = Math.max(O.W, O.D) / 2 + 150 + rnd() * 60, hx = (O.x0 + O.x1) / 2 + Math.cos(ha) * hr, hz = (O.z0 + O.z1) / 2 + Math.sin(ha) * hr;
      var wet3 = inSea(hx, hz, 70);
      if (wet3) continue;
      var hw = 50 + rnd() * 30, hh = 14 + rnd() * 16, hd = 50 + rnd() * 30, RG = CY.exits && CY.exits.plane && CY.exits.plane.ring;
      // version 17: a hill that would reach over the border in the air stands a little further out
      if (RG) for (var ho = 0; ho < 40 && Math.hypot(Math.max(RG.x0 - hx, 0, hx - RG.x1), Math.max(RG.z0 - hz, 0, hz - RG.z1)) < Math.max(hw, hd) + 6; ho++) { hx += Math.cos(ha) * 4; hz += Math.sin(ha) * 4; }
      hillB.add(sphere(14, 8), M(hx, -6, hz, hw, hh, hd), hi % 2 ? '#5e9a4a' : '#6aa452');
    }
    // lamp posts along the longest road, both sides, on grass
    var lamps = [];
    function kindL(x, z) { var i = cellIn(O, x, z); return i < 0 ? GK.GRASS : O.kind[i]; }
    function hL(x, z) { var i = cellIn(O, x, z); return i < 0 ? 0 : O.hgt[i]; }
    (CY.road || []).filter(function (r) { return !r.air && Math.max(r.w, r.d) >= 60; }).forEach(function (main) {
      var alongX = main.w >= main.d, len = alongX ? main.w : main.d, step = 30;
      for (var li = 0, side = 0; li * step + 12 < len; li++, side ^= 1) {
        var a = (alongX ? main.x : main.z) + 12 + li * step, lx, lz;
        if (alongX) { lx = a; lz = side ? main.z + main.d + 1.2 : main.z - 1.2; } else { lz = a; lx = side ? main.x + main.w + 1.2 : main.x - 1.2; }
        var k3 = kindL(Math.floor(lx), Math.floor(lz));
        if (k3 !== GK.GRASS) { if (alongX) lz = side ? main.z - 1.2 : main.z + main.d + 1.2; else lx = side ? main.x - 1.2 : main.x + main.w + 1.2; k3 = kindL(Math.floor(lx), Math.floor(lz)); }
        if (k3 !== GK.GRASS || hL(Math.floor(lx), Math.floor(lz)) || kindAt(Math.floor(lx), Math.floor(lz)) !== GK.GRASS) continue;
        if (lamps.some(function (q) { return Math.hypot(q.x - lx, q.z - lz) < 12; })) continue;
        var ph = 5.2;
        deco.add(chamferBox(0.8, 0.4, 0.8, 0.06), M(lx - 0.4, -0.25, lz - 0.4), '#3a3d42');
        deco.add(cylY(8), M(lx, ph / 2, lz, 0.13, ph, 0.13), '#3a3d42');
        deco.add(frustY(8, 0.5), M(lx, ph + 0.9, lz, 0.42, 0.22, 0.42), '#3a3d42');
        deco.add(chamferBox(0.6, 0.12, 0.6, 0.03), M(lx - 0.3, ph, lz - 0.3), '#3a3d42');
        lamps.push(new THREE.Vector3(lx, ph + 0.45, lz));
      }
    });
    lampAt.forEach(function (q) {   // version 10: a short lamp post at a pier or a landing (it glows at night like the street lamps)
      var lx = q[0], lz = q[1], ph = 3.2;
      deco.add(chamferBox(0.5, 0.25, 0.5, 0.04), M(lx - 0.25, -0.02, lz - 0.25), '#3a3d42');
      deco.add(cylY(8), M(lx, ph / 2, lz, 0.09, ph, 0.09), '#3a3d42');
      deco.add(frustY(8, 0.5), M(lx, ph + 0.75, lz, 0.32, 0.18, 0.32), '#3a3d42');
      deco.add(chamferBox(0.46, 0.1, 0.46, 0.03), M(lx - 0.23, ph, lz - 0.23), '#3a3d42');
      lamps.push(new THREE.Vector3(lx, ph + 0.4, lz));
    });
    var hills = new THREE.Mesh(keep(hillB.geometry()), m.plastic); hills.name = 'hills'; root.add(hills);
    var decoMesh = new THREE.Mesh(keep(deco.geometry()), m.plastic); decoMesh.castShadow = sh; decoMesh.receiveShadow = sh; decoMesh.name = 'cityDeco';
    root.add(decoMesh);
    var roadMesh = new THREE.Mesh(keep(rq.geometry()), keep(new THREE.MeshPhongMaterial({ map: tex.road, shininess: 12, specular: 0x111111 }))); roadMesh.receiveShadow = sh; roadMesh.name = 'roads';
    root.add(roadMesh);
    var plateTop = new THREE.Mesh(keep(pq.geometry()), keep(new THREE.MeshPhongMaterial({ map: tex.stud, shininess: 40, specular: 0x222222 }))); plateTop.receiveShadow = sh; plateTop.name = 'plateTops';
    root.add(plateTop);
    // lamp glass (glows at night) and halos
    var lampGlass = null, lampHalo = null;
    if (lamps.length) {
      var lb = new Batch(); lamps.forEach(function (p) { lb.add(chamferBox(0.5, 0.75, 0.5, 0.05), M(p.x - 0.25, p.y - 0.33, p.z - 0.25), '#ffe9a8'); });
      var glassMat = keep(new THREE.MeshBasicMaterial({ vertexColors: true }));
      lampGlass = new THREE.Mesh(keep(lb.geometry()), glassMat); root.add(lampGlass);
      var hg = new THREE.BufferGeometry(), ha2 = new Float32Array(lamps.length * 3);
      lamps.forEach(function (p, i) { ha2[i * 3] = p.x; ha2[i * 3 + 1] = p.y; ha2[i * 3 + 2] = p.z; });
      hg.setAttribute('position', new THREE.BufferAttribute(ha2, 3));
      lampHalo = new THREE.Points(keep(hg), keep(new THREE.PointsMaterial({ map: mats().halo.map, color: 0xffe0a0, size: 5, sizeAttenuation: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false })));
      lampHalo.frustumCulled = false; lampHalo.visible = false; root.add(lampHalo);
    }
    // a small pool of point lights, moved to the torches and lamps nearest the walker (a fixed count keeps the shaders unchanged)
    var pool = [];
    if (opts.lights !== false) for (var pi = 0; pi < 4; pi++) { var PL = new THREE.PointLight(0xffb060, 0, 14, 1.6); root.add(PL); pool.push(PL); }

    /* per plot: bricks, plate stud cover, sign */
    var plots = {}, signs = new THREE.Group(); signs.name = 'signs'; root.add(signs);
    var boards = [], gone = false;
    var lastFocus = null;
    var extraSigns = [];
    /* version 15: the ways between the maps: a country's arrival gate (an arch over the street with the country's name), Home Town's highway
       exit (a big sign, arrows on the street) and sea exit (two buoys and a floating sign), and the stone edge of the reserved lawn */
    function paintedSign(w, h, draw, both) {
      var grp = new THREE.Group(), cv = document.createElement('canvas'); cv.width = 512; cv.height = Math.round(512 * h / w);
      var tx = new THREE.CanvasTexture(cv); tx.anisotropy = 4;
      var mt = new THREE.MeshLambertMaterial({ map: tx, emissive: 0xffffff, emissiveMap: tx, emissiveIntensity: 0.28 });
      var redraw = function () { draw(cv); tx.needsUpdate = true; }; redraw();
      var f = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mt); f.position.z = 0.17; grp.add(f);
      if (both) { var f2 = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mt); f2.position.z = -0.17; f2.rotation.y = PI; grp.add(f2); }
      grp.userData.tex = tx; grp.userData.redraw = redraw;
      signs.add(grp); extraSigns.push(grp); return grp;
    }
    function solidPart(grp, bt) { var o = new THREE.Mesh(bt.geometry(), m.plastic); o.castShadow = sh; o.receiveShadow = sh; grp.add(o); }
    function makeWays() {
      var bt = null;
      if (CY.gate) {   // the arch: two brick posts beside the street and a beam with the country's name on both sides
        var G = CY.gate, hw = G.w / 2 + 1.4, gr = paintedSign(8, 1.9, function (cv) {
          var c = cv.getContext('2d'), W = cv.width, H = cv.height, fs = 78, name = DL(CY, 'name');
          c.fillStyle = '#2a66b8'; c.fillRect(0, 0, W, H); c.strokeStyle = '#fff6e0'; c.lineWidth = 7; c.strokeRect(9, 9, W - 18, H - 18);
          c.fillStyle = '#fff6e0'; c.textAlign = 'center'; c.textBaseline = 'middle';
          c.font = dispW(600) + ' ' + fs + 'px ' + dispFont(); while (fs > 30 && c.measureText(name).width > W - 60) { fs -= 4; c.font = dispW(600) + ' ' + fs + 'px ' + dispFont(); }
          c.fillText(name, W / 2, H / 2 + 4);
        }, true);
        bt = new Batch();
        [-1, 1].forEach(function (sd) {
          bt.add(chamferBox(2, 0.7, 2, 0.06), M(sd * hw - 1, -7.45, -1), '#8f897c');
          for (var k = 0; k < 6; k++) bt.add(chamferBox(1.5, 1, 1.5, 0.06), M(sd * hw - 0.75, -6.75 + k, -0.75), k % 2 ? '#d8c39a' : '#c8b283');
          bt.add(chamferBox(2, 0.4, 2, 0.06), M(sd * hw - 1, -0.75 + 0, -1), '#8f897c');
        });
        bt.add(chamferBox(2 * hw + 2.4, 0.35, 1.2, 0.06), M(-hw - 1.2, -1.32, -0.6), '#a7a39b');
        bt.add(chamferBox(8.5, 2.2, 0.3, 0.05), M(-4.25, -1.1, -0.15), '#1d3f73');
        bt.add(chamferBox(9.2, 0.35, 1, 0.06), M(-4.6, 1.1, -0.5), '#c8321f');
        solidPart(gr, bt); gr.position.set(G.x, 7.2, G.z); gr.rotation.y = PI / 2; gr.name = 'gate';
      }
      if (CY.exits && CY.exits.car) {
        var E = CY.exits.car, cs = E.sign ? paintedSign(8, 4.6, function (cv) { drawWay(cv, 'car'); }) : null;   // version 16: a country's way out is its gate: no sign, only the marks on the street
        if (cs) { bt = new Batch(); bt.add(chamferBox(8.4, 5, 0.3, 0.05), M(-4.2, -2.5, -0.16), '#d9dde0');
        [-2.8, 2.4].forEach(function (x) { bt.add(chamferBox(0.5, 11, 0.5, 0.05), M(x, -8.95, -0.6), '#7b8288'); });   // high enough to be read over the lamp post before it
        solidPart(cs, bt); cs.position.set(E.sign.x, 8.7, E.sign.z); cs.rotation.y = E.sign.yaw; cs.name = 'exit:car'; }
        // the marked zone: three white arrows on the paving, pointing out of town
        var zq = new Batch(), z0 = E.zone.z + E.zone.d / 2;
        [2.2, 6.2, 10.2].forEach(function (x) { [-1, 1].forEach(function (sd) { zq.add(chamferBox(3.2, 0.03, 0.8, 0.01), M(x + 1.1, 0.02, z0 + sd * 1.05, 1, 1, 1, 0, sd * -PI / 4, 0).multiply(M(-1.6, 0, -0.4)), '#f7f4ea'); }); });
        zq.add(chamferBox(0.6, 0.03, E.zone.d - 0.8, 0.01), M(E.zone.x + E.zone.w - 0.8, 0.02, E.zone.z + 0.4), '#f7f4ea');
        var zg = new THREE.Group(); solidPart(zg, zq); zg.children[0].castShadow = false; zg.name = 'exit:zone'; signs.add(zg); extraSigns.push(zg);
      }
      if (CY.exits && CY.exits.boat) {
        var S = CY.exits.boat, fs2 = paintedSign(8, 4.6, function (cv) { drawWay(cv, 'boat'); });
        bt = new Batch(); bt.add(chamferBox(8.4, 5, 0.3, 0.05), M(-4.2, -2.5, -0.16), '#d9dde0');
        [-2.8, 2.4].forEach(function (x) { bt.add(chamferBox(0.4, 4.4, 0.4, 0.05), M(x, -4.6, -0.5), '#7b8288'); });
        bt.add(chamferBox(8, 0.7, 2.8, 0.1), M(-4, -4.95, -1.6), '#c8321f'); bt.add(chamferBox(7.6, 0.2, 2.4, 0.05), M(-3.8, -4.25, -1.4), '#e9e4da');
        solidPart(fs2, bt); fs2.position.set(S.sign.x, 4.4, S.sign.z); fs2.rotation.y = S.sign.yaw; fs2.name = 'exit:boat';
        S.buoys.forEach(function (b, i) {
          var bb = new Batch(), col = i ? '#3a8f4b' : '#c8321f';
          bb.add(cylY(16), M(0, 0.15, 0, 1.25, 0.9, 1.25), col); bb.add(cylY(16), M(0, 0.7, 0, 1.05, 0.25, 1.05), '#f7f4ea');
          bb.add(frustY(12, 0.45), M(0, 1.9, 0, 0.8, 2.2, 0.8), col); bb.add(cylY(8), M(0, 3.3, 0, 0.12, 0.8, 0.12), '#3a3d42'); bb.add(sphere(10, 8), M(0, 3.9, 0, 0.42, 0.42, 0.42), '#ffe9a8');
          var o = new THREE.Group(); solidPart(o, bb); o.position.set(b.x, 0, b.z); o.name = 'buoy'; signs.add(o); extraSigns.push(o);
        });
      }
    }
    /* version 17: the border in the air (CY.exits.plane.ring): a ring of small white clouds round the map, at three heights in turn, one mesh; shown only
       while the player flies (handle.border(true)), made the first time it is needed */
    var ringMesh = null;
    function border(on) {
      if (!on && !ringMesh || !CY.exits || !CY.exits.plane) return;
      if (!ringMesh) {
        var B = CY.exits.plane.ring, list = [], cb = new Batch(), hs = [10, 26, 42], step = 21, a, n;
        [[0, 0, 0, 1.7, 1.15, 1.7], [1.8, -0.15, 0.3, 1.25, 0.85, 1.25], [-1.7, -0.2, -0.2, 1.3, 0.8, 1.2], [0.5, 0.65, -0.3, 1.05, 0.8, 1.05]].forEach(function (q) { cb.add(sphere(9, 6), M(q[0], q[1], q[2], q[3], q[4], q[5]), '#ffffff'); });
        [[B.x0, B.z0, B.x1, B.z0], [B.x1, B.z0, B.x1, B.z1], [B.x1, B.z1, B.x0, B.z1], [B.x0, B.z1, B.x0, B.z0]].forEach(function (e) { n = Math.round(Math.hypot(e[2] - e[0], e[3] - e[1]) / step); for (a = 0; a < n; a++) list.push([e[0] + (e[2] - e[0]) * a / n, e[1] + (e[3] - e[1]) * a / n]); });
        var mat = keep(new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x8fa3b8, emissiveIntensity: 0.55, transparent: true, opacity: 0.9 })), mm = new THREE.Matrix4();
        ringMesh = new THREE.InstancedMesh(keep(cb.geometry()), mat, list.length); ringMesh.frustumCulled = false; ringMesh.name = 'border';
        list.forEach(function (q, i) { var k = 1.05 + 0.25 * Math.sin(i * 2.4); mm.makeRotationY(i * 1.7); mm.scale(new THREE.Vector3(k, k, k)); mm.setPosition(q[0], hs[i % 3], q[1]); ringMesh.setMatrixAt(i, mm); });
        keep(ringMesh); root.add(ringMesh);
      }
      ringMesh.visible = !!on;
    }
    function pieceHash(arr) {
      var h = 2166136261 >>> 0;
      function mix(v) { h ^= (v | 0) & 0xffff; h = Math.imul(h, 16777619) >>> 0; }
      mix(arr.length);
      for (var i = 0; i < arr.length; i++) { var p = arr[i]; if (!p) continue; mix(p.x); mix(p.y); mix(p.z); mix(p.sx); mix(p.sy); mix(p.sz); mix(p.r); mix(p.u); mix(p.c); mix((p.k || '').charCodeAt(0) * 31 + (p.k || '').length); }
      return h;
    }
    function entries(st) {
      var C = core(), list = [];
      try { list = C && C.cityPieces ? C.cityPieces(st, CY) || [] : []; } catch (e) { list = []; }
      var by = {};
      list.forEach(function (e) { if (e && e.plot) by[e.plot.id] = e; });
      return by;
    }
    function rebuild(st) {
      state = st || state;
      var by = entries(state), changed = false;
      CY.plots.forEach(function (p) {
        var e = by[p.id], cur = plots[p.id] || (plots[p.id] = { world: null, hash: 0, cover: null, sign: null });
        var pcs = e && Array.isArray(e.pieces) ? e.pieces : [], hsh = pcs.length ? pieceHash(pcs) : 0;
        if (hsh !== cur.hash) {
          changed = true;
          if (cur.hands) { cur.hands.dispose(); cur.hands = null; }
          if (cur.world) { cur.world.dispose(); cur.world = null; }
          cur.cover = null;
          if (pcs.length) {
            var raise = plotRaise(p);
            var bS = buildingFor(p.set), spn = null, C3 = core();
            if (bS && bS.spin && C3 && C3.spinPieces) { try { spn = C3.spinPieces(bS, pcs); } catch (e3) { spn = null; } }
            var dials = [], noH = null;   // version 13: a clock's placed dials
            if (bS && bS.clock && C3 && C3.clockDials) { try { dials = C3.clockDials(bS, pcs); } catch (e4) { dials = []; } }
            if (dials.length) { noH = {}; dials.forEach(function (d) { noH[d.i] = 1; }); }
            cur.world = buildWorld(pcs, { lod: true, far: true, lights: false, shadows: sh, spin: spn ? { idx: spn.idx, pivot: [spn.x, spn.y * ly, spn.z] } : null, noHands: noH });
            if (dials.length) { cur.hands = makeHands(bS, pcs, dials); cur.world.group.add(cur.hands.mesh); }
            cur.world.group.position.set(numOr(e.ox, p.x), (numOr(e.oy, raise)) * ly, numOr(e.oz, p.z));
            setLean(cur.world.group, bS);   // version 9: a leaning set is drawn sheared (the Leaning Tower of Pisa)
            cur.world.group.name = 'plot:' + p.id;
            root.add(cur.world.group);
            // plate cells covered at layer 0 (no plate stud there)
            var cov = new Uint8Array(p.w * p.d);
            pcs.forEach(function (q) { if (!q || q.y !== 0) return; cellsOf(q).forEach(function (c) { if (c.y === 0 && c.x >= 0 && c.z >= 0 && c.x < p.w && c.z < p.d) cov[c.x + p.w * c.z] = 1; }); });
            cur.cover = cov;
          }
          cur.hash = hsh;
        }
        // a real place has an information board at its entrance, bricks or not
        var bb = buildingFor(p.set);
        if (bb && bb.info && bb.board && !cur.board) { cur.board = makeInfoBoard(p, bb); signs.add(cur.board); boards.push({ id: p.id, building: bb, x: (bb.board.city ? 0 : p.x) + bb.board.x, z: (bb.board.city ? 0 : p.z) + bb.board.z }); }
        // signpost while the plot has no bricks; a real place has its information board instead
        var wantSign = !pcs.length && !p.plain && !(bb && bb.info && bb.board);   // version 15: a plain plate has no sign
        if (wantSign && !cur.sign) { cur.sign = makeSign(p); signs.add(cur.sign); }
        if (!wantSign && cur.sign) { disposeSign(cur.sign); cur.sign = null; }
      });
      if (vehicleSync(state)) changed = true;
      if (changed) lastFocus = null;
      return changed;
    }
    /* version 10: vehicles. A finished set with `vehicle` (core.vehicleParts) leaves its plot (core.cityPieces leaves those pieces out)
       and floats in the sea as ONE group: root (at the hull's plan centre on the water, turned to its heading) > rocker (the gentle roll,
       pitch and bob) > the bricks (buildWorld, built once, moved as a whole). walk.js drives it through handle.vehicle(id). */
    var vehicles = {}, SEA_Y = -0.16;
    function vehicleSync(st) {
      var C = core(); if (!C || !C.vehicleParts || !C.BUILDINGS) return false;
      var changed = false;
      C.BUILDINGS.forEach(function (b) {
        if (!b.vehicle) return;
        var cur = vehicles[b.id] || (vehicles[b.id] = { b: b, hash: 0, world: null, root: null, rocker: null, pose: null, wake: null, driven: false, t: 0 });
        // version 16: a map has only the vehicles that are in it (state.vehicles[id].city)
        var ps = setPieces(st, b.id), vp = null, vs = null;
        try { vs = C.vehicleState(st, b.id); } catch (e) { vs = null; }
        if (vs && (vs.city || 'home') === CY.id) try { vp = C.vehicleParts(b, ps); } catch (e) { vp = null; }
        var list = vp ? vp.idx.map(function (i) { var q = {}, o = ps[i]; for (var k in o) q[k] = o[k]; q.x -= vp.shift[0]; q.z -= vp.shift[1]; return q; }) : [];
        var h = list.length ? pieceHash(list) : 0;
        if (h !== cur.hash) {
          changed = true; disposeVehicle(cur);
          if (list.length) {
            var V = b.vehicle, car = V.type !== 'boat';   // version 17: the plane is built as the car
            cur.rocker = new THREE.Group(); cur.rocker.name = 'rocker';
            if (car) buildCar(cur, V, list);
            else {
              cur.world = buildWorld(list, { lod: false, lights: false, shadows: sh });
              cur.world.group.position.set(-V.centre.x, -V.water * ly, -V.centre.z);
              cur.rocker.add(cur.world.group);
            }
            cur.root = new THREE.Group(); cur.root.name = 'vehicle:' + b.id; cur.root.add(cur.rocker); root.add(cur.root);
            if (!car) { cur.wake = makeWake(); root.add(cur.wake.mesh); }
          }
          cur.hash = h;
        }
        if (cur.root && !cur.driven) { if (vs) placeVehicle(cur, vs.x, vs.z, vs.yaw, 0, 0); }
      });
      return changed;
    }
    /* version 11: a car is one body (buildWorld of every piece but the wheels) and four wheels, each a small buildWorld of its one piece in
       two pivots (a steering turn for the front ones, the roll). Wheels: pivot at the axle in the model frame (y: above the ground). The
       headlights: two small glowing lenses on the front lights, bright at night (and they join the city's pool of point lights). */
    function buildCar(cur, V, list) {
      var body = [], wl = [];
      var pv = V.mid || 0, pr = null;   // version 17: a plane banks about its middle height (V.mid), a car about the ground
      list.forEach(function (q) { if (q.k === 'tyre') wl.push(q); else if (q.k === 'prop') pr = q; else body.push(q); });
      cur.world = buildWorld(body, { lod: false, lights: false, shadows: sh });
      cur.world.group.position.set(-V.centre.x, -V.ground * ly - pv, -V.centre.z); cur.rocker.position.y = pv;
      cur.rocker.add(cur.world.group);
      cur.wheels = wl.map(function (q) {
        var cx = q.x + q.sx / 2, cy = (q.y + q.sy / 2) * ly, cz = q.z + q.sz / 2, w = buildWorld([q], { lod: false, lights: false, shadows: sh });
        w.group.position.set(-cx, -cy, -cz);
        var spin = new THREE.Group(); spin.add(w.group);
        var steer = new THREE.Group(); steer.add(spin);
        steer.position.set(cx - V.centre.x, cy - V.ground * ly - pv, cz - V.centre.z);
        cur.rocker.add(steer);
        return { world: w, spin: spin, steer: steer, front: pv ? cx > V.centre.x + 3 : cx > V.centre.x, r: (q.sy / 2) * ly };
      });
      if (pr) {   // version 17: the propeller on its axle, and the pale disc it blurs into when it turns fast
        var px = pr.x + pr.sx / 2, py = (pr.y + pr.sy / 2) * ly, pz = pr.z + pr.sz / 2, pw = buildWorld([pr], { lod: false, lights: false, shadows: sh }), ps = new THREE.Group();
        pw.group.position.set(-px, -py, -pz); ps.add(pw.group); ps.position.set(px - V.centre.x, py - V.ground * ly - pv, pz - V.centre.z); cur.rocker.add(ps);
        var dg = new THREE.CircleGeometry(pr.sy / 2 * ly - 0.05, 28), dm = new THREE.MeshBasicMaterial({ color: 0xf4f6f8, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }), dk = new THREE.Mesh(dg, dm);
        dk.rotation.y = PI / 2; dk.position.copy(ps.position); dk.visible = false; dk.renderOrder = 3; cur.rocker.add(dk);
        cur.prop = { world: pw, spin: ps, disc: dk, rate: 0 };
        cur.blob = makeBlob(V); root.add(cur.blob);
      }
      var lm = new THREE.MeshBasicMaterial({ color: 0xfff4c8 }), lg = new THREE.CircleGeometry(0.34, 16);
      cur.lights = (V.lights || []).map(function (L) {
        var mesh = new THREE.Mesh(lg, lm); mesh.rotation.y = PI / 2;
        mesh.position.set(L[0] - V.centre.x + 0.02, (L[1] - V.ground) * ly, L[2] - V.centre.z);
        cur.rocker.add(mesh); return mesh;
      });
      cur.lightMat = lm; cur.lightGeo = lg; cur.roll = 0; cur.dropY = null;
    }
    // version 17: the plane's soft shadow straight below it, on the ground or the water: it shows how high it flies and where it is over the map
    function makeBlob(V) {
      if (!planeTex) {
        planeTex = canvasTex(128, 128, function (cx) {
          cx.clearRect(0, 0, 128, 128); cx.filter = 'blur(3px)'; cx.fillStyle = 'rgba(10,20,30,0.75)'; var k = 128 / 22;
          V.rects.forEach(function (r) { cx.fillRect(64 + (r[0] - V.centre.x) * k, 64 + (r[2] - V.centre.z) * k, (r[1] - r[0]) * k, (r[3] - r[2]) * k); });
        });
        planeTex.userData = { shared: true };
      }
      var geo = new THREE.PlaneGeometry(22, 22); geo.rotateX(-PI / 2);
      var o = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: planeTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }));
      o.renderOrder = 1; o.visible = false; o.name = 'planeShadow'; return o;
    }
    function disposeVehicle(cur) {
      if (cur.prop) { cur.prop.world.dispose(); cur.prop.disc.geometry.dispose(); cur.prop.disc.material.dispose(); cur.prop = null; }
      if (cur.blob) { cur.blob.geometry.dispose(); cur.blob.material.dispose(); if (cur.blob.parent) cur.blob.parent.remove(cur.blob); cur.blob = null; }
      if (cur.wheels) cur.wheels.forEach(function (w) { w.world.dispose(); });
      if (cur.lightMat) { cur.lightMat.dispose(); cur.lightGeo.dispose(); }
      cur.wheels = cur.lights = cur.lightMat = cur.lightGeo = null;
      if (cur.world) cur.world.dispose();
      if (cur.root && cur.root.parent) cur.root.parent.remove(cur.root);
      if (cur.wake) { cur.wake.mesh.geometry.dispose(); cur.wake.mesh.material.dispose(); if (cur.wake.mesh.parent) cur.wake.mesh.parent.remove(cur.wake.mesh); }
      cur.world = cur.root = cur.rocker = cur.wake = null;
    }
    // fly (version 17, a plane): { y: how high its wheels are, pitch, bank, on: how fast the engine runs, 0 off .. 1 }
    function placeVehicle(cur, x, z, yaw, u, w, steer, fly) {
      cur.pose = { x: x, z: z, yaw: yaw, u: u || 0, w: w || 0, steer: steer || 0, fly: fly || null };
      var y = SEA_Y;
      if (cur.b.vehicle.type !== 'boat') {   // version 11: a car stands on the ground there (the grass is drawn a little lower than a street)
        var gd = cityGround(x, z, CY), want = (gd.top || 0) * ly + (gd.drop || 0);
        if (cur.dropY === null || cur.dropY === undefined || Math.abs(want - cur.dropY) > 1) cur.dropY = want;
        cur.dropWant = want; y = cur.dropY;
        if (fly) { y = cur.dropY * Math.max(0, 1 - fly.y / 2) + fly.y; cur.groundY = want; }
      }
      cur.root.position.set(x, y, z); cur.root.rotation.y = yaw + PI / 2;   // the model's bow (+x) points along walk.js's forward
    }
    function updateVehicles(t, night, cam) {
      for (var id in vehicles) {
        var cur = vehicles[id]; if (!cur.root) continue;
        var dt = Math.min(0.1, Math.max(0, t - cur.t)); cur.t = t;
        var V = cur.b.vehicle, P = cur.pose || { x: 0, z: 0, yaw: 0, u: 0, w: 0 }, k = Math.min(1, Math.abs(P.u) / V.speed);
        if (V.type !== 'boat') { updateCar(cur, V, P, dt, t, night, cam); if (V.type === 'plane') updatePlane(cur, V, P, dt); continue; }
        // rocking: a slow roll and pitch, a little more at speed; it leans out of a turn and lifts its bow when it goes fast
        cur.rocker.rotation.x = 0.035 * Math.sin(t * 1.3) + 0.014 * Math.sin(t * 2.3 + 1) - P.w * 0.06 * k;
        cur.rocker.rotation.z = 0.018 * Math.sin(t * 1.1 + 0.5) + 0.006 * Math.sin(t * 2.9) + 0.035 * k * Math.sign(P.u);
        cur.rocker.position.y = 0.06 * Math.sin(t * 1.7) + 0.02 * Math.sin(t * 3.1 + 2);
        cur.world.update(t, { night: night, camera: cam });
        if (cur.wake) cur.wake.update(dt, cur, V);
      }
    }
    // version 11: the car: wheels roll with the speed, the front ones turn with the steering; the body leans a little out of a turn and
    // dips when braking, shakes a touch on grass; it settles smoothly onto the ground height (street or grass)
    function updateCar(cur, V, P, dt, t, night, cam) {
      if (cur.dropWant !== undefined && cur.dropY !== null) { cur.dropY += (cur.dropWant - cur.dropY) * (1 - Math.exp(-dt * 8)); cur.root.position.y = P.fly ? cur.dropY * Math.max(0, 1 - P.fly.y / 2) + P.fly.y : cur.dropY; }
      var du = (P.u - (cur.lastU === undefined ? P.u : cur.lastU)) / Math.max(dt, 1e-3); cur.lastU = P.u;
      cur.pitchS = (cur.pitchS || 0) + ((dt > 0 ? clampV(-du * 0.004, -0.04, 0.04) : 0) - (cur.pitchS || 0)) * (1 - Math.exp(-dt * 5));
      var grass = cur.dropWant !== undefined && cur.dropWant < -0.05, sp = Math.abs(P.u);
      cur.rocker.rotation.x = clampV(-P.w * sp * 0.006, -0.05, 0.05);                   // lean (about the car's length)
      cur.rocker.rotation.z = cur.pitchS;                                               // nose dips when braking
      cur.rocker.position.y = grass && sp > 0.5 ? 0.025 * Math.sin(t * 23) * Math.min(1, sp / 5) : 0;
      if (cur.wheels) cur.wheels.forEach(function (w) {
        w.spin.rotation.z -= (P.u * dt) / Math.max(0.3, w.r);
        if (w.front) w.steer.rotation.y += ((P.steer || 0) * 0.45 - w.steer.rotation.y) * (1 - Math.exp(-dt * 12));
      });
      if (cur.lights) { var g = 0.6 + 0.4 * night; cur.lightMat.color.setRGB(g, g * 0.96, g * 0.8); }
      cur.world.update(t, { night: night, camera: cam });
    }
    // version 17: in the air the plane leans and lifts its nose as core.planeStep says; the propeller turns with the engine; the shadow below
    function updatePlane(cur, V, P, dt) {
      var F = P.fly, up = F ? F.y : 0;
      cur.rocker.position.y = V.mid; cur.rocker.rotation.order = 'ZYX';
      if (F && up > 0.02) { cur.rocker.rotation.x = -F.bank; cur.rocker.rotation.z = F.pitch; }
      else { cur.rocker.rotation.x *= 0.4; cur.rocker.position.y += (P.u > 0.5 && cur.dropWant < -0.05) ? 0.02 * Math.sin(cur.t * 21) : 0; }
      if (cur.prop) {
        var want = F && F.on ? 14 + 16 * F.on : 0; cur.prop.rate += (want - cur.prop.rate) * (1 - Math.exp(-dt * (want ? 2.2 : 1.4))); if (!want && cur.prop.rate < 0.4) cur.prop.rate = 0;
        cur.prop.spin.rotation.x = (cur.prop.spin.rotation.x + cur.prop.rate * dt) % (2 * PI);
        var ds = clampV((cur.prop.rate - 6) / 14, 0, 1); cur.prop.disc.visible = ds > 0.02; cur.prop.disc.material.opacity = 0.2 * ds;
      }
      if (cur.blob) {
        cur.blob.visible = up > 0.4;
        if (cur.blob.visible) { cur.blob.position.set(P.x, (cur.groundY || 0) + 0.12, P.z); cur.blob.rotation.y = P.yaw + PI / 2; cur.blob.material.opacity = clampV(1.05 - up / 75, 0.3, 0.9) * Math.min(1, up); }
      }
    }
    function clampV(v, a, b) { return v < a ? a : v > b ? b : v; }
    // the wake: soft foam puffs on the water behind the stern and beside the bow, spreading and fading (one instanced mesh)
    function makeWake() {
      if (!foamTex) {
        foamTex = canvasTex(64, 64, function (cx, W) {
          var g = cx.createRadialGradient(W / 2, W / 2, 2, W / 2, W / 2, W / 2);
          g.addColorStop(0, 'rgba(255,255,255,0.9)'); g.addColorStop(0.45, 'rgba(255,255,255,0.55)'); g.addColorStop(1, 'rgba(255,255,255,0)');
          cx.clearRect(0, 0, W, W); cx.fillStyle = g; cx.fillRect(0, 0, W, W);
          var r = seeded(7); cx.fillStyle = 'rgba(255,255,255,0.5)';
          for (var i = 0; i < 26; i++) { var a = r() * PI * 2, d = W * (0.18 + r() * 0.24); cx.beginPath(); cx.arc(W / 2 + Math.cos(a) * d, W / 2 + Math.sin(a) * d, 1.5 + r() * 2.5, 0, PI * 2); cx.fill(); }
        });
        foamTex.userData = { shared: true };
      }
      var N = 64, geo = new THREE.PlaneGeometry(1, 1); geo.rotateX(-PI / 2);
      var mat = new THREE.MeshBasicMaterial({ map: foamTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xffffff });
      var mesh = new THREE.InstancedMesh(geo, mat, N); mesh.frustumCulled = false; mesh.name = 'wake'; mesh.renderOrder = 2;
      var puffs = [], mm = new THREE.Matrix4(), cc = new THREE.Color(0, 0, 0), i;
      for (i = 0; i < N; i++) { puffs.push({ x: 0, z: 0, age: 99, life: 1, s0: 1, s1: 1, vx: 0, vz: 0, k: 0 }); mm.makeScale(0.001, 1, 0.001); mesh.setMatrixAt(i, mm); mesh.setColorAt(i, cc); }
      var next = 0, emit = 0, emitB = 0, side = 1;
      function spawn(x, z, vx, vz, s0, s1, life, k) { var q = puffs[next]; next = (next + 1) % N; q.x = x; q.z = z; q.vx = vx; q.vz = vz; q.s0 = s0; q.s1 = s1; q.life = life; q.k = k; q.age = 0; }
      return { mesh: mesh, puffs: puffs, update: function (dt, cur, V) {
        var P = cur.pose, C = core(), sp = Math.abs(P.u), k = Math.min(1, sp / V.speed);
        if (C && C.vehiclePoint && sp > 0.6) {
          var fx = -Math.sin(P.yaw), fz = -Math.cos(P.yaw), rx = -fz, rz = fx, back = P.u >= 0 ? 1 : -1;
          emit -= dt;
          if (emit <= 0) {
            emit = 0.075; side = -side;
            var st = C.vehiclePoint(V, P, back > 0 ? V.centre.x - V.length / 2 + 2 - 0.6 : V.centre.x + V.length / 2 - 1, V.centre.z);
            spawn(st[0] + rx * side * 0.6, st[1] + rz * side * 0.6, rx * side * 0.9 * k - fx * back * 0.6, rz * side * 0.9 * k - fz * back * 0.6, 1.2 + 1.0 * k, 2.8 + 3.0 * k, 1.6 + 1.2 * k, 0.22 + 0.3 * k);
          }
          emitB -= dt;
          if (P.u > 2.5 && emitB <= 0) {
            emitB = 0.11;
            [-1, 1].forEach(function (sd) {
              var bp = C.vehiclePoint(V, P, V.centre.x + V.length / 2 - 3.2, V.centre.z + sd * (V.width / 2 - 0.3));
              spawn(bp[0], bp[1], rx * sd * 1.6 * k, rz * sd * 1.6 * k, 0.7, 2.2 + 1.0 * k, 1.0, 0.16 + 0.24 * k);
            });
          }
        }
        for (var j = 0; j < puffs.length; j++) {
          var q = puffs[j]; if (q.age >= q.life) { if (q.age < 90) { q.age = 99; mm.makeScale(0.001, 1, 0.001); mesh.setMatrixAt(j, mm); cc.setRGB(0, 0, 0); mesh.setColorAt(j, cc); } continue; }
          q.age += dt; q.x += q.vx * dt; q.z += q.vz * dt; q.vx *= Math.exp(-dt * 0.8); q.vz *= Math.exp(-dt * 0.8);
          var f = Math.min(1, q.age / q.life), s = q.s0 + (q.s1 - q.s0) * Math.sqrt(f), a = q.k * Math.pow(1 - f, 1.4) * Math.min(1, q.age * 8);
          mm.makeScale(s, 1, s); mm.setPosition(q.x, SEA_Y + 0.025 + j * 0.0004, q.z); mesh.setMatrixAt(j, mm); cc.setRGB(a, a, a); mesh.setColorAt(j, cc);
        }
        mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      } };
    }
    function vehicleApi(id) {
      var cur = vehicles[id]; if (!cur || !cur.root) return null;
      var V = cur.b.vehicle;
      return { building: cur.b, root: cur.root, rocker: cur.rocker, world: cur.world, pose: function () { return cur.pose; },
        // the helm (the car's seat) in the rocker's frame (model units): the figure stands (sits) there
        seat: new THREE.Vector3(V.seat.x - V.centre.x, (V.seat.y - (V.type !== 'boat' ? V.ground : V.water)) * ly - (V.mid || 0), V.seat.z - V.centre.z),
        eye: V.eye !== undefined ? new THREE.Vector3(V.seat.x - V.centre.x, (V.eye - V.ground) * ly - (V.mid || 0), V.seat.z - V.centre.z) : null,
        wheels: cur.wheels || null,
        drive: function (x, z, yaw, u, w, steer, fly) { cur.driven = true; placeVehicle(cur, x, z, yaw, u, w, steer, fly); }, prop: function () { return cur.prop ? { angle: cur.prop.spin.rotation.x, rate: cur.prop.rate } : null; },
        park: function () { cur.driven = false; } };
    }
    function makeInfoBoard(p, b) {
      var grp = new THREE.Group(), h = (plotRaise(p) + 1) * ly, bt = new Batch();
      bt.add(chamferBox(0.45, 6.4, 0.45, 0.05), M(-4.05, 0, -0.22), '#5a3a24'); bt.add(chamferBox(0.45, 6.4, 0.45, 0.05), M(3.6, 0, -0.22), '#5a3a24');
      bt.add(chamferBox(8.4, 5.3, 0.3, 0.05), M(-4.2, 1.35, -0.4), '#4a2f1c');
      bt.add(chamferBox(9.0, 0.3, 0.9, 0.05), M(-4.5, 6.6, -0.55), '#4a2f1c');
      var posts = new THREE.Mesh(bt.geometry(), m.plastic); posts.castShadow = sh; grp.add(posts);
      var cv = document.createElement('canvas'); cv.width = 1024; cv.height = 640;
      var tx = new THREE.CanvasTexture(cv); tx.anisotropy = 8;
      infoBoardDraw(cv, b, null); tx.needsUpdate = true;
      grp.userData.redraw = function () { infoBoardDraw(cv, b, grp.userData.img || null); tx.needsUpdate = true; };
      if (b.info.photo) { var im = new Image(); im.onload = function () { if (gone) return; grp.userData.img = im; infoBoardDraw(cv, b, im); tx.needsUpdate = true; }; im.src = b.info.photo; }
      var face = new THREE.Mesh(new THREE.PlaneGeometry(8.0, 5.0), new THREE.MeshBasicMaterial({ map: tx }));
      face.position.set(0, 4.0, -0.08); grp.add(face);
      var bx = (b.board.city ? 0 : p.x) + b.board.x, bz = (b.board.city ? 0 : p.z) + b.board.z;
      if (b.board.city) { h = 0; try { var gg = cityGround(bx, bz, CY); h = (gg.top || 0) * ly + (gg.drop || 0); } catch (e) { h = 0; } }
      grp.position.set(bx, h, bz); grp.rotation.y = b.board.yaw || 0;
      grp.userData.tex = tx; grp.name = 'board:' + p.id;
      return grp;
    }
    function makeSign(p) {
      var name = signName(p);
      var sgn = new THREE.Group(), h = plotRaise(p) * ly, x = numOr(p.x, 0) + numOr(p.w, 48) / 2 + 7, z = numOr(p.z, 0) + numOr(p.d, 48) - 4;
      if (x > p.x + p.w - 6) x = p.x + p.w / 2;
      var bt = new Batch();
      bt.add(chamferBox(0.5, 4.2, 0.5, 0.05), M(-4.2, 0, -0.25), '#5a3a24'); bt.add(chamferBox(0.5, 4.2, 0.5, 0.05), M(3.7, 0, -0.25), '#5a3a24');
      bt.add(chamferBox(9.2, 3.2, 0.3, 0.05), M(-4.6, 1.3, -0.45), '#4a2f1c');
      var posts = new THREE.Mesh(bt.geometry(), m.plastic); posts.castShadow = sh; sgn.add(posts);
      var tx = signTexture(name), board = new THREE.Mesh(new THREE.PlaneGeometry(8.8, 2.8), new THREE.MeshLambertMaterial({ map: tx }));
      board.position.set(0, 2.9, -0.13); sgn.add(board);
      var back = new THREE.Mesh(new THREE.PlaneGeometry(8.8, 2.8), new THREE.MeshLambertMaterial({ map: tx })); back.position.set(0, 2.9, -0.47); back.rotation.y = PI; sgn.add(back);
      sgn.position.set(x, h, z);
      sgn.userData.tex = tx; sgn.name = 'sign:' + p.id;
      sgn.userData.redraw = function () { drawSign(tx.image, signName(p)); tx.needsUpdate = true; };
      return sgn;
    }
    function signName(p) { var b = buildingFor(p.set); return DL(p, 'name') || (b && DL(b, 'name')) || TL('city.soon', 'Coming soon'); }
    // version 6: a language switch redraws the board faces and the signs
    function relabel() {
      for (var id in plots) { var c = plots[id]; [c.board, c.sign].forEach(function (o) { if (o && o.userData.redraw) o.userData.redraw(); }); }
      extraSigns.forEach(function (o) { if (o.userData.redraw) o.userData.redraw(); });
    }
    function disposeSign(sg) {
      sg.traverse(function (o) { if (o.isMesh) { o.geometry.dispose(); if (o.material !== m.plastic) o.material.dispose(); } });
      if (sg.userData.tex) sg.userData.tex.dispose();
      if (sg.parent) sg.parent.remove(sg);
    }
    makeWays();
    rebuild(state);

    // plate studs near the focus
    var NEAR = opts.nearStuds === false ? 0 : 22;
    // two pools: full studs within 12 studs of the focus, 6-sided ones out to NEAR
    var studMat = keep(new THREE.MeshPhongMaterial({ color: 0x48a85a, shininess: 50, specular: 0x222222 })), pools = [null, null], caps = [0, 0];
    function refillStuds(fx, fz) {
      if (!NEAR) return;
      var lists = [[], []], R1 = 12;
      CY.plots.forEach(function (p) {
        var pl = plots[p.id], h = plotRaise(p) * ly;
        var ax = Math.max(p.x, Math.floor(fx - NEAR)), bx = Math.min(p.x + p.w, Math.ceil(fx + NEAR)), az = Math.max(p.z, Math.floor(fz - NEAR)), bz = Math.min(p.z + p.d, Math.ceil(fz + NEAR));
        for (var z = az; z < bz; z++) for (var x = ax; x < bx; x++) {
          var dx = x + 0.5 - fx, dz = z + 0.5 - fz, d2 = dx * dx + dz * dz; if (d2 > NEAR * NEAR) continue;
          if (pl && pl.cover && pl.cover[(x - p.x) + p.w * (z - p.z)]) continue;
          if (kindAt(x, z) !== GK.PLOT) continue;
          lists[d2 < R1 * R1 ? 0 : 1].push(x + 0.5, h, z + 0.5);
        }
      });
      var mm = new THREE.Matrix4();
      [0, 1].forEach(function (k) {
        var list = lists[k], n = list.length / 3;
        if (!pools[k] || n > caps[k]) {
          if (pools[k]) { root.remove(pools[k]); pools[k].dispose(); }
          caps[k] = Math.max(n, k ? 1600 : 500);
          pools[k] = new THREE.InstancedMesh(k ? studLowGeometry() : studGeometry(), studMat, caps[k]);
          pools[k].frustumCulled = false; pools[k].receiveShadow = sh; pools[k].name = 'plateStuds';
          root.add(pools[k]);
        }
        for (var i = 0; i < n; i++) { mm.makeScale(STUD_R, STUD_H, STUD_R); mm.setPosition(list[i * 3], list[i * 3 + 1] - 0.004, list[i * 3 + 2]); pools[k].setMatrixAt(i, mm); }
        pools[k].count = n; pools[k].instanceMatrix.needsUpdate = true;
      });
    }
    var lightT = -1, lastNight = -1, _c = new THREE.Vector3();
    function update(t, env) {
      t = +t || 0; env = env || {};
      var night = envNight(env), cam = env.camera || null;
      var fx, fz;
      if (env.focus) { fx = env.focus.x; fz = env.focus.z; } else if (cam) { cam.updateMatrixWorld(); _c.setFromMatrixPosition(cam.matrixWorld); fx = _c.x; fz = _c.z; }
      for (var id in plots) if (plots[id].world) { plots[id].world.update(t, { night: night, camera: cam, spin: env.spin, reach: env.reach }); if (plots[id].hands) plots[id].hands.update(); }
      updateVehicles(t, night, cam);
      if (fx !== undefined && (!lastFocus || Math.hypot(fx - lastFocus[0], fz - lastFocus[1]) > 3)) { refillStuds(fx, fz); lastFocus = [fx, fz]; }
      if (water) { tex.water.offset.set((t * 0.012) % 1, (Math.sin(t * 0.3) * 0.02) % 1); }
      if (lampGlass && Math.abs(night - lastNight) > 0.002) {
        lampGlass.material.color.setScalar(0.55 + 0.45 * night);
        lampHalo.visible = night > 0.04; lampHalo.material.opacity = 0.85 * night;
        lastNight = night;
      }
      // lights: every half second pick the 4 nearest torches / lamps
      if (pool.length) {
        if (night <= 0.02) { pool.forEach(function (L) { L.intensity = 0; }); }
        else {
          if (fx !== undefined && (lightT < 0 || t - lightT > 0.5 || t < lightT)) {
            lightT = t;
            var cands = lamps.map(function (p) { return { p: p, lamp: true }; });
            for (var id2 in plots) { var w = plots[id2].world; if (w && w.torches) w.torches.forEach(function (tp) { cands.push({ p: tp.clone().add(w.group.position), lamp: false }); }); }
            for (var id3 in vehicles) { var vw = vehicles[id3].world; if (vw && vw.torches) { vw.group.updateMatrixWorld(true); vw.torches.forEach(function (tp) { cands.push({ p: vw.group.localToWorld(tp.clone()), lamp: false }); }); } }
            for (var id4 in vehicles) { var vl = vehicles[id4].lights; if (vl && vl.length) { vl[0].updateMatrixWorld(true); var hp = new THREE.Vector3(); vl.forEach(function (m3) { hp.add(new THREE.Vector3().setFromMatrixPosition(m3.matrixWorld)); }); hp.multiplyScalar(1 / vl.length); var fw = new THREE.Vector3(1.6, 0, 0).applyQuaternion(vehicles[id4].root.quaternion); cands.push({ p: hp.add(fw), lamp: true }); } }   // version 11: the car's headlights (one light just ahead of them)
            cands.sort(function (a, b) { return Math.hypot(a.p.x - fx, a.p.z - fz) - Math.hypot(b.p.x - fx, b.p.z - fz); });
            pool.forEach(function (L, i) { var c = cands[i]; L.userData.c = c || null; if (c) L.position.copy(c.p).add(new THREE.Vector3(0, c.lamp ? -0.2 : 0.35, 0)); });
          }
          pool.forEach(function (L, k) { var c = L.userData.c; L.intensity = !c ? 0 : night * (c.lamp ? 1.1 : 1.25 + 0.18 * Math.sin(t * 11 + k * 2.1) + 0.1 * Math.sin(t * 23 + k)); L.distance = c && c.lamp ? 16 : 11; });
        }
      }
    }
    function dispose() {
      gone = true;   // version 15: everything the map owns goes, the boards with their textures too
      for (var id in plots) { if (plots[id].hands) plots[id].hands.dispose(); if (plots[id].world) plots[id].world.dispose(); if (plots[id].sign) disposeSign(plots[id].sign); if (plots[id].board) disposeSign(plots[id].board); }
      extraSigns.forEach(disposeSign);
      for (var vid in vehicles) disposeVehicle(vehicles[vid]);
      pools.forEach(function (q) { if (q) q.dispose(); });
      own.forEach(function (o) { try { o.dispose(); } catch (e) {} });
      if (root.parent) root.parent.remove(root);
    }
    function stats() {
      var n = 0, b = 0, sp = null; for (var id in plots) if (plots[id].world) { n++; b += plots[id].world.studCount; var s2 = plots[id].world.spinning && plots[id].world.spinning(); if (s2) sp = { plot: id, angle: s2.angle, pieces: s2.pieces }; }
      var ckI = null; for (var id5 in plots) if (plots[id5].hands) { ckI = plots[id5].hands.info(); ckI.plot = id5; }
      var ln = null; for (var id2 in plots) if (plots[id2].world && plots[id2].world.group.userData.lean) ln = { plot: id2, deg: plots[id2].world.group.userData.lean.deg, shear: plots[id2].world.group.userData.lean.t, top: plots[id2].world.group.userData.lean.top };
      return { plotsWithBricks: n, buildMs: buildMs, lamps: lamps.length, trees: trees, spin: sp, lean: ln, clock: ckI };
    }
    var buildMs = ((window.performance && performance.now()) || Date.now()) - t0;
    update(0, { night: envNight(undefined), focus: CY.spawn || { x: 0, z: 0 } });
    return { group: root, map: CY.id || 'home', update: update, rebuild: rebuild, relabel: relabel, dispose: dispose, stats: stats, buildMs: buildMs, vehicle: vehicleApi, border: border,
      bounds: { x0: g.x0, z0: g.z0, x1: g.x1, z1: g.z1 }, lamps: lamps, boards: boards, trees: treeLog };
  }

  /* ---------- public: booklet model pictures (version 2, fast for long booklets in version 3) ----------
     modelPicture(pieces, isNew) -> handle { draw(canvas, yaw, pitch, opts) -> stats, dispose(), box } or null (no WebGL).
     One shared offscreen renderer. The model is drawn the way instruction booklets draw it: the pieces new in this step in full colour with a
     dark outline, older pieces a little lighter with a faint outline, transparent background, orthographic three-quarter view.
     yaw/pitch use the build camera's convention: the camera sits at centre + (cos p cos y, sin p, cos p sin y).
     Speed: every piece's triangles are computed once (per kind, size, turn, place and colour) and reused by every later step; a step's model is
     assembled by copying those arrays, only from the pieces it is given (those up to the step); finished pictures are cached by content, so
     asking again for the same step, size and view only copies pixels. modelPicture() itself does no work until draw() needs it.
     Framing: when the step's new pieces are small against a large model (wider than 44 studs on screen), the picture zooms onto them: the frame is
     2.4 times the new pieces' extent but never less than half the whole model, centred on them and slid inward to stay within the model, so the
     new bricks are big enough to read and enough of the building shows around them to see where they are. opts.whole = true always shows it all. */
  var mrig = null;
  function modelRig() {
    if (mrig) return mrig;
    mrig = { ok: false };
    try {
      if (typeof THREE === 'undefined') return mrig;
      var cv = document.createElement('canvas');
      var r = new THREE.WebGLRenderer({ canvas: cv, antialias: false, alpha: true, preserveDrawingBuffer: true });
      r.setPixelRatio(1); r.setClearColor(0x000000, 0);
      var scene = new THREE.Scene();
      var hemi = new THREE.HemisphereLight(0xffffff, 0x8a8f99, 0.72); scene.add(hemi);
      var key = new THREE.DirectionalLight(0xffffff, 0.6); scene.add(key); scene.add(key.target);
      var fill = new THREE.DirectionalLight(0xdfe8ff, 0.22); scene.add(fill); scene.add(fill.target);
      mrig = { ok: true, r: r, cv: cv, scene: scene, key: key, fill: fill, idScene: new THREE.Scene(),
        cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 1000), rt: null,
        idMat: new THREE.MeshBasicMaterial({ vertexColors: true }) };
    } catch (e) { mrig = { ok: false }; }
    return mrig;
  }
  function idHex(id) { var r = (id & 31) * 8 + 4, g = ((id >> 5) & 31) * 8 + 4, b = 132; return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1); }
  // one piece's triangles (static parts and the rest pose of flames and flags), its cells and its studs, in model space
  var pdCache = {}, pdCount = 0;
  function pieceData(p) {
    var key = p.k + '|' + p.x + ',' + p.y + ',' + p.z + '|' + p.sx + ',' + p.sy + ',' + p.sz + '|' + rmod(p.r) + (p.u ? 'u' : '') + '|' + (p.c | 0);
    var d = pdCache[key];
    if (d) return d;
    if (pdCount > 6000) { pdCache = {}; pdCount = 0; }
    var cells = cellsOf(p), kp = kindParts(p, cells), pm = kp.o.m, bt = new Batch(), mm = new THREE.Matrix4(), v = new THREE.Vector3(), j, k;
    for (j = 0; j < kp.parts.length; j++) { mm.multiplyMatrices(pm, kp.parts[j].m); bt.add(kp.parts[j].g, mm, kp.parts[j].c); }
    if (kp.dyn) for (j = 0; j < kp.dyn.length; j++) {
      var dd = kp.dyn[j], am = new THREE.Matrix4();
      v.fromArray(dd.at);
      if (dd.type === 'flame') { v.applyMatrix4(pm); am.makeTranslation(v.x, v.y, v.z); }
      else am.multiplyMatrices(pm, new THREE.Matrix4().makeTranslation(v.x, v.y, v.z));
      for (k = 0; k < dd.parts.length; k++) { mm.multiplyMatrices(am, dd.parts[k].m); bt.add(dd.parts[k].g, mm, dd.parts[k].c); }
    }
    var studs = [];
    for (j = 0; j < kp.studs.length; j++) { v.fromArray(kp.studs[j]).applyMatrix4(pm); studs.push(v.x, v.y, v.z); }
    d = { n: bt.n, pos: bt.pos ? bt.pos.slice(0, bt.n * 3) : new Float32Array(0), nor: bt.nor ? bt.nor.slice(0, bt.n * 3) : new Float32Array(0), col: bt.col ? bt.col.slice(0, bt.n * 3) : new Float32Array(0),
      cells: cells, studs: studs, hex: kp.hex,
      box: [p.x, p.y * LYv(), p.z, p.x + p.sx, (p.y + p.sy) * LYv() + STUD_H, p.z + p.sz] };
    pdCache[key] = d; pdCount++;
    return d;
  }
  function picHash(pieces, isNew) {
    var h = 2166136261 >>> 0;
    function mix(v) { h ^= (v | 0) & 0xffff; h = Math.imul(h, 16777619) >>> 0; h ^= ((v | 0) >>> 16); h = Math.imul(h, 16777619) >>> 0; }
    mix(pieces.length);
    for (var i = 0; i < pieces.length; i++) {
      var p = pieces[i] || {}, k = p.k || '';
      mix(p.x); mix(p.y); mix(p.z); mix(p.sx); mix(p.sy); mix(p.sz); mix(p.r); mix(p.u); mix(p.c); mix(k.length * 131 + k.charCodeAt(0) + (k.charCodeAt(2) || 0) * 7); mix(isNew[i] ? 1 : 0);
    }
    return h.toString(36) + ':' + pieces.length;
  }
  var picLRU = [], PIC_MAX = 48, asmLRU = [], ASM_MAX = 3;
  var occStamp = null, occOwner = null, occN = 0, stampN = 0;
  // assemble a step's model: two geometries sharing positions/normals (colours / piece ids), studs as two instanced meshes, boxes
  function assemble(pieces, isNew) {
    var rig = modelRig(), n = pieces.length, i, total = 0, ly = LYv(), GX = GXv(), GY = GYv(), GZ = GZv(), NCc = GX * GY * GZ;
    var data = new Array(n);
    for (i = 0; i < n; i++) { var p = pieces[i]; if (!p || !p.k) continue; data[i] = pieceData(p); total += data[i].n; }
    var pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), col = new Float32Array(total * 3), idc = new Float32Array(total * 3), o = 0;
    var all = new THREE.Box3(), nb = new THREE.Box3(), tb = new THREE.Box3(), tc = new THREE.Color();
    for (i = 0; i < n; i++) {
      var d = data[i]; if (!d) continue;
      pos.set(d.pos, o * 3); nor.set(d.nor, o * 3);
      var c = d.col, e = (o + d.n) * 3, q = o * 3, j;
      if (isNew[i]) col.set(c, q);
      else for (j = 0; j < d.n * 3; j++) col[q + j] = c[j] + (1 - c[j]) * 0.3;
      tc.set(idHex(i + 1));
      for (j = q; j < e; j += 3) { idc[j] = tc.r; idc[j + 1] = tc.g; idc[j + 2] = tc.b; }
      o += d.n;
      tb.min.set(d.box[0], d.box[1], d.box[2]); tb.max.set(d.box[3], d.box[4], d.box[5]);
      all.union(tb); if (isNew[i]) nb.union(tb);
    }
    var P = new THREE.BufferAttribute(pos, 3), N = new THREE.BufferAttribute(nor, 3);
    var gc = new THREE.BufferGeometry(); gc.setAttribute('position', P); gc.setAttribute('normal', N); gc.setAttribute('color', new THREE.BufferAttribute(col, 3));
    var gi = new THREE.BufferGeometry(); gi.setAttribute('position', P); gi.setAttribute('normal', N); gi.setAttribute('color', new THREE.BufferAttribute(idc, 3));
    // studs: hidden where another piece of this model fills the layer above
    if (!occStamp || occN !== NCc) { occStamp = new Int32Array(NCc); occOwner = new Int32Array(NCc); occN = NCc; stampN = 0; }
    stampN++;
    for (i = 0; i < n; i++) {
      if (!data[i]) continue;
      var cs = data[i].cells;
      for (var k = 0; k < cs.length; k++) { var cc = cs[k]; if (cc.x < 0 || cc.y < 0 || cc.z < 0 || cc.x >= GX || cc.y >= GY || cc.z >= GZ) continue; var ix = cc.x + GX * (cc.y + GY * cc.z); occStamp[ix] = stampN; occOwner[ix] = i; }
    }
    var st = [];
    for (i = 0; i < n; i++) {
      if (!data[i]) continue;
      var s = data[i].studs;
      for (var t = 0; t < s.length; t += 3) {
        var sx = Math.floor(s[t]), sy = Math.round(s[t + 1] / ly), sz = Math.floor(s[t + 2]);
        if (sx >= 0 && sy >= 0 && sz >= 0 && sx < GX && sy < GY && sz < GZ) { var ii = sx + GX * (sy + GY * sz); if (occStamp[ii] === stampN && occOwner[ii] !== i) continue; }
        st.push(s[t], s[t + 1], s[t + 2], i);
      }
    }
    var ns = st.length / 4, sGeo = ns > 1200 ? studLowGeometry() : studGeometry();
    var sc = null, si = null;
    if (ns) {
      sc = new THREE.InstancedMesh(sGeo, mats().stud, ns); si = new THREE.InstancedMesh(sGeo, new THREE.MeshBasicMaterial(), ns);
      var mm = new THREE.Matrix4(), c1 = new THREE.Color(), c2 = new THREE.Color();
      for (i = 0; i < ns; i++) {
        var pi = st[i * 4 + 3];
        mm.makeScale(STUD_R, STUD_H, STUD_R); mm.setPosition(st[i * 4], st[i * 4 + 1], st[i * 4 + 2]);
        sc.setMatrixAt(i, mm); si.setMatrixAt(i, mm);
        c1.set(data[pi].hex); if (!isNew[pi]) c1.lerp(new THREE.Color(1, 1, 1), 0.3);
        sc.setColorAt(i, c1); si.setColorAt(i, c2.set(idHex(pi + 1)));
      }
      sc.frustumCulled = si.frustumCulled = false;
    }
    var mc = new THREE.Mesh(gc, mats().plastic), mi = new THREE.Mesh(gi, rig.idMat);
    mc.frustumCulled = mi.frustumCulled = false;
    var gC = new THREE.Group(), gI = new THREE.Group(); gC.add(mc); gI.add(mi); if (sc) { gC.add(sc); gI.add(si); }
    if (all.isEmpty()) all.set(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 1, 1));
    return { gC: gC, gI: gI, all: all, nb: nb, tris: total / 3, studs: ns,
      dispose: function () { gc.dispose(); gi.dispose(); if (sc) { sc.dispose(); si.dispose(); si.material.dispose(); } } };
  }
  function getAsm(key, pieces, isNew) {
    for (var i = 0; i < asmLRU.length; i++) if (asmLRU[i].key === key) { var e = asmLRU.splice(i, 1)[0]; asmLRU.push(e); return e.a; }
    var a = assemble(pieces, isNew);
    asmLRU.push({ key: key, a: a });
    while (asmLRU.length > ASM_MAX) asmLRU.shift().a.dispose();
    return a;
  }
  /* the green base plate for booklet pictures: a flat slab with a line every 8 studs, so places can be counted in squares */
  var platePics = {};
  function platePic(w, d, b) {
    var k = w + 'x' + d + (b && b.id ? b.id : ''); if (platePics[k]) return platePics[k];
    var g = new THREE.Group();
    var slab = new THREE.Mesh(new THREE.BoxGeometry(w, 0.3, d), new THREE.MeshBasicMaterial({ color: 0x6fc07c }));
    slab.position.set(w / 2, -0.15, d / 2); g.add(slab);
    var side = new THREE.Mesh(new THREE.BoxGeometry(w + 0.5, 0.28, d + 0.5), new THREE.MeshBasicMaterial({ color: 0x2f7f3f }));
    side.position.set(w / 2, -0.17, d / 2); g.add(side);
    var pts = [], y = 0.02;
    var gof = gridOff(b);
    for (var x = gof.x || 8; x < w; x += 8) pts.push(x, y, 0, x, y, d);
    for (var z = gof.z || 8; z < d; z += 8) pts.push(0, y, z, w, y, z);
    var geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    g.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x2f7f3f })));
    /* version 18: the studs of the base plate, one per place, so a brick's place can be counted on the green too (the owner: the green of the
       booklet had no place marks). Flat colours as the slab has: a darker body and a lighter top; on a large plate only the tops. Not on the path. */
    try {
      var prS = null; if (b) { try { prS = pathRect(b, { w: w, d: d }); } catch (e) { prS = null; } }
      var spots = [], sx, sz;
      for (sx = 0; sx < w; sx++) for (sz = 0; sz < d; sz++) {
        if (prS && prS.w > 0 && prS.d > 0 && sx + 0.5 > prS.x0 && sx + 0.5 < prS.x0 + prS.w && sz + 0.5 > prS.z0 && sz + 0.5 < prS.z0 + prS.d) continue;
        spots.push(sx + 0.5, sz + 0.5);
      }
      var nS = spots.length / 2, mS = new THREE.Matrix4(), big = nS > 1600;
      var tops = new THREE.InstancedMesh(studCapGeometry(), new THREE.MeshBasicMaterial({ color: 0xbdf0c4 }), nS);
      var body = big ? null : new THREE.InstancedMesh(studLowGeometry(), new THREE.MeshBasicMaterial({ color: 0x2c8743 }), nS);
      for (var qi = 0; qi < nS; qi++) {
        mS.makeScale(STUD_R, STUD_H, STUD_R); mS.setPosition(spots[qi * 2], 0.03, spots[qi * 2 + 1]); tops.setMatrixAt(qi, mS);
        if (body) { mS.setPosition(spots[qi * 2], 0.02, spots[qi * 2 + 1]); body.setMatrixAt(qi, mS); }
      }
      tops.frustumCulled = false; tops.instanceMatrix.needsUpdate = true; tops.renderOrder = 1;
      if (body) { body.frustumCulled = false; body.instanceMatrix.needsUpdate = true; g.add(body); }
      g.add(tops);
    } catch (e) {}
    if (b) { try { var pr = pathRect(b, { w: w, d: d }); if (pr.w > 0 && pr.d > 0) { var pm = new THREE.Mesh(new THREE.BoxGeometry(pr.w, 0.06, pr.d), new THREE.MeshBasicMaterial({ color: 0xe6d3a3 })); pm.position.set(pr.x0 + pr.w / 2, 0.03, pr.z0 + pr.d / 2); g.add(pm); } } catch (e) {} }
    // the start of the path that leaves the plate at the front (the same path lies on the grass in the build view): it tells front from back
    if (b) { try {
      var gi = gateInfo(b, { w: w, d: d }), pr2 = pathRect(b, { w: w, d: d }), dr = gi.dir, L = 5, sx0, sz0, sw, sd;
      if (dr[0] !== 0) { sx0 = dr[0] > 0 ? w : -L; sz0 = pr2.z0; sw = L; sd = pr2.d; } else { sx0 = pr2.x0; sz0 = dr[1] > 0 ? d : -L; sw = pr2.w; sd = L; }
      var st = new THREE.Mesh(new THREE.BoxGeometry(sw, 0.1, sd), new THREE.MeshBasicMaterial({ color: 0xc8b283 }));
      st.position.set(sx0 + sw / 2, -0.2, sz0 + sd / 2); g.add(st);
      g.userData.ext = [sx0, sz0, sx0 + sw, sz0 + sd];
    } catch (e) {} }
    platePics[k] = g; return g;
  }
  function modelPicture(pieces, isNew) {
    var rig = modelRig(); if (!rig.ok) return null;
    pieces = Array.isArray(pieces) ? pieces.slice() : [];
    isNew = (isNew || []).slice();
    var mkey = picHash(pieces, isNew), lineCv = null;
    var bb0 = new THREE.Box3(), C8 = core(), spinNew = false;
    pieces.forEach(function (p, i) { if (p && isNew && isNew[i] && C8 && C8.KINDS && C8.KINDS[p.k] && C8.KINDS[p.k].spin) spinNew = true; });
    pieces.forEach(function (p) { if (p && p.k) { bb0.expandByPoint(new THREE.Vector3(p.x, p.y * LYv(), p.z)); bb0.expandByPoint(new THREE.Vector3(p.x + p.sx, (p.y + p.sy) * LYv() + STUD_H, p.z + p.sz)); } });
    if (bb0.isEmpty()) bb0.set(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 1, 1));
    function draw(canvas, yaw, pitch, dopts) {
      var W = canvas.width | 0, H = canvas.height | 0, stats = { px: {}, W: W, H: H, cached: false };
      if (!W || !H) return stats;
      var whole = !!(dopts && dopts.whole);
      var plate = dopts && dopts.plate && dopts.plate.w ? dopts.plate : null;   // show the green base plate (with its 8-stud squares) under the model
      if (plate) whole = true;
      var ck = mkey + '|' + W + 'x' + H + '|' + (+yaw).toFixed(3) + ',' + (+pitch).toFixed(3) + (whole ? 'w' : '') + (plate ? 'p' + plate.w + 'x' + plate.d + (plate.b && plate.b.id ? plate.b.id : '') : '');
      var ctx = canvas.getContext('2d');
      for (var ci = 0; ci < picLRU.length && !(dopts && dopts.zoom > 1.001); ci++) if (picLRU[ci].key === ck) {
        var hit = picLRU.splice(ci, 1)[0]; picLRU.push(hit);
        ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H); ctx.drawImage(hit.cv, 0, 0);
        stats.px = hit.px; stats.cached = true; stats.frame = hit.frame; return stats;
      }
      var A = getAsm(mkey, pieces, isNew);
      var cam = rig.cam, ctr = A.all.getCenter(new THREE.Vector3());
      var dir = new THREE.Vector3(Math.cos(pitch) * Math.cos(yaw), Math.sin(pitch), Math.cos(pitch) * Math.sin(yaw));
      cam.position.copy(ctr).addScaledVector(dir, 300); cam.up.set(0, 1, 0); cam.lookAt(ctr); cam.updateMatrixWorld();
      var inv = cam.matrixWorldInverse, v = new THREE.Vector3();
      function rect(b) {
        var r = [1e9, -1e9, 1e9, -1e9];
        for (var a = 0; a < 8; a++) {
          v.set(a & 1 ? b.max.x : b.min.x, a & 2 ? b.max.y : b.min.y, a & 4 ? b.max.z : b.min.z).applyMatrix4(inv);
          r[0] = Math.min(r[0], v.x); r[1] = Math.max(r[1], v.x); r[2] = Math.min(r[2], v.y); r[3] = Math.max(r[3], v.y);
        }
        return r;
      }
      var allB = A.all;
      if (plate) { allB = A.all.clone(); allB.expandByPoint(new THREE.Vector3(0, -0.3, 0)); allB.expandByPoint(new THREE.Vector3(plate.w, 0, plate.d)); var pgx = platePic(plate.w, plate.d, plate.b).userData.ext; if (pgx) { allB.expandByPoint(new THREE.Vector3(pgx[0], 0, pgx[1])); allB.expandByPoint(new THREE.Vector3(pgx[2], 0, pgx[3])); } ctr = allB.getCenter(new THREE.Vector3()); cam.position.copy(ctr).addScaledVector(dir, 300); cam.lookAt(ctr); cam.updateMatrixWorld(); inv = cam.matrixWorldInverse; }
      var asp = W / H, ra = rect(allB), hwA = Math.max((ra[1] - ra[0]) / 2, (ra[3] - ra[2]) / 2 * asp) * 1.04;
      var mx = (ra[0] + ra[1]) / 2, my = (ra[2] + ra[3]) / 2, hw = hwA, frame = 'whole';
      if (!whole && !A.nb.isEmpty() && hwA * 2 > 44) {
        var rn = rect(A.nb), hwN = Math.max((rn[1] - rn[0]) / 2, (rn[3] - rn[2]) / 2 * asp);
        // version 8: a step that adds windmill sails (a kind that turns) shows the whole model: the sail cross must be seen whole
        var longN = spinNew;
        if (hwN / hwA < 0.33 && !longN) {
          hw = Math.max(hwN * 2.4, hwA * 0.5); frame = 'zoom';
          var hh0 = hw / asp, nx = (rn[0] + rn[1]) / 2, ny = (rn[2] + rn[3]) / 2;
          mx = (ra[1] - ra[0]) > 2 * hw ? clampN(nx, ra[0] + hw, ra[1] - hw) : (ra[0] + ra[1]) / 2;
          my = (ra[3] - ra[2]) > 2 * hh0 ? clampN(ny, ra[2] + hh0, ra[3] - hh0) : (ra[2] + ra[3]) / 2;
        }
      }
      // the large picture can zoom in and move: zoom >= 1, panX/panY in half-frames (-1..1), y up
      var zoomed = dopts && dopts.zoom > 1.001;
      if (zoomed) { var hw0 = hw, hh0 = hw / asp; hw = hw0 / dopts.zoom; mx += (dopts.panX || 0) * hw0; my += (dopts.panY || 0) * hh0; }
      var hh = hw / asp;
      cam.left = mx - hw; cam.right = mx + hw; cam.top = my + hh; cam.bottom = my - hh; cam.near = 1; cam.far = 700; cam.updateProjectionMatrix();
      // lights follow the camera, so every picture is lit the same way (light from the upper left)
      var right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize();
      rig.key.position.copy(ctr).addScaledVector(dir, 40).addScaledVector(right, -22).add(new THREE.Vector3(0, 45, 0)); rig.key.target.position.copy(ctr);
      rig.fill.position.copy(ctr).addScaledVector(dir, 30).addScaledVector(right, 30); rig.fill.target.position.copy(ctr);
      var R3 = rig.r;
      R3.setSize(W, H, false);
      // 1. piece ids (for outlines)
      if (!rig.rt || rig.rt.width !== W || rig.rt.height !== H) { if (rig.rt) rig.rt.dispose(); rig.rt = new THREE.WebGLRenderTarget(W, H, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true }); }
      rig.idScene.add(A.gI);
      R3.setRenderTarget(rig.rt); R3.setClearColor(0x000000, 0); R3.clear(); R3.render(rig.idScene, cam);
      var buf = new Uint8Array(W * H * 4);
      R3.readRenderTargetPixels(rig.rt, 0, 0, W, H, buf);
      R3.setRenderTarget(null);
      rig.idScene.remove(A.gI);
      var ids = new Int32Array(W * H), n = pieces.length, k, px = stats.px;
      for (var yy = 0; yy < H; yy++) {
        var src = (H - 1 - yy) * W;   // render targets are bottom-up
        for (var xx = 0; xx < W; xx++) {
          k = (src + xx) * 4;
          var id = (buf[k + 3] > 128 && buf[k + 2] > 100 && buf[k + 2] < 164) ? ((buf[k] >> 3) + 32 * (buf[k + 1] >> 3)) : (buf[k + 3] > 128 ? -1 : 0);
          if (id > n) id = -1;
          ids[yy * W + xx] = id;
          if (id > 0 && isNew[id - 1]) px[id - 1] = (px[id - 1] || 0) + 1;
        }
      }
      // 2. the outlines: where the piece under a pixel changes; dark around new pieces, faint elsewhere
      lineCv = lineCv || document.createElement('canvas');
      lineCv.width = W; lineCv.height = H;
      var lc = lineCv.getContext('2d'), img = lc.createImageData(W, H), d = img.data;
      function mark(p, strong) {
        var o = p * 4;
        if (strong) { d[o] = 22; d[o + 1] = 26; d[o + 2] = 34; d[o + 3] = 245; }
        else if (d[o + 3] < 200) { d[o] = 70; d[o + 1] = 74; d[o + 2] = 84; d[o + 3] = 95; }
      }
      for (var y2 = 0; y2 < H; y2++) for (var x2 = 0; x2 < W; x2++) {
        var p0 = y2 * W + x2, a0 = ids[p0];
        for (var t = 0; t < 2; t++) {
          if (t === 0 && x2 === W - 1) continue;
          if (t === 1 && y2 === H - 1) continue;
          var p1 = t === 0 ? p0 + 1 : p0 + W, a1 = ids[p1];
          if (a0 === a1 || (a0 < 0 && a1 < 0)) continue;
          var strong = (a0 > 0 && isNew[a0 - 1]) || (a1 > 0 && isNew[a1 - 1]);
          if (a0 !== 0) mark(p0, strong);
          if (a1 !== 0) mark(p1, strong);
        }
      }
      lc.putImageData(img, 0, 0);
      // 3. the colour picture, then the outlines on top
      var pg = plate ? platePic(plate.w, plate.d, plate.b) : null;
      if (pg) rig.scene.add(pg);
      rig.scene.add(A.gC);
      R3.setClearColor(0x000000, 0); R3.clear(); R3.render(rig.scene, cam);
      rig.scene.remove(A.gC);
      if (pg) rig.scene.remove(pg);
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H);
      ctx.save(); ctx.shadowColor = 'rgba(40,36,60,.28)'; ctx.shadowBlur = Math.max(2, W / 90); ctx.shadowOffsetY = Math.max(1, W / 200);
      ctx.drawImage(rig.cv, 0, 0, W, H); ctx.restore();
      ctx.drawImage(lineCv, 0, 0);
      // keep a copy for the next request of the same picture
      if (zoomed) { stats.frame = frame; return stats; }   // zoomed views are not kept
      var keepCv = document.createElement('canvas'); keepCv.width = W; keepCv.height = H; keepCv.getContext('2d').drawImage(canvas, 0, 0);
      picLRU.push({ key: ck, cv: keepCv, px: px, frame: frame });
      while (picLRU.length > PIC_MAX) picLRU.shift();
      stats.frame = frame; stats.tris = A.tris; stats.studs = A.studs;
      return stats;
    }
    function dispose() { /* geometry stays in the shared cache (the last few models); nothing to free per handle */ }
    return { draw: draw, dispose: dispose, box: [bb0.min.x, bb0.min.y, bb0.min.z, bb0.max.x, bb0.max.y, bb0.max.z] };
  }
  function clampN(v, a, b) { return v < a ? a : v > b ? b : v; }

  /* ---------- public: cityPicture(state, w, h) -> canvas ----------
     A bird's-eye picture of the whole city for the home screen, drawn with the shared offscreen renderer. One canvas per size, kept and returned
     again; it is redrawn (in place) only when some set's pieces or the day/night setting changed. */
  var cpic = { city: null, byKey: {} };
  // does any set of the city have a clock dial in its place (so its picture changes with the time)?
  function clockShown(state, city) {
    var C = core(); if (!C || !C.clockDials || !C.cityPieces) return false;
    try { return C.cityPieces(state, cityDef(city)).some(function (e) { return e.building.clock && C.clockDials(e.building, e.pieces).length > 0; }); } catch (e) { return false; }
  }
  function cityPicture(state, w, h, city) {
    w = Math.max(16, w | 0 || 640); h = Math.max(16, h | 0 || 400);
    var CY = cityDef(city), mapId = CY && CY.id || 'home', sizeKey = mapId + ':' + w + 'x' + h;   // version 15: one picture per map and size
    var entry = cpic.byKey[sizeKey];
    if (!entry) { var cv = document.createElement('canvas'); cv.width = w; cv.height = h; entry = cpic.byKey[sizeKey] = { cv: cv, sig: null }; }
    var C = core(), sig = '';
    try { (C && C.cityPieces ? C.cityPieces(state, CY) || [] : []).forEach(function (e) { sig += (e.plot && e.plot.id) + ':' + picHash(e.pieces || [], []) + ';'; }); } catch (er) { sig = 'x'; }
    var night = !!(state && state.day === false);
    sig += night ? 'n' : 'd';
    sig += langNow();
    try { (C.BUILDINGS || []).forEach(function (b) { var q = b.vehicle && C.vehicleState(state, b.id); if (q && (q.city || 'home') === mapId) sig += b.id + JSON.stringify(q); }); } catch (er) { sig += 'v'; }   // version 10: a boat moored elsewhere; version 16: the vehicles in this map
    if (clockShown(state, CY)) { var ct = clockNow(); sig += 'c' + ct.h + ':' + ct.m; }   // version 13: a placed clock dial shows the time
    if (entry.sig === sig) return entry.cv;
    var rig = modelRig(), ctx = entry.cv.getContext('2d');
    if (!CY || !rig.ok) {
      ctx.fillStyle = '#7fb069'; ctx.fillRect(0, 0, w, h); entry.sig = sig; return entry.cv;
    }
    if (cpic.city && cpic.map !== mapId) { cpic.scene.remove(cpic.city.group); cpic.city.dispose(); cpic.city = null; }   // only one map is kept built
    if (!cpic.city) {
      cpic.city = makeCity(state, { shadows: false, lights: false, nearStuds: false, city: CY });
      cpic.map = mapId;
      cpic.scene = new THREE.Scene();
      cpic.scene.add(cpic.city.group);
      cpic.hemi = new THREE.HemisphereLight(0xeaf4ff, 0x6a8a52, 0.7); cpic.scene.add(cpic.hemi);
      cpic.sun = new THREE.DirectionalLight(0xfff1dc, 0.8); cpic.sun.position.set(-0.45, 0.62, 0.64).multiplyScalar(100); cpic.scene.add(cpic.sun);
      cpic.cam = new THREE.PerspectiveCamera(32, 1, 5, 3000);
      cpic.lang = langNow();
    } else cpic.city.rebuild(state);
    if (cpic.lang !== langNow()) { cpic.city.relabel(); cpic.lang = langNow(); }
    // frame the plots and roads (not the whole sea), seen from the south, high up, looking down at about 55 degrees
    var bx0 = 1e9, bz0 = 1e9, bx1 = -1e9, bz1 = -1e9;
    [].concat(CY.plots || [], CY.road || [], CY.lawn || []).forEach(function (r) { bx0 = Math.min(bx0, r.x); bz0 = Math.min(bz0, r.z); bx1 = Math.max(bx1, r.x + r.w); bz1 = Math.max(bz1, r.z + r.d); });
    bx0 -= 6; bz0 -= 6; bx1 += 6; bz1 += 6;
    var cx = (bx0 + bx1) / 2, cz = (bz0 + bz1) / 2, cam = cpic.cam;
    cam.aspect = w / h;
    var pitch = 0.96, dist = 10, v = new THREE.Vector3();
    for (var it = 0; it < 200; it++) {
      dist = 40 + it * 8;
      cam.position.set(cx, Math.sin(pitch) * dist, cz + Math.cos(pitch) * dist); cam.lookAt(cx, 0, cz); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
      var ok = true;
      [[bx0, bz0], [bx1, bz0], [bx0, bz1], [bx1, bz1]].forEach(function (q) { v.set(q[0], 0, q[1]).project(cam); if (Math.abs(v.x) > 0.97 || Math.abs(v.y) > 0.95) ok = false; v.set(q[0], 10, q[1]).project(cam); if (Math.abs(v.y) > 0.97) ok = false; });
      if (ok) break;
    }
    cpic.city.group.traverse(function (o) { if (o.name === 'hills') o.visible = false; });
    var nt = night ? 1 : 0;
    cpic.city.update(1, { night: nt, camera: cam, focus: { x: cx, z: cz } });
    cpic.hemi.intensity = night ? 0.28 : 0.7; cpic.sun.intensity = night ? 0.2 : 0.8; cpic.sun.color.set(night ? 0xb4c8ff : 0xfff1dc);
    var R3 = rig.r;
    R3.setRenderTarget(null); R3.setSize(w, h, false);
    R3.setClearColor(night ? 0x1b2a48 : 0xcfe6f7, 1); R3.clear(); R3.render(cpic.scene, cam);
    R3.setClearColor(0x000000, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, w, h); ctx.drawImage(rig.cv, 0, 0, w, h);
    entry.sig = sig;
    return entry.cv;
  }

  BF.render = {
    infoPicture: infoPicture,
    buildWorld: buildWorld, makePiece: makePiece, drawIcon: drawIcon, makeGround: makeGround, makeSky: makeSky,
    setQuality: setQuality, quality: quality, modelPicture: modelPicture,
    makeCity: makeCity, cityPicture: cityPicture, clockShown: clockShown, mapIcon: mapIcon, _clockAt: clockAt, leanOf: leanOf, cityGround: cityGround, plotRaise: plotRaise, _cityTop: cityTop, _cityWet: cityWet,
    _autoDown: _autoDown, _cellsOf: cellsOf, _colorHex: colorHex, _studGeometry: studGeometry, _chamferBox: chamferBox, _mats: mats, _gateInfo: gateInfo
  };
})();
