import * as THREE from 'three';
import { CONFIG } from './config.js';
import { UP, lerp, smoothstep, rng, build, box, cyl, vcMat, canvasTexture, EMOJI_FONT, mergeSimple, snowify } from './util.js';
import { RAIL_TOP } from './track.js';
import { Station } from './stations.js';
import { Crossing } from './crossing.js';
import { Yard } from './yard.js';

const TERRAIN_W = 2000;
const TERRAIN_D = 1600;
export const WATER_Y = -2.4;

function distToPolyline(x, z, pts) {
  let best = 1e18;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i].x, az = pts[i].z;
    const bx = pts[i + 1].x, bz = pts[i + 1].z;
    const dx = bx - ax, dz = bz - az;
    const len2 = dx * dx + dz * dz || 1;
    let t = ((x - ax) * dx + (z - az) * dz) / len2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = ax + dx * t - x;
    const pz = az + dz * t - z;
    const d = px * px + pz * pz;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

export class World {
  constructor(scene, track) {
    this.scene = scene;
    this.track = track;
    this.rand = rng(7);
    this.glowMats = []; // { mat, day, night } — things that light up at night
    this.animals = [];
    this.updaters = [];

    this.makeLayout();
    this.yard = new Yard(this);
    this.buildTerrain();
    this.buildWater();
    this.buildTrack();
    this.yard.build(scene);
    this.buildTunnel();
    this.buildBridge();
    this.stations = this.layout.stations.map((def, i) => new Station(this, def, i));
    this.crossing = new Crossing(this, this.layout.crossing.s);
    this.buildWhistleBoards();
    this.buildHouses();
    this.buildTrees();
    this.buildFarm();
    this.buildAnimals();
  }

  // Where everything goes, as distances along the track.
  makeLayout() {
    const L = this.track.length;
    const t = this.track;
    this.layout = {
      stations: CONFIG.stations.map((name, i) => ({
        name,
        s0: [30, L * 0.36, L * 0.72][i] ?? L * (0.2 + i * 0.25),
        length: 100,
        side: [1, -1, 1][i] ?? 1,
      })),
      tunnel: { s0: L * 0.16, s1: L * 0.16 + 150 },
      bridge: { s: L * 0.53, half: 42 },
      crossing: { s: L * 0.62 },
      farm: { s: L * 0.88 },
      cows: { s: L * 0.27 },
    };

    // Which way is "inside the loop" at a given point.
    this.inward = (s) => {
      const f = t.at(s);
      return Math.sign(-(f.r.x * f.p.x + f.r.z * f.p.z)) || 1;
    };

    // A river flows in from the hills, under the bridge, into a lake inside the loop.
    const b = t.at(this.layout.bridge.s);
    const inw = b.r.clone().multiplyScalar(this.inward(this.layout.bridge.s));
    const P = (o, a) => b.p.clone().addScaledVector(inw, o).addScaledVector(b.t, a);
    const riverCurve = new THREE.CatmullRomCurve3([
      P(-1100, 150), P(-600, -70), P(-260, 50), P(-80, 0), P(0, 0), P(80, 0), P(140, -25), P(195, -10),
    ]);
    this.river = riverCurve.getSpacedPoints(80);
    this.lake = { c: P(200, -10), r: 55 };

    // A country road crosses the railway at the level crossing.
    const c = t.at(this.layout.crossing.s);
    const cin = this.inward(this.layout.crossing.s);
    this.road = {
      a: c.p.clone().addScaledVector(c.r, -cin * 430),
      b: c.p.clone().addScaledVector(c.r, cin * 120),
      inSign: cin,
    };

    const tun = this.layout.tunnel;
    this.tunnelPts = [];
    for (let i = 0; i <= 6; i++) this.tunnelPts.push(t.at(lerp(tun.s0, tun.s1, i / 6)).p.clone());
    this.tunnelCentre = t.at((tun.s0 + tun.s1) / 2).p.clone();
  }

  roadDist(x, z) {
    return distToPolyline(x, z, [this.road.a, this.road.b]);
  }
  riverDist(x, z) {
    return distToPolyline(x, z, this.river);
  }
  lakeDist(x, z) {
    return Math.hypot(x - this.lake.c.x, z - this.lake.c.z);
  }

  // Ground height. Flat along the railway and road, with hills, mountains, a river and a lake.
  height(x, z) {
    let h =
      1.2 +
      2.8 * Math.sin(x * 0.012 + 0.5) * Math.cos(z * 0.01) +
      1.8 * Math.sin(x * 0.027 + z * 0.021) +
      1.0 * Math.sin(z * 0.043 - x * 0.017);
    const e = Math.sqrt((x / 640) ** 2 + (z / 450) ** 2);
    h += smoothstep(0.95, 1.5, e) * (60 + 28 * Math.sin(x * 0.009 + 1) * Math.cos(z * 0.012));
    const dt = Math.hypot(x - this.tunnelCentre.x, z - this.tunnelCentre.z);
    h += 34 * Math.exp(-(dt * dt) / (110 * 110));

    h = lerp(-0.25, h, smoothstep(14, 60, this.track.distance(x, z)));
    if (this.yard) h = lerp(-0.25, h, smoothstep(0, 30, this.yard.padDistance(x, z)));
    h = lerp(-0.25, h, smoothstep(7, 22, this.roadDist(x, z)));
    h = lerp(-5.5, h, smoothstep(8, 24, this.riverDist(x, z)));
    h = lerp(-6, h, smoothstep(this.lake.r - 10, this.lake.r + 18, this.lakeDist(x, z)));
    return h;
  }

  buildTerrain() {
    const geo = new THREE.PlaneGeometry(TERRAIN_W, TERRAIN_D, 250, 200);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    const grassA = new THREE.Color(0x7cc653);
    const grassB = new THREE.Color(0x5daa3f);
    const darkGrass = new THREE.Color(0x4a8f37);
    const sand = new THREE.Color(0xd9c48c);
    const rock = new THREE.Color(0x8d8878);
    const snow = new THREE.Color(0xf3f5f8);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const h = this.height(x, z);
      pos.setY(i, h);
      const n = 0.5 + 0.5 * (Math.sin(x * 0.05) * Math.cos(z * 0.045) * 0.6 + Math.sin(x * 0.13 + z * 0.09) * 0.4);
      if (h < -1.2) c.copy(sand);
      else if (h < 14) c.copy(grassA).lerp(grassB, n);
      else if (h < 34) c.copy(grassB).lerp(darkGrass, smoothstep(14, 34, h));
      else if (h < 58) c.copy(darkGrass).lerp(rock, smoothstep(34, 50, h));
      else c.copy(rock).lerp(snow, smoothstep(58, 72, h));
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, snowify(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), 0.88));
    mesh.receiveShadow = true;
    this.scene.add(mesh);
  }

  buildWater() {
    const geo = new THREE.PlaneGeometry(TERRAIN_W, TERRAIN_D).rotateX(-Math.PI / 2);
    // In the snow the lake freezes over to pale ice.
    const mat = snowify(new THREE.MeshPhongMaterial({ color: 0x3f9ee8, shininess: 90, specular: 0x88bbff }), 0.6);
    const water = new THREE.Mesh(geo, mat);
    water.position.y = WATER_Y;
    water.receiveShadow = true;
    this.scene.add(water);
    this.water = water;
  }

  buildTrack() {
    const t = this.track;
    const L = t.length;
    const ballastMat = new THREE.MeshLambertMaterial({ color: 0x9b9184, flatShading: true });
    const railMat = new THREE.MeshPhongMaterial({ color: 0x9aa0a8, shininess: 90, specular: 0x777777 });
    const sleeperMat = new THREE.MeshLambertMaterial({ color: 0x6e4b30 });
    const sleeperGeo = new THREE.BoxGeometry(2.5, 0.14, 0.24);
    const ballast = [
      [-2.5, -0.32],
      [-1.7, 0.25],
      [1.7, 0.25],
      [2.5, -0.32],
    ];
    const rail = (c) => [
      [c - 0.04, 0.39],
      [c - 0.04, RAIL_TOP],
      [c + 0.04, RAIL_TOP],
      [c + 0.04, 0.39],
    ];
    const chunk = 250;
    const m = new THREE.Matrix4();
    for (let s0 = 0; s0 < L; s0 += chunk) {
      const s1 = Math.min(L, s0 + chunk);
      const b = new THREE.Mesh(t.sweep(s0, s1, 2, ballast), ballastMat);
      b.receiveShadow = true;
      this.scene.add(b);

      const railGeo = mergeSimple([t.sweep(s0, s1, 2, rail(-0.7175), true), t.sweep(s0, s1, 2, rail(0.7175), true)]);
      const r = new THREE.Mesh(railGeo, railMat);
      r.castShadow = true;
      this.scene.add(r);

      const count = Math.floor((s1 - s0) / 0.65);
      const sl = new THREE.InstancedMesh(sleeperGeo, sleeperMat, count);
      for (let i = 0; i < count; i++) sl.setMatrixAt(i, t.matrix(s0 + i * 0.65 + 0.3, 0, 0.32, 1, m));
      sl.receiveShadow = true;
      sl.computeBoundingSphere();
      this.scene.add(sl);
    }
  }

  buildTunnel() {
    const t = this.track;
    const { s0, s1 } = this.layout.tunnel;
    const A = 3.4; // half width
    const WH = 4.4; // wall height before the arch starts
    const arch = [[A, -0.3]];
    for (let i = 0; i <= 16; i++) {
      const a = (Math.PI * i) / 16;
      arch.push([A * Math.cos(a), WH + A * Math.sin(a)]);
    }
    arch.push([-A, -0.3]);

    const liningMat = new THREE.MeshLambertMaterial({ color: 0x6a6158, side: THREE.DoubleSide, flatShading: true });
    this.scene.add(new THREE.Mesh(t.sweep(s0 - 0.8, s1 + 0.8, 3, arch), liningMat));
    const floor = t.sweep(s0 - 0.8, s1 + 0.8, 3, [
      [-A, -0.2],
      [A, -0.2],
    ]);
    this.scene.add(new THREE.Mesh(floor, new THREE.MeshLambertMaterial({ color: 0x4a443e })));

    // The hill the tunnel goes through.
    const HW = 58;
    const HH = 19;
    const outer = [];
    for (let i = 0; i <= 24; i++) {
      const lat = -HW + (2 * HW * i) / 24;
      const k = Math.max(0, 1 - (lat / HW) ** 2);
      outer.push([lat, -1 + (HH + 1) * Math.pow(k, 0.75) + 1.2 * Math.sin(i * 1.3) * k]);
    }
    this.loafHeight = (lat) => -1 + (HH + 1) * Math.pow(Math.max(0, 1 - (lat / HW) ** 2), 0.75);
    const hillMat = snowify(new THREE.MeshLambertMaterial({ color: 0x5ea845, flatShading: true, side: THREE.DoubleSide }), 0.88);
    const hill = new THREE.Mesh(t.sweep(s0, s1, 4, outer), hillMat);
    hill.receiveShadow = true;
    hill.castShadow = true;
    this.scene.add(hill);

    const v2 = (pts) => pts.map(([x, y]) => new THREE.Vector2(x, y));
    const capShape = new THREE.Shape(v2(outer));
    capShape.holes.push(new THREE.Path(v2(arch)));
    this.scene.add(new THREE.Mesh(t.crossSection(capShape, s0), hillMat));
    this.scene.add(new THREE.Mesh(t.crossSection(capShape, s1), hillMat));

    // Stone portals at each end.
    const stoneMat = new THREE.MeshLambertMaterial({ color: 0x8c7f6e, side: THREE.DoubleSide, flatShading: true });
    const PW = A + 1.8;
    const PH = WH + A + 1.4;
    const facade = [
      [-PW, -0.3],
      [-PW, PH],
      [PW, PH],
      [PW, -0.3],
    ];
    const fShape = new THREE.Shape(v2(facade));
    fShape.holes.push(new THREE.Path(v2(arch)));
    for (const [a, b, face] of [
      [s0 - 0.8, s0 + 0.4, s0 - 0.8],
      [s1 - 0.4, s1 + 0.8, s1 + 0.8],
    ]) {
      this.scene.add(new THREE.Mesh(t.crossSection(fShape, face), stoneMat));
      this.scene.add(new THREE.Mesh(t.sweep(a, b, 0.6, facade), stoneMat));
    }

    // Little lamps along the walls.
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xffb347 });
    const n = Math.floor((s1 - s0) / 16);
    const lamps = new THREE.InstancedMesh(new THREE.BoxGeometry(0.15, 0.3, 0.4), lampMat, n * 2);
    const m = new THREE.Matrix4();
    for (let i = 0; i < n; i++) {
      const s = s0 + 8 + i * 16;
      lamps.setMatrixAt(i * 2, t.matrix(s, A - 0.08, WH - 0.4, 1, m));
      lamps.setMatrixAt(i * 2 + 1, t.matrix(s, -A + 0.08, WH - 0.4, 1, m));
    }
    lamps.computeBoundingSphere();
    this.scene.add(lamps);
    this.tunnelLat = HW;
  }

  // 1 inside the tunnel or nearly, fading to 0 by 50 m away (so the wheel camera can tuck in).
  tunnelNear(s) {
    const { s0, s1 } = this.layout.tunnel;
    const t = this.track;
    if (t.wrap(s - s0) < s1 - s0) return 1;
    const d = Math.min(t.wrap(s0 - s), t.wrap(s - s1));
    return 1 - smoothstep(20, 50, d);
  }

  // 0 outside, rising to 1 a little way inside the tunnel.
  tunnelFactor(s) {
    const { s0, s1 } = this.layout.tunnel;
    s = this.track.wrap(s);
    const d = Math.min(s - s0, s1 - s);
    return d < 0 ? 0 : smoothstep(0, 22, d);
  }

  buildBridge() {
    const t = this.track;
    const { s, half } = this.layout.bridge;
    const a = s - half;
    const b = s + half;
    const deckMat = new THREE.MeshLambertMaterial({ color: 0x8a7f75, flatShading: true });
    const steelMat = new THREE.MeshLambertMaterial({ color: 0xd63c2f });
    const deck = [
      [-3.3, -1.7],
      [-3.3, -0.28],
      [3.3, -0.28],
      [3.3, -1.7],
    ];
    const deckMesh = new THREE.Mesh(t.sweep(a, b, 2, deck, true), deckMat);
    deckMesh.castShadow = deckMesh.receiveShadow = true;
    this.scene.add(deckMesh);

    const geos = [];
    for (const side of [-1, 1]) {
      const lat = 3.45 * side;
      geos.push(
        t.sweep(a, b, 2, [
          [lat - 0.12, -0.3],
          [lat - 0.12, 0.8],
          [lat + 0.12, 0.8],
          [lat + 0.12, -0.3],
        ], true),
      );
      const archPts = [];
      for (let i = 0; i <= 16; i++) {
        const u = i / 16;
        archPts.push(t.point(a + 1 + u * (b - a - 2), lat, -0.3 + 10 * Math.sin(Math.PI * u)));
      }
      geos.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(archPts), 48, 0.3, 6, false));
      // Hangers from the arch down to the deck.
      for (let i = 1; i < 12; i++) {
        const u = i / 12;
        const top = -0.3 + 10 * Math.sin(Math.PI * u);
        const p = t.point(a + 1 + u * (b - a - 2), lat, 0);
        geos.push(new THREE.CylinderGeometry(0.06, 0.06, top, 5).translate(p.x, top / 2, p.z));
      }
    }
    // Cross beams over the top.
    for (const u of [0.38, 0.5, 0.62]) {
      const sAt = a + 1 + u * (b - a - 2);
      const y = -0.3 + 10 * Math.sin(Math.PI * u);
      const curve = new THREE.LineCurve3(t.point(sAt, -3.45, y), t.point(sAt, 3.45, y));
      geos.push(new THREE.TubeGeometry(curve, 1, 0.18, 6, false));
    }
    const steel = new THREE.Mesh(mergeSimple(geos), steelMat);
    steel.castShadow = true;
    this.scene.add(steel);

    // Stone abutments at each end.
    const abut = new THREE.BoxGeometry(9, 8, 4).translate(0, -4.3, 0);
    for (const sAt of [a + 1, b - 1]) {
      const m = new THREE.Mesh(abut, deckMat);
      t.place(m, sAt, 0, 0);
      this.scene.add(m);
    }
  }

  // Signs that tell the driver to sound the horn.
  buildWhistleBoards() {
    const tex = canvasTexture(256, 256, (ctx, w, h) => {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#111';
      ctx.lineWidth = 18;
      ctx.strokeRect(9, 9, w - 18, h - 18);
      ctx.font = `150px ${EMOJI_FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('📯', w / 2, h / 2 + 8);
    });
    const boardMat = new THREE.MeshLambertMaterial({ map: tex });
    const postMat = new THREE.MeshLambertMaterial({ color: 0x333333 });
    this.whistleBoards = [this.layout.tunnel.s0 - 170, this.layout.crossing.s - 210];
    for (const s of this.whistleBoards) {
      const g = new THREE.Group();
      const post = new THREE.Mesh(cyl(0.06, 0.06, 2.6, 6, 0, 1.3, 0), postMat);
      const board = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1).rotateY(Math.PI), boardMat);
      board.position.set(0, 2.6, -0.05);
      g.add(post, board);
      this.track.place(g, s, -3.3, 0);
      this.scene.add(g);
    }
  }

  okForScenery(x, z, trackGap = 18) {
    if (Math.abs(x) > TERRAIN_W / 2 - 20 || Math.abs(z) > TERRAIN_D / 2 - 20) return false;
    if (this.track.distance(x, z) < trackGap) return false;
    if (this.yard.padDistance(x, z) < trackGap - 8) return false;
    if (this.roadDist(x, z) < 10) return false;
    if (this.riverDist(x, z) < 24) return false;
    if (this.lakeDist(x, z) < this.lake.r + 14) return false;
    if (distToPolyline(x, z, this.tunnelPts) < this.tunnelLat + 4) return false;
    return true;
  }

  buildHouses() {
    const rand = this.rand;
    const houses = [];
    const t = this.track;
    const tryHouse = (s, lat, w, d, h, color, roof) => {
      const p = t.point(s, lat, 0);
      if (!this.okForScenery(p.x, p.z, 16)) return;
      for (const o of houses) if (Math.hypot(o.p.x - p.x, o.p.z - p.z) < 12) return;
      const y = this.height(p.x, p.z);
      if (y > 20) return;
      houses.push({ p, y, s, w, d, h, color, roof, yaw: (rand() - 0.5) * 0.3 });
    };
    const wallColors = [0xf6e7c8, 0xffffff, 0xf2c9a0, 0xd9e8f0, 0xf7d6d6, 0xe8f0d0];
    const roofColors = [0xb5482f, 0x8e3b2a, 0x4a5566, 0xa05a2c];
    for (const st of this.layout.stations) {
      for (let k = 0; k < 26; k++) {
        const side = rand() < 0.7 ? st.side : -st.side;
        tryHouse(
          st.s0 - 60 + rand() * 220,
          side * (26 + rand() * 70),
          6 + rand() * 3,
          6 + rand() * 2.5,
          4 + rand() * 2.5,
          wallColors[Math.floor(rand() * wallColors.length)],
          roofColors[Math.floor(rand() * roofColors.length)],
        );
      }
    }
    const n = houses.length;
    const bodyGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    const roofShape = new THREE.Shape([new THREE.Vector2(-0.5, 0), new THREE.Vector2(0.5, 0), new THREE.Vector2(0, 1)]);
    const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: 1, bevelEnabled: false }).translate(0, 0, -0.5);
    const bodies = new THREE.InstancedMesh(bodyGeo, new THREE.MeshLambertMaterial(), n);
    const roofs = new THREE.InstancedMesh(roofGeo, snowify(new THREE.MeshLambertMaterial({ flatShading: true }), 0.8), n);
    const winMat = new THREE.MeshLambertMaterial({ color: 0x34495e, emissive: 0xffc966, emissiveIntensity: 0 });
    this.glowMats.push({ mat: winMat, prop: 'emissiveIntensity', day: 0, night: 1 });
    const wins = new THREE.InstancedMesh(new THREE.BoxGeometry(1.1, 1.0, 0.12), winMat, n * 4);
    const doors = new THREE.InstancedMesh(new THREE.BoxGeometry(1.1, 2.0, 0.12), new THREE.MeshLambertMaterial({ color: 0x6b3e26 }), n);
    const base = new THREE.Matrix4();
    const m = new THREE.Matrix4();
    const tmp = new THREE.Object3D();
    const c = new THREE.Color();
    houses.forEach((hs, i) => {
      t.place(tmp, hs.s, 0, 0);
      tmp.position.set(hs.p.x, hs.y - 0.6, hs.p.z);
      tmp.rotateY(hs.yaw);
      tmp.updateMatrix();
      base.copy(tmp.matrix);
      const H = hs.h + 0.6;
      bodies.setMatrixAt(i, m.copy(base).multiply(new THREE.Matrix4().makeScale(hs.w, H, hs.d)));
      bodies.setColorAt(i, c.set(hs.color));
      roofs.setMatrixAt(
        i,
        m.copy(base).multiply(new THREE.Matrix4().makeTranslation(0, H, 0)).multiply(new THREE.Matrix4().makeScale(hs.w + 0.8, 2.6, hs.d + 0.6)),
      );
      roofs.setColorAt(i, c.set(hs.roof));
      let k = 0;
      for (const zf of [1, -1]) {
        for (const xf of [-0.28, 0.28]) {
          wins.setMatrixAt(i * 4 + k++, m.copy(base).multiply(new THREE.Matrix4().makeTranslation(xf * hs.w, H - 1.6, (zf * hs.d) / 2)));
        }
      }
      doors.setMatrixAt(i, m.copy(base).multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2)).multiply(new THREE.Matrix4().makeTranslation(0, 1.6, hs.w / 2)));
    });
    for (const im of [bodies, roofs, wins, doors]) {
      im.castShadow = true;
      im.receiveShadow = true;
      im.computeBoundingSphere();
      this.scene.add(im);
    }
  }

  buildTrees() {
    const rand = this.rand;
    const round = [];
    const pine = [];
    const t = this.track;
    for (let i = 0; i < 2600 && round.length + pine.length < 950; i++) {
      const x = (rand() - 0.5) * TERRAIN_W * 0.95;
      const z = (rand() - 0.5) * TERRAIN_D * 0.95;
      if (!this.okForScenery(x, z, 16)) continue;
      let near = false;
      for (const st of this.layout.stations) {
        const p = t.point(st.s0 + 50, 0, 0);
        if (Math.hypot(p.x - x, p.z - z) < 110 && rand() < 0.8) near = true;
      }
      if (near) continue;
      const y = this.height(x, z);
      if (y > 62) continue;
      const s = 0.8 + rand() * 0.7;
      (y > 18 || rand() < 0.3 ? pine : round).push({ x, y, z, s });
    }
    // A few trees on top of the tunnel hill.
    const { s0, s1 } = this.layout.tunnel;
    for (let i = 0; i < 14; i++) {
      const lat = (rand() - 0.5) * 70;
      const p = t.point(lerp(s0 + 10, s1 - 10, rand()), lat, 0);
      round.push({ x: p.x, y: this.loafHeight(lat) - 0.4, z: p.z, s: 0.8 + rand() * 0.5 });
    }

    const trunkGeo = new THREE.CylinderGeometry(0.25, 0.35, 2.4, 6).translate(0, 1.2, 0);
    const roundGeo = new THREE.IcosahedronGeometry(2.3, 0).translate(0, 4.0, 0);
    const pineGeo = mergeSimple([
      new THREE.ConeGeometry(2.4, 3.6, 7).translate(0, 3.4, 0),
      new THREE.ConeGeometry(1.8, 3.0, 7).translate(0, 5.0, 0),
      new THREE.ConeGeometry(1.1, 2.4, 7).translate(0, 6.6, 0),
    ]);
    const all = [...round, ...pine];
    const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshLambertMaterial({ color: 0x7a5232 }), all.length);
    const rMesh = new THREE.InstancedMesh(roundGeo, snowify(new THREE.MeshLambertMaterial({ flatShading: true }), 0.55), round.length);
    const pMesh = new THREE.InstancedMesh(pineGeo, snowify(new THREE.MeshLambertMaterial({ flatShading: true }), 0.5), pine.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const c = new THREE.Color();
    const sc = new THREE.Vector3();
    const pos = new THREE.Vector3();
    all.forEach((tr, i) => {
      q.setFromAxisAngle(UP, rand() * Math.PI * 2);
      m.compose(pos.set(tr.x, tr.y - 0.2, tr.z), q, sc.setScalar(tr.s));
      trunks.setMatrixAt(i, m);
      if (i < round.length) {
        rMesh.setMatrixAt(i, m);
        rMesh.setColorAt(i, c.setHSL(0.24 + rand() * 0.1, 0.55, 0.36 + rand() * 0.12));
      } else {
        pMesh.setMatrixAt(i - round.length, m);
        pMesh.setColorAt(i - round.length, c.setHSL(0.33 + rand() * 0.05, 0.5, 0.26 + rand() * 0.08));
      }
    });
    for (const im of [trunks, rMesh, pMesh]) {
      im.castShadow = true;
      im.computeBoundingSphere();
      this.scene.add(im);
    }
  }

  buildFarm() {
    const t = this.track;
    const s = this.layout.farm.s;
    const side = this.inward(s);
    // Windmill
    const p = t.point(s, side * 70, 0);
    const y = this.height(p.x, p.z);
    const mill = new THREE.Group();
    mill.position.set(p.x, y - 0.5, p.z);
    const tower = new THREE.Mesh(
      build([
        [new THREE.CylinderGeometry(2.2, 3.6, 13, 8), 0xf4efe6, (g) => g.translate(0, 6.5, 0)],
        [new THREE.ConeGeometry(2.8, 3.2, 8), 0x9b3b2b, (g) => g.translate(0, 14.6, 0)],
        [box(1.4, 2.4, 0.3, 0, 1.2, 3.4), 0x6b3e26],
      ]),
      vcMat({ flatShading: true }),
    );
    tower.castShadow = true;
    const blades = new THREE.Mesh(
      build([
        [box(0.9, 9, 0.15, 0, 4.7, 0), 0xffffff],
        [box(0.9, 9, 0.15, 0, -4.7, 0), 0xffffff],
        [box(9, 0.9, 0.15, 4.7, 0, 0), 0xffffff],
        [box(9, 0.9, 0.15, -4.7, 0, 0), 0xffffff],
        [cyl(0.5, 0.5, 0.6, 8, 0, 0, 0), 0x333333, (g) => g.rotateX(Math.PI / 2)],
      ]),
      vcMat(),
    );
    blades.castShadow = true;
    const hub = new THREE.Group();
    hub.position.set(0, 13, 3.0);
    hub.add(blades);
    mill.add(tower, hub);
    // Face the railway.
    const towards = t.point(s, 0, 0).sub(p);
    mill.rotation.y = Math.atan2(towards.x, towards.z);
    this.scene.add(mill);
    this.updaters.push((dt) => (blades.rotation.z -= dt * 0.8));

    // Barn at the end of the road beyond the level crossing (cars "go into" it).
    const rb = this.road.b;
    const dir = rb.clone().sub(this.road.a).normalize();
    const barn = new THREE.Mesh(
      build([
        [box(16, 8, 12, 0, 4, 0), 0xb83a2e],
        [new THREE.CylinderGeometry(6.5, 6.5, 16, 4, 1, false, Math.PI / 4), 0x5a4636, (g) => g.rotateZ(Math.PI / 2).scale(1, 0.55, 1).translate(0, 8, 0)],
        [box(8.2, 6.5, 0.4, 0, 3.25, 6.05), 0x3b2a20],
        [box(0.5, 6.5, 0.6, 0, 3.25, 6.1), 0xffffff],
      ]),
      vcMat({ flatShading: true }),
    );
    barn.position.set(rb.x + dir.x * 3, this.height(rb.x, rb.z) - 0.3, rb.z + dir.z * 3);
    barn.rotation.y = Math.atan2(-dir.x, -dir.z);
    barn.castShadow = true;
    this.scene.add(barn);
  }

  buildAnimals() {
    const sheepGeo = build([
      [new THREE.IcosahedronGeometry(0.8, 1), 0xf5f3ea, (g) => g.scale(1, 0.85, 1.35).translate(0, 1.15, 0)],
      [box(0.5, 0.55, 0.6, 0, 1.35, 1.1), 0x2b2b2b],
      ...[-1, 1].flatMap((sx) => [-1, 1].map((sz) => [box(0.16, 0.7, 0.16, sx * 0.35, 0.35, sz * 0.55), 0x2b2b2b])),
    ]);
    const cowGeo = build([
      [box(1.3, 1.1, 2.4, 0, 1.45, 0), 0xffffff],
      [box(1.32, 0.6, 0.8, 0, 1.6, 0.3), 0x222222],
      [box(1.32, 0.5, 0.6, 0, 1.4, -0.7), 0x222222],
      [box(0.8, 0.75, 0.8, 0, 1.8, 1.5), 0xffffff],
      [box(0.6, 0.35, 0.3, 0, 1.6, 1.95), 0xf2a7b5],
      [box(0.9, 0.12, 0.12, 0, 2.2, 1.4), 0xe8d9b0],
      ...[-1, 1].flatMap((sx) => [-1, 1].map((sz) => [box(0.25, 0.95, 0.25, sx * 0.45, 0.47, sz * 0.9), 0xffffff])),
    ]);
    const mat = vcMat({ flatShading: true });
    const rand = this.rand;
    const herd = (geo, s, lat, n, spread) => {
      const centre = this.track.point(s, lat, 0);
      let made = 0;
      for (let i = 0; i < n * 4 && made < n; i++) {
        const x = centre.x + (rand() - 0.5) * spread;
        const z = centre.z + (rand() - 0.5) * spread;
        if (!this.okForScenery(x, z, 14)) continue;
        const y = this.height(x, z);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(x, y, z);
        mesh.rotation.y = rand() * Math.PI * 2;
        mesh.castShadow = true;
        this.scene.add(mesh);
        this.animals.push({ mesh, baseY: y, vy: 0, turn: (rand() - 0.5) * 0.2, t: rand() * 10 });
        made++;
      }
    };
    const f = this.layout.farm.s;
    herd(sheepGeo, f + 120, -this.inward(f + 120) * 40, 16, 50);
    const c = this.layout.cows.s;
    herd(cowGeo, c, this.inward(c) * 45, 9, 50);
    herd(sheepGeo, this.layout.stations[1].s0 + 260, 40, 10, 40);
  }

  // Animals and waiting passengers jump when they hear the horn nearby.
  horn(pos) {
    for (const a of this.animals) {
      const d = a.mesh.position.distanceTo(pos);
      if (d < 160 && a.mesh.position.y <= a.baseY + 0.01) a.vy = 3.5 + Math.random() * 2.5 + (160 - d) * 0.01;
    }
    for (const st of this.stations) st.horn(pos);
  }

  update(dt, time, train, game) {
    for (const fn of this.updaters) fn(dt, time);
    for (const a of this.animals) {
      if (a.vy !== 0 || a.mesh.position.y > a.baseY) {
        a.vy -= 14 * dt;
        a.mesh.position.y += a.vy * dt;
        if (a.mesh.position.y <= a.baseY) {
          a.mesh.position.y = a.baseY;
          a.vy = 0;
        }
      }
      a.t += dt;
      a.mesh.rotation.y += Math.sin(a.t * 0.3) * a.turn * dt;
    }
    this.crossing.update(dt, time, train, game);
    for (const st of this.stations) st.update(dt, time, train, game);
  }

  setNight(f) {
    for (const g of this.glowMats) g.mat[g.prop] = lerp(g.day, g.night, f);
    for (const st of this.stations) st.setNight(f);
  }
}
