/* Bricks World - game core (BF.core). No DOM, no THREE; also usable from Node.
   Space: right-handed, +X east, +Y up, +Z south. Cell (x,y,z): x,z in studs, y in LAYERS (one plate; a brick is 3 layers; LY = 1/3).
   piece = { k, x, y, z, sx, sy, sz, r, u, c }: min corner, box AFTER orientation, r = direction (0 +X, 1 +Z, 2 -X, 3 -Z), u = upside-down, c = colour.
   pieceCells(piece) is the single source of truth for which cells a piece fills.

   Orientation rule for shaped pieces (render must match): a shape is defined at r=0 in a local frame
   i = along the piece's direction (0..L-1, L = sx at r=0), dy = up (0..sy-1), j = across (0..W-1, W = sz at r=0).
   World offset of local (i, dy, j):  r0: (i, j)   r1: x = W-1-j, z = i   r2: x = L-1-i, z = W-1-j   r3: x = j, z = L-1-i
   This is a turn of -r*90 degrees about +Y (three.js: mesh.rotation.y = -r * Math.PI / 2 about the box centre).
   u = 1 (flip kinds only) mirrors the shape top to bottom. */
var BF = (typeof window !== 'undefined') ? (window.BF = window.BF || {}) : {};
(function () {
  'use strict';
  var GX = 72, GY = 120, GZ = 72, LY = 1 / 3, NC = GX * GY * GZ;   // version 3: the volume grew from 48 x 96 x 48
  var BODY_W = 2, BODY_H = 14, STEP_UP = 3;      // walk figure in cells (1.6 studs wide -> 2, 13.5 layers tall -> 14), climbs 1 brick

  var COLORS = [
    { name: 'White plaster', hex: '#f2eee4' }, { name: 'Light stone', hex: '#cdc6b6' }, { name: 'Stone grey', hex: '#9b9c98' },
    { name: 'Dark stone', hex: '#5e6168' }, { name: 'Sand', hex: '#d8bd84' }, { name: 'Brick red', hex: '#a4442f' },
    { name: 'Roof red', hex: '#c4372a' }, { name: 'Dark wood brown', hex: '#5a3a24' }, { name: 'Black', hex: '#24262b' },
    { name: 'Forest green', hex: '#2f6b3c' }, { name: 'Sky blue', hex: '#6ea8dc' }, { name: 'Yellow', hex: '#f2c230' },
    { name: 'Lead grey', hex: '#68727e' },  // version 4: the dome of Kiz Kulesi
    { name: 'Old stone', hex: '#b8ab92' },  // version 5: the grey-beige rubble stone of Galata Kulesi
    { name: 'Limestone', hex: '#ece6d8' },  // version 7: the pale lioz limestone of Belém Tower
    { name: 'Thatch brown', hex: '#54463a' },  // version 8: the reed thatch and the cap of the Kinderdijk windmill
    { name: 'Cream', hex: '#efe5c8' },         // version 8: the windmill's sails
    { name: 'Sea blue', hex: '#2d6cb5' },      // version 10: the hull of the fishing boat
    { name: 'Orange', hex: '#ee7420' }         // version 17: the body of the little plane
  ];
  var C_WHITE = 0, C_LIGHT = 1, C_GREY = 2, C_DARK = 3, C_SAND = 4, C_ROOF = 6, C_WOOD = 7, C_BLACK = 8;
  var GROUPS = ['Bricks', 'Plates', 'Slopes and roofs', 'Arches and windows', 'Details'];

  /* ---------------- kinds ----------------
     sizes are [sx, sy (layers), sz] at r=0. Extra fields beyond the contract:
       rot   = how many r values are different (1: no turn, 2: r is 0/1 = along X / along Z, 4: four directions)
       shape = one line for the renderer saying what is filled */
  function K(id, name, group, sizes, rot, flip, colorable, desc, shape) {
    return { id: id, name: name, group: group, sizes: sizes, turn: rot > 1, flip: flip, colorable: colorable, desc: desc, rot: rot, shape: shape };
  }
  function B3(list) { return list.map(function (s) { return [s[0], 3, s[1]]; }); }
  function P1(list) { return list.map(function (s) { return [s[0], 1, s[1]]; }); }
  var KINDS = {
    brick: K('brick', 'Brick', 'Bricks', B3([[1,1],[2,1],[3,1],[4,1],[6,1],[8,1],[2,2],[3,2],[4,2],[6,2],[8,2]]), 2, false, true,
      'The basic building block. Walls are made of rows of bricks.', 'full box'),
    column: K('column', 'Round column', 'Bricks', [[1,3,1],[1,6,1],[1,9,1],[1,12,1]], 1, false, true,
      'A round pillar, one stud thick and 1 to 4 bricks tall.', 'full box, drawn as an upright cylinder'),
    crenel: K('crenel', 'Battlement', 'Bricks', [[4,9,1],[2,9,1]], 4, false, true,
      'The top of a castle wall: a solid lower part with two raised teeth to hide behind.',
      'dy 0-5 full; dy 6-8 only at even i (1x4: i = 0 and 2, two merlons; 1x2: i = 0, one merlon). Turn twice to move the teeth one stud along'),
    stair: K('stair', 'Stairs', 'Bricks', [[3,9,2]], 4, false, true,
      'Three steps in one piece, solid underneath. It climbs toward the side it faces.',
      'column i is 3*(i+1) layers tall: rises 1 brick per stud toward r'),
    plate: K('plate', 'Plate', 'Plates', P1([[1,1],[2,1],[3,1],[4,1],[6,1],[8,1],[2,2],[3,2],[4,2],[6,2],[8,2],[4,4],[8,4],[8,6],[8,8],[16,8],[16,16],[10,2],[12,2]]), 2, false, true,
      'A thin flat piece, a third of a brick tall. Big plates make floors and bases.', 'full box'),
    tile: K('tile', 'Smooth tile', 'Plates', P1([[2,1],[2,2],[4,2]]), 2, false, true,
      'A thin plate with a smooth top, for floors and roads.', 'full box, no studs'),
    slope: K('slope', 'Slope', 'Slopes and roofs', [[2,3,1],[2,3,2],[3,3,2],[3,3,4]], 4, true, true,
      'A brick with a slanted top that falls toward the side it faces. Flip it to slant the bottom.',
      'full height over i=0, then falls to a 1-layer lip at the far end; a cell is filled when its centre is under the slant'),
    roof: K('roof', 'Steep roof', 'Slopes and roofs', [[2,6,1],[2,6,2],[2,6,4]], 4, true, true,
      'A steep roof piece, two bricks tall, that falls toward the side it faces.',
      'like slope: full height over i=0, falling to a 1-layer lip at i=L; cells under the slant'),
    ridge: K('ridge', 'Roof ridge', 'Slopes and roofs', [[2,6,2],[4,6,2],[4,3,2]], 2, false, true,
      'The peak of a roof: it falls both ways across its length.',
      'triangle across j with the apex at the middle; cells whose centre is under it (lower half)'),
    cone: K('cone', 'Cone', 'Slopes and roofs', [[2,6,2],[4,9,4],[6,12,6]], 1, false, true,
      'A round pointed roof for the top of a tower.',
      'round, narrowing to a point at the top; a cell is filled when its centre is inside the cone'),
    arch: K('arch', 'Arch', 'Arches and windows', [[4,6,1],[6,6,1],[8,9,1]], 2, false, true,
      'A brick bridge with an opening underneath: the top of a gate or a passage.',
      'top 3 layers full; below them only the end legs i=0 and i=L-1; the 1x8 also fills i=1 and i=6 at dy 3-5 (the curve)'),
    window: K('window', 'Window', 'Arches and windows', [[2,6,1],[2,12,1]], 2, false, true,
      'A window frame two bricks tall that you can look through.', 'dy 0 and dy 5 full (sill and lintel); dy 1-4 open'),
    door: K('door', 'Doorway', 'Arches and windows', [[4,15,1]], 2, false, true,
      'A doorway five bricks tall. The door stands open, so you can walk through.', 'i=0 and i=3 full (posts), dy 14 full (lintel); i=1-2 open below'),
    fence: K('fence', 'Railing', 'Details', [[2,6,1],[4,6,1]], 2, false, true,
      'A low railing that stops you from falling off a walkway.', 'full box, drawn as posts and rails'),
    torch: K('torch', 'Wall torch', 'Details', [[1,3,1]], 4, false, false,
      'A torch on a bracket. Fix it to a wall; it glows at night.', 'full box; the bracket is on the side away from r (against the wall), the flame leans toward r'),
    flag: K('flag', 'Flag', 'Details', [[3,12,1],[4,12,2]], 4, false, true,
      'A pole with a flag on top. The flag flies toward the side it faces.',
      'only the pole is filled (i < W, all layers: 1 cell for the 1x3, 2x2 for the 2x4 whose pole stands at the centre of its 2x2); the cloth is not solid'),
    // version 4 (Kiz Kulesi): three new kinds
    corner: K('corner', 'Angled corner', 'Bricks', [[2,3,2],[2,12,2]], 4, false, true,
      'A 2x2 brick with one corner cut off at an angle, for eight-sided walls.',
      'all cells but the cut corner (local i=0, j=0; at r=0 that is the min-x, min-z corner); drawn cut along i+j=1.7, studs on the three filled cells'),
    dome: K('dome', 'Dome', 'Slopes and roofs', [[10,3,10],[8,12,8]], 1, false, true,
      'Curved roof pieces: a wide brim for the eaves and a round dome that sits on it.',
      'round, centred on the box: 10x10 brim r<=4.4 / 5.3 / 4.4 per layer; 8x8 dome r = 4*(0.2+0.8*(1-t^1.8)^1.3), t = (dy+0.5)/12'),
    spire: K('spire', 'Spire', 'Details', [[2,9,2]], 1, false, true,
      'A slender pointed spire with golden balls, for the very top of a dome.', 'full box, drawn as a round base and a thin tapering pole at the centre of the 2x2'),
    // version 5 (Galata Kulesi): three new kinds; the shapes of every curve and rail size are in CURVE below
    curve: K('curve', 'Curved piece', 'Bricks', [[6,3,6],[10,3,10],[6,6,6],[6,12,6],[12,15,6],[6,1,6],[8,1,8],[6,3,2],[6,6,2]], 4, false, true,
      'Curved bricks and plates for a round tower: quarter and half rings, a doorway, arched windows and flat rings.',
      'a part of a ring round a centre outside or at the edge of the box: the cells whose centre lies between two radii and two angles (CURVE); openings are open below their top'),
    roofsec: K('roofsec', 'Cone section', 'Slopes and roofs', [[10,3,10],[8,3,8],[6,3,6]], 1, false, true,
      'A ring of a round pointed roof. Stack them, widest first, and put a cone on top.',
      'a round ring 2 studs thick, centred on the box, narrowing by 1 stud of radius over its height; a cell is filled when its centre is inside'),
    rail: K('rail', 'Curved railing', 'Details', [[8,6,8]], 4, false, true,
      'A quarter of a round railing for a balcony.', 'the cells between radius 7 and 8 of a quarter circle whose centre is the min corner at r=0; drawn as posts and curved rails'),
    // version 7 (Belém Tower): two new kinds; both are round or four-sided alike, so a turn never changes them
    turret: K('turret', 'Round turret', 'Slopes and roofs', [[2,12,2]], 1, false, true,
      'A small round watch turret with a ribbed dome on top, for the corners of walls.',
      'round body r 0.95 on the 2x2 up to 3 layers below the top (all four cells), then the dome: a layer is filled where turretDomeR(t) covers the cell centres (0.71 from the axis)'),
    shield: K('shield', 'Shield battlement', 'Bricks', [[1,3,1]], 1, false, true,
      'A battlement tooth shaped like a shield, with a cross on each face.',
      'full 1x1 box one brick tall; drawn as a shield on all four sides (flat top, pointed foot) with a stud on top'),
    // version 8 (Kinderdijk windmill): three new kinds; the shapes of every thatch size are in THATCH below
    thatch: K('thatch', 'Sloped wall', 'Bricks', [[5,15,5],[6,15,3],[5,12,5],[4,12,3],[4,9,4],[4,9,3]], 4, false, true,
      'Thatched wall pieces that lean inward: corners and sides of an eight-sided windmill body.',
      'a part of an eight-sided ring that narrows by one stud on every side over its height, two studs thick (THATCH); a cell is filled when its centre is inside'),
    cap: K('cap', 'Windmill cap', 'Slopes and roofs', [[12,6,14]], 2, false, true,
      'The rounded, boat-shaped cap on top of a windmill. It carries the sails.',
      'a rounded boat: at height fraction t the plan is a superellipse (power 4) with half-width sqrt(1-t^2) and half-length 1-0.3t^2; looks the same turned twice'),
    sail: K('sail', 'Windmill sail', 'Details', [[17,6,1],[2,6,1]], 2, false, true,
      'A long lattice sail, and the hub the four sails hang on. Turn a sail to stand it up.',
      'full box. Turning works in the sail\'s own upright plane (plane): turned, a 17x6x1 lying sail becomes 2x51x1 standing; the 2x6x1 hub looks the same both ways')    ,
    // version 9 (Leaning Tower of Pisa): one new kind; its cells are in ARCADE below
    arcade: K('arcade', 'Arcade', 'Arches and windows', [[8,3,8]], 4, false, true,
      'A quarter of a ring of small round arches. It rests on five round columns and carries the next ring.',
      'the cells between radius 7 and 8 of a quarter circle whose centre is the min corner at r=0: the top layer all of them, the two layers below only the five leg cells over its columns (ARCADE.legs)'),
    // version 10 (the fishing boat): two new kinds
    bow: K('bow', 'Bow piece', 'Bricks', [[4,4,8],[4,1,8],[4,3,8]], 4, false, true,
      'The pointed front of a boat. Stack them: a low one, a thin one for the stripe, and a top one.',
      'the plan of a pointed bow toward r, 8 wide at its back: a cell is filled when its centre is within bowHalf(i) of the middle line (bowHalf in core); vertical sides'),
    wheel: K('wheel', 'Ship\'s wheel', 'Details', [[1,6,2]], 2, false, true,
      'A wooden steering wheel on a short post, for the helm of a boat.',
      'full box; drawn as a spoked wheel standing across the piece (its axle along the piece\'s direction) on a small post; looks the same turned twice'),
    // version 11 (the little car): three new kinds
    tyre: K('tyre', 'Wheel', 'Details', [[2,6,1]], 2, false, true,
      'A round wheel with a rubber tyre and a hub, for a car. It stands on its edge.',
      'full box; drawn as a round tyre 2 studs across standing in the piece\'s length and height (its axle across the piece), a light hub on the outside faces; looks the same turned twice'),
    screen: K('screen', 'Windscreen', 'Arches and windows', [[1,6,4]], 4, false, true,
      'A clear windscreen in a frame, leaning back, for the front of a car. Its front faces the way you turn it.',
      'full box; drawn as a frame with clear glass that leans back from the side it faces (r) toward the other side'),
    steer: K('steer', 'Steering wheel', 'Details', [[1,3,2]], 4, false, true,
      'A small steering wheel on a short column, for a car. It looks back, toward the driver.',
      'full box; drawn as a column on a foot and a round wheel at its top, tilted to face away from r (toward the driver)'),
    // version 11 (the owner's addition): the car's number plate, printed
    numplate: K('numplate', 'Number plate', 'Details', [[1,3,2]], 4, false, true,
      'A 1 x 2 brick with a printed number plate, 06 BK 06, on the side it faces: one for the front of the car and one for the back.',
      'full box; the face toward r carries a Turkish number plate print (white plate, black "06 BK 06", a blue strip with "TR" at its left)'),
    // version 13 (Big Ben): one new kind
    dial: K('dial', 'Clock dial', 'Arches and windows', [[6,18,1]], 2, false, false,
      'A big round clock face in a dark frame with gold. It stands in a wall like a window.',
      'full box; both big faces carry the same dial: a white disc with a gold rim and hour marks in a dark square frame with a gold edge; looks the same turned twice. Its two hands (ten past ten) are parts marked `hand`: the city leaves them out and draws moving ones (building.clock)'),
    // version 17 (the little plane): one new kind
    prop: K('prop', 'Propeller', 'Details', [[1,15,2]], 2, false, true,
      'A propeller with two blades on a round hub, for the nose of a plane.',
      'full box; drawn as two twisted blades standing up and down with light tips and a round metal hub (its axle along the piece\'s direction); looks the same turned twice. It turns when the plane\'s engine runs (render.js buildCar)')
  };
  // version 8: a sail turns in its own plane (about the axis toward the viewer), not about the vertical: turned, its box is
  // [sy / 3, sx * 3, sz] (one stud = three layers), so a lying sail (17 studs long, 2 studs wide) stands up 51 layers tall
  KINDS.sail.plane = true;
  KINDS.sail.spin = true;          // turns slowly round the building's axis in walk mode (building.spin)
  KINDS.sail.walkThrough = true;   // never stops the walker (it turns): left out of the walk collision
  KINDS.sail.sizeNames = { '2x6x1': ['sail hub', 'kanat göbeği'] };
  KINDS.cone.sizes.push([4,6,4]);      // version 5: the top of the Galata roof (same slope as the cone sections)
  KINDS.spire.sizes.push([2,6,2]);     // version 5: the gold finial of Galata Kulesi
  KINDS.corner.sizes.push([2,1,2]);    // version 7: an angled plate, for the deck of Belém Tower's bastion along its slanted walls
  // version 10: the bow's half width at distance t (studs) from its back, of a bow L long and W wide: an ogive that closes to a point
  function bowHalf(t, L, W) { var u = t / L; return u >= 1 ? 0 : (W / 2) * (1 - u * u); }
  KINDS.column.sizes.push([1,15,1]);   // version 9: the tall columns of the ground floor arcade of Pisa (the door passes between two of them)
  /* Curved pieces (version 5). Each size is a part of a ring at r=0: ring centre (cx, cz) in the box (in studs from its min corner, a stud corner),
     radii r0..r1, angles a0..a1 in degrees measured from +i toward +j (at r=0: from +x toward +z, so 90 = south). A cell is filled when its centre
     is inside. open: arched openings { c: centre angle, w: half width in degrees for cells, d: half width in studs for drawing, y0, y1: open layers }.
     flat: a plate (inner edge drawn along its cells). Turning the piece r times adds 90*r degrees. */
  var CURVE = {
    '6x3x6': { name: 'quarter ring', r0: 5, r1: 6, a0: 0, a1: 90 },
    '10x3x10': { name: 'half ring', r0: 5, r1: 6, a0: -45, a1: 135 },
    '6x6x6': { name: 'quarter ring with a window', r0: 5, r1: 6, a0: 0, a1: 90, open: [{ c: 45, w: 9, d: 0.75, y0: 0, y1: 3 }] },
    '6x12x6': { name: 'arched windows', r0: 4, r1: 6, a0: 0, a1: 90, open: [{ c: 33.75, w: 11.25, d: 0.95, y0: 0, y1: 9 }, { c: 78.75, w: 11.25, d: 0.95, y0: 0, y1: 9 }] },
    '12x15x6': { name: 'doorway', r0: 5, r1: 6, a0: 0, a1: 180, open: [{ c: 90, w: 10, d: 1, y0: 0, y1: 14 }] },
    '6x1x6': { name: 'flat ring', r0: 5, r1: 6, a0: 0, a1: 90, flat: true },
    '8x1x8': { name: 'balcony', r0: 4, r1: 8, a0: 0, a1: 90, flat: true },
    '6x3x2': { name: 'small bow', r0: 3, r1: 4, a0: 45, a1: 135, incl: true },
    '6x6x2': { name: 'small bow with a window', r0: 3, r1: 4, a0: 45, a1: 135, incl: true, open: [{ c: 90, w: 10, d: 0.95, y0: 0, y1: 4 }] },
    'rail8x6x8': { name: 'railing', r0: 7, r1: 8, a0: 0, a1: 90, rail: true }
  };
  (function () {   // the cells of each curve at r=0 and its ring centre in the box
    Object.keys(CURVE).forEach(function (key) {
      var c = CURVE[key], R = Math.ceil(c.r1) + 1, cells = [], mi = 1e9, mj = 1e9, Mi = -1e9, Mj = -1e9;
      for (var a = -R; a < R; a++) for (var b = -R; b < R; b++) {
        var u = a + 0.5, v = b + 0.5, d = Math.sqrt(u * u + v * v);
        if (d < c.r0 - 1e-9 || d > c.r1 + 1e-9) continue;
        var t = Math.atan2(v, u) * 180 / Math.PI; while (t < c.a0 - 1e-6) t += 360; while (t > c.a0 + 360 - 1e-6) t -= 360;
        if (c.incl ? t > c.a1 + 1e-6 : t > c.a1 - 1e-6) continue;
        cells.push([a, b, t]); mi = Math.min(mi, a); mj = Math.min(mj, b); Mi = Math.max(Mi, a); Mj = Math.max(Mj, b);
      }
      c.cx = 0 - mi; c.cz = 0 - mj; c.L = Mi - mi + 1; c.W = Mj - mj + 1;
      c.cells = cells.map(function (q) { return [q[0] - mi, q[1] - mj, q[2]]; });
    });
  })();
  function curveSpec(k, L, H, W) { return CURVE[(k === 'rail' ? 'rail' : '') + L + 'x' + H + 'x' + W] || null; }
  function curveOpen(c, t, dy) {
    if (!c.open) return false;
    for (var i = 0; i < c.open.length; i++) { var o = c.open[i]; if (dy >= o.y0 && dy < o.y1 && Math.abs(t - o.c) <= o.w + 1e-9) return true; }
    return false;
  }
  /* The arcade (version 9): a quarter of the ring between radius 7 and 8 round a stud corner (the box's min corner at r=0, angles 0..90
     from +x toward +z). n = 20 columns stand round a whole ring, at angles 9 + 18k degrees: each quarter rests on five of them (legs:
     the ring cell nearest to each column's ideal spot at radius 7.5). Filled: the top layer of every ring cell; below it only the legs. */
  var ARCADE = { r0: 7, r1: 8, a0: 0, a1: 90, n: 20, cx: 0, cz: 0, L: 8, W: 8, H: 3 };
  (function () {
    var cells = [], legs = [];
    for (var a = 0; a < 8; a++) for (var b = 0; b < 8; b++) { var d = Math.hypot(a + 0.5, b + 0.5); if (d >= 7 - 1e-9 && d <= 8 + 1e-9) cells.push([a, b, Math.atan2(b + 0.5, a + 0.5) * 180 / Math.PI]); }
    for (var k = 0; k < ARCADE.n / 4; k++) {
      var t = (k + 0.5) * 360 / ARCADE.n * Math.PI / 180, px = 7.5 * Math.cos(t), pz = 7.5 * Math.sin(t), best = null, bd = 1e9;
      cells.forEach(function (q) { var dd = Math.hypot(q[0] + 0.5 - px, q[1] + 0.5 - pz); if (dd < bd) { bd = dd; best = q; } });
      legs.push([best[0], best[1], best[2]]);
    }
    ARCADE.cells = cells; ARCADE.legs = legs;
  })();
  function arcadeLeg(i, j) { for (var k = 0; k < ARCADE.legs.length; k++) if (ARCADE.legs[k][0] === i && ARCADE.legs[k][1] === j) return true; return false; }
  /* Sloped thatch walls (version 8). Each size is a part of one level of the windmill's eight-sided body: the level's outer square is W studs
     at its foot and narrows by one stud on every side over the piece's height (so W - 2 at its top); the eight sides lie on a regular
     octagon (apothem a = W/2 - t at height fraction t), the wall is T = 2 studs thick (inner octagon apothem a - 2). At r=0 the piece's
     box sits at (ox, oz) in the level's square: a corner piece at the north-west corner, a side piece on the north side. */
  var THATCH = {
    '5x15x5': { W: 16, T: 2, ox: 0, oz: 0, name: 'corner' }, '6x15x3': { W: 16, T: 2, ox: 5, oz: 0, name: 'side' },
    '5x12x5': { W: 14, T: 2, ox: 0, oz: 0, name: 'corner' }, '4x12x3': { W: 14, T: 2, ox: 5, oz: 0, name: 'side' },
    '4x9x4': { W: 12, T: 2, ox: 0, oz: 0, name: 'corner' }, '4x9x3': { W: 12, T: 2, ox: 4, oz: 0, name: 'side' }
  };
  function thatchSpec(L, H, W) { return THATCH[L + 'x' + H + 'x' + W] || null; }
  function octIn(du, dv, a) { du = Math.abs(du); dv = Math.abs(dv); return a > 0 && du <= a + 1e-9 && dv <= a + 1e-9 && du + dv <= a * Math.SQRT2 + 1e-9; }
  // is the point (u, v) of the level's square (studs) inside the wall at height fraction t?
  function thatchIn(sp, u, v, t) { var a = sp.W / 2 - t, du = u - sp.W / 2, dv = v - sp.W / 2; return octIn(du, dv, a) && !octIn(du, dv, a - sp.T); }
  // the windmill cap: inside the rounded boat at (X, Z) in -1..1 across and along it, height fraction t
  function capIn(X, Z, t) { var A = Math.sqrt(Math.max(0, 1 - t * t)), B = 1 - 0.3 * t * t; if (A <= 0) return false; var x = X / A, z = Z / B; return x * x * x * x + z * z * z * z <= 1 + 1e-9; }
  // a wall torch fills one stud whichever way it is turned and looks nearly the same: its turn does not count when a build is compared with the booklet
  KINDS.torch.looseTurn = true;
  var KIND_ORDER = ['brick', 'column', 'corner', 'curve', 'thatch', 'bow', 'crenel', 'shield', 'stair', 'plate', 'tile', 'slope', 'roof', 'ridge', 'roofsec', 'cone', 'dome', 'turret', 'cap', 'arch', 'arcade', 'window', 'door', 'dial', 'screen', 'fence', 'rail', 'torch', 'flag', 'spire', 'sail', 'wheel', 'steer', 'tyre', 'prop', 'numplate'];   // version 11: screen, steer, tyre, numplate
  // the dome's radius (cells) at height fraction t of the 8x8 dome (render.js draws the same curve)
  function domeR(t) { t = t < 0 ? 0 : t > 1 ? 1 : t; return 4 * (0.2 + 0.8 * Math.pow(1 - Math.pow(t, 2.5), 1.2)); }
  var BRIM_R = [4.4, 5.3, 4.4];
  // the turret's dome (version 7): radius in cells at height fraction t of its top 3 layers (render.js draws the same curve)
  function turretDomeR(t) { t = t < 0 ? 0 : t > 1 ? 1 : t; return 1.02 * Math.pow(1 - t * t, 0.6); }

  /* ---------------- helpers ---------------- */
  function num(v, d) { v = +v; return isFinite(v) ? v : d; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function isInt(v) { return typeof v === 'number' && v === (v | 0); }
  function cidx(x, y, z) { return x + GX * (y + GY * z); }
  // the box size at r=0 of an oriented piece
  function baseSize(k, r, sx, sy, sz) {
    if (r & 1) { var d = KINDS[k]; return d && d.plane ? [sy / 3, sx * 3, sz] : [sz, sy, sx]; }
    return [sx, sy, sz];
  }
  // the box of a piece of kind k with base size s turned r (the inverse of baseSize)
  function orientSize(k, s, r) {
    if (r & 1) { var d = KINDS[k]; return d && d.plane ? [s[1] / 3, s[0] * 3, s[2]] : [s[2], s[1], s[0]]; }
    return [s[0], s[1], s[2]];
  }
  function normR(d, r) { r = r | 0; return d.rot === 4 ? (r & 3) : d.rot === 2 ? (r & 1) : 0; }
  function shapeOk(p) {
    if (!p || typeof p !== 'object') return false;
    var d = KINDS.hasOwnProperty(p.k) ? KINDS[p.k] : null; if (!d) return false;
    if (!isInt(p.x) || !isInt(p.y) || !isInt(p.z) || !isInt(p.sx) || !isInt(p.sy) || !isInt(p.sz)) return false;
    var r = p.r == null ? 0 : p.r; if (!isInt(r) || r < 0 || r > 3) return false;
    var b = baseSize(p.k, normR(d, r), p.sx, p.sy, p.sz);
    for (var i = 0; i < d.sizes.length; i++) { var s = d.sizes[i]; if (s[0] === b[0] && s[1] === b[1] && s[2] === b[2]) return true; }
    return false;
  }
  function inside(p) { return p.x >= 0 && p.y >= 0 && p.z >= 0 && p.x + p.sx <= GX && p.y + p.sy <= GY && p.z + p.sz <= GZ; }
  function validPiece(p) { return shapeOk(p) && inside(p); }
  function normPiece(p) {
    var d = KINDS[p.k];
    return { k: p.k, x: p.x, y: p.y, z: p.z, sx: p.sx, sy: p.sy, sz: p.sz, r: normR(d, p.r), u: d.flip && p.u === 1 ? 1 : 0,
      c: d.colorable ? clamp(Math.floor(num(p.c, 0)), 0, COLORS.length - 1) : 0 };
  }

  /* ---------------- shapes ---------------- */
  // local cells [i, dy, j] at r=0 of kind k with base size L (along), H (layers), W (across); null = full box
  function localShape(k, L, H, W) {
    var o = [], i, j, dy;
    function prof(len, h) {   // slope/roof profile height at the centre of column i
      var out = [];
      for (var c = 0; c < len; c++) {
        var t = c + 0.5, hh = t <= 1 ? h : h - (h - 1) * (t - 1) / Math.max(1e-9, len - 1);
        out.push(hh);
      }
      return out;
    }
    switch (k) {
      case 'slope': case 'roof': {
        var pr = prof(L, H);
        for (i = 0; i < L; i++) for (dy = 0; dy < H; dy++) if (dy + 0.5 <= pr[i] + 1e-9) for (j = 0; j < W; j++) o.push([i, dy, j]);
        return o;
      }
      case 'ridge':
        for (j = 0; j < W; j++) {
          var hc = H * (1 - Math.abs(j + 0.5 - W / 2) / (W / 2));
          for (dy = 0; dy < H; dy++) if (dy + 0.5 <= hc + 1e-9) for (i = 0; i < L; i++) o.push([i, dy, j]);
        }
        return o;
      case 'cone':
        for (dy = 0; dy < H; dy++) {
          var R = (W / 2) * (1 - (dy + 0.5) / H);
          for (i = 0; i < L; i++) for (j = 0; j < W; j++) {
            var a = i + 0.5 - L / 2, b = j + 0.5 - W / 2;
            if (a * a + b * b <= R * R + 1e-9) o.push([i, dy, j]);
          }
        }
        return o;
      case 'arch':
        for (i = 0; i < L; i++) for (dy = 0; dy < H; dy++) {
          var fill = dy >= H - 3 || i === 0 || i === L - 1 || (H >= 9 && L >= 8 && dy >= H - 6 && (i === 1 || i === L - 2));
          if (fill) for (j = 0; j < W; j++) o.push([i, dy, j]);
        }
        return o;
      case 'window':
        for (i = 0; i < L; i++) for (dy = 0; dy < H; dy++) if (dy === 0 || dy === H - 1) for (j = 0; j < W; j++) o.push([i, dy, j]);
        return o;
      case 'door':
        for (i = 0; i < L; i++) for (dy = 0; dy < H; dy++) if (i === 0 || i === L - 1 || dy === H - 1) for (j = 0; j < W; j++) o.push([i, dy, j]);
        return o;
      case 'crenel':
        for (i = 0; i < L; i++) for (dy = 0; dy < H; dy++) if (dy < H - 3 || i % 2 === 0) for (j = 0; j < W; j++) o.push([i, dy, j]);
        return o;
      case 'stair':
        for (i = 0; i < L; i++) for (dy = 0; dy < Math.min(H, 3 * (i + 1)); dy++) for (j = 0; j < W; j++) o.push([i, dy, j]);
        return o;
      case 'flag':
        for (dy = 0; dy < H; dy++) for (j = 0; j < W; j++) for (i = 0; i < Math.min(W, L); i++) o.push([i, dy, j]);
        return o;
      case 'corner':
        for (i = 0; i < L; i++) for (dy = 0; dy < H; dy++) for (j = 0; j < W; j++) if (i + j >= 1) o.push([i, dy, j]);
        return o;
      case 'curve': case 'rail': {
        var cs = curveSpec(k, L, H, W); if (!cs) return null;
        cs.cells.forEach(function (q) { for (dy = 0; dy < H; dy++) if (!curveOpen(cs, q[2], dy)) o.push([q[0], dy, q[1]]); });
        return o;
      }
      case 'roofsec':
        for (dy = 0; dy < H; dy++) {
          var rs = L / 2 - (dy + 0.5) / H, ri = rs - 2;
          for (i = 0; i < L; i++) for (j = 0; j < W; j++) { var ea = i + 0.5 - L / 2, eb = j + 0.5 - W / 2, e2 = ea * ea + eb * eb; if (e2 <= rs * rs + 1e-9 && (ri <= 0 || e2 >= ri * ri - 1e-9)) o.push([i, dy, j]); }
        }
        return o;
      case 'thatch': {
        var ts = thatchSpec(L, H, W); if (!ts) return null;
        for (dy = 0; dy < H; dy++) for (i = 0; i < L; i++) for (j = 0; j < W; j++) if (thatchIn(ts, ts.ox + i + 0.5, ts.oz + j + 0.5, (dy + 0.5) / H)) o.push([i, dy, j]);
        return o;
      }
      case 'arcade':
        if (L !== ARCADE.L || W !== ARCADE.W || H !== ARCADE.H) return null;
        ARCADE.cells.forEach(function (q) { for (dy = 0; dy < H; dy++) if (dy === H - 1 || arcadeLeg(q[0], q[1])) o.push([q[0], dy, q[1]]); });
        return o;
      case 'bow':
        for (i = 0; i < L; i++) { var bh = bowHalf(i + 0.5, L, W); for (j = 0; j < W; j++) if (Math.abs(j + 0.5 - W / 2) <= bh + 1e-9) for (dy = 0; dy < H; dy++) o.push([i, dy, j]); }
        return o;
      case 'cap':
        for (dy = 0; dy < H; dy++) for (i = 0; i < L; i++) for (j = 0; j < W; j++) if (capIn((i + 0.5 - L / 2) / (L / 2), (j + 0.5 - W / 2) / (W / 2), (dy + 0.5) / H)) o.push([i, dy, j]);
        return o;
      case 'turret':
        for (dy = 0; dy < H; dy++) {
          var tr2 = dy < H - 3 ? 1 : turretDomeR((dy - (H - 3) + 0.5) / 3);
          for (i = 0; i < L; i++) for (j = 0; j < W; j++) { var ta = i + 0.5 - L / 2, tb = j + 0.5 - W / 2; if (ta * ta + tb * tb <= tr2 * tr2 + 1e-9) o.push([i, dy, j]); }
        }
        return o;
      case 'dome':
        for (dy = 0; dy < H; dy++) {
          var rr = L >= 10 ? BRIM_R[Math.min(dy, BRIM_R.length - 1)] * L / 10 : domeR((dy + 0.5) / H) * L / 8;
          for (i = 0; i < L; i++) for (j = 0; j < W; j++) {
            var da = i + 0.5 - L / 2, db = j + 0.5 - W / 2;
            if (da * da + db * db <= rr * rr + 1e-9) o.push([i, dy, j]);
          }
        }
        return o;
    }
    return null;
  }
  var _shape = {};
  // local box offsets [dx,dy,dz,...] of an oriented shaped piece, or null when it fills its whole box
  function shapeOffs(k, sx, sy, sz, r, u) {
    var d = KINDS[k]; if (!d) return null;
    r = normR(d, r); u = d.flip && u === 1 ? 1 : 0;
    var key = k + ',' + sx + ',' + sy + ',' + sz + ',' + r + ',' + u;
    if (_shape.hasOwnProperty(key)) return _shape[key];
    var b = baseSize(k, r, sx, sy, sz), L = b[0], H = b[1], W = b[2];
    var loc = localShape(k, L, H, W), out = null;
    if (loc) {
      out = [];
      for (var t = 0; t < loc.length; t++) {
        var i = loc[t][0], dy = loc[t][1], j = loc[t][2], x, z;
        if (u) dy = H - 1 - dy;
        if (r === 0) { x = i; z = j; } else if (r === 1) { x = W - 1 - j; z = i; } else if (r === 2) { x = L - 1 - i; z = W - 1 - j; } else { x = j; z = L - 1 - i; }
        out.push(x, dy, z);
      }
    }
    _shape[key] = out;
    return out;
  }
  function cellsOf(p, out) {
    var off = shapeOffs(p.k, p.sx, p.sy, p.sz, p.r | 0, p.u | 0), x, y, z;
    if (off) { for (var t = 0; t < off.length; t += 3) out.push(cidx(p.x + off[t], p.y + off[t + 1], p.z + off[t + 2])); }
    else for (z = p.z; z < p.z + p.sz; z++) for (y = p.y; y < p.y + p.sy; y++) for (x = p.x; x < p.x + p.sx; x++) out.push(cidx(x, y, z));
    return out;
  }
  function pieceCells(p) {
    var out = []; if (!p || !KINDS.hasOwnProperty(p.k)) return out;
    var sx = Math.max(0, p.sx | 0), sy = Math.max(0, p.sy | 0), sz = Math.max(0, p.sz | 0), x0 = p.x | 0, y0 = p.y | 0, z0 = p.z | 0;
    var off = shapeOffs(p.k, sx, sy, sz, p.r | 0, p.u | 0);
    if (off) { for (var t = 0; t < off.length; t += 3) out.push({ x: x0 + off[t], y: y0 + off[t + 1], z: z0 + off[t + 2] }); return out; }
    for (var dz = 0; dz < sz; dz++) for (var dy = 0; dy < sy; dy++) for (var dx = 0; dx < sx; dx++) out.push({ x: x0 + dx, y: y0 + dy, z: z0 + dz });
    return out;
  }
  var _mark = new Int32Array(NC), _stamp = 0;
  function boxesMeet(a, b) {
    return a.x < b.x + b.sx && b.x < a.x + a.sx && a.y < b.y + b.sy && b.y < a.y + a.sy && a.z < b.z + b.sz && b.z < a.z + a.sz;
  }
  // building (optional): also refuse pieces outside that set's own plate
  function canPlace(pieces, piece, building) {
    if (!validPiece(piece)) return false;
    var pl = building && building.plate;
    if (pl && (piece.x + piece.sx > pl.w || piece.z + piece.sz > pl.d)) return false;
    var n = Array.isArray(pieces) ? pieces.length : 0, mine = cellsOf(piece, []), i, j;
    _stamp++; if (_stamp > 2e9) { _mark.fill(0); _stamp = 1; }
    for (i = 0; i < mine.length; i++) _mark[mine[i]] = _stamp;
    var buf = [];
    for (i = 0; i < n; i++) {
      var q = pieces[i]; if (!q || q === piece || !validPiece(q) || !boxesMeet(piece, q)) continue;
      buf.length = 0; cellsOf(q, buf);
      for (j = 0; j < buf.length; j++) if (_mark[buf[j]] === _stamp) return false;
    }
    return true;
  }
  // Int16Array of piece indices (-1 = empty); invalid pieces and pieces clashing with earlier ones are left out
  function occupancy(pieces) {
    var occ = new Int16Array(NC).fill(-1), cb = [];
    if (!Array.isArray(pieces)) return occ;
    for (var i = 0; i < pieces.length && i < 32000; i++) {
      var p = pieces[i]; if (!validPiece(p)) continue;
      cb.length = 0; cellsOf(p, cb);
      var clash = false, t;
      for (t = 0; t < cb.length; t++) if (occ[cb[t]] >= 0) { clash = true; break; }
      if (clash) continue;
      for (t = 0; t < cb.length; t++) occ[cb[t]] = i;
    }
    return occ;
  }
  // version 8: the occupancy the walker meets: pieces of kinds marked walkThrough (the turning sails) are left out
  function walkOccupancy(pieces) {
    if (!Array.isArray(pieces)) return occupancy(pieces);
    var any = false;
    for (var i = 0; i < pieces.length; i++) { var p = pieces[i]; if (p && KINDS.hasOwnProperty(p.k) && KINDS[p.k].walkThrough) { any = true; break; } }
    return occupancy(any ? pieces.filter(function (q) { return !(q && KINDS.hasOwnProperty(q.k) && KINDS[q.k].walkThrough); }) : pieces);
  }
  function pieceAt(occ, x, y, z) {
    x = Math.floor(x); y = Math.floor(y); z = Math.floor(z);
    if (!occ || x < 0 || y < 0 || z < 0 || x >= GX || y >= GY || z >= GZ) return -1;
    return occ[cidx(x, y, z)];
  }
  function solid(occ, x, y, z) {
    x = Math.floor(x); y = Math.floor(y); z = Math.floor(z);
    if (y < 0) return true;                                  // the ground
    if (x < 0 || z < 0 || x >= GX || y >= GY || z >= GZ) return false;
    return !!occ && occ[cidx(x, y, z)] >= 0;
  }
  // same kind, box, position and (where it changes the shape) direction and flip; colour ignored
  function samePiece(a, b) {
    if (!a || !b || a.k !== b.k || !KINDS.hasOwnProperty(a.k)) return false;
    if (a.x !== b.x || a.y !== b.y || a.z !== b.z || a.sx !== b.sx || a.sy !== b.sy || a.sz !== b.sz) return false;
    var d = KINDS[a.k];
    if (d.flip && ((a.u | 0) === 1) !== ((b.u | 0) === 1)) return false;
    if (d.rot === 4 && !d.looseTurn && ((a.r | 0) & 3) !== ((b.r | 0) & 3)) return false;
    return true;
  }
  function keyOf(p) { var d = KINDS[p.k]; return p.k + ':' + p.x + ',' + p.y + ',' + p.z + ':' + p.sx + ',' + p.sy + ',' + p.sz + ':' + (d && d.rot === 4 && !d.looseTurn ? (p.r & 3) : 0) + ':' + (d && d.flip && p.u === 1 ? 1 : 0); }

  /* ================= the gatehouse ================= */
  // Designed in local studs: lx 0..19 (west to east), lz 0..13 (north/courtyard to south/front); the visitor comes from the south.
  // Gate block lx 0..13, lz 4..11 (walls 1 stud thick, 7 bricks tall); tower lx 13..18, lz 8..13 (11 bricks + roof);
  // stairs in the courtyard behind (lz 2..3) climbing west to the wall walk on top of the gate block.
  var OX = 14, OZ = 17;     // where the footprint's min corner sits on the 48 x 48 plate
  function makeGatehouse() {
    var P = [], steps = [], chapters = [], cur = null;
    function pc(k, lx, y, lz, base, r, c, u) {
      r = r | 0; var s = (r & 1) ? [base[2], base[1], base[0]] : base;
      return { k: k, x: OX + lx, y: y, z: OZ + lz, sx: s[0], sy: s[1], sz: s[2], r: r, u: u | 0, c: c };
    }
    function chapter(name) { cur = { name: name, steps: [] }; chapters.push(cur); }
    function step(title, hint, list) {
      var idx = list.map(function (p) { P.push(p); return P.length - 1; });
      var st = { title: title, pieces: idx }; if (hint) st.hint = hint;
      cur.steps.push(st);
    }
    function typeKey(p) { var b = baseSize(p.k, p.r, p.sx, p.sy, p.sz); return p.k + ' ' + b.join('x') + ' c' + p.c; }
    // split a list into steps of at most `max` pieces and 3 types, at least 2 pieces each
    function chunked(title, hint, list, max) {
      max = max || 6;
      var parts = [], curp = [], types = {};
      list.forEach(function (p) {
        var t = typeKey(p), nt = Object.keys(types).length + (types[t] ? 0 : 1);
        if (curp.length >= max || nt > 3) { parts.push(curp); curp = []; types = {}; }
        curp.push(p); types[t] = 1;
      });
      if (curp.length) parts.push(curp);
      // a last part of one piece borrows one from the part before it
      if (parts.length > 1 && parts[parts.length - 1].length === 1) {
        var prev = parts[parts.length - 2], last = parts[parts.length - 1];
        last.unshift(prev.pop());
      }
      parts.forEach(function (pp, n) { step(parts.length > 1 ? title + ' (' + (n + 1) + ' of ' + parts.length + ')' : title, n === 0 ? hint : null, pp); });
    }

    /* ---- walls: cells per course, minus openings; split into bonded bricks ---- */
    var NCOURSE_GATE = 7, NCOURSE_TOWER = 12;
    function wallCells(c) {
      var cells = {};
      function add(x, z) { cells[x + ',' + z] = [x, z]; }
      var x, z;
      if (c < NCOURSE_GATE) {
        for (z = 4; z <= 11; z++) add(0, z);          // left (west) wall
        for (x = 0; x <= 13; x++) add(x, 4);          // back wall
        for (x = 0; x <= 12; x++) add(x, 11);         // front wall
        for (z = 4; z <= 7; z++) add(13, z);          // right wall behind the tower
      }
      for (z = 8; z <= 13; z++) { add(13, z); add(18, z); }   // tower west (shared with the gate block) and east walls
      for (x = 13; x <= 18; x++) { add(x, 8); add(x, 13); }   // tower north and south walls
      return cells;
    }
    // openings and special pieces: which (x,z) cells of course c they take
    var openings = [];
    function opening(c0, c1, cells) { openings.push({ c0: c0, c1: c1, cells: cells }); }
    var gap = []; for (var gx = 4; gx <= 9; gx++) { gap.push([gx, 11], [gx, 4]); }
    opening(0, 3, gap);                                             // the gate passage below the arches
    var archCells = []; for (gx = 3; gx <= 10; gx++) archCells.push([gx, 11], [gx, 4]);
    opening(4, 6, archCells);                                       // front and back arches
    opening(0, 4, [[13, 8], [13, 9], [13, 10], [13, 11]]);          // tower doorway
    opening(3, 4, [[0, 7], [0, 8]]);                                // window in the left wall
    opening(3, 4, [[14, 13], [15, 13]]);                            // tower front window
    opening(3, 4, [[18, 9], [18, 10]]);                             // tower side window
    opening(9, 10, [[14, 13], [15, 13]]);                            // tower upper window
    function courseRuns(c) {
      var cells = wallCells(c);
      openings.forEach(function (o) { if (c >= o.c0 && c <= o.c1) o.cells.forEach(function (q) { delete cells[q[0] + ',' + q[1]]; }); });
      var has = function (x, z) { return cells.hasOwnProperty(x + ',' + z); };
      var runs = [], owner = {};
      function take(alongX) {
        Object.keys(cells).map(function (k) { return cells[k]; }).sort(function (a, b) { return alongX ? (a[1] - b[1] || a[0] - b[0]) : (a[0] - b[0] || a[1] - b[1]); })
          .forEach(function (q) {
            var k = q[0] + ',' + q[1]; if (owner[k]) return;
            var px = alongX ? q[0] - 1 : q[0], pz = alongX ? q[1] : q[1] - 1;
            if (has(px, pz) && !owner[px + ',' + pz]) return;    // not the start of a run
            var run = [];
            while (true) {
              var xx = alongX ? q[0] + run.length : q[0], zz = alongX ? q[1] : q[1] + run.length;
              if (!has(xx, zz) || owner[xx + ',' + zz]) break;
              run.push([xx, zz]);
            }
            if (run.length >= 2) { var R = { cells: run, alongX: alongX }; run.forEach(function (rq) { owner[rq[0] + ',' + rq[1]] = R; }); runs.push(R); }
          });
      }
      // bonding: even courses let the walls along X run through the corners, odd courses the walls along Z
      take(c % 2 === 0); take(c % 2 !== 0);
      // a lone cell next to the end of a run: extend that run, or take its end cell to make a 2-stud brick round the corner
      Object.keys(cells).forEach(function (k) {
        if (owner[k]) return;
        var q = cells[k], best = null;
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (dv) {
          if (best) return;
          var nk = (q[0] + dv[0]) + ',' + (q[1] + dv[1]), R = owner[nk]; if (!R) return;
          var first = R.cells[0], last = R.cells[R.cells.length - 1], atEnd = (first[0] + ',' + first[1]) === nk || (last[0] + ',' + last[1]) === nk;
          if (!atEnd) return;
          var axisX = dv[0] !== 0;
          if (R.alongX === axisX) { best = { R: R, extend: true, atStart: (first[0] + ',' + first[1]) === nk }; }
          else if (R.cells.length >= 3) best = { R: R, extend: false, atStart: (first[0] + ',' + first[1]) === nk, axisX: axisX, nk: nk };
        });
        if (!best) { var S = { cells: [q], alongX: true }; owner[k] = S; runs.push(S); return; }
        if (best.extend) { if (best.atStart) best.R.cells.unshift(q); else best.R.cells.push(q); owner[k] = best.R; return; }
        var n = best.atStart ? best.R.cells.shift() : best.R.cells.pop();
        var pair = [q, n].sort(function (a, b) { return (a[0] - b[0]) || (a[1] - b[1]); });
        var T = { cells: pair, alongX: best.axisX }; owner[k] = T; owner[best.nk] = T; runs.push(T);
      });
      return runs.map(function (R) { return { x: R.cells[0][0], z: R.cells[0][1], len: R.cells.length, alongX: R.alongX }; });
    }
    var OK_LEN = { 1: 1, 2: 1, 3: 1, 4: 1, 6: 1, 8: 1 };
    // cut a run into bricks: joints on a 4-stud grid that shifts by 2 every course, so joints never line up
    function splitRun(a, len, c) {
      var cuts = [0];
      for (var k = a + 1; k < a + len; k++) if (((k + 2 * (c % 2)) % 4 + 4) % 4 === 0) cuts.push(k - a);
      cuts.push(len);
      var ls = []; for (var i = 1; i < cuts.length; i++) ls.push(cuts[i] - cuts[i - 1]);
      // no lone 1x1 at the ends of a run when it can join its neighbour
      if (ls.length > 1 && ls[0] === 1 && OK_LEN[ls[1] + 1]) { ls[1] += 1; ls.shift(); }
      if (ls.length > 1 && ls[ls.length - 1] === 1 && OK_LEN[ls[ls.length - 2] + 1]) { ls[ls.length - 2] += 1; ls.pop(); }
      // otherwise borrow a stud from the neighbour (4+1 -> 3+2)
      if (ls.length > 1 && ls[0] === 1 && ls[1] >= 3) { ls[0] = 2; ls[1] -= 1; }
      if (ls.length > 1 && ls[ls.length - 1] === 1 && ls[ls.length - 2] >= 3) { ls[ls.length - 1] = 2; ls[ls.length - 2] -= 1; }
      var out = [];
      ls.forEach(function (l) { if (OK_LEN[l]) out.push(l); else if (l === 5) out.push(3, 2); else if (l === 7) out.push(4, 3); else out.push(l); });
      return out;
    }
    function zoneOf(x, z) { return (x >= 13 && z >= 8) ? 'tower' : z === 4 ? 'back' : z === 11 ? 'front' : x === 0 ? 'left' : 'right'; }
    function colourOf(c, zone) { if (c === 0) return C_DARK; if (c === 6) return C_SAND; if (zone === 'tower' && c >= 7) return C_WHITE; return C_LIGHT; }
    function courseBricks(c) {
      var runs = courseRuns(c), out = { left: [], back: [], front: [], right: [], tower: [] };
      runs.forEach(function (rn) {
        var a = rn.alongX ? rn.x : rn.z, off = 0;
        splitRun(a, rn.len, c).forEach(function (l) {
          var lx = rn.alongX ? rn.x + off : rn.x, lz = rn.alongX ? rn.z : rn.z + off;
          var zone = zoneOf(lx, lz);
          out[zone].push(pc('brick', lx, 1 + 3 * c, lz, [l, 3, 1], rn.alongX ? 0 : 1, colourOf(c, zone)));
          off += l;
        });
      });
      Object.keys(out).forEach(function (k) { out[k].sort(function (p, q) { return (p.z - q.z) || (p.x - q.x); }); });
      return out;
    }
    function wallSteps(c, extras) {
      var b = courseBricks(c), n = c + 1, y = 1 + 3 * c;
      var gate = b.left.concat(b.back), gate2 = b.front.concat(b.right);
      if (gate.length) chunked('Course ' + n + ': back and left walls', extras.hintGate, gate);
      if (gate2.length) chunked('Course ' + n + ': front and right walls', extras.hintFront, gate2);
      if (b.tower.length) chunked('Course ' + n + ': tower' + (c >= NCOURSE_GATE ? '' : ' walls'), extras.hintTower, b.tower);
      return y;
    }

    /* ---- chapter 1: foundation ---- */
    chapter('Foundation');
    step('The back base plates', 'Lay the big grey plates flat on the green ground, side by side.', [
      pc('plate', 0, 0, 0, [8, 1, 8], 0, C_GREY), pc('plate', 8, 0, 0, [8, 1, 8], 0, C_GREY), pc('plate', 16, 0, 0, [8, 1, 4], 1, C_GREY)]);
    step('The front base plates', 'These go in front of the first row, closing the gaps.', [
      pc('plate', 0, 0, 8, [8, 1, 6], 0, C_GREY), pc('plate', 8, 0, 8, [8, 1, 6], 0, C_GREY), pc('plate', 16, 0, 8, [4, 1, 4], 0, C_GREY), pc('plate', 16, 0, 12, [4, 1, 2], 0, C_GREY)]);
    step('A sandy road through the gate', 'Smooth tiles make the road; the gate will stand over it.', [
      pc('tile', 4, 1, 5, [4, 1, 2], 0, C_SAND), pc('tile', 8, 1, 5, [2, 1, 2], 0, C_SAND), pc('tile', 4, 1, 7, [2, 1, 2], 0, C_SAND),
      pc('tile', 6, 1, 7, [4, 1, 2], 0, C_SAND), pc('tile', 4, 1, 9, [4, 1, 2], 0, C_SAND), pc('tile', 8, 1, 9, [2, 1, 2], 0, C_SAND)]);
    step('The road out front', 'Two more tiles lead the road out of the gate.', [
      pc('tile', 4, 1, 12, [4, 1, 2], 0, C_SAND), pc('tile', 8, 1, 12, [2, 1, 2], 0, C_SAND)]);

    /* ---- chapter 2: walls (courses 1 to 4) ---- */
    chapter('Walls');
    step('The tower doorway', 'The doorway stands on the base plate. The walls will be built around it.', [
      pc('door', 13, 1, 8, [4, 15, 1], 1, C_WOOD)].concat(courseBricks(0).tower.slice(0, 2)));
    var b0 = courseBricks(0), firstTower = b0.tower.slice(2);
    chunked('Course 1: back and left walls', 'Dark bricks for the bottom row. Leave the gap in the middle: the road runs through it.', b0.left.concat(b0.back));
    chunked('Course 1: front and right walls', 'Leave the same gap here: this is the front of the gate.', b0.front.concat(b0.right));
    if (firstTower.length) chunked('Course 1: tower walls', 'The tower is a hollow square next to the gate.', firstTower);
    wallSteps(1, { hintGate: 'Each brick covers a joint of the row below, like a real wall.', hintFront: null, hintTower: null });
    wallSteps(2, { hintGate: null, hintFront: null, hintTower: null });
    step('Three windows', 'One in the left wall and two in the tower, three bricks above the floor.', [
      pc('window', 0, 10, 7, [2, 6, 1], 1, C_WOOD), pc('window', 14, 10, 13, [2, 6, 1], 0, C_WOOD), pc('window', 18, 10, 9, [2, 6, 1], 1, C_WOOD)]);
    wallSteps(3, { hintGate: 'Build the row around the windows; they are two bricks tall.', hintFront: 'The gate posts are now four bricks tall.', hintTower: null });

    /* ---- chapter 3: gate arch (courses 5 to 7 of the gate) ---- */
    chapter('Gate arch');
    step('The two gate arches', 'Each arch rests on the gate posts, front and back.', [
      pc('arch', 3, 13, 11, [8, 9, 1], 0, C_SAND), pc('arch', 3, 13, 4, [8, 9, 1], 0, C_SAND)]);
    wallSteps(4, { hintGate: 'The bricks butt up against the ends of the arches.', hintFront: null, hintTower: null });
    wallSteps(5, { hintGate: 'This row closes over the window.', hintFront: null, hintTower: 'This row closes over the doorway and the windows.' });
    wallSteps(6, { hintGate: 'The last row of the gate walls: now they are level with the top of the arches.', hintFront: null, hintTower: null });

    /* ---- chapter 4: wall walk ---- */
    chapter('Wall walk');
    step('The wall walk floor', 'Two big plates roof over the gate. This is the floor of the wall walk.', [
      pc('plate', 0, 22, 4, [8, 1, 8], 0, C_GREY), pc('plate', 8, 22, 4, [8, 1, 4], 1, C_GREY)]);
    step('Finish the floor edges', 'Thin plates fill the last strip next to the tower.', [
      pc('plate', 12, 22, 4, [8, 1, 1], 1, C_GREY), pc('plate', 13, 22, 4, [4, 1, 1], 1, C_GREY)]);
    step('Battlements over the gate', 'The teeth line up with the tower; the last tooth touches the tower wall.', [
      pc('crenel', 1, 23, 11, [4, 9, 1], 2, C_LIGHT), pc('crenel', 5, 23, 11, [4, 9, 1], 2, C_LIGHT), pc('crenel', 9, 23, 11, [4, 9, 1], 2, C_LIGHT)]);
    step('Battlements on the left side', 'These run along the left edge; the corner gets a tooth.', [
      pc('crenel', 0, 23, 4, [4, 9, 1], 3, C_LIGHT), pc('crenel', 0, 23, 8, [4, 9, 1], 3, C_LIGHT)]);
    step('Railings at the back', 'Leave the two-stud gap open: the stairs will arrive there.', [
      pc('fence', 1, 23, 4, [4, 6, 1], 0, C_WOOD), pc('fence', 5, 23, 4, [4, 6, 1], 0, C_WOOD), pc('fence', 11, 23, 4, [2, 6, 1], 0, C_WOOD), pc('fence', 13, 23, 4, [4, 6, 1], 1, C_WOOD)]);
    step('Stair base', 'Stack the wide bricks behind the gate: a low block and a tall pillar of four.', [
      pc('brick', 16, 1, 2, [2, 3, 2], 0, C_GREY), pc('brick', 13, 1, 2, [3, 3, 2], 0, C_GREY),
      pc('brick', 10, 1, 2, [3, 3, 2], 0, C_GREY), pc('brick', 10, 4, 2, [3, 3, 2], 0, C_GREY), pc('brick', 10, 7, 2, [3, 3, 2], 0, C_GREY), pc('brick', 10, 10, 2, [3, 3, 2], 0, C_GREY)]);
    step('Two flights of stairs', 'Both flights climb toward the gate side, up to the gap in the railing.', [
      pc('stair', 13, 4, 2, [3, 9, 2], 2, C_GREY), pc('stair', 10, 13, 2, [3, 9, 2], 2, C_GREY)]);

    /* ---- chapter 5: tower ---- */
    chapter('Tower');
    wallSteps(7, { hintTower: 'Above the wall walk the tower is white plaster.' });
    wallSteps(8, { hintTower: null });
    step('The high window', 'It looks out over the road, high above the gate.', [pc('window', 14, 28, 13, [2, 6, 1], 0, C_WOOD)].concat(courseBricks(9).tower.slice(0, 1)));
    chunked('Course 10: tower', null, courseBricks(9).tower.slice(1));
    wallSteps(10, { hintTower: null });
    wallSteps(11, { hintTower: 'The top row of the tower.' });

    /* ---- chapter 6: roof and details ---- */
    chapter('Roof and details');
    step('The pointed roof', 'The big plate sticks out one stud all round; the cone sits in the middle.', [
      pc('plate', 12, 37, 7, [8, 1, 8], 0, C_WOOD), pc('cone', 13, 38, 8, [6, 12, 6], 0, C_ROOF)]);
    step('Torches and a flag', 'The torches hang on the front wall beside the arch; the flag stands on the corner tooth.', [
      pc('torch', 2, 16, 12, [1, 3, 1], 1, 0), pc('torch', 11, 16, 12, [1, 3, 1], 1, 0), pc('flag', 0, 32, 11, [3, 12, 1], 0, C_ROOF)]);

    // size and bounds
    var minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9, maxy = 0;
    P.forEach(function (p) {
      if (p.k === 'flag') { maxy = Math.max(maxy, p.y + p.sy); return; }   // the cloth is not part of the footprint
      minx = Math.min(minx, p.x); maxx = Math.max(maxx, p.x + p.sx); minz = Math.min(minz, p.z); maxz = Math.max(maxz, p.z + p.sz); maxy = Math.max(maxy, p.y + p.sy);
    });
    var nSteps = 0; chapters.forEach(function (ch) { nSteps += ch.steps.length; });
    return {
      id: 'gatehouse', name: 'Castle gatehouse',
      blurb: 'A stone gatehouse with a tall arch, a wall walk with battlements and a tower with a pointed red roof.',
      size: { x: maxx - minx, z: maxz - minz, h: Math.ceil(maxy / 3) },
      pieces: P, chapters: chapters, origin: { x: OX, y: 0, z: OZ },
      // extras: the gate passage cells (absolute) and the total step count
      gate: { x0: OX + 4, x1: OX + 9, z0: OZ + 4, z1: OZ + 11, side: 'south', spawnZ: OZ + 17.5 },
      stepCount: nSteps,
      // version 3
      plate: { w: 48, d: 48 }, icon: 'arch', difficulty: 1
    };
  }

  /* ================= the castle (version 3) =================
     A complete small castle on its own 72 x 72 plate. Absolute plate studs: x 0..71 west to east, z 0..71 north to south (the gate faces +Z).
     Heights in layers (a brick = 3 layers). Colours: stone grey walls on a dark stone course, sand trim, white plaster keep, brick-red roofs, slate cone.
     PLAN (footprint x 8..63, z 4..59, 56 x 56 studs, on 16x16 dark stone plates):
       - four 8 x 8 corner towers, 10 courses (y 1..30) and a floor plate at 31: NW (x 8..15, z 4..11), NE (56..63, 4..11), SW (8..15, 52..59), SE (56..63, 52..59);
       - curtain walls 2 studs thick between them, 7 courses (y 1..21): north z 7..8, south z 55..56, west x 11..12, east x 59..60;
       - the gate in the south wall: opening x 33..38 under two 1x8 sand arches (y 13..21); a sand road runs from the plate edge through it to the keep;
       - the keep against the north wall (x 23..48, z 7..18): a hall (light stone, door at x 34..37) with an arcade of six sand columns and three arches
         (z 14), wooden stairs (z 11..12) up to the upper floor (plates at y 22); a white upper storey (z 7..14, y 23..37) that the north wall walk
         passes through (doors at both ends), a terrace with battlements over the front aisle (z 15..18), and a steep brick-red roof
         (three rows of roof pieces a side, a ridge at y 56) between two stepped white gables with flags;
       - the wall walk (plates at y 22, stand at 23, battlements on the outer line) runs round all four walls; a stair at each end climbs into the
         tower tops (stand at 32): SW and SE open with battlements and flags, NE a lookout of columns and railings under a red cone, NW taller with a
         room (doors from both walks, 7 courses) under a slate cone (tip at layer 65);
       - courtyard: a roofed well and two stairs (west and east) up to the wall walk.
     NEW SIZES (existing kinds; sizes are [length, layers, width] at r = 0):
       - plate [16, 1, 16] and [16, 1, 8]: big flat plates, full boxes with studs on top (the foundation).
       - crenel [2, 9, 1]: a 1x2 battlement: layers 0-5 solid across both studs, layers 6-8 only at i = 0 (one merlon at the start of the
         piece, as the 1x4 has merlons at i = 0 and 2). r = 2 puts the merlon at the other end.
     No new kinds. */
  function makeCastle() {
    var P = [], chapters = [], cur = null;
    var C_BRICKRED = 5, C_GREEN = 9, C_SKY = 10, C_YELLOW = 11;
    // a piece from its oriented box: finds the size and r (r 0 or 1 for two-way kinds)
    function box(k, x, y, z, dx, dy, dz, c) {
      var d = KINDS[k];
      for (var i = 0; i < d.sizes.length; i++) {
        var s = d.sizes[i]; if (s[1] !== dy) continue;
        if (s[0] === dx && s[2] === dz) return { k: k, x: x, y: y, z: z, sx: dx, sy: dy, sz: dz, r: 0, u: 0, c: c };
        if (s[0] === dz && s[2] === dx) return { k: k, x: x, y: y, z: z, sx: dx, sy: dy, sz: dz, r: 1, u: 0, c: c };
      }
      throw new Error('castle: no ' + k + ' ' + dx + 'x' + dy + 'x' + dz);
    }
    // a turned piece from its r = 0 size
    function pc(k, x, y, z, base, r, c, u) {
      r = r | 0; var s = (r & 1) ? [base[2], base[1], base[0]] : base;
      return { k: k, x: x, y: y, z: z, sx: s[0], sy: s[1], sz: s[2], r: r, u: u | 0, c: c };
    }
    function chapter(name) { cur = { name: name, steps: [] }; chapters.push(cur); }
    function step(title, list) {
      var idx = list.map(function (p) { P.push(p); return P.length - 1; });
      cur.steps.push({ title: title, pieces: idx });
    }
    // split a list into steps of at most `max` pieces and 3 distinct parts, sizes as even as possible, never a lone piece
    function steps(title, list, max) {
      max = max || 8;
      var parts = [], curp = [], types = {};
      var n = Math.ceil(list.length / max), want = Math.ceil(list.length / n);
      list.forEach(function (p) {
        var t = partKey(p), nt = Object.keys(types).length + (types[t] ? 0 : 1);
        if (curp.length >= want || nt > 3) { parts.push(curp); curp = []; types = {}; }
        curp.push(p); types[t] = 1;
      });
      if (curp.length) parts.push(curp);
      for (var i = parts.length - 1; i > 0; i--) if (parts[i].length === 1) {
        var q = parts[i - 1];
        if (q.length > 2) parts[i].unshift(q.pop()); else { parts[i - 1] = q.concat(parts[i]); parts.splice(i, 1); }
      }
      if (parts.length === 1 && parts[0].length === 1) throw new Error('castle: a step of one piece: ' + title);
      parts.forEach(function (pp, k) { step(parts.length > 1 ? title + ' (' + (k + 1) + ' of ' + parts.length + ')' : title, pp); });
    }
    function byType(list) { return list.slice().sort(function (a, b) { return partKey(a) < partKey(b) ? -1 : partKey(a) > partKey(b) ? 1 : 0; }); }

    /* ---- run splitting: joints on a grid of G studs that shifts by G/2 each course (bonded like brickwork) ---- */
    var LEN_OK = { 1: 1, 2: 1, 3: 1, 4: 1, 6: 1, 8: 1 };
    function dec(n) { if (LEN_OK[n]) return [n]; if (n === 5) return [3, 2]; if (n === 7) return [4, 3]; return [8].concat(dec(n - 8)); }
    function splitRun(a, b, off, G) {
      var cuts = [a], k, i;
      for (k = a + 1; k <= b; k++) if (((k + off) % G + G) % G === 0) cuts.push(k);
      cuts.push(b + 1);
      var ls = []; for (i = 1; i < cuts.length; i++) ls.push(cuts[i] - cuts[i - 1]);
      if (ls.length > 1 && ls[0] === 1 && LEN_OK[ls[1] + 1]) { ls[1] += 1; ls.shift(); }
      if (ls.length > 1 && ls[ls.length - 1] === 1 && LEN_OK[ls[ls.length - 2] + 1]) { ls[ls.length - 2] += 1; ls.pop(); }
      var out = []; ls.forEach(function (l) { out = out.concat(dec(l)); });
      return out;
    }
    function minus(a, b, gaps) {   // [a,b] minus gap intervals -> list of [a,b]
      var iv = [[a, b]];
      (gaps || []).forEach(function (g) {
        var nx = [];
        iv.forEach(function (r) {
          if (g[1] < r[0] || g[0] > r[1]) { nx.push(r); return; }
          if (g[0] > r[0]) nx.push([r[0], g[0] - 1]);
          if (g[1] < r[1]) nx.push([g[1] + 1, r[1]]);
        });
        iv = nx;
      });
      return iv;
    }
    // all ways to cut n studs into brick lengths, with at most `most` pieces
    var _comps = {};
    function comps(n, most) {
      var key = n + ',' + most; if (_comps[key]) return _comps[key];
      var out = [];
      (function rec(left, acc) {
        if (left === 0) { out.push(acc.slice()); return; }
        if (acc.length >= most) return;
        [8, 6, 4, 3, 2, 1].forEach(function (l) { if (l <= left) { acc.push(l); rec(left - l, acc); acc.pop(); } });
      })(n, []);
      return (_comps[key] = out);
    }
    // bricks for a straight wall: along X (o = z of its first row) or along Z (o = x), w = 1 or 2 studs thick.
    // Each run is cut into as few bricks as it can be while its joints miss the joints of the course below on the same line (bonding).
    var lastJoints = {};
    function wall(alongX, a, b, o, w, y, gaps, off, G, c) {
      var out = [], line = (alongX ? 'x' : 'z') + o + ':' + w, prev = lastJoints[line] && lastJoints[line].y === y - 3 ? lastJoints[line].j : {}, joints = {};
      minus(a, b, gaps).forEach(function (r) {
        var n = r[1] - r[0] + 1, minP = Math.ceil(n / 8) + (n % 8 === 5 || n % 8 === 7 ? 1 : 0), best = null;
        comps(n, minP + 1).forEach(function (ls) {
          var at = r[0], hit = 0, ones = 0;
          for (var i = 0; i < ls.length; i++) { if (ls[i] === 1) ones++; at += ls[i]; if (i < ls.length - 1 && prev[at]) hit++; }
          var score = ls.length * 2 + hit * 5 + ones * 1.5 + (ls[0] === 1 || ls[ls.length - 1] === 1 ? 1 : 0);
          if (!best || score < best.score) best = { score: score, ls: ls };
        });
        var at = r[0];
        best.ls.forEach(function (l, i) {
          out.push(alongX ? box('brick', at, y, o, l, 3, w, c) : box('brick', o, y, at, w, 3, l, c));
          at += l; if (i < best.ls.length - 1) joints[at] = 1;
        });
      });
      lastJoints[line] = { y: y, j: joints };
      return out;
    }
    function gapsAt(list, c) { return list.filter(function (g) { return c >= g.c0 && c <= g.c1; }).map(function (g) { return [g.a, g.b]; }); }

    /* ---- layout ---- */
    var WALL_C = 7, TOWER_C = 10, WALK_Y = 22, TOP_Y = 31;          // curtain courses, tower courses, wall walk plate, tower platform plate
    var TW = { NW: [8, 4], NE: [56, 4], SW: [8, 52], SE: [56, 52] };
    function courseY(c) { return 1 + 3 * c; }
    function wallColour(c) { return c === 0 ? C_DARK : c === WALL_C - 1 ? C_SAND : C_GREY; }
    function towerColour(c) { return c === 0 ? C_DARK : c === TOWER_C - 1 ? C_SAND : C_GREY; }
    // curtain walls: {alongX, a, b, o} and their openings per course
    var WALLS = {
      S: { alongX: true, a: 16, b: 55, o: 55, gaps: [{ c0: 0, c1: 3, a: 33, b: 38 }, { c0: 4, c1: 6, a: 32, b: 39 }] },
      W: { alongX: false, a: 12, b: 51, o: 11, gaps: [] },
      N: { alongX: true, a: 16, b: 55, o: 7, gaps: [] },
      E: { alongX: false, a: 12, b: 51, o: 59, gaps: [] }
    };
    function curtainCourse(id, c) { var W = WALLS[id]; return wall(W.alongX, W.a, W.b, W.o, 2, courseY(c), gapsAt(W.gaps, c), c % 2 ? 4 : 0, 8, wallColour(c)); }
    // tower openings: side letter, interval along the side, courses
    var TOWER_GAPS = {
      NW: [{ side: 'N', c0: 4, c1: 5, a: 11, b: 12 }, { side: 'W', c0: 4, c1: 5, a: 7, b: 8 }],
      NE: [{ side: 'N', c0: 4, c1: 5, a: 59, b: 60 }, { side: 'E', c0: 4, c1: 5, a: 7, b: 8 }],
      SW: [{ side: 'W', c0: 4, c1: 5, a: 55, b: 56 }],
      SE: [{ side: 'E', c0: 4, c1: 5, a: 55, b: 56 }]
    };
    // one course of an 8 x 8 ring (1 stud thick). Even courses: north and south sides run the full 8; odd: west and east.
    function ringCourse(tx, tz, c, y, gaps, col) {
      var even = c % 2 === 0, out = [];
      function g(side) { return gaps.filter(function (q) { return q.side === side && c >= q.c0 && c <= q.c1; }).map(function (q) { return [q.a, q.b]; }); }
      var xa = even ? tx : tx + 1, xb = even ? tx + 7 : tx + 6, za = even ? tz + 1 : tz, zb = even ? tz + 6 : tz + 7;
      out = out.concat(wall(true, xa, xb, tz, 1, y, g('N'), 0, 0, col), wall(true, xa, xb, tz + 7, 1, y, g('S'), 0, 0, col),
        wall(false, za, zb, tx, 1, y, g('W'), 0, 0, col), wall(false, za, zb, tx + 7, 1, y, g('E'), 0, 0, col));
      return out;
    }
    function towerCourse(id, c) { var t = TW[id]; return ringCourse(t[0], t[1], c, courseY(c), TOWER_GAPS[id], towerColour(c)); }
    function towerWindows(id) {
      return TOWER_GAPS[id].map(function (q) {
        var t = TW[id], y = courseY(q.c0);
        if (q.side === 'N') return pc('window', q.a, y, t[1], [2, 6, 1], 0, C_WOOD);
        if (q.side === 'S') return pc('window', q.a, y, t[1] + 7, [2, 6, 1], 0, C_WOOD);
        if (q.side === 'W') return pc('window', t[0], y, q.a, [2, 6, 1], 1, C_WOOD);
        return pc('window', t[0] + 7, y, q.a, [2, 6, 1], 1, C_WOOD);
      });
    }
    // battlements round a ring of cells: try every way of giving the four corners to a side, keep the one with fewest bare studs
    function crenelRing(tx, tz, y, gapCells, col) {
      var gap = {}; gapCells.forEach(function (q) { gap[q[0] + ',' + q[1]] = 1; });
      var best = null;
      for (var m = 0; m < 16; m++) {
        // corner ownership bits: NW, NE, SW, SE -> 1 = the north/south side owns it, 0 = the west/east side
        var nw = m & 1, ne = (m >> 1) & 1, sw = (m >> 2) & 1, se = (m >> 3) & 1;
        var sides = [
          { alongX: true, o: tz, a: tx + (nw ? 0 : 1), b: tx + 7 - (ne ? 0 : 1) },
          { alongX: true, o: tz + 7, a: tx + (sw ? 0 : 1), b: tx + 7 - (se ? 0 : 1) },
          { alongX: false, o: tx, a: tz + (nw ? 1 : 0), b: tz + 7 - (sw ? 1 : 0) },
          { alongX: false, o: tx + 7, a: tz + (ne ? 1 : 0), b: tz + 7 - (se ? 1 : 0) }];
        var pieces = [], bare = 0;
        sides.forEach(function (s) {
          var run = [];
          function flush() {
            if (!run.length) return;
            var at = run[0], L = run.length;
            while (L >= 4) { pieces.push(s.alongX ? pc('crenel', at, y, s.o, [4, 9, 1], 0, col) : pc('crenel', s.o, y, at, [4, 9, 1], 1, col)); at += 4; L -= 4; }
            if (L >= 2) { pieces.push(s.alongX ? pc('crenel', at, y, s.o, [2, 9, 1], 0, col) : pc('crenel', s.o, y, at, [2, 9, 1], 1, col)); at += 2; L -= 2; }
            bare += L; run = [];
          }
          for (var v = s.a; v <= s.b; v++) {
            var key = s.alongX ? v + ',' + s.o : s.o + ',' + v;
            if (gap[key]) flush(); else run.push(v);
          }
          flush();
        });
        var score = bare * 100 + pieces.length;
        if (!best || score < best.score) best = { score: score, pieces: pieces };
      }
      return best.pieces;
    }

    function tooth(list, far) {   // the merlon cell (top layer) of a battlement list that lies farthest from `far` (x, z)
      var best = null, bd = -1;
      list.forEach(function (p) {
        pieceCells(p).forEach(function (q) {
          if (q.y !== p.y + p.sy - 1) return;
          var d = Math.abs(q.x + 0.5 - far[0]) + Math.abs(q.z + 0.5 - far[1]);
          if (d > bd) { bd = d; best = q; }
        });
      });
      return best;
    }

    /* ================= 1: foundation ================= */
    chapter('Foundation');
    function F16(x, z) { return box('plate', x, 0, z, 16, 1, 16, C_DARK); }
    step('Three big plates', [F16(8, 36), F16(24, 36), F16(40, 36)]);
    step('Three more behind them', [F16(8, 20), F16(24, 20), F16(40, 20)]);
    step('The back row', [F16(8, 4), F16(24, 4), F16(40, 4)]);
    step('The front strip', [box('plate', 8, 0, 52, 16, 1, 8, C_DARK), box('plate', 24, 0, 52, 16, 1, 8, C_DARK), box('plate', 40, 0, 52, 16, 1, 8, C_DARK)]);
    step('The east strip and the corner', [box('plate', 56, 0, 4, 8, 1, 16, C_DARK), box('plate', 56, 0, 20, 8, 1, 16, C_DARK),
      box('plate', 56, 0, 36, 8, 1, 16, C_DARK), box('plate', 56, 0, 52, 8, 1, 8, C_DARK)]);
    var road = []; for (var rz = 68; rz >= 60; rz -= 4) road.push(box('tile', 35, 0, rz, 2, 1, 4, C_SAND));
    road.push(box('tile', 35, 1, 57, 2, 1, 2, C_SAND), box('tile', 34, 1, 55, 4, 1, 2, C_SAND));
    step('The road to the gate', road);

    /* ================= 2: south wall and gate ================= */
    chapter('South wall and gate');
    for (var c = 0; c < WALL_C; c++) {
      if (c === 4) {
        step('The two gate arches', [pc('arch', 32, 13, 55, [8, 9, 1], 0, C_SAND), pc('arch', 32, 13, 56, [8, 9, 1], 0, C_SAND)]);
        step('Windows in the front towers', towerWindows('SW').concat(towerWindows('SE')));
      }
      steps('South wall, course ' + (c + 1), curtainCourse('S', c));
      steps('Front towers, course ' + (c + 1), byType(towerCourse('SW', c).concat(towerCourse('SE', c))));
    }

    /* ================= 3: west wall ================= */
    chapter('West wall');
    for (c = 0; c < WALL_C; c++) {
      steps('West wall, course ' + (c + 1), curtainCourse('W', c));
      if (c % 2 === 1) steps('North-west tower, courses ' + c + ' and ' + (c + 1), towerCourse('NW', c - 1).concat(towerCourse('NW', c)));
      if (c === 3) step('Windows in the north-west tower', towerWindows('NW'));
    }
    steps('North-west tower, course 7', towerCourse('NW', 6));

    /* ================= 4: north wall ================= */
    chapter('North wall');
    for (c = 0; c < WALL_C; c++) {
      if (c % 2 === 1) steps('North-east tower, courses ' + c + ' and ' + (c + 1), towerCourse('NE', c - 1).concat(towerCourse('NE', c)));
      if (c === 3) step('Windows in the north-east tower', towerWindows('NE'));
      steps('North wall, course ' + (c + 1), curtainCourse('N', c));
    }
    steps('North-east tower, course 7', towerCourse('NE', 6));

    /* ================= 5: east wall and the well ================= */
    chapter('East wall and the well');
    function well(k) {
      var y = 1 + 3 * k, c0 = C_LIGHT;
      return k % 2 === 0 ? [box('brick', 22, y, 30, 4, 3, 1, c0), box('brick', 22, y, 33, 4, 3, 1, c0), box('brick', 22, y, 31, 1, 3, 2, c0), box('brick', 25, y, 31, 1, 3, 2, c0)]
        : [box('brick', 22, y, 30, 1, 3, 4, c0), box('brick', 25, y, 30, 1, 3, 4, c0), box('brick', 23, y, 30, 2, 3, 1, c0), box('brick', 23, y, 33, 2, 3, 1, c0)];
    }
    var WELL = [];
    WELL.push(['The other side of the well roof', [pc('roof', 22, 17, 32, [2, 6, 4], 1, C_BRICKRED), box('ridge', 22, 23, 31, 4, 6, 2, C_DARK)]]);
    WELL.push(['A round well: the first ring', well(0).concat([box('plate', 23, 1, 31, 2, 1, 2, C_SKY)])]);
    WELL.push(['The second ring and two posts', well(1).concat([box('column', 22, 7, 31, 1, 9, 1, C_WOOD), box('column', 25, 7, 31, 1, 9, 1, C_WOOD)])]);
    WELL.push(['A little roof over the well', [box('plate', 22, 16, 30, 4, 1, 4, C_WOOD), pc('roof', 22, 17, 30, [2, 6, 4], 3, C_BRICKRED)]]);
    for (c = 0; c < WALL_C; c++) {
      steps('East wall, course ' + (c + 1), curtainCourse('E', c));
      if (c >= 1 && c <= 3) step(WELL[c][0], WELL[c][1]);
      if (c === 4) step(WELL[0][0], WELL[0][1]);
    }

    /* ================= 6: corner towers ================= */
    chapter('Corner towers');
    for (c = WALL_C; c < TOWER_C; c++) steps('Front towers, course ' + (c + 1), byType(towerCourse('SW', c).concat(towerCourse('SE', c))));
    step('Tower floors at the front', [box('plate', 8, TOP_Y, 52, 8, 1, 8, C_GREY), box('plate', 56, TOP_Y, 52, 8, 1, 8, C_GREY)]);
    for (c = WALL_C; c < TOWER_C; c++) steps('Back towers, course ' + (c + 1), byType(towerCourse('NW', c).concat(towerCourse('NE', c))));
    step('Tower floors at the back', [box('plate', 8, TOP_Y, 4, 8, 1, 8, C_GREY), box('plate', 56, TOP_Y, 4, 8, 1, 8, C_GREY)]);

    /* ================= 7: courtyard ================= */
    chapter('Courtyard');
    var path = []; for (var pz = 51; pz >= 23; pz -= 4) path.push(box('tile', 35, 1, pz, 2, 1, 4, C_SAND));
    path.push(box('tile', 35, 1, 21, 2, 1, 2, C_SAND));
    step('The road into the courtyard', path.slice(0, 4));
    step('The road to the keep', path.slice(4));
    function yardStair(x) {
      return [[box('plate', x, 1, 40, 2, 1, 8, C_DARK), box('brick', x, 2, 40, 2, 3, 3, C_GREY), box('brick', x, 5, 40, 2, 3, 3, C_GREY), box('brick', x, 8, 40, 2, 3, 3, C_GREY)],
        [pc('stair', x, 2, 43, [3, 9, 2], 3, C_GREY), pc('stair', x, 11, 40, [3, 9, 2], 3, C_GREY)]];
    }
    var ws = yardStair(14), es = yardStair(56);
    step('Stairs to the west wall: the base', ws[0]);
    step('Stairs to the west wall: two flights', ws[1]);
    step('Stairs to the east wall: the base', es[0]);
    step('Stairs to the east wall: two flights', es[1]);

    /* ================= 8: the keep hall ================= */
    chapter('Keep: the great hall');
    var KG = { front: [{ c0: 0, c1: 4, a: 34, b: 37 }, { c0: 2, c1: 3, a: 27, b: 28 }, { c0: 2, c1: 3, a: 43, b: 44 }], side: [] };
    function keepCourse(c) {
      var y = courseY(c), even = c % 2 === 0, col = C_LIGHT;
      var front = even ? wall(true, 23, 48, 18, 1, y, gapsAt(KG.front, c), 0, 8, col) : wall(true, 24, 47, 18, 1, y, gapsAt(KG.front, c), 4, 8, col);
      var zb = even ? 17 : 18;
      return { front: front, sides: wall(false, 9, zb, 23, 1, y, gapsAt(KG.side, c), even ? 0 : 4, 8, col).concat(wall(false, 9, zb, 48, 1, y, gapsAt(KG.side, c), even ? 0 : 4, 8, col)) };
    }
    function keepSteps(c) { var k = keepCourse(c); steps('Keep, course ' + (c + 1) + ': front', k.front); steps('Keep, course ' + (c + 1) + ': sides', k.sides); }
    step('The keep door', [pc('door', 34, 1, 18, [4, 15, 1], 0, C_WOOD)].concat(keepCourse(0).front.filter(function (p) { return p.x < 34; }).slice(-1)));
    (function () {
      var k = keepCourse(0), first = k.front.filter(function (p) { return p.x < 34; }).slice(-1)[0];
      steps('Keep, course 1: front', k.front.filter(function (p) { return p !== first; }));
      steps('Keep, course 1: sides', k.sides);
    })();
    keepSteps(1);
    var cols = [24, 31, 32, 39, 40, 47].map(function (x) { return box('column', x, 1, 14, 1, 12, 1, C_SAND); });
    step('Columns for the hall', cols);
    step('Windows of the hall', [pc('window', 27, 7, 18, [2, 6, 1], 0, C_WOOD), pc('window', 43, 7, 18, [2, 6, 1], 0, C_WOOD)]);
    keepSteps(2);
    step('Stairs in the hall: the base', [box('plate', 39, 1, 11, 8, 1, 2, C_WOOD), box('brick', 44, 2, 11, 3, 3, 2, C_WOOD), box('brick', 44, 5, 11, 3, 3, 2, C_WOOD), box('brick', 44, 8, 11, 3, 3, 2, C_WOOD)]);
    step('Stairs in the hall: two flights', [pc('stair', 41, 2, 11, [3, 9, 2], 0, C_WOOD), pc('stair', 44, 11, 11, [3, 9, 2], 0, C_WOOD)]);
    keepSteps(3);
    step('Arches over the columns', [24, 32, 40].map(function (x) { return pc('arch', x, 13, 14, [8, 9, 1], 0, C_SAND); }));
    keepSteps(4); keepSteps(5); keepSteps(6);

    /* ================= 9: the keep's upper floor ================= */
    chapter('Keep: the upper floor');
    step('The floor: the back strip', [box('plate', 23, WALK_Y, 7, 8, 1, 4, C_WOOD), box('plate', 31, WALK_Y, 7, 8, 1, 4, C_WOOD), box('plate', 39, WALK_Y, 7, 8, 1, 4, C_WOOD), box('plate', 47, WALK_Y, 7, 2, 1, 4, C_WOOD)]);
    step('The floor: the front, round the stairs', [box('plate', 23, WALK_Y, 11, 8, 1, 8, C_WOOD), box('plate', 31, WALK_Y, 11, 8, 1, 8, C_WOOD), box('plate', 39, WALK_Y, 13, 8, 1, 6, C_WOOD), box('plate', 47, WALK_Y, 11, 2, 1, 8, C_WOOD)]);
    step('Railings round the stairs', [pc('fence', 39, 23, 13, [4, 6, 1], 0, C_WOOD), pc('fence', 43, 23, 13, [4, 6, 1], 0, C_WOOD), pc('fence', 38, 23, 11, [2, 6, 1], 1, C_WOOD)]);
    // the upper storey stands on the back of the floor (z 7..14); in front of it, over the hall's front aisle, an open terrace with battlements
    var KU = { front: [{ c0: 0, c1: 4, a: 34, b: 37 }, { c0: 1, c1: 2, a: 27, b: 28 }, { c0: 1, c1: 2, a: 43, b: 44 }], back: [] };
    function upperCourse(c) {
      var y = 23 + 3 * c, even = c % 2 === 0, col = C_WHITE;
      var front = even ? wall(true, 23, 48, 14, 1, y, gapsAt(KU.front, c), 0, 8, col) : wall(true, 24, 47, 14, 1, y, gapsAt(KU.front, c), 4, 8, col);
      var back = wall(true, 24, 47, 7, 1, y, gapsAt(KU.back, c), even ? 4 : 0, 8, col);
      var zb = even ? 13 : 14;
      var sides = wall(false, 11, zb, 23, 1, y, [], 0, 0, col).concat(wall(false, 11, zb, 48, 1, y, [], 0, 0, col));
      return { front: front, back: back, sides: sides };
    }
    step('Three doors: two to the wall walk, one to the terrace', [pc('door', 23, 23, 7, [4, 15, 1], 1, C_WOOD), pc('door', 48, 23, 7, [4, 15, 1], 1, C_WOOD), pc('door', 34, 23, 14, [4, 15, 1], 0, C_WOOD)]);
    for (c = 0; c < 5; c++) {
      if (c === 1) step('Upper windows', [27, 43].map(function (x) { return pc('window', x, 26, 14, [2, 6, 1], 0, C_WOOD); }));
      var u = upperCourse(c);
      steps('Upper floor, course ' + (c + 1) + ': front', u.front);
      steps('Upper floor, course ' + (c + 1) + ': back and sides', u.back.concat(u.sides));
      if (c === 1) {
        var terr = []; for (var tx = 23; tx <= 43; tx += 4) terr.push(pc('crenel', tx, 23, 18, [4, 9, 1], 0, C_WHITE));
        steps('Battlements round the terrace', terr.concat([pc('crenel', 47, 23, 18, [2, 9, 1], 2, C_WHITE), pc('crenel', 23, 23, 16, [2, 9, 1], 1, C_WHITE), pc('crenel', 48, 23, 16, [2, 9, 1], 1, C_WHITE)]));
      }
    }

    /* ================= 10: wall walk ================= */
    chapter('Wall walk');
    function crenelLine(alongX, a, b, o) {
      var out = [];
      for (var v = a; v + 3 <= b; v += 4) out.push(alongX ? pc('crenel', v, WALK_Y, o, [4, 9, 1], 0, C_GREY) : pc('crenel', o, WALK_Y, v, [4, 9, 1], 1, C_GREY));
      return out;
    }
    var cS = crenelLine(true, 16, 55, 56), cW = crenelLine(false, 12, 51, 11), cE = crenelLine(false, 12, 51, 60);

    step('Battlements beside the keep', [pc('crenel', 16, WALK_Y, 7, [4, 9, 1], 0, C_GREY), pc('crenel', 20, WALK_Y, 7, [2, 9, 1], 0, C_GREY),
      pc('crenel', 50, WALK_Y, 7, [2, 9, 1], 2, C_GREY), pc('crenel', 52, WALK_Y, 7, [4, 9, 1], 0, C_GREY)]);
    function walkPlates(alongX, a, b, o) {
      var out = [];
      for (var v = a; v <= b; v += 8) out.push(alongX ? box('plate', v, WALK_Y, o, Math.min(8, b - v + 1), 1, 2, C_DARK) : box('plate', o, WALK_Y, v, 2, 1, Math.min(8, b - v + 1), C_DARK));
      return out;
    }
    steps('Battlements over the gate', cS);
    steps('The walkway over the gate', walkPlates(true, 16, 55, 54));
    steps('Battlements on the west wall', cW);
    steps('The walkway on the west wall', walkPlates(false, 12, 51, 12));
    steps('Battlements on the east wall', cE);
    steps('The walkway on the east wall', walkPlates(false, 12, 51, 58));
    step('The walkway west of the keep', [box('plate', 16, WALK_Y, 8, 4, 1, 2, C_DARK), box('plate', 20, WALK_Y, 8, 3, 1, 2, C_DARK)]);
    step('The walkway east of the keep', [box('plate', 49, WALK_Y, 8, 3, 1, 2, C_DARK), box('plate', 52, WALK_Y, 8, 4, 1, 2, C_DARK)]);
    step('Steps up to the front towers', [pc('stair', 16, 23, 54, [3, 9, 2], 2, C_GREY), pc('stair', 53, 23, 54, [3, 9, 2], 0, C_GREY),
      pc('stair', 12, 23, 49, [3, 9, 2], 1, C_GREY), pc('stair', 58, 23, 49, [3, 9, 2], 1, C_GREY)]);
    step('Steps up to the back towers', [pc('stair', 16, 23, 8, [3, 9, 2], 2, C_GREY), pc('stair', 53, 23, 8, [3, 9, 2], 0, C_GREY),
      pc('stair', 12, 23, 12, [3, 9, 2], 3, C_GREY), pc('stair', 58, 23, 12, [3, 9, 2], 3, C_GREY)]);

    /* ================= 11: tower tops ================= */
    chapter('Tower tops');
    var swc = crenelRing(8, 52, 32, [[12, 52], [13, 52], [15, 54], [15, 55]], C_GREY);
    var sec = crenelRing(56, 52, 32, [[58, 52], [59, 52], [56, 54], [56, 55]], C_GREY);
    steps('Battlements on the south-west tower', swc);
    steps('Battlements on the south-east tower', sec);
    var t1 = tooth(swc, [36, 32]), t2 = tooth(sec, [36, 32]);
    function flagAt(t, col) { return t.x < 36 ? pc('flag', t.x - 2, t.y + 1, t.z, [3, 12, 1], 2, col) : pc('flag', t.x, t.y + 1, t.z, [3, 12, 1], 0, col); }   // the pole stands on the merlon, the cloth flies outward
    step('Two flags', [flagAt(t1, C_SKY), flagAt(t2, C_YELLOW)]);
    // north-east: a lookout with railings and a red cone on four columns
    step('Lookout: four columns', [[56, 4], [63, 4], [56, 11], [63, 11]].map(function (q) { return box('column', q[0], 32, q[1], 1, 12, 1, C_WHITE); }));
    step('Lookout: railings', [pc('fence', 57, 32, 4, [4, 6, 1], 0, C_WOOD), pc('fence', 61, 32, 4, [2, 6, 1], 0, C_WOOD), pc('fence', 63, 32, 5, [4, 6, 1], 1, C_WOOD),
      pc('fence', 63, 32, 9, [2, 6, 1], 1, C_WOOD)]);
    step('Lookout: short columns on top', [[56, 4], [63, 4], [56, 11], [63, 11]].map(function (q) { return box('column', q[0], 44, q[1], 1, 3, 1, C_WHITE); }));
    step('Lookout: the roof', [box('plate', 56, 47, 4, 8, 1, 8, C_WOOD), box('cone', 57, 48, 5, 6, 12, 6, C_BRICKRED)]);
    // north-west: the tall tower, a room above the wall walk with two doors, then a slate cone
    var NWG = [{ side: 'E', c0: 0, c1: 4, a: 7, b: 10 }, { side: 'S', c0: 0, c1: 4, a: 11, b: 14 }, { side: 'N', c0: 5, c1: 6, a: 11, b: 12 }, { side: 'W', c0: 5, c1: 6, a: 7, b: 8 }];
    step('Tall tower: two doors', [pc('door', 15, 32, 7, [4, 15, 1], 1, C_WOOD), pc('door', 11, 32, 11, [4, 15, 1], 0, C_WOOD)]);
    for (c = 0; c < 7; c++) {
      if (c === 5) step('Tall tower: windows', [pc('window', 11, 47, 4, [2, 6, 1], 0, C_WOOD), pc('window', 8, 47, 7, [2, 6, 1], 1, C_WOOD)]);
      var rc = ringCourse(8, 4, c, 32 + 3 * c, NWG, C_GREY);
      if (c % 2 === 1 && c < 6 && rc.length <= 4) {
        var rc2 = ringCourse(8, 4, c + 1, 35 + 3 * c, NWG, C_GREY);
        if (rc.length + rc2.length <= 8 && c + 1 !== 5) { steps('Tall tower, courses ' + (c + 1) + ' and ' + (c + 2), byType(rc).concat(byType(rc2))); c++; continue; }
      }
      steps('Tall tower, course ' + (c + 1), rc);
    }
    step('Tall tower: the slate roof', [box('plate', 8, 53, 4, 8, 1, 8, C_DARK), box('cone', 9, 54, 5, 6, 12, 6, C_DARK)]);

    /* ================= 12: keep roof and details ================= */
    chapter('Keep roof and details');
    function gable(k, second) {   // stepped gables at x = 23 and x = 48: row k is 8 - 2k long
      var y = 38 + 6 * k + (second ? 3 : 0), a = 7 + k, b = 14 - k, out = [];
      [23, 48].forEach(function (x) { out = out.concat(wall(false, a, b, x, 1, y, [], second ? 0 : 4, 8, C_WHITE)); });
      return out;
    }
    function roofRow(k, south) {
      var out = [];
      for (var x = 24; x <= 44; x += 4) out.push(south ? pc('roof', x, 38 + 6 * k, 13 - k, [2, 6, 4], 1, C_BRICKRED) : pc('roof', x, 38 + 6 * k, 7 + k, [2, 6, 4], 3, C_BRICKRED));
      return out;
    }
    for (var k = 0; k < 3; k++) {
      steps('Gables, row ' + (k + 1), gable(k, false).concat(gable(k, true)));
      step('Roof, row ' + (k + 1) + ': back', roofRow(k, false));
      step('Roof, row ' + (k + 1) + ': front', roofRow(k, true));
    }
    steps('The tops of the gables', gable(3, false).concat(gable(3, true)));
    var ridge = []; for (var rx = 24; rx <= 44; rx += 4) ridge.push(box('ridge', rx, 56, 10, 4, 6, 2, C_DARK));
    step('The roof ridge', ridge);
    step('Torches at the gates', [pc('torch', 31, 7, 57, [1, 3, 1], 1, 0), pc('torch', 40, 7, 57, [1, 3, 1], 1, 0), pc('torch', 33, 7, 19, [1, 3, 1], 1, 0), pc('torch', 38, 7, 19, [1, 3, 1], 1, 0)]);
    step('Flags on the keep', [pc('flag', 21, 62, 10, [3, 12, 1], 2, C_SKY), pc('flag', 48, 62, 11, [3, 12, 1], 0, C_YELLOW)]);

    // size (the castle without the road in front and without flag cloth)
    var minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9, maxy = 0;
    P.forEach(function (p) {
      maxy = Math.max(maxy, p.y + p.sy);
      if (p.k === 'flag' || (p.k === 'tile' && p.y === 0)) return;
      minx = Math.min(minx, p.x); maxx = Math.max(maxx, p.x + p.sx); minz = Math.min(minz, p.z); maxz = Math.max(maxz, p.z + p.sz);
    });
    var nSteps = 0; chapters.forEach(function (ch) { nSteps += ch.steps.length; });
    return {
      id: 'castle', name: 'Small castle',
      grid: { x: 0, z: 4 },   // where the base plate's 8-stud lines start, so the foundation's edges lie on lines
      blurb: 'A walled castle with four corner towers, a gate, a keep with a great hall and a steep red roof, and a wall walk all the way round.',
      size: { x: maxx - minx, z: maxz - minz, h: Math.ceil(maxy / 3) },
      pieces: P, chapters: chapters, origin: { x: minx, y: 0, z: minz },
      gate: { x0: 33, x1: 38, z0: 55, z1: 56, side: 'south', spawnZ: 64.5, spawnY: 1 },
      stepCount: nSteps,
      plate: { w: 72, d: 72 }, icon: 'cone', difficulty: 2
    };
  }

  /* ================= Kiz Kulesi (version 4) =================
     The Maiden's Tower on its islet plot (40 x 40 plate). Plate studs: x 0..39 west to east, z 0..39 north to south; the door faces +Z (the causeway).
     Heights in layers (a brick = 3). Storeys of the tower are 6 courses + a floor plate band: courses at y(c) = 1 + 3c + floor(c / 6).
     PLAN
       - the islet quay: dark stone plates over the whole plot (16x16, 8x16, 16x8, 8x8, on the 8-stud squares) and a sand path from the front edge to the door;
       - the low house H (white plaster, x 8..19, z 13..22, 6 courses, y 1..18) with a door in the middle of its front (x 12..15) and a low red roof
         of 3x4 slopes with a ridge (ridge top at layer 27);
       - the tower T (light stone, x 20..29, z 13..22, 10 x 10, 18 courses in three storeys, floor bands of sand plates at y 19, 38 and 57);
         it shares its west wall with H (door x 20, z 16..19); inside, one straight stair run per storey (two flights on three support bricks),
         each under a gap left in the floor band above;
       - the balcony at y 57: 2 studs wider than the tower all round, carried on flipped-slope brackets in the last course, with a wooden railing;
       - the kiosk: an eight-sided dark wood storey on the tower top (x 21..28, z 14..21; angled corners, tall windows, a door to the balcony), y 58..75;
       - the lead grey (colour 12, new) brim (eaves) at y 76, the dome at y 79..90, a golden spire and the red flag on top (flag top at layer 109).
     NEW KINDS (sizes are [length, layers, width] at r = 0):
       - corner [2,3,2], [2,12,2]: a 2x2 brick with one corner cut away at an angle: every cell but local (i=0, j=0) (at r = 0 the min-x, min-z cell);
         drawn as a prism cut along i + j = 1.7, studs on the three filled cells. Four of them, turned r = 0 (NW), 1 (NE), 2 (SE), 3 (SW), make an octagon.
       - dome [10,3,10] (the brim) and [8,12,8] (the dome): round, centred on the box; a cell is filled when its centre lies within the radius of its layer:
         brim 4.4, 5.3, 4.4 (layers 0, 1, 2); dome 4 * (0.2 + 0.8 * (1 - t^2.5)^1.2) with t = (dy + 0.5) / 12. Not turnable.
       - spire [2,9,2]: full box, drawn as a round base and a thin tapering pole with golden balls at the centre of the 2x2. Not turnable.
     NEW SIZES of existing kinds: plate [10,1,2] (floor strips that span the tower wall to wall), plate [12,1,2] (the balcony), slope [3,3,4], ridge [4,3,2] (a low roof),
       window [2,12,1] (a tall window), flag [4,12,2] (a flag whose pole stands at the centre of its 2x2, on the spire). */
  function makeKizKulesi(opt) {
    opt = opt || {};
    var P = [], chapters = [], cur = null;
    var C_BRICKRED = 5, C_GREEN = 9, C_SKY = 10, C_YELLOW = 11;
    function box(k, x, y, z, dx, dy, dz, c) {
      var d = KINDS[k];
      for (var i = 0; i < d.sizes.length; i++) {
        var s = d.sizes[i]; if (s[1] !== dy) continue;
        if (s[0] === dx && s[2] === dz) return { k: k, x: x, y: y, z: z, sx: dx, sy: dy, sz: dz, r: 0, u: 0, c: c };
        if (s[0] === dz && s[2] === dx) return { k: k, x: x, y: y, z: z, sx: dx, sy: dy, sz: dz, r: 1, u: 0, c: c };
      }
      throw new Error('kizkulesi: no ' + k + ' ' + dx + 'x' + dy + 'x' + dz);
    }
    function pc(k, x, y, z, base, r, c, u) {
      r = r | 0; var s = (r & 1) ? [base[2], base[1], base[0]] : base;
      return { k: k, x: x, y: y, z: z, sx: s[0], sy: s[1], sz: s[2], r: r, u: u | 0, c: c };
    }
    function chapter(name) { cur = { name: name, steps: [] }; chapters.push(cur); }
    function step(title, list) {
      if (!list.length) return;
      var idx = list.map(function (p) { P.push(p); return P.length - 1; });
      cur.steps.push({ title: title, pieces: idx });
    }
    // split into steps of at most `max` pieces and 3 distinct parts, sizes as even as possible, never a lone piece
    function steps(title, list, max) {
      max = max || 8;
      if (!list.length) return;
      var parts = [], curp = [], types = {};
      var n = Math.ceil(list.length / max), want = Math.ceil(list.length / n);
      list.forEach(function (p) {
        var t = partKey(p), nt = Object.keys(types).length + (types[t] ? 0 : 1);
        if (curp.length >= want || nt > 3) { parts.push(curp); curp = []; types = {}; }
        curp.push(p); types[t] = 1;
      });
      if (curp.length) parts.push(curp);
      for (var i = parts.length - 1; i > 0; i--) if (parts[i].length === 1) {
        var q = parts[i - 1];
        if (q.length > 2) parts[i].unshift(q.pop()); else { parts[i - 1] = q.concat(parts[i]); parts.splice(i, 1); }
      }
      parts.forEach(function (pp, k) { step(parts.length > 1 ? title + ' (' + (k + 1) + ' of ' + parts.length + ')' : title, pp); });
    }
    function byType(list) { return list.slice().sort(function (a, b) { return partKey(a) < partKey(b) ? -1 : partKey(a) > partKey(b) ? 1 : 0; }); }

    /* ---- bonded straight walls (as in the castle) ---- */
    function minus(a, b, gaps) {
      var iv = [[a, b]];
      (gaps || []).forEach(function (g) {
        var nx = [];
        iv.forEach(function (r) {
          if (g[1] < r[0] || g[0] > r[1]) { nx.push(r); return; }
          if (g[0] > r[0]) nx.push([r[0], g[0] - 1]);
          if (g[1] < r[1]) nx.push([g[1] + 1, r[1]]);
        });
        iv = nx;
      });
      return iv;
    }
    var _comps = {};
    function comps(n, most) {
      var key = n + ',' + most; if (_comps[key]) return _comps[key];
      var out = [];
      (function rec(left, acc) {
        if (left === 0) { out.push(acc.slice()); return; }
        if (acc.length >= most) return;
        [8, 6, 4, 3, 2, 1].forEach(function (l) { if (l <= left) { acc.push(l); rec(left - l, acc); acc.pop(); } });
      })(n, []);
      return (_comps[key] = out);
    }
    var lastJoints = {};
    function wall(alongX, a, b, o, y, gaps, c) {
      var out = [], line = (alongX ? 'x' : 'z') + o, prev = lastJoints[line] && lastJoints[line].y < y && lastJoints[line].y >= y - 4 ? lastJoints[line].j : {}, joints = {};
      minus(a, b, gaps).forEach(function (r) {
        var n = r[1] - r[0] + 1, minP = Math.ceil(n / 8) + (n % 8 === 5 || n % 8 === 7 ? 1 : 0), best = null;
        comps(n, minP + 1).forEach(function (ls) {
          var at = r[0], hit = 0, ones = 0;
          for (var i = 0; i < ls.length; i++) { if (ls[i] === 1) ones++; at += ls[i]; if (i < ls.length - 1 && prev[at]) hit++; }
          var score = ls.length * 2 + hit * 5 + ones * 1.5 + (ls[0] === 1 || ls[ls.length - 1] === 1 ? 1 : 0);
          if (!best || score < best.score) best = { score: score, ls: ls };
        });
        var at = r[0];
        best.ls.forEach(function (l, i) {
          out.push(alongX ? box('brick', at, y, o, l, 3, 1, c) : box('brick', o, y, at, 1, 3, l, c));
          at += l; if (i < best.ls.length - 1) joints[at] = 1;
        });
      });
      lastJoints[line] = { y: y, j: joints };
      return out;
    }

    /* ---- layout ---- */
    var TX = 20, TZ = 13, HX = 8;                 // tower x 20..29, z 13..22; house x 8..19 (+ the tower's west wall)
    function cy(c) { return 1 + 3 * c + Math.floor(c / 6); }   // course c of the tower (and the house) stands at this layer
    var F = [1, 20, 39, 58];                       // floor surfaces of the tower storeys (plate bands at F - 1)
    var C_T = C_LIGHT, C_H = C_WHITE, C_BAND = C_SAND, C_Q = C_DARK, C_W = C_WOOD, C_DOME = 12;   // 12 = lead grey
    // stair runs: one per storey, along x or z in a pair of rows (p, p+1), climbing toward +1 or -1
    var RUN = opt.runs || [{ ax: 'x', p: 2, dir: 1 }, { ax: 'x', p: 6, dir: -1 }, { ax: 'x', p: 4, dir: 1 }];
    // openings: { side: N|S|W|E (tower) or hN|hS|hW (house), a, b (studs along that side, absolute), c0, c1 }
    var OPEN = [
      { side: 'W', a: 16, b: 19, c0: 0, c1: 4 },                      // tower door from the house
      { side: 'hS', a: 12, b: 15, c0: 0, c1: 4 },                     // house door
      { side: 'hS', a: 9, b: 10, c0: 2, c1: 3 }, { side: 'hS', a: 17, b: 18, c0: 2, c1: 3 },
      { side: 'hW', a: 17, b: 18, c0: 2, c1: 3 }, { side: 'hN', a: 13, b: 14, c0: 2, c1: 3 },
      { side: 'E', a: 17, b: 18, c0: 2, c1: 3 },
      { side: 'S', a: 24, b: 25, c0: 8, c1: 9 }, { side: 'N', a: 24, b: 25, c0: 8, c1: 9 }, { side: 'E', a: 17, b: 18, c0: 8, c1: 9 },
      { side: 'S', a: 24, b: 25, c0: 14, c1: 15 }, { side: 'N', a: 24, b: 25, c0: 14, c1: 15 },
      { side: 'E', a: 17, b: 18, c0: 14, c1: 15 }, { side: 'W', a: 17, b: 18, c0: 14, c1: 15 }
    ];
    var BRK = opt.brackets || [1, 3, 5, 8];        // bracket positions (tower-local) along each side in the last course
    function gaps(side, c) {
      var out = OPEN.filter(function (o) { return o.side === side && c >= o.c0 && c <= o.c1; }).map(function (o) { return [o.a, o.b]; });
      if (c === 17 && side.length === 1) BRK.forEach(function (v) { var a = (side === 'N' || side === 'S') ? TX + v : TZ + v; out.push([a, a]); });
      return out;
    }
    function windowsAt(c) {
      return OPEN.filter(function (o) { return o.c0 === c && o.b - o.a === 1; }).map(function (o) {
        var y = cy(c), col = o.side.charAt(0) === 'h' ? C_W : C_W;
        switch (o.side) {
          case 'N': return pc('window', o.a, y, TZ, [2, 6, 1], 0, col);
          case 'S': return pc('window', o.a, y, TZ + 9, [2, 6, 1], 0, col);
          case 'W': return pc('window', TX, y, o.a, [2, 6, 1], 1, col);
          case 'E': return pc('window', TX + 9, y, o.a, [2, 6, 1], 1, col);
          case 'hN': return pc('window', o.a, y, TZ, [2, 6, 1], 0, col);
          case 'hS': return pc('window', o.a, y, TZ + 9, [2, 6, 1], 0, col);
          case 'hW': return pc('window', HX, y, o.a, [2, 6, 1], 1, col);
        }
      });
    }
    // one course of the tower ring (even: north and south sides run the full 10; odd: west and east)
    function towerCourse(c, col) {
      var y = cy(c), even = c % 2 === 0, x0 = TX, x1 = TX + 9, z0 = TZ, z1 = TZ + 9;
      var xa = even ? x0 : x0 + 1, xb = even ? x1 : x1 - 1, za = even ? z0 + 1 : z0, zb = even ? z1 - 1 : z1;
      return {
        N: wall(true, xa, xb, z0, y, gaps('N', c), col), S: wall(true, xa, xb, z1, y, gaps('S', c), col),
        W: wall(false, za, zb, x0, y, gaps('W', c), col), E: wall(false, za, zb, x1, y, gaps('E', c), col)
      };
    }
    // one course of the house: north and south walls x 8..19 (odd: 9..19), west wall z 14..21 (odd: 13..22)
    function houseCourse(c) {
      var y = cy(c), even = c % 2 === 0;
      return {
        N: wall(true, even ? HX : HX + 1, TX - 1, TZ, y, gaps('hN', c), C_H),
        S: wall(true, even ? HX : HX + 1, TX - 1, TZ + 9, y, gaps('hS', c), C_H),
        W: wall(false, even ? TZ + 1 : TZ, even ? TZ + 8 : TZ + 9, HX, y, gaps('hW', c), C_H)
      };
    }
    // the stair run of storey k: a list of pieces [flight 1, three support bricks, flight 2] in build order, and the gap it needs in the floor above
    function stairRun(k) {
      var R = RUN[k], f = F[k], up = R.dir > 0, pa = R.p, out = { flight1: null, supports: [], flight2: null };
      // along the run, tower-local: approach at 1 (up) or 8 (down); flight 1 cols 2..4 or 5..7; flight 2 the others
      var a1 = up ? 2 : 5, a2 = up ? 5 : 2, r = R.ax === 'x' ? (up ? 0 : 2) : (up ? 1 : 3);
      function at(a, len, y, k2, base, rr, colr) {   // a piece over run positions a..a+len-1, rows pa..pa+1
        return R.ax === 'x' ? pc(k2, TX + a, y, TZ + pa, base, rr, colr) : pc(k2, TX + pa, y, TZ + a, base, rr, colr);
      }
      out.flight1 = at(a1, 3, f, 'stair', [3, 9, 2], r, C_T);
      for (var i = 0; i < 3; i++) out.supports.push(R.ax === 'x' ? box('brick', TX + a2, f + 3 * i, TZ + pa, 3, 3, 2, C_T) : box('brick', TX + pa, f + 3 * i, TZ + a2, 2, 3, 3, C_T));
      out.flight2 = at(a2, 3, f + 9, 'stair', [3, 9, 2], r, C_T);
      return out;
    }
    // the floor band above storey k (k = 0, 1, 2 -> plates at F[k+1] - 1): 10x2 strips across the tower; the run's row pair gets only caps on the walls
    // the run's row pair gets only caps on the walls: 1 stud at the approach end (the figure's head needs the room above it), 2 at the exit end
    // (the landing). Strips beside the gap come last, so the strip next to them stops them sliding into the gap.
    function floorBand(k) {
      var R = RUN[k], y = F[k + 1] - 1, out = [], caps = [], up = R.dir > 0;
      var cw0 = up ? 1 : 2, cw1 = up ? 2 : 1;   // cap widths at the low (x or z = 0) and high (= 9) ends
      var rows = [0, 2, 4, 6, 8].filter(function (q) { return q !== R.p; }).sort(function (a, b) { return Math.abs(b - R.p) - Math.abs(a - R.p); });
      rows.forEach(function (q) { out.push(R.ax === 'x' ? box('plate', TX, y, TZ + q, 10, 1, 2, C_BAND) : box('plate', TX + q, y, TZ, 2, 1, 10, C_BAND)); });
      [[0, cw0], [10 - cw1, cw1]].forEach(function (cv) {
        caps.push(R.ax === 'x' ? box('plate', TX + cv[0], y, TZ + R.p, cv[1], 1, 2, C_BAND) : box('plate', TX + R.p, y, TZ + cv[0], 2, 1, cv[1], C_BAND));
      });
      return { strips: out, caps: caps };
    }
    function tcourse(c) { var t = towerCourse(c, C_T); return t.N.concat(t.S, t.W, t.E); }
    // a tower course as two steps when it is big: front and back, then the sides
    function towerSteps(c) {
      var t = towerCourse(c, C_T), fb = t.S.concat(t.N), sd = t.E.concat(t.W);
      if (fb.length + sd.length <= 5) { steps('Tower, course ' + (c + 1), fb.concat(sd)); return; }
      steps('Tower, course ' + (c + 1) + ': front and back', fb); steps('Tower, course ' + (c + 1) + ': sides', sd);
    }

    /* ================= 1: the islet ================= */
    chapter('The islet');
    // the quay covers the whole plot, on the 8-stud squares: every plate lies against the edge of the plot or against plates already placed
    function Q(x, z, w, d) { return box('plate', x, 0, z, w, 1, d, C_Q); }
    step('Two big plates in the back corner', [Q(0, 0, 16, 16), Q(16, 0, 16, 16)]);
    step('Two more in front of them', [Q(0, 16, 16, 16), Q(16, 16, 16, 16)]);
    step('The east side', [Q(32, 0, 8, 16), Q(32, 16, 8, 16), Q(32, 32, 8, 8)]);
    step('The front, and the path from the landing', [Q(0, 32, 16, 8), Q(16, 32, 16, 8)].concat([36, 38].map(function (z) { return box('tile', 12, 1, z, 4, 1, 2, C_SAND); })));
    step('The path to the door', [26, 28, 30, 32, 34].map(function (z) { return box('tile', 12, 1, z, 4, 1, 2, C_SAND); }));

    /* ================= 2: ground floor ================= */
    chapter('The ground floor');
    var S0 = stairRun(0);
    for (var c = 0; c < 6; c++) {
      if (c === 0) step('Two doors', [pc('door', TX, 1, 16, [4, 15, 1], 1, C_W), pc('door', 12, 1, TZ + 9, [4, 15, 1], 0, C_W)]);
      if (c === 2) { var w2 = windowsAt(2); step('Windows', w2); }
      var h = houseCourse(c), t = towerCourse(c, C_T);
      steps('Course ' + (c + 1) + ': the house', h.S.concat(h.W, h.N));
      steps('Course ' + (c + 1) + ': the tower', t.S.concat(t.E, t.N, t.W));
      if (c === 1) { step('Stairs in the tower: the first flight', [S0.flight1].concat(S0.supports.slice(0, 1))); step('Stairs in the tower: the second flight', S0.supports.slice(1).concat([S0.flight2])); }
    }
    /* ================= 3: the roof of the house ================= */
    chapter('The red roof');
    var y0 = cy(6) - 1;   // 19: on top of the walls
    var F1 = floorBand(0);
    steps('The first floor of the tower', F1.strips.concat(F1.caps));
    function roofRow(south, k) {
      var out = [];
      for (var x = HX; x < TX; x += 4) out.push(south ? pc('slope', x, y0 + 3 * k, TZ + 7 - 2 * k, [3, 3, 4], 1, C_ROOF) : pc('slope', x, y0 + 3 * k, TZ + 2 * k, [3, 3, 4], 3, C_ROOF));
      return out;
    }
    step('The gable and the first roof row at the back', [box('brick', HX, y0, TZ + 4, 1, 3, 2, C_H)].concat(roofRow(false, 0)));
    step('The first roof row at the front', roofRow(true, 0));
    step('The second roof row at the back', roofRow(false, 1));
    step('The second roof row at the front', roofRow(true, 1));
    var rid = []; for (var rx = HX; rx < TX; rx += 4) rid.push(box('ridge', rx, y0 + 6, TZ + 4, 4, 3, 2, C_ROOF));
    step('The ridge', rid);

    /* ================= 4: the tower ================= */
    chapter('The tower');
    var S1 = stairRun(1);
    for (c = 6; c < 12; c++) {
      if (c === 8) step('Windows of the tower', windowsAt(8));
      towerSteps(c);
      if (c === 7) { step('Stairs: the first flight', [S1.flight1].concat(S1.supports.slice(0, 1))); step('Stairs: the second flight', S1.supports.slice(1).concat([S1.flight2])); }
    }
    var F2 = floorBand(1);
    steps('The second floor', F2.strips.concat(F2.caps));

    /* ================= 5: the top of the tower ================= */
    chapter('The top of the tower');
    var S2 = stairRun(2);
    for (c = 12; c < 18; c++) {
      if (c === 14) step('More windows', windowsAt(14));
      if (c === 17) {
        var t17 = towerCourse(17, C_T), br = [];
        BRK.forEach(function (v) {
          br.push(pc('slope', TX + v, cy(17), TZ - 1, [2, 3, 1], 3, C_W, 1), pc('slope', TX + v, cy(17), TZ + 9, [2, 3, 1], 1, C_W, 1),
            pc('slope', TX - 1, cy(17), TZ + v, [2, 3, 1], 2, C_W, 1), pc('slope', TX + 9, cy(17), TZ + v, [2, 3, 1], 0, C_W, 1));
        });
        steps('The last course', t17.N.concat(t17.S, t17.W, t17.E));
        steps('Brackets for the balcony', br.filter(function (p) { return p.z < TZ || p.z > TZ + 8; }));
        steps('More brackets', br.filter(function (p) { return !(p.z < TZ || p.z > TZ + 8); }));
        continue;
      }
      towerSteps(c);
      if (c === 13) { step('Stairs: the first flight', [S2.flight1].concat(S2.supports.slice(0, 1))); step('Stairs: the second flight', S2.supports.slice(1).concat([S2.flight2])); }
    }

    /* ================= 6: the balcony ================= */
    chapter('The balcony');
    var F3 = floorBand(2), yb = F[3] - 1;
    steps('The top of the tower', F3.strips);
    // the balcony: four 2x12 plates in a pinwheel round the tower top, each over one side's brackets and one corner. A plate settles where it rests
    // on the most brackets; pointing at the bracket 3 studs (north, east) or 5 studs (south, west) from its start puts it exactly in place.
    step('The balcony: front and back', [box('plate', TX - 2, yb, TZ - 2, 12, 1, 2, C_W), box('plate', TX, yb, TZ + 10, 12, 1, 2, C_W)]);
    step('The balcony: the sides', [box('plate', TX + 10, yb, TZ - 2, 2, 1, 12, C_W), box('plate', TX - 2, yb, TZ, 2, 1, 12, C_W)].concat(F3.caps));
    var rail = [], yr = F[3];
    [TX - 2, TX + 2, TX + 6].forEach(function (x) { rail.push(pc('fence', x, yr, TZ - 2, [4, 6, 1], 0, C_W), pc('fence', x, yr, TZ + 11, [4, 6, 1], 0, C_W)); });
    rail.push(pc('fence', TX + 10, yr, TZ - 2, [2, 6, 1], 0, C_W), pc('fence', TX + 10, yr, TZ + 11, [2, 6, 1], 0, C_W));
    [TZ - 1, TZ + 3, TZ + 7].forEach(function (z) { rail.push(pc('fence', TX - 2, yr, z, [4, 6, 1], 1, C_W), pc('fence', TX + 11, yr, z, [4, 6, 1], 1, C_W)); });
    steps('The railing', rail);

    /* ================= 7: the kiosk ================= */
    chapter('The kiosk');
    var K0 = TX + 1, KZ = TZ + 1, yk = F[3];
    function corners(y, h) { return [pc('corner', K0, y, KZ, [2, h, 2], 0, C_W), pc('corner', K0 + 6, y, KZ, [2, h, 2], 1, C_W), pc('corner', K0 + 6, y, KZ + 6, [2, h, 2], 2, C_W), pc('corner', K0, y, KZ + 6, [2, h, 2], 3, C_W)]; }
    function sides(y, doors) {
      var out = [box('brick', K0 + 2, y, KZ, 4, 3, 1, C_W), box('brick', K0 + 2, y, KZ + 7, 4, 3, 1, C_W)];
      if (!doors) out.push(box('brick', K0, y, KZ + 2, 1, 3, 4, C_W), box('brick', K0 + 7, y, KZ + 2, 1, 3, 4, C_W));
      return out;
    }
    // doors to the balcony on the east and west sides (the stair comes up between them), tall windows on the north and south sides
    step('Four angled corners', corners(yk, 3));
    step('The sill and two doors to the balcony', sides(yk, true).concat([pc('door', K0 + 7, yk, KZ + 2, [4, 15, 1], 1, C_W), pc('door', K0, yk, KZ + 2, [4, 15, 1], 1, C_W)]));
    step('Tall corners', corners(yk + 3, 12));
    var win = [pc('window', K0 + 3, yk + 3, KZ, [2, 12, 1], 0, C_WHITE), pc('window', K0 + 3, yk + 3, KZ + 7, [2, 12, 1], 0, C_WHITE)];
    var cols = [box('column', K0 + 2, yk + 3, KZ, 1, 12, 1, C_W), box('column', K0 + 5, yk + 3, KZ, 1, 12, 1, C_W), box('column', K0 + 2, yk + 3, KZ + 7, 1, 12, 1, C_W),
      box('column', K0 + 5, yk + 3, KZ + 7, 1, 12, 1, C_W)];
    step('Tall windows front and back', win.concat(cols));
    step('The top of the kiosk', corners(yk + 15, 3).concat(sides(yk + 15, false)));

    /* ================= 8: the dome and the flag ================= */
    chapter('The dome and the flag');
    var yd = yk + 18;
    step('The wide brim, and lamps by the door', [box('dome', TX, yd, TZ, 10, 3, 10, C_DOME), pc('torch', 11, 7, TZ + 10, [1, 3, 1], 1, 0), pc('torch', 16, 7, TZ + 10, [1, 3, 1], 1, 0)]);
    step('The dome and the spire', [box('dome', TX + 1, yd + 3, TZ + 1, 8, 12, 8, C_DOME), box('spire', TX + 4, yd + 15, TZ + 4, 2, 9, 2, C_YELLOW)]);
    step('The red flag, and bollards on the quay', [pc('flag', TX + 4 - 2, yd + 24, TZ + 4, [4, 12, 2], 2, C_ROOF),
      box('column', 9, 1, 38, 1, 3, 1, C_Q), box('column', 18, 1, 38, 1, 3, 1, C_Q), box('column', 1, 1, 1, 1, 3, 1, C_Q), box('column', 38, 1, 1, 1, 3, 1, C_Q)]);

    var minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9, maxy = 0;
    P.forEach(function (p) {
      maxy = Math.max(maxy, p.y + p.sy);
      if (p.k === 'flag' || p.y === 0 || (p.y === 1 && (p.k === 'tile' || p.k === 'column'))) return;   // the building, without the quay, its path and bollards
      minx = Math.min(minx, p.x); maxx = Math.max(maxx, p.x + p.sx); minz = Math.min(minz, p.z); maxz = Math.max(maxz, p.z + p.sz);
    });
    var nSteps = 0; chapters.forEach(function (ch) { nSteps += ch.steps.length; });
    return {
      id: 'kizkulesi', name: 'Kız Kulesi',
      blurb: 'The Maiden’s Tower of Istanbul on its islet: a low white house, a stout stone tower with a balcony all round, an eight-sided kiosk and a lead dome with a red flag.',
      size: { x: maxx - minx, z: maxz - minz, h: Math.ceil(maxy / 3) },
      pieces: P, chapters: chapters, origin: { x: minx, y: 0, z: minz },
      gate: { x0: 13, x1: 14, z0: TZ + 9, z1: TZ + 9, side: 'south', spawnZ: 31.5, spawnY: 1 },
      stepCount: nSteps,
      plate: { w: 40, d: 40 }, icon: 'dome', difficulty: 2, properName: true,
      tower: { x: TX, z: TZ, floors: F.slice(), runs: RUN },
      // a real place: an information board (city: true = city studs, else plate studs; yaw 0 = the board faces +Z)
      board: { city: true, x: 239, z: 120.4, yaw: -0.55 },   // city studs: beside the main street, just before the causeway to the islet
      info: {
        title: 'Kız Kulesi', subtitle: 'The Maiden’s Tower · Istanbul',
        photo: 'img/kizkulesi.jpg', photoCredit: 'Photo taken before the 2021–2023 restoration',
        facts: [['Where', 'On an islet in the Bosphorus, about 200 m off Üsküdar'], ['Height', 'Over 25 m with the flagpole'], ['Restored', '2021–2023, open to visitors again']],
        text: [
          'Kız Kulesi stands on a tiny islet at the southern mouth of the Bosphorus, between the European and Asian shores of Istanbul.',
          'The islet has been in use for about 2,400 years. It began as a station for ships arriving from the Black Sea. In the 12th century a Byzantine emperor built a tower here, and a chain stretched from it across the strait to control who sailed through.',
          'Under the Ottomans it was a watchtower, then a lighthouse, and in 1829 a quarantine station. An earthquake in 1509 and a fire in 1721 destroyed earlier towers. The stone tower dates from the 18th century, and Sultan Mahmud II restored it in 1832.',
          'A legend gave it its name. An emperor was told that a snake would kill his daughter, so he shut her in the tower to keep her safe. The snake reached her anyway, hidden in a basket of fruit.',
          'After a two-year restoration that returned it to its early 19th-century look, with a wooden balcony and a lead dome, the tower reopened in May 2023.'
        ],
        sources: ['kizkulesi.gov.tr', 'Wikipedia: Maiden’s Tower', 'The Byzantine Legacy']
      }
    };
  }


  /* ================= Galata Kulesi (version 5) =================
     A round Genoese tower on a paved square, 40 x 40 plate. The tower (tower-local x, z 0..11, centre at the stud corner (6, 6), plate (TX+6, TZ+6))
     is a ring of curved pieces (cells at distance 5..6 from the centre), bonded by alternating A courses (four quarter rings, joints at north, east,
     south, west) and H courses (two half rings, joints on a diagonal). The three lower storeys have a lining (bricks and angled corners at distance
     4..5) that makes the wall thick and carries the floors; every storey ends with a flat ring (distance 3..6) and the next floor lies inside it.
     Storey k starts at layer 1 + 19 k: ground floor with the doorway (south, +Z), two floors, the arcade storey with eight arched windows,
     then the balcony (flat rings out to radius 8 and a round railing), the narrow top storey (radius 4) with doors east and west, and the roof:
     three cone sections, a cone and a gold finial. Stairs: straight runs of two flights inside, one per storey. */
  function makeGalata(opt) {
    opt = opt || {};
    var P = [], chapters = [], cur = null;
    var C_STONE = 13, C_GREY = 2, C_DK = C_DARK, C_W = C_WOOD, C_LEAD = 12, C_GOLD = 11, C_BLK = C_BLACK;
    var TX = 14, TZ = 12, CX = TX + 6, CZ = TZ + 6;
    function box(k, x, y, z, dx, dy, dz, c) {
      var d = KINDS[k];
      for (var i = 0; i < d.sizes.length; i++) {
        var s = d.sizes[i]; if (s[1] !== dy) continue;
        if (s[0] === dx && s[2] === dz) return { k: k, x: x, y: y, z: z, sx: dx, sy: dy, sz: dz, r: 0, u: 0, c: c };
        if (s[0] === dz && s[2] === dx) return { k: k, x: x, y: y, z: z, sx: dx, sy: dy, sz: dz, r: 1, u: 0, c: c };
      }
      throw new Error('galata: no ' + k + ' ' + dx + 'x' + dy + 'x' + dz);
    }
    function pc(k, x, y, z, base, r, c, u) {
      r = r | 0; var s = (r & 1) ? [base[2], base[1], base[0]] : base;
      return { k: k, x: x, y: y, z: z, sx: s[0], sy: s[1], sz: s[2], r: r, u: u | 0, c: c };
    }
    // tower-local brick / plate (x, z in tower studs)
    function tb(k, x, y, z, dx, dy, dz, c) { return box(k, TX + x, y, TZ + z, dx, dy, dz, c); }
    // a curved piece of size L x H x W, turned r, whose ring centre is the tower centre
    function ring(k, L, H, W, r, y, c) {
      var sp = curveSpec(k, L, H, W), o;
      if (r === 0) o = [sp.cx, sp.cz]; else if (r === 1) o = [W - sp.cz, sp.cx]; else if (r === 2) o = [L - sp.cx, W - sp.cz]; else o = [sp.cz, L - sp.cx];
      return pc(k, CX - o[0], y, CZ - o[1], [L, H, W], r, c);
    }
    function chapter(name) { cur = { name: name, steps: [] }; chapters.push(cur); }
    function step(title, list) {
      if (!list.length) return;
      var idx = list.map(function (p) { P.push(p); return P.length - 1; });
      cur.steps.push({ title: title, pieces: idx });
    }
    function steps(title, list, max) {
      max = max || 8;
      if (!list.length) return;
      var parts = [], curp = [], types = {};
      var n = Math.ceil(list.length / max), want = Math.ceil(list.length / n);
      list.forEach(function (p) {
        var t = partKey(p), nt = Object.keys(types).length + (types[t] ? 0 : 1);
        if (curp.length >= want || nt > 3) { parts.push(curp); curp = []; types = {}; }
        curp.push(p); types[t] = 1;
      });
      if (curp.length) parts.push(curp);
      for (var i = parts.length - 1; i > 0; i--) if (parts[i].length === 1) {
        var q = parts[i - 1];
        if (q.length > 2) parts[i].unshift(q.pop()); else { parts[i - 1] = q.concat(parts[i]); parts.splice(i, 1); }
      }
      parts.forEach(function (pp, k) { step(parts.length > 1 ? title + ' (' + (k + 1) + ' of ' + parts.length + ')' : title, pp); });
    }

    /* ---- the ring ---- */
    var hTurn = 0;
    function band(type, y, c, back) {   // one band of the outer ring; back = only the north half (the doorway stands in front)
      c = c == null ? C_STONE : c;
      if (type === 'H') { var a = hTurn++ % 2; return [ring('curve', 10, 3, 10, a, y, c), ring('curve', 10, 3, 10, a + 2, y, c)]; }
      var dims = type === 'A' ? [6, 3, 6] : type === 'W' ? [6, 6, 6] : type === 'ARC' ? [6, 12, 6] : type === 'L' ? [6, 1, 6] : [8, 1, 8];
      return (back ? [2, 3] : [0, 1, 2, 3]).map(function (r) { return ring('curve', dims[0], dims[1], dims[2], r, y, c); });
    }
    /* ---- the lining (distance 4..5): cardinal runs of 1x4 (or two 1x2) and four angled corners ---- */
    function lining(y, m, o) {
      o = o || {}; var out = [], two = m % 2 === 1;
      function run(side) {
        var cells = side === 'N' ? [4, 1, 'x'] : side === 'S' ? [4, 10, 'x'] : side === 'W' ? [1, 4, 'z'] : [10, 4, 'z'];
        var x = cells[0], z = cells[1], ax = cells[2];
        if (o.door && side === 'S') return [tb('brick', 4, y, 10, 1, 3, 1, C_STONE), tb('brick', 7, y, 10, 1, 3, 1, C_STONE)];
        if (two) return ax === 'x' ? [tb('brick', x, y, z, 2, 3, 1, C_STONE), tb('brick', x + 2, y, z, 2, 3, 1, C_STONE)] : [tb('brick', x, y, z, 1, 3, 2, C_STONE), tb('brick', x, y, z + 2, 1, 3, 2, C_STONE)];
        return [ax === 'x' ? tb('brick', x, y, z, 4, 3, 1, C_STONE) : tb('brick', x, y, z, 1, 3, 4, C_STONE)];
      }
      // corners: NW cells (2,2),(3,2),(2,3) -> r 2; NE (8,2),(9,2),(9,3) -> r 3; SW (2,8),(2,9),(3,9) -> r 1; SE (9,8),(8,9),(9,9) -> r 0
      var CN = { NW: [2, 2, 2, [[3, 2], [2, 3]]], NE: [8, 2, 3, [[8, 2], [9, 3]]], SW: [2, 8, 1, [[2, 8], [3, 9]]], SE: [8, 8, 0, [[9, 8], [8, 9]]] };
      ['N', 'E', 'S', 'W'].forEach(function (sd) { out = out.concat(run(sd)); });
      Object.keys(CN).forEach(function (kk) {
        var q = CN[kk];
        if (o.slit && o.slit.indexOf(kk) >= 0) q[3].forEach(function (c2) { out.push(tb('brick', c2[0], y, c2[1], 1, 3, 1, C_STONE)); });   // a window behind: leave the middle open
        else out.push(pc('corner', TX + q[0], y, TZ + q[1], [2, 3, 2], q[2], C_STONE));
      });
      return out;
    }
    /* ---- stairs: run k in rows p, p+1 (tower-local), two flights climbing toward +x (dir 1) or -x; a = x of the first flight ---- */
    var RUN = opt.runs || [{ p: 4, dir: -1, a: 6 }, { p: 6, dir: 1, a: 3 }, { p: 4, dir: -1, a: 6 }, { p: 6, dir: 1, a: 3, side: 5, solid: ['2,7'] }];
    var F = [1, 20, 39, 58, 78];
    function stairRun(k) {
      var R = RUN[k], f = F[k], up = R.dir > 0, r = up ? 0 : 2;
      var a1 = R.a, a2 = up ? R.a + 3 : R.a - 3, out = { flight1: null, supports: [], flight2: null };
      out.flight1 = pc('stair', TX + a1, f, TZ + R.p, [3, 9, 2], r, C_STONE);
      for (var i = 0; i < 3; i++) out.supports.push(tb('brick', a2, f + 3 * i, R.p, 3, 3, 2, C_STONE));
      out.flight2 = pc('stair', TX + a2, f + 9, TZ + R.p, [3, 9, 2], r, C_STONE);
      return out;
    }
    function runSteps(k, title) {
      var S = stairRun(k);
      step(title + ': the first flight', [S.flight1].concat(S.supports.slice(0, 1)));
      step(title + ': the second flight', S.supports.slice(1).concat([S.flight2]));
    }
    // the floor over run k (layer y): the round floor inside radius 5 (rows of the tower), the stairwell over the run left open
    // (from the foot of the run to the top of the second flight), and plates beside it
    var ROWS5_ = { 1: [4, 7], 2: [2, 9], 3: [2, 9], 4: [1, 10], 5: [1, 10], 6: [1, 10], 7: [1, 10], 8: [2, 9], 9: [2, 9], 10: [4, 7] };
    var LENS = [10, 8, 6, 4, 3, 2, 1];
    function split(a, b, two) {   // plates covering a..b, longest first (10 only as a 10x2)
      var out = [], x = a;
      while (x <= b) { var n = b - x + 1, l = LENS.filter(function (v) { return v <= n && (two || v < 10); })[0]; out.push([x, l]); x += l; }
      return out;
    }
    // floor plates over the cells inside radius `rad` (5 or 4) at layer y, leaving `holes` open: rows paired into 2-wide plates where they match
    var PL1 = [8, 6, 4, 3, 2, 1], PL2 = [12, 10, 8, 6, 4, 3, 2, 1];
    function fillPlates(y, rad, holes) {
      var cell = {}, out = [], x, z;
      for (z = 0; z < 12; z++) for (x = 0; x < 12; x++) { var u = x + 0.5 - 6, v = z + 0.5 - 6; if (u * u + v * v < rad * rad && !holes[x + ',' + z]) cell[x + ',' + z] = 1; }
      function runs(zz) { var r = [], st = -1; for (var xx = 0; xx <= 12; xx++) { var on = cell[xx + ',' + zz]; if (on && st < 0) st = xx; if (!on && st >= 0) { r.push([st, xx - 1]); st = -1; } } return r; }
      var below = {};   // cells of layer y - 1 already built (plates must rest on them)
      P.forEach(function (q) { if (q.y <= y - 1 && q.y + q.sy > y - 1) pieceCells(q).forEach(function (c) { if (c.y === y - 1) below[(c.x - TX) + ',' + (c.z - TZ)] = 1; }); });
      function lens(n, two) { return (two ? PL2 : PL1).filter(function (v) { return v <= n; }); }
      function okLen(l, two) { return (two ? PL2 : PL1).indexOf(l) >= 0; }
      function sup(xa, l, zz, two) { for (var k = xa; k < xa + l; k++) if (below[k + ',' + zz] || (two && below[k + ',' + (zz + 1)])) return true; return false; }
      for (z = 0; z < 12; z++) {
        runs(z).forEach(function (r) {
          var two = runs(z + 1).some(function (q) { return q[0] === r[0] && q[1] === r[1]; });
          var n = r[1] - r[0] + 1, cut = [];
          if (okLen(n, two)) cut = [n];
          else {   // two pieces, each resting on something: the longer first
            lens(n - 1, two).some(function (l1) { if (okLen(n - l1, two) && sup(r[0], l1, z, two) && sup(r[0] + l1, n - l1, z, two)) { cut = [l1, n - l1]; return true; } return false; });
            if (!cut.length) { var xa0 = r[0]; while (xa0 <= r[1]) { var l0 = lens(r[1] - xa0 + 1, two)[0]; cut.push(l0); xa0 += l0; } }
          }
          var xa = r[0];
          cut.forEach(function (l) {
            out.push(tb('plate', xa, y, z, l, 1, two ? 2 : 1, C_STONE));
            for (var k = xa; k < xa + l; k++) { delete cell[k + ',' + z]; if (two) delete cell[k + ',' + (z + 1)]; }
            xa += l;
          });
        });
      }
      return out;
    }
    // the stairwell over run k: the run's rows from the foot of the run to the top of the second flight
    function well(k) {
      var R = RUN[k], up = R.dir > 0, w0 = up ? R.a - 1 : R.a - 3, w1 = up ? R.a + 5 : R.a + 3, h = {};
      for (var x = w0; x <= w1; x++) { h[x + ',' + R.p] = 1; h[x + ',' + (R.p + 1)] = 1; }
      if (R.side) for (x = w0; x <= w1; x++) h[x + ',' + R.side] = 1;
      (R.solid || []).forEach(function (c) { delete h[c]; });
      return h;
    }
    function floorOver(k, y, rad) { return fillPlates(y, rad || 5, well(k)); }
    function half(q) { var dx = q.x + q.sx / 2 - CX, dz = q.z + q.sz / 2 - CZ; return dx + dz < 0 || (dx + dz === 0 && dx < 0); }
    function floorSteps(title, list) { steps(title + ', back half', list.filter(half)); steps(title + ', front half', list.filter(function (q) { return !half(q); })); }

    /* ================= 1: the square ================= */
    chapter('The square');
    function Q(x, z, w, d) { return box('plate', x, 0, z, w, 1, d, C_GREY); }
    step('Four big plates', [Q(0, 0, 16, 16), Q(16, 0, 16, 16), Q(0, 16, 16, 16), Q(16, 16, 16, 16)]);
    step('The east side', [Q(32, 0, 8, 16), Q(32, 16, 8, 16), Q(32, 32, 8, 8)]);
    step('The front', [Q(0, 32, 16, 8), Q(16, 32, 16, 8)]);
    step('The path to the door', [26, 28, 30, 32, 34, 36, 38].map(function (z) { return box('tile', TX + 4, 1, z, 4, 1, 2, C_SAND); }));

    /* ================= storeys ================= */
    function storey(k, name, bands, o) {
      o = o || {};
      var y0 = F[k], top = y0 + 18, yb = y0, lin = 0, skip = o.skipLining || [];
      function liningUpTo(limit) {   // lining courses whose top is at most `limit`
        while (lin < 6 && y0 + 3 * lin + 3 <= limit) {
          if (skip.indexOf(lin) < 0) {
            var y = y0 + 3 * lin, lo = { door: o.door && lin < 5, slit: o.slitAt === lin ? o.slit : null }, L1 = lining(y, lin, lo);
            steps(name + ', lining ' + (lin + 1) + ': back and left', L1.filter(half));
            steps(name + ', lining ' + (lin + 1) + ': front and right', L1.filter(function (q) { return !half(q); }));
          }
          lin++;
          if (o.runAt === lin) runSteps(k, name + ', stairs');
        }
      }
      bands.forEach(function (b) {
        var list = b.list || band(b.t, yb, b.c, b.back);
        if (b.extra) list = b.extra.concat(list);
        steps(b.title, list);
        yb += b.h;
        liningUpTo(yb);
      });
      if (k <= 3) {
        step(name + ': a flat ring on top', band('L', top, o.ledgeC));
        floorSteps(name + ': the next floor', floorOver(k, top));
      }
    }

    /* ================= 2: the ground floor ================= */
    chapter('The ground floor');
    storey(0, 'Ground floor', [
      { t: 'A', h: 3, back: true, title: 'The doorway and the back of the first course', extra: [ring('curve', 12, 15, 6, 0, 1, C_STONE)] },
      { t: 'W', h: 6, back: true, title: 'Two windows at the back' },
      { t: 'A', h: 3, back: true, title: 'Ground floor: course 4 at the back' },
      { t: 'A', h: 3, back: true, title: 'Ground floor: course 5 at the back' },
      { t: 'H', h: 3, title: 'Two half rings over the doorway' }
    ], { door: true, slit: ['NW', 'NE'], slitAt: 1, runAt: opt.runAt || 4 });

    /* ================= 3, 4: two floors ================= */
    chapter('The first floor');
    storey(1, 'First floor', [
      { t: 'H', h: 3, title: 'First floor: half rings' },
      { t: 'A', h: 3, title: 'First floor: quarter rings' },
      { t: 'H', h: 3, title: 'First floor: half rings again' },
      { t: 'W', h: 6, title: 'First floor: windows' },
      { t: 'H', h: 3, title: 'First floor: the last half rings' }
    ], { slit: ['SW', 'SE', 'NW', 'NE'], slitAt: 3, runAt: opt.runAt || 4 });
    chapter('The second floor');
    storey(2, 'Second floor', [
      { t: 'H', h: 3, title: 'Second floor: half rings' },
      { t: 'A', h: 3, title: 'Second floor: quarter rings' },
      { t: 'H', h: 3, title: 'Second floor: half rings again' },
      { t: 'W', h: 6, title: 'Second floor: windows' },
      { t: 'H', h: 3, title: 'Second floor: the last half rings' }
    ], { slit: ['SW', 'SE', 'NW', 'NE'], slitAt: 3, runAt: opt.runAt || 4, ledgeC: C_DK });

    /* ================= 5: the arched windows ================= */
    chapter('The arched windows');
    storey(3, 'Arcade', [
      { t: 'H', h: 3, c: C_DK, title: 'A dark band of half rings' },
      { t: 'ARC', h: 12, title: 'Eight arched windows' },
      { t: 'H', h: 3, title: 'Half rings over the windows' }
    ], { skipLining: [1, 2, 3, 4], runAt: 1, ledgeC: C_DK });

    /* ================= 6: the balcony ================= */
    chapter('The balcony');
    var yb = 77;
    floorSteps('The floor of the top storey', floorOver(3, yb, 4));
    step('The balcony', band('B', yb, C_GREY));
    step('The railing', [0, 1, 2, 3].map(function (r) { return ring('rail', 8, 6, 8, r, yb + 1, C_BLK); }));

    /* ================= 7: the top storey ================= */
    chapter('The top storey');
    var yu = yb + 1;
    // doors north and south (the stairs come up in the middle and you go out by the north door), curved walls east and west
    step('Two doors to the balcony', [pc('door', TX + 9, yu, TZ + 4, [4, 15, 1], 1, C_W), pc('door', TX + 2, yu, TZ + 4, [4, 15, 1], 1, C_W),
      ring('curve', 6, 3, 2, 0, yu, C_STONE), ring('curve', 6, 3, 2, 2, yu, C_STONE)]);
    step('Windows at the front and back', [ring('curve', 6, 6, 2, 0, yu + 3, C_STONE), ring('curve', 6, 6, 2, 2, yu + 3, C_STONE)]);
    step('More windows above them', [ring('curve', 6, 6, 2, 0, yu + 9, C_STONE), ring('curve', 6, 6, 2, 2, yu + 9, C_STONE)]);

    /* ================= 8: the roof ================= */
    chapter('The roof');
    var yr = yu + 15;
    step('The wide ring of the roof', [tb('roofsec', 1, yr, 1, 10, 3, 10, C_LEAD), tb('roofsec', 2, yr + 3, 2, 8, 3, 8, C_LEAD)]);
    step('The point of the roof and the gold tip', [tb('roofsec', 3, yr + 6, 3, 6, 3, 6, C_LEAD), tb('cone', 4, yr + 9, 4, 4, 6, 4, C_LEAD), tb('spire', 5, yr + 13, 5, 2, 6, 2, C_GOLD)]);
    // the square: two benches beside the path and four stone posts at the street
    function bench(x, z) { return [box('brick', x, 1, z, 1, 3, 2, C_W), box('brick', x + 3, 1, z, 1, 3, 2, C_W), box('tile', x, 4, z, 4, 1, 2, C_W)]; }
    step('Two benches on the square', bench(TX - 2, 30).concat(bench(TX + 10, 30)));
    step('Stone posts at the street', [6, 12, 27, 33].map(function (x) { return box('column', x, 1, 38, 1, 3, 1, C_DK); }));

    var minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9, maxy = 0;
    P.forEach(function (p) {
      maxy = Math.max(maxy, p.y + p.sy);
      if (p.y === 0 || (p.y < 5 && p.x + p.sx <= TX - 2) || p.z >= TZ + 14 || (p.y < 5 && p.x >= TX + 14)) return;   // the tower, without the square
      minx = Math.min(minx, p.x); maxx = Math.max(maxx, p.x + p.sx); minz = Math.min(minz, p.z); maxz = Math.max(maxz, p.z + p.sz);
    });
    var nSteps = 0; chapters.forEach(function (ch) { nSteps += ch.steps.length; });
    return {
      id: 'galata', name: 'Galata Kulesi',
      blurb: 'The round Genoese tower of Istanbul: a plain stone shaft, a ring of arched windows, a balcony all round and a steep dark cone with a gold tip.',
      size: { x: maxx - minx, z: maxz - minz, h: Math.ceil(maxy / 3) },
      pieces: P, chapters: chapters, origin: { x: minx, y: 0, z: minz },
      gate: { x0: TX + 5, x1: TX + 6, z0: TZ + 11, z1: TZ + 11, side: 'south', spawnZ: 31.5, spawnY: 1 },
      stepCount: nSteps,
      plate: { w: 40, d: 40 }, icon: 'roofsec', difficulty: 2, properName: true,
      tower: { x: TX, z: TZ, cx: CX, cz: CZ, floors: F.slice(), runs: RUN },
      board: { city: true, x: 179, z: 121.2, yaw: -0.35 },
      info: {
        title: 'Galata Kulesi', subtitle: 'The Galata Tower · Istanbul',
        photo: 'img/galatakulesi.jpg', photoCredit: 'Photo: A.Savin, WikiPhoto.Space',
        facts: [['Where', 'On a hill in Beyoğlu, above the Golden Horn'], ['Height', 'About 63 m to the tip of the roof'], ['Built', '1348, by the Genoese']],
        text: [
          'Galata Kulesi is a round stone tower on the hill of Galata, looking over the Golden Horn, the old city and the Bosphorus.',
          'Genoese merchants built it in 1348 as the highest point of the walls around their trading colony. They called it the Tower of Christ, and it was the tallest building in the city. Its walls are almost four metres thick.',
          'In Ottoman times watchmen used it to spot fires in the wooden city below. Fires and storms damaged it more than once: in 1875 a storm blew down the cone roof, and the tower stood without it for ninety years, until the roof was rebuilt in the 1960s.',
          'A famous story says that in the 17th century Hezarfen Ahmed Çelebi jumped from the top with wings he had made and glided across the Bosphorus to Üsküdar.',
          'After a restoration in 2020 the tower reopened as a museum. From the narrow balcony under the roof you can see all of Istanbul.'
        ],
        sources: ['Wikipedia: Galata Tower', 'istanbul.ktb.gov.tr', 'Google Arts & Culture']
      }
    };
  }


  /* ================= Belém Tower (version 7) =================
     Torre de Belém on a 40 x 32 plate standing in the sea; the footbridge from the shore reaches its west edge (gate side 'west').
     Bastion-local studs (bx, bz): the bastion's min corner sits at plate (8, 8). The bastion is 25 x 20 and six-sided like a prow:
       west wall bx = 0 (bz 0..19), north wall bz = 0 and south wall bz = 19 (bx 0..17), two slanted walls of angled corners
       (north-east: cells bx - bz = 17, south-east: bx + bz = 36, one angled corner every 2 studs, joints offset course by course)
       and a short nose at bx = 24 (bz 8..11). Inside: a casemate with cannon ports, a door from the footbridge (west), and an
       open cloister (bx 12..16, bz 4..15) with the stairs up to the deck. The deck (layer 16) is plates, with angled plates along the
       slanted walls; a parapet with shield battlements, railings round the cloister and four round turrets.
     The tower (12 x 12, bx 0..11, bz 4..15) stands on the deck: three storeys of 5 courses (floors at 17, 33, 49; floor plates at
       32, 48, 64), the covered balcony (loggia) on the river side (east) of the second storey, small balconies on the other sides,
       a battlement band at 65 with shields and four corner turrets, then the narrower top storey (10 x 10, 5 courses) and its
       roof terrace at 81 with shields and four more turrets. Stairs: two flights per storey (as in Kız Kulesi), the last one comes
       out through the roof onto the terrace. */
  function makeBelem(opt) {
    opt = opt || {};
    var P = [], chapters = [], cur = null;
    var C_LIME = 14, C_ROCK = 2, C_SANDb = 4, C_DKb = 3, C_Wb = 7;
    var BX = 8, BZ = 8, A = 17;
    function box(k, x, y, z, dx, dy, dz, c) {
      var d = KINDS[k];
      for (var i = 0; i < d.sizes.length; i++) {
        var s = d.sizes[i]; if (s[1] !== dy) continue;
        if (s[0] === dx && s[2] === dz) return { k: k, x: x, y: y, z: z, sx: dx, sy: dy, sz: dz, r: 0, u: 0, c: c };
        if (s[0] === dz && s[2] === dx) return { k: k, x: x, y: y, z: z, sx: dx, sy: dy, sz: dz, r: 1, u: 0, c: c };
      }
      throw new Error('belem: no ' + k + ' ' + dx + 'x' + dy + 'x' + dz);
    }
    function pc(k, x, y, z, base, r, c, u) {
      r = r | 0; var s = (r & 1) ? [base[2], base[1], base[0]] : base;
      return { k: k, x: x, y: y, z: z, sx: s[0], sy: s[1], sz: s[2], r: r, u: u | 0, c: c };
    }
    // bastion-local pieces
    function lb(k, x, y, z, dx, dy, dz, c) { return box(k, BX + x, y, BZ + z, dx, dy, dz, c == null ? C_LIME : c); }
    function lp(k, x, y, z, base, r, c, u) { return pc(k, BX + x, y, BZ + z, base, r, c == null ? C_LIME : c, u); }
    function chapter(name) { cur = { name: name, steps: [] }; chapters.push(cur); }
    function step(title, list) {
      if (!list.length) return;
      var idx = list.map(function (p) { P.push(p); return P.length - 1; });
      cur.steps.push({ title: title, pieces: idx });
    }
    function steps(title, list, max) {
      max = max || 8;
      if (!list.length) return;
      var parts = [], curp = [], types = {};
      var n = Math.ceil(list.length / max), want = Math.ceil(list.length / n);
      list.forEach(function (p) {
        var t = partKey(p), nt = Object.keys(types).length + (types[t] ? 0 : 1);
        if (curp.length >= want || nt > 3) { parts.push(curp); curp = []; types = {}; }
        curp.push(p); types[t] = 1;
      });
      if (curp.length) parts.push(curp);
      for (var i = parts.length - 1; i > 0; i--) if (parts[i].length === 1) {
        var q = parts[i - 1];
        if (q.length > 2) parts[i].unshift(q.pop()); else { parts[i - 1] = q.concat(parts[i]); parts.splice(i, 1); }
      }
      parts.forEach(function (pp, k) { step(parts.length > 1 ? title + ' (' + (k + 1) + ' of ' + parts.length + ')' : title, pp); });
    }

    function byType(list) { return list.slice().sort(function (a, b) { return partKey(a) < partKey(b) ? -1 : partKey(a) > partKey(b) ? 1 : 0; }); }
    /* ---- bonded straight walls (as in Kiz Kulesi), in bastion-local studs ---- */
    function minus(a, b, gaps) {
      var iv = [[a, b]];
      (gaps || []).forEach(function (g) {
        var nx = [];
        iv.forEach(function (r) {
          if (g[1] < r[0] || g[0] > r[1]) { nx.push(r); return; }
          if (g[0] > r[0]) nx.push([r[0], g[0] - 1]);
          if (g[1] < r[1]) nx.push([g[1] + 1, r[1]]);
        });
        iv = nx;
      });
      return iv;
    }
    var _comps = {};
    function comps(n, most) {
      var key = n + ',' + most; if (_comps[key]) return _comps[key];
      var out = [];
      (function rec(left, acc) {
        if (left === 0) { out.push(acc.slice()); return; }
        if (acc.length >= most) return;
        [8, 6, 4, 3, 2, 1].forEach(function (l) { if (l <= left) { acc.push(l); rec(left - l, acc); acc.pop(); } });
      })(n, []);
      return (_comps[key] = out);
    }
    var lastJoints = {};
    function wall(alongX, a, b, o, y, gaps, c, tag) {
      var out = [], line = (tag || '') + (alongX ? 'x' : 'z') + o, prev = lastJoints[line] && lastJoints[line].y < y && lastJoints[line].y >= y - 4 ? lastJoints[line].j : {}, joints = {};
      minus(a, b, gaps).forEach(function (r) {
        var n = r[1] - r[0] + 1, minP = Math.ceil(n / 8) + (n % 8 === 5 || n % 8 === 7 ? 1 : 0), best = null;
        comps(n, minP + 1).forEach(function (ls) {
          var at = r[0], hit = 0, ones = 0;
          for (var i = 0; i < ls.length; i++) { if (ls[i] === 1) ones++; at += ls[i]; if (i < ls.length - 1 && prev[at]) hit++; }
          var score = ls.length * 2 + hit * 5 + ones * 1.5 + (ls[0] === 1 || ls[ls.length - 1] === 1 ? 1 : 0);
          if (!best || score < best.score) best = { score: score, ls: ls };
        });
        var at = r[0];
        best.ls.forEach(function (l, i) {
          out.push(alongX ? lb('brick', at, y, o, l, 3, 1, c) : lb('brick', o, y, at, 1, 3, l, c));
          at += l; if (i < best.ls.length - 1) joints[at] = 1;
        });
      });
      lastJoints[line] = { y: y, j: joints };
      return out;
    }

    /* ---- the bastion: one course c (layer 1 + 3c); even courses: the west wall runs its full length, odd: the north and south walls ---- */
    var OPEN_B = [
      { side: 'W', a: 8, b: 11, c0: 0, c1: 4 },                              // the door from the footbridge
      { side: 'N', a: 4, b: 5, c0: 1, c1: 2 }, { side: 'N', a: 13, b: 14, c0: 1, c1: 2 },   // cannon ports
      { side: 'S', a: 4, b: 5, c0: 1, c1: 2 }, { side: 'S', a: 13, b: 14, c0: 1, c1: 2 },
      { side: 'iW', a: 8, b: 11, c0: 0, c1: 4 }                               // the doorway from the hall into the cloister
    ];
    function gapsB(side, c) { return OPEN_B.filter(function (o) { return o.side === side && c >= o.c0 && c <= o.c1; }).map(function (o) { return [o.a, o.b]; }); }
    // the slanted walls: angled corners every 2 studs; even courses start at the straight walls' ends, odd courses one stud further
    function diagNE(y, ev, h, skip) {
      var o = [], n = ev ? 4 : 3;
      for (var k = 0; k < n; k++) { var ox = A + 2 * k + (ev ? 0 : 1), oz = 2 * k + (ev ? 0 : 1); if (!(skip && skip(ox, oz))) o.push(lp('corner', ox, y, oz, [2, h, 2], 1)); }
      return o;
    }
    function diagSE(y, ev, h, skip) {
      var o = [], n = ev ? 4 : 3;
      for (var k = 0; k < n; k++) { var ox = A + 6 - 2 * k - (ev ? 0 : 1), oz = 12 + 2 * k + (ev ? 0 : 1); if (!(skip && skip(ox, oz))) o.push(lp('corner', ox, y, oz, [2, h, 2], 2)); }
      return o;
    }
    function nose(y) { return [lb('brick', 24, y, 8, 1, 3, 4)]; }
    // the slanted walls are tall angled corners (four bricks) for the lower four courses and one course of angled corners on top
    function bastionCourse(c) {
      var y = 1 + 3 * c, ev = c % 2 === 0;
      return {
        W: wall(false, ev ? 0 : 1, ev ? 19 : 18, 0, y, gapsB('W', c)),
        N: wall(true, ev ? 1 : 0, A - 1, 0, y, gapsB('N', c)),
        S: wall(true, ev ? 1 : 0, A - 1, 19, y, gapsB('S', c)),
        NE: c === 0 ? diagNE(y, true, 12) : c === 4 ? diagNE(y, true, 3) : [], SE: c === 0 ? diagSE(y, true, 12) : c === 4 ? diagSE(y, true, 3) : [], nose: nose(y),
        // the cloister: walls bx 11 and 17 (bz 3..16), bz 3 and 16 (bx 11..17)
        iW: wall(false, ev ? 3 : 4, ev ? 16 : 15, 11, y, gapsB('iW', c), C_LIME, 'i'),
        iE: wall(false, ev ? 3 : 4, ev ? 16 : 15, 17, y, [], C_LIME, 'i'),
        iN: wall(true, ev ? 12 : 11, ev ? 16 : 17, 3, y, [], C_LIME, 'i'),
        iS: wall(true, ev ? 12 : 11, ev ? 16 : 17, 16, y, [], C_LIME, 'i')
      };
    }
    function portsAt(c) {
      return OPEN_B.filter(function (o) { return o.c0 === c && o.b - o.a === 1; }).map(function (o) {
        var y = 1 + 3 * c;
        if (o.side === 'N') return lp('window', o.a, y, 0, [2, 6, 1], 0, C_LIME);
        if (o.side === 'S') return lp('window', o.a, y, 19, [2, 6, 1], 0, C_LIME);
        return null;
      }).filter(Boolean);
    }

    /* ================= 1: the rocks ================= */
    chapter('The rocks');
    function Q(x, z, w, d) { return box('plate', x, 0, z, w, 1, d, C_ROCK); }
    step('Two big plates', [Q(0, 0, 16, 16), Q(16, 0, 16, 16)]);
    step('Two more in front of them', [Q(0, 16, 16, 16), Q(16, 16, 16, 16)]);
    step('The east side, and a path from the footbridge', [Q(32, 0, 8, 16), Q(32, 16, 8, 16), box('tile', 0, 1, 17, 4, 1, 2, C_SANDb)]);

    /* ================= 2, 3: the bastion walls and the cloister ================= */
    var PIL = [[19, 4], [19, 15], [21, 6], [21, 13]];
    chapter('The bastion');
    for (var c = 0; c < 5; c++) {
      if (c === 3) chapter('The cloister');
      var bc = bastionCourse(c), n = c + 1;
      if (c === 0) step('The door from the footbridge, and a doorway inside', [lp('door', 0, 1, 8, [4, 15, 1], 1), lp('door', 11, 1, 8, [4, 15, 1], 1)]);
      if (c === 1) step('Cannon ports', portsAt(1));
      steps('Course ' + n + ': the outer walls', byType(bc.W.concat(bc.N, bc.S, bc.NE.length ? [] : bc.nose)));
      if (bc.NE.length) steps(c === 0 ? 'Tall angled corners for the prow' : 'Course ' + n + ': the prow', bc.NE.concat(bc.nose, bc.SE));
      steps('Course ' + n + ': the cloister', byType(bc.iW.concat(bc.iN, bc.iE, bc.iS)));
      if (c === 0) {
        // the stairs up to the deck in the cloister's east side (bx 15..16), climbing north
        step('Stairs in the cloister: the first flight', [lp('stair', 15, 1, 7, [3, 9, 2], 3), lb('brick', 15, 1, 4, 2, 3, 3)]);
        step('Stairs in the cloister: the second flight', [lb('brick', 15, 4, 4, 2, 3, 3), lp('stair', 15, 7, 4, [3, 9, 2], 3)]);
      }
      // four round pillars in the casemate under the prow carry the deck
      if (c === 1) step('Pillars under the prow', PIL.map(function (q) { return lb('column', q[0], 1, q[1], 1, 12, 1); }));
      if (c === 4) step('The tops of the pillars', PIL.map(function (q) { return lb('column', q[0], 13, q[1], 1, 3, 1); }));
    }

    var out = { P: P, chapters: chapters, step: step, steps: steps, lb: lb, lp: lp, box: box, pc: pc, wall: wall, chapter: chapter, diagNE: diagNE, diagSE: diagSE, nose: nose, BX: BX, BZ: BZ, A: A };
    if (opt.stage === 'walls') return out;

    /* ================= 4: the deck ================= */
    chapter('The deck');
    var YD = 16;
    // angled plates along the slanted walls (on the corners of course 5), then plates found by test_h/deck.js: each one settles
    // exactly where it belongs when pointed at a stud it rests on, in this order ([bx, bz, sx, sz])
    step('Angled plates along the prow', diagNE(YD, true, 1).concat(diagSE(YD, true, 1)));
    var DECK = opt.deck || [[0,0,12,2],[0,2,12,2],[0,4,12,2],[0,6,12,2],[0,8,12,2],[0,10,12,2],[0,12,12,2],[0,14,12,2],[0,16,12,2],[0,18,12,2],
      [17,8,8,4],[12,16,4,4],[16,16,1,4],[12,0,4,4],[16,0,1,4],[17,2,2,6],[19,4,2,4],[21,6,2,2],[17,12,6,2],[17,14,4,2],[17,16,2,2]];
    var deckP = DECK.map(function (q) { return lb('plate', q[0], YD, q[1], q[2], 1, q[3]); });
    steps('The deck over the hall', deckP.slice(0, 10));
    steps('The deck round the cloister', deckP.slice(10));
    if (opt.stage === 'deck') return out;
    // the parapet (layer 17): odd layout on the slanted walls; the six corners are left for the turrets
    var yp = YD + 1;
    var par = { W: [lb('brick', 0, yp, 1, 1, 3, 3), lb('brick', 0, yp, 16, 1, 3, 3)], N: wall(true, 1, 16, 0, yp, []), S: wall(true, 1, 16, 19, yp, []),
      NE: diagNE(yp, false, 3), SE: diagSE(yp, false, 3), nose: [lb('brick', 24, yp, 8, 1, 3, 4)] };
    steps('The parapet: the long sides', par.W.concat(par.N, par.S));
    steps('The parapet: the prow', par.NE.concat(par.nose, par.SE));
    var TUR = [[-1, -1], [-1, 19], [17, -1], [17, 19], [24, 6], [24, 12]];
    steps('Six round turrets at the corners', TUR.map(function (q) { return lb('turret', q[0], yp, q[1], 2, 12, 2); }));
    var ys = yp + 3, sh = [];
    for (var sx2 = 2; sx2 <= 16; sx2 += 2) sh.push([sx2, 0], [sx2, 19]);
    sh.push([0, 2], [0, 17]);
    for (var k2 = 0; k2 < 6; k2++) sh.push([18 + k2, 1 + k2], [23 - k2, 13 + k2]);
    sh.push([18, 2], [20, 4], [22, 6], [22, 13], [20, 15], [18, 17]);   // the inner cells of the slanted parapet too, so nobody climbs onto it
    sh.push([24, 9], [24, 10]);
    function shields(list, y) { return list.map(function (q) { return lb('shield', q[0], y, q[1], 1, 3, 1); }); }
    var shL = shields(sh, ys);
    steps('Shield battlements on the long sides', shL.filter(function (p) { return p.x < BX + 17; }));
    steps('Shield battlements on the prow', shL.filter(function (p) { return p.x >= BX + 17; }));
    // railings round the cloister; the deck's corners stay open so you can walk all the way round
    step('Railings round the cloister', [lp('fence', 12, yp, 3, [2, 6, 1], 0), lp('fence', 12, yp, 16, [4, 6, 1], 0),
      lp('fence', 17, yp, 6, [4, 6, 1], 1), lp('fence', 17, yp, 10, [4, 6, 1], 1)]);

    /* ================= 5..9: the tower (tower-local tx 0..11, tz 0..11 = bastion bx 0..11, bz 4..15) ================= */
    var TZ0 = 4, F = [17, 33, 49, 65], NC = 5;
    function tl(k, x, y, z, dx, dy, dz, c) { return lb(k, x, y, z + TZ0, dx, dy, dz, c); }
    function tp(k, x, y, z, base, r, c, u) { return lp(k, x, y, z + TZ0, base, r, c, u); }
    // openings: storey s, side N|S|W|E, a..b along that side (tower-local), courses c0..c1 of that storey
    var OPEN_T = [
      { s: 0, side: 'N', a: 7, b: 10, c0: 0, c1: 4, door: 1 },
      { s: 0, side: 'W', a: 3, b: 4, c0: 2, c1: 3 }, { s: 0, side: 'S', a: 3, b: 4, c0: 2, c1: 3 },
      { s: 1, side: 'E', a: 4, b: 7, c0: 0, c1: 4, door: 1 },
      { s: 1, side: 'N', a: 3, b: 4, c0: 1, c1: 4 }, { s: 1, side: 'S', a: 5, b: 6, c0: 1, c1: 4 }, { s: 1, side: 'W', a: 5, b: 6, c0: 1, c1: 4 },
      { s: 2, side: 'N', a: 5, b: 6, c0: 2, c1: 3 }, { s: 2, side: 'E', a: 5, b: 6, c0: 2, c1: 3 }, { s: 2, side: 'W', a: 5, b: 6, c0: 2, c1: 3 },
      { s: 2, side: 'S', a: 5, b: 6, c0: 2, c1: 3 }
    ];
    // brackets in the last course of the first storey: under the loggia (east) and the three small balconies
    var BRK = { E: [2, 9], N: [2, 5], S: [4, 7], W: [4, 7] };
    function gapsT(s2, side, c) {
      var o2 = OPEN_T.filter(function (o) { return o.s === s2 && o.side === side && c >= o.c0 && c <= o.c1; }).map(function (o) { return [o.a, o.b]; });
      if (s2 === 0 && c === NC - 1) BRK[side].forEach(function (v) { o2.push([v, v]); });
      if (s2 === 1 && c === NC - 1 && side === 'E') BRK.E.forEach(function (v) { o2.push([v, v]); });
      return o2;
    }
    // one course of the tower ring: even courses run the north and south sides the full 12, odd ones the west and east sides
    function towerCourse(s2, c) {
      var y = F[s2] + 3 * c, ev = c % 2 === 0, lo = function (g) { return g.map(function (q) { return [q[0] + TZ0, q[1] + TZ0]; }); };
      return {
        N: wall(true, ev ? 0 : 1, ev ? 11 : 10, TZ0, y, gapsT(s2, 'N', c), C_LIME, 't'),
        S: wall(true, ev ? 0 : 1, ev ? 11 : 10, TZ0 + 11, y, gapsT(s2, 'S', c), C_LIME, 't'),
        W: wall(false, (ev ? 1 : 0) + TZ0, (ev ? 10 : 11) + TZ0, 0, y, lo(gapsT(s2, 'W', c)), C_LIME, 't'),
        E: wall(false, (ev ? 1 : 0) + TZ0, (ev ? 10 : 11) + TZ0, 11, y, lo(gapsT(s2, 'E', c)), C_LIME, 't')
      };
    }
    function openingsAt(s2, c) {
      return OPEN_T.filter(function (o) { return o.s === s2 && o.c0 === c; }).map(function (o) {
        var y = F[s2] + 3 * c, base = o.door ? [4, 15, 1] : o.c1 - o.c0 >= 3 ? [2, 12, 1] : [2, 6, 1];
        if (o.side === 'N') return tp(o.door ? 'door' : 'window', o.a, y, 0, base, 0);
        if (o.side === 'S') return tp(o.door ? 'door' : 'window', o.a, y, 11, base, 0);
        if (o.side === 'W') return tp(o.door ? 'door' : 'window', 0, y, o.a, base, 1);
        return tp(o.door ? 'door' : 'window', 11, y, o.a, base, 1);
      });
    }
    // stairs: storey k climbs 16 layers along x in rows p, p+1 (tower-local): two flights, the second on two bricks
    // the last run starts one stud further in: the top storey's wall stands over the first stud of the floor
    var RUN = [{ p: 8, dir: 1 }, { p: 2, dir: -1 }, { p: 4, dir: 1, shift: 1 }];
    // the foot of the stairs (two studs) lies under the opening in the floor above, so the figure has room to climb;
    // a round post beside the top of the stairs carries the landing above
    function runSteps(k, title) {
      var R = RUN[k], f = F[k], up = R.dir > 0, sh = R.shift || 0, a1 = (up ? 3 : 6) + sh, a2 = (up ? 6 : 3) + sh, r = up ? 0 : 2, nx = (up ? 9 : 2) + sh;
      step(title + ': the first flight', [tp('stair', a1, f, R.p, [3, 9, 2], r), tl('brick', a2, f, R.p, 3, 3, 2), tl('column', nx, f, R.p + 1, 1, 12, 1)]);
      step(title + ': the second flight', [tl('brick', a2, f + 3, R.p, 3, 3, 2), tp('stair', a2, f + 6, R.p, [3, 9, 2], r), tl('column', nx, f + 12, R.p + 1, 1, 3, 1)]);
    }
    // the floor above storey k: 12 x 2 strips; the stair rows get caps (1 stud at the foot, 4 at the top) and stay open between them
    function band(k) {
      var R = RUN[k], y = F[k + 1] - 1, up = R.dir > 0, rows = [0, 2, 4, 6, 8, 10].filter(function (q) { return q !== R.p; })
        .sort(function (a, b) { return Math.abs(b - R.p) - Math.abs(a - R.p); });
      var strips = rows.map(function (q) { return tl('plate', 0, y, q, 12, 1, 2); });
      var sh = R.shift || 0, caps = up ? [tl('plate', 0, y, R.p, 1 + sh, 1, 2), tl('plate', 9 + sh, y, R.p, 3 - sh, 1, 2)] : [tl('plate', 11 - sh, y, R.p, 1 + sh, 1, 2), tl('plate', 0, y, R.p, 3 - sh, 1, 2)];
      return strips.concat(caps);
    }
    function storey(s2, name, extra) {
      extra = extra || {};
      for (var c = 0; c < NC; c++) {
        var op = openingsAt(s2, c), t = towerCourse(s2, c);
        if (op.length && c > 0) step(name + ': windows', op);
        steps(name + ', course ' + (c + 1), (c === 0 ? op : []).concat(byType(t.N.concat(t.E, t.S, t.W))));
        if (c === 1) runSteps(s2, name + ', stairs');
        if (extra[c]) extra[c]();
      }
    }

    /* ================= 5: the first floor ================= */
    chapter('The first floor');
    storey(0, 'First floor', { 4: function () {
      var y = F[0] + 12;
      step('Brackets for the loggia', [tp('slope', 11, y, BRK.E[0], [2, 3, 1], 0, C_LIME, 1), tp('slope', 11, y, BRK.E[1], [2, 3, 1], 0, C_LIME, 1)]);
      steps('Brackets for the small balconies', BRK.N.map(function (v) { return tp('slope', v, y, -1, [2, 3, 1], 3, C_LIME, 1); })
        .concat(BRK.S.map(function (v) { return tp('slope', v, y, 11, [2, 3, 1], 1, C_LIME, 1); }), BRK.W.map(function (v) { return tp('slope', -1, y, v, [2, 3, 1], 2, C_LIME, 1); })));
    } });
    var b0 = band(0), yb1 = F[1] - 1;
    steps('The floor of the second storey', b0.slice(0, b0.length - 2));
    step('The floor of the loggia and the balconies', [tl('plate', 12, yb1, 2, 2, 1, 8), tl('plate', 2, yb1, -1, 4, 1, 1), tl('plate', 4, yb1, 12, 4, 1, 1), tl('plate', -1, yb1, 4, 1, 1, 4)]);
    step('The floor beside the stairs', b0.slice(b0.length - 2));

    /* ================= 6: the loggia ================= */
    chapter('The loggia');
    var yl = F[1];
    step('Railings on the small balconies', [tp('fence', 2, yl, -1, [4, 6, 1], 0), tp('fence', 4, yl, 12, [4, 6, 1], 0), tp('fence', -1, yl, 4, [4, 6, 1], 1)]);
    storey(1, 'Second floor', { 4: function () {
      step('Brackets for the roof of the loggia', BRK.E.map(function (v) { return tp('slope', 11, F[1] + 12, v, [2, 3, 1], 0, C_LIME, 1); }));
    }, 1: function () {
      step('The loggia: columns and railings', [2, 5, 6, 9].map(function (z) { return tl('column', 13, yl, z, 1, 9, 1); }).concat([tp('fence', 13, yl, 3, [2, 6, 1], 1), tp('fence', 13, yl, 7, [2, 6, 1], 1)]));
    }, 3: function () {
      step('The loggia: two arches', [tp('arch', 13, yl + 9, 2, [4, 6, 1], 1), tp('arch', 13, yl + 9, 6, [4, 6, 1], 1)]);
    } });
    var yb2 = F[2] - 1;
    steps('The floor of the third storey', band(1).concat([tl('plate', 12, yb2, 2, 2, 1, 8)]));
    step('The roof of the loggia', [2, 4, 6, 8].map(function (z) { return tp('slope', 12, yb2 + 1, z, [2, 3, 2], 0); }));

    /* ================= 7: the third floor ================= */
    chapter('The third floor');
    storey(2, 'Third floor');
    steps('The floor of the battlements', band(2));

    /* ================= 8: the battlements ================= */
    chapter('The battlements');
    var yr = F[3];
    steps('The top storey, course 1', byType(topCourse(0)));
    var ring = wall(true, 1, 10, TZ0, yr, [], C_LIME, 'r').concat(wall(true, 1, 10, TZ0 + 11, yr, [], C_LIME, 'r'), wall(false, TZ0 + 1, TZ0 + 10, 0, yr, [], C_LIME, 'r'), wall(false, TZ0 + 1, TZ0 + 10, 11, yr, [], C_LIME, 'r'));
    steps('A parapet round the top of the tower', ring);
    step('Four round turrets at the corners', [[-1, -1], [11, -1], [-1, 11], [11, 11]].map(function (q) { return tl('turret', q[0], yr, q[1], 2, 12, 2); }));
    var sh2 = [];
    [2, 4, 7, 9].forEach(function (v) { sh2.push([v, 0], [v, 11], [0, v], [11, v]); });
    var sh2p = sh2.map(function (q) { return tl('shield', q[0], yr + 3, q[1], 1, 3, 1); });
    step('Shield battlements: north and east', sh2p.filter(function (p, i) { return i % 4 === 0 || i % 4 === 3; }));
    step('Shield battlements: south and west', sh2p.filter(function (p, i) { return i % 4 === 1 || i % 4 === 2; }));

    /* ================= 9: the top ================= */
    chapter('The top');
    // the top storey: 10 x 10 (tower-local 1..10), five courses, a small window on each side; its stairs climb west in rows 7, 8
    // and come out through the roof onto the terrace
    function topCourse(c) {
      var y = yr + 3 * c, ev = c % 2 === 0, win = c >= 1 && c <= 2 ? [[5, 6]] : [];
      return wall(true, ev ? 1 : 2, ev ? 10 : 9, TZ0 + 1, y, win, C_LIME, 'u').concat(wall(true, ev ? 1 : 2, ev ? 10 : 9, TZ0 + 10, y, win, C_LIME, 'u'),
        wall(false, TZ0 + (ev ? 2 : 1), TZ0 + (ev ? 9 : 10), 1, y, win.map(function (q) { return [q[0] + TZ0, q[1] + TZ0]; }), C_LIME, 'u'),
        wall(false, TZ0 + (ev ? 2 : 1), TZ0 + (ev ? 9 : 10), 10, y, win.map(function (q) { return [q[0] + TZ0, q[1] + TZ0]; }), C_LIME, 'u'));
    }
    for (var c3 = 1; c3 < 5; c3++) {
      if (c3 === 1) step('The top storey: four small windows', [tp('window', 5, yr + 3, 1, [2, 6, 1], 0), tp('window', 5, yr + 3, 10, [2, 6, 1], 0), tp('window', 1, yr + 3, 5, [2, 6, 1], 1), tp('window', 10, yr + 3, 5, [2, 6, 1], 1)]);
      steps('The top storey, course ' + (c3 + 1), byType(topCourse(c3)));
      if (c3 === 1) {
        step('Stairs to the terrace: the first flight', [tp('stair', 5, yr, 7, [3, 9, 2], 2), tl('brick', 2, yr, 7, 3, 3, 2)]);
        step('Stairs to the terrace: the second flight', [tl('brick', 2, yr + 3, 7, 3, 3, 2), tp('stair', 2, yr + 6, 7, [3, 9, 2], 2)]);
      }
    }
    var yt = yr + 15;   // 89: the roof
    // the roof: the stairs come up through the open rows 7 and 8, which only have plates on the walls
    steps('The roof terrace', [1, 3, 5, 9].map(function (z) { return tl('plate', 1, yt, z, 10, 1, 2); }).concat([tl('plate', 1, yt, 7, 1, 1, 2), tl('plate', 10, yt, 7, 1, 1, 2)]));
    var yq = yt + 1;
    steps('A parapet round the terrace', [tl('brick', 2, yq, 1, 8, 3, 1), tl('brick', 2, yq, 10, 8, 3, 1), tl('brick', 1, yq, 2, 1, 3, 8), tl('brick', 10, yq, 2, 1, 3, 8)]);
    var sh3 = [];
    [3, 5, 7, 9].forEach(function (v) { sh3.push([v, 1], [11 - v, 10], [1, 11 - v], [10, v]); });
    var sh3p = sh3.map(function (q) { return tl('shield', q[0], yq + 3, q[1], 1, 3, 1); });
    step('Shield battlements on the terrace: north and east', sh3p.filter(function (p, i) { return i % 4 === 0 || i % 4 === 3; }));
    step('Shield battlements on the terrace: south and west', sh3p.filter(function (p, i) { return i % 4 === 1 || i % 4 === 2; }));
    step('Four turrets on the terrace', [[0, 0], [10, 0], [0, 10], [10, 10]].map(function (q) { return tl('turret', q[0], yq, q[1], 2, 12, 2); }));
    if (opt.stage) return out;

    var minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9, maxy = 0;
    P.forEach(function (p) {
      maxy = Math.max(maxy, p.y + p.sy);
      if (p.y <= 1) return;   // the building, without the rocks and the path
      minx = Math.min(minx, p.x); maxx = Math.max(maxx, p.x + p.sx); minz = Math.min(minz, p.z); maxz = Math.max(maxz, p.z + p.sz);
    });
    var nSteps = 0; chapters.forEach(function (ch) { nSteps += ch.steps.length; });
    return {
      id: 'belem', name: 'Belém Tower',
      blurb: 'The tower of Lisbon on the river: a low bastion like a ship’s prow with round turrets and shield battlements, and a slim tower with a loggia that steps in at the top.',
      size: { x: maxx - minx, z: maxz - minz, h: Math.ceil(maxy / 3) },
      pieces: P, chapters: chapters, origin: { x: minx, y: 0, z: minz },
      // the footbridge comes from the west: the door is in the bastion's west wall (plate z 17..18); a walk starts on the plate's
      // west edge looking east at it
      gate: { x0: BX, x1: BX, z0: BZ + 9, z1: BZ + 10, side: 'west', spawnX: 2, spawnZ: BZ + 10, spawnY: 1, spawnYaw: -Math.PI / 2 },
      stepCount: nSteps,
      plate: { w: 40, d: 32 }, icon: 'turret', difficulty: 2, properName: true,
      tower: { x: BX, z: BZ + TZ0, floors: F.slice(), terrace: yq, deck: YD + 1, runs: RUN },
      bastion: { x: BX, z: BZ, A: A },
      board: { city: true, x: 233, z: 172.2, yaw: -0.55 },   // city studs: on the grass where the path to the footbridge leaves the cross street (east of its lamp post)
      info: {
        title: 'Belém Tower', subtitle: 'Torre de Belém · Lisbon, Portugal',
        photo: 'img/belemkulesi.jpg', photoCredit: '',
        facts: [['Where', 'On the bank of the Tagus in Belém, Lisbon'], ['Height', 'About 30 m, four storeys above the bastion'], ['Built', 'About 1514–1519, for King Manuel I']],
        text: [
          'Belém Tower stands at the edge of the river Tagus in Lisbon, where ships leave for the Atlantic.',
          'King Manuel I had it built between about 1514 and 1519 to guard the entrance to Lisbon’s harbour. Its designer, the military architect Francisco de Arruda, joined a low bastion for cannons to a four-storey tower about 30 m high.',
          'It is built of pale lioz limestone in the rich Manueline style of Portugal’s age of sea voyages: carved ropes, crosses and shields, small domed watch turrets and open balconies.',
          'For sailors it was the last sight of home when they left and the first when they returned. When it was built it stood on a small island in the river; the shore has since moved out to meet it. Over the centuries it also served as a customs post, a lighthouse and a prison.',
          'Since 1983 it has been a UNESCO World Heritage Site, together with the nearby Jerónimos Monastery.'
        ],
        sources: ['Wikipedia: Belém Tower', 'Smarthistory', 'Google Arts & Culture']
      }
    };
  }

  /* ================= Kinderdijk windmill (version 8) =================
     An Overwaard "grondzeiler" on a 48 x 48 plate (plot4 by the south street; the path from the street comes in at x 21..26, +Z).
     Plate-wide: green grass plates, a canal of blue plates across the plate (z 32..39, shallow water you can wade through), a wooden
     footbridge over it (deck at layer 4) and reeds along the banks. The mill (centre x 24, z 20):
       the brick base: an eight-sided ring 16 studs across (x 16..31, z 12..27), five courses (layers 1..15), walls two studs thick with
         three angled corners at each of the four diagonals; the door on the south (+Z) side, small white windows west, north and east;
       floor plates at 16 (the first floor, reached by stairs inside the base) and at 32 (the second floor, with a small balcony on the north);
       the body: three levels of sloped thatch walls, each narrowing by one stud on every side: 17..31 (16 -> 14), 33..44 (14 -> 12),
         45..53 (12 -> 10); the north side pieces of the upper two levels are left out: the doorway to the balcony;
       the cap (54..62, x 18..29, z 15..28), a dark rounded boat; the hub (x 23..24, layers 52..57, z 29) sits at its front on the
         standing lower sail, which stands on the grass in front of the door; the upper sail sits on the hub, the side sails hang on its sides.
     In walk mode the hub and the sails turn round the axis through the hub's centre (building.spin; render.js, walk.js). */
  function makeWindmill(opt) {
    opt = opt || {};
    var P = [], chapters = [], cur = null;
    var C_GRASS = 9, C_WATER = 10, C_BRICK = 5, C_WHITE = 0, C_THATCH = 15, C_CREAM = 16, C_STONE = 2, C_WOODm = 7, C_SANDm = 4, C_BLK = 8;
    var X0 = 16, Z0 = 16, WB = 16, CXm = 24, CZm = 24;      // the base's outer square (min corner) and the mill's centre line
    function box(k, x, y, z, dx, dy, dz, c) {
      var d = KINDS[k];
      for (var i = 0; i < d.sizes.length; i++) {
        var s = d.sizes[i]; if (s[1] !== dy) continue;
        if (s[0] === dx && s[2] === dz) return { k: k, x: x, y: y, z: z, sx: dx, sy: dy, sz: dz, r: 0, u: 0, c: c };
        if (s[0] === dz && s[2] === dx) return { k: k, x: x, y: y, z: z, sx: dx, sy: dy, sz: dz, r: 1, u: 0, c: c };
      }
      throw new Error('windmill: no ' + k + ' ' + dx + 'x' + dy + 'x' + dz);
    }
    function pc(k, x, y, z, base, r, c, u) {
      r = r | 0; var s = orientSize(k, base, r);
      return { k: k, x: x, y: y, z: z, sx: s[0], sy: s[1], sz: s[2], r: r, u: u | 0, c: c };
    }
    function chapter(name) { cur = { name: name, steps: [] }; chapters.push(cur); }
    function step(title, list) {
      if (!list.length) return;
      var idx = list.map(function (p) { P.push(p); return P.length - 1; });
      cur.steps.push({ title: title, pieces: idx });
    }
    function steps(title, list, max) {
      max = max || 8;
      if (!list.length) return;
      var parts = [], curp = [], types = {};
      var n = Math.ceil(list.length / max), want = Math.ceil(list.length / n);
      list.forEach(function (p) {
        var t = partKey(p), nt = Object.keys(types).length + (types[t] ? 0 : 1);
        if (curp.length >= want || nt > 3) { parts.push(curp); curp = []; types = {}; }
        curp.push(p); types[t] = 1;
      });
      if (curp.length) parts.push(curp);
      for (var i = parts.length - 1; i > 0; i--) if (parts[i].length === 1) {
        var q = parts[i - 1];
        if (q.length > 2) parts[i].unshift(q.pop()); else { parts[i - 1] = q.concat(parts[i]); parts.splice(i, 1); }
      }
      parts.forEach(function (pp, k) { step(parts.length > 1 ? title + ' (' + (k + 1) + ' of ' + parts.length + ')' : title, pp); });
    }
    function byType(list) { return list.slice().sort(function (a, b) { return partKey(a) < partKey(b) ? -1 : partKey(a) > partKey(b) ? 1 : 0; }); }
    var out = { P: P, chapters: chapters };

    /* ================= 1: the polder ================= */
    chapter('The polder');
    function G(x, z, w, d, c) { return box('plate', x, 0, z, w, 1, d, c); }
    step('Two big grass plates', [G(0, 0, 16, 16, C_GRASS), G(16, 0, 16, 16, C_GRASS)]);
    step('Two more grass plates', [G(32, 0, 16, 16, C_GRASS), G(0, 16, 16, 16, C_GRASS)]);
    step('The last two big plates', [G(16, 16, 16, 16, C_GRASS), G(32, 16, 16, 16, C_GRASS)]);
    step('A strip of grass in front', [G(0, 32, 16, 8, C_GRASS), G(16, 32, 16, 8, C_GRASS), G(32, 32, 16, 8, C_GRASS)]);
    step('The canal', [G(0, 40, 8, 8, C_WATER), G(8, 40, 8, 8, C_WATER), G(16, 40, 8, 8, C_WATER)]);
    step('The rest of the canal', [G(24, 40, 8, 8, C_WATER), G(32, 40, 8, 8, C_WATER), G(40, 40, 8, 8, C_WATER)]);

    /* ================= 2: the brick base ================= */
    // base-local studs (i, j) = (x - X0, z - Z0), 0..15. Each diagonal: two outer angled corners (cut line i + j = 3.7) and one inner one.
    var lastJ = {};
    function run(alongX, a, b, o, y, gaps, c, tag, pat) {   // a straight row of bricks a..b (base-local) at o, leaving gaps; pat: lengths to try first
      var outp = [];
      var iv = [[a, b]];
      (gaps || []).forEach(function (g) { var nx = []; iv.forEach(function (r) { if (g[1] < r[0] || g[0] > r[1]) { nx.push(r); return; } if (g[0] > r[0]) nx.push([r[0], g[0] - 1]); if (g[1] < r[1]) nx.push([g[1] + 1, r[1]]); }); iv = nx; });
      var line = tag + (alongX ? 'x' : 'z') + o, prev = lastJ[line] || {}, joints = {};
      iv.forEach(function (r) {
        var n = r[1] - r[0] + 1, best = null;
        (function rec(left, acc) {
          if (acc.length > 3) return;
          if (left === 0) {
            var at = r[0], hit = 0; for (var i = 0; i < acc.length - 1; i++) { at += acc[i]; if (prev[at]) hit++; }
            var sc = acc.length * 2 + hit * 5 + (pat && JSON.stringify(acc) === JSON.stringify(pat) ? -3 : 0);
            if (!best || sc < best.sc) best = { sc: sc, ls: acc.slice() };
            return;
          }
          [8, 6, 4, 3, 2, 1].forEach(function (l) { if (l <= left) { acc.push(l); rec(left - l, acc); acc.pop(); } });
        })(n, []);
        var at = r[0];
        best.ls.forEach(function (l, k) {
          outp.push(alongX ? box('brick', X0 + at, y, Z0 + o, l, 3, 1, c) : box('brick', X0 + o, y, Z0 + at, 1, 3, l, c));
          at += l; if (k < best.ls.length - 1) joints[at] = 1;
        });
      });
      lastJ[line] = joints;
      return outp;
    }
    // the four diagonals: outer angled corners at (0,2) and (2,0), an inner one at (2,2), in the north-west frame; turned for the others
    function cornersAt(y) {
      var o = [];
      [[0, 0, 0], [1, 1, 0], [2, 1, 1], [3, 0, 1]].forEach(function (q) {   // [corner index, flip x, flip z]: NW, NE, SE, SW
        var fx = q[0] === 1 || q[0] === 2, fz = q[0] === 2 || q[0] === 3;
        function at(i, j) { return [X0 + (fx ? WB - 2 - i : i), Z0 + (fz ? WB - 2 - j : j)]; }
        var rOut = q[0], rIn = (q[0] + 2) % 4, a = at(0, 2), b = at(2, 0), c = at(2, 2);
        o.push(pc('corner', a[0], y, a[1], [2, 3, 2], rOut, C_BRICK), pc('corner', b[0], y, b[1], [2, 3, 2], rOut, C_BRICK), pc('corner', c[0], y, c[1], [2, 3, 2], rIn, C_BRICK));
      });
      return o;
    }
    // openings: the door (south, outer row j 15, i 6..9; inner row gap i 7..8), windows (west, north, east: i or j 7..8) in courses 2 and 3
    function course(c) {
      var y = 1 + 3 * c, win = c === 1 || c === 2;
      var o = { N: [], S: [], W: [], E: [] };
      var pO = c % 2 ? [2, 6] : [6, 2], pI = c % 2 ? [4, 4] : [3, 2, 3];
      o.N = run(true, 4, 11, 0, y, win ? [[7, 8]] : [], C_BRICK, 'o', pO).concat(run(true, 4, 11, 1, y, win ? [[7, 8]] : [], C_BRICK, 'i', pI));
      o.S = run(true, 4, 11, 15, y, [[6, 9]], C_BRICK, 'o').concat(run(true, 4, 11, 14, y, [[7, 8]], C_BRICK, 'i'));
      o.W = run(false, 4, 11, 0, y, win ? [[7, 8]] : [], C_BRICK, 'o', pO).concat(run(false, 4, 11, 1, y, win ? [[7, 8]] : [], C_BRICK, 'i', pI));
      o.E = run(false, 4, 11, 15, y, win ? [[7, 8]] : [], C_BRICK, 'o', pO).concat(run(false, 4, 11, 14, y, win ? [[7, 8]] : [], C_BRICK, 'i', pI));
      o.corners = cornersAt(y);
      return o;
    }
    chapter('The brick base');
    for (var c = 0; c < 5; c++) {
      var co = course(c), n = c + 1;
      if (c === 0) step('The door', [pc('door', X0 + 6, 1, Z0 + 15, [4, 15, 1], 0, C_WHITE)].concat(co.corners.slice(6, 9)));
      if (c === 1) step('Three small windows', [pc('window', X0 + 7, 4, Z0, [2, 6, 1], 0, C_WHITE), pc('window', X0, 4, Z0 + 7, [2, 6, 1], 1, C_WHITE), pc('window', X0 + 15, 4, Z0 + 7, [2, 6, 1], 1, C_WHITE)]);
      steps('Course ' + n + ': the corners', c === 0 ? co.corners.slice(0, 6).concat(co.corners.slice(9)) : co.corners, 6);
      steps('Course ' + n + ': the north and south walls', byType(co.N.concat(co.S)));
      steps('Course ' + n + ': the west and east walls', byType(co.W.concat(co.E)));
      if (c === 0) {   // the stairs to the first floor: two flights climbing east in rows 4, 5 (z 16..17)
        step('Stairs inside: the first flight', [pc('stair', 21, 1, 20, [3, 9, 2], 0, C_WOODm), box('brick', 24, 1, 20, 3, 3, 2, C_WOODm)]);
        step('Stairs inside: the second flight', [box('brick', 24, 4, 20, 3, 3, 2, C_WOODm), pc('stair', 24, 7, 20, [3, 9, 2], 0, C_WOODm)]);
      }
    }
    if (opt.stage === 'base') return out;

    /* ---- floors: plates found by test_i/floor.js, each settling exactly where it belongs when pointed at a stud it rests on ---- */
    // an angled plate at (i, j) of a W-stud square at (x0, z0), in the frame of corner k (0 NW, 1 NE, 2 SE, 3 SW), cut facing out
    function cornerPlate(x0, z0, W, i, j, k, y, c) {
      var fx = k === 1 || k === 2, fz = k === 2 || k === 3;
      return pc('corner', x0 + (fx ? W - 2 - i : i), y, z0 + (fz ? W - 2 - j : j), [2, 1, 2], k, c);
    }
    function inRect(x, z, r) { return x >= r[0] && x < r[0] + r[2] && z >= r[1] && z < r[1] + r[3]; }
    var HOLE2 = [19, 20, 8, 2], HOLE3 = [21, 23, 8, 2], BALC = [21, 13, 6, 4];
    out.floorCells = function (Y) {
      var o2 = [], x, z;
      for (z = 0; z < 48; z++) for (x = 0; x < 48; x++) {
        if (Y === 16) {   // the base's outline (cut along i + j = 3.7 at the diagonals), less the stairwell
          var i = x - X0, j = z - Z0; if (i < 0 || j < 0 || i >= WB || j >= WB) continue;
          if (Math.min(i, WB - 1 - i) + Math.min(j, WB - 1 - j) < 3 || inRect(x, z, HOLE2)) continue;
        } else {          // the top of the first thatch level (a regular octagon 14 across), the balcony, less the stairwell
          if (!(octIn(x + 0.5 - CXm, z + 0.5 - CZm, 7) || inRect(x, z, BALC)) || inRect(x, z, HOLE3)) continue;
        }
        o2.push([x, z]);
      }
      return o2;
    };
    out.floorFixed = function (Y) {
      var o2 = [];
      for (var k = 0; k < 4; k++) {
        if (Y === 16) o2.push(cornerPlate(X0, Z0, WB, 0, 2, k, Y, C_WOODm), cornerPlate(X0, Z0, WB, 2, 0, k, Y, C_WOODm));
        else {   // on the north the balcony's plates reach over the corner instead
          o2.push(cornerPlate(X0 + 1, Z0 + 1, WB - 2, 0, 3, k, Y, C_WOODm));
          if (k > 1) o2.push(cornerPlate(X0 + 1, Z0 + 1, WB - 2, 3, 0, k, Y, C_WOODm));
        }
      }
      return o2;
    };
    function floorPlates(Y, list) { return list.map(function (q) { return box('plate', q[0], Y, q[1], q[2], 1, q[3], C_WOODm); }); }
    if (opt.stage === 'floor2') return out;
    chapter('The first floor');
    var FL2 = opt.floor2 || [[18,28,1,2],[19,28,6,2],[31,20,1,8],[27,20,4,2],[16,20,3,2],[16,22,1,6],[17,22,8,4],[17,26,8,2],[29,22,2,6],[25,22,4,8],[29,28,1,2],[18,18,8,2],[26,18,4,2],[20,16,8,2],[20,30,8,2]];
    steps('Angled plates on the corners', out.floorFixed(16), 4);
    steps('The first floor', floorPlates(16, FL2));
    // the stairs to the second floor: two flights climbing west along the middle (rows z 19, 20)
    step('Stairs up: the first flight', [pc('stair', 24, 17, 23, [3, 9, 2], 2, C_WOODm), box('brick', 21, 17, 23, 3, 3, 2, C_WOODm)]);
    step('Stairs up: the second flight', [box('brick', 21, 20, 23, 3, 3, 2, C_WOODm), pc('stair', 21, 23, 23, [3, 9, 2], 2, C_WOODm)]);

    /* ---- the thatched body: level k's square at (X0 + k, Z0 + k), W = 16 - 2k; corners C, sides a; left out: north sides of levels 1, 2 ---- */
    var LV = [{ y: 17, H: 15, C: 5 }, { y: 33, H: 12, C: 5 }, { y: 45, H: 9, C: 4 }];
    function level(k) {
      var L = LV[k], x0 = X0 + k, z0 = Z0 + k, W = WB - 2 * k, Cn = L.C, a = W - 2 * Cn, cs = [], sd = [];
      cs.push(pc('thatch', x0, L.y, z0, [Cn, L.H, Cn], 0, C_THATCH), pc('thatch', x0 + W - Cn, L.y, z0, [Cn, L.H, Cn], 1, C_THATCH),
        pc('thatch', x0 + W - Cn, L.y, z0 + W - Cn, [Cn, L.H, Cn], 2, C_THATCH), pc('thatch', x0, L.y, z0 + W - Cn, [Cn, L.H, Cn], 3, C_THATCH));
      if (k === 0) sd.push(pc('thatch', x0 + Cn, L.y, z0, [a, L.H, 3], 0, C_THATCH));
      sd.push(pc('thatch', x0 + W - 3, L.y, z0 + Cn, [a, L.H, 3], 1, C_THATCH), pc('thatch', x0 + Cn, L.y, z0 + W - 3, [a, L.H, 3], 2, C_THATCH),
        pc('thatch', x0, L.y, z0 + Cn, [a, L.H, 3], 3, C_THATCH));
      return { corners: cs, sides: sd };
    }
    chapter('The thatched body');
    var l0 = level(0);
    step('Thatched corners at the back', l0.corners.slice(0, 2));
    step('Thatched corners at the front', l0.corners.slice(2));
    step('Thatched sides: north and east', l0.sides.slice(0, 2));
    step('Thatched sides: south and west', l0.sides.slice(2));
    if (opt.stage === 'floor3') return out;
    var FL3 = opt.floor3 || [[20,18,1,4],[27,18,1,1],[21,19,8,4],[21,13,2,6],[23,13,2,6],[25,13,2,6],[19,19,1,3],[17,22,4,4],[21,25,8,4],[19,26,2,3],[29,22,2,4],[22,29,4,2]];
    steps('Angled plates for the second floor', out.floorFixed(32), 4);
    steps('The second floor and the balcony', floorPlates(32, FL3));
    step('The door to the balcony', [pc('door', 22, 33, 18, [4, 15, 1], 0, C_WHITE), pc('fence', 21, 33, 14, [2, 6, 1], 1, C_WOODm), pc('fence', 26, 33, 14, [2, 6, 1], 1, C_WOODm)]);
    step('A railing round the balcony', [pc('fence', 21, 33, 13, [4, 6, 1], 0, C_WOODm), pc('fence', 25, 33, 13, [2, 6, 1], 0, C_WOODm)]);

    chapter('The top of the body');
    var l1 = level(1), l2 = level(2);
    step('Narrower corners at the back', l1.corners.slice(0, 2));
    step('Narrower corners at the front', l1.corners.slice(2));
    step('Three narrower sides', l1.sides);
    step('The top corners at the back', l2.corners.slice(0, 2));
    step('The top corners at the front', l2.corners.slice(2));
    step('The top sides', l2.sides);

    /* ---- the cap and the sails ---- */
    chapter('The cap and the sails');
    var cap = pc('cap', 18, 54, 19, [12, 6, 14], 0, C_THATCH);
    var sDown = pc('sail', 23, 1, 33, [17, 6, 1], 1, C_CREAM), hub = pc('sail', 23, 52, 33, [2, 6, 1], 0, C_BLK);
    var sUp = pc('sail', 23, 58, 33, [17, 6, 1], 1, C_CREAM), sE = pc('sail', 25, 52, 33, [17, 6, 1], 0, C_CREAM), sW = pc('sail', 6, 52, 33, [17, 6, 1], 0, C_CREAM);
    step('The cap, and the lower sail in front of the door', [cap, sDown]);
    step('The hub and the upper sail', [hub, sUp]);
    step('Two sails on the sides of the hub', [sE, sW]);

    /* ---- the footbridge, the path and the reeds ---- */
    chapter('Bridge and reeds');
    step('A step up to the footbridge', [box('brick', 21, 1, 38, 6, 3, 1, C_STONE), box('brick', 21, 1, 39, 6, 3, 1, C_STONE)]);
    step('A pier in the canal', [box('brick', 21, 1, 46, 6, 3, 1, C_STONE), box('brick', 21, 1, 47, 6, 3, 1, C_STONE)]);
    step('The footbridge', [box('plate', 21, 4, 38, 2, 1, 10, C_WOODm), box('plate', 23, 4, 38, 2, 1, 10, C_WOODm), box('plate', 25, 4, 38, 2, 1, 10, C_WOODm)]);
    step('Railings on the footbridge', [pc('fence', 21, 5, 38, [4, 6, 1], 1, C_WOODm), pc('fence', 21, 5, 42, [4, 6, 1], 1, C_WOODm), pc('fence', 21, 5, 46, [2, 6, 1], 1, C_WOODm),
      pc('fence', 26, 5, 38, [4, 6, 1], 1, C_WOODm), pc('fence', 26, 5, 42, [4, 6, 1], 1, C_WOODm), pc('fence', 26, 5, 46, [2, 6, 1], 1, C_WOODm)]);
    step('A path from the door to the bridge', [box('tile', 21, 1, 34, 4, 1, 2, C_SANDm), box('tile', 25, 1, 34, 2, 1, 2, C_SANDm), box('tile', 21, 1, 36, 4, 1, 2, C_SANDm), box('tile', 25, 1, 36, 2, 1, 2, C_SANDm)]);
    // reeds: tufts (2x2 cones, green and dry) along the banks and in the water at the edges
    function reed(x, z, c) { return box('cone', x, 1, z, 2, 6, 2, c); }
    step('Reeds by the west bank', [reed(0, 37, C_GRASS), reed(2, 38, C_GRASS), reed(4, 37, C_SANDm), reed(7, 38, C_GRASS), reed(10, 37, C_GRASS)]);
    step('Reeds in the water', [reed(1, 40, C_GRASS), reed(5, 40, C_SANDm), reed(9, 40, C_GRASS), reed(13, 46, C_GRASS), reed(16, 46, C_SANDm)]);
    step('Reeds by the east bank', [reed(29, 38, C_GRASS), reed(31, 37, C_SANDm), reed(43, 38, C_GRASS), reed(46, 37, C_GRASS), reed(44, 40, C_SANDm)]);
    step('Reeds at the front of the canal', [reed(28, 46, C_GRASS), reed(31, 46, C_SANDm), reed(1, 46, C_GRASS), reed(4, 46, C_SANDm), reed(7, 46, C_GRASS)]);
    step('More reeds along the water', [reed(12, 38, C_GRASS), reed(14, 37, C_SANDm), reed(44, 46, C_GRASS), reed(46, 44, C_SANDm), reed(10, 46, C_SANDm)]);
    step('Reeds beside the bridge', [reed(17, 38, C_GRASS), reed(19, 37, C_SANDm), reed(17, 40, C_GRASS), reed(19, 46, C_GRASS)]);
    step('A last few reeds', [reed(28, 40, C_GRASS), reed(33, 38, C_SANDm), reed(34, 46, C_GRASS), reed(29, 43, C_SANDm)]);
    step('A landing stage for a boat', [box('plate', 37, 1, 38, 4, 1, 4, C_WOODm), box('column', 37, 2, 41, 1, 3, 1, C_WOODm), box('column', 40, 2, 41, 1, 3, 1, C_WOODm), box('column', 40, 2, 38, 1, 3, 1, C_WOODm)]);
    step('A small boat in the canal', [box('brick', 37, 1, 43, 4, 3, 2, C_WOODm), pc('slope', 41, 1, 43, [2, 3, 2], 0, C_WOODm), pc('slope', 35, 1, 43, [2, 3, 2], 2, C_WOODm)]);
    step('A bench by the mill', [box('brick', 9, 1, 35, 1, 3, 2, C_WOODm), box('brick', 12, 1, 35, 1, 3, 2, C_WOODm), box('tile', 9, 4, 35, 4, 1, 2, C_WOODm)]);
    step('Two tree trunks', [5, 42].map(function (x, n) { return box('brick', x, 1, n ? 7 : 5, 2, 3, 2, C_WOODm); }).concat([5, 42].map(function (x, n) { return box('brick', x, 4, n ? 7 : 5, 2, 3, 2, C_WOODm); })));
    step('Green tops on the trees', [box('cone', 3, 7, 3, 6, 12, 6, C_GRASS), box('cone', 40, 7, 5, 6, 12, 6, C_GRASS)]);
    if (opt.stage) return out;

    var minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9, maxy = 0;
    P.forEach(function (p) {
      maxy = Math.max(maxy, p.y + p.sy);
      // the mill and its sails, without the ground, the canal side, the trees and the reeds
      if (!(p.k === 'sail' || p.k === 'thatch' || p.k === 'cap' || (p.y >= 1 && p.x >= 16 && p.x < 32 && p.z < 34 && p.k !== 'tile'))) return;
      minx = Math.min(minx, p.x); maxx = Math.max(maxx, p.x + p.sx); minz = Math.min(minz, p.z); maxz = Math.max(maxz, p.z + p.sz);
    });
    var nSteps = 0; chapters.forEach(function (ch) { nSteps += ch.steps.length; });
    return {
      id: 'windmill', name: 'Kinderdijk windmill',
      blurb: 'A Dutch polder mill by its canal: a low brick base, a dark thatched body that narrows to a boat-shaped cap, and four huge lattice sails.',
      size: { x: maxx - minx, z: maxz - minz, h: Math.ceil(maxy / 3) },
      pieces: P, chapters: chapters, origin: { x: minx, y: 0, z: minz },
      // a walk starts on the path from the street, just off the plate, looking north over the footbridge at the door
      gate: { x0: 23, x1: 24, z0: Z0 + 15, z1: Z0 + 15, side: 'south', spawnZ: 51, spawnY: 0 },
      stepCount: nSteps,
      plate: { w: 48, d: 48 }, icon: 'sail', difficulty: 2, properName: true,
      mill: { x: X0, z: Z0, w: WB, cx: CXm, cz: CZm, floors: [1, 17, 33], levels: LV.map(function (l) { return l.y; }), cap: 54, balcony: { x: BALC[0], z: BALC[1], w: BALC[2], d: BALC[3], y: 33 }, deck: 5 },
      // the hub's centre: the sails turn round the line through it toward +Z (x, z in studs; y in layers)
      spin: { x: CXm, y: hub.y + 3, z: hub.z + 0.5, axis: 'z' },
      board: { city: true, x: 41, z: 200.4, yaw: 0.35 },   // city studs: on the grass between plot4 and the south street, east of its path
      info: {
        title: 'Kinderdijk Windmill', subtitle: 'Kinderdijk · South Holland, Netherlands',
        photo: 'img/kinderdijk.jpg', photoCredit: '',
        facts: [['Where', 'In the Alblasserwaard polder, where the rivers Lek and Noord meet'], ['Built', '1738 and 1740; 19 mills still stand'], ['Job', 'Pumping water out of low land']],
        text: [
          'The windmills of Kinderdijk stand in rows along the canals of a low, flat piece of land in the Netherlands. There are nineteen of them, the largest group of old windmills in the country.',
          'Much of this land lies below the level of the rivers around it, so water has to be lifted out all the time. The mills were built in 1738 and 1740 to do that work: the wind turns the sails, and the sails drive a big scoop wheel that pushes water up into a higher basin, from where it runs off to the river.',
          'There are two kinds. The eight mills of the Nederwaard are round and built of brick; those of the Overwaard are eight-sided and covered in reed thatch. The cap on top can be turned so that the sails face the wind. The millers lived inside with their families.',
          'Pumping stations with engines took over the work in the 20th century, but the mills are kept in working order and some still turn.',
          'Kinderdijk has been a UNESCO World Heritage Site since 1997. The name means “children’s dike”.'
        ],
        sources: ['Wikipedia: Kinderdijk windmills', 'Google Arts & Culture', 'kinderdijk.com']
      }
    };
  }


  /* ================= the Leaning Tower of Pisa (version 9) =================
     A 32 x 32 plate: green lawn (the Field of Miracles) with benches, a 16 x 16 stone base under the tower (plate (8, 8)) and a paved path
     from the door to the front edge (x 14..17). The tower's axis is the stud corner (16, 16).
     Rings round the axis (radii in studs, cells whose centre lies between the radii):
       r 7..8   the colonnade: 20 round columns per ring (ARCADE.legs, rotated per quarter) and four arcade quarters on them
       r 6..7   the open slot of the galleries (each gallery's walkway between the columns and the core)
       r 5..6   the round core: Galata's curved pieces (quarter and half rings, small windows, flat rings)
       r 4..6   arched-window quarters (the top part of each storey, so the floor plates inside rest on their inner half)
     Layers: lawn 0; ground floor columns 1..16 (1x15x1) and arcade 16..19; galleries 1..5 columns at 19, 31, 43, 55, 67 (9 layers)
     with arcades 9 layers higher; a balcony ring and the bell chamber's floor at 79 (top 80); gallery 6 columns 80..89, arcade 89..92.
     The sixth gallery has no roof over its walkway: it is the top terrace round the bell chamber (Galata Kulesi's top storey:
     two doors and curved walls, radius 4), which rises to 101; flat roof plates at 101 and a flag to 114 (38 bricks).
     The lower five galleries are 12 layers high, lower than the walk figure (14): they are seen, not walked.
     Inside: Galata's stair runs (two flights each) up a round shaft; floors on top of 1, 20, 39, 60, then 79 and 80.
     The model is built straight; building.lean makes the city and walk mode draw it leaning (a shear, see render.js / walk.js). */
  function makePisa(opt) {
    opt = opt || {};
    var P = [], chapters = [], cur = null;
    var C_MARBLE = 0, C_CORE = 14, C_LAWN = 9, C_BASE = 1, C_PATH = 4, C_GREYp = 2, C_WOODp = 7, C_FLAG = 6, C_DKp = 3;
    var CX = 16, CZ = 16, TX = CX - 6, TZ = CZ - 6;
    function box(k, x, y, z, dx, dy, dz, c) {
      var d = KINDS[k];
      for (var i = 0; i < d.sizes.length; i++) {
        var s = d.sizes[i]; if (s[1] !== dy) continue;
        if (s[0] === dx && s[2] === dz) return { k: k, x: x, y: y, z: z, sx: dx, sy: dy, sz: dz, r: 0, u: 0, c: c };
        if (s[0] === dz && s[2] === dx) return { k: k, x: x, y: y, z: z, sx: dx, sy: dy, sz: dz, r: 1, u: 0, c: c };
      }
      throw new Error('pisa: no ' + k + ' ' + dx + 'x' + dy + 'x' + dz);
    }
    function pc(k, x, y, z, base, r, c, u) {
      r = r | 0; var s = orientSize(k, base, r);
      return { k: k, x: x, y: y, z: z, sx: s[0], sy: s[1], sz: s[2], r: r, u: u | 0, c: c };
    }
    function tb(k, x, y, z, dx, dy, dz, c) { return box(k, TX + x, y, TZ + z, dx, dy, dz, c); }
    // a ring piece (curve, rail or arcade) of size L x H x W, turned r, whose ring centre is the tower axis
    function ring(k, L, H, W, r, y, c) {
      var sp = k === 'arcade' ? ARCADE : curveSpec(k, L, H, W), o;
      if (r === 0) o = [sp.cx, sp.cz]; else if (r === 1) o = [W - sp.cz, sp.cx]; else if (r === 2) o = [L - sp.cx, W - sp.cz]; else o = [sp.cz, L - sp.cx];
      return pc(k, CX - o[0], y, CZ - o[1], [L, H, W], r, c);
    }
    function chapter(name) { cur = { name: name, steps: [] }; chapters.push(cur); }
    function step(title, list) {
      if (!list.length) return;
      var idx = list.map(function (p) { P.push(p); return P.length - 1; });
      cur.steps.push({ title: title, pieces: idx });
    }
    function steps(title, list, max) {
      max = max || 8;
      if (!list.length) return;
      var parts = [], curp = [], types = {};
      var n = Math.ceil(list.length / max), want = Math.ceil(list.length / n);
      list.forEach(function (p) {
        var t = partKey(p), nt = Object.keys(types).length + (types[t] ? 0 : 1);
        if (curp.length >= want || nt > 3) { parts.push(curp); curp = []; types = {}; }
        curp.push(p); types[t] = 1;
      });
      if (curp.length) parts.push(curp);
      for (var i = parts.length - 1; i > 0; i--) if (parts[i].length === 1) {
        var q = parts[i - 1];
        if (q.length > 2) parts[i].unshift(q.pop()); else { parts[i - 1] = q.concat(parts[i]); parts.splice(i, 1); }
      }
      parts.forEach(function (pp, k) { step(parts.length > 1 ? title + ' (' + (k + 1) + ' of ' + parts.length + ')' : title, pp); });
    }

    /* ---- the core: one band of curved pieces (Galata's) ---- */
    var hTurn = 0;
    function band(type, y, c, back) {
      c = c == null ? C_CORE : c;
      if (type === 'H') { var a = hTurn++ % 2; return [ring('curve', 10, 3, 10, a, y, c), ring('curve', 10, 3, 10, a + 2, y, c)]; }
      var dims = type === 'A' ? [6, 3, 6] : type === 'W' ? [6, 6, 6] : type === 'ARC' ? [6, 12, 6] : type === 'L' ? [6, 1, 6] : [8, 1, 8];
      return (back ? [2, 3] : [0, 1, 2, 3]).map(function (r) { return ring('curve', dims[0], dims[1], dims[2], r, y, c); });
    }
    /* ---- a lining course at distance 4..5 (Galata's): carries the ground floor's ceiling ---- */
    function lining(y, door) {
      var out = [];
      out.push(tb('brick', 4, y, 1, 4, 3, 1, C_CORE), tb('brick', 1, y, 4, 1, 3, 4, C_CORE), tb('brick', 10, y, 4, 1, 3, 4, C_CORE));
      if (door) out.push(tb('brick', 4, y, 10, 1, 3, 1, C_CORE), tb('brick', 7, y, 10, 1, 3, 1, C_CORE)); else out.push(tb('brick', 4, y, 10, 4, 3, 1, C_CORE));
      [[2, 2, 2], [8, 2, 3], [2, 8, 1], [8, 8, 0]].forEach(function (q) { out.push(pc('corner', TX + q[0], y, TZ + q[1], [2, 3, 2], q[2], C_CORE)); });
      return out;
    }
    /* ---- the colonnade: four arcade quarters and the twenty columns under them ---- */
    function arcades(y, c) { return [0, 1, 2, 3].map(function (r) { return ring('arcade', 8, 3, 8, r, y, c == null ? C_MARBLE : c); }); }
    function columns(y0, h, r) {   // the five columns under quarter r of an arcade whose foot is at y0 + h
      var a = ring('arcade', 8, 3, 8, r, y0 + h, C_MARBLE);
      return pieceCells(a).filter(function (q) { return q.y === y0 + h; }).map(function (q) { return box('column', q.x, y0, q.z, 1, h, 1, C_MARBLE); })
        .sort(function (p, q) { return Math.atan2(p.z + 0.5 - CZ, p.x + 0.5 - CX) - Math.atan2(q.z + 0.5 - CZ, q.x + 0.5 - CX); });
    }
    /* ---- stairs inside (Galata's runs): two flights with three bricks under the second ---- */
    var RUN = opt.runs || [{ p: 4, dir: -1, a: 6 }, { p: 6, dir: 1, a: 3 }, { p: 4, dir: -1, a: 6 }, { p: 6, dir: 1, a: 3, side: 5, solid: ['2,7'] }];
    var F = opt.floors || [1, 20, 39, 60];
    function stairRun(k) {
      var R = RUN[k], f = F[k], up = R.dir > 0, r = up ? 0 : 2;
      var a1 = R.a, a2 = up ? R.a + 3 : R.a - 3, out = { flight1: null, supports: [], flight2: null };
      out.flight1 = pc('stair', TX + a1, f, TZ + R.p, [3, 9, 2], r, C_GREYp);
      for (var i = 0; i < 3; i++) out.supports.push(tb('brick', a2, f + 3 * i, R.p, 3, 3, 2, C_GREYp));
      out.flight2 = pc('stair', TX + a2, f + 9, TZ + R.p, [3, 9, 2], r, C_GREYp);
      return out;
    }
    function runSteps(k, title) {
      var S = stairRun(k);
      step(title + ': the first flight', [S.flight1].concat(S.supports.slice(0, 1)));
      step(title + ': the second flight', S.supports.slice(1).concat([S.flight2]));
    }
    // floor pieces over the cells inside radius `rad` at layer y, leaving `holes` open (Galata's floor tiler; kind plate or brick)
    var PL1 = [8, 6, 4, 3, 2, 1], PL2 = [12, 10, 8, 6, 4, 3, 2, 1], BR1 = [8, 6, 4, 3, 2, 1], BR2 = [8, 6, 4, 3, 2, 1];
    function fillFloor(y, rad, holes, kind, c) {
      kind = kind || 'plate'; var H = kind === 'brick' ? 3 : 1, L1 = kind === 'brick' ? BR1 : PL1, L2 = kind === 'brick' ? BR2 : PL2;
      var cell = {}, out = [], x, z;
      for (z = 0; z < 12; z++) for (x = 0; x < 12; x++) { var u = x + 0.5 - 6, v = z + 0.5 - 6; if (u * u + v * v < rad * rad && !holes[x + ',' + z]) cell[x + ',' + z] = 1; }
      function runs(zz) { var r = [], st = -1; for (var xx = 0; xx <= 12; xx++) { var on = cell[xx + ',' + zz]; if (on && st < 0) st = xx; if (!on && st >= 0) { r.push([st, xx - 1]); st = -1; } } return r; }
      var below = {};
      P.forEach(function (q) { if (q.y <= y - 1 && q.y + q.sy > y - 1) pieceCells(q).forEach(function (cc) { if (cc.y === y - 1) below[(cc.x - TX) + ',' + (cc.z - TZ)] = 1; }); });
      function lens(n, two) { return (two ? L2 : L1).filter(function (v) { return v <= n; }); }
      function okLen(l, two) { return (two ? L2 : L1).indexOf(l) >= 0; }
      function sup(xa, l, zz, two) { for (var k = xa; k < xa + l; k++) if (below[k + ',' + zz] || (two && below[k + ',' + (zz + 1)])) return true; return false; }
      for (z = 0; z < 12; z++) {
        runs(z).forEach(function (r) {
          var two = runs(z + 1).some(function (q) { return q[0] === r[0] && q[1] === r[1]; });
          var n = r[1] - r[0] + 1, cut = [];
          if (okLen(n, two) && sup(r[0], n, z, two)) cut = [n];
          else {
            lens(n - 1, two).some(function (l1) { if (okLen(n - l1, two) && sup(r[0], l1, z, two) && sup(r[0] + l1, n - l1, z, two)) { cut = [l1, n - l1]; return true; } return false; });
            if (!cut.length) { var xa0 = r[0]; while (xa0 <= r[1]) { var l0 = lens(r[1] - xa0 + 1, two)[0]; cut.push(l0); xa0 += l0; } }
          }
          var xa = r[0];
          cut.forEach(function (l) {
            out.push(tb(kind, xa, y, z, l, H, two ? 2 : 1, c == null ? C_GREYp : c));
            for (var k = xa; k < xa + l; k++) { delete cell[k + ',' + z]; if (two) delete cell[k + ',' + (z + 1)]; }
            xa += l;
          });
        });
      }
      return out;
    }
    function well(k) {
      var R = RUN[k], up = R.dir > 0, w0 = up ? R.a - 1 : R.a - 3, w1 = up ? R.a + 5 : R.a + 3, h = {};
      for (var x = w0; x <= w1; x++) { h[x + ',' + R.p] = 1; h[x + ',' + (R.p + 1)] = 1; }
      if (R.side) for (x = w0; x <= w1; x++) h[x + ',' + R.side] = 1;
      (R.solid || []).forEach(function (c) { delete h[c]; });
      return h;
    }
    function half(q) { var dx = q.x + q.sx / 2 - CX, dz = q.z + q.sz / 2 - CZ; return dx + dz < 0 || (dx + dz === 0 && dx < 0); }
    function floorSteps(title, list) { steps(title + ', back half', list.filter(half)); steps(title + ', front half', list.filter(function (q) { return !half(q); })); }
    function gallery(n, y0, extra) {   // the columns of gallery n (from layer y0, 9 tall) quarter by quarter, then its arcade
      var q = [3, 0, 1, 2];   // north-east first, then south-east, south-west, north-west (round the tower)
      var t = n === 0 ? 'The ground floor arcade' : 'Gallery ' + n;
      q.forEach(function (r, i) { step(t + ': columns (' + (i + 1) + ' of 4)', columns(y0, n === 0 ? 15 : 9, r)); });
      if (extra) extra();
      step(t + ': the arches', arcades(y0 + (n === 0 ? 15 : 9)));
    }

    /* ================= 1: the Field of Miracles ================= */
    chapter('The Field of Miracles');
    function lawn(x, z, w, d) { return box('plate', x, 0, z, w, 1, d, C_LAWN); }
    step('The stone base and the lawn in front of it', [box('plate', 8, 0, 8, 16, 1, 16, C_BASE), lawn(0, 24, 16, 8), lawn(16, 24, 16, 8)]);
    step('The lawn on both sides', [lawn(0, 8, 8, 16), lawn(24, 8, 8, 16)]);
    step('The lawn at the back', [lawn(0, 0, 16, 8), lawn(16, 0, 16, 8)]);
    var path = []; [24, 26, 28, 30].forEach(function (z) { path.push(box('tile', CX - 2, 1, z, 2, 1, 2, C_PATH), box('tile', CX, 1, z, 2, 1, 2, C_PATH)); });
    step('The paved path to the door', path);
    function bench(x, z, along) { return along ? [box('brick', x, 1, z, 2, 3, 1, C_PATH), box('brick', x, 1, z + 3, 2, 3, 1, C_PATH), box('tile', x, 4, z, 2, 1, 4, C_PATH)]
      : [box('brick', x, 1, z, 1, 3, 2, C_PATH), box('brick', x + 3, 1, z, 1, 3, 2, C_PATH), box('tile', x, 4, z, 4, 1, 2, C_PATH)]; }
    step('Two benches beside the path', bench(CX - 9, 27).concat(bench(CX + 5, 27)));
    step('Two benches at the sides', bench(2, 14, true).concat(bench(28, 14, true)));
    step('A bench at the back, and two stone posts', bench(CX - 2, 3).concat([box('column', 2, 1, 2, 1, 3, 1, C_DKp), box('column', 29, 1, 2, 1, 3, 1, C_DKp)]));
    step('Stone posts at the edge of the lawn', [CX - 6, CX - 4, CX + 3, CX + 5].map(function (x) { return box('column', x, 1, 30, 1, 3, 1, C_DKp); }));

    /* ================= 2: the ground floor ================= */
    chapter('The ground floor');
    function liningSteps(m) {
      var L1 = lining(1 + 3 * m, m < 5);
      steps('Ground floor, lining ' + (m + 1) + ': back and left', L1.filter(half)); steps('Ground floor, lining ' + (m + 1) + ': front and right', L1.filter(function (q) { return !half(q); }));
    }
    step('The doorway and the back of the first course', [ring('curve', 12, 15, 6, 0, 1, C_CORE)].concat(band('A', 1, C_CORE, true)));
    liningSteps(0); liningSteps(1);
    step('Two small windows at the back', band('W', 4, C_CORE, true));
    liningSteps(2);
    runSteps(0, 'Stairs inside');
    step('Ground floor: course 4 at the back', band('A', 10, C_CORE, true));
    liningSteps(3);
    step('Ground floor: course 5 at the back', band('A', 13, C_CORE, true));
    liningSteps(4);
    step('Two half rings over the doorway', band('H', 16));
    liningSteps(5);
    gallery(0, 1);
    step('Ground floor: a flat ring on top', band('L', 19));
    floorSteps('The floor over the ground floor', fillFloor(19, 5, well(0)));

    /* ================= 3..5: the storeys inside and galleries 1..5 ================= */
    // storey k (1..3): two plain bands of half rings, the run of stairs, then arched windows; galleries interleave by height
    function storeyLow(k, name) {
      var y = F[k];
      step(name + ': quarter rings', band('A', y));
      step(name + ': half rings', band('H', y + 3));
      runSteps(k, name + ', stairs');
    }
    function storeyHigh(k, name) { step(name + ': arched windows', band('ARC', F[k] + 6)); }
    chapter('The first and second galleries');
    storeyLow(1, 'First floor');
    gallery(1, 19);
    storeyHigh(1, 'First floor');
    step('First floor: a flat ring on top', band('L', 38));
    floorSteps('The floor of the second storey', fillFloor(38, 5, well(1)));
    gallery(2, 31);
    chapter('The third gallery');
    storeyLow(2, 'Second floor');
    gallery(3, 43);
    storeyHigh(2, 'Second floor');
    step('Second floor: a thick ring on top', band('H', 57));
    floorSteps('The thick floor of the third storey', fillFloor(57, 5, well(2), 'brick'));
    chapter('The fourth and fifth galleries');
    storeyLow(3, 'Third floor');
    gallery(4, 55);
    gallery(5, 67);
    storeyHigh(3, 'Third floor');
    step('Third floor: a flat ring on top', band('L', 78));
    floorSteps('The floor under the bell chamber', fillFloor(78, 5, well(3)));
    if (opt.stage === 'low') return { P: P, chapters: chapters };

    /* ================= 6: the top gallery ================= */
    chapter('The top gallery');
    var yb = 79;
    floorSteps('The floor of the bell chamber', fillFloor(yb, 4, well(3)));
    step('The balcony ring of the top gallery', band('B', yb, C_GREYp));
    // the four wide openings of the top gallery (north, east, south, west) get low railings: the top is a terrace
    gallery(6, yb + 1, function () {
      step('Railings in the four wide arches', [box('fence', CX - 1, yb + 1, CZ - 8, 2, 6, 1, C_DKp), box('fence', CX + 7, yb + 1, CZ - 1, 1, 6, 2, C_DKp),
        box('fence', CX - 1, yb + 1, CZ + 7, 2, 6, 1, C_DKp), box('fence', CX - 8, yb + 1, CZ - 1, 1, 6, 2, C_DKp)]);
    });

    /* ================= 7: the bell chamber ================= */
    chapter('The bell chamber');
    var yu = yb + 1;
    step('Two doors to the top gallery', [pc('door', TX + 9, yu, TZ + 4, [4, 15, 1], 1, C_WOODp), pc('door', TX + 2, yu, TZ + 4, [4, 15, 1], 1, C_WOODp),
      ring('curve', 6, 3, 2, 0, yu, C_CORE), ring('curve', 6, 3, 2, 2, yu, C_CORE)]);
    step('Arched windows at the front and back', [ring('curve', 6, 6, 2, 0, yu + 3, C_CORE), ring('curve', 6, 6, 2, 2, yu + 3, C_CORE)]);
    step('More arched windows above them', [ring('curve', 6, 6, 2, 0, yu + 9, C_CORE), ring('curve', 6, 6, 2, 2, yu + 9, C_CORE)]);
    var yw = yu + 15;
    step('Belfry openings over the doors', [pc('window', TX + 9, yw, TZ + 4, [2, 6, 1], 1, C_CORE), pc('window', TX + 9, yw, TZ + 6, [2, 6, 1], 1, C_CORE),
      pc('window', TX + 2, yw, TZ + 4, [2, 6, 1], 1, C_CORE), pc('window', TX + 2, yw, TZ + 6, [2, 6, 1], 1, C_CORE)]);
    step('Belfry openings at the front and back', [ring('curve', 6, 6, 2, 0, yw, C_CORE), ring('curve', 6, 6, 2, 2, yw, C_CORE)]);
    var yr = yw + 6;
    floorSteps('The flat roof', fillFloor(yr, 4, {}, 'plate', C_GREYp));
    step('The flag pole', [box('flag', CX - 1, yr + 1, CZ, 3, 12, 1, C_FLAG), box('column', CX + 1, yr + 1, CZ - 1, 1, 3, 1, C_GREYp)]);
    if (opt.stage) return { P: P, chapters: chapters };

    var minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9, maxy = 0;
    P.forEach(function (p) {
      maxy = Math.max(maxy, p.y + p.sy);
      if (p.y < 1 || p.k === 'tile' || p.z >= 24 || p.z < 8 || p.x < 8 || p.x >= 24) return;   // the tower, without the lawn, the path, the benches and the posts
      minx = Math.min(minx, p.x); maxx = Math.max(maxx, p.x + p.sx); minz = Math.min(minz, p.z); maxz = Math.max(maxz, p.z + p.sz);
    });
    var nSteps = 0; chapters.forEach(function (ch) { nSteps += ch.steps.length; });
    return {
      id: 'pisa', name: 'Leaning Tower of Pisa',
      blurb: 'The marble bell tower of Pisa: a ground floor of blind arches, six rings of open galleries on slender columns and a small bell chamber on top, leaning in the city.',
      size: { x: maxx - minx, z: maxz - minz, h: Math.ceil(maxy / 3) },
      pieces: P, chapters: chapters, origin: { x: minx, y: 0, z: minz },
      // a walk starts on the paved path near the front edge of the lawn, looking north at the door
      gate: { x0: CX - 1, x1: CX, z0: CZ + 7, z1: CZ + 7, side: 'south', spawnZ: 30.5, spawnY: 2 },
      stepCount: nSteps,
      plate: { w: 32, d: 32 }, icon: 'arcade', difficulty: 2, properName: true,
      tower: { x: TX, z: TZ, cx: CX, cz: CZ, floors: F.slice(), runs: RUN, top: yu, galleries: [1, 19, 31, 43, 55, 67, yu], belfry: yr },
      // version 9: drawn leaning in the city and in walk mode only: a shear of the whole plot, layers above `y` move toward (dx, dz)
      // by tan(deg) per unit of height (one unit = one brick = three layers); the foot (x, z) is the tower's axis (studs)
      lean: { x: CX, z: CZ, y: 1, dx: -1, dz: 0, deg: 5 },
      board: { city: true, x: 179, z: 200.4, yaw: -0.35 },   // city studs: on the grass between the Pisa plot and the south street, west of its path
      info: {
        title: 'Leaning Tower of Pisa', subtitle: 'Pisa · Tuscany, Italy',
        photo: 'img/pisakulesi.jpg', photoCredit: '',
        facts: [['Where', 'Beside the cathedral of Pisa, on the Piazza dei Miracoli'], ['Built', '1173 to 1372'], ['Height', 'About 56 m, eight levels']],
        text: [
          'The Leaning Tower of Pisa is the bell tower of the city’s cathedral. It is a round tower of white marble with eight levels: a ground floor, six rings of open galleries, and the bell chamber on top with its seven bells.',
          'Building began in 1173. A few years later, when only the lower floors stood, the tower started to sink on one side, because the ground under it is soft clay and sand. Work stopped for almost a hundred years, and that long pause let the soil settle; without it the tower would probably have fallen.',
          'When the builders went on, they made the new floors a little taller on the low side to straighten it, so the tower is in fact slightly curved. It was finished in 1372, almost two hundred years after it was begun.',
          'The lean kept growing over the centuries. In 1990 the tower was closed, and engineers carefully took soil from under the high side. It moved back by about 45 centimetres and was opened again in 2001. Today it leans by about four degrees.',
          'The tower stands with the cathedral and the baptistery on the Piazza dei Miracoli, the “Square of Miracles”, a UNESCO World Heritage Site since 1987.'
        ],
        sources: ['Wikipedia: Leaning Tower of Pisa', 'UNESCO World Heritage Centre: Piazza del Duomo, Pisa', 'Opera della Primaziale Pisana']
      }
    };
  }

  /* ================= Big Ben, the Elizabeth Tower (version 13) =================
     A 16 x 20 plate: a paved 16 x 16 square with the tower in its middle and a strip in front with the path (x 6..9) to the street.
     The tower's axis is the stud corner (8, 8). Seen from above (ring cells, one stud thick):
       the base     x, z 3..12 (10 wide): a low plinth and round buttresses under a string course
       the shaft    x, z 4..11 (8 wide): between two bands of bricks, tall round columns and tall dark window strips, the same on all four sides
       the head     x, z 3..12 (10 wide), on corbels (slopes upside down): the clock stage with a dial standing in each wall, and the belfry
     Layers: square 0; base 1..15 (door 1x4x5), string course 16; band 17..19, windows 20..31, band 32..34, windows 35..46, a dark plate 47,
     corbels 48..50; the clock room's floor 51, clock stage 52..69; the belfry's floor 70, belfry 71..85 (columns 9, arches 6); cornice 86;
     the roof 87..113: two rings of steep roof with small spires on the corners, the lantern, the point and the gold finial (38 bricks).
     Inside: a spiral stair round a 2 x 2 core in the 6 x 6 room (x, z 5..10): landings of 4 x 4 plates, one per quarter turn and six layers
     apart, a brick step in every corner between them; a straight flight through the clock room's floor (level 52), and Galata's straight run
     of two flights along the west wall up to the belfry (level 71).
     building.clock: the city and walk mode draw moving hands on the placed dials (render.js); everywhere else the dials show ten past ten. */
  function makeBigben(opt) {
    opt = opt || {};
    var P = [], chapters = [], cur = null;
    var C_BODY = 4, C_TRIM = 13, C_DARKb = 3, C_IRON = 8, C_ROOFb = 8, C_GOLD = 11, C_PAVE = 2, C_PATHb = 1, C_STEP = 2, C_LEAF = 9;
    var CX = 8, CZ = 8;
    function box(k, x, y, z, dx, dy, dz, c) {
      var d = KINDS[k];
      for (var i = 0; i < d.sizes.length; i++) {
        var s = d.sizes[i]; if (s[1] !== dy) continue;
        if (s[0] === dx && s[2] === dz) return { k: k, x: x, y: y, z: z, sx: dx, sy: dy, sz: dz, r: 0, u: 0, c: c };
        if (s[0] === dz && s[2] === dx) return { k: k, x: x, y: y, z: z, sx: dx, sy: dy, sz: dz, r: 1, u: 0, c: c };
      }
      throw new Error('bigben: no ' + k + ' ' + dx + 'x' + dy + 'x' + dz);
    }
    function pc(k, x, y, z, base, r, c, u) {
      r = r | 0; var s = orientSize(k, base, r);
      return { k: k, x: x, y: y, z: z, sx: s[0], sy: s[1], sz: s[2], r: r, u: u | 0, c: c };
    }
    function chapter(name) { cur = { name: name, steps: [] }; chapters.push(cur); }
    function step(title, list) {
      var idx = list.map(function (p) { P.push(p); return P.length - 1; });
      cur.steps.push({ title: title, pieces: idx });
    }
    // the four sides one after the other: f(side) gives a side's pieces; the back half (north, west) and the front half (south, east)
    function halves(title, list) {
      var back = list.filter(function (q) { return half(q); }), front = list.filter(function (q) { return !half(q); });
      step(title + ', back half', back); step(title + ', front half', front);
    }
    function half(q) { var dx = q.x + q.sx / 2 - CX, dz = q.z + q.sz / 2 - CZ; return dx + dz < -1e-9 || (Math.abs(dx + dz) < 1e-9 && dx < 0); }
    // a ring of plates two studs wide whose outer square starts at o and is w wide
    function ang(q) { return Math.atan2(q.z + q.sz / 2 - CZ, q.x + q.sx / 2 - CX); }
    function steps(title, list, max) {   // a longer list in equal steps of at most `max` pieces
      var n = Math.ceil(list.length / max), k = 0;
      for (var i = 0; i < n; i++) { var m = Math.round(list.length * (i + 1) / n); step(title + ' (' + (i + 1) + ' of ' + n + ')', list.slice(k, m)); k = m; }
    }
    function ringPlates(o, w, y, c) { return [box('plate', o, y, o, w, 1, 2, c), box('plate', o, y, o + w - 2, w, 1, 2, c), box('plate', o, y, o + 2, 2, 1, w - 4, c), box('plate', o + w - 2, y, o + 2, 2, 1, w - 4, c)]; }
    // one course of the shaft's wall (8 wide, one stud thick), bonded: the joints and the corners alternate from course to course.
    // door: the ground floor's courses leave the doorway (x 6..9 of the south wall) open
    function course(y, m, c, door) {
      var a = m % 2 === 0, u = a ? 4 : 5, l = a ? 4 : 3, v = a ? 5 : 4, n = a ? 3 : 4, out = [];
      out.push(box('brick', u, y, 4, l, 3, 1, c), box('brick', 8, y, 4, l, 3, 1, c));
      [4, 11].forEach(function (x) { out.push(box('brick', x, y, v, 1, 3, n, c), box('brick', x, y, 8, 1, 3, n, c)); });
      if (door) out.push(box('brick', u, y, 11, a ? 2 : 1, 3, 1, c), box('brick', 10, y, 11, a ? 2 : 1, 3, 1, c));
      else out.push(box('brick', u, y, 11, l, 3, 1, c), box('brick', 8, y, 11, l, 3, 1, c));
      return out;
    }
    // one storey (12 layers) of the shaft from layer y; each side: stone column, dark strip, stone column, window strip, stone column,
    // dark strip, stone column (the corner columns are shared by two sides); a dark strip is two shorter dark columns
    function storey(y, title) {
      var win = [], st = [], dk = [];
      win.push(box('window', 7, y, 4, 2, 12, 1, C_DARKb), box('window', 4, y, 7, 1, 12, 2, C_DARKb), box('window', 11, y, 7, 1, 12, 2, C_DARKb), box('window', 7, y, 11, 2, 12, 1, C_DARKb));
      step(title + ': four window strips', win);
      [4, 6, 9, 11].forEach(function (a) { [4, 6, 9, 11].forEach(function (b) { if (a === 4 || a === 11 || b === 4 || b === 11) st.push(box('column', a, y, b, 1, 12, 1, C_BODY)); }); });
      [5, 10].forEach(function (a) { [y, y + 6].forEach(function (h) { dk.push(box('column', a, h, 4, 1, 6, 1, C_DARKb), box('column', 4, h, a, 1, 6, 1, C_DARKb), box('column', 11, h, a, 1, 6, 1, C_DARKb), box('column', a, h, 11, 1, 6, 1, C_DARKb)); }); });
      halves(title + ': stone columns', st); halves(title + ': dark strips', dk);
    }
    /* ---- the spiral: landing n (a 4 x 4 plate whose top is at level t) over the quarter q (0 north-west, 1 north-east, 2 south-east,
       3 south-west), carried by an arm of the core on the side where the walker arrives ---- */
    var QP = [[5, 5], [7, 5], [7, 7], [5, 7]], QA = [[5, 7, 4, 2], [7, 5, 2, 4], [7, 7, 4, 2], [7, 7, 2, 4]], QC = [[5, 5], [9, 5], [9, 9], [5, 9]];
    // two steps: the landing below with the first plate of the next arm; then the step in its corner, and the arm's brick and second plate
    function spiral(n, title) {
      var q = n % 4, t = 4 + 6 * n, a = QA[q], pq = (n + 3) % 4;
      step(title, [box('plate', QP[pq][0], t - 7, QP[pq][1], 4, 1, 4, C_STEP), box('plate', a[0], t - 6, a[1], a[2], 1, a[3], C_STEP)]);
      step(title + ': the corner step', [box('brick', QC[pq][0], t - 6, QC[pq][1], 2, 3, 2, C_STEP), box('brick', a[0], t - 5, a[1], a[2], 3, a[3], C_STEP), box('plate', a[0], t - 2, a[1], a[2], 1, a[3], C_STEP)]);
    }

    /* ================= 1: the square ================= */
    chapter('The square');
    step('Two big paving plates', [box('plate', 0, 0, 0, 16, 1, 8, C_PAVE), box('plate', 0, 0, 8, 16, 1, 8, C_PAVE)]);
    step('The front strip and the path', [box('plate', 0, 0, 16, 6, 1, 2, C_PAVE), box('plate', 0, 0, 18, 6, 1, 2, C_PAVE), box('plate', 10, 0, 16, 6, 1, 2, C_PAVE), box('plate', 10, 0, 18, 6, 1, 2, C_PAVE), box('plate', 6, 0, 16, 4, 1, 4, C_PATHb)]);
    step('Smooth tiles for the path', [14, 16, 18].reduce(function (l, z) { return l.concat([box('tile', 6, 1, z, 2, 1, 2, C_PATHb), box('tile', 8, 1, z, 2, 1, 2, C_PATHb)]); }, []));
    function rail(x, z, dx) { return box('fence', x, 1, z, dx, 6, dx === 4 ? 1 : 4, C_IRON); }
    step('Two gate posts of stone', [5, 10].reduce(function (l, x) { return l.concat([box('brick', x, 1, 19, 1, 3, 1, C_TRIM), box('brick', x, 4, 19, 1, 3, 1, C_TRIM), box('shield', x, 7, 19, 1, 3, 1, C_TRIM)]); }, []));
    step('Railings at the front', [rail(1, 19, 4), rail(11, 19, 4), box('column', 0, 1, 19, 1, 6, 1, C_IRON), box('column', 15, 1, 19, 1, 6, 1, C_IRON)]);
    step('Railings on the west side', [rail(0, 3, 1), rail(0, 7, 1), rail(0, 11, 1), rail(0, 15, 1)]);
    step('Railings on the east side', [rail(15, 3, 1), rail(15, 7, 1), rail(15, 11, 1), rail(15, 15, 1)]);
    step('Railings at the back', [rail(0, 0, 4), rail(4, 0, 4), rail(8, 0, 4), rail(12, 0, 4)]);

    var lp = [[1, 1], [14, 1], [1, 17], [14, 17]];
    step('Four lamp posts', lp.map(function (q) { return box('column', q[0], 1, q[1], 1, 9, 1, C_IRON); }));
    step('Their lamps', lp.map(function (q) { return box('brick', q[0], 10, q[1], 1, 3, 1, C_GOLD); }).concat(lp.map(function (q) { return box('plate', q[0], 13, q[1], 1, 1, 1, C_IRON); })));
    step('Six round bushes', [[1, 14], [3, 17], [11, 17], [13, 14], [1, 8], [13, 8]].map(function (q) { return box('cone', q[0], 1, q[1], 2, 6, 2, C_LEAF); }));

    /* ================= 2: the stone base ================= */
    chapter('The stone base');
    step('The doorway and a first stair plate', [box('door', 6, 1, 11, 4, 15, 1, C_DARKb), box('plate', 5, 1, 7, 4, 1, 2, C_STEP)]);
    step('The base, course 1', course(1, 0, C_BODY, true));
    step('The plinth in front, and a second stair plate', [box('brick', 3, 1, 12, 3, 3, 1, C_TRIM), box('brick', 10, 1, 12, 3, 3, 1, C_TRIM), box('plate', 5, 2, 7, 4, 1, 2, C_STEP)]);
    step('The plinth round the back', [box('brick', 3, 1, 3, 8, 3, 1, C_TRIM), box('brick', 11, 1, 3, 2, 3, 1, C_TRIM), box('brick', 3, 1, 4, 1, 3, 8, C_TRIM), box('brick', 12, 1, 4, 1, 3, 8, C_TRIM)]);
    spiral(1, 'Spiral stair, first landing');
    [1, 2].forEach(function (m) { step('The base, course ' + (m + 1), course(1 + 3 * m, m, C_BODY, true)); });
    spiral(2, 'Spiral stair, second landing');
    [3, 4].forEach(function (m) { step('The base, course ' + (m + 1), course(1 + 3 * m, m, C_BODY, true)); });
    var bt = [];
    [3, 5, 7, 8, 10, 12].forEach(function (a) {
      bt.push(box('column', a, 4, 3, 1, 12, 1, C_TRIM)); if (a !== 7 && a !== 8) bt.push(box('column', a, 4, 12, 1, 12, 1, C_TRIM));
      if (a !== 3 && a !== 12) bt.push(box('column', 3, 4, a, 1, 12, 1, C_TRIM), box('column', 12, 4, a, 1, 12, 1, C_TRIM));
    });
    steps('Round buttresses', bt.sort(function (p, q) { return ang(p) - ang(q); }), 6);
    step('A string course over the base', ringPlates(3, 10, 16, C_TRIM));
    step('Two lanterns beside the door', [pc('torch', 5, 10, 13, [1, 3, 1], 1, 0), pc('torch', 10, 10, 13, [1, 3, 1], 1, 0)]);

    /* ================= 3, 4: the shaft ================= */
    chapter('The lower shaft');
    step('A band of bricks', course(17, 0, C_BODY));
    var bm = [];
    [3, 6, 9, 12].forEach(function (a) { bm.push(box('shield', a, 17, 3, 1, 3, 1, C_BODY), box('shield', a, 17, 12, 1, 3, 1, C_BODY)); });
    [6, 9].forEach(function (a) { bm.push(box('shield', 3, 17, a, 1, 3, 1, C_BODY), box('shield', 12, 17, a, 1, 3, 1, C_BODY)); });
    halves('Small battlements on the base', bm);
    spiral(3, 'Spiral stair, third landing');
    spiral(4, 'Spiral stair, fourth landing');
    storey(20, 'The lower shaft');
    chapter('The upper shaft');
    spiral(5, 'Spiral stair, fifth landing');
    step('Spiral stair: the last landing', [box('plate', 7, 33, 5, 4, 1, 4, C_STEP), box('plate', 9, 34, 5, 2, 1, 4, C_STEP)]);
    var bd = course(32, 1, C_BODY);
    step('A band over the windows, and a plate on the landing', bd.filter(half).concat([box('plate', 9, 35, 5, 2, 1, 4, C_STEP)]));
    step('The rest of the band, and a long plate', bd.filter(function (q) { return !half(q); }).concat([box('plate', 9, 36, 5, 2, 1, 6, C_STEP)]));
    step('The flight up to the clock room', [pc('stair', 9, 37, 7, [3, 9, 2], 1, C_STEP), box('column', 9, 37, 10, 1, 12, 1, C_STEP), box('column', 10, 37, 10, 1, 12, 1, C_STEP)]);
    storey(35, 'The upper shaft');
    step('A dark line round the top of the shaft', [box('plate', 4, 47, 4, 8, 1, 1, C_DARKb), box('plate', 4, 47, 5, 1, 1, 6, C_DARKb), box('plate', 11, 47, 5, 1, 1, 6, C_DARKb), box('plate', 4, 47, 11, 8, 1, 1, C_DARKb)]);
    var cb = [];
    [4, 6, 8, 10].forEach(function (a) { cb.push(pc('slope', a, 48, 3, [2, 3, 2], 3, C_BODY, 1), pc('slope', a, 48, 11, [2, 3, 2], 1, C_BODY, 1)); });
    [5, 7, 9].forEach(function (a) { cb.push(pc('slope', 3, 48, a, [2, 3, 2], 2, C_BODY, 1), pc('slope', 11, 48, a, [2, 3, 2], 0, C_BODY, 1)); });
    halves('Corbels under the clock', cb);

    /* ================= 5: the clock ================= */
    chapter('The clock');
    step('The floor of the clock room', [box('plate', 3, 51, 3, 2, 1, 10, C_TRIM), box('plate', 5, 51, 3, 2, 1, 10, C_TRIM), box('plate', 7, 51, 3, 2, 1, 10, C_TRIM), box('plate', 11, 51, 3, 2, 1, 10, C_TRIM)]);
    step('Two small plates beside the stairs', [box('plate', 9, 51, 3, 2, 1, 2, C_TRIM), box('plate', 9, 51, 11, 2, 1, 2, C_TRIM)]);
    function brk(y) { return box('brick', 4, y, 9, 2, 3, 3, C_STEP); }
    step('Stairs to the belfry: the first flight', [pc('stair', 4, 52, 6, [3, 9, 2], 1, C_STEP), brk(52), brk(55)]);
    step('Stairs to the belfry: the second flight', [brk(58), pc('stair', 4, 61, 9, [3, 9, 2], 1, C_STEP)]);
    step('The clock faces to the north and west', [box('dial', 5, 52, 3, 6, 18, 1, 0), box('dial', 3, 52, 5, 1, 18, 6, 0)]);
    step('The clock faces to the south and east', [box('dial', 5, 52, 12, 6, 18, 1, 0), box('dial', 12, 52, 5, 1, 18, 6, 0)]);
    [[3, 3, 4, 3, 3, 4, 'north-west'], [12, 3, 11, 3, 12, 4, 'north-east'], [3, 12, 4, 12, 3, 11, 'south-west'], [12, 12, 11, 12, 12, 11, 'south-east']].forEach(function (q) {
      var l = []; [52, 61].forEach(function (y) { for (var i = 0; i < 6; i += 2) l.push(box('column', q[i], y, q[i + 1], 1, 9, 1, C_BODY)); });
      step('Columns at the ' + q[6] + ' corner', l);
    });

    /* ================= 6: the belfry ================= */
    chapter('The belfry');
    // the opening over the stairs is x 4..6 (one stud wider than the flight, so nobody's shoulder catches on the floor's edge)
    step('The edge of the belfry floor', [box('plate', 3, 70, 3, 1, 1, 8, C_TRIM), box('plate', 3, 70, 11, 1, 1, 2, C_TRIM)]);
    step('The floor beside the stairs', [box('plate', 4, 70, 3, 3, 1, 2, C_TRIM), box('plate', 4, 70, 12, 3, 1, 1, C_TRIM)]);
    step('The floor of the belfry', [box('plate', 7, 70, 3, 2, 1, 10, C_TRIM), box('plate', 9, 70, 3, 2, 1, 10, C_TRIM), box('plate', 11, 70, 3, 2, 1, 10, C_TRIM)]);
    step('The great bell', [box('brick', 8, 71, 7, 2, 3, 2, C_DARKb), box('cone', 8, 74, 7, 2, 6, 2, C_GOLD)]);
    var sides = [['north', function (a, k, y, h) { return box(k, a, y, 3, k === 'column' ? 1 : k === 'fence' ? 2 : 4, h, 1, k === 'fence' ? C_DARKb : C_BODY); }],
      ['west', function (a, k, y, h) { return box(k, 3, y, a, 1, h, k === 'column' ? 1 : k === 'fence' ? 2 : 4, k === 'fence' ? C_DARKb : C_BODY); }],
      ['east', function (a, k, y, h) { return box(k, 12, y, a, 1, h, k === 'column' ? 1 : k === 'fence' ? 2 : 4, k === 'fence' ? C_DARKb : C_BODY); }],
      ['south', function (a, k, y, h) { return box(k, a, y, 12, k === 'column' ? 1 : k === 'fence' ? 2 : 4, h, 1, k === 'fence' ? C_DARKb : C_BODY); }]];
    sides.forEach(function (S) { step('The belfry, ' + S[0] + ' side: columns and railings', [4, 7, 8, 11].map(function (a) { return S[1](a, 'column', 71, 9); }).concat([5, 9].map(function (a) { return S[1](a, 'fence', 71, 6); }))); });
    step('The belfry: four corner posts', [[3, 3], [12, 3], [3, 12], [12, 12]].map(function (q) { return box('column', q[0], 71, q[1], 1, 15, 1, C_BODY); }));
    var ar = []; sides.forEach(function (S) { ar.push(S[1](4, 'arch', 80, 6), S[1](8, 'arch', 80, 6)); });
    halves('The arches of the belfry', ar);

    /* ================= 7: the roof ================= */
    chapter('The roof');
    // the cornice: four plates of one part, each lying over one corner and running on along the next side
    step('The golden cornice', [box('plate', 3, 86, 3, 8, 1, 2, C_GOLD), box('plate', 11, 86, 3, 2, 1, 8, C_GOLD), box('plate', 5, 86, 11, 8, 1, 2, C_GOLD), box('plate', 3, 86, 5, 2, 1, 8, C_GOLD)]);
    // a square ring of steep roof pieces that lean outward, with a small spire on every corner
    function corners(o, w, y) { return [[o, o], [o + w - 2, o], [o, o + w - 2], [o + w - 2, o + w - 2]].map(function (q) { return box('cone', q[0], y, q[1], 2, 6, 2, C_ROOFb); }); }
    var r1 = [];
    [5, 7, 9].forEach(function (a) { r1.push(pc('slope', a, 87, 3, [2, 3, 2], 3, C_ROOFb), pc('slope', 3, 87, a, [2, 3, 2], 2, C_ROOFb), pc('slope', 11, 87, a, [2, 3, 2], 0, C_ROOFb), pc('slope', a, 87, 11, [2, 3, 2], 1, C_ROOFb)); });
    halves('The lower roof', r1);
    step('Small spires on the corners', corners(3, 10, 87));
    step('The floor of the lantern', [box('plate', 4, 90, 5, 1, 1, 6, C_GOLD), box('plate', 11, 90, 5, 1, 1, 6, C_GOLD), box('plate', 5, 90, 4, 6, 1, 8, C_GOLD)]);
    var ln = [];
    [5, 7, 8, 10].forEach(function (a) { [5, 7, 8, 10].forEach(function (b) { if (a === 5 || a === 10 || b === 5 || b === 10) ln.push(box('column', a, 91, b, 1, 3, 1, C_BODY)); }); });
    halves('The lantern', ln);
    step('The roof of the lantern', [box('plate', 5, 94, 5, 6, 1, 2, C_ROOFb), box('plate', 5, 94, 10, 6, 1, 1, C_ROOFb), box('plate', 5, 94, 7, 6, 1, 1, C_ROOFb), box('plate', 5, 94, 8, 6, 1, 2, C_ROOFb)]);
    step('The upper roof', [pc('roof', 7, 95, 5, [2, 6, 2], 3, C_ROOFb), pc('roof', 5, 95, 7, [2, 6, 2], 2, C_ROOFb), pc('roof', 9, 95, 7, [2, 6, 2], 0, C_ROOFb), pc('roof', 7, 95, 9, [2, 6, 2], 1, C_ROOFb)]);
    step('Four more small spires', corners(5, 6, 95));
    step('The point of the roof and the gold finial', [box('cone', 6, 101, 6, 4, 9, 4, C_ROOFb), box('spire', 7, 107, 7, 2, 6, 2, C_GOLD)]);
    if (opt.raw) return { P: P, chapters: chapters };

    var minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9, maxy = 0;
    P.forEach(function (p) {
      maxy = Math.max(maxy, p.y + p.sy); if (p.y < 1 || p.k === 'tile' || p.z > 12 || p.y + p.sy < 4) return;
      minx = Math.min(minx, p.x); maxx = Math.max(maxx, p.x + p.sx); minz = Math.min(minz, p.z); maxz = Math.max(maxz, p.z + p.sz);
    });
    var nSteps = 0; chapters.forEach(function (ch) { nSteps += ch.steps.length; });
    return {
      id: 'bigben', name: 'Big Ben',
      blurb: 'The clock tower of London: a slim stone shaft with tall window strips, four great white dials, an open belfry and a steep dark roof with a gold tip.',
      size: { x: maxx - minx, z: maxz - minz, h: Math.ceil(maxy / 3) },
      pieces: P, chapters: chapters, origin: { x: minx, y: 0, z: minz },
      gate: { x0: 7, x1: 8, z0: 11, z1: 11, side: 'south', spawnZ: 18.5, spawnY: 2 },
      stepCount: nSteps,
      plate: { w: 16, d: 20 }, icon: 'dial', difficulty: 2, properName: true,
      tower: { cx: CX, cz: CZ, ground: 1, clockRoom: 52, belfry: 71, landings: [4, 10, 16, 22, 28, 34], cornice: 86 },
      // version 13: hands that show the player's local time on the placed dials, in the city and in walk mode only: the axis the dials face
      // away from (studs), the dials' kind, and per hand: length from the centre, tail behind it, width (studs)
      clock: { x: CX, z: CZ, kind: 'dial', hour: { len: 1.45, tail: 0.35, w: 0.3 }, minute: { len: 2.25, tail: 0.5, w: 0.19 } },
      board: { city: true, x: 217.3, z: 122.7, yaw: 0, textW: 440 },   // city studs: on the grass at the edge of the main street, just west of the path (a tree stands behind its west end)
      info: {
        title: 'Big Ben', subtitle: 'London · England, United Kingdom',
        photo: 'img/bigben.jpg', photoCredit: '',
        facts: [['Where', 'At the north end of the Palace of Westminster, by the River Thames'], ['Built', '1843 to 1859'], ['Height', 'About 96 m']],
        text: [
          'Big Ben is the name most people give to the great clock tower of the Palace of Westminster, where the British Parliament meets. Strictly, Big Ben is the nickname of the largest bell inside it. The tower itself was called the Clock Tower until 2012, when it was renamed the Elizabeth Tower for the Diamond Jubilee of Queen Elizabeth II.',
          'The old palace burned down in 1834. The new one was designed by Charles Barry, and the clock tower was drawn by Augustus Pugin in the Gothic Revival style. The clock started on 31 May 1859, and the great bell first struck the hours that July.',
          'Each of the four dials is about seven metres across and made of hundreds of pieces of white glass. The minute hands are more than four metres long. The clock is famous for keeping good time: its pendulum is adjusted by adding or taking away old penny coins.',
          'The great bell weighs more than thirteen tonnes. It cracked soon after it was first rung, so it was turned to be struck in another place and given a lighter hammer; it has sounded with a slightly different note ever since. Four smaller bells play the quarter chimes.',
          'From 2017 to 2022 the tower had the biggest repair in its history, and the clock hands and dial frames were painted in their original Prussian blue again. The Palace of Westminster has been a UNESCO World Heritage Site since 1987.'
        ],
        sources: ['Wikipedia: Big Ben', 'UK Parliament: Elizabeth Tower and Big Ben', 'UNESCO World Heritage Centre: Palace of Westminster and Westminster Abbey']
      }
    };
  }

  /* ================= the fishing boat (version 10): the first vehicle =================
     A 24 x 24 plate: a grey slipway (two plates across the middle, z 8..15) with a wooden cradle on it; the boat lies on the cradle,
     20 studs long (x 2..21, the bow toward +x, east, toward the sea in the city) and 8 wide (z 8..15).
     Layers: slipway 0; cradle beams 1..3; the hull's bottom plate 4 (afloat, the water reaches the top of it: water 5); the first (blue) course 5..7 with the deck plates inside on 5;
     the red stripe 8; the second (white) course 9..11 (the gunwale's top is 12); the open wheelhouse on four posts 12..20, its roof 21,
     the mast and flag above. The bow is three bow pieces stacked (4..7 blue, 8 red, 9..11 white).
     The figure stands at the helm on the deck (layer 6) under the roof, facing the wheel and the bow.
     building.vehicle says which pieces are the boat (from `from` on; the slipway and the cradle stay on the plot) and how it sails. */
  function makeBoat(opt) {
    opt = opt || {};
    var P = [], chapters = [], cur = null;
    var C_SLIP = 2, C_WOODb = 7, C_BLUE = 17, C_RED = 6, C_WHITEb = 0, C_DECK = 4, C_GREENb = 9, C_YEL = 11;
    function box(k, x, y, z, dx, dy, dz, c) {
      var d = KINDS[k];
      for (var i = 0; i < d.sizes.length; i++) {
        var s = d.sizes[i]; if (s[1] !== dy) continue;
        if (s[0] === dx && s[2] === dz) return { k: k, x: x, y: y, z: z, sx: dx, sy: dy, sz: dz, r: 0, u: 0, c: c };
        if (s[0] === dz && s[2] === dx) return { k: k, x: x, y: y, z: z, sx: dx, sy: dy, sz: dz, r: 1, u: 0, c: c };
      }
      throw new Error('boat: no ' + k + ' ' + dx + 'x' + dy + 'x' + dz);
    }
    function pc(k, x, y, z, base, r, c) { r = r | 0; var s = orientSize(k, base, r); return { k: k, x: x, y: y, z: z, sx: s[0], sy: s[1], sz: s[2], r: r, u: 0, c: c }; }
    function chapter(name) { cur = { name: name, steps: [] }; chapters.push(cur); }
    function step(title, list) { var idx = list.map(function (p) { P.push(p); return P.length - 1; }); cur.steps.push({ title: title, pieces: idx }); }

    /* ---- 1: the slipway and the cradle (they stay on the plot when the boat goes to sea) ---- */
    chapter('The slipway');
    step('The slipway plates', [box('plate', 0, 0, 8, 16, 1, 8, C_SLIP), box('plate', 16, 0, 8, 8, 1, 8, C_SLIP)]);
    step('A wooden cradle', [box('brick', 2, 1, 8, 1, 3, 8, C_WOODb), box('brick', 9, 1, 8, 1, 3, 8, C_WOODb), box('brick', 17, 1, 8, 1, 3, 8, C_WOODb), box('brick', 18, 1, 8, 2, 3, 8, C_WOODb)]);
    var FROM = P.length;

    /* ---- 2: the hull ---- */
    chapter('The hull');
    step('The bottom of the hull', [box('plate', 2, 4, 8, 16, 1, 8, C_BLUE), pc('bow', 18, 4, 8, [4, 4, 8], 0, C_BLUE)]);
    step('The first course: blue sides', [box('brick', 2, 5, 8, 8, 3, 1, C_BLUE), box('brick', 10, 5, 8, 8, 3, 1, C_BLUE), box('brick', 2, 5, 15, 8, 3, 1, C_BLUE), box('brick', 10, 5, 15, 8, 3, 1, C_BLUE),
      box('brick', 2, 5, 9, 1, 3, 6, C_BLUE)]);
    step('The deck and the stern bench', [box('plate', 4, 5, 9, 8, 1, 6, C_DECK), box('plate', 12, 5, 9, 2, 1, 6, C_DECK), box('plate', 14, 5, 9, 2, 1, 6, C_DECK), box('plate', 16, 5, 9, 2, 1, 6, C_DECK),
      box('brick', 3, 5, 9, 1, 3, 6, C_WOODb)]);
    step('The red stripe', [box('plate', 2, 8, 8, 8, 1, 1, C_RED), box('plate', 10, 8, 8, 8, 1, 1, C_RED), box('plate', 2, 8, 15, 8, 1, 1, C_RED), box('plate', 10, 8, 15, 8, 1, 1, C_RED),
      box('plate', 2, 8, 9, 1, 1, 6, C_RED), pc('bow', 18, 8, 8, [4, 1, 8], 0, C_RED)]);
    step('The second course: white sides', [box('brick', 2, 9, 8, 4, 3, 1, C_WHITEb), box('brick', 6, 9, 8, 8, 3, 1, C_WHITEb), box('brick', 14, 9, 8, 4, 3, 1, C_WHITEb),
      box('brick', 2, 9, 15, 4, 3, 1, C_WHITEb), box('brick', 6, 9, 15, 8, 3, 1, C_WHITEb), box('brick', 14, 9, 15, 4, 3, 1, C_WHITEb), box('brick', 2, 9, 9, 1, 3, 6, C_WHITEb)]);
    step('The top of the bow and two bollards', [pc('bow', 18, 9, 8, [4, 3, 8], 0, C_WHITEb), box('column', 19, 12, 10, 1, 3, 1, C_WOODb), box('column', 19, 12, 13, 1, 3, 1, C_WOODb)]);

    /* ---- 3: the wheelhouse and the details ---- */
    chapter('Wheelhouse and details');
    step('The steering wheel', [box('brick', 10, 6, 11, 1, 3, 2, C_WOODb), pc('wheel', 10, 9, 11, [1, 6, 2], 0, C_WOODb)]);
    step('Four posts for the wheelhouse', [box('column', 4, 12, 8, 1, 9, 1, C_WHITEb), box('column', 9, 12, 8, 1, 9, 1, C_WHITEb), box('column', 4, 12, 15, 1, 9, 1, C_WHITEb), box('column', 9, 12, 15, 1, 9, 1, C_WHITEb)]);
    step('The roof, the mast and the flag', [box('plate', 4, 21, 8, 6, 1, 8, C_RED), box('column', 5, 22, 14, 1, 6, 1, C_WHITEb), pc('flag', 6, 22, 11, [3, 12, 1], 2, C_RED)]);
    step('A lantern and two bollards at the stern', [pc('torch', 10, 15, 8, [1, 3, 1], 0, 0), box('column', 2, 12, 8, 1, 3, 1, C_WOODb), box('column', 2, 12, 15, 1, 3, 1, C_WOODb)]);
    step('Fish crates', [box('brick', 13, 6, 11, 2, 3, 2, C_YEL), box('brick', 15, 6, 11, 2, 3, 2, C_YEL), box('brick', 11, 6, 9, 2, 3, 2, C_YEL), box('brick', 11, 6, 13, 2, 3, 2, C_YEL)]);
    step('Nets and railings', [box('plate', 13, 9, 11, 2, 1, 2, C_GREENb), box('plate', 15, 9, 11, 2, 1, 2, C_GREENb), box('fence', 12, 12, 8, 4, 6, 1, C_WHITEb), box('fence', 12, 12, 15, 4, 6, 1, C_WHITEb)]);
    if (opt.stage) return { P: P, chapters: chapters };

    var maxy = 0; P.forEach(function (p) { maxy = Math.max(maxy, p.y + p.sy); });
    var nSteps = 0; chapters.forEach(function (ch) { nSteps += ch.steps.length; });
    // the hull's plan outline (set studs) for the sailing collision: the square stern and sides, then the bow's curve to its tip
    var X0 = 2, X1 = 18, Z0 = 8, Z1 = 16, BL = 4, outline = [], i;
    for (i = X0; i <= X1; i += 2) outline.push([i, Z0], [i, Z1]);
    for (i = Z0 + 2; i < Z1; i += 2) outline.push([X0, i]);
    for (i = 1; i <= 8; i++) { var t = i / 8 * BL, hw = bowHalf(t, BL, 8); outline.push([X1 + t, 12 - hw], [X1 + t, 12 + hw]); }
    return {
      id: 'boat', name: 'Fishing boat',
      blurb: 'A small fishing boat with a blue hull, a red stripe and an open wheelhouse: build it on the slipway, then sail it round the city.',
      size: { x: 20, z: 8, h: Math.ceil(maxy / 3) },
      pieces: P, chapters: chapters, origin: { x: 2, y: 0, z: 8 },
      // a walk starts on the path from the cross street, just off the plate's west edge, looking east along the slipway
      gate: { x0: 0, x1: 0, z0: 2, z1: 5, side: 'west', spawnX: -2.5, spawnZ: 4, spawnY: 0, spawnYaw: -Math.PI / 2 },
      stepCount: nSteps,
      plate: { w: 24, d: 24 }, icon: 'wheel', difficulty: 1,
      /* version 10: a vehicle. When the set is finished, the pieces from `from` on are the boat: they leave the plot and float in the sea
         (the slipway and the cradle stay). centre: the hull's plan centre (set studs); water: the layer at the water's surface; seat: where the
         figure stands at the helm (studs; y = the deck's layer), facing the bow (+x); outline: the hull's plan (studs) for the collision;
         speeds in studs a second (walking is 5.2, running 8.6 and up to 10.3 in the open: the owner wants the car faster than running everywhere), turn in radians a second at full speed. */
      vehicle: { type: 'boat', from: FROM, centre: { x: 12, z: 12 }, water: 5, bottom: 4, length: 20, width: 8,
        seat: { x: 7.6, y: 6, z: 12 }, wheel: { x: 10, y: 12, z: 12 }, outline: outline,
        speed: 10.4, back: 4.2, accel: 4.2, brake: 7, turn: 0.95 }
    };
  }

  /* ================= the little car (version 11): the second vehicle =================
     An 18 x 20 plate: a grey garage floor (two 8 x 8 plates, z 5..12) with yellow corner marks for the parking bay, two dark stands under the
     car, a workbench with a toolbox at the back and two traffic cones at the front. The car stands on the floor, 10 studs long (x 4..13, the front toward +x)
     and 6 wide with its wheels (z 6..11); its body (z 7..10) is 4 wide. One bright yellow body, a black chassis and tyres.
     Layers: floor 0; the wheels stand on it, 1..6 (a wheel is 2 studs across); the stands 1..3 carry the chassis plates on 4; the bumpers
     (grey plates across the whole width) on 5 at both ends; the body (yellow sides z 7 and z 10, x 5..12) 5..7; headlights, grille and tail
     lights on the bumpers 6..8 with the number plates (06 BK 06) between them, front and back; the hood (x 9..12) and the back deck (x 5..6), plates over the body, on 8 (flush with the lights; the wheels
     stand free at the sides, like a buggy's);
     the open cockpit x 7..8, z 8..9 with a seat cushion on 5 and the seat back (x 5..6) under the deck; on the hood the steering wheel (x 9)
     and the windscreen (x 10) from 9; a roll bar behind the seat (two columns on the deck, a bar on top at 15).
     building.vehicle says which pieces are the car (from `from` on; the floor, the marks, the stands, the bench and the cones stay). */
  function makeCar(opt) {
    opt = opt || {};
    var P = [], chapters = [], cur = null;
    var C_FLOOR = 2, C_STAND = 3, C_WOODc = 7, C_YELc = 11, C_BLK = 8, C_GREYc = 2, C_WHITEc = 0, C_REDc = 6;
    function box(k, x, y, z, dx, dy, dz, c) {
      var d = KINDS[k];
      for (var i = 0; i < d.sizes.length; i++) {
        var s = d.sizes[i]; if (s[1] !== dy) continue;
        if (s[0] === dx && s[2] === dz) return { k: k, x: x, y: y, z: z, sx: dx, sy: dy, sz: dz, r: 0, u: 0, c: c };
        if (s[0] === dz && s[2] === dx) return { k: k, x: x, y: y, z: z, sx: dx, sy: dy, sz: dz, r: 1, u: 0, c: c };
      }
      throw new Error('car: no ' + k + ' ' + dx + 'x' + dy + 'x' + dz);
    }
    function pc(k, x, y, z, base, r, c) { r = r | 0; var s = orientSize(k, base, r); return { k: k, x: x, y: y, z: z, sx: s[0], sy: s[1], sz: s[2], r: r, u: 0, c: c }; }
    function chapter(name) { cur = { name: name, steps: [] }; chapters.push(cur); }
    function step(title, list) { var idx = list.map(function (p) { P.push(p); return P.length - 1; }); cur.steps.push({ title: title, pieces: idx }); }

    /* ---- 1: the garage (it stays on the plot when the car drives away) ---- */
    chapter('The garage');
    step('The garage floor', [box('plate', 1, 0, 5, 8, 1, 8, C_FLOOR), box('plate', 9, 0, 5, 8, 1, 8, C_FLOOR)]);
    step('Marks for the parking bay', [box('tile', 1, 1, 5, 2, 1, 1, C_YELc), box('tile', 15, 1, 5, 2, 1, 1, C_YELc), box('tile', 1, 1, 12, 2, 1, 1, C_YELc), box('tile', 15, 1, 12, 2, 1, 1, C_YELc)]);
    step('Two stands for the car', [box('brick', 7, 1, 7, 4, 3, 2, C_STAND), box('brick', 7, 1, 9, 4, 3, 2, C_STAND)]);
    step('A workbench and a toolbox', [box('brick', 12, 0, 1, 1, 3, 2, C_WOODc), box('brick', 15, 0, 1, 1, 3, 2, C_WOODc), box('plate', 12, 3, 1, 4, 1, 2, C_WOODc), box('brick', 13, 4, 1, 2, 3, 1, C_REDc)]);
    step('Two traffic cones', [box('cone', 1, 0, 15, 2, 6, 2, C_REDc), box('cone', 15, 0, 15, 2, 6, 2, C_REDc)]);
    var FROM = P.length;

    /* ---- 2: the wheels and the body ---- */
    chapter('Wheels and body');
    step('Four wheels', [pc('tyre', 5, 1, 6, [2, 6, 1], 0, C_BLK), pc('tyre', 11, 1, 6, [2, 6, 1], 0, C_BLK), pc('tyre', 5, 1, 11, [2, 6, 1], 0, C_BLK), pc('tyre', 11, 1, 11, [2, 6, 1], 0, C_BLK)]);
    step('The chassis', [box('plate', 4, 4, 7, 10, 1, 2, C_BLK), box('plate', 4, 4, 9, 10, 1, 2, C_BLK)]);
    step('Bumpers and the seat', [box('plate', 4, 5, 6, 1, 1, 6, C_GREYc), box('plate', 13, 5, 6, 1, 1, 6, C_GREYc), box('plate', 7, 5, 8, 2, 1, 2, C_WOODc)]);
    step('The yellow sides', [box('brick', 5, 5, 7, 4, 3, 1, C_YELc), box('brick', 9, 5, 7, 4, 3, 1, C_YELc), box('brick', 5, 5, 10, 4, 3, 1, C_YELc), box('brick', 9, 5, 10, 4, 3, 1, C_YELc)]);
    step('The seat back, the headlights and the number plate', [box('brick', 5, 5, 8, 2, 3, 2, C_WOODc), box('brick', 13, 6, 7, 1, 3, 1, C_WHITEc), box('brick', 13, 6, 10, 1, 3, 1, C_WHITEc), pc('numplate', 13, 6, 8, [1, 3, 2], 0, C_YELc)]);
    step('The tail lights and the rear number plate', [box('brick', 4, 6, 7, 1, 3, 1, C_REDc), box('brick', 4, 6, 10, 1, 3, 1, C_REDc), pc('numplate', 4, 6, 8, [1, 3, 2], 2, C_YELc)]);

    /* ---- 3: the hood, the windscreen and the steering wheel ---- */
    chapter('Hood and windscreen');
    step('The hood and the back deck', [box('plate', 11, 8, 7, 2, 1, 4, C_YELc), box('plate', 9, 8, 7, 2, 1, 4, C_YELc), box('plate', 5, 8, 7, 2, 1, 4, C_YELc)]);
    step('The steering wheel and the windscreen', [pc('steer', 9, 9, 8, [1, 3, 2], 0, C_BLK), pc('screen', 10, 9, 7, [1, 6, 4], 0, C_BLK)]);
    step('A roll bar behind the seat', [box('column', 6, 9, 7, 1, 6, 1, C_BLK), box('column', 6, 9, 10, 1, 6, 1, C_BLK), box('plate', 6, 15, 7, 1, 1, 4, C_YELc)]);
    if (opt.stage) return { P: P, chapters: chapters };

    var maxy = 0; P.forEach(function (p) { maxy = Math.max(maxy, p.y + p.sy); });
    var nSteps = 0; chapters.forEach(function (ch) { nSteps += ch.steps.length; });
    // the car's plan outline (set studs) for the driving collision: the rectangle x 4..14, z 6..12 less 0.2 on every side (the rounded
    // ends of the bumpers and the tyres; with the field's gap the drawn car then just touches what it meets), a point every stud or less
    var X0 = 4.2, X1 = 13.8, Z0 = 6.2, Z1 = 11.8, outline = [], i, n = 10, m = 6;
    for (i = 0; i <= n; i++) outline.push([X0 + (X1 - X0) * i / n, Z0], [X0 + (X1 - X0) * i / n, Z1]);
    for (i = 1; i < m; i++) outline.push([X0, Z0 + (Z1 - Z0) * i / m], [X1, Z0 + (Z1 - Z0) * i / m]);
    var wheels = []; P.forEach(function (p, n) { if (p.k === 'tyre') wheels.push({ i: n, x: p.x + p.sx / 2, y: p.y + p.sy / 2, z: p.z + p.sz / 2, front: p.x >= 9 }); });
    return {
      id: 'car', name: 'Little car',
      blurb: 'A friendly little yellow car with an open top, a roll bar and big black wheels: build it in the garage, then drive it round the city.',
      size: { x: 10, z: 6, h: Math.ceil(maxy / 3) },
      pieces: P, chapters: chapters, origin: { x: 4, y: 0, z: 6 },
      // a walk starts on the grass beside the driveway, just off the plate's south edge, looking north into the garage
      gate: { x0: 6, x1: 9, z0: 19, z1: 19, side: 'south', spawnX: 2, spawnZ: 22, spawnY: 0, spawnYaw: 0 },
      stepCount: nSteps,
      plate: { w: 18, d: 20 }, icon: 'tyre', difficulty: 1,
      /* version 11: a vehicle (type 'car'). As the boat: when the set is finished, the pieces from `from` on are the car and leave the plot
         to stand on the driveway. centre: the car's plan centre (set studs); ground: the layer that touches the ground (the wheels' feet);
         seat: where the figure sits (studs; y = the layer the figure sits on), facing the front (+x); eye: the driver's eye layer; outline:
         the car's plan (studs) for the collision; wheels: the wheel pieces (centres, front ones steer); lights: the headlights (x, y layer, z);
         speeds in studs a second (walking is 5.2, running 8.6 and up to 10.3 in the open: the owner wants the car faster than running everywhere): road on the streets, grass elsewhere, back when reversing; accel, brake (studs/s^2);
         rmin: the tightest turn (radius in studs at the centre), turn: the fastest turn (radians a second). */
      vehicle: { type: 'car', from: FROM, centre: { x: 9, z: 9 }, ground: 1, bottom: 1, length: 10, width: 6,
        seat: { x: 7.9, y: 6, z: 9 }, eye: 13, wheel: { x: 9.3, y: 10, z: 9 }, outline: outline, wheels: wheels,
        lights: [[14, 7.5, 7.5], [14, 7.5, 10.5]],
        speed: 20, grass: 12, back: 7, accel: 11, brake: 24, coast: 5, rmin: 3.2, turn: 2.0 }
    };
  }

  /* ================= the little plane (version 17): the third vehicle =================
     A 24 x 28 plate, the hangar: a grey floor (two 16 x 8 plates, x 4..19, z 8..23) with yellow corner marks, dark stands that carry the plane
     while it is built, two wide arches with a white roof strip behind it, a workbench, oil drums, cones and an orange wind flag. The plane
     stands on the floor, its nose toward +x: 16 studs long (x 3..18 with the propeller), 20 studs across the wings (z 6..25); its body is 4 wide
     (z 14..17), its middle line z = 16. A low cream wing, an orange body and tail.
     Layers: the wheels stand on the floor, 1..6; the stands 1..3 (1..6 under the wing's middle) carry the wheel struts 4..6; the wing and
     the plate under the nose on 7; the belly, the stripes over the wing's joints and the wing tips on 8; the lower body 9..11 (its tail
     end tapers up: two slopes upside down), the pilot's seat on 9; the upper body 12..14: low sides beside the cockpit (x 9..12), the
     engine cover in front, two slopes down to the tail behind; the tail plane on 12, the fin 13..21; steering wheel and windscreen from 15;
     the propeller 4..18 in front of the nose, on its own little stand.
     building.vehicle says which pieces are the plane (from `from` on; the hangar and the stands stay). */
  function makePlane(opt) {
    opt = opt || {};
    var P = [], chapters = [], cur = null;
    var C_FLOOR = 2, C_STAND = 3, C_WOODp = 7, C_YELp = 11, C_BLK = 8, C_CREAM = 16, C_OR = 18, C_REDp = 6, C_WHITEp = 0, C_GREENp = 9;
    function box(k, x, y, z, dx, dy, dz, c) {
      var d = KINDS[k];
      for (var i = 0; i < d.sizes.length; i++) {
        var s = d.sizes[i]; if (s[1] !== dy) continue;
        if (s[0] === dx && s[2] === dz) return { k: k, x: x, y: y, z: z, sx: dx, sy: dy, sz: dz, r: 0, u: 0, c: c };
        if (s[0] === dz && s[2] === dx) return { k: k, x: x, y: y, z: z, sx: dx, sy: dy, sz: dz, r: 1, u: 0, c: c };
      }
      throw new Error('plane: no ' + k + ' ' + dx + 'x' + dy + 'x' + dz);
    }
    function pc(k, x, y, z, base, r, c, u) { r = r | 0; var s = orientSize(k, base, r); return { k: k, x: x, y: y, z: z, sx: s[0], sy: s[1], sz: s[2], r: r, u: u || 0, c: c }; }
    function chapter(name) { cur = { name: name, steps: [] }; chapters.push(cur); }
    function step(title, list) { var idx = list.map(function (p) { P.push(p); return P.length - 1; }); cur.steps.push({ title: title, pieces: idx }); }

    /* ---- 1: the hangar (it stays on the plot when the plane is outside) ---- */
    chapter('The hangar');
    step('The hangar floor', [box('plate', 4, 0, 8, 16, 1, 8, C_FLOOR), box('plate', 4, 0, 16, 16, 1, 8, C_FLOOR)]);
    step('Marks for the parking place', [box('tile', 4, 1, 8, 2, 1, 1, C_YELp), box('tile', 18, 1, 8, 2, 1, 1, C_YELp), box('tile', 4, 1, 23, 2, 1, 1, C_YELp), box('tile', 18, 1, 23, 2, 1, 1, C_YELp)]);
    step('Stands for the middle and the wheels', [box('brick', 10, 1, 15, 4, 3, 2, C_STAND), box('brick', 10, 1, 10, 4, 3, 1, C_STAND), box('brick', 10, 1, 21, 4, 3, 1, C_STAND)]);
    step('A taller middle stand, and two for the nose', [box('brick', 10, 4, 15, 4, 3, 2, C_STAND), box('brick', 14, 1, 15, 2, 3, 2, C_STAND), box('brick', 18, 1, 15, 1, 3, 2, C_STAND)]);
    step('The hangar arches and the roof strip', [box('arch', 4, 0, 1, 8, 9, 1, C_FLOOR), box('arch', 12, 0, 1, 8, 9, 1, C_FLOOR), box('plate', 4, 9, 1, 8, 1, 2, C_WHITEp), box('plate', 12, 9, 1, 8, 1, 2, C_WHITEp)]);
    step('A workbench and a toolbox', [box('brick', 8, 0, 3, 1, 3, 2, C_WOODp), box('brick', 11, 0, 3, 1, 3, 2, C_WOODp), box('plate', 8, 3, 3, 4, 1, 2, C_WOODp), box('brick', 9, 4, 3, 2, 3, 1, C_REDp)]);
    step('Oil drums, cones and a wind flag', [box('column', 21, 0, 2, 1, 3, 1, C_REDp), box('column', 22, 0, 4, 1, 3, 1, C_REDp), box('cone', 21, 0, 10, 2, 6, 2, C_OR), box('cone', 21, 0, 22, 2, 6, 2, C_OR), pc('flag', 1, 0, 25, [3, 12, 1], 0, C_OR)]);
    var FROM = P.length;

    /* ---- 2: the plane, from the wheels up ---- */
    chapter('The plane');
    step('The nose strut and its two wheels', [box('brick', 14, 4, 15, 2, 3, 2, C_BLK), pc('tyre', 16, 1, 16, [2, 6, 1], 0, C_BLK), pc('tyre', 16, 1, 15, [2, 6, 1], 0, C_BLK)]);
    step('The middle of the wing and the nose plate', [box('plate', 10, 7, 12, 4, 1, 8, C_CREAM), box('plate', 14, 7, 14, 4, 1, 4, C_BLK)]);
    step('The main wheels and their struts', [pc('tyre', 11, 1, 9, [2, 6, 1], 0, C_BLK), pc('tyre', 11, 1, 22, [2, 6, 1], 0, C_BLK), box('brick', 10, 4, 10, 4, 3, 1, C_BLK), box('brick', 10, 4, 21, 4, 3, 1, C_BLK)]);
    step('The wings', [box('plate', 10, 7, 6, 2, 1, 6, C_CREAM), box('plate', 12, 7, 6, 2, 1, 6, C_CREAM), box('plate', 10, 7, 20, 2, 1, 6, C_CREAM), box('plate', 12, 7, 20, 2, 1, 6, C_CREAM)]);
    step('The belly', [box('plate', 6, 8, 14, 12, 1, 2, C_OR), box('plate', 6, 8, 16, 12, 1, 2, C_OR)]);
    step('Stripes and tips for the wings', [box('tile', 10, 8, 11, 4, 1, 2, C_OR), box('tile', 10, 8, 19, 4, 1, 2, C_OR), box('plate', 10, 8, 6, 4, 1, 2, C_OR), box('plate', 10, 8, 24, 4, 1, 2, C_OR)]);
    step('A red and a green light', [box('plate', 13, 9, 6, 1, 1, 1, C_REDp), box('plate', 13, 9, 25, 1, 1, 1, C_GREENp)]);
    step('The wall behind the seat and the tail end', [box('brick', 7, 9, 14, 2, 3, 4, C_OR), pc('slope', 4, 9, 14, [3, 3, 2], 2, C_OR, 1), pc('slope', 4, 9, 16, [3, 3, 2], 2, C_OR, 1)]);
    step('The cockpit sides and the seat', [box('brick', 9, 9, 14, 4, 3, 1, C_OR), box('brick', 9, 9, 17, 4, 3, 1, C_OR), box('brick', 9, 9, 15, 2, 3, 2, C_WOODp)]);
    step('The engine', [box('brick', 13, 9, 14, 4, 3, 2, C_OR), box('brick', 13, 9, 16, 4, 3, 2, C_OR), box('brick', 17, 9, 14, 1, 3, 4, C_STAND)]);
    step('The cream edges and the slope behind the seat', [box('plate', 9, 12, 14, 4, 1, 1, C_CREAM), box('plate', 9, 12, 17, 4, 1, 1, C_CREAM), pc('slope', 7, 12, 14, [2, 3, 2], 2, C_OR), pc('slope', 7, 12, 16, [2, 3, 2], 2, C_OR)]);
    step('The engine cover', [box('brick', 13, 12, 14, 3, 3, 2, C_OR), box('brick', 13, 12, 16, 3, 3, 2, C_OR), pc('slope', 16, 12, 14, [2, 3, 2], 0, C_OR), pc('slope', 16, 12, 16, [2, 3, 2], 0, C_OR)]);
    step('The tail plane', [box('plate', 5, 12, 14, 2, 1, 4, C_OR), box('plate', 3, 12, 12, 2, 1, 8, C_CREAM), box('tile', 3, 13, 12, 2, 1, 2, C_OR), box('tile', 3, 13, 18, 2, 1, 2, C_OR)]);
    step('The tail fin', [box('brick', 3, 13, 15, 2, 3, 2, C_OR), pc('slope', 5, 13, 15, [2, 3, 2], 0, C_OR), pc('roof', 3, 16, 15, [2, 6, 2], 0, C_CREAM)]);
    step('The steering wheel, the windscreen and the propeller', [pc('steer', 13, 15, 15, [1, 3, 2], 0, C_BLK), pc('screen', 14, 15, 14, [1, 6, 4], 0, C_BLK), pc('prop', 18, 4, 15, [1, 15, 2], 0, C_BLK)]);
    if (opt.stage) return { P: P, chapters: chapters };

    var maxy = 0; P.forEach(function (p) { maxy = Math.max(maxy, p.y + p.sy); });
    var nSteps = 0; chapters.forEach(function (ch) { nSteps += ch.steps.length; });
    var wheels = []; P.forEach(function (p, n) { if (p.k === 'tyre') wheels.push({ i: n, x: p.x + p.sx / 2, y: p.y + p.sy / 2, z: p.z + p.sz / 2, front: p.x >= 15 }); });
    // what of the plane is in the way of somebody on foot (set studs: x0, x1, z0, z1): the body, the wing (2 studs above the ground), the tail plane
    var rects = [[3, 19, 14, 18], [10, 14, 6, 26], [3, 5, 12, 20]], outline = [];
    rects.forEach(function (r) { [[r[0], r[2]], [r[1], r[2]], [r[0], r[3]], [r[1], r[3]]].forEach(function (q) { outline.push(q); }); });
    return {
      id: 'plane', name: 'Little plane',
      blurb: 'A small orange propeller plane with long cream wings and an open cockpit: build it in the hangar, then fly it from country to country.',
      size: { x: 16, z: 20, h: Math.ceil(maxy / 3) },
      pieces: P, chapters: chapters, origin: { x: 3, y: 0, z: 6 },
      gate: { x0: 10, x1: 13, z0: 27, z1: 27, side: 'south', spawnX: 12, spawnZ: 30, spawnY: 0, spawnYaw: 0 },
      stepCount: nSteps,
      plate: { w: 24, d: 28 }, icon: 'prop', difficulty: 1,
      /* version 17: a vehicle (type 'plane'). As the car: when the set is finished, the pieces from `from` on are the plane and stand on the apron
         of the map's runway (map.air.park). centre: the plan point it turns about; ground: the layer the wheels stand on; seat, eye: as the car's;
         rects: its plan for the walker; radius: the circle round the centre that holds the whole plane at every heading (its body for the collision);
         mid: the height (studs over the wheels' feet) it banks about; span: half its wings.
         Flying (planeStep; studs, seconds, radians): min..speed in the air, takeoff: the speed at which the climb key lifts it, accel / coast /
         brake on the ground, taxi: the most it does off the runway, back: reversing, rmin: its tightest turn on the ground, turn: in the air,
         climb: up and down, ceiling: how high its wheels get, safe: how low they get away from a runway, clear: over trees, posts and roofs. */
      vehicle: { type: 'plane', from: FROM, centre: { x: 11.5, z: 16 }, ground: 1, bottom: 1, length: 16, width: 20,
        seat: { x: 9.9, y: 12, z: 16 }, eye: 19.8, wheel: { x: 13.3, y: 16, z: 16 }, outline: outline, rects: rects, wheels: wheels, prop: { x: 18.5, y: 11.5, z: 16 },
        radius: 10.4, span: 10, mid: 2.7,
        speed: 34, min: 12, takeoff: 16, accel: 7, coast: 4, brake: 14, taxi: 8, back: 4, rmin: 5, turn: 1.05, climb: 8, ceiling: 60, safe: 5, clear: 4.5 }
    };
  }

  var BUILDINGS = [makeGatehouse(), makeCastle(), makeKizKulesi(), makeGalata(), makeBelem(), makeWindmill(), makePisa(), makeBoat(), makeCar(), makeBigben(), makePlane()];
  function buildingById(id) { for (var i = 0; i < BUILDINGS.length; i++) if (BUILDINGS[i].id === id) return BUILDINGS[i]; return null; }
  function stepList(b) { var out = []; (b && b.chapters || []).forEach(function (ch) { ch.steps.forEach(function (s) { out.push(s); }); }); return out; }

  /* ---------------- the guide ---------------- */
  // match expected pieces against placed ones (samePiece; the same colour first)
  // The booklet cannot show where on the big plate the first plate goes, so a player may build the whole set a few studs off the middle.
  // Everything after the first plate is placed against what is built, so the whole building is then shifted by the same amount.
  // Find that shift (the one most placed pieces agree with; ties go to no shift, then the smallest) and match against the shifted booklet.
  var _shiftMemo = { b: null, sig: '', d: null };
  function shapeKey(p) { var d = KINDS[p.k]; return p.k + ':' + p.y + ':' + p.sx + ',' + p.sy + ',' + p.sz + ':' + (d && d.rot === 4 && !d.looseTurn ? (p.r & 3) : 0) + ':' + (d && d.flip && p.u === 1 ? 1 : 0); }
  function buildShift(building, pieces) {
    var list = Array.isArray(pieces) ? pieces : [], sig = list.length + '|', i;
    for (i = 0; i < list.length; i++) { var q = list[i]; if (q) sig += (q.x | 0) + ',' + (q.y | 0) + ',' + (q.z | 0) + ';'; }
    if (_shiftMemo.b === building && _shiftMemo.sig === sig) return _shiftMemo.d;
    var groups = {}, votes = {}, best = [0, 0], bestN = 0;
    building.pieces.forEach(function (e) { var k = shapeKey(e); (groups[k] = groups[k] || []).push(e); });
    list.forEach(function (p) {
      if (!validPiece(p)) return;
      var g = groups[shapeKey(p)]; if (!g) return;
      for (var j = 0; j < g.length; j++) { var k = (p.x - g[j].x) + ',' + (p.z - g[j].z); votes[k] = (votes[k] || 0) + 1; }
    });
    bestN = votes['0,0'] || 0;
    Object.keys(votes).forEach(function (k) {
      var n = votes[k], d = k.split(',').map(Number);
      if (n > bestN || (n === bestN && n > 0 && Math.abs(d[0]) + Math.abs(d[1]) < Math.abs(best[0]) + Math.abs(best[1]))) { bestN = n; best = d; }
    });
    _shiftMemo = { b: building, sig: sig, d: best };
    return best;
  }
  function shifted(e, d) { if (!d[0] && !d[1]) return e; var o = {}; for (var k in e) o[k] = e[k]; o.x += d[0]; o.z += d[1]; return o; }
  function matchAll(building, pieces) {
    var exp = building.pieces, byKey = {}, res = new Array(exp.length), usedPlaced = {}, d = buildShift(building, pieces);
    (Array.isArray(pieces) ? pieces : []).forEach(function (p, i) {
      if (!validPiece(p)) return; var k = keyOf(p); (byKey[k] = byKey[k] || []).push(i);
    });
    // exact colour first, then any colour
    for (var pass = 0; pass < 2; pass++) for (var e = 0; e < exp.length; e++) {
      if (res[e]) continue;
      var list = byKey[keyOf(shifted(exp[e], d))]; if (!list) continue;
      for (var t = 0; t < list.length; t++) {
        var pi = list[t]; if (usedPlaced[pi]) continue;
        var same = (pieces[pi].c | 0) === exp[e].c;
        if (pass === 0 && !same) continue;
        res[e] = { placed: pi, same: same }; usedPlaced[pi] = 1; break;
      }
    }
    /* version 18: a piece that stands alone on the base plate (a traffic cone beside the car) touches nothing the player could count from, and
       the rest of the set may sit a few studs off the middle, so its exact stud cannot be known. Such a booklet piece is also matched by a
       placed piece of the same shape and height within LOOSE studs of its place (shifted or not), the nearest first, the same colour first. */
    var lone = lonePieces(building), LOOSE = 3;
    if (lone.length) for (pass = 0; pass < 2; pass++) for (var li = 0; li < lone.length; li++) {
      e = lone[li]; if (res[e]) continue;
      var want = exp[e], sk = shapeKey(want), bestI = -1, bestD = 1e9;
      for (var pj = 0; pj < (pieces ? pieces.length : 0); pj++) {
        var q = pieces[pj]; if (usedPlaced[pj] || !validPiece(q) || shapeKey(q) !== sk) continue;
        if (pass === 0 && (q.c | 0) !== want.c) continue;
        var d1 = Math.max(Math.abs(q.x - want.x), Math.abs(q.z - want.z)), d2 = Math.max(Math.abs(q.x - want.x - d[0]), Math.abs(q.z - want.z - d[1])), dd = Math.min(d1, d2);
        if (dd <= LOOSE && dd < bestD) { bestD = dd; bestI = pj; }
      }
      if (bestI >= 0) { res[e] = { placed: bestI, same: (pieces[bestI].c | 0) === want.c }; usedPlaced[bestI] = 1; }
    }
    return { res: res, used: usedPlaced, shift: d };
  }
  // booklet pieces that stand on the base plate and touch no other booklet piece (not even at a corner), per building, found once
  function lonePieces(building) {
    if (building._lone) return building._lone;
    var exp = building.pieces, out = [];
    for (var i = 0; i < exp.length; i++) {
      var a = exp[i]; if (a.y !== 0) continue;
      var alone = true;
      for (var j = 0; j < exp.length && alone; j++) {
        if (j === i) continue; var c = exp[j];
        if (c.x < a.x + a.sx + 1 && c.x + c.sx > a.x - 1 && c.z < a.z + a.sz + 1 && c.z + c.sz > a.z - 1 && c.y < a.y + a.sy + 1 && c.y + c.sy > a.y - 1) alone = false;
      }
      if (alone) out.push(i);
    }
    try { Object.defineProperty(building, '_lone', { value: out, enumerable: false }); } catch (er) { building._lone = out; }
    return out;
  }
  function stepStatus(building, stepIndex, pieces) {
    var steps = stepList(building), st = steps[stepIndex | 0];
    var out = { done: [], colour: [], missing: [], wrong: [], total: 0, ok: false };
    if (!st) return out;
    var m = matchAll(building, pieces), cellsMissing = {};
    out.total = st.pieces.length;
    st.pieces.forEach(function (ei, i) {
      var r = m.res[ei];
      if (r && r.same) out.done.push(i);
      else if (r) out.colour.push({ i: i, placed: r.placed });
      else { out.missing.push(i); cellsOf(shifted(building.pieces[ei], m.shift), []).forEach(function (c) { cellsMissing[c] = 1; }); }
    });
    if (out.missing.length && Array.isArray(pieces)) {
      pieces.forEach(function (p, pi) {
        if (!validPiece(p) || m.used[pi]) return;
        var cs = cellsOf(p, []);
        for (var t = 0; t < cs.length; t++) if (cellsMissing[cs[t]]) { out.wrong.push(pi); break; }
      });
    }
    out.ok = out.done.length === out.total;
    return out;
  }
  /* what differs from the booklet: { missing: [index into building.pieces], extra: [index into pieces] } ; a brick in the wrong place or turned
     differently shows up once in each list */
  function differences(building, pieces) {
    var out = { missing: [], extra: [] };
    if (!building || !Array.isArray(building.pieces)) return out;
    var m = matchAll(building, pieces);
    for (var e = 0; e < building.pieces.length; e++) if (!m.res[e]) out.missing.push(e);
    (Array.isArray(pieces) ? pieces : []).forEach(function (p, i) { if (validPiece(p) && !m.used[i]) out.extra.push(i); });
    return out;
  }
  /* version 8: which of the player's pieces turn in walk mode, and round what. A building with `spin` names the line through its hub
     (x, z in studs, y in layers, toward +Z). Only placed pieces of a spin kind that are where the booklet puts them (any colour, the
     whole build shifted as matchAll finds it) turn, and only when the hub (the booklet's spin piece of the smallest box) is one of them
     and at least one sail is. -> { x, y, z, axis, idx: [indices into pieces] } or null */
  function spinPieces(building, pieces) {
    if (!building || !building.spin || !Array.isArray(pieces) || !pieces.length) return null;
    var exp = building.pieces.filter(function (e) { return KINDS[e.k] && KINDS[e.k].spin; });
    if (!exp.length) return null;
    var hub = exp.reduce(function (a, e) { return e.sx * e.sy * e.sz < a.sx * a.sy * a.sz ? e : a; }, exp[0]);
    var d = buildShift(building, pieces), want = {}, hubKey = keyOf(shifted(hub, d)), idx = [], gotHub = false, sails = 0;
    exp.forEach(function (e) { want[keyOf(shifted(e, d))] = 1; });
    pieces.forEach(function (p, i) {
      if (!validPiece(p) || !KINDS[p.k].spin) return;
      var k = keyOf(p); if (!want[k]) return;
      idx.push(i); if (k === hubKey) gotHub = true; else sails++;
    });
    if (!gotHub || !sails) return null;
    var s = building.spin;
    return { x: s.x + d[0], y: s.y, z: s.z + d[1], axis: s.axis || 'z', idx: idx };
  }
  /* version 13: the dials that show the time in the city and in walk mode. A building with `clock` names the axis its dials face away from
     (x, z in studs), the kind of its dials and the size of the hands. Only placed dials that are where the booklet puts them (the whole
     build shifted as buildShift finds it) get hands. -> [{ i (index into pieces), x, y (layers), z: the dial's centre, nx, nz: the way its
     outer face looks, half: from the centre to that face (studs) }] */
  function clockDials(building, pieces) {
    var ck = building && building.clock; if (!ck || !Array.isArray(pieces) || !pieces.length) return [];
    if (!pieces.some(function (p) { return p && p.k === ck.kind; })) return [];
    var d = buildShift(building, pieces), want = {}, out = [];
    building.pieces.forEach(function (e) { if (e.k === ck.kind) want[keyOf(shifted(e, d))] = 1; });
    pieces.forEach(function (p, i) {
      if (!validPiece(p) || p.k !== ck.kind || !want[keyOf(p)]) return;
      var x = p.x + p.sx / 2, z = p.z + p.sz / 2, alongX = p.sx > p.sz;   // a dial that runs along x looks to +z or -z
      out.push({ i: i, x: x, y: p.y + p.sy / 2, z: z, nx: alongX ? 0 : (x > ck.x + d[0] ? 1 : -1), nz: alongX ? (z > ck.z + d[1] ? 1 : -1) : 0, half: (alongX ? p.sz : p.sx) / 2 });
    });
    return out;
  }
  // how far the hands have turned from twelve o'clock, in radians, clockwise as seen from in front of the dial
  function clockAngles(h, m, s) {
    s = s || 0; m = m || 0;
    return { hour: ((((h % 12) + 12) % 12) + m / 60) / 12 * 2 * Math.PI, minute: ((m + s / 60) / 60) * 2 * Math.PI };
  }
  function progress(building, pieces) {
    var steps = stepList(building), m = matchAll(building, pieces), done = 0, colour = 0, total = building.pieces.length;
    m.res.forEach(function (r) { if (r) { if (r.same) done++; else colour++; } });
    var perStep = steps.map(function (s) {
      var d = 0; s.pieces.forEach(function (ei) { if (m.res[ei] && m.res[ei].same) d++; });
      return { done: d, total: s.pieces.length };
    });
    var first = -1; for (var i = 0; i < perStep.length; i++) if (perStep[i].done < perStep[i].total) { first = i; break; }
    var nPlaced = 0; (Array.isArray(pieces) ? pieces : []).forEach(function (p) { if (validPiece(p)) nPlaced++; });
    return { placed: done + colour, total: total, match: total ? (done + 0.5 * colour) / total : 0, perStep: perStep, firstOpenStep: first,
      done: done, colour: colour, extra: nPlaced - done - colour };
  }

  /* ---------------- walking ---------------- */
  // a good place to start walking: on the ground, 4 studs in front of the gate, facing it.
  // x, z = the figure's centre in cells; y = feet height in layers (0 = on the ground); yaw in radians about +Y, 0 = looking toward -Z
  // (three.js convention: forward = (-sin yaw, 0, -cos yaw)).
  function spawn(building) {
    var b = building && building.gate ? building : BUILDINGS[0], g = b.gate;
    return { x: g.spawnX != null ? g.spawnX : (g.x0 + g.x1 + 1) / 2, y: g.spawnY || 0, z: g.spawnZ != null ? g.spawnZ : g.z1 + 6.5, yaw: g.spawnYaw || 0 };
  }

  /* ---------------- the brick box (version 2) ---------------- */
  // one key per distinct part: kind + canonical (r=0) size + colour; independent of position, r and u
  function partKey(p) {
    if (!p || !KINDS.hasOwnProperty(p.k)) return '';
    var d = KINDS[p.k], b = baseSize(p.k, normR(d, p.r), p.sx, p.sy, p.sz);
    var c = d.colorable ? clamp(Math.floor(num(p.c, 0)), 0, COLORS.length - 1) : 0;
    return p.k + ':' + b[0] + 'x' + b[1] + 'x' + b[2] + ':' + c;
  }
  var invCache = {};
  // [{ key, k, sx, sy, sz (r=0), c, count }] sorted like a parts tray: group, kind, size (width, length, height), colour
  function inventory(building) {
    if (!building || !Array.isArray(building.pieces)) return [];
    if (invCache[building.id] && invCache[building.id].src === building.pieces) return invCache[building.id].list.map(function (e) { var o = {}; for (var k in e) o[k] = e[k]; return o; });
    var by = {}, list = [];
    building.pieces.forEach(function (p) {
      var key = partKey(p); if (!key) return;
      var e = by[key];
      if (!e) {
        var d = KINDS[p.k], b = baseSize(p.k, normR(d, p.r), p.sx, p.sy, p.sz);
        e = by[key] = { key: key, k: p.k, sx: b[0], sy: b[1], sz: b[2], c: d.colorable ? p.c | 0 : 0, count: 0 };
        list.push(e);
      }
      e.count++;
    });
    function rank(e) {
      var d = KINDS[e.k];
      return [GROUPS.indexOf(d.group), KIND_ORDER.indexOf(e.k), Math.min(e.sx, e.sz), Math.max(e.sx, e.sz), e.sy, e.c];
    }
    list.sort(function (a, b) { var ra = rank(a), rb = rank(b); for (var i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] - rb[i]; return 0; });
    invCache[building.id] = { src: building.pieces, list: list };
    return inventory(building);
  }
  // { key: count left } = what the box holds minus the player's placed pieces of that part (may go below 0 for pieces from an old save)
  function remaining(building, pieces) {
    var out = {};
    inventory(building).forEach(function (e) { out[e.key] = e.count; });
    (Array.isArray(pieces) ? pieces : []).forEach(function (p) { var k = partKey(p); if (out.hasOwnProperty(k)) out[k]--; });
    return out;
  }

  /* ---------------- state (version 2) ----------------
     { v:2, current, sets:{ [id]: { step, page, pieces, cam, done } }, seenStart, sound, gfx, day, city: map id, vehicles }
     A version 1 state (top-level building, step, pieces, cam) is moved into sets[its building] with every brick. */
  function emptySet() { return { step: 0, page: 0, pieces: [], cam: null, done: false }; }
  function defaultState() {
    var sets = {}; BUILDINGS.forEach(function (b) { sets[b.id] = emptySet(); });
    return { v: 2, current: 'gatehouse', sets: sets, seenStart: false, sound: true, gfx: 'auto', day: true, city: 'home', vehicles: defaultVehicles() };
  }
  function cleanPieces(arr) {
    var out = []; if (!Array.isArray(arr)) return out;
    var occ = new Int16Array(NC).fill(-1), cb = [];
    for (var i = 0; i < arr.length && out.length < 4000; i++) {
      var p = arr[i]; if (!validPiece(p)) continue;
      var q = normPiece(p), clash = false, t;
      cb.length = 0; cellsOf(q, cb);
      for (t = 0; t < cb.length; t++) if (occ[cb[t]] >= 0) { clash = true; break; }
      if (clash) continue;
      for (t = 0; t < cb.length; t++) occ[cb[t]] = out.length;
      out.push(q);
    }
    return out;
  }
  function plain(v, limit) {
    try { var s = JSON.stringify(v); if (typeof s === 'string' && s.length <= limit) return JSON.parse(s); } catch (e) { /* dropped */ }
    return undefined;
  }
  // fields other modules may add: kept when small, plain and JSON-safe
  function extras(src, dst, known, limit) {
    Object.keys(src).forEach(function (k) {
      if (known[k] || dst.hasOwnProperty(k) || k.length > 40 || k === '__proto__') return;
      var val = src[k], t = typeof val;
      if (t === 'string') dst[k] = val.slice(0, 200);
      else if (t === 'boolean' || (t === 'number' && isFinite(val))) dst[k] = val;
      else if (val && t === 'object') { var pv = plain(val, limit); if (pv !== undefined) dst[k] = pv; }
    });
  }
  function cleanCam(c) { var v = c && typeof c === 'object' && !Array.isArray(c) ? plain(c, 2000) : undefined; return v && typeof v === 'object' ? v : null; }
  var SET_KNOWN = { step: 1, page: 1, pieces: 1, cam: 1, done: 1 };
  function cleanSet(q, b) {
    var o = emptySet(); if (!q || typeof q !== 'object' || Array.isArray(q)) return o;
    o.pieces = cleanPieces(q.pieces);
    o.step = clamp(Math.floor(num(q.step, 0)), 0, b ? Math.max(0, stepList(b).length - 1) : 100000);
    o.page = clamp(Math.floor(num(q.page, 0)), 0, 100000);
    o.cam = cleanCam(q.cam);
    o.done = q.done === true;
    extras(q, o, SET_KNOWN, 2000);
    return o;
  }
  /* version 15: state.city is the id of the selected map (before, it was the last walking position { x, y, z, yaw }: dropped, a walk starts at
     the map's spawn). Version 15 also had state.left (the vehicle the player left Home Town in); version 16 reads it once (moveLeft) and drops it. */
  function cleanCity(c) { return typeof c === 'string' && cityById(c) ? c : 'home'; }
  /* version 10: where each vehicle is: { [building id]: { city, x, z, yaw, dock (a landing id or null), aboard } } (studs, walk.js yaw).
     An old save gets every vehicle at its home landing (the boat at the boatyard's pier). Version 16: city, the one map it is in (x, z and
     dock are that map's); a save from before has none: Home Town. */
  function homeOf(b) {
    var L = null; (CITY.landings || []).forEach(function (l) { if (!L && l.plot && plotOfSet(b.id) && l.plot === plotOfSet(b.id).id) L = l; });
    return L;
  }
  function plotOfSet(id) { for (var i = 0; i < CITY.plots.length; i++) if (CITY.plots[i].set === id) return CITY.plots[i]; return null; }
  function vehicleHome(b) {
    if (b.vehicle && b.vehicle.type === 'plane') return vehicleRest(b, CITY);   // version 17: on the apron of Home Town's runway
    if (b.vehicle && b.vehicle.type === 'car') {   // version 11: a car's home is its parking place on its plot's driveway
      var pl = plotOfSet(b.id), P = null; (CITY.parking || []).forEach(function (q) { if (!P && pl && q.plot === pl.id) P = q; });
      return P ? { city: 'home', x: P.x, z: P.z, yaw: P.yaw, dock: null, aboard: false } : { city: 'home', x: 0, z: 0, yaw: 0, dock: null, aboard: false };
    }
    var L = homeOf(b); return L ? { city: 'home', x: L.berth.x, z: L.berth.z, yaw: L.berth.yaw, dock: L.id, aboard: false } : { city: 'home', x: 0, z: 0, yaw: 0, dock: null, aboard: false };
  }
  // version 15: may a car stand here at all? No part of it off the map, in the sea or on a plot (the causeway to Kiz Kulesi is sea in Home Town)
  function carPlace(v, pose, city) {
    var CITY = cityArg(city);
    return v.outline.every(function (o) {
      var q = vehiclePoint(v, pose, o[0], o[1]);
      function inside(r) { return q[0] >= r.x && q[0] < r.x + r.w && q[1] >= r.z && q[1] < r.z + r.d; }
      return q[0] >= 0 && q[1] >= 0 && q[0] < CITY.size.w && q[1] < CITY.size.d && !CITY.water.some(inside) && !CITY.plots.some(inside);
    });
  }
  function defaultVehicles() { var o = {}; BUILDINGS.forEach(function (b) { if (b.vehicle) o[b.id] = vehicleHome(b); }); return o; }
  /* version 16: the place where a vehicle rests in a map when nobody is in it: a boat at the landing nearest to (x, z), a car just inside the
     gate. -> { city, x, z, yaw, dock, aboard: false } or null (a boat where there is no water). */
  function vehicleRest(b, city, x, z) {
    var c = cityArg(city), best = null;
    if (b.vehicle.type === 'plane') { var A = c.air.park; return { city: c.id, x: A.x, z: A.z, yaw: A.yaw, dock: null, aboard: false }; }   // version 17: the map's apron
    if (b.vehicle.type === 'car') { var k = c.exits && c.exits.car && c.exits.car.back; return k ? { city: c.id, x: k.x, z: k.z, yaw: k.yaw, dock: null, aboard: false } : null; }
    if (c.sea) c.landings.forEach(function (L) { if (!L.berth) return; var d = Math.hypot(L.berth.x - x, L.berth.z - z); if (!best || d < best.d) best = { L: L, d: d }; });
    return best ? { city: c.id, x: best.L.berth.x, z: best.L.berth.z, yaw: best.L.berth.yaw, dock: best.L.id, aboard: false } : null;
  }
  function cleanVehicles(v) {
    var o = defaultVehicles();
    if (!v || typeof v !== 'object' || Array.isArray(v)) return o;
    Object.keys(o).forEach(function (id) {
      var q = v[id]; if (!q || typeof q !== 'object') return;
      var c = cityById(cleanCity(q.city)), x = num(q.x, NaN), z = num(q.z, NaN), yaw = num(q.yaw, NaN), sea = c.sea, b = buildingById(id), car = b && b.vehicle.type !== 'boat';
      if (!isFinite(x) || !isFinite(z) || !isFinite(yaw)) return;
      if (b.vehicle.type === 'plane') { if (!planeGroundFree(c, x, z)) return; }   // version 17: it stands where it can roll (walk.js checks again with the sets)
      else if (car) { if (!carPlace(b.vehicle, { x: x, z: z, yaw: yaw }, c)) return; }   // version 11: a car stays in the city (walk.js checks the ground again, with the trees)
      else if (!sea || x < sea.x || z < sea.z || x > sea.x + sea.w || z > sea.z + sea.d) return;
      var dock = typeof q.dock === 'string' && (c.landings || []).some(function (l) { return l.id === q.dock; }) ? q.dock : null;
      if (!car && !dock && q.aboard !== true) return;   // version 15: moored at a landing that is not in its map: back to its pier in Home Town
      o[id] = { city: c.id, x: x, z: z, yaw: yaw % (2 * Math.PI), dock: car ? null : dock, aboard: q.aboard === true };
    });
    return o;
  }
  /* version 16, once per old save: a version 15 save with the player in a country and `left` 'car' or 'boat': that vehicle is in that country
     (the car just inside its gate; the boat at the landing nearest to the place where boats arrive, so it can be reached on foot). */
  function moveLeft(s, o) {
    var c = cityById(o.city); if (o.city === 'home' || (s.left !== 'car' && s.left !== 'boat')) return;
    BUILDINGS.forEach(function (b) {
      if (!b.vehicle || b.vehicle.type !== s.left || !finished(b, o.sets[b.id].pieces)) return;
      var q = s.vehicles && s.vehicles[b.id]; if (q && typeof q.city === 'string') return;   // a version 16 save knows where it is
      var ex = c.exits && c.exits[s.left], r = ex && vehicleRest(b, c, ex.back.x, ex.back.z); if (r) o.vehicles[b.id] = r;
    });
  }
  // a vehicle whose set is not finished is on its plot in Home Town (its place abroad is forgotten)
  function homeUnfinished(state) {
    if (!state || !state.vehicles) return;
    BUILDINGS.forEach(function (b) { var q = b.vehicle && state.vehicles[b.id]; if (q && (q.city || 'home') !== 'home' && !finished(b, setPieces(state, b.id))) state.vehicles[b.id] = vehicleHome(b); });
  }
  var KNOWN = { v: 1, current: 1, sets: 1, seenStart: 1, sound: 1, gfx: 1, day: 1, city: 1, building: 1, step: 1, pieces: 1, cam: 1, page: 1, lang: 1, vehicles: 1, left: 1 };
  function validId(id) { return typeof id === 'string' && id.length > 0 && id.length <= 40 && /^[A-Za-z0-9_-]+$/.test(id); }
  function sanitize(s) {
    var d = defaultState();
    if (!s || typeof s !== 'object' || Array.isArray(s)) return d;
    var o = { v: 2 };
    var hasSets = s.sets && typeof s.sets === 'object' && !Array.isArray(s.sets);
    o.current = validId(s.current) && buildingById(s.current) ? s.current : validId(s.building) && buildingById(s.building) ? s.building : 'gatehouse';
    o.sets = {};
    if (hasSets) Object.keys(s.sets).forEach(function (id) { if (validId(id)) o.sets[id] = cleanSet(s.sets[id], buildingById(id)); });
    // version 1: the top-level bricks, step and camera belong to s.building (the gatehouse); never lose a brick
    if (Array.isArray(s.pieces) && s.pieces.length) {
      var id = validId(s.building) && buildingById(s.building) ? s.building : 'gatehouse', b = buildingById(id);
      if (!o.sets[id] || !o.sets[id].pieces.length) {
        var m = cleanSet({ step: s.step, page: s.page, pieces: s.pieces, cam: s.cam }, b);
        var pr = progress(b, m.pieces); m.done = pr.total > 0 && pr.done === pr.total;
        o.sets[id] = m;
      }
    }
    BUILDINGS.forEach(function (b) { if (!o.sets[b.id]) o.sets[b.id] = emptySet(); });
    o.seenStart = typeof s.seenStart === 'boolean' ? s.seenStart : false;
    o.sound = typeof s.sound === 'boolean' ? s.sound : true;
    o.gfx = s.gfx === 'low' || s.gfx === 'high' ? s.gfx : 'auto';
    o.day = typeof s.day === 'boolean' ? s.day : true;
    o.city = cleanCity(s.city);
    if (s.lang === 'tr' || s.lang === 'en') o.lang = s.lang;   // version 6: the player's language (absent: the game follows the browser)
    o.vehicles = cleanVehicles(s.vehicles);   // version 10: where each vehicle is (an old save: at its home landing)
    moveLeft(s, o); homeUnfinished(o);   // version 16
    extras(s, o, KNOWN, 8000);
    return o;
  }
  // that set's sub-state, created (empty) when missing; the same object stays in state.sets
  function setState(state, id) {
    if (!state || typeof state !== 'object' || !validId(id)) return null;
    if (!state.sets || typeof state.sets !== 'object' || Array.isArray(state.sets)) state.sets = {};
    var q = state.sets[id];
    if (!q || typeof q !== 'object' || Array.isArray(q)) q = state.sets[id] = emptySet();
    if (!Array.isArray(q.pieces)) q.pieces = [];
    if (typeof q.step !== 'number' || !isFinite(q.step)) q.step = 0;
    if (typeof q.page !== 'number' || !isFinite(q.page)) q.page = 0;
    if (q.cam === undefined) q.cam = null;
    if (typeof q.done !== 'boolean') q.done = false;
    return q;
  }

  /* ---------------- the city (version 3) ----------------
     Version 15: this one big map is no longer walked. It is kept as the source of Home Town (below: the same streets, sea and plots, less
     what moved to the country maps) and as the map from which render.js places Home Town's trees and lamp posts, so that they stay
     where they were. The six maps are CITIES, further down.
     City studs: x east, z south, 320 x 232. A main street runs west to east (z 124..131) with three plots north of it; a cross street at the east
     end leads to a south street (z 204..211) with two more plots north of it, the second on a hill (6 layers up). East of x = 248 is the sea,
     with Kiz Kulesi's islet (x 264..311, z 76..123) joined to the main street by a causeway (the street's last 44 studs, over the water).
     Every plot's gate faces +Z (south) toward its street; plot.gate = { x, z } is where its short path meets the plot edge (city studs). */
  var TOWN14 = (function () {
    function plot(id, set, name, x, z, w, d, gx, extra) {
      var p = { id: id, set: set, name: name, x: x, z: z, w: w, d: d, yaw: 0, y: 0, gate: { x: x + gx, z: z + d } };
      for (var k in extra) p[k] = extra[k];
      return p;
    }
    var plots = [
      plot('gatehouse', 'gatehouse', 'Castle gatehouse', 8, 72, 48, 48, 21),
      plot('castle', 'castle', 'Small castle', 64, 48, 72, 72, 36),
      plot('plot3', 'galata', 'Galata Kulesi', 152, 80, 40, 40, 20),   // version 5: Galata Kulesi on a 40 x 40 plate in the middle of the old 56 x 56 plot
      plot('plot4', 'windmill', 'Kinderdijk windmill', 8, 148, 48, 48, 24),   // version 8: the Kinderdijk windmill on the 48 x 48 plate
      plot('fortress', null, 'Fortress hill (coming later)', 72, 140, 80, 56, 40, { y: 6, high: true }),
      plot('kizkulesi', 'kizkulesi', 'Kız Kulesi', 268, 80, 40, 40, 14, { water: true }),
      // version 7: Belém Tower on a 40 x 32 plate in the sea south of the causeway; its door faces west, toward the shore
      plot('belem', 'belem', 'Belém Tower', 264, 160, 40, 32, 0, { water: true, gate: { x: 264, z: 178, side: 'west' }, added: 7, was: 'water' }),
      // version 9: the Leaning Tower of Pisa on open grass south of the main street, east of the fortress hill; its path runs south to the south street
      plot('pisa', 'pisa', 'Leaning Tower of Pisa', 172, 164, 32, 32, 16, { added: 9, was: 'grass' }),
      // version 10: the boatyard on the shore between the causeway and Belém Tower's path; its gate faces west, toward the cross street
      plot('boatyard', 'boat', 'Boatyard', 224, 136, 24, 24, 0, { gate: { x: 224, z: 140, side: 'west' }, added: 10, was: 'grass' }),
      // version 11: the garage on the grass north of the main street, between Galata Kulesi's plot and the shore; its driveway runs south to the street
      plot('garage', 'car', 'Garage', 196, 88, 18, 20, 8, { added: 11, was: 'grass' }),
      // version 13: Big Ben on the grass north of the main street, between the garage and the shore; its path runs south to the street
      plot('bigben', 'bigben', 'Big Ben', 216, 92, 16, 20, 8, { added: 13, was: 'grass' })
    ];
    var road = [
      { x: 0, z: 124, w: 248, d: 8 },                                     // main street (from the city entrance at the west edge)
      { x: 248, z: 124, w: 44, d: 8 },                                    // causeway over the sea to the islet
      { x: 208, z: 132, w: 8, d: 80 },                                    // cross street
      { x: 0, z: 204, w: 216, d: 8 }                                      // south street
    ];
    plots.forEach(function (p) {   // a 6-stud path from each plot's gate to its street
      if (p.gate.side === 'west' || p.added === 9 || p.added === 11 || p.added === 13) return;
      var zs = p.z + p.d, ze = p.id === 'plot4' || p.id === 'fortress' ? 204 : 124;
      road.push({ x: p.gate.x - 3, z: zs, w: 6, d: ze - zs, plot: p.id });
    });
    // version 7: from the cross street east to the shore (a path), then a footbridge over the sea to Belém Tower's plate
    // (added / was: what these cells were before version 7; render.js uses it to keep the city's trees and shore rocks where they were)
    road.push({ x: 216, z: 175, w: 32, d: 6, plot: 'belem', added: 7, was: 'grass' });
    road.push({ x: 248, z: 176, w: 16, d: 4, plot: 'belem', bridge: true, added: 7, was: 'water' });
    // version 9: the path from the Pisa plot south to the south street (added after the older rects so they keep their places)
    road.push({ x: 186, z: 196, w: 4, d: 8, plot: 'pisa', added: 9, was: 'grass' });
    // version 10: the boatyard's path from the cross street, and its pier: a wooden landing stage on posts reaching east into the sea
    road.push({ x: 216, z: 138, w: 8, d: 4, plot: 'boatyard', added: 10, was: 'grass' });
    road.push({ x: 248, z: 138, w: 20, d: 4, plot: 'boatyard', pier: true, added: 10, was: 'water' });
    // version 11: the garage's driveway, 8 studs wide, from its gate south to the main street (the car parks on it)
    road.push({ x: 200, z: 108, w: 8, d: 16, plot: 'garage', drive: true, added: 11, was: 'grass' });
    // version 13: Big Ben's path, 4 studs wide, from its gate south to the main street
    road.push({ x: 222, z: 112, w: 4, d: 12, plot: 'bigben', added: 13, was: 'grass' });
    return {
      size: { w: 320, d: 232 },
      road: road,
      plots: plots,
      spawn: { x: 32, y: 0, z: 128, yaw: 0 },                              // on the main street in front of the gatehouse, facing it (north)
      // the sea south of the causeway (version 7: around Belém Tower's rock and its footbridge)
      water: [{ x: 248, z: 0, w: 72, d: 76 }, { x: 248, z: 76, w: 16, d: 48 }, { x: 312, z: 76, w: 8, d: 48 },
        { x: 292, z: 124, w: 28, d: 8 }, { x: 248, z: 132, w: 72, d: 6, was: { x: 248, z: 132, w: 72, d: 26 } }, { x: 248, z: 158, w: 14, d: 18 }, { x: 248, z: 180, w: 14, d: 14 },
        { x: 306, z: 158, w: 14, d: 36 }, { x: 248, z: 194, w: 72, d: 38 },
        // version 10: the rest of the sea that the pier now crosses (east of it and south of it; the rect above was z 132..157 before)
        { x: 268, z: 138, w: 52, d: 4, added: 10 }, { x: 248, z: 142, w: 72, d: 16, added: 10 }],
      // raised ground (solid from layer 0 to y-1): the fortress hill and two steps up its path from the south street
      hills: [{ x: 68, z: 136, w: 88, d: 62, y: 6 }, { x: 109, z: 198, w: 6, d: 3, y: 4 }, { x: 109, z: 201, w: 6, d: 3, y: 2 }],
      islet: { x: 264, z: 76, w: 48, d: 48 },
      islets: [{ x: 264, z: 76, w: 48, d: 48 }, { x: 262, z: 158, w: 44, d: 36, added: 7, was: 'water' }],   // version 7: Kiz Kulesi's islet and Belém Tower's rock
      waterWall: 24,         // water cells are solid from layer 0 up to this layer: an invisible shore wall the figure cannot pass
      /* version 10: where a boat sails. The sea of CITY.water, and east of the city's edge (x >= size.w) the open sea, which goes on to
         x 352 (the edge was only 8 studs from Kiz Kulesi's islet, too narrow for a boat 8 studs wide). A boat stays inside this rect;
         its north, east and south edges are soft (the boat slows and turns back), its west is the shore. */
      sea: { x: 248, z: 0, w: 104, d: 232 },
      /* landing places: the boatyard's pier, landing steps on the east shore of Kiz Kulesi's islet and on the east shore of Belém
         Tower's rock. land: the ground (studs) where the figure steps ashore (it stands at the nearest point of it, inside it by its
         half width); berth: where the boat waits there (the hull's centre, studs; yaw as walk.js: 0 looks toward -z, the bow forward);
         steps: the landing steps drawn at the shore (render.js), null for the pier. */
      landings: [
        { id: 'city', plot: 'boatyard', land: { x: 248, z: 138, w: 20, d: 4 }, berth: { x: 259, z: 146.8, yaw: -Math.PI / 2 }, steps: null },
        { id: 'kizkulesi', plot: 'kizkulesi', land: { x: 306, z: 95, w: 6, d: 10 }, berth: { x: 316.8, z: 100, yaw: 0 }, steps: { x: 309, z: 96, w: 3, d: 8, side: 'east' } },
        { id: 'belem', plot: 'belem', land: { x: 300, z: 171, w: 6, d: 10 }, berth: { x: 310.8, z: 176, yaw: Math.PI }, steps: { x: 304, z: 172, w: 2, d: 8, side: 'east' } }
      ],
      /* version 11: where a car parks at home: on its plot's driveway, its centre (studs) and heading (walk.js yaw: PI looks south, toward
         the main street) */
      parking: [{ id: 'garage', plot: 'garage', x: 204, z: 116, yaw: Math.PI }]
    };
  })();
  /* ---------------- version 15: six maps, one per country ----------------
     Each map has the fields the one city had (size, road, plots, spawn, water, hills, islets, landings, waterWall) and:
     id, name (tr: Turkish), gate (countries: the arch on the street at the map's entrance; { x, z } its middle, at: { x, z, yaw } where a
     traveller arrives), benches, seaRoute: whether a boat can get there, stubs (the street going on past the map's edge: drawn only), and plots with
     `plain: true`: empty, bordered plates for sets to come, each with its path. A set keeps its plate, its path to the door and its board
     exactly as they lay round it in the big city; only the whole group moved (country()).
     Version 16: the car and the boat can be in every map (the boat not in Italy: no water). Each has exits (exits.car: the gate, or Home Town's
     highway exit; exits.boat) and, with water, sea (the rect a boat stays in; soft: its soft edges, of 'n' 'e' 's' 'w', default 'nes'),
     landings and floats. softEast: the car's soft border on the east edge too (Home Town's east is the sea). */
  function r4(x, z, w, d, extra) { var r = { x: x, z: z, w: w, d: d }; for (var k in extra) r[k] = extra[k]; return r; }
  function old14(id) { for (var i = 0; i < TOWN14.plots.length; i++) if (TOWN14.plots[i].id === id) return TOWN14.plots[i]; return null; }
  var HOME = (function () {
    var KEEP = { gatehouse: 1, castle: 1, boatyard: 1, garage: 1 }, T = TOWN14;
    var town = {
      id: 'home', name: 'Home Town', seaRoute: true, sea: T.sea,
      size: T.size, spawn: T.spawn, waterWall: T.waterWall,
      plots: T.plots.filter(function (p) { return KEEP[p.id]; }),
      // the streets, and the paths of the four plots that stay; the causeway (T.road[1]) went with Kiz Kulesi
      road: T.road.filter(function (r, i) { return r.plot ? KEEP[r.plot] : i !== 1; }),
      // open sea all the way from the shore; only the pier is cut out of it
      water: [r4(248, 0, 72, 138), r4(268, 138, 52, 4), r4(248, 142, 72, 90)],
      hills: [], islets: [],
      landings: T.landings.filter(function (l) { return l.id === 'city'; }),
      parking: T.parking,
      /* where the fortress hill was: one flat, empty lawn with a stone edge, kept free of trees, lamp posts and streets
         (reserved for a "free building" plot in a later version; it is not a plot yet) */
      lawn: r4(72, 140, 80, 56),
      // nothing new grows where Belém Tower's path ran: the car's grass route of version 11 passes there
      bare: r4(214, 166, 34, 16),
      stubs: [r4(-12, 124, 12, 8)],
      /* the ways out of town, for the two vehicles. zone: the vehicle's centre in it opens the "Where to?" card; back: where the vehicle
         stands when it comes back (and after "Close"), turned toward the town; sign: the road sign / the floating sign.
         The road one is the west end of the main street; the sea one lies in the north-east, clear of every route of versions 10 and 11. */
      exits: {
        car: { zone: r4(0, 124, 13, 8), back: { x: 22, z: 128, yaw: -Math.PI / 2 }, sign: { x: 3, z: 118.4, yaw: Math.PI / 2 }, foot: { x: 3, z: 122, r: 7 } },
        boat: { zone: r4(304, 62, 22, 16), back: { x: 291, z: 80, yaw: Math.atan2(291 - 268, 80 - 140) }, sign: { x: 311, z: 52.5, yaw: -Math.PI / 2 },
          buoys: [{ x: 311, z: 59 }, { x: 311, z: 81 }] }
      }
    };
    return town;
  })();
  /* version 17: the airfield. Every map grew at its south edge by the strip south of its south street: a paved path from the street, an apron where the
     plane stands, and a runway that goes on from it to the east. S: where the south street ends; x1: the runway's east end; sea: more water for a map
     whose sea goes on along the strip. The three rects are in map.road (air: 'path' | 'apron' | 'runway'), after everything that was there, and in map.air:
     park: where the plane stands (its centre, facing down the runway); paved: where it may roll fast; zone: over it the plane may touch down (8 studs in from both ends); axis: the runway's heading;
     arrive: where a plane from another map comes in, on the line of the runway, flying toward it; clear: no tree grows there;
     ring: the border in the air (exits.plane); frame: the map as it was, from which render.js places the trees, so they stay where they were. */
  var RING = 44, ARRIVE = 56;
  function addAir(c, S, x1, sea, frame) {
    var f = {}, k, zc = S + 22; for (k in c) f[k] = c[k]; f.road = c.road.slice(); f.water = c.water.slice(); f.plots = c.plots.slice();
    Object.defineProperty(c, 'frame', { value: frame || f });
    c.size = { w: c.size.w, d: S + 40 }; if (sea) c.water = c.water.concat([sea]);
    var path = r4(13, S, 6, 12, { air: 'path', added: 17 }), apron = r4(4, S + 12, 24, 20, { air: 'apron', added: 17 }), run = r4(28, S + 16, x1 - 28, 12, { air: 'runway', added: 17 });
    c.road = c.road.concat([path, apron, run]);
    c.air = { path: path, apron: apron, runway: run, axis: -Math.PI / 2, park: { x: 15, z: zc, yaw: -Math.PI / 2 }, paved: r4(4, zc - 10, x1 - 4, 20), zone: r4(8, zc - 10, x1 - 16, 20), clear: [r4(-RING, zc - 26, x1 + ARRIVE + RING + 10, 52)],
      arrive: { x: Math.min(x1 + ARRIVE, c.size.w + RING - 16), z: zc, yaw: Math.PI / 2, y: 16 }, ring: { x0: -RING, z0: -RING, x1: c.size.w + RING, z1: c.size.d + RING } };
    c.exits.plane = { ring: c.air.ring, back: c.air.arrive };
    return c;
  }
  // what stands in the water at the sea exit (the buoys, the sign's raft): the boat goes round it
  function floatsOf(E) { return E.buoys.map(function (b) { return r4(b.x - 1, b.z - 1, 2, 2); }).concat([r4(E.sign.x - 1, Math.floor(E.sign.z) - 4, 3, 9)]); }
  HOME.floats = floatsOf(HOME.exits.boat);
  // version 17: the hangar on the grass north of the south street (where the windmill stood before version 15), with its path to the street
  Object.defineProperty(HOME, 'frame16', { value: { size: HOME.size, road: HOME.road.slice(), plots: HOME.plots.slice(), water: HOME.water.slice(), hills: [], islets: [], stubs: HOME.stubs } });
  HOME.plots = HOME.plots.concat([{ id: 'hangar', set: 'plane', name: 'Hangar', x: 16, z: 170, w: 24, d: 28, yaw: 0, y: 0, gate: { x: 28, z: 198 }, added: 17, was: 'grass' }]);
  HOME.road = HOME.road.concat([r4(25, 198, 6, 6, { plot: 'hangar', added: 17, was: 'grass' })]);
  addAir(HOME, 212, 150, r4(248, 232, 72, 20), TOWN14);
  Object.defineProperty(HOME, 'before', { value: TOWN14 });   // the big city its trees and lamp posts were placed in (render.js)
  function country(o) {
    var c = { id: o.id, name: o.name, seaRoute: !!o.seaRoute, size: { w: o.size[0], d: o.size[1] }, spawn: o.spawn, waterWall: TOWN14.waterWall, plots: [], road: o.streets.slice(), water: o.water || [], hills: [], islets: o.islets || [], landings: o.landings || [], stubs: [] };
    (o.sets || []).forEach(function (q) {
      var was = old14(q[0]), p = {}, k; for (k in was) if (k !== 'added' && k !== 'was') p[k] = was[k];
      var dx = q[1] - was.x, dz = q[2] - was.z;
      p.x = q[1]; p.z = q[2]; p.gate = {}; for (k in was.gate) p.gate[k] = was.gate[k]; p.gate.x += dx; p.gate.z += dz;
      c.plots.push(p);
      // its own paths and bridge, where they were round it
      TOWN14.road.forEach(function (r) { if (r.plot === p.id) { var n = r4(r.x + dx, r.z + dz, r.w, r.d, { plot: p.id }); if (r.bridge) n.bridge = true; c.road.push(n); } });
    });
    (o.empty || []).forEach(function (q, i) {   // [x, z, w, d, length of the path south to its street]
      var id = o.id + '-empty' + (i + 1), p = { id: id, set: null, name: 'Empty plot', x: q[0], z: q[1], w: q[2], d: q[3], yaw: 0, y: 0, gate: { x: q[0] + q[2] / 2, z: q[1] + q[3] }, plain: true };
      c.plots.push(p); c.road.push(r4(p.gate.x - 3, p.gate.z, 6, q[4], { plot: id }));
    });
    var st = o.streets[0];   // the gate stands near the west end of the main street
    c.gate = { x: 5, z: st.z + st.d / 2, w: st.d, at: { x: 8.5, y: 0, z: st.z + st.d / 2, yaw: -Math.PI / 2 } };
    c.stubs.push(r4(-12, st.z, 12, st.d));
    // version 16: the gate is the car's way out too; feet: its two posts beside the street (the car goes between them)
    c.gate.feet = [-1, 1].map(function (sd) { return r4(c.gate.x - 1, c.gate.z + sd * (st.d / 2 + 1.4) - 1, 2, 2); });
    c.exits = { car: { zone: r4(0, st.z, 13, st.d), back: { x: 22, z: st.z + st.d / 2, yaw: -Math.PI / 2 } } };
    if (o.sea) { c.sea = o.sea; c.exits.boat = o.seaExit; c.floats = floatsOf(o.seaExit); }
    if (o.softEast) c.softEast = true;
    // benches beside the two streets, half way between the lamp posts (render.js: every 30 studs from the 12th), looking at the street
    c.benches = [];
    o.streets.forEach(function (r) {
      if (r.w < 60) return;
      for (var i = 0; 27 + i * 30 < r.w - 4; i++) {
        var north = i % 2 === 1, b = r4(r.x + 25 + i * 30, north ? r.z - 3 : r.z + r.d + 1.4, 4, 1.6, { yaw: north ? 0 : Math.PI });
        var near = function (q, m) { return b.x < q.x + q.w + m && q.x - m < b.x + b.w && b.z < q.z + q.d + m && q.z - m < b.z + b.d; };
        var brd = o.sets.some(function (q) { var was = old14(q[0]), bd = buildingById(was.set).board; return near(r4(bd.x + q[1] - was.x - 5, bd.z + q[2] - was.z - 2, 10, 4), 1.5); });
        if (!brd && !c.plots.some(function (q) { return near(q, 1.5); }) && !c.road.some(function (q) { return near(q, q === r ? 0 : 1.5); }) && !c.water.some(function (q) { return near(q, 2); })) c.benches.push(b);
      }
    });
    return c;
  }
  // version 16: a sea exit in open water, as Home Town's: buoys 22 studs apart, the floating sign north of them; the boat comes back facing (tx, tz)
  function seaExit(bx, z, tx, tz) {
    var back = { x: bx - 22, z: z + 11, yaw: 0 }; back.yaw = Math.atan2(back.x - tx, back.z - tz);
    return { zone: r4(bx - 7, z + 3, 22, 16), back: back, sign: { x: bx, z: z - 6.5, yaw: -Math.PI / 2 }, buoys: [{ x: bx, z: z }, { x: bx, z: z + 22 }] };
  }
  // ... and one at the east end of a canal or river 28 studs wide (from z): a buoy near each bank, the sign in the middle just past the
  // end of the sea a boat stays in (W + 14: so nothing can wedge between it and a bank)
  function riverExit(W, z) {
    return { zone: r4(W - 16, z, 22, 28), back: { x: W - 32, z: z + 14, yaw: Math.PI / 2 }, sign: { x: W + 16, z: z + 14, yaw: -Math.PI / 2 }, buoys: [{ x: W - 9, z: z + 4 }, { x: W - 9, z: z + 24 }] };
  }
  // a landing: land (where the figure steps ashore), berth (the hull's centre), steps (a stage at the shore; null: a pier)
  function landing(id, plot, land, bx, bz, yaw, steps) { return { id: id, plot: plot, land: land, berth: { x: bx, z: bz, yaw: yaw }, steps: steps }; }
  var E1 = -Math.PI / 2, W1 = Math.PI / 2;
  var CITIES = [HOME,
    // Galata Kulesi by the street, Kiz Kulesi on its islet at the end of the causeway: the big city's neighbourhood moved by (-144, -40);
    // the south street ends in a pier (version 16)
    country({ id: 'tr', name: 'Türkiye', seaRoute: true, size: [176, 168], spawn: { x: 64, y: 0, z: 90, yaw: 0.8 },
      streets: [r4(0, 84, 104, 8), r4(104, 84, 44, 8), r4(49, 92, 8, 56), r4(0, 148, 104, 8), r4(104, 150, 16, 4, { pier: true })],
      sets: [['plot3', 8, 40], ['kizkulesi', 124, 40]], empty: [[4, 100, 40, 40, 8], [62, 100, 40, 40, 8]],
      water: [r4(104, 0, 72, 36), r4(104, 36, 16, 48), r4(168, 36, 8, 48), r4(148, 84, 28, 8), r4(104, 92, 72, 58), r4(120, 150, 56, 4), r4(104, 154, 72, 14)], islets: [r4(120, 36, 48, 48)],
      sea: r4(104, -20, 104, 208), seaExit: seaExit(167, 112, 112, 146),
      landings: [landing('kizkulesi', 'kizkulesi', r4(162, 55, 6, 10), 172.8, 60, 0, r4(165, 56, 3, 8, { side: 'east' })), landing('pier', null, r4(104, 150, 16, 4), 115, 145.2, E1, null)] }),
    // Belém Tower on its rock by the shore, its path and footbridge in line with the main street: moved by (-144, -91); a pier as in Türkiye
    country({ id: 'pt', name: 'Portugal', seaRoute: true, size: [176, 168], spawn: { x: 50, y: 0, z: 87, yaw: -1.45 },
      streets: [r4(0, 83, 72, 8), r4(49, 91, 8, 57), r4(0, 148, 104, 8), r4(104, 150, 16, 4, { pier: true })],
      sets: [['belem', 120, 69]], empty: [[4, 34, 40, 40, 9], [4, 100, 40, 40, 8], [62, 100, 40, 40, 8]],
      water: [r4(104, 0, 72, 67), r4(104, 67, 14, 18), r4(104, 89, 14, 14), r4(162, 67, 14, 36), r4(104, 103, 72, 47), r4(120, 150, 56, 4), r4(104, 154, 72, 14)], islets: [r4(118, 67, 44, 36)],
      sea: r4(104, -20, 104, 208), seaExit: seaExit(167, 131, 112, 146),
      landings: [landing('belem', 'belem', r4(156, 80, 6, 10), 166.8, 85, Math.PI, r4(160, 81, 2, 8, { side: 'east' })), landing('pier', null, r4(104, 150, 16, 4), 115, 145.2, E1, null)] }),
    // the windmill north of the street; a canal from edge to edge, wide enough for the boat to turn, crossed by a wooden road bridge
    // (cars: true: the car may cross it; the boat sails on the canal's east part, where the quay and the exit are)
    country({ id: 'nl', name: 'Netherlands', seaRoute: true, size: [168, 180], spawn: { x: 64, y: 0, z: 70, yaw: 0.6 }, softEast: true,
      streets: [r4(0, 64, 168, 8), r4(80, 72, 8, 8), r4(79, 80, 10, 28, { bridge: true, cars: true }), r4(80, 108, 8, 52), r4(0, 160, 168, 8), r4(118, 72, 8, 5)],
      sets: [['plot4', 16, 8]], empty: [[108, 16, 40, 40, 8], [20, 112, 40, 40, 8], [108, 112, 40, 40, 8]],
      water: [r4(0, 80, 79, 28), r4(89, 80, 79, 28)], sea: r4(89, 80, 93, 28, { soft: 'e' }), seaExit: riverExit(168, 80),
      landings: [landing('quay', null, r4(117, 75, 10, 5), 122, 84.8, W1, r4(118, 77, 8, 3, { side: 'south' }))] }),
    // the Leaning Tower in the middle of the north side; no water
    country({ id: 'it', name: 'Italy', seaRoute: false, size: [152, 152], spawn: { x: 90, y: 0, z: 81, yaw: 0.6 }, softEast: true,
      streets: [r4(0, 76, 152, 8), r4(84, 84, 8, 52), r4(0, 136, 152, 8)],
      sets: [['pisa', 52, 36]], empty: [[4, 28, 40, 40, 8], [100, 28, 40, 40, 8], [28, 88, 40, 40, 8]] }),
    // Big Ben between the street and the river that runs along the north edge; a short street leads to the quay
    country({ id: 'en', name: 'England', seaRoute: true, size: [160, 152], spawn: { x: 64, y: 0, z: 77, yaw: -0.68 }, softEast: true,
      streets: [r4(0, 72, 160, 8), r4(84, 80, 8, 52), r4(0, 132, 160, 8), r4(116, 35, 8, 37)],
      sets: [['bigben', 84, 40]], empty: [[28, 84, 40, 40, 8], [108, 84, 40, 40, 8]],
      water: [r4(0, 4, 160, 28)], sea: r4(-32, 4, 206, 28, { soft: 'ew' }), seaExit: riverExit(160, 4),
      landings: [landing('quay', null, r4(115, 32, 10, 5), 120, 27.2, W1, r4(116, 32, 8, 3, { side: 'north' }))] })
  ];
  /* BF.core.CITY points at Home Town: callers from before version 15 (film.html, the phone project) keep working and see that map.
     Version 16: every function about a vehicle's ground or sea takes the map as its last argument (its id or the map); without it: Home Town. */
  var CITY = HOME;
  addAir(CITIES[1], 156, 100, r4(104, 168, 72, 28)); addAir(CITIES[2], 156, 100, r4(104, 168, 72, 28)); addAir(CITIES[3], 168, 140); addAir(CITIES[4], 144, 136); addAir(CITIES[5], 140, 140);
  function cityById(id) { for (var i = 0; i < CITIES.length; i++) if (CITIES[i].id === id) return CITIES[i]; return null; }
  // the map a set stands on (its building.city)
  function cityOf(setId) { for (var i = 0; i < CITIES.length; i++) for (var j = 0; j < CITIES[i].plots.length; j++) if (CITIES[i].plots[j].set === setId) return CITIES[i]; return null; }
  // a map given as its id, the map itself, or nothing (Home Town)
  function cityArg(c) { return typeof c === 'string' ? cityById(c) || HOME : c && c.plots ? c : HOME; }
  BUILDINGS.forEach(function (b) {
    var c = cityOf(b.id); b.city = c.id;
    // a board that stands in the city keeps its place beside its plot (b.board is given in the studs of the big city)
    if (b.board && b.board.city) { var was = null, now = null; TOWN14.plots.forEach(function (p) { if (p.set === b.id) was = p; }); c.plots.forEach(function (p) { if (p.set === b.id) now = p; });
      b.board.x = Math.round((b.board.x + now.x - was.x) * 1000) / 1000; b.board.z = Math.round((b.board.z + now.z - was.z) * 1000) / 1000; }
  });
  /* ---------------- Turkish (version 6) ----------------
     Every text of the game data has a Turkish form beside it in `obj.tr` (read through BF.i18n.d(obj, field)).
     `tr` is not enumerable, so the data still serialises exactly as before (the tests compare it with earlier versions). */
  function setTr(obj, tr) { if (obj && typeof obj === 'object') Object.defineProperty(obj, 'tr', { value: tr, enumerable: false, configurable: true, writable: true }); return obj; }
  var COLOR_TR = ['Beyaz sıva', 'Açık taş', 'Taş grisi', 'Koyu taş', 'Kum', 'Tuğla kırmızısı', 'Kiremit kırmızısı', 'Koyu ahşap', 'Siyah', 'Orman yeşili', 'Gök mavisi', 'Sarı',
    'Kurşun grisi', 'Eski taş', 'Kireçtaşı', 'Saz kahverengisi', 'Krem', 'Deniz mavisi', 'Turuncu'];
  COLORS.forEach(function (c, i) { if (COLOR_TR[i]) setTr(c, { name: COLOR_TR[i] }); });
  var KIND_TR = {
    brick: ['Tuğla', 'Tuğlalar'], column: ['Yuvarlak sütun', 'Yuvarlak sütunlar'], crenel: ['Mazgal', 'Mazgallar'], stair: ['Merdiven', 'Merdivenler'],
    plate: ['Plaka', 'Plakalar'], tile: ['Düz karo', 'Düz karolar'], slope: ['Eğimli tuğla', 'Eğimli tuğlalar'], roof: ['Dik çatı', 'Dik çatılar'],
    ridge: ['Mahya', 'Mahyalar'], cone: ['Koni', 'Koniler'], arch: ['Kemer', 'Kemerler'], window: ['Pencere', 'Pencereler'], door: ['Kapı', 'Kapılar'],
    fence: ['Korkuluk', 'Korkuluklar'], torch: ['Duvar meşalesi', 'Duvar meşaleleri'], flag: ['Bayrak', 'Bayraklar'], corner: ['Kesik köşe', 'Kesik köşeler'],
    dome: ['Kubbe', 'Kubbeler'], spire: ['Alem', 'Alemler'], curve: ['Kavisli parça', 'Kavisli parçalar'], roofsec: ['Koni halkası', 'Koni halkaları'],
    rail: ['Kavisli korkuluk', 'Kavisli korkuluklar'], turret: ['Gözcü kulesi', 'Gözcü kuleleri'], shield: ['Kalkanlı mazgal', 'Kalkanlı mazgallar'],
    thatch: ['Eğimli duvar', 'Eğimli duvarlar'], cap: ['Değirmen başlığı', 'Değirmen başlıkları'], sail: ['Değirmen kanadı', 'Değirmen kanatları'],
    arcade: ['Kemer dizisi', 'Kemer dizileri'], bow: ['Pruva parçası', 'Pruva parçaları'], wheel: ['Dümen', 'Dümenler'],
    tyre: ['Tekerlek', 'Tekerlekler'], screen: ['Ön cam', 'Ön camlar'], steer: ['Direksiyon', 'Direksiyonlar'], dial: ['Saat kadranı', 'Saat kadranları'], prop: ['Pervane', 'Pervaneler'],
    numplate: ['Araba plakası', 'Araba plakaları']   // not just 'Plaka': that is already the name of the plate kind
  };
  Object.keys(KINDS).forEach(function (k) { var t = KIND_TR[k]; if (t) setTr(KINDS[k], { name: t[0], plural: t[1] }); });
  var GROUPS_TR = { 'Bricks': 'Tuğlalar', 'Plates': 'Plakalar', 'Slopes and roofs': 'Eğimler ve çatılar', 'Arches and windows': 'Kemerler ve pencereler', 'Details': 'Detaylar' };
  // step titles are tooltips in the booklet; '#' stands for a number, in the same order in both languages; "(1 of 2)" becomes "(1/2)"
  var STEP_TR = {
    'The back base plates': 'Arkadaki taban plakaları', 'The front base plates': 'Öndeki taban plakaları', 'A sandy road through the gate': 'Kapıdan geçen kumlu yol',
    'The road out front': 'Öndeki yol', 'The tower doorway': 'Kule kapısı', 'Course #: back and left walls': '#. sıra: arka ve sol duvarlar',
    'Course #: front and right walls': '#. sıra: ön ve sağ duvarlar', 'Course #: tower walls': '#. sıra: kule duvarları', 'Three windows': 'Üç pencere',
    'The two gate arches': 'İki kapı kemeri', 'The wall walk floor': 'Sur yolunun zemini', 'Finish the floor edges': 'Zeminin kenarlarını tamamla',
    'Battlements over the gate': 'Kapının üstündeki mazgallar', 'Battlements on the left side': 'Sol taraftaki mazgallar', 'Railings at the back': 'Arkadaki korkuluklar',
    'Stair base': 'Merdiven altlığı', 'Two flights of stairs': 'İki merdiven kolu', 'Course #: tower': '#. sıra: kule', 'The high window': 'Yüksek pencere',
    'The pointed roof': 'Sivri çatı', 'Torches and a flag': 'Meşaleler ve bir bayrak',
    'Three big plates': 'Üç büyük plaka', 'Three more behind them': 'Arkalarına üç tane daha', 'The back row': 'Arka sıra', 'The front strip': 'Ön şerit',
    'The east strip and the corner': 'Doğu şeridi ve köşe', 'The road to the gate': 'Kapıya giden yol', 'South wall, course #': 'Güney duvarı, #. sıra',
    'Front towers, course #': 'Ön kuleler, #. sıra', 'Windows in the front towers': 'Ön kulelerin pencereleri', 'West wall, course #': 'Batı duvarı, #. sıra',
    'North-west tower, courses # and #': 'Kuzeybatı kulesi, #. ve #. sıra', 'Windows in the north-west tower': 'Kuzeybatı kulesinin pencereleri',
    'North-west tower, course #': 'Kuzeybatı kulesi, #. sıra', 'North wall, course #': 'Kuzey duvarı, #. sıra',
    'North-east tower, courses # and #': 'Kuzeydoğu kulesi, #. ve #. sıra', 'Windows in the north-east tower': 'Kuzeydoğu kulesinin pencereleri',
    'North-east tower, course #': 'Kuzeydoğu kulesi, #. sıra', 'East wall, course #': 'Doğu duvarı, #. sıra', 'A round well: the first ring': 'Yuvarlak bir kuyu: ilk halka',
    'The second ring and two posts': 'İkinci halka ve iki direk', 'A little roof over the well': 'Kuyunun üstüne küçük bir çatı',
    'The other side of the well roof': 'Kuyu çatısının öbür yanı', 'Tower floors at the front': 'Öndeki kulelerin zeminleri', 'Back towers, course #': 'Arka kuleler, #. sıra',
    'Tower floors at the back': 'Arkadaki kulelerin zeminleri', 'The road into the courtyard': 'Avluya giden yol', 'The road to the keep': 'İç kaleye giden yol',
    'Stairs to the west wall: the base': 'Batı duvarına merdiven: altlık', 'Stairs to the west wall: two flights': 'Batı duvarına merdiven: iki kol',
    'Stairs to the east wall: the base': 'Doğu duvarına merdiven: altlık', 'Stairs to the east wall: two flights': 'Doğu duvarına merdiven: iki kol',
    'The keep door': 'İç kalenin kapısı', 'Keep, course #: front': 'İç kale, #. sıra: ön', 'Keep, course #: sides': 'İç kale, #. sıra: yanlar',
    'Columns for the hall': 'Salonun sütunları', 'Windows of the hall': 'Salonun pencereleri', 'Stairs in the hall: the base': 'Salondaki merdiven: altlık',
    'Stairs in the hall: two flights': 'Salondaki merdiven: iki kol', 'Arches over the columns': 'Sütunların üstündeki kemerler',
    'The floor: the back strip': 'Zemin: arka şerit', 'The floor: the front, round the stairs': 'Zemin: ön taraf, merdivenin çevresi',
    'Railings round the stairs': 'Merdivenin çevresine korkuluklar', 'Three doors: two to the wall walk, one to the terrace': 'Üç kapı: ikisi sur yoluna, biri terasa',
    'Upper floor, course #: front': 'Üst kat, #. sıra: ön', 'Upper floor, course #: back and sides': 'Üst kat, #. sıra: arka ve yanlar', 'Upper windows': 'Üst pencereler',
    'Battlements round the terrace': 'Terasın çevresine mazgallar', 'Battlements beside the keep': 'İç kalenin yanındaki mazgallar',
    'The walkway over the gate': 'Kapının üstündeki geçit', 'Battlements on the west wall': 'Batı duvarındaki mazgallar', 'The walkway on the west wall': 'Batı duvarındaki geçit',
    'Battlements on the east wall': 'Doğu duvarındaki mazgallar', 'The walkway on the east wall': 'Doğu duvarındaki geçit',
    'The walkway west of the keep': 'İç kalenin batısındaki geçit', 'The walkway east of the keep': 'İç kalenin doğusundaki geçit',
    'Steps up to the front towers': 'Ön kulelere çıkan basamaklar', 'Steps up to the back towers': 'Arka kulelere çıkan basamaklar',
    'Battlements on the south-west tower': 'Güneybatı kulesindeki mazgallar', 'Battlements on the south-east tower': 'Güneydoğu kulesindeki mazgallar',
    'Two flags': 'İki bayrak', 'Lookout: four columns': 'Gözetleme yeri: dört sütun', 'Lookout: railings': 'Gözetleme yeri: korkuluklar',
    'Lookout: short columns on top': 'Gözetleme yeri: üstte kısa sütunlar', 'Lookout: the roof': 'Gözetleme yeri: çatı', 'Tall tower: two doors': 'Yüksek kule: iki kapı',
    'Tall tower, course #': 'Yüksek kule, #. sıra', 'Tall tower: windows': 'Yüksek kule: pencereler', 'Tall tower: the slate roof': 'Yüksek kule: arduvaz çatı',
    'Gables, row #': 'Alınlıklar, #. sıra', 'Roof, row #: back': 'Çatı, #. sıra: arka', 'Roof, row #: front': 'Çatı, #. sıra: ön', 'The tops of the gables': 'Alınlıkların tepeleri',
    'The roof ridge': 'Çatı mahyası', 'Torches at the gates': 'Kapılara meşaleler', 'Flags on the keep': 'İç kaleye bayraklar',
    'Two big plates in the back corner': 'Arka köşeye iki büyük plaka', 'Two more in front of them': 'Önlerine iki tane daha', 'The east side': 'Doğu tarafı',
    'The front, and the path from the landing': 'Ön taraf ve iskeleden gelen yol', 'The path to the door': 'Kapıya giden yol', 'Two doors': 'İki kapı',
    'Course #: the house': '#. sıra: alçak yapı', 'Course #: the tower': '#. sıra: kule', 'Stairs in the tower: the first flight': 'Kuledeki merdiven: ilk kol',
    'Stairs in the tower: the second flight': 'Kuledeki merdiven: ikinci kol', 'Windows': 'Pencereler', 'The first floor of the tower': 'Kulenin birinci katı',
    'The gable and the first roof row at the back': 'Alınlık ve arkada ilk çatı sırası', 'The first roof row at the front': 'Önde ilk çatı sırası',
    'The second roof row at the back': 'Arkada ikinci çatı sırası', 'The second roof row at the front': 'Önde ikinci çatı sırası', 'The ridge': 'Mahya',
    'Tower, course #: front and back': 'Kule, #. sıra: ön ve arka', 'Tower, course #: sides': 'Kule, #. sıra: yanlar', 'Stairs: the first flight': 'Merdiven: ilk kol',
    'Stairs: the second flight': 'Merdiven: ikinci kol', 'Windows of the tower': 'Kulenin pencereleri', 'The second floor': 'İkinci kat', 'More windows': 'Yine pencereler',
    'The last course': 'Son sıra', 'Brackets for the balcony': 'Balkon için konsollar', 'More brackets': 'Yine konsollar', 'The top of the tower': 'Kulenin tepesi',
    'The balcony: front and back': 'Balkon: ön ve arka', 'The balcony: the sides': 'Balkon: yanlar', 'The railing': 'Korkuluk', 'Four angled corners': 'Dört kesik köşe',
    'The sill and two doors to the balcony': 'Denizlik ve balkona açılan iki kapı', 'Tall corners': 'Uzun köşeler', 'Tall windows front and back': 'Önde ve arkada uzun pencereler',
    'The top of the kiosk': 'Köşkün tepesi', 'The wide brim, and lamps by the door': 'Geniş saçak ve kapının yanına lambalar', 'The dome and the spire': 'Kubbe ve alem',
    'The red flag, and bollards on the quay': 'Kırmızı bayrak ve rıhtıma babalar',
    'Four big plates': 'Dört büyük plaka', 'The front': 'Ön taraf', 'The doorway and the back of the first course': 'Kapı ve ilk sıranın arkası',
    'Two windows at the back': 'Arkada iki pencere', 'Two half rings over the doorway': 'Kapının üstüne iki yarım halka', 'A dark band of half rings': 'Yarım halkalardan koyu bir şerit',
    'Eight arched windows': 'Sekiz kemerli pencere', 'Half rings over the windows': 'Pencerelerin üstüne yarım halkalar',
    'The floor of the top storey, back half': 'En üst katın zemini, arka yarı', 'The floor of the top storey, front half': 'En üst katın zemini, ön yarı', 'The balcony': 'Balkon',
    'Two doors to the balcony': 'Balkona açılan iki kapı', 'Windows at the front and back': 'Önde ve arkada pencereler', 'More windows above them': 'Onların üstüne yine pencereler',
    'The wide ring of the roof': 'Çatının geniş halkası', 'The point of the roof and the gold tip': 'Çatının sivri ucu ve altın tepe', 'Two benches on the square': 'Meydana iki bank',
    'Stone posts at the street': 'Sokak kenarına taş direkler',
    // version 7: Belém Tower
    'Two big plates': 'İki büyük plaka', 'The east side, and a path from the footbridge': 'Doğu tarafı ve yaya köprüsünden gelen yol',
    'The door from the footbridge, and a doorway inside': 'Yaya köprüsünden giriş kapısı ve içeride bir kapı', 'Course #: the outer walls': '#. sıra: dış duvarlar',
    'Tall angled corners for the prow': 'Pruva için uzun kesik köşeler', 'Course #: the cloister': '#. sıra: iç avlu',
    'Stairs in the cloister: the first flight': 'İç avludaki merdiven: ilk kol', 'Stairs in the cloister: the second flight': 'İç avludaki merdiven: ikinci kol',
    'Cannon ports': 'Top mazgalları', 'Pillars under the prow': 'Pruvanın altına sütunlar', 'Course #: the prow': '#. sıra: pruva',
    'The tops of the pillars': 'Sütunların başları', 'Angled plates along the prow': 'Pruva boyunca kesik köşeli plakalar',
    'The deck over the hall': 'Salonun üstündeki teras', 'The deck round the cloister': 'İç avlunun çevresindeki teras',
    'The parapet: the long sides': 'Siper duvarı: uzun kenarlar', 'The parapet: the prow': 'Siper duvarı: pruva',
    'Six round turrets at the corners': 'Köşelere altı yuvarlak gözcü kulesi', 'Shield battlements on the long sides': 'Uzun kenarlara kalkanlı mazgallar',
    'Shield battlements on the prow': 'Pruvaya kalkanlı mazgallar', 'Railings round the cloister': 'İç avlunun çevresine korkuluklar',
    'Brackets for the loggia': 'Kapalı balkon için konsollar', 'Brackets for the small balconies': 'Küçük balkonlar için konsollar',
    'The floor of the second storey': 'İkinci katın zemini', 'The floor of the loggia and the balconies': 'Kapalı balkonun ve küçük balkonların zemini',
    'The floor beside the stairs': 'Merdivenin yanındaki zemin', 'Railings on the small balconies': 'Küçük balkonlara korkuluklar',
    'The loggia: columns and railings': 'Kapalı balkon: sütunlar ve korkuluklar', 'The loggia: two arches': 'Kapalı balkon: iki kemer',
    'Brackets for the roof of the loggia': 'Kapalı balkonun çatısı için konsollar', 'The floor of the third storey': 'Üçüncü katın zemini',
    'The roof of the loggia': 'Kapalı balkonun çatısı', 'The floor of the battlements': 'Mazgalların zemini', 'The top storey, course #': 'En üst kat, #. sıra',
    'A parapet round the top of the tower': 'Kulenin tepesine çepeçevre siper duvarı', 'Four round turrets at the corners': 'Köşelere dört yuvarlak gözcü kulesi',
    'Shield battlements: north and east': 'Kalkanlı mazgallar: kuzey ve doğu', 'Shield battlements: south and west': 'Kalkanlı mazgallar: güney ve batı',
    'The top storey: four small windows': 'En üst kat: dört küçük pencere', 'Stairs to the terrace: the first flight': 'Terasa çıkan merdiven: ilk kol',
    'Stairs to the terrace: the second flight': 'Terasa çıkan merdiven: ikinci kol', 'The roof terrace': 'Çatı terası',
    'A parapet round the terrace': 'Terasın çevresine siper duvarı', 'Shield battlements on the terrace: north and east': 'Terasa kalkanlı mazgallar: kuzey ve doğu',
    'Shield battlements on the terrace: south and west': 'Terasa kalkanlı mazgallar: güney ve batı', 'Four turrets on the terrace': 'Terasa dört gözcü kulesi',
    // version 8 (Kinderdijk windmill)
    'Two big grass plates': 'İki büyük çim plakası', 'Two more grass plates': 'İki çim plakası daha', 'The last two big plates': 'Son iki büyük plaka', 'A strip of grass in front': 'Önde bir şerit çimen',
    'The canal': 'Kanal', 'The rest of the canal': 'Kanalın geri kalanı', 'The door': 'Kapı',
    'Three small windows': 'Üç küçük pencere', 'Course #: the corners': '#. sıra: köşeler', 'Course #: the north and south walls': '#. sıra: kuzey ve güney duvarları',
    'Course #: the west and east walls': '#. sıra: batı ve doğu duvarları', 'Stairs inside: the first flight': 'İçerideki merdiven: ilk kol',
    'Stairs inside: the second flight': 'İçerideki merdiven: ikinci kol', 'A step up to the footbridge': 'Yaya köprüsüne çıkan basamak', 'A pier in the canal': 'Kanalın içinde bir ayak',
    'A path from the door to the bridge': 'Kapıdan köprüye giden yol', 'Reeds at the front of the canal': 'Kanalın ön kenarına sazlar',
    'A landing stage for a boat': 'Kayık için küçük bir iskele',
    'Angled plates on the corners': 'Köşelere kesik köşeli plakalar', 'The first floor': 'Birinci katın zemini',
    'Stairs up: the first flight': 'Yukarı çıkan merdiven: ilk kol', 'Stairs up: the second flight': 'Yukarı çıkan merdiven: ikinci kol',
    'Thatched corners at the back': 'Arkaya sazlı köşeler', 'Thatched corners at the front': 'Öne sazlı köşeler',
    'Thatched sides: north and east': 'Sazlı kenarlar: kuzey ve doğu', 'Thatched sides: south and west': 'Sazlı kenarlar: güney ve batı',
    'Angled plates for the second floor': 'İkinci kat için kesik köşeli plakalar', 'The second floor and the balcony': 'İkinci katın zemini ve balkon',
    'The door to the balcony': 'Balkon kapısı', 'A railing round the balcony': 'Balkonun çevresine korkuluk',
    'Narrower corners at the back': 'Arkaya daha dar köşeler', 'Narrower corners at the front': 'Öne daha dar köşeler', 'Three narrower sides': 'Üç daha dar kenar',
    'The top corners at the back': 'Arkaya en üstteki köşeler', 'The top corners at the front': 'Öne en üstteki köşeler', 'The top sides': 'En üstteki kenarlar',
    'The cap, and the lower sail in front of the door': 'Başlık ve kapının önünde duran alt kanat', 'The hub and the upper sail': 'Göbek ve üst kanat',
    'Two sails on the sides of the hub': 'Göbeğin yanlarına iki kanat', 'The footbridge': 'Yaya köprüsü', 'Railings on the footbridge': 'Yaya köprüsüne korkuluklar',
    'Reeds by the west bank': 'Batı kıyısına sazlar', 'Reeds in the water': 'Suyun içine sazlar',
    'Reeds by the east bank': 'Doğu kıyısına sazlar', 'More reeds along the water': 'Su boyunca biraz daha saz',
    'A last few reeds': 'Son birkaç saz', 'Reeds beside the bridge': 'Köprünün yanına sazlar', 'A small boat in the canal': 'Kanalda küçük bir kayık',
    'A bench by the mill': 'Değirmenin yanına bir bank', 'Two tree trunks': 'İki ağaç gövdesi', 'Green tops on the trees': 'Ağaçlara yeşil tepeler',
    // version 9 (Leaning Tower of Pisa)
    'Two big lawn plates': 'İki büyük çimen plakası', 'The stone base and the lawn in front of it': 'Taş taban ve önündeki çimen',
    'The lawn at the back': 'Arkadaki çimen', 'The lawn on the east side': 'Doğu taraftaki çimen', 'The paved path to the door': 'Kapıya giden taş döşeli yol',
    'The lawn on both sides': 'İki yandaki çimen', 'A bench at the back, and two stone posts': 'Arkaya bir bank ve iki taş direk', 'Two benches at the sides': 'İki yana iki bank', 'Two benches beside the path': 'Yolun yanına iki bank',
    'Stone posts at the edge of the lawn': 'Çimenin kenarına taş direkler', 'Two small windows at the back': 'Arkada iki küçük pencere',
    'The ground floor arcade: columns': 'Zemin kat kemerleri: sütunlar', 'The ground floor arcade: the arches': 'Zemin kat kemerleri: kemer dizisi',
    'The floor over the ground floor, back half': 'Birinci katın zemini, arka yarı', 'The floor over the ground floor, front half': 'Birinci katın zemini, ön yarı',
    'Gallery #: columns': '#. galeri: sütunlar', 'Gallery #: the arches': '#. galeri: kemer dizisi',
    'First floor: arched windows': 'Birinci kat: kemerli pencereler', 'Second floor: arched windows': 'İkinci kat: kemerli pencereler',
    'Third floor: arched windows': 'Üçüncü kat: kemerli pencereler',
    'The floor of the second storey, back half': 'İkinci katın zemini, arka yarı', 'The floor of the second storey, front half': 'İkinci katın zemini, ön yarı',
    'Second floor: a thick ring on top': 'İkinci kat: üste kalın bir halka',
    'The thick floor of the third storey, back half': 'Üçüncü katın kalın zemini, arka yarı', 'The thick floor of the third storey, front half': 'Üçüncü katın kalın zemini, ön yarı',
    'The floor under the bell chamber, back half': 'Çan odasının altındaki zemin, arka yarı', 'The floor under the bell chamber, front half': 'Çan odasının altındaki zemin, ön yarı',
    'The floor of the bell chamber, back half': 'Çan odasının zemini, arka yarı', 'The floor of the bell chamber, front half': 'Çan odasının zemini, ön yarı',
    'The balcony ring of the top gallery': 'En üst galerinin balkon halkası', 'Railings in the four wide arches': 'Dört geniş kemere korkuluk',
    'Two doors to the top gallery': 'En üst galeriye açılan iki kapı', 'Arched windows at the front and back': 'Önde ve arkada kemerli pencereler',
    'More arched windows above them': 'Onların üstüne yine kemerli pencereler', 'Belfry openings over the doors': 'Kapıların üstüne çan açıklıkları',
    'Belfry openings at the front and back': 'Önde ve arkada çan açıklıkları', 'The flat roof, back half': 'Düz çatı, arka yarı',
    'The flat roof, front half': 'Düz çatı, ön yarı', 'The flag pole': 'Bayrak direği',
    // version 10: the fishing boat
    'The slipway plates': 'Kızak plakaları', 'A wooden cradle': 'Ahşap beşik', 'The bottom of the hull': 'Teknenin altı',
    'The first course: blue sides': 'İlk sıra: mavi yanlar', 'The deck and the stern bench': 'Güverte ve kıçtaki oturak', 'The red stripe': 'Kırmızı şerit',
    'The second course: white sides': 'İkinci sıra: beyaz yanlar', 'The top of the bow and two bollards': 'Pruvanın üstü ve iki baba',
    'The steering wheel': 'Dümen', 'Four posts for the wheelhouse': 'Kaptan köşkü için dört direk', 'The roof, the mast and the flag': 'Çatı, direk ve bayrak',
    'A lantern and two bollards at the stern': 'Bir fener ve kıçta iki baba', 'Fish crates': 'Balık kasaları', 'Nets and railings': 'Ağlar ve korkuluklar',
    // version 11: the little car
    'The garage floor': 'Garajın zemini', 'Marks for the parking bay': 'Park yerinin işaretleri', 'Two stands for the car': 'Araba için iki sehpa',
    'A workbench and a toolbox': 'Bir tezgâh ve bir alet kutusu', 'Two traffic cones': 'İki trafik konisi', 'Four wheels': 'Dört tekerlek', 'The chassis': 'Şasi',
    'Bumpers and the seat': 'Tamponlar ve koltuk', 'The yellow sides': 'Sarı yanlar', 'The seat back, the headlights and the number plate': 'Koltuğun sırtı, farlar ve plaka',
    'The tail lights and the rear number plate': 'Arka lambalar ve arka plaka', 'The hood and the back deck': 'Kaput ve arka kapak', 'The steering wheel and the windscreen': 'Direksiyon ve ön cam',
    'A roll bar behind the seat': 'Koltuğun arkasına bir koruma demiri',
    // version 17: the little plane
    'The hangar floor': 'Hangarın zemini', 'Marks for the parking place': 'Park yerinin işaretleri', 'Stands for the middle and the wheels': 'Orta kısım ve tekerlekler için sehpalar',
    'A taller middle stand, and two for the nose': 'Daha yüksek bir orta sehpa ve burun için iki sehpa', 'The hangar arches and the roof strip': 'Hangarın kemerleri ve çatı şeridi',
    'Oil drums, cones and a wind flag': 'Yağ varilleri, koniler ve bir rüzgâr bayrağı', 'The nose strut and its two wheels': 'Burun ayağı ve iki tekerleği', 'The middle of the wing and the nose plate': 'Kanadın ortası ve burun plakası',
    'The main wheels and their struts': 'Ana tekerlekler ve ayakları', 'The wings': 'Kanatlar',
    'The belly': 'Gövdenin altı', 'Stripes and tips for the wings': 'Kanatların şeritleri ve uçları',
    'A red and a green light': 'Bir kırmızı, bir yeşil ışık', 'The wall behind the seat and the tail end': 'Koltuğun arkasındaki duvar ve kuyruğun ucu',
    'The cockpit sides and the seat': 'Pilot yerinin yanları ve koltuk', 'The engine': 'Motor', 'The cream edges and the slope behind the seat': 'Krem kenarlar ve koltuğun arkasındaki eğim',
    'The engine cover': 'Motor kapağı', 'The tail plane': 'Yatay kuyruk', 'The tail fin': 'Dikey kuyruk', 'The steering wheel, the windscreen and the propeller': 'Direksiyon, ön cam ve pervane',
    // version 13 (Big Ben)
    'Two big paving plates': 'İki büyük taş döşeme plakası', 'The front strip and the path': 'Ön şerit ve yol', 'Smooth tiles for the path': 'Yol için düz karolar',
    'Two gate posts of stone': 'Taştan iki kapı direği', 'Railings at the front': 'Öndeki korkuluklar', 'Railings on the west side': 'Batı tarafındaki korkuluklar',
    'Railings on the east side': 'Doğu tarafındaki korkuluklar', 'Four lamp posts': 'Dört sokak lambası direği', 'Their lamps': 'Direklerin lambaları',
    'Six round bushes': 'Altı yuvarlak çalı', 'The doorway and a first stair plate': 'Kapı ve merdivenin ilk plakası', 'The plinth in front, and a second stair plate': 'Öndeki kaide ve merdivenin ikinci plakası',
    'The plinth round the back': 'Arkadan dolanan kaide', 'The base, course #': 'Taban, #. sıra',
    'Spiral stair, first landing': 'Döner merdiven, birinci sahanlık', 'Spiral stair, first landing: the corner step': 'Döner merdiven, birinci sahanlık: köşedeki basamak',
    'Spiral stair, second landing': 'Döner merdiven, ikinci sahanlık', 'Spiral stair, second landing: the corner step': 'Döner merdiven, ikinci sahanlık: köşedeki basamak',
    'Spiral stair, third landing': 'Döner merdiven, üçüncü sahanlık', 'Spiral stair, third landing: the corner step': 'Döner merdiven, üçüncü sahanlık: köşedeki basamak',
    'Spiral stair, fourth landing': 'Döner merdiven, dördüncü sahanlık', 'Spiral stair, fourth landing: the corner step': 'Döner merdiven, dördüncü sahanlık: köşedeki basamak',
    'Spiral stair, fifth landing': 'Döner merdiven, beşinci sahanlık', 'Spiral stair, fifth landing: the corner step': 'Döner merdiven, beşinci sahanlık: köşedeki basamak',
    'Spiral stair: the last landing': 'Döner merdiven: son sahanlık', 'Round buttresses': 'Yuvarlak payandalar', 'A string course over the base': 'Tabanın üstüne taş silme',
    'Two lanterns beside the door': 'Kapının iki yanına fener', 'A band of bricks': 'Bir sıra tuğla kuşak',
    'Small battlements on the base, back half': 'Tabanın üstündeki küçük mazgallar, arka yarı',
    'Small battlements on the base, front half': 'Tabanın üstündeki küçük mazgallar, ön yarı', 'The lower shaft: four window strips': 'Alt gövde: dört pencere şeridi',
    'The lower shaft: stone columns, back half': 'Alt gövde: taş sütunlar, arka yarı', 'The lower shaft: stone columns, front half': 'Alt gövde: taş sütunlar, ön yarı',
    'The lower shaft: dark strips, back half': 'Alt gövde: koyu şeritler, arka yarı', 'The lower shaft: dark strips, front half': 'Alt gövde: koyu şeritler, ön yarı',
    'The upper shaft: four window strips': 'Üst gövde: dört pencere şeridi', 'The upper shaft: stone columns, back half': 'Üst gövde: taş sütunlar, arka yarı',
    'The upper shaft: stone columns, front half': 'Üst gövde: taş sütunlar, ön yarı', 'The upper shaft: dark strips, back half': 'Üst gövde: koyu şeritler, arka yarı',
    'The upper shaft: dark strips, front half': 'Üst gövde: koyu şeritler, ön yarı',
    'A band over the windows, and a plate on the landing': 'Pencerelerin üstüne kuşak ve sahanlığa bir plaka',
    'The rest of the band, and a long plate': 'Kuşağın geri kalanı ve uzun bir plaka', 'The flight up to the clock room': 'Saat odasına çıkan merdiven kolu',
    'A dark line round the top of the shaft': 'Gövdenin tepesine çepeçevre koyu bir çizgi', 'Corbels under the clock, back half': 'Saatin altındaki konsollar, arka yarı',
    'Corbels under the clock, front half': 'Saatin altındaki konsollar, ön yarı', 'The floor of the clock room': 'Saat odasının zemini',
    'Two small plates beside the stairs': 'Merdivenin yanına iki küçük plaka', 'Stairs to the belfry: the first flight': 'Çan katına çıkan merdiven: ilk kol',
    'Stairs to the belfry: the second flight': 'Çan katına çıkan merdiven: ikinci kol', 'The clock faces to the north and west': 'Kuzey ve batı saat kadranları',
    'The clock faces to the south and east': 'Güney ve doğu saat kadranları', 'Columns at the north-west corner': 'Kuzeybatı köşesindeki sütunlar',
    'Columns at the north-east corner': 'Kuzeydoğu köşesindeki sütunlar', 'Columns at the south-west corner': 'Güneybatı köşesindeki sütunlar',
    'Columns at the south-east corner': 'Güneydoğu köşesindeki sütunlar', 'The edge of the belfry floor': 'Çan katı zemininin kenarı',
    'The floor of the belfry': 'Çan katının zemini', 'The great bell': 'Büyük çan', 'The belfry, north side: columns and railings': 'Çan katı, kuzey: sütunlar ve korkuluklar',
    'The belfry, west side: columns and railings': 'Çan katı, batı: sütunlar ve korkuluklar',
    'The belfry, east side: columns and railings': 'Çan katı, doğu: sütunlar ve korkuluklar',
    'The belfry, south side: columns and railings': 'Çan katı, güney: sütunlar ve korkuluklar', 'The belfry: four corner posts': 'Çan katı: dört köşe direği',
    'The arches of the belfry, back half': 'Çan katının kemerleri, arka yarı', 'The arches of the belfry, front half': 'Çan katının kemerleri, ön yarı',
    'The golden cornice': 'Altın rengi korniş', 'The lower roof, back half': 'Alt çatı, arka yarı', 'The lower roof, front half': 'Alt çatı, ön yarı',
    'Small spires on the corners': 'Köşelere küçük kuleler', 'The floor of the lantern': 'Fener bölümünün zemini', 'The lantern, back half': 'Fener bölümü, arka yarı',
    'The lantern, front half': 'Fener bölümü, ön yarı', 'The roof of the lantern': 'Fener bölümünün çatısı', 'The upper roof': 'Üst çatı',
    'Four more small spires': 'Dört küçük kule daha', 'The point of the roof and the gold finial': 'Çatının sivri ucu ve altın alem'
  };
  // the storeys of Galata Kulesi share their step titles
  [['Ground floor', 'Zemin kat'], ['First floor', 'Birinci kat'], ['Second floor', 'İkinci kat'], ['Arcade', 'Kemerli kat'], ['Third floor', 'Üçüncü kat']].forEach(function (f) {
    var e = f[0], t = f[1];
    STEP_TR[e + ', lining #: back and left'] = t + ', #. iç sıra: arka ve sol'; STEP_TR[e + ', lining #: front and right'] = t + ', #. iç sıra: ön ve sağ';
    STEP_TR[e + ': course # at the back'] = t + ': arkada #. sıra';
    STEP_TR[e + ', stairs: the first flight'] = t + ', merdiven: ilk kol'; STEP_TR[e + ', stairs: the second flight'] = t + ', merdiven: ikinci kol';
    STEP_TR[e + ': a flat ring on top'] = t + ': üste düz bir halka';
    STEP_TR[e + ': the next floor, back half'] = t + ': üst katın zemini, arka yarı'; STEP_TR[e + ': the next floor, front half'] = t + ': üst katın zemini, ön yarı';
    STEP_TR[e + ': half rings'] = t + ': yarım halkalar'; STEP_TR[e + ': quarter rings'] = t + ': çeyrek halkalar'; STEP_TR[e + ': half rings again'] = t + ': yine yarım halkalar';
    STEP_TR[e + ': windows'] = t + ': pencereler'; STEP_TR[e + ': the last half rings'] = t + ': son yarım halkalar';
    STEP_TR[e + ', course #'] = t + ', #. sıra';   // version 7 (Belém Tower)
  });
  function stepTitleTr(title) {
    var m = /^(.*) \((\d+) of (\d+)\)$/.exec(String(title)), base = m ? m[1] : String(title), nums = [];
    var key = base.replace(/\d+/g, function (d) { nums.push(d); return '#'; });
    var t = STEP_TR[key]; if (t == null) return null;
    var i = 0; t = t.replace(/#/g, function () { return nums[i++]; });
    return m ? t + ' (' + m[2] + '/' + m[3] + ')' : t;
  }
  var CHAPTER_TR = {
    'Foundation': 'Temel', 'Walls': 'Duvarlar', 'Gate arch': 'Kapı kemeri', 'Wall walk': 'Sur yolu', 'Tower': 'Kule', 'Roof and details': 'Çatı ve detaylar',
    'South wall and gate': 'Güney duvarı ve kapı', 'West wall': 'Batı duvarı', 'North wall': 'Kuzey duvarı', 'East wall and the well': 'Doğu duvarı ve kuyu',
    'Corner towers': 'Köşe kuleleri', 'Courtyard': 'Avlu', 'Keep: the great hall': 'İç kale: büyük salon', 'Keep: the upper floor': 'İç kale: üst kat',
    'Tower tops': 'Kule tepeleri', 'Keep roof and details': 'İç kale çatısı ve detaylar',
    'The islet': 'Adacık', 'The ground floor': 'Zemin kat', 'The red roof': 'Kırmızı çatı', 'The tower': 'Kule', 'The top of the tower': 'Kulenin tepesi',
    'The balcony': 'Balkon', 'The kiosk': 'Köşk', 'The dome and the flag': 'Kubbe ve bayrak',
    'The square': 'Meydan', 'The first floor': 'Birinci kat', 'The second floor': 'İkinci kat', 'The arched windows': 'Kemerli pencereler', 'The top storey': 'En üst kat',
    'The roof': 'Çatı',
    'The rocks': 'Kayalar', 'The bastion': 'Tabya', 'The cloister': 'İç avlu', 'The deck': 'Tabyanın terası', 'The loggia': 'Kapalı balkon',
    'The third floor': 'Üçüncü kat', 'The battlements': 'Mazgallar', 'The top': 'Tepe',
    'The polder': 'Polder', 'The brick base': 'Tuğla taban', 'The thatched body': 'Sazlı gövde', 'The top of the body': 'Gövdenin üstü',
    'The cap and the sails': 'Başlık ve kanatlar', 'Bridge and reeds': 'Köprü ve sazlar',
    'The Field of Miracles': 'Mucizeler Meydanı', 'The first and second galleries': 'Birinci ve ikinci galeriler', 'The third gallery': 'Üçüncü galeri',
    'The fourth and fifth galleries': 'Dördüncü ve beşinci galeriler', 'The top gallery': 'En üst galeri', 'The bell chamber': 'Çan odası',
    'The slipway': 'Kızak', 'The hull': 'Gövde', 'Wheelhouse and details': 'Kaptan köşkü ve detaylar',
    'The garage': 'Garaj', 'Wheels and body': 'Tekerlekler ve gövde', 'Hood and windscreen': 'Kaput ve ön cam',
    'The stone base': 'Taş taban', 'The lower shaft': 'Alt gövde', 'The upper shaft': 'Üst gövde', 'The clock': 'Saat', 'The belfry': 'Çan katı',   // version 13
    'The hangar': 'Hangar', 'The plane': 'Uçak'
  };
  var BUILDING_TR = {
    gatehouse: { name: 'Kale kapısı', nameAcc: 'Kale kapısını',
      blurb: 'Yüksek kemerli, mazgallı bir sur yolu ve sivri kırmızı çatılı bir kulesi olan taş bir kale kapısı.' },
    castle: { name: 'Küçük kale', nameAcc: 'Küçük kaleyi',
      blurb: 'Dört köşe kulesi, bir kapısı, büyük salonlu ve dik kırmızı çatılı bir iç kalesi ve çepeçevre dolaşan bir sur yolu olan surlu bir kale.' },
    kizkulesi: { name: 'Kız Kulesi', nameAcc: 'Kız Kulesi’ni',
      blurb: 'Adacığının üstünde İstanbul’un Kız Kulesi: alçak beyaz bir yapı, çevresi balkonla dolanan sağlam bir taş kule, sekiz köşeli bir köşk ve kırmızı bayraklı kurşun bir kubbe.',
      info: {
        title: 'Kız Kulesi', subtitle: 'Üsküdar · İstanbul',
        photoCredit: 'Fotoğraf 2021–2023 restorasyonundan önce çekildi',
        facts: [['Nerede', 'Boğaz’da, Üsküdar’ın yaklaşık 200\u00a0m açığındaki bir adacıkta'], ['Yükseklik', 'Bayrak direğiyle birlikte 25 metreden yüksek'], ['Restorasyon', '2021–2023; yeniden ziyarete açık']],
        text: [
          'Kız Kulesi, İstanbul’un Avrupa ve Asya yakaları arasında, Boğaz’ın güney girişindeki küçücük bir adacıkta durur.',
          'Adacık yaklaşık 2.400 yıldır kullanılıyor. Önce Karadeniz’den gelen gemiler için bir uğrak yeri oldu. 12. yüzyılda bir Bizans imparatoru buraya bir kule yaptırdı; boğazdan kimlerin geçeceğini denetlemek için kuleden karşı kıyıya bir zincir gerildi.',
          'Osmanlılar döneminde önce gözetleme kulesi, sonra deniz feneri, 1829’da da karantina istasyonu oldu. Daha önceki kuleleri 1509’daki bir deprem ve 1721’deki bir yangın yıktı. Bugünkü taş kule 18. yüzyıldan kalmadır; Sultan II. Mahmud onu 1832’de onarttı.',
          'Adını bir efsaneden alır. Bir imparatora, kızını bir yılanın öldüreceği söylenir; imparator da kızını korumak için onu bu kuleye kapatır. Ama bir meyve sepetine gizlenen yılan yine de kıza ulaşır.',
          'Kule, iki yıllık bir restorasyonla ahşap balkonu ve kurşun kubbesiyle 19. yüzyıl başındaki görünümüne kavuştu ve Mayıs 2023’te yeniden açıldı.'
        ]
      } },
    galata: { name: 'Galata Kulesi', nameAcc: 'Galata Kulesi’ni',
      blurb: 'İstanbul’un Cenevizlilerden kalma yuvarlak kulesi: sade bir taş gövde, kemerli pencerelerden bir halka, çepeçevre bir balkon ve altın uçlu, dik, koyu bir külah.',
      info: {
        title: 'Galata Kulesi', subtitle: 'Beyoğlu · İstanbul',
        photoCredit: 'Fotoğraf: A.Savin, WikiPhoto.Space',
        facts: [['Nerede', 'Beyoğlu’nda, Haliç’e bakan bir tepede'], ['Yükseklik', 'Çatının ucuna kadar yaklaşık 63\u00a0m'], ['Yapım', '1348, Cenevizliler tarafından']],
        text: [
          'Galata Kulesi, Galata tepesinde Haliç’e, tarihî yarımadaya ve Boğaz’a bakan yuvarlak bir taş kuledir.',
          'Cenevizli tüccarlar onu 1348’de, ticaret kolonilerini çevreleyen surların en yüksek noktası olarak yaptı. Ona İsa Kulesi adını verdiler; kule, şehrin en yüksek yapısıydı. Duvarlarının kalınlığı neredeyse dört metredir.',
          'Osmanlı döneminde bekçiler buradan, aşağıdaki ahşap şehirde çıkan yangınları gözlerdi. Kule yangınlardan ve fırtınalardan birçok kez zarar gördü: 1875’te bir fırtına külah biçimli çatıyı yıktı ve kule, çatısı 1960’larda yeniden yapılana kadar doksan yıl çatısız kaldı.',
          'Ünlü bir hikâyeye göre 17. yüzyılda Hezârfen Ahmed Çelebi, kendi yaptığı kanatlarla kulenin tepesinden atladı ve Boğaz’ın üzerinden süzülerek Üsküdar’a ulaştı.',
          'Kule, 2020’deki restorasyonun ardından müze olarak yeniden açıldı. Çatının altındaki dar balkondan bütün İstanbul’u görebilirsin.'
        ]
      } },
    belem: { name: 'Belém Kulesi', nameAcc: 'Belém Kulesi’ni',
      blurb: 'Lizbon’un nehir kıyısındaki kulesi: gemi pruvası gibi suya uzanan alçak bir tabya, yuvarlak gözcü kuleleri, kalkan biçimli mazgallar ve tepede daralan, kapalı balkonlu ince bir kule.',
      info: {
        title: 'Belém Kulesi', subtitle: 'Torre de Belém · Lizbon, Portekiz',
        facts: [['Nerede', 'Lizbon’un Belém semtinde, Tejo Nehri kıyısında'], ['Yükseklik', 'Yaklaşık 30 m; tabyanın üstünde dört kat'], ['Yapım', 'Yaklaşık 1514–1519, Kral I. Manuel için']],
        text: [
          'Belém Kulesi, Lizbon’da Tejo Nehri’nin kıyısında, gemilerin Atlas Okyanusu’na açıldığı yerde durur.',
          'Kral I. Manuel onu yaklaşık 1514–1519 arasında, Lizbon limanının girişini korumak için yaptırdı. Askerî mimar Francisco de Arruda, toplar için alçak bir tabyayı yaklaşık 30 metre yüksekliğinde dört katlı bir kuleyle birleştirdi.',
          'Kule, açık renkli lioz kireçtaşından, Portekiz’in büyük deniz yolculukları çağına özgü süslü Manuelin üslubuyla yapıldı: taşa oyulmuş halatlar, haçlar ve kalkanlar, küçük kubbeli gözcü kuleleri ve açık balkonlar.',
          'Denizciler için yola çıkarken gördükleri son, dönerken gördükleri ilk yerdi. Yapıldığında nehirdeki küçük bir adada duruyordu; kıyı zamanla ona doğru ilerledi. Yüzyıllar içinde gümrük noktası, deniz feneri ve hapishane olarak da kullanıldı.',
          '1983’ten beri, yakınındaki Jerónimos Manastırı ile birlikte UNESCO Dünya Mirası Listesi’nde.'
        ]
      } },
    windmill: { name: 'Kinderdijk yel değirmeni', nameAcc: 'Kinderdijk yel değirmenini',
      blurb: 'Kanal kıyısında bir Hollanda polder değirmeni: alçak bir tuğla taban, tekne biçimli bir başlığa doğru daralan koyu sazlı bir gövde ve dört dev kafes kanat.',
      info: {
        title: 'Kinderdijk Yel Değirmeni', subtitle: 'Kinderdijk · Güney Hollanda, Hollanda',
        facts: [['Nerede', 'Alblasserwaard polderinde, Lek ve Noord nehirlerinin birleştiği yerde'], ['Yapım', '1738 ve 1740; 19 değirmen hâlâ ayakta'], ['Görevi', 'Alçak arazideki suyu dışarı pompalamak']],
        text: [
          'Kinderdijk yel değirmenleri, Hollanda’da alçak ve dümdüz bir arazide, kanalların kıyısında sıra sıra durur. On dokuz değirmen, ülkedeki en büyük eski yel değirmeni topluluğudur.',
          'Bu arazinin büyük bölümü çevresindeki nehirlerden daha alçaktadır; bu yüzden suyun sürekli dışarı atılması gerekir. Değirmenler 1738 ve 1740’ta bu iş için yapıldı: rüzgâr kanatları döndürür, kanatlar da suyu daha yüksekteki bir havuza iten büyük bir çarkı çevirir; su oradan nehre akar.',
          'İki tür değirmen vardır. Nederwaard’daki sekiz değirmen yuvarlaktır ve tuğladan yapılmıştır; Overwaard’dakiler sekiz köşelidir ve sazla kaplıdır. Tepedeki başlık, kanatlar rüzgârı karşılasın diye döndürülebilir. Değirmenciler aileleriyle birlikte değirmenin içinde yaşardı.',
          '20. yüzyılda bu işi motorlu pompa istasyonları devraldı; ama değirmenler çalışır durumda tutuluyor ve bazıları hâlâ dönüyor.',
          'Kinderdijk 1997’den beri UNESCO Dünya Mirası Listesi’nde. Adı “çocuk seddi” anlamına gelir.'
        ]
      } },
    bigben: { name: 'Big Ben', nameAcc: 'Big Ben’i',
      blurb: 'Londra’nın saat kulesi: uzun pencere şeritli ince bir taş gövde, dört büyük beyaz kadran, dört yanı açık bir çan katı ve altın uçlu, dik, koyu bir çatı.',
      info: {
        title: 'Big Ben', subtitle: 'Londra · İngiltere, Birleşik Krallık',
        facts: [['Nerede', 'Westminster Sarayı’nın kuzey ucunda, Thames Nehri kıyısında'], ['Yapım', '1843 – 1859'], ['Yükseklik', 'Yaklaşık 96\u00a0m']],
        text: [
          'Big Ben, Britanya Parlamentosu’nun toplandığı Westminster Sarayı’nın büyük saat kulesine çoğu insanın verdiği addır. Aslında Big Ben, kulenin içindeki en büyük çanın takma adıdır. Kulenin kendi adı 2012’ye kadar Saat Kulesi’ydi; o yıl, Kraliçe II. Elizabeth’in tahta çıkışının 60. yılı onuruna Elizabeth Kulesi oldu.',
          'Eski saray 1834’te yandı. Yenisini Charles Barry tasarladı; saat kulesini ise Augustus Pugin, neogotik üslupta çizdi. Saat 31 Mayıs 1859’da çalışmaya başladı, büyük çan da saat başlarını ilk kez o yılın temmuz ayında çaldı.',
          'Dört kadranın her biri yaklaşık yedi metre çapındadır ve yüzlerce parça beyaz camdan yapılmıştır. Yelkovanların uzunluğu dört metreyi geçer. Saat, dakikliğiyle ünlüdür: sarkacı, üzerine eski penny paraları eklenerek ya da alınarak ayarlanır.',
          'Büyük çan on üç tondan ağırdır. İlk çalınışından kısa süre sonra çatladı; bu yüzden çekiç başka bir yerine vursun diye çevrildi ve ona daha hafif bir çekiç takıldı. O günden beri biraz farklı bir sesle çalar. Çeyrek saatleri dört küçük çan haber verir.',
          'Kule 2017’den 2022’ye kadar tarihinin en büyük onarımından geçti; akreple yelkovan ve kadranların çerçeveleri yeniden özgün rengine, Prusya mavisine boyandı. Westminster Sarayı 1987’den beri UNESCO Dünya Mirası Listesi’nde.'
        ]
      } },
    car: { name: 'Küçük araba', nameAcc: 'Küçük arabayı',
      blurb: 'Üstü açık, koruma demirli, kocaman siyah tekerlekli sevimli, sarı küçük bir araba: önce garajda kur, sonra onunla şehirde dolaş.' },
    plane: { name: 'Küçük uçak', nameAcc: 'Küçük uçağı',
      blurb: 'Uzun krem kanatlı, üstü açık, pervaneli küçük turuncu bir uçak: önce hangarda kur, sonra onunla ülkeden ülkeye uç.' },
    boat: { name: 'Balıkçı teknesi', nameAcc: 'Balıkçı teknesini',
      blurb: 'Mavi gövdeli, kırmızı şeritli ve açık kaptan köşklü küçük bir balıkçı teknesi: önce kızakta kur, sonra onunla şehrin çevresinde denize açıl.' },
    pisa: { name: 'Pisa Kulesi', nameAcc: 'Pisa Kulesi’ni',
      blurb: 'Pisa’nın mermer çan kulesi: kör kemerli bir zemin kat, ince sütunlar üstünde altı sıra açık galeri ve tepede küçük bir çan odası; şehirde eğik durur.',
      info: {
        title: 'Pisa Kulesi', subtitle: 'Pisa · Toskana, İtalya',
        facts: [['Nerede', 'Pisa Katedrali’nin yanında, Piazza dei Miracoli’de'], ['Yapım', '1173 – 1372'], ['Yükseklik', 'Yaklaşık 56 m, sekiz kat']],
        text: [
          'Pisa Kulesi, şehrin katedralinin çan kulesidir. Beyaz mermerden yuvarlak bir kuledir ve sekiz katı vardır: zemin kat, altı sıra açık galeri ve en üstte yedi çanın bulunduğu çan odası.',
          'Yapımına 1173’te başlandı. Birkaç yıl sonra, daha yalnızca alt katlar tamamlanmışken kule bir yanına doğru batmaya başladı; çünkü altındaki zemin yumuşak kil ve kumdan oluşur. Çalışmalar neredeyse yüz yıl durdu ve bu uzun ara toprağın oturmasını sağladı; yoksa kule büyük olasılıkla yıkılırdı.',
          'Ustalar işe yeniden başladığında, kuleyi düzeltmek için yeni katları alçak tarafta biraz daha yüksek yaptılar; bu yüzden kule aslında hafifçe kavislidir. Yapımı, başlandıktan neredeyse iki yüz yıl sonra, 1372’de tamamlandı.',
          'Eğim yüzyıllar boyunca arttı. 1990’da kule ziyarete kapatıldı ve mühendisler yüksek tarafın altından dikkatle toprak aldılar. Kule yaklaşık 45 santimetre geri doğruldu ve 2001’de yeniden açıldı. Bugün yaklaşık dört derece eğiktir.',
          'Kule; katedral ve vaftizhaneyle birlikte, 1987’den beri UNESCO Dünya Mirası Listesi’nde olan Piazza dei Miracoli’de, yani “Mucizeler Meydanı”nda durur.'
        ]
      } }
  };
  BUILDINGS.forEach(function (b) {
    var t = BUILDING_TR[b.id]; if (!t) return;
    setTr(b, { name: t.name, nameAcc: t.nameAcc, blurb: t.blurb });
    if (b.info && t.info) setTr(b.info, t.info);
    b.chapters.forEach(function (ch) {
      if (CHAPTER_TR[ch.name]) setTr(ch, { name: CHAPTER_TR[ch.name] });
      ch.steps.forEach(function (st) { var tt = stepTitleTr(st.title); if (tt) setTr(st, { title: tt }); });
    });
  });
  var PLOT_TR = { 'Castle gatehouse': 'Kale kapısı', 'Small castle': 'Küçük kale', 'Galata Kulesi': 'Galata Kulesi', 'Kız Kulesi': 'Kız Kulesi',
    'Coming soon': 'Yakında', 'Fortress hill (coming later)': 'Kale tepesi (daha sonra gelecek)', 'Belém Tower': 'Belém Kulesi',
    'Kinderdijk windmill': 'Kinderdijk yel değirmeni', 'Leaning Tower of Pisa': 'Pisa Kulesi', 'Boatyard': 'Tersane', 'Garage': 'Garaj', 'Hangar': 'Hangar', 'Big Ben': 'Big Ben', 'Empty plot': 'Boş arsa' };
  [TOWN14].concat(CITIES).forEach(function (c) { c.plots.forEach(function (p) { if (PLOT_TR[p.name]) setTr(p, { name: PLOT_TR[p.name] }); }); });
  var CITY_TR = { home: 'Başlangıç Kasabası', tr: 'Türkiye', pt: 'Portekiz', nl: 'Hollanda', it: 'İtalya', en: 'İngiltere' };
  CITIES.forEach(function (c) { setTr(c, { name: CITY_TR[c.id] }); });

  // version 15: cityPieces, cityOccupancy and plotAt take the map (its id or the map; without one: Home Town)
  function plotAt(x, z, city) {
    var CITY = cityArg(city);
    for (var i = 0; i < CITY.plots.length; i++) { var p = CITY.plots[i]; if (x >= p.x && x < p.x + p.w && z >= p.z && z < p.z + p.d) return p; }
    return null;
  }
  function setPieces(state, id) {
    if (!state || typeof state !== 'object') return [];
    var q = state.sets && typeof state.sets === 'object' ? state.sets[id] : null;
    if (q && Array.isArray(q.pieces)) return q.pieces;
    if (!state.sets && id === (state.building || 'gatehouse') && Array.isArray(state.pieces)) return state.pieces;   // a version 1 state
    return [];
  }
  // [{ plot, building, pieces, ox, oy, oz }] for the plots whose set has at least one brick (piece coordinates + (ox, oy, oz) = city studs / layers)
  function cityPieces(state, city) {
    var out = [], CITY = cityArg(city);
    CITY.plots.forEach(function (p) {
      if (!p.set) return;
      var b = buildingById(p.set), ps = plotPieces(state, p);
      if (b && ps.length) out.push({ plot: p, building: b, pieces: ps, ox: p.x, oy: p.y || 0, oz: p.z });
    });
    return out;
  }
  // collision over the whole city, built once per change of the sets' bricks and answered from typed arrays
  var cityCache = {};   // per map (version 15)
  function cityKey(state, CITY) {
    return CITY.plots.map(function (p) {
      if (!p.set) return null;
      var ps = setPieces(state, p.set), last = ps[ps.length - 1];
      return { ref: ps, n: ps.length, last: last ? last.k + last.x + ',' + last.y + ',' + last.z : '' };
    });
  }
  function sameKey(a, b) {
    for (var i = 0; i < a.length; i++) { var x = a[i], y = b[i]; if (!x !== !y) return false; if (x && (x.ref !== y.ref || x.n !== y.n || x.last !== y.last)) return false; }
    return true;
  }
  function cityOccupancy(state, force, city) {
    var CITY = cityArg(city), key = cityKey(state, CITY), had = cityCache[CITY.id];
    if (!force && had && sameKey(had.key, key)) return had.api;
    var W = CITY.size.w, D = CITY.size.d, WW = CITY.waterWall;
    var ground = new Int16Array(W * D), wet = new Uint8Array(W * D), plotIx = new Int8Array(W * D).fill(-1), top = new Int16Array(W * D).fill(-1);
    function fill(r, f) { for (var z = Math.max(0, r.z); z < Math.min(D, r.z + r.d); z++) for (var x = Math.max(0, r.x); x < Math.min(W, r.x + r.w); x++) f(x + W * z); }
    CITY.water.forEach(function (r) { fill(r, function (i) { wet[i] = 1; }); });
    CITY.hills.forEach(function (r) { fill(r, function (i) { if (r.y > ground[i]) ground[i] = r.y; }); });
    var occs = [];
    CITY.plots.forEach(function (p, pi) {
      fill(p, function (i) { plotIx[i] = pi; if ((p.y || 0) > ground[i]) ground[i] = p.y || 0; });
      var ps = p.set ? plotPieces(state, p) : [];
      occs[pi] = ps.length ? walkOccupancy(ps) : null;
    });
    for (var z = 0; z < D; z++) for (var x = 0; x < W; x++) {
      var i = x + W * z, t = ground[i] - 1, pi = plotIx[i];
      if (wet[i]) { top[i] = -1; continue; }
      var o = pi >= 0 ? occs[pi] : null;
      if (o) {
        var p = CITY.plots[pi], lx = x - p.x, lz = z - p.z, oy = p.y || 0;
        if (lx < GX && lz < GZ) for (var y = GY - 1; y >= 0; y--) if (o[cidx(lx, y, lz)] >= 0) { t = Math.max(t, y + oy); break; }
      }
      top[i] = t;
    }
    function solidAt(x, y, z) {
      x = Math.floor(x); y = Math.floor(y); z = Math.floor(z);
      if (x < 0 || z < 0 || x >= W || z >= D) return y < 0;
      var i = x + W * z;
      if (wet[i]) return y < WW;
      if (y < ground[i]) return true;
      if (y > top[i]) return false;
      var pi = plotIx[i], o = pi >= 0 ? occs[pi] : null;
      if (!o) return false;
      var p = CITY.plots[pi], lx = x - p.x, ly = y - (p.y || 0), lz = z - p.z;
      if (lx >= GX || lz >= GZ || ly < 0 || ly >= GY) return false;
      return o[cidx(lx, ly, lz)] >= 0;
    }
    var api = {
      solid: solidAt,
      top: function (x, z) { x = Math.floor(x); z = Math.floor(z); if (x < 0 || z < 0 || x >= W || z >= D) return -1; return top[x + W * z]; },
      water: function (x, z) { x = Math.floor(x); z = Math.floor(z); return x >= 0 && z >= 0 && x < W && z < D && wet[x + W * z] === 1; },
      ground: function (x, z) { x = Math.floor(x); z = Math.floor(z); return x >= 0 && z >= 0 && x < W && z < D ? ground[x + W * z] : 0; },
      plotAt: function (x, z) { return plotAt(x, z, CITY); }
    };
    cityCache[CITY.id] = { key: key, api: api };
    return api;
  }


  /* ---------------- version 10: vehicles ----------------
     A set with `vehicle` is a vehicle when it is finished (the same condition as the home card's "Finished": every brick of the booklet
     placed where it belongs, in its colour). Its pieces from vehicle.from on (matched to what the player placed) then leave the plot. */
  function finished(building, pieces) {
    if (!building || !Array.isArray(pieces) || !pieces.length) return false;
    var pr = progress(building, pieces); return pr.total > 0 && pr.done === pr.total;
  }
  // -> { idx: [indices into pieces: the vehicle], rest: [the other pieces (they stay on the plot)], shift: [dx, dz] } or null
  function vehicleParts(building, pieces) {
    if (!building || !building.vehicle || !finished(building, pieces)) return null;
    var m = matchAll(building, pieces), from = building.vehicle.from | 0, idx = [], mine = {};
    for (var e = from; e < building.pieces.length; e++) if (m.res[e]) { idx.push(m.res[e].placed); mine[m.res[e].placed] = 1; }
    idx.sort(function (a, b) { return a - b; });
    return { idx: idx, rest: pieces.filter(function (p, i) { return !mine[i]; }), shift: m.shift };
  }
  // the pieces that stand on a plot: all of its set's pieces, less a finished vehicle (which is out in the sea)
  var _vpMemo = { ref: null, n: -1, last: null, out: null };
  function plotPieces(state, p) {
    var ps = p && p.set ? setPieces(state, p.set) : [], b = p && p.set ? buildingById(p.set) : null;
    if (!b || !b.vehicle || ps.length < b.pieces.length) return ps;
    var last = ps[ps.length - 1];
    if (_vpMemo.ref === ps && _vpMemo.n === ps.length && _vpMemo.last === last) return _vpMemo.out;
    var vp = vehicleParts(b, ps), out = vp ? vp.rest : ps;
    _vpMemo = { ref: ps, n: ps.length, last: last, out: out };
    return out;
  }
  // a vehicle's place from the state (or its home berth), only while its set is finished; else null (it stands on its slipway)
  function vehicleState(state, id) {
    var b = buildingById(id); if (!b || !b.vehicle) return null;
    if (!finished(b, setPieces(state, id))) return null;
    var v = state && state.vehicles && state.vehicles[id];
    return v && isFinite(v.x) && isFinite(v.z) && isFinite(v.yaw) ? v : vehicleHome(b);
  }

  /* The sea a boat sails on: a distance field over CITY.sea (and a margin round it), 2 samples a stud. A sample is water when it lies in
     CITY.water, or in the open sea outside the city (east of its edge, or north or south of it east of the shore line x = sea.x).
     dist(x, z) = how far (studs) the nearest sample that is not water is (Euclidean distance transform). */
  var seaCache = {};   // per map (version 16)
  function seaField(city) {
    var CITY = cityArg(city); if (seaCache[CITY.id]) return seaCache[CITY.id];
    if (!CITY.sea) return (seaCache[CITY.id] = { at: function () { return 0; }, grad: function () { return [0, 0]; }, water: function () { return false; } });   // no water: a boat fits nowhere
    // water that touches the map's edge goes on outside it (as render.js draws it)
    var wide = CITY.water.map(function (r) { var a = r.x <= 0 ? -1e4 : r.x, b = r.z <= 0 ? -1e4 : r.z; return r4(a, b, (r.x + r.w >= CITY.size.w ? 1e4 : r.x + r.w) - a, (r.z + r.d >= CITY.size.d ? 1e4 : r.z + r.d) - b); });
    var SA = CITY.sea, RS = 2, M = 8, x0 = SA.x - M, z0 = SA.z - M, W = (SA.w + 2 * M) * RS, D = (SA.d + 2 * M) * RS, INF = 1e9;
    var wet = new Uint8Array(W * D), f = new Float64Array(W * D), i, x, z;
    function water(cx, cz) {
      if (cx < SA.x) return false;
      for (var f = 0; f < CITY.floats.length; f++) { var q = CITY.floats[f]; if (cx >= q.x && cx < q.x + q.w && cz >= q.z && cz < q.z + q.d) return false; }   // version 15: the buoys and the sign at the sea exit
      for (var k = 0; k < wide.length; k++) { var r = wide[k]; if (cx >= r.x && cx < r.x + r.w && cz >= r.z && cz < r.z + r.d) return true; }
      return false;
    }
    for (z = 0; z < D; z++) for (x = 0; x < W; x++) { i = x + W * z; wet[i] = water(Math.floor(x0 + (x + 0.5) / RS), Math.floor(z0 + (z + 0.5) / RS)) ? 1 : 0; f[i] = wet[i] ? INF : 0; }
    // the exact squared Euclidean distance transform (Felzenszwalb and Huttenlocher), rows then columns, in samples
    function edt1(get, set, n) {
      var v = new Int32Array(n), zz = new Float64Array(n + 1), fq = new Float64Array(n), k = 0, q, sv;
      for (q = 0; q < n; q++) fq[q] = get(q);
      v[0] = 0; zz[0] = -INF; zz[1] = INF;
      for (q = 1; q < n; q++) {
        sv = ((fq[q] + q * q) - (fq[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
        while (sv <= zz[k]) { k--; sv = ((fq[q] + q * q) - (fq[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
        k++; v[k] = q; zz[k] = sv; zz[k + 1] = INF;
      }
      k = 0;
      for (q = 0; q < n; q++) { while (zz[k + 1] < q) k++; set(q, (q - v[k]) * (q - v[k]) + fq[v[k]]); }
    }
    for (z = 0; z < D; z++) edt1(function (q) { return f[q + W * z]; }, function (q, val) { f[q + W * z] = val; }, W);
    for (x = 0; x < W; x++) edt1(function (q) { return f[x + W * q]; }, function (q, val) { f[x + W * q] = val; }, D);
    var dist = new Float32Array(W * D);
    for (i = 0; i < W * D; i++) dist[i] = Math.sqrt(f[i]) / RS;
    function at(px, pz) {   // bilinear, in studs; outside the field: no water
      var gx = (px - x0) * RS - 0.5, gz = (pz - z0) * RS - 0.5, ix = Math.floor(gx), iz = Math.floor(gz);
      if (ix < 0 || iz < 0 || ix >= W - 1 || iz >= D - 1) return 0;
      var fx = gx - ix, fz = gz - iz, j = ix + W * iz;
      return (dist[j] * (1 - fx) + dist[j + 1] * fx) * (1 - fz) + (dist[j + W] * (1 - fx) + dist[j + W + 1] * fx) * fz;
    }
    function grad(px, pz) { var e = 0.3, gx = at(px + e, pz) - at(px - e, pz), gz = at(px, pz + e) - at(px, pz - e), l = Math.hypot(gx, gz) || 1; return [gx / l, gz / l]; }
    var out = { x0: x0, z0: z0, W: W, D: D, RS: RS, dist: dist, wet: wet, at: at, grad: grad, water: water };
    return (seaCache[CITY.id] = out);
  }
  /* The boat's pose: { x, z (the hull's plan centre, studs), yaw (walk.js convention: forward = (-sin yaw, -cos yaw)) }. The model's bow
     points to +x in set studs, so a set point (sx, sz) is at centre + (sx - cx) * forward + (sz - cz) * right, right = (cos yaw, -sin yaw). */
  function vehiclePoint(v, pose, sx, sz) {
    var a = sx - v.centre.x, b = sz - v.centre.z, fx = -Math.sin(pose.yaw), fz = -Math.cos(pose.yaw);
    return [pose.x + a * fx - b * fz, pose.z + a * fz + b * fx];
  }
  var HULL_GAP = 0.45;   // studs kept between a sample of the field that is not water and the hull's outline
  // the outline points that are too close to land (and how close): [] when the boat fits there
  function boatContacts(v, pose, city) {
    var F = seaField(city), out = [];
    for (var k = 0; k < v.outline.length; k++) {
      var q = vehiclePoint(v, pose, v.outline[k][0], v.outline[k][1]), d = F.at(q[0], q[1]);
      if (d < HULL_GAP) out.push({ x: q[0], z: q[1], d: d });
    }
    return out;
  }
  function boatFits(v, pose, city) { return boatContacts(v, pose, city).length === 0; }
  // how far the hull's centre is inside the soft border (the soft edges of the map's sea: north, east and south unless sea.soft names others),
  // less half the hull's length -> [[distance, inward x, inward z], ...]
  var SOFT = 16;
  function seaEdge(v, x, z, S) {
    var h = v.length / 2, soft = S.soft || 'nes', out = [];
    if (soft.indexOf('n') >= 0) out.push([z - S.z - h, 0, 1]);
    if (soft.indexOf('e') >= 0) out.push([S.x + S.w - x - h, -1, 0]);
    if (soft.indexOf('s') >= 0) out.push([S.z + S.d - z - h, 0, -1]);
    if (soft.indexOf('w') >= 0) out.push([x - S.x - h, 1, 0]);
    return out;
  }
  /* One physics step of a boat. st = { x, z, yaw, u (forward speed), s (sideways speed), w (turn rate) }, input = { f (-1..1 forward/back),
     r (-1..1 right/left turn) }. The speed eases toward f * top speed (gentle momentum), the boat turns only while moving (a little at
     rest), sideways drift dies away (the keel). Land: the step is tried as it is, then without the turn, then slid along the shore (the
     part of the motion into the land dropped); if nothing fits the boat stays where it was (it was in a place that fits). The soft
     border: near the north, east and south edges of the sea the motion outward fades to nothing and a gentle drift pushes the boat back.
     -> { hit: bool (touched land), slide: bool } */
  function boatStep(v, st, input, dt, city) {
    var f = clamp(num(input && input.f, 0), -1, 1), r = clamp(num(input && input.r, 0), -1, 1);
    var target = f >= 0 ? f * v.speed : f * v.back, u = st.u || 0, a;
    if (target > u) a = u < -0.05 ? v.brake : v.accel; else a = u > 0.05 ? (f < 0 ? v.brake : v.accel * 0.55) : v.accel;
    u = target > u ? Math.min(target, u + a * dt) : Math.max(target, u - a * dt);
    var steer = 0.18 + 0.82 * Math.min(1, Math.abs(u) / 4), wT = -r * v.turn * steer;
    var w = (st.w || 0) + (wT - (st.w || 0)) * (1 - Math.exp(-dt * 3.2));
    var s = (st.s || 0) * Math.exp(-dt * 2.2);
    var yaw = st.yaw + w * dt, fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = -fz, rz = fx;
    var vx = fx * u + rx * s, vz = fz * u + rz * s;
    // the soft border
    var CITY = cityArg(city); if (!CITY.sea) return { hit: false, slide: false };
    seaEdge(v, st.x, st.z, CITY.sea).forEach(function (q) {
      if (q[0] >= SOFT) return;
      var k = clamp(q[0] / SOFT, 0, 1), vin = vx * q[1] + vz * q[2];   // inward component
      if (vin < 0) { vx -= vin * q[1] * (1 - k * k); vz -= vin * q[2] * (1 - k * k); }
      var push = 1.6 * clamp(1 - q[0] / (SOFT * 0.5), 0, 1); vx += q[1] * push; vz += q[2] * push;
      var nu = vx * fx + vz * fz; if (Math.abs(nu) < Math.abs(u)) u = nu;   // held back: the boat really slows (its wake and motor too)
    });
    return moveVehicle(v, st, yaw, vx, vz, u, s, w, dt, boatGround(CITY));
  }
  /* version 11: the part of a step both vehicles share (the boat's code of version 10, unchanged): try the move; against an obstacle slide
     along it (the part of the motion into it dropped), else only turn, else stay (the old place fits); then the last guard. G is the ground
     of the vehicle's type: fits(v, pose), contacts(v, pose) -> [{x, z, d}], grad(x, z) (away from the obstacle), gap, guard(v, cand, st). */
  function moveVehicle(v, st, yaw, vx, vz, u, s, w, dt, G) {
    var res = { hit: false, slide: false };
    var cand = { x: st.x + vx * dt, z: st.z + vz * dt, yaw: yaw };
    if (!G.fits(v, cand)) {
      res.hit = true;
      var cs = G.contacts(v, cand), nx = 0, nz = 0, gap = G.gap;
      cs.forEach(function (c) { var g = G.grad(c.x, c.z); nx += g[0] * (gap - c.d + 0.05); nz += g[1] * (gap - c.d + 0.05); });
      var nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
      var vn = vx * nx + vz * nz, tx = vx - (vn < 0 ? vn * nx : 0), tz = vz - (vn < 0 ? vn * nz : 0);
      var tries = [
        { x: st.x + tx * dt, z: st.z + tz * dt, yaw: yaw },                          // slide, turning
        { x: st.x + tx * dt + nx * 0.06, z: st.z + tz * dt + nz * 0.06, yaw: yaw },  // slide, eased off the obstacle
        { x: st.x + tx * dt, z: st.z + tz * dt, yaw: st.yaw },                       // slide without the turn
        { x: st.x, z: st.z, yaw: yaw },                                              // only the turn
        { x: st.x + nx * 0.06, z: st.z + nz * 0.06, yaw: yaw }                      // the turn, eased off the obstacle
      ];
      cand = null;
      for (var t = 0; t < tries.length; t++) if (G.fits(v, tries[t])) { cand = tries[t]; break; }
      if (!cand) cand = { x: st.x, z: st.z, yaw: st.yaw };
      if (cand.yaw === st.yaw) w = 0;
      // the motion that was left: across the vehicle it is what happened; along it the throttle keeps pushing, less a scrape of friction
      // (so it slides on along the obstacle, and a vehicle wedged in a corner works itself free when backed out)
      var mvx = (cand.x - st.x) / dt, mvz = (cand.z - st.z) / dt, cfx = -Math.sin(cand.yaw), cfz = -Math.cos(cand.yaw);
      u *= Math.exp(-dt * 4); s = (mvx * -cfz + mvz * cfx) * 0.5;
      res.slide = Math.hypot(mvx, mvz) > 0.2;
    }
    cand = G.guard(v, cand, st);
    st.x = cand.x; st.z = cand.z; st.yaw = cand.yaw; st.u = u; st.s = s; st.w = w;
    return res;
  }
  var boatGrounds = {};
  function boatGround(CITY) {
    return boatGrounds[CITY.id] || (boatGrounds[CITY.id] = {
      fits: function (v, p) { return boatFits(v, p, CITY); }, contacts: function (v, p) { return boatContacts(v, p, CITY); },
      grad: function (x, z) { return seaField(CITY).grad(x, z); }, gap: HULL_GAP,
      // last guard: the sea's soft edges (the soft border keeps the boat well inside them); never onto land
      guard: function (v, cand, st) {
        var S = CITY.sea, hl = v.length / 2, soft = S.soft || 'nes', gx = cand.x, gz = cand.z;
        if (soft.indexOf('e') >= 0) gx = Math.min(gx, S.x + S.w - hl);
        if (soft.indexOf('w') >= 0) gx = Math.max(gx, S.x + hl);
        if (soft.indexOf('n') >= 0) gz = Math.max(gz, S.z + hl);
        if (soft.indexOf('s') >= 0) gz = Math.min(gz, S.z + S.d - hl);
        if (gx !== cand.x || gz !== cand.z) { var g2 = { x: gx, z: gz, yaw: cand.yaw }; cand = boatFits(v, g2, CITY) ? g2 : { x: st.x, z: st.z, yaw: st.yaw }; }
        return cand;
      }
    });
  }

  /* ---------------- version 11: the car's ground ----------------
     Where a car may go: streets, paths, the causeway and open grass or sand. Not into the sea or onto its rocky shore (the land within a
     stud of the water, unless it is a street), not onto a plot or its hedges (a stud round every plot), the fortress hill, a pier, the
     footbridge or a landing stage, and not into a tree, a lamp post or an information board. The trees and lamp posts are placed by
     render.js (makeCity's `trees` and `lamps`); walk.js hands them over with setCityProps, the tests read the same list from a file.
     driveField() is a distance field like the sea's: at(x, z) = how far (studs) the nearest sample a car may not cover is. */
  var props = {}, driveCache = {}, CAR_GAP = 0.3, CAR_FLOOR = 0.25;   // props and drive fields: per map (version 16)
  function setCityProps(o, city) {
    var id = cityArg(city).id; o = o || {};
    var trees = (o.trees || []).filter(function (t) { return t && t.shown !== false && isFinite(t.x) && isFinite(t.z); }).map(function (t) { return { x: +t.x, z: +t.z, r: (t.pine ? 2.1 : 1.9) * (isFinite(t.s) ? +t.s : 1) }; });
    var lamps = (o.lamps || []).map(function (l) { return Array.isArray(l) ? { x: +l[0], z: +l[1] } : { x: +l.x, z: +l.z }; }).filter(function (l) { return isFinite(l.x) && isFinite(l.z); });
    var key = JSON.stringify([trees, lamps]);
    if (props[id] && key === props[id].key) return false;
    props[id] = { trees: trees, lamps: lamps, key: key }; driveCache[id] = null;
    return true;
  }
  // the information boards that stand in the city (city studs, their turn): drawn 9.2 studs wide (render.js makeInfoBoard)
  // version 15: of one map (Home Town has none; its highway sign stands there like a board)
  function cityBoards(city) {
    var out = [], c = cityArg(city), sg = c.exits && c.exits.car && c.exits.car.sign;
    if (sg) out.push({ x: sg.x, z: sg.z, yaw: sg.yaw, hw: 4.7, z0: -0.65, z1: 0.45, exit: true });
    BUILDINGS.forEach(function (b) { var bd = b.board; if (bd && bd.city && b.city === c.id) out.push({ x: bd.x, z: bd.z, yaw: bd.yaw || 0, hw: 4.7, z0: -0.65, z1: 0.45 }); });
    return out;
  }
  function inRect(r, x, z, m) { m = m || 0; return x >= r.x - m && x < r.x + r.w + m && z >= r.z - m && z < r.z + r.d + m; }
  function carRoad(r) { return !r.pier && (!r.bridge || r.cars); }   // version 16: a bridge with cars: true (the Netherlands) is a street
  function roadAt(x, z, city) {   // a street, a path, the causeway or a driveway (not a pier or the footbridge)
    var CITY = cityArg(city);
    for (var i = 0; i < CITY.road.length; i++) { var r = CITY.road[i]; if (carRoad(r) && inRect(r, x, z)) return true; }
    return false;
  }
  function driveField(city) {
    var CITY = cityArg(city); if (driveCache[CITY.id]) return driveCache[CITY.id];
    var pr = props[CITY.id] || { trees: [], lamps: [] };
    var RS = 2, M = 8, x0 = -M, z0 = -M, W = (CITY.size.w + 2 * M) * RS, D = (CITY.size.d + 2 * M) * RS, INF = 1e9, i, x, z;
    var ok = new Uint8Array(W * D), f = new Float64Array(W * D), road = new Uint8Array(W * D), boards = cityBoards(CITY);
    var bad = [].concat(CITY.hills, CITY.benches || [], CITY.gate && CITY.gate.feet || [], CITY.road.filter(function (r) { return !carRoad(r); }), (CITY.landings || []).filter(function (l) { return l.steps; }).map(function (l) { return l.steps; }));
    // rasterised: the samples (centres at x0 + (i + 0.5) / RS) inside a rect, a disc, a turned board
    function fillRect(arr, r, m, val) {
      var ax = Math.max(0, Math.ceil((r.x - m - x0) * RS - 0.5)), bx = Math.min(W - 1, Math.floor((r.x + r.w + m - x0) * RS - 0.5 - 1e-9));
      var az = Math.max(0, Math.ceil((r.z - m - z0) * RS - 0.5)), bz = Math.min(D - 1, Math.floor((r.z + r.d + m - z0) * RS - 0.5 - 1e-9));
      for (var zz = az; zz <= bz; zz++) for (var xx = ax; xx <= bx; xx++) arr[xx + W * zz] = val;
    }
    function each(cx, cz, R, fn) {
      var ax = Math.max(0, Math.floor((cx - R - x0) * RS)), bx = Math.min(W - 1, Math.ceil((cx + R - x0) * RS)), az = Math.max(0, Math.floor((cz - R - z0) * RS)), bz = Math.min(D - 1, Math.ceil((cz + R - z0) * RS));
      for (var zz = az; zz <= bz; zz++) for (var xx = ax; xx <= bx; xx++) fn(xx + W * zz, x0 + (xx + 0.5) / RS - cx, z0 + (zz + 0.5) / RS - cz);
    }
    var wet = new Uint8Array(W * D);
    CITY.water.forEach(function (r) { fillRect(wet, r, 0, 1); });
    fillRect(wet, { x: CITY.size.w, z: -M, w: M, d: CITY.size.d + 2 * M }, 0, 1);
    CITY.road.forEach(function (r) { if (carRoad(r)) fillRect(road, r, 0, 1); });
    for (i = 0; i < W * D; i++) {
      x = i % W; z = (i - x) / W;
      var px = x0 + (x + 0.5) / RS, pz = z0 + (z + 0.5) / RS;
      ok[i] = px >= 0 && pz >= 0 && px < CITY.size.w && pz < CITY.size.d && !wet[i] ? 1 : 0;
    }
    // the rocky shore: land within a stud of the sea (a street there keeps its full width, its kerb is at the water)
    for (z = 0; z < D; z++) for (x = 0; x < W; x++) {
      i = x + W * z; if (!ok[i] || road[i]) continue;
      for (var dz = -2; dz <= 2 && ok[i]; dz++) for (var dx = -2; dx <= 2; dx++) {
        if (dx * dx + dz * dz > 4.5) continue;
        var xx = x + dx, zz = z + dz; if (xx >= 0 && zz >= 0 && xx < W && zz < D && wet[xx + W * zz]) { ok[i] = 0; break; }
      }
    }
    CITY.plots.forEach(function (p) { fillRect(ok, p, p.water ? 0 : 1, 0); });     // a plot and its hedges (a plot in the sea has none)
    bad.forEach(function (r) { fillRect(ok, r, 0, 0); });                           // the hill, the piers, the footbridge, the landing stages; the benches and the gate's posts
    pr.trees.forEach(function (t) { each(t.x, t.z, t.r, function (j, dx, dz) { if (dx * dx + dz * dz < t.r * t.r) ok[j] = 0; }); });
    pr.lamps.forEach(function (l) { each(l.x, l.z, 0.6, function (j, dx, dz) { if (dx * dx + dz * dz < 0.36) ok[j] = 0; }); });
    boards.forEach(function (b) {
      var c = Math.cos(b.yaw), sn = Math.sin(b.yaw);
      each(b.x, b.z, 5.5, function (j, dx, dz) { var lx = dx * c - dz * sn, lz = dx * sn + dz * c; if (Math.abs(lx) <= b.hw && lz >= b.z0 && lz <= b.z1) ok[j] = 0; });
    });
    for (i = 0; i < W * D; i++) f[i] = ok[i] ? INF : 0;
    function edt1(get, set, n) {
      var v = new Int32Array(n), zz = new Float64Array(n + 1), fq = new Float64Array(n), k = 0, q, sv;
      for (q = 0; q < n; q++) fq[q] = get(q);
      v[0] = 0; zz[0] = -INF; zz[1] = INF;
      for (q = 1; q < n; q++) {
        sv = ((fq[q] + q * q) - (fq[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
        while (sv <= zz[k]) { k--; sv = ((fq[q] + q * q) - (fq[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
        k++; v[k] = q; zz[k] = sv; zz[k + 1] = INF;
      }
      k = 0;
      for (q = 0; q < n; q++) { while (zz[k + 1] < q) k++; set(q, (q - v[k]) * (q - v[k]) + fq[v[k]]); }
    }
    for (z = 0; z < D; z++) edt1(function (q) { return f[q + W * z]; }, function (q, val) { f[q + W * z] = val; }, W);
    for (x = 0; x < W; x++) edt1(function (q) { return f[x + W * q]; }, function (q, val) { f[x + W * q] = val; }, D);
    var dist = new Float32Array(W * D);
    for (i = 0; i < W * D; i++) dist[i] = Math.sqrt(f[i]) / RS;
    function at(px, pz) {
      var gx = (px - x0) * RS - 0.5, gz = (pz - z0) * RS - 0.5, ix = Math.floor(gx), iz = Math.floor(gz);
      if (ix < 0 || iz < 0 || ix >= W - 1 || iz >= D - 1) return 0;
      var fx = gx - ix, fz = gz - iz, j = ix + W * iz;
      return (dist[j] * (1 - fx) + dist[j + 1] * fx) * (1 - fz) + (dist[j + W] * (1 - fx) + dist[j + W + 1] * fx) * fz;
    }
    function grad(px, pz) { var e = 0.3, gx = at(px + e, pz) - at(px - e, pz), gz = at(px, pz + e) - at(px, pz - e), l = Math.hypot(gx, gz) || 1; return [gx / l, gz / l]; }
    function sample(px, pz, arr) { var ix = Math.floor((px - x0) * RS), iz = Math.floor((pz - z0) * RS); return ix < 0 || iz < 0 || ix >= W || iz >= D ? 0 : arr[ix + W * iz]; }
    var out = { x0: x0, z0: z0, W: W, D: D, RS: RS, dist: dist, ok: ok, at: at, grad: grad,
      allowed: function (px, pz) { return sample(px, pz, ok) === 1; }, road: function (px, pz) { return sample(px, pz, road) === 1; }, wet: function (px, pz) { return sample(px, pz, wet) === 1; } };
    return (driveCache[CITY.id] = out);
  }
  function carContacts(v, pose, city) {
    var F = driveField(city), out = [];
    for (var k = 0; k < v.outline.length; k++) {
      var q = vehiclePoint(v, pose, v.outline[k][0], v.outline[k][1]), d = F.at(q[0], q[1]);
      if (d < CAR_GAP) out.push({ x: q[0], z: q[1], d: d });
    }
    return out;
  }
  // the car stands somewhere: every outline point at least CAR_FLOOR from ground it may not cover (it drives to keep CAR_GAP)
  function carFits(v, pose, city) {
    var F = driveField(city);
    for (var k = 0; k < v.outline.length; k++) { var q = vehiclePoint(v, pose, v.outline[k][0], v.outline[k][1]); if (F.at(q[0], q[1]) < CAR_FLOOR) return false; }
    return true;
  }
  /* While driving, a move is allowed when every outline point keeps CAR_GAP, or, for a point already nearer than that (touching), when it
     comes no nearer (the field is interpolated: tiny wiggles of a few thousandths are let through) and stays outside CAR_FLOOR. So the car
     can always move away from what it touches, and never gets closer than CAR_FLOOR. */
  var carNow = null;
  function carMoveFits(v, pose, city) {
    var F = driveField(city);
    for (var k = 0; k < v.outline.length; k++) {
      var q = vehiclePoint(v, pose, v.outline[k][0], v.outline[k][1]), d = F.at(q[0], q[1]);
      if (d < CAR_GAP && (d < CAR_FLOOR || !carNow || d < carNow[k] - 0.004)) return false;
    }
    return true;
  }
  var carGrounds = {};
  function carGround(CITY) {
    return carGrounds[CITY.id] || (carGrounds[CITY.id] = {
      fits: function (v, p) { return carMoveFits(v, p, CITY); }, contacts: function (v, p) { return carContacts(v, p, CITY); }, grad: function (x, z) { return driveField(CITY).grad(x, z); }, gap: CAR_GAP,
      guard: function (v, cand) { return cand; }   // the city's edge is in the field (no ground beyond it)
    });
  }
  // how far the car's centre is inside the city's soft border (west, north and south edges, and the east where it is land: map.softEast), less half its length
  var CAR_SOFT = 6;
  /* One physics step of a car. st = { x, z, yaw, u (forward speed), s (sideways speed: only while sliding along something), w (turn rate) },
     input = { f (-1..1 forward/back), r (-1..1 right/left) }. Car-like but forgiving: the speed eases toward f times the top speed of the
     ground under it (a street, or the slower grass), reversing is slower; it turns only while rolling, like a car (the turn rate is the
     speed over the tightest radius, at most v.turn; backing up turns the other way), and never drifts. Obstacles as the boat's.
     -> { hit, slide, road (the ground under its centre is a street) } */
  function carStep(v, st, input, dt, city) {
    var CITY = cityArg(city), F = driveField(CITY);
    var f = clamp(num(input && input.f, 0), -1, 1), r = clamp(num(input && input.r, 0), -1, 1);
    var road = F.road(st.x, st.z), top = road ? v.speed : v.grass;
    var target = f >= 0 ? f * top : f * v.back, u = st.u || 0, a;
    if (target > u) a = u < -0.05 ? v.brake : v.accel;
    else a = u > 0.05 ? (f < 0 ? v.brake : f > 0 ? v.coast * 1.5 : v.coast) : u < -0.05 && f === 0 ? v.coast : v.accel;
    u = target > u ? Math.min(target, u + a * dt) : Math.max(target, u - a * dt);
    var wT = -r * clamp(u / v.rmin, -v.turn, v.turn);
    var w = (st.w || 0) + (wT - (st.w || 0)) * (1 - Math.exp(-dt * 10));
    var s = (st.s || 0) * Math.exp(-dt * 8);
    var yaw = st.yaw + w * dt, fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = -fz, rz = fx;
    var vx = fx * u + rx * s, vz = fz * u + rz * s;
    // the soft border: near the west, north and south edges the motion outward fades and a gentle push turns the car back
    var h = v.length / 2, S = CITY.size;
    [[st.x - h, 1, 0], [st.z - h, 0, 1], [S.d - st.z - h, 0, -1]].concat(CITY.softEast ? [[S.w - st.x - h, -1, 0]] : []).forEach(function (q) {
      if (q[0] >= CAR_SOFT) return;
      var k = clamp(q[0] / CAR_SOFT, 0, 1), vin = vx * q[1] + vz * q[2];
      if (vin < 0) { vx -= vin * q[1] * (1 - k * k); vz -= vin * q[2] * (1 - k * k); }
      var push = 1.2 * clamp(1 - q[0] / (CAR_SOFT * 0.5), 0, 1); vx += q[1] * push; vz += q[2] * push;
      var nu = vx * fx + vz * fz; if (Math.abs(nu) < Math.abs(u)) u = nu;
    });
    carNow = v.outline.map(function (o) { var q = vehiclePoint(v, st, o[0], o[1]); return F.at(q[0], q[1]); });
    var res = moveVehicle(v, st, yaw, vx, vz, u, s, w, dt, carGround(CITY));
    carNow = null;
    res.road = road;
    return res;
  }
  /* Getting out of a car: the spots where the figure may stand, in the order they are tried: beside the seat on the left, on the right,
     behind the car, in front of it (each a little further out if the nearer spot is taken). walk.js takes the first where the figure's body
     is free (not in the water, not in anything solid, not in the car). -> [[x, z, side], ...] */
  var EXIT_D = [1.7, 2.1, 2.6], NEAR_CAR = 3.6;
  function carExits(v, pose) {
    if (v.rects) {   // version 17: a plane: beside the seat behind the wing, left and right; then behind the tail, and in front of a wing
      var o2 = []; EXIT_D.forEach(function (d) { [['left', 8, v.centre.z - 2 - d], ['right', 8, v.centre.z + 2 + d], ['behind', 3 - d, v.centre.z], ['front', 16, v.centre.z - 3 - d], ['front', 16, v.centre.z + 3 + d]].forEach(function (q) { var p = vehiclePoint(v, pose, q[1], q[2]); o2.push([p[0], p[1], q[0]]); }); });
      return o2;
    }
    var L = v.outline.reduce(function (a, q) { return [Math.min(a[0], q[0]), Math.max(a[1], q[0]), Math.min(a[2], q[1]), Math.max(a[3], q[1])]; }, [1e9, -1e9, 1e9, -1e9]);
    var out = [];
    EXIT_D.forEach(function (d) {
      [['left', v.seat.x, L[2] - d], ['right', v.seat.x, L[3] + d], ['behind', L[0] - d, v.centre.z], ['front', L[1] + d, v.centre.z]].forEach(function (q) {
        var p = vehiclePoint(v, pose, q[1], q[2]); out.push([p[0], p[1], q[0]]);
      });
    });
    return out;
  }
  // how far a point (city studs) is from the car's plan rectangle (0 inside)
  function carDist(v, pose, px, pz) {
    var fx = -Math.sin(pose.yaw), fz = -Math.cos(pose.yaw), dx = px - pose.x, dz = pz - pose.z, a = dx * fx + dz * fz, b = -dx * fz + dz * fx;
    if (v.rects) return v.rects.reduce(function (m, r) { return Math.min(m, Math.hypot(a - clamp(a, r[0] - v.centre.x, r[1] - v.centre.x), b - clamp(b, r[2] - v.centre.z, r[3] - v.centre.z))); }, 1e9);
    var L = v.outline.reduce(function (o, q) { return [Math.min(o[0], q[0]), Math.max(o[1], q[0]), Math.min(o[2], q[1]), Math.max(o[3], q[1])]; }, [1e9, -1e9, 1e9, -1e9]);
    var a0 = L[0] - v.centre.x, a1 = L[1] - v.centre.x, b0 = L[2] - v.centre.z, b1 = L[3] - v.centre.z;
    return Math.hypot(a - clamp(a, a0, a1), b - clamp(b, b0, b1));
  }
  // "Get in" is offered within NEAR_CAR studs of the car (every spot carExits gives is nearer than that)
  function carNear(v, pose, px, pz) { return carDist(v, pose, px, pz) <= NEAR_CAR; }
  // the parked car is a solid box for the walker: is the stud cell (x, z) taken by it (its centre within 0.15 of the car's plan)?
  function carBlocks(v, pose, x, z) { return carDist(v, pose, Math.floor(x) + 0.5, Math.floor(z) + 0.5) <= 0.15; }

  /* ---------------- version 17: the little plane ----------------
     Real but forgiving flight. The plane's body for every collision is one upright circle (v.radius, it holds the wings at any heading), so
     turning is always free and it can never be wedged: from any place it can turn round and fly back the way it came.
     st = { x, z, yaw, u (speed), w (turn rate), y (the wheels' height over the ground, studs), vy, air, up, bank, pitch, s }.
     airField(state, city): what is in the way, one sample a stud over the map and 64 studs round it:
       hard(x, z): the height of the highest thing within the plane's circle (the sets as built, with sails and lean; trees, lamp posts, boards,
         signs (a bench is lower than its wings: none), the gate, buoys), 0 for none. The plane never gets its wheels lower than that + CLEAR.
       soft(x, z): the height it is lifted to by itself: v.safe over land and water (less close to the runway), and over low things (up to LOW
         studs: trees, posts, walls) a gentle hill of air that starts well before them. Higher sets have no hill: they push it aside.
       others: the car and the boat that stand in this map ([{ x, z, r, h }], set by walk.js): the plane's own plan keeps clear of them.
       roll(x, z): may it roll there (no water, plot, tree, post, board ... under its wheels or wings, not off the map).
     The sampled height of a place never comes out too low: every obstacle is painted over the circle and a stud more. */
  var LOW = 12, HILL = 0.6, CLEAR = 3.1, RAMP = 0.35, LAND_H = 8, AIR_M = 64, LINED = 0.76, PLANE_LIFT = 24;
  function planeRect(r, x, z, m) { return x >= r.x - m && x < r.x + r.w + m && z >= r.z - m && z < r.z + r.d + m; }
  // the ground of the map alone: not off the map, not in the water or on a plot (4 studs clear: its wheels; the wings pass over a low plate)
  function planeGroundFree(c, x, z) {
    if (x < 3 || z < 3 || x > c.size.w - 3 || z > c.size.d - 3) return false;
    return !c.water.some(function (r) { return planeRect(r, x, z, 4); }) && !c.plots.some(function (r) { return planeRect(r, x, z, 5); }) && !c.road.some(function (r) { return !carRoad(r) && planeRect(r, x, z, 4); }) &&
      !(c.landings || []).some(function (l) { return l.steps && planeRect(l.steps, x, z, 4); });
  }
  var airCache = {};
  function airField(state, city) {
    var c = cityArg(city), occ = cityOccupancy(state, false, c), pr = props[c.id] || { trees: [], lamps: [], key: '' }, had = airCache[c.id];
    if (had && had.occ === occ && had.pr === pr.key) return had.api;
    var v = planeRecord(), R = v.radius + 0.75, x0 = -AIR_M, z0 = -AIR_M, W = c.size.w + 2 * AIR_M, D = c.size.d + 2 * AIR_M, hard = new Float32Array(W * D), low = new Float32Array(W * D), roll = new Uint8Array(W * D).fill(1), i, x, z;
    function disc(cx, cz, r, h, ground) {   // everything within r of a plane's middle there: its height
      var ax = Math.max(0, Math.floor(cx - r - x0)), bx = Math.min(W - 1, Math.ceil(cx + r - x0)), az = Math.max(0, Math.floor(cz - r - z0)), bz = Math.min(D - 1, Math.ceil(cz + r - z0));
      for (var zz = az; zz <= bz; zz++) for (var xx = ax; xx <= bx; xx++) {
        var dx = xx + 0.5 + x0 - cx, dz = zz + 0.5 + z0 - cz; if (dx * dx + dz * dz > r * r) continue;
        var j = xx + W * zz; if (h > hard[j]) hard[j] = h; if (h <= LOW && h > low[j]) low[j] = h; if (ground) roll[j] = 0;
      }
    }
    function put(cx, cz, r, h) { disc(cx, cz, r + R, h, h > 1.6); }
    // the sets: the top of every column, painted as a circle at the edges of a flat roof; inside it the column's own place is enough
    c.plots.forEach(function (p) {
      var b = p.set && buildingById(p.set), L = b && b.lean, tl = L ? Math.tan(L.deg * Math.PI / 180) : 0, ln = L ? Math.hypot(L.dx || 0, L.dz || 0) || 1 : 1;
      function top(x, z) { return x < p.x || z < p.z || x >= p.x + p.w || z >= p.z + p.d ? 0 : (occ.top(x, z) + 1) * LY; }
      for (var z = p.z; z < p.z + p.d; z++) for (var x = p.x; x < p.x + p.w; x++) {
        var h = top(x, z); if (h <= 0.7) continue;
        if (!L && top(x - 1, z) === h && top(x + 1, z) === h && top(x, z - 1) === h && top(x, z + 1) === h) { disc(x + 0.5, z + 0.5, 0.2, h, h > 1.6); continue; }
        put(x + 0.5, z + 0.5, 0.5, h);
        if (L) for (var q = 1; q <= Math.ceil(tl * h); q++) put(x + 0.5 + q * L.dx / ln, z + 0.5 + q * L.dz / ln, 0.5, h);
      }
      if (!p.set) return;
      plotPieces(state, p).forEach(function (q) { if (q.k !== 'flag') return; var h = (q.y + q.sy) * LY; for (var a = 0; a < q.sx; a++) for (var e = 0; e < q.sz; e++) put(p.x + q.x + a + 0.5, p.z + q.z + e + 0.5, 0.5, h); });   // the cloth too
      var sp = b && b.spin ? spinPieces(b, plotPieces(state, p)) : null;   // turning sails: the whole disc they sweep, down to the ground
      if (sp) for (var a = -18; a <= 18; a++) put(p.x + sp.x + a, p.z + sp.z, 1, sp.y * LY + Math.sqrt(Math.max(0, 18.5 * 18.5 - a * a)));
    });
    pr.trees.forEach(function (t) { put(t.x, t.z, t.r * 1.15, t.r / 0.265); });   // a tree is 7.2 studs high at size 1, its r at least 1.9 there
    pr.lamps.forEach(function (l) { put(l.x, l.z, 0.5, 6.7); });
    cityBoards(c).forEach(function (b) { for (var a = -4; a <= 4; a += 2) put(b.x + a * Math.cos(b.yaw), b.z - a * Math.sin(b.yaw), 1.2, b.exit ? 11.4 : 7); });
    if (c.gate) for (i = -7; i <= 7; i += 2) put(c.gate.x, c.gate.z + i, 1.4, 8.8);
    (c.floats || []).forEach(function (r) { put(r.x + r.w / 2, r.z + r.d / 2, Math.hypot(r.w, r.d) / 2, r.d > 4 ? 7.1 : 4.5); });
    // the hills of air over the low things: the highest of (height + v.clear - HILL * distance)
    var soft = new Float32Array(W * D), Z = c.air.zone, RW = c.air.runway, zc = RW.z + RW.d / 2, dg = Math.SQRT2;
    for (i = 0; i < W * D; i++) soft[i] = low[i] > 0 ? low[i] + v.clear : 0;
    for (var pass = 0; pass < 2; pass++) for (var n = 0; n < W * D; n++) {
      i = pass ? W * D - 1 - n : n; x = i % W; z = (i - x) / W; var sg = pass ? 1 : -1, best = soft[i], xa = x + sg, za = z + sg;
      if (xa >= 0 && xa < W) best = Math.max(best, soft[i + sg] - HILL);
      if (za >= 0 && za < D) { best = Math.max(best, soft[i + sg * W] - HILL); if (x > 0) best = Math.max(best, soft[i + sg * W - 1] - HILL * dg); if (x < W - 1) best = Math.max(best, soft[i + sg * W + 1] - HILL * dg); }
      soft[i] = best;
    }
    for (z = 0; z < D; z++) for (x = 0; x < W; x++) {
      i = x + W * z; var px = x + x0 + 0.5, pz = z + z0 + 0.5, dx = Math.max(Z.x - px, 0, px - Z.x - Z.w), dz = Math.max(Z.z - pz, 0, pz - Z.z - Z.d), floor = Math.min(v.safe, RAMP * Math.hypot(dx, dz));
      var lane = dz === 0 && Math.abs(pz - zc) < 9 && hard[i] === 0;   // on the line of the runway no hill: the way down is free
      soft[i] = lane ? floor : Math.max(floor, soft[i]);
      if (roll[i] && !planeGroundFree(c, px, pz)) roll[i] = 0;
    }
    function ix(px, pz) { var a = Math.floor(px - x0), b = Math.floor(pz - z0); return a < 0 || b < 0 || a >= W || b >= D ? -1 : a + W * b; }
    function smooth(px, pz) {   // soft, between the samples
      var gx = clamp(px - x0 - 0.5, 0, W - 1.001), gz = clamp(pz - z0 - 0.5, 0, D - 1.001), a = Math.floor(gx), b = Math.floor(gz), fx = gx - a, fz = gz - b, j = a + W * b;
      return (soft[j] * (1 - fx) + soft[j + 1] * fx) * (1 - fz) + (soft[j + W] * (1 - fx) + soft[j + W + 1] * fx) * fz;
    }
    var api = { others: [], city: c, x0: x0, z0: z0, W: W, D: D, hard: function (px, pz) { var j = ix(px, pz); return j < 0 ? 0 : hard[j]; }, soft: smooth, roll: function (px, pz) { var j = ix(px, pz); return j >= 0 && roll[j] === 1; },
      zone: function (px, pz) { return planeRect(Z, px, pz, 0); }, paved: function (px, pz) { return planeRect(c.air.paved, px, pz, 0); }, hardArr: hard };
    airCache[c.id] = { occ: occ, pr: pr.key, api: api };
    return api;
  }
  function planeRecord() { for (var i = 0; i < BUILDINGS.length; i++) if (BUILDINGS[i].vehicle && BUILDINGS[i].vehicle.type === 'plane') return BUILDINGS[i].vehicle; return null; }
  // how low its wheels may be there at all (nothing under or beside them within the plane's circle): the hard floor
  function planeFloor(F, x, z) { var h = F.hard(x, z); return h > 0 ? h + CLEAR : 0; }
  function planeBlocked(F, x, z, y, air, st) {
    if (air ? y < planeFloor(F, x, z) - 1e-6 : !F.roll(x, z)) return true;
    // a parked car or boat: the plane may always move away from it, never nearer than its circle
    return !!st && F.others.some(function (q) { if (y >= q.h) return false; var v = planeRecord(), d = carDist(v, { x: x, z: z, yaw: st.yaw }, q.x, q.z) - q.r; return d < 0 && d < carDist(v, st, q.x, q.z) - q.r - 1e-9; });
  }
  function planeOver(F, x, z, yaw) { var h = 0; F.others.forEach(function (q) { if (q.h > h && carDist(planeRecord(), { x: x, z: z, yaw: yaw }, q.x, q.z) < q.r) h = q.h; }); return h; }
  // is it over the runway and flying along it (either way)?
  function planeLined(F, x, z, yaw) { return F.zone(x, z) && Math.abs(Math.cos(wrapPi(yaw - F.city.air.axis))) > LINED; }
  function wrapPi(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }
  /* One physics step. input = { f (-1..1 faster / slower), r (-1..1 right / left), c (-1..1 climb / descend) }; F = airField(...) of its map.
     On the ground: rolls like the car; away from the runway the grass and the paving hold it to v.taxi, so it only gets to v.takeoff on the
     runway, where the climb key lifts it. In the air: f changes the speed between v.min and v.speed and it keeps the speed it has; level flight
     without c. Over the runway, lined up with it and under LAND_H, it settles onto its wheels by itself (not right after a take-off: st.up).
     Against something high it slides along it and turns its nose aside. -> { hit, touch (the wheels came down), lift (it took off) } */
  function planeStep(v, st, input, dt, F) {
    var f = clamp(num(input && input.f, 0), -1, 1), r = clamp(num(input && input.r, 0), -1, 1), c = clamp(num(input && input.c, 0), -1, 1);
    var res = { hit: false, touch: false, lift: false, road: false }, u = st.u || 0, w = st.w || 0, a, zone = F.paved(st.x, st.z);
    res.road = zone;
    if (!st.air) {
      var top = zone ? v.speed * 0.8 : v.taxi, target = f >= 0 ? f * top : f * v.back;
      if (u > top) a = f < 0 ? v.brake : 10; else if (target > u) a = u < -0.05 ? v.brake : v.accel; else a = u > 0.05 ? (f < 0 ? v.brake : v.coast) : f === 0 ? v.coast : v.accel;
      u = target > u ? Math.min(target, u + a * dt) : Math.max(target, u - a * dt);
      var wT = -r * clamp(u / v.rmin, -1.3, 1.3) * (u > 10 ? 10 / u : 1); w += (wT - w) * (1 - Math.exp(-dt * 8));
      st.y = 0; st.vy = 0; st.pitch = 0; st.bank = 0;
      if (c > 0 && u >= v.takeoff && zone && planeFloor(F, st.x, st.z) === 0) { st.air = true; st.up = true; st.vy = 2; res.lift = true; }
    } else {
      if (f) u = clamp(u + f * 8 * dt, v.min, v.speed); else u = clamp(u, v.min, v.speed);
      var wA = -r * v.turn;
      // low and nearly in line with the runway, the plane eases onto its middle line while the player does not steer (forgiving landings)
      if (!r && c <= 0 && !st.up && st.y < 18) { var zc = F.city.air.park.z, dir = Math.cos(st.yaw - F.city.air.axis) > 0 ? 1 : -1, RW = F.city.air.runway, end = dir > 0 ? RW.x + 30 - st.x : st.x - RW.x - RW.w + 30, off = wrapPi(st.yaw - F.city.air.axis - (dir > 0 ? 0 : Math.PI));
        if (Math.abs(off) < 0.62 && Math.abs(st.z - zc) < 20 && st.x > RW.x - 80 && st.x < RW.x + RW.w + 80 && end < 0 + RW.w + 30) wA = clamp((dir * Math.atan2(st.z - zc, 26) - off) * 2, -0.6, 0.6); }
      w += (wA - w) * (1 - Math.exp(-dt * 3.5));
    }
    var yaw = wrapPi(st.yaw + w * dt), vx = -Math.sin(yaw) * u, vz = -Math.cos(yaw) * u, x = st.x + vx * dt, z = st.z + vz * dt, y = st.y;
    if (planeBlocked(F, x, z, y, st.air, st)) {   // something is in the way: along it (the part of the motion into it dropped)
      res.hit = true;
      var nx = 0, nz = 0; for (var k = 0; k < 16; k++) for (var d = 1; d <= 3; d++) { var ca = Math.cos(k * Math.PI / 8), sa = Math.sin(k * Math.PI / 8); if (planeBlocked(F, x + ca * d, z + sa * d, y, st.air, st)) { nx -= ca / d; nz -= sa / d; } }
      var nl = Math.hypot(nx, nz); if (nl > 1e-6) { nx /= nl; nz /= nl; } else { nx = -Math.sign(vx) || 1; nz = 0; }
      var vn = vx * nx + vz * nz, tx = vx - (vn < 0 ? vn * nx : 0), tz = vz - (vn < 0 ? vn * nz : 0), got = null;
      [[tx * dt, tz * dt], [tx * dt + nx * 0.08, tz * dt + nz * 0.08], [tx * dt + nx * 0.4, tz * dt + nz * 0.4], [vx * dt, 0], [0, vz * dt], [nx * 0.08, nz * 0.08]].forEach(function (q) { if (!got && !planeBlocked(F, st.x + q[0], st.z + q[1], y, st.air, st)) got = q; });
      x = st.x + (got ? got[0] : 0); z = st.z + (got ? got[1] : 0);
      if (st.air) {   // its nose turns aside by itself, to the side it already leans to (straight on: to the side the player steers, else left)
        var side = tx * -Math.cos(yaw) + tz * Math.sin(yaw); if (Math.abs(side) < 0.6) side = r ? -r : st.side || 1; st.side = side > 0 ? 1 : -1;
        var into = clamp(-vn / Math.max(u, 1), 0, 1); if (into > 0.02) { var tn = st.side * (0.5 + 1.3 * into) * dt; if (!r || Math.sign(-r) === st.side) yaw = wrapPi(yaw + tn); }
        u = Math.max(v.min, u * Math.exp(-dt * 1.2 * into));
      } else u *= Math.exp(-dt * 5);
    } else if (st.side) st.side = 0;
    if (st.air) {
      var lined = planeLined(F, x, z, yaw), hardF = Math.max(planeFloor(F, x, z), st.y > 0.5 ? Math.min(st.y, planeOver(F, x, z, yaw)) : 0), floor = Math.max(hardF, F.soft(x, z)), vy = c * v.climb;
      if (lined && hardF === 0) floor = 0; else if (F.zone(x, z) && hardF === 0) floor = Math.max(floor, Math.min(v.safe, y));   // across the runway: no lower than it is
      if (y > LAND_H + 0.5 || c < 0 || !F.zone(x, z) && planeAway(F, x, z) > 12) st.up = false;
      if (lined && hardF === 0 && c <= 0 && !st.up && y <= LAND_H) {   // the wheels come down by themselves, softly at the end
        var flare = -(1.6 + y * 0.9); vy = c < 0 && y > 2.5 ? Math.min(-v.climb, flare) : flare; if (!(f > 0) && u > 17) u = Math.max(17, u - 10 * dt);
      }
      st.vy += (vy - st.vy) * (1 - Math.exp(-dt * 5));
      y += st.vy * dt;
      if (y > v.ceiling) { y = Math.max(v.ceiling, st.y - v.climb * dt); if (st.vy > 0) st.vy = 0; }
      if (y < floor) { var up = Math.min(floor, st.y + PLANE_LIFT * dt); if (up > y) { if (floor > y + 0.02) st.vy = Math.max(st.vy, Math.min(v.climb, (up - y) / dt)); y = Math.max(y, up); } }
      y = Math.max(y, hardF);
      st.pitch = Math.max(st.pitch, -y * 0.1);
      if (y <= 0.02 && lined && hardF === 0 && F.roll(x, z)) { y = 0; st.air = false; st.up = false; res.touch = true; st.vy = 0; }
      y = Math.max(0, y);
      // the lean: with the turn, less close to the ground (the low wing tip stays clear of it); the nose follows the climb
      var most = Math.asin(clamp(Math.min((y + 2) / v.span, y / 6.6), 0, 0.5)), bk = clamp(w * 0.5, -most, most);
      st.bank = clamp(st.bank + (bk - st.bank) * (1 - Math.exp(-dt * 5)), -most, most); st.pitch += (clamp(st.vy * 0.028, -Math.min(0.2, y * 0.08), 0.24) - st.pitch) * (1 - Math.exp(-dt * 5));
    }
    st.x = x; st.z = z; st.yaw = yaw; st.u = u; st.w = w; st.y = y;
    return res;
  }
  function planeAway(F, x, z) { var Z = F.city.air.zone; return Math.hypot(Math.max(Z.x - x, 0, x - Z.x - Z.w), Math.max(Z.z - z, 0, z - Z.z - Z.d)); }
  // out over the border in the air (the ring of clouds): the "Where to?" card
  function planeOut(city, x, z) { var B = cityArg(city).exits.plane.ring; return x <= B.x0 || z <= B.z0 || x >= B.x1 || z >= B.z1; }
  // ... and back from it: 18 studs inside the place where it crossed, turned toward the middle of the map
  function planeBack(city, x, z) {
    var c = cityArg(city), B = c.exits.plane.ring, m = 18, px = clamp(x, B.x0 + m, B.x1 - m), pz = clamp(z, B.z0 + m, B.z1 - m);
    return { x: px, z: pz, yaw: Math.atan2(px - c.size.w / 2, pz - c.size.d / 2) };
  }

  /* the landing the boat is at: some part of the hull within `reach` studs (default 3) of a landing's land
     -> { landing, out: [x, z] (where the figure steps ashore: the point of that land nearest the helm), d } or null */
  function landingNear(v, pose, reach, city) {
    var CITY = cityArg(city);
    var hp = vehiclePoint(v, pose, v.seat.x, v.seat.z), pts = v.outline.map(function (q) { return vehiclePoint(v, pose, q[0], q[1]); }), best = null;
    (CITY.landings || []).forEach(function (L) {
      var R = L.land, ins = 0.85, d = 1e9;
      pts.forEach(function (q) { d = Math.min(d, Math.hypot(q[0] - clamp(q[0], R.x, R.x + R.w), q[1] - clamp(q[1], R.z, R.z + R.d))); });
      if (d <= (reach || 3) && (!best || d < best.d)) best = { landing: L, out: [clamp(hp[0], R.x + ins, R.x + R.w - ins), clamp(hp[1], R.z + ins, R.z + R.d - ins)], d: d };
    });
    return best;
  }

  BF.core = {
    GX: GX, GY: GY, GZ: GZ, LY: LY, COLORS: COLORS, KINDS: KINDS, KIND_ORDER: KIND_ORDER, GROUPS: GROUPS,
    pieceCells: pieceCells, canPlace: canPlace, occupancy: occupancy, pieceAt: pieceAt, samePiece: samePiece,
    BUILDINGS: BUILDINGS, defaultState: defaultState, sanitize: sanitize, stepStatus: stepStatus, progress: progress, differences: differences,
    solid: solid, spawn: spawn,
    // extras (not in the contract, safe to ignore)
    BODY: { w: BODY_W, h: BODY_H, step: STEP_UP }, validPiece: validPiece, stepList: stepList,
    // version 8: the walker's occupancy (turning sails left out) and the pieces that turn in walk mode
    walkOccupancy: walkOccupancy, spinPieces: spinPieces,
    // version 2: the brick box
    partKey: partKey, inventory: inventory, remaining: remaining,
    // version 3: sets, state v2, the city
    setState: setState, CITY: CITY, CITIES: CITIES, cityById: cityById, cityOf: cityOf, TOWN14: TOWN14, cityPieces: cityPieces, cityOccupancy: cityOccupancy, plotAt: plotAt,
    // version 4: the generator behind the Kiz Kulesi data (tests try layouts with it)
    _makeKizKulesi: makeKizKulesi,
    // version 5: curved pieces (render draws them from these specs)
    curveSpec: curveSpec, CURVE: CURVE, _makeGalata: makeGalata,
    // version 7: the generator behind the Belém Tower data (test_h/deck.js solves its deck plates with it)
    _makeBelem: makeBelem,
    // version 8: the Kinderdijk windmill generator (test_i/floor.js solves its floor plates with it), sloped walls, plane turns
    _makeWindmill: makeWindmill, THATCH: THATCH, thatchSpec: thatchSpec, thatchIn: thatchIn, capIn: capIn, orientSize: orientSize,
    // version 6: Turkish beside the English data (obj.tr, not enumerable); the box sections; the step-title translator (tests)
    GROUPS_TR: GROUPS_TR, _stepTitleTr: stepTitleTr,
    // version 9: the Pisa generator, the arcade's cells
    _makePisa: makePisa, _makeBigben: makeBigben, clockDials: clockDials, clockAngles: clockAngles, ARCADE: ARCADE,
    // version 10: vehicles (the fishing boat): finished sets, the vehicle's pieces, the sea and the boat's physics
    finished: finished, vehicleParts: vehicleParts, plotPieces: plotPieces, vehicleState: vehicleState, vehicleHome: function (id) { var b = buildingById(id); return b ? vehicleHome(b) : null; },
    seaField: seaField, vehiclePoint: vehiclePoint, boatFits: boatFits, boatContacts: boatContacts, boatStep: boatStep, landingNear: landingNear, bowHalf: bowHalf,
    SEA_SOFT: SOFT, HULL_GAP: HULL_GAP, _makeBoat: makeBoat,
    // version 11: the car: its ground (with the trees and lamp posts render.js placed), physics, getting out and in, the walker's box
    setCityProps: setCityProps, driveField: driveField, carFits: carFits, carContacts: carContacts, carStep: carStep, carExits: carExits,
    carNear: carNear, carDist: carDist, carBlocks: carBlocks, roadAt: roadAt, cityBoards: cityBoards, CAR_GAP: CAR_GAP, CAR_FLOOR: CAR_FLOOR, CAR_SOFT: CAR_SOFT, NEAR_CAR: NEAR_CAR,
    _makeCar: makeCar, _makePlane: makePlane,
    // one step of either vehicle (by its type)
    planeStep: planeStep, airField: airField, planeFloor: planeFloor, planeOut: planeOut, planeBack: planeBack, planeLined: planeLined, planeGroundFree: function (city, x, z) { return planeGroundFree(cityArg(city), x, z); },
    vehicleStep: function (v, st, input, dt, city) { return v && v.type === 'car' ? carStep(v, st, input, dt, city) : boatStep(v, st, input, dt, city); },
    // version 16: where a vehicle rests in a map (the boat at the nearest landing, the car inside the gate), unfinished vehicles back home
    vehicleRest: function (id, city, x, z) { var b = buildingById(id); return b && b.vehicle ? vehicleRest(b, city, x, z) : null; }, homeUnfinished: homeUnfinished
  };
})();
if (typeof module !== 'undefined') module.exports = BF.core;
