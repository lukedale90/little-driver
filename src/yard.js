import * as THREE from 'three';
import { Path, PathBuilder, RAIL_TOP } from './track.js';
import { Network, BridgePath, Route } from './network.js';
import { damp, smoothstep, box, cyl, build, canvasTexture, signTexture, snowify } from './util.js';
import { Puffs } from './particles.js';

// The engine shed yard, inside the loop between Puddle Lane and the river bridge.
// Trains normally run from J1 towards J4 (right to left here):
//
//                      J5 ____ run round ____ J6
//   main line  ===J4=====J2=========================J1====
//                  \___/  \____ coach park ________/
//                       \
//                        shed road (water tower)
//                shed 2  |  shed 1
//                     (turntable)
//
// A day in the yard: stop at the COACH PARK board and unhook, run on to the turntable (filling up
// with water on the way), turn the engine round, come back past the coaches on the run-round
// road, and back on to the other end of them. Now the engine can take the train back the other way.
// The turntable bridge is longer than the engine and tender, and its far end is a dead end,
// so driving on until it stops always leaves the engine right on the bridge.
// The two sheds stand either side of the shed road. An engine starting in a shed, facing out,
// drives on to the turntable, turns it a little to line its tender up with the shed road,
// and backs down the shed road to the coaches.

export const TT_R = 18; // turntable radius (half the bridge length)
const STALL_LEN = 34;
const YARD_GAP = 6.5; // distance between the main line and the coach road
const LOOP_GAP = 5.2; // distance between the coach road and the run-round road
const TOWER_LAT = 5.8; // water tower distance from the shed road
const SPOUT_Y = 6.1;

export class Yard {
  constructor(world) {
    this.world = world;
    const t = (this.track = world.track);
    const L = t.length;
    const net = (this.net = new Network(t));
    const inside = (this.inside = world.inward(L * 0.45));

    // ---- Coach road: leaves the main line at J1 and joins it again at J4. ----
    const S1 = L * 0.405;
    const S4 = L * 0.508;
    const pts = [];
    for (let s = S1; s <= S4 + 0.01; s += 2.5) {
      const e = smoothstep(S1, S1 + 50, s) * (1 - smoothstep(S4 - 50, S4, s));
      pts.push(t.point(s, inside * YARD_GAP * e, 0));
    }
    const road = (this.road = net.addPath(new Path(pts, 'coach road', t)));

    // ---- Run-round road, alongside the coach road (J6 to J5). ----
    const u6 = 55;
    const u5 = 200;
    const loopPts = [];
    for (let u = u6; u <= u5 + 0.01; u += 2.5) {
      const e = smoothstep(u6, u6 + 35, u) * (1 - smoothstep(u5 - 35, u5, u));
      loopPts.push(road.point(u, inside * LOOP_GAP * e, 0));
    }
    const loop = (this.loop = net.addPath(new Path(loopPts, 'run round', t)));
    // Where the front of the train stops to leave the coaches (alongside the run-round road).
    this.coachStopS = 168;

    // ---- Shed road: leaves the coach road at J2 and curves into the loop. ----
    const j2s = 216;
    const f = road.at(j2s);
    const pb = new PathBuilder(f.p.x, f.p.z, Math.atan2(f.t.z, f.t.x)).arc(62, (inside * Math.PI) / 2).straight(52);
    const shedRoad = (this.shedRoad = net.addPath(new Path(pb.points, 'shed road', t)));
    this.towerS = shedRoad.length - 30; // along the shed road
    const endH = pb.h;
    const C = (this.ttCentre = new THREE.Vector3(pb.x + Math.cos(endH) * TT_R, 0, pb.z + Math.sin(endH) * TT_R));

    // ---- Turntable and the two roads into the engine sheds, either side of the shed road. ----
    const approachAngle = endH + Math.PI; // from the middle of the pit out along the shed road
    const tracks = [{ path: shedRoad, end: 1, angle: approachAngle, name: 'Shed road' }];
    this.stalls = [];
    for (const [k, da] of [
      [1, -0.75],
      [2, 0.75],
    ]) {
      const a = approachAngle + da;
      const p0 = new THREE.Vector3(C.x + Math.cos(a) * TT_R, 0, C.z + Math.sin(a) * TT_R);
      const p1 = new THREE.Vector3(C.x + Math.cos(a) * (TT_R + STALL_LEN), 0, C.z + Math.sin(a) * (TT_R + STALL_LEN));
      const sp = [];
      for (let i = 0; i <= 12; i++) sp.push(p0.clone().lerp(p1, i / 12));
      const stall = net.addPath(new Path(sp, `shed ${k}`, t));
      this.stalls.push({ path: stall, angle: a });
      tracks.push({ path: stall, end: 0, angle: a, name: `Shed ${k}` });
    }
    const bridge = (this.bridge = new BridgePath(C, TT_R));
    bridge.angle = approachAngle; // end B lined up with the shed road
    this.homeAngle = approachAngle;
    bridge.ms = t.nearestS(C.x, C.z);
    this.tt = net.addTurntable(bridge, tracks);
    this.ttTarget = null; // angle we're easing towards when snapping

    // ---- Points. ----
    const J = (def) => net.addJunction(def);
    this.j1 = J({ host: t, s: S1, dir: 1, branch: road, bEnd: 0, mainName: 'Main line', branchName: 'Engine sheds' });
    this.j4 = J({ host: t, s: S4, dir: -1, branch: road, bEnd: 1, mainName: 'Main line', branchName: 'Engine sheds' });
    this.j6 = J({ host: road, s: u6, dir: 1, branch: loop, bEnd: 0, mainName: 'Coach park', branchName: 'Run round' });
    this.j5 = J({ host: road, s: u5, dir: -1, branch: loop, bEnd: 1, mainName: 'Coach park', branchName: 'Run round' });
    this.j2 = J({ host: road, s: j2s, dir: 1, branch: shedRoad, bEnd: 0, mainName: 'Main line', branchName: 'Turntable' });
    // The points on the main line go back to the main line once a train has gone through.
    this.j1.springBack = true;
    this.j4.springBack = true;
    // Which way the branch goes off, seen by a train heading into the points: +1 = to the right.
    for (const j of net.junctions) {
      const hf = j.host.at(j.s);
      const bp = j.branch.point(j.bEnd === 0 ? 20 : j.branch.length - 20);
      j.side = Math.sign((bp.x - hf.p.x) * hf.r.x + (bp.z - hf.p.z) * hf.r.z) * j.dir;
    }

    // ---- Flat ground for the whole yard. ----
    this.pad = [];
    const addPad = (path, r, step = 4) => {
      for (let s = 0; s <= path.length; s += step) this.pad.push([path.point(s), r]);
    };
    addPad(road, 9);
    addPad(loop, 9);
    addPad(shedRoad, 10);
    for (const st of this.stalls) addPad(st.path, 12);
    this.pad.push([C.clone(), TT_R + 9]);
    this.pad.push([this.towerPos(), 9]);
    this.box = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };
    for (const [p, r] of this.pad) {
      this.box.x0 = Math.min(this.box.x0, p.x - r);
      this.box.x1 = Math.max(this.box.x1, p.x + r);
      this.box.z0 = Math.min(this.box.z0, p.z - r);
      this.box.z1 = Math.max(this.box.z1, p.z + r);
    }
  }

  // How far a ground point is from the edge of the yard's flat area (negative = inside it).
  padDistance(x, z) {
    const b = this.box;
    const far = Math.max(b.x0 - x, x - b.x1, b.z0 - z, z - b.z1);
    if (far > 80) return far;
    let best = 1e9;
    for (const [p, r] of this.pad) {
      const d = Math.hypot(p.x - x, p.z - z) - r;
      if (d < best) best = d;
    }
    return best;
  }

  // The tower stands to the right of the shed road (heading towards the turntable).
  towerPos() {
    return this.shedRoad.point(this.towerS, TOWER_LAT, 0);
  }

  // Where water falls when the spout is swung right over the track.
  fillPoint() {
    return this.shedRoad.point(this.towerS, 0, 0);
  }

  // Is the tender's filler hole close enough to the spout?
  fillerLinedUp(filler) {
    const p = this.fillPoint();
    return Math.hypot(filler.x - p.x, filler.z - p.z) < 2.6;
  }

  // ---------- Building the models ----------

  build(scene) {
    this.scene = scene;
    const ballastMats = [0, 1, 2].map(
      (k) =>
        new THREE.MeshLambertMaterial({ color: 0x968c7e, flatShading: true, polygonOffset: true, polygonOffsetFactor: 1 + k, polygonOffsetUnits: 4 + k * 4 }),
    );
    this.mats = {
      rail: new THREE.MeshPhongMaterial({ color: 0x9aa0a8, shininess: 90, specular: 0x777777 }),
      sleeper: new THREE.MeshLambertMaterial({ color: 0x6e4b30 }),
      concrete: snowify(new THREE.MeshLambertMaterial({ color: 0xb9b4aa }), 0.6),
      pit: new THREE.MeshLambertMaterial({ color: 0x55504a }),
      pitWall: new THREE.MeshLambertMaterial({ color: 0x8a847a, side: THREE.BackSide }),
      girder: new THREE.MeshPhongMaterial({ color: 0x2f3a45, shininess: 30 }),
      deck: new THREE.MeshLambertMaterial({ color: 0x5b4632 }),
      brick: new THREE.MeshLambertMaterial({ color: 0xa2533b }),
      roof: snowify(new THREE.MeshLambertMaterial({ color: 0x3b4148, flatShading: true }), 0.8),
      trim: new THREE.MeshLambertMaterial({ color: 0xf1e3c6 }),
      dark: new THREE.MeshLambertMaterial({ color: 0x1c1d20 }),
      red: new THREE.MeshLambertMaterial({ color: 0xc0392b }),
      tank: new THREE.MeshLambertMaterial({ color: 0x9c3f2b }),
      steel: new THREE.MeshPhongMaterial({ color: 0x4a4f57, shininess: 40 }),
      green: new THREE.MeshPhongMaterial({ color: 0x2e7d4f, shininess: 50 }),
      brass: new THREE.MeshPhongMaterial({ color: 0xd8ab45, specular: 0xfff0b0, shininess: 90 }),
      hose: new THREE.MeshLambertMaterial({ color: 0x5a4a3a }),
      window: new THREE.MeshLambertMaterial({ color: 0x2c3e50, emissive: 0xffc966, emissiveIntensity: 0 }),
      water: new THREE.MeshBasicMaterial({ color: 0x8fd3ff, transparent: true, opacity: 0.75, depthWrite: false }),
      lampOn: new THREE.MeshBasicMaterial({ color: 0x3dff6a }),
      lampOff: new THREE.MeshBasicMaterial({ color: 0x24302a }),
    };
    this.world.glowMats.push({ mat: this.mats.window, prop: 'emissiveIntensity', day: 0, night: 1 });

    this.trackMeshes(this.road, ballastMats[0]);
    this.trackMeshes(this.loop, ballastMats[1]);
    this.trackMeshes(this.shedRoad, ballastMats[1]);
    for (const st of this.stalls) this.trackMeshes(st.path, ballastMats[2]);
    this.buildTurntable();
    this.buildSheds();
    this.buildTower();
    this.buildPointSigns();
    this.buildExtras();
    this.puffs = new Puffs(scene, 300);
  }

  trackMeshes(path, ballastMat) {
    const ballast = [
      [-2.4, -0.3],
      [-1.65, 0.23],
      [1.65, 0.23],
      [2.4, -0.3],
    ];
    const rail = (c) => [
      [c - 0.04, 0.39],
      [c - 0.04, RAIL_TOP],
      [c + 0.04, RAIL_TOP],
      [c + 0.04, 0.39],
    ];
    const b = new THREE.Mesh(path.sweep(0, path.length, 2, ballast), ballastMat);
    b.receiveShadow = true;
    const r = new THREE.Mesh(build([[path.sweep(0, path.length, 2, rail(-0.7175), true), 0xffffff], [path.sweep(0, path.length, 2, rail(0.7175), true), 0xffffff]]), this.mats.rail);
    r.castShadow = true;
    const count = Math.floor(path.length / 0.65);
    const sl = new THREE.InstancedMesh(new THREE.BoxGeometry(2.5, 0.14, 0.24), this.mats.sleeper, count);
    const m = new THREE.Matrix4();
    for (let i = 0; i < count; i++) sl.setMatrixAt(i, path.matrix(i * 0.65 + 0.3, 0, 0.32, 1, m));
    sl.receiveShadow = true;
    sl.computeBoundingSphere();
    this.scene.add(b, r, sl);
  }

  buildTurntable() {
    const m = this.mats;
    const C = this.ttCentre;
    const g = new THREE.Group();
    g.position.copy(C);
    this.scene.add(g);
    const pit = new THREE.Mesh(new THREE.CircleGeometry(TT_R + 0.2, 64).rotateX(-Math.PI / 2), m.pit);
    pit.position.y = -0.1;
    pit.receiveShadow = true;
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(TT_R + 0.2, TT_R + 0.2, 0.4, 64, 1, true), m.pitWall);
    wall.position.y = 0.1;
    const rim = new THREE.Mesh(new THREE.RingGeometry(TT_R + 0.2, TT_R + 1.3, 64).rotateX(-Math.PI / 2), m.concrete);
    rim.position.y = 0.3;
    rim.receiveShadow = true;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(TT_R - 1.2, 0.07, 6, 96).rotateX(Math.PI / 2), m.rail);
    ring.position.y = -0.04;
    const pivot = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.3, 0.4, 20), m.concrete);
    pivot.position.y = 0.05;
    g.add(pit, wall, rim, ring, pivot);

    // Little lamps on the rim: green when the bridge is lined up with that track.
    this.ttLamps = [];
    for (const tr of this.tt.tracks) {
      const lamp = new THREE.Group();
      const a = tr.angle;
      const side = 2.6;
      lamp.position.set(Math.cos(a) * (TT_R + 0.8) - Math.sin(a) * side, 0.3, Math.sin(a) * (TT_R + 0.8) + Math.cos(a) * side);
      lamp.add(new THREE.Mesh(cyl(0.06, 0.06, 1.1, 6, 0, 0.55, 0), m.dark));
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), m.lampOff);
      bulb.position.y = 1.2;
      lamp.add(bulb);
      g.add(lamp);
      this.ttLamps.push({ track: tr, bulb });
    }

    // The bridge: two girders, a deck, rails, wheels at each end and a little driver's hut.
    const b = (this.bridgeMesh = new THREE.Group());
    const len = TT_R * 2;
    const parts = new THREE.Group();
    for (const z of [-1.25, 1.25]) {
      const gir = new THREE.Mesh(box(len, 0.8, 0.3, 0, 0.0, z), m.girder);
      gir.castShadow = true;
      parts.add(gir);
      parts.add(new THREE.Mesh(box(len, 0.1, 0.9, 0, 0.42, z * 1.55), m.deck));
      // Handrails along the walkways.
      parts.add(new THREE.Mesh(box(len - 1, 0.06, 0.06, 0, 1.45, z * 1.95), m.trim));
      for (let x = -TT_R + 1; x <= TT_R - 1; x += 3) parts.add(new THREE.Mesh(box(0.06, 1.0, 0.06, x, 0.95, z * 1.95), m.trim));
    }
    for (let x = -TT_R + 0.5; x <= TT_R - 0.5; x += 0.65) parts.add(new THREE.Mesh(box(0.24, 0.14, 2.5, x, 0.32, 0), m.sleeper));
    for (const z of [-0.7175, 0.7175]) parts.add(new THREE.Mesh(box(len, 0.16, 0.08, 0, RAIL_TOP - 0.08, z), m.rail));
    for (const x of [-TT_R + 0.9, TT_R - 0.9]) parts.add(new THREE.Mesh(box(0.8, 0.5, 2.0, x, -0.2, 0), m.dark));
    // The hut sits on the side walkway at end A.
    const hut = new THREE.Group();
    hut.position.set(-TT_R + 3.2, 0.45, -2.35);
    hut.add(new THREE.Mesh(box(2.2, 2.2, 1.4, 0, 1.1, 0), m.red));
    hut.add(new THREE.Mesh(box(2.6, 0.2, 1.8, 0, 2.3, 0), m.roof));
    hut.add(new THREE.Mesh(box(1.0, 0.7, 0.05, 0.2, 1.4, 0.71), m.window));
    hut.children.forEach((c) => (c.castShadow = true));
    parts.add(hut);
    b.add(parts);
    b.position.copy(C);
    this.scene.add(b);
  }

  buildSheds() {
    const m = this.mats;
    const C = this.ttCentre;
    const sign = signTexture('ENGINE SHED', { w: 512, h: 96, bg: '#2b2b2b', fg: '#f7d774', font: 'bold 54px sans-serif', border: '#f7d774' });
    for (const st of this.stalls) {
      const a = st.angle;
      const g = new THREE.Group();
      // Local +X runs out along the stall from the turntable.
      g.position.copy(C);
      g.rotation.y = -a;
      const x0 = TT_R + 5;
      const x1 = TT_R + STALL_LEN + 1;
      const Lb = x1 - x0;
      const xm = (x0 + x1) / 2;
      const W = 3.9;
      const H = 6.6;
      const walls = [
        box(Lb, H, 0.4, xm, H / 2, W),
        box(Lb, H, 0.4, xm, H / 2, -W),
        box(0.4, H, W * 2 + 0.4, x1, H / 2, 0),
        // Front wall either side of the big doorway, and above it.
        box(0.5, H, 0.9, x0, H / 2, W - 0.45),
        box(0.5, H, 0.9, x0, H / 2, -W + 0.45),
        box(0.5, 1.0, W * 2, x0, H - 0.5, 0),
      ];
      for (const geo of walls) {
        const w = new THREE.Mesh(geo, m.brick);
        w.castShadow = true;
        w.receiveShadow = true;
        g.add(w);
      }
      // Pale stripes and windows down each side.
      for (const z of [W + 0.21, -W - 0.21]) {
        g.add(new THREE.Mesh(box(Lb, 0.25, 0.04, xm, H - 0.15, z), m.trim));
        for (let x = x0 + 3; x < x1 - 1; x += 4.2) g.add(new THREE.Mesh(box(2.0, 1.6, 0.06, x, 3.9, z), m.window));
      }
      // Gable roof with smoke vents.
      const roofShape = new THREE.Shape([new THREE.Vector2(-W - 0.8, 0), new THREE.Vector2(W + 0.8, 0), new THREE.Vector2(0, 2.4)]);
      // The roof comes off (out of sight) when you watch an engine inside from outside.
      const top = (st.roof = new THREE.Group());
      g.add(top);
      const roof = new THREE.Mesh(new THREE.ExtrudeGeometry(roofShape, { depth: Lb + 1.2, bevelEnabled: false }).rotateY(Math.PI / 2).translate(x0 - 0.6, H, 0), m.roof);
      roof.castShadow = true;
      top.add(roof);
      for (let x = x0 + 5; x < x1; x += 9) top.add(new THREE.Mesh(box(1.4, 1.4, 1.4, x, H + 2.5, 0), m.dark));
      const board = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 0.95), new THREE.MeshLambertMaterial({ map: sign }));
      board.position.set(x0 - 0.27, H - 0.5, 0);
      board.rotation.y = -Math.PI / 2;
      g.add(board);
      // Buffer stop at the end of the road.
      const bs = new THREE.Group();
      bs.position.set(x1 - 1.4, 0, 0);
      bs.add(new THREE.Mesh(box(0.5, 1.1, 2.6, 0, 1.0, 0), m.red));
      for (const z of [-0.85, 0.85]) bs.add(new THREE.Mesh(cyl(0.22, 0.22, 0.6, 12, 0, 0, 0).rotateZ(Math.PI / 2).translate(-0.5, 1.15, z), m.dark));
      g.add(bs);
      this.scene.add(g);
    }
  }

  buildTower() {
    const m = this.mats;
    const road = this.shedRoad;
    const g = (this.tower = new THREE.Group());
    road.place(g, this.towerS, TOWER_LAT, 0);
    // In tower coordinates +Z runs along the shed road towards the turntable, +X is to the left,
    // so the track (on the tower's left) is at local +X.
    this.trackSide = 1;
    const tx = this.trackSide * TOWER_LAT;
    const legs = [];
    for (const x of [-1.7, 1.7]) for (const z of [-1.7, 1.7]) legs.push(box(0.3, 7.2, 0.3, x, 3.6, z));
    for (const y of [2.2, 4.6]) {
      legs.push(box(3.4, 0.16, 0.16, 0, y, 1.7), box(3.4, 0.16, 0.16, 0, y, -1.7), box(0.16, 0.16, 3.4, 1.7, y, 0), box(0.16, 0.16, 3.4, -1.7, y, 0));
    }
    for (const geo of legs) g.add(new THREE.Mesh(geo, m.steel));
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(2.7, 2.7, 3.3, 28), m.tank);
    tank.position.y = 8.85;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(3.0, 1.4, 28), m.roof);
    roof.position.y = 11.2;
    g.add(tank, roof);
    for (const y of [7.5, 8.85, 10.2]) g.add(new THREE.Mesh(new THREE.TorusGeometry(2.72, 0.06, 6, 40).rotateX(Math.PI / 2).translate(0, y, 0), m.dark));
    g.add(new THREE.Mesh(box(0.5, 0.5, 0.5, 0, 12.1, 0), m.dark));
    // Ladder up one leg.
    for (let y = 0.4; y < 7.1; y += 0.45) g.add(new THREE.Mesh(box(0.6, 0.05, 0.05, -1.7 - 0.35, y, 0), m.steel));
    // Pipe down from the tank to the spout's swivel.
    const sx = this.trackSide * 2.2;
    g.add(new THREE.Mesh(cyl(0.2, 0.2, 1.2, 12, sx, SPOUT_Y + 0.6, 0), m.steel));
    g.add(new THREE.Mesh(cyl(0.34, 0.34, 0.3, 14, sx, SPOUT_Y, 0), m.brass));
    // The swinging spout. Parked, it points along the track; swung, it reaches over the middle of the track.
    const spout = (this.spout = new THREE.Group());
    spout.position.set(sx, SPOUT_Y, 0);
    const reach = Math.abs(tx - sx);
    spout.add(new THREE.Mesh(cyl(0.17, 0.17, reach, 12, 0, 0, 0).rotateX(Math.PI / 2).translate(0, 0, reach / 2), m.steel));
    spout.add(new THREE.Mesh(cyl(0.2, 0.2, 0.5, 12, 0, -0.15, reach), m.steel));
    const hose = new THREE.Mesh(cyl(0.16, 0.13, 1.4, 10, 0, -1.1, reach), m.hose);
    spout.add(hose);
    this.nozzle = new THREE.Object3D();
    this.nozzle.position.set(0, -1.85, reach);
    spout.add(this.nozzle);
    this.spoutHit = new THREE.Mesh(box(1.4, 2.6, reach + 1, 0, -0.8, reach / 2), new THREE.MeshBasicMaterial({ visible: false }));
    spout.add(this.spoutHit);
    g.add(spout);
    this.spoutAngle = 0; // 0 = parked along the track, 1 = over the track
    this.spoutTarget = 0;
    // Hand pump at the foot of the tower, on the track side.
    const pump = new THREE.Group();
    pump.position.set(this.trackSide * 2.3, 0, 2.9);
    pump.add(new THREE.Mesh(cyl(0.35, 0.42, 1.3, 14, 0, 0.65, 0), m.green));
    pump.add(new THREE.Mesh(cyl(0.12, 0.12, 0.9, 8, 0, 1.6, 0), m.steel));
    const handle = (this.pumpHandle = new THREE.Group());
    handle.position.set(0, 2.0, 0);
    handle.add(new THREE.Mesh(box(0.12, 0.12, 2.0, 0, 0, -0.7), m.steel));
    handle.add(new THREE.Mesh(cyl(0.11, 0.11, 0.5, 8, 0, 0, -1.7).rotateZ(Math.PI / 2), m.red));
    pump.add(handle);
    this.pumpHit = new THREE.Mesh(box(1.6, 2.8, 3.2, 0, 1.4, -0.6), new THREE.MeshBasicMaterial({ visible: false }));
    pump.add(this.pumpHit);
    g.add(pump);
    this.pumpPhase = 0;
    // The falling water.
    const stream = (this.stream = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.2, 1, 10, 1, true).translate(0, -0.5, 0), m.water));
    stream.visible = false;
    this.scene.add(stream);
    g.children.forEach((c) => (c.castShadow = true));
    this.scene.add(g);
  }

  // Signs by each set of points showing which way they're set, facing trains coming towards them.
  buildPointSigns() {
    const arrow = (kind) =>
      canvasTexture(128, 128, (ctx, w, h) => {
        ctx.fillStyle = '#111';
        ctx.beginPath();
        ctx.arc(w / 2, h / 2, w / 2 - 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 6;
        ctx.stroke();
        ctx.translate(w / 2, h / 2);
        ctx.rotate(kind === 'left' ? -0.6 : kind === 'right' ? 0.6 : 0);
        ctx.fillStyle = kind === 'straight' ? '#ffffff' : '#ffd84a';
        ctx.beginPath();
        ctx.moveTo(0, -40);
        ctx.lineTo(28, -6);
        ctx.lineTo(10, -6);
        ctx.lineTo(10, 38);
        ctx.lineTo(-10, 38);
        ctx.lineTo(-10, -6);
        ctx.lineTo(-28, -6);
        ctx.closePath();
        ctx.fill();
      });
    this.arrowTex = { straight: arrow('straight'), left: arrow('left'), right: arrow('right') };
    this.signs = [];
    for (const j of this.net.junctions) {
      const g = new THREE.Group();
      // Stand a few metres before the points on the side away from the branch.
      j.host.place(g, j.s - j.dir * 7, -j.side * j.dir * 3.0, 0);
      if (j.dir < 0) g.rotateY(Math.PI);
      g.add(new THREE.Mesh(cyl(0.07, 0.07, 2.6, 6, 0, 1.3, 0), this.mats.dark));
      const mat = new THREE.MeshBasicMaterial({ map: this.arrowTex.straight, transparent: true });
      const disc = new THREE.Mesh(new THREE.CircleGeometry(0.6, 24).rotateY(Math.PI), mat);
      disc.position.y = 2.7;
      g.add(disc);
      const back = new THREE.Mesh(new THREE.CircleGeometry(0.62, 24), this.mats.dark);
      back.position.set(0, 2.7, 0.01);
      g.add(back);
      this.scene.add(g);
      this.signs.push({ j, mat, disc, shown: null, pop: 0 });
    }
  }

  buildExtras() {
    const m = this.mats;
    // A little yard office beside the coach road.
    const hutPos = this.road.at(130);
    const hut = new THREE.Group();
    hut.position.copy(hutPos.p).addScaledVector(hutPos.r, this.inside * (LOOP_GAP + 9));
    hut.rotation.y = Math.atan2(hutPos.t.x, hutPos.t.z);
    hut.add(new THREE.Mesh(box(5, 3, 3.5, 0, 1.5, 0), m.trim));
    hut.add(new THREE.Mesh(box(5.6, 0.3, 4.1, 0, 3.15, 0), m.roof));
    hut.add(new THREE.Mesh(box(0.06, 1.0, 1.4, -2.53 * this.inside, 1.8, 0.6), m.window));
    hut.add(new THREE.Mesh(box(0.06, 2.0, 0.9, -2.53 * this.inside, 1.0, -0.9), m.red));
    hut.children.forEach((c) => (c.castShadow = true));
    this.scene.add(hut);
    // A board showing where to stop and leave the coaches.
    const tex = signTexture('COACH PARK', { w: 512, h: 96, bg: '#1f3a2f', fg: '#f7d774', font: 'bold 58px sans-serif', border: '#f7d774' });
    const board = new THREE.Group();
    this.road.place(board, this.coachStopS + 3, -this.inside * 3.0, 0);
    board.add(new THREE.Mesh(cyl(0.07, 0.07, 2.6, 6, 0, 1.3, 0), m.dark));
    const face = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 0.38), new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide }));
    face.position.y = 2.75;
    face.rotation.y = Math.PI;
    board.add(face);
    const stop = new THREE.Mesh(new THREE.CircleGeometry(0.32, 20).rotateY(Math.PI), new THREE.MeshBasicMaterial({ color: 0xd63031 }));
    stop.position.y = 2.1;
    board.add(stop);
    this.scene.add(board);
  }

  // ---------- Every frame ----------

  update(dt, light) {
    // Turntable: ease into a lined-up position when snapping.
    if (this.ttTarget !== null) {
      const d = angleTo(this.bridge.angle, this.ttTarget);
      const step = Math.sign(d) * Math.min(Math.abs(d), dt * 0.25);
      this.bridge.angle += step;
      if (Math.abs(d) < 1e-4) {
        this.bridge.angle = this.ttTarget;
        this.ttTarget = null;
        this.onLocked?.();
      }
    }
    this.bridgeMesh.rotation.y = -this.bridge.angle;
    for (const l of this.ttLamps) {
      const on = this.net.alignedTrack(this.tt, 0) === l.track || this.net.alignedTrack(this.tt, 1) === l.track;
      l.bulb.material = on ? this.mats.lampOn : this.mats.lampOff;
    }

    // Points signs.
    for (const sg of this.signs) {
      const want = sg.j.state === 'branch' ? (sg.j.side > 0 ? 'right' : 'left') : 'straight';
      if (sg.shown !== want) {
        if (sg.shown) sg.pop = 1;
        sg.shown = want;
        sg.mat.map = this.arrowTex[want];
        sg.mat.needsUpdate = true;
      }
      sg.pop = Math.max(0, sg.pop - dt * 3);
      sg.disc.scale.setScalar(1 + sg.pop * 0.35);
    }

    // Water tower spout and pump.
    this.spoutAngle = damp(this.spoutAngle, this.spoutTarget, 3.2, dt);
    if (Math.abs(this.spoutAngle - this.spoutTarget) < 0.002) this.spoutAngle = this.spoutTarget;
    this.spout.rotation.y = this.trackSide * this.spoutAngle * (Math.PI / 2);
    this.pumpHandle.rotation.x = -0.45 + Math.sin(this.pumpPhase) * 0.45;
    this.puffs.update(dt, light);
  }

  get spoutOver() {
    return this.spoutAngle > 0.97;
  }

  // Show water falling from the nozzle to whatever is below (tender or ground).
  pour(dt, flow, bottomY) {
    const s = this.stream;
    s.visible = flow > 0.02;
    if (!s.visible) return;
    this.tower.updateMatrixWorld();
    const top = this.nozzle.getWorldPosition(new THREE.Vector3());
    const len = Math.max(0.2, top.y - bottomY);
    s.position.copy(top);
    s.scale.set(0.6 + flow * 0.5, len, 0.6 + flow * 0.5);
    this.waterTimer = (this.waterTimer || 0) - dt;
    if (this.waterTimer <= 0) {
      this.waterTimer = 0.04;
      const at = top.clone().setY(bottomY + 0.1);
      for (let i = 0; i < 2; i++) {
        const v = new THREE.Vector3((Math.random() - 0.5) * 2.2, 1.2 + Math.random() * 1.6, (Math.random() - 0.5) * 2.2);
        this.puffs.emit(at, v, { life: 0.7, size0: 0.25, size1: 0.9, alpha: 0.75, color: [0.75, 0.9, 1], rise: -6, drag: 1.5 });
      }
    }
  }

  resetTurntable() {
    this.bridge.angle = this.homeAngle;
    this.ttTarget = null;
    this.spoutTarget = 0;
    this.spoutAngle = 0;
  }

  // Swing the turntable by an angle (radians) and stop any snapping.
  spin(da) {
    this.ttTarget = null;
    this.bridge.angle += da;
  }

  // The nearest lined-up angle (either end of the bridge to any track) and how far away it is.
  nearestLock() {
    let best = null;
    for (const tr of this.tt.tracks) {
      for (const a of [tr.angle, tr.angle - Math.PI]) {
        const d = angleTo(this.bridge.angle, a);
        if (!best || Math.abs(d) < Math.abs(best.d)) best = { angle: this.bridge.angle + d, d, track: tr };
      }
    }
    return best;
  }

  snap(maxAngle = 0.35) {
    const n = this.nearestLock();
    if (n && Math.abs(n.d) <= maxAngle) this.ttTarget = n.angle;
    return n;
  }

  // Name of the track each end of the bridge is lined up with.
  lineup() {
    const a = this.net.alignedTrack(this.tt, 0);
    const b = this.net.alignedTrack(this.tt, 1);
    return a || b;
  }

  // Camera spots for the close-up views.
  // At the water tower: across the track from the tower, looking at the spout and the tender.
  waterCamera() {
    const f = this.shedRoad.at(this.towerS);
    const tower = this.towerPos();
    const pos = f.p.clone().addScaledVector(f.r, -14).addScaledVector(f.t, -10);
    pos.y = 8.5;
    const look = f.p.clone().lerp(tower, 0.45).addScaledVector(f.t, 1.5);
    look.y = 5.2;
    return { pos, look };
  }

  // High over the turntable, from the far side, looking back towards the sheds and the shed road.
  turntableCamera() {
    const C = this.ttCentre;
    const a = this.homeAngle + Math.PI + 0.3;
    const pos = new THREE.Vector3(C.x + Math.cos(a) * 40, 52, C.z + Math.sin(a) * 40);
    // Aim a little short of the middle so the pit sits above the buttons.
    const look = new THREE.Vector3(C.x + Math.cos(a) * 4, 0, C.z + Math.sin(a) * 4);
    return { pos, look };
  }

  // Start the day with the engine inside shed 1, facing out, and the coaches in the coach park.
  shedStart(train) {
    const engCars = train.cars.slice(0, train.engineCars).map((car) => ({ car }));
    const rakeCars = train.cars.slice(train.engineCars).map((car) => ({ car }));
    const le = train.consistLength(engCars);
    const lr = train.consistLength(rakeCars);
    const stall = this.stalls[0];
    const front = 5.8; // just inside the doors
    train.resetApart(Route.on(this.net, stall.path, front + le, front), Route.on(this.net, this.road, this.coachStopS - lr, this.coachStopS));
    this.bridge.angle = stall.angle; // lined up, ready to drive out
    this.ttTarget = null;
  }

  // Is this route (an engine) standing close to the turntable on one of its tracks?
  nearTurntable(route) {
    for (const e of [route.endA(), route.endB()]) {
      for (const tr of this.tt.tracks) {
        if (e.path !== tr.path) continue;
        const d = tr.end === 1 ? tr.path.length - e.s : e.s;
        if (d < 25) return true;
      }
    }
    return false;
  }

  // Which shed (if any) a route is in.
  stallOf(route) {
    return this.stalls.find((st) => route.onlyOn(st.path)) || null;
  }

  // Take the roof off a shed while watching an engine inside it from outside.
  showRoofs(hideFor) {
    for (const st of this.stalls) st.roof.visible = st !== hideFor;
  }
}

function angleTo(from, to) {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
