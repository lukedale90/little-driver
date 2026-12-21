import * as THREE from 'three';
import { UP, lerp, smoothstep, rng, build, box, cyl, vcMat, canvasTexture, EMOJI_FONT, mergeSimple, snowify } from './util.js';
import { Track, PathBuilder, RAIL_TOP } from './track.js';
import { Network } from './network.js';
import { Station, personGeometry } from './stations.js';
import { Crossing } from './crossing.js';
import { Northbound } from './aitrains.js';
import { London } from './london.js';
import { carGeo, Traffic } from './vehicles.js';

// The London mission: a separate world with a long double-track main line, very loosely
// like the trip from Grantham to King's Cross. We drive on the left-hand line (lat 0);
// trains going north use the other line, NB metres to the right.
//
// The ground is a long ribbon laid along the railway, worked out in track coordinates:
// s (metres along the line) and lat (metres to the right). Distances are squashed a lot
// so the trip takes a few minutes.

export const NB = 4.5;
const MID = NB / 2; // the middle of the railway
const EXT = 700; // how far the ground (and the northbound line) carries on past the ends
const CHUNK = 500; // scenery is grouped in lengths this long, and far-away ones are hidden
const SHOW = 1100; // how far along the line scenery is drawn (the fog hides it by then)
const SLEEPER_PIECE = 100;
const SLEEPER_SHOW = 400; // sleepers are tiny further away than this
// Everything along the way is laid out in "plan" metres and squashed by this much, to make the
// whole trip about 6 to 8 minutes long.
const K = 0.85;
const k = (x) => x * K;

// The route as straights and gentle curves (radius, angle). Positive angles curve right.
const PLAN = [
  [1250],
  [3200, -0.16],
  [1000],
  [2800, 0.24],
  [500],
  [3000, -0.1],
  [900],
  [2600, 0.14],
  [500],
  [3000, -0.2],
  [700],
  [2600, 0.18],
  [450],
  [2400, -0.12],
  [600],
];

// How hilly it is along the way (the fens round Peterborough are very flat).
const AMP = [
  [-EXT, 0.3],
  [600, 0.4],
  [1200, 1.5],
  [1800, 2.2],
  [2200, 2.2],
  [2750, 1.0],
  [3000, 0.35],
  [3900, 0.25],
  [4900, 0.25],
  [5300, 0.45],
  [6000, 1.5],
  [6700, 1.8],
  [7200, 1.8],
  [7700, 1.2],
  [8050, 0.6],
  [8260, 0],
  [1e6, 0],
];
function piecewise(tab, s) {
  s /= K;
  if (s <= tab[0][0]) return tab[0][1];
  for (let i = 1; i < tab.length; i++) {
    if (s <= tab[i][0]) {
      const [s0, a] = tab[i - 1];
      const [s1, b] = tab[i];
      return lerp(a, b, (s - s0) / (s1 - s0));
    }
  }
  return tab[tab.length - 1][1];
}

// Cheap repeatable "random" number from a few integers.
function hash(a, b = 0, c = 0) {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const FIELD_COLOURS = [0x86c95a, 0x9fd36b, 0xe6d23a, 0xd8b65e, 0xc2a265, 0x8c6d4c, 0x6db24c, 0x93c26b, 0xe6d23a, 0x7fbf55];
// Lines across the land where the fields change, out from the railway (metres from the middle).
const BANDS = [16, 90, 210, 340, 480, 640, 820, 1000];
// The ground's columns: close together near the railway, wider apart far away.
const COLS = (() => {
  const half = [0, 3, 6.5, 9, 10.5, 12, 14, 17, 21, 27, 34, 42, 51, 60, 75, 90, 130, 170, 210, 255, 300, 340, 385, 430, 480, 530, 585, 640, 700, 760, 820, 880, 940, 1000];
  return [...half.slice(1).reverse().map((d) => MID - d), ...half.map((d) => MID + d)];
})();

function routePoints() {
  const b = new PathBuilder(0, 0, -Math.PI / 2);
  for (const [a, angle] of PLAN) {
    if (angle === undefined) b.straight(k(a), 10);
    else b.arc(k(a), angle, 10);
  }
  return b.points;
}

// A 2D cross-section ([lat, y] pairs) swept along a frame function, like SampledPath.sweep
// but able to carry on past the ends of the track.
function sweepWith(frame, s0, s1, step, profile, closed = false) {
  const count = Math.max(2, Math.ceil((s1 - s0) / step) + 1);
  const m = profile.length;
  const pos = new Float32Array(count * m * 3);
  const f = { p: new THREE.Vector3(), t: new THREE.Vector3(), r: new THREE.Vector3(), l: new THREE.Vector3() };
  for (let i = 0; i < count; i++) {
    frame(s0 + ((s1 - s0) * i) / (count - 1), f);
    for (let k = 0; k < m; k++) {
      const [lat, y] = profile[k];
      const o = (i * m + k) * 3;
      pos[o] = f.p.x + f.r.x * lat;
      pos[o + 1] = y;
      pos[o + 2] = f.p.z + f.r.z * lat;
    }
  }
  const idx = [];
  const edges = closed ? m : m - 1;
  for (let i = 0; i < count - 1; i++) {
    for (let k = 0; k < edges; k++) {
      const k2 = (k + 1) % m;
      const a = i * m + k;
      idx.push(a, i * m + k2, (i + 1) * m + k2, a, (i + 1) * m + k2, (i + 1) * m + k);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export class MissionWorld {
  constructor(scene) {
    this.scene = scene;
    this.rand = rng(11);
    this.glowMats = [];
    this.animals = [];
    this.updaters = [];
    this.sleepers = [];
    this.isMission = true;
    this.NB = NB;
    this.noSpawn = false; // set during the emergency stop, so no other trains come past
    this._f = { p: new THREE.Vector3(), t: new THREE.Vector3(), r: new THREE.Vector3(), l: new THREE.Vector3() };

    this.track = new Track(routePoints());
    this.net = new Network(this.track); // open ends are buffers
    this.L = this.track.length;
    this.frame = this.frame.bind(this);

    this.makeLayout();
    this.makeChunks();
    this.makeMaterials();
    this.buildTerrain();
    this.buildWater();
    this.buildTrack();
    this.buildTunnels();
    this.buildRiverBridges();
    this.buildViaduct();
    this.buildOverbridges();
    this.buildStations();
    this.buildCrossings();
    this.buildWhistleBoards();
    this.buildOLE();
    this.buildTowns();
    this.buildLandmarks();
    this.buildTrees();
    this.buildAnimals();
    this.buildHouseMeshes();
    this.buildTreeMeshes();
    this.london = new London(this);
    this.northbound = new Northbound(this, NB);
  }

  // ---------- Where everything goes ----------
  makeLayout() {
    const L = this.L;
    this.tunnels = [
      { s0: k(1850), s1: k(2150), H: 24, rin: 240, rout: 240 },
      { s0: k(7350), s1: k(7600), H: 22, rin: 220, rout: 220 },
      { s0: k(8000), s1: k(8250), H: 19, rin: 220, rout: 60, final: true },
    ];
    this.LONDON = this.tunnels[2].s1; // out of the last tunnel: London!
    this.overbridges = [k(950), k(6250)];
    this.crossingS = [k(2550), k(3650)];
    this.emergencyS = k(5720); // the level crossing where the emergency happens
    this.rivers = [
      { name: 'Welland', s: k(3100), k: 0.35, m: 30, f: 0.005, ph: 0, w: 18, bed: -5.5, water: -2.4 },
      { name: 'Nene', s: k(4680), k: -0.25, m: 25, f: 0.006, ph: 1, w: 24, bed: -5.5, water: -2.4 },
    ];
    this.viaduct = { s: k(6950), half: k(210) };
    // A little river runs along the bottom of the valley under the viaduct.
    this.rivers.push({ name: 'Mimram', s: this.viaduct.s, k: 0.12, m: 40, f: 0.004, ph: 0, w: 10, bed: -29, water: -26.6, valley: true });
    for (const r of this.rivers) {
      r.half = Math.ceil((r.w / 2 + 15) * Math.sqrt(1 + r.k * r.k)) + 2;
      r.sAt = this.riverS(r, MID);
    }
    this.stationDefs = [
      { name: 'Grantham', s0: k(300), length: 160, side: -1, signalLat: 2.9, bothWays: false },
      { name: 'Peterborough', s0: k(4300), length: 180, side: -1, signalLat: 2.9, bothWays: false },
      {
        name: "King's Cross",
        s0: L - 202,
        length: 200,
        side: -1,
        canopy: false,
        building: false,
        signal: false,
        bothWays: false,
        waiting: false,
        terminus: true,
      },
    ];
    this.towns = [
      { s0: k(-300), s1: k(950), dens: 1 }, // Grantham
      { s0: k(3950), s1: k(4950), dens: 1.3 }, // Peterborough
      { s0: k(7620), s1: k(7990), dens: 2, terrace: true }, // the suburbs before London
    ];
  }

  // Where the river crosses the line lat metres to the right (as distance along the railway).
  riverS(r, lat) {
    return r.s + (lat - MID) * r.k + r.m * Math.sin(lat * r.f + r.ph);
  }
  riverDist(r, s, lat) {
    return Math.abs(s - this.riverS(r, lat)) / Math.sqrt(1 + r.k * r.k);
  }

  // Position and direction at s, carrying straight on past the ends of the track.
  frame(s, out = this._f) {
    const t = this.track;
    if (s >= 0 && s <= this.L) return t.at(s, out);
    const e = s < 0 ? 0 : this.L;
    t.at(e, out);
    out.p.addScaledVector(out.t, s - e);
    return out;
  }
  pointExt(s, lat = 0, y = 0, out = new THREE.Vector3()) {
    const f = this.frame(s);
    return out.copy(f.p).addScaledVector(f.r, lat).setY(y);
  }
  placeExt(obj, s, lat = 0, y = 0) {
    const f = this.frame(s);
    obj.position.copy(f.p).addScaledVector(f.r, lat).setY(y);
    obj.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(f.l, UP, f.t));
    return obj;
  }
  sweep(s0, s1, step, profile, closed) {
    return sweepWith(this.frame, s0, s1, step, profile, closed);
  }

  // ---------- Chunks: far-away scenery is hidden ----------
  makeChunks() {
    this.chunks = [];
    for (let s = -EXT; s < this.L + EXT; s += CHUNK) {
      const group = new THREE.Group();
      this.scene.add(group);
      this.chunks.push({ s0: s, s1: s + CHUNK, group });
    }
  }
  chunkAt(s) {
    const i = Math.max(0, Math.min(this.chunks.length - 1, Math.floor((s + EXT) / CHUNK)));
    return this.chunks[i];
  }
  addAt(s, obj) {
    this.chunkAt(s).group.add(obj);
    return obj;
  }

  makeMaterials() {
    this.mats = {
      ballast: new THREE.MeshLambertMaterial({ color: 0x9b9184, flatShading: true }),
      rail: new THREE.MeshPhongMaterial({ color: 0x9aa0a8, shininess: 90, specular: 0x777777 }),
      sleeper: new THREE.MeshLambertMaterial({ color: 0x8d877e }), // concrete sleepers on the main line
      stone: new THREE.MeshLambertMaterial({ color: 0x8c7f6e, side: THREE.DoubleSide, flatShading: true }),
      brick: new THREE.MeshLambertMaterial({ color: 0xa4553c, flatShading: true }),
      concrete: new THREE.MeshLambertMaterial({ color: 0xb4ada2, flatShading: true }),
      steel: new THREE.MeshLambertMaterial({ color: 0x3f6f8f, flatShading: true }),
      dark: new THREE.MeshLambertMaterial({ color: 0x333333 }),
      vc: vcMat({ flatShading: true }),
      hill: snowify(new THREE.MeshLambertMaterial({ color: 0x5ea845, flatShading: true, side: THREE.DoubleSide }), 0.88),
      road: new THREE.MeshLambertMaterial({ color: 0x4a4d52 }),
    };
    // The windows of the trains on the other line light up at night.
    this.trainWinMat = new THREE.MeshLambertMaterial({ color: 0x22303c, emissive: 0xfff0c0, emissiveIntensity: 0 });
    this.glowMats.push({ mat: this.trainWinMat, prop: 'emissiveIntensity', day: 0, night: 0.9 });
  }

  // ---------- The ground ----------
  // The land before the railway is cut through it: rolling fields, hills over the tunnels,
  // and the ground raised where a road bridge goes over.
  raw(s, lat) {
    const dl = lat - MID;
    const a = piecewise(AMP, s);
    let h = a * (1.2 + 2.0 * Math.sin(s * 0.0029 + lat * 0.0041 + 1.3) + 1.3 * Math.sin(s * 0.0077 - lat * 0.0058 + 0.4) + 0.8 * Math.sin(lat * 0.012 + s * 0.0019 + 0.7));
    // Low hills far off on the horizon.
    h += (a + 0.4) * 9 * smoothstep(250, 900, Math.abs(dl)) * (0.6 + 0.4 * Math.sin(s * 0.0021 + Math.sign(dl) * 1.7));
    for (const tn of this.tunnels) {
      const p = smoothstep(tn.s0 - tn.rin, tn.s0 + 5, s) * (1 - smoothstep(tn.s1 - 5, tn.s1 + tn.rout, s));
      if (p > 0) h += tn.H * p * Math.exp(-((dl / 340) ** 2));
    }
    for (const sb of this.overbridges) {
      const d = Math.abs(s - sb);
      if (d < 130) h = lerp(h, 8.2, 1 - smoothstep(50, 130, d));
    }
    return h;
  }

  valley(s, lat) {
    const v = this.viaduct;
    const c = this.riverS(this.rivers[2], lat);
    // The sides of the valley come up to meet the ends of the viaduct.
    return Math.abs(s - v.s) > 400 ? 0 : 1 - smoothstep(v.half - 90, v.half - 4, Math.abs(s - c));
  }

  // The ground as it is: flat beside the railway (embankments and cuttings), with rivers,
  // level crossing roads, the deep valley under the viaduct, and flat London at the end.
  heightST(s, lat) {
    const dl = Math.abs(lat - MID);
    const T = this.raw(s, lat);
    let e0 = 13;
    let e1 = 55;
    for (const st of this.stationDefs) {
      if (s > st.s0 - 60 && s < st.s0 + st.length + 60) {
        e0 = 22;
        e1 = 70;
      }
    }
    for (const sb of this.overbridges) {
      const k = 1 - smoothstep(6, 18, Math.abs(s - sb));
      if (k > 0) {
        e0 = lerp(e0, 10.5, k);
        e1 = lerp(e1, 12, k);
      }
    }
    let h = lerp(-0.25, T, smoothstep(e0, e1, dl));
    for (const sc of [...this.crossingS, this.emergencyS]) {
      const d = Math.abs(s - sc);
      if (d < 24) h = lerp(-0.05, h, smoothstep(5, 22, d));
    }
    const v = this.valley(s, lat);
    if (v > 0) h = lerp(h, -25, v);
    for (const r of this.rivers) {
      const d = this.riverDist(r, s, lat);
      if (d < r.w / 2 + 16) h = Math.min(h, lerp(r.bed, h, smoothstep(r.w * 0.5, r.w * 0.5 + 14, d)));
    }
    const ld = smoothstep(this.LONDON + 10, this.LONDON + 90, s);
    if (ld > 0) h = lerp(h, -0.25, ld);
    return h;
  }

  // The top of the hill over a tunnel (dl = metres from the middle of the railway).
  loafY(tn, s, dl) {
    return Math.max(this.raw(s, MID + dl), 11 * (1 - smoothstep(8, 40, Math.abs(dl))));
  }

  // Ground height at a world position (for the outside camera and for placing things).
  height(x, z) {
    const n = this.track.nearest(x, z);
    return this.groundAt(n.s, n.lat);
  }
  groundAt(s, lat) {
    let h = this.heightST(s, lat);
    const dl = lat - MID;
    for (const tn of this.tunnels) {
      if (s > tn.s0 && s < tn.s1 && Math.abs(dl) < 75) h = Math.max(h, this.loafY(tn, s, dl));
    }
    return h;
  }

  isLondon(s) {
    return s > this.LONDON + 40;
  }

  // The colour of one patch of ground.
  groundColour(s, lat, h, slope, c) {
    const dl = Math.abs(lat - MID);
    if (this.isLondon(s)) {
      // Pavements and yards in London.
      const k = hash(Math.floor(s / 40), Math.floor(lat / 40), 3);
      return c.setHex(k < 0.15 ? 0x7d8a6a : 0x8f8f8a).multiplyScalar(0.92 + 0.12 * k);
    }
    if (dl < 7) return c.setHex(0x8f8676);
    for (const r of this.rivers) if (this.riverDist(r, s, lat) < r.w / 2 + 3) return c.setHex(0xb9a77a);
    for (const sc of [...this.crossingS, this.emergencyS]) if (Math.abs(s - sc) < 5 && dl < 300) return c.setHex(0x8a8a82);
    const k = hash(Math.floor(s / 7), Math.floor(lat / 7), 9);
    if (dl < 16 || slope > 2.2) return c.setHex(0x6aa84a).multiplyScalar(0.94 + 0.1 * k);
    if (h < -12) return c.setHex(0x5fae48).multiplyScalar(0.94 + 0.1 * k);
    for (const t of this.towns) if (s > t.s0 - 40 && s < t.s1 + 40 && dl < 330) return c.setHex(0x7bbd57).multiplyScalar(0.94 + 0.1 * k);
    if (h > 16) return c.setHex(0x5a9c3e).multiplyScalar(0.94 + 0.1 * k);
    // A patchwork of fields.
    const side = lat > MID ? 1 : 0;
    let b = 0;
    while (b < BANDS.length - 1 && dl > BANDS[b + 1]) b++;
    const band = b * 2 + side;
    const len = 130 + 110 * hash(band, 7);
    const fid = Math.floor((s + 37 * band) / len);
    const col = FIELD_COLOURS[Math.floor(hash(band, fid, 5) * FIELD_COLOURS.length)];
    return c.setHex(col).multiplyScalar(0.95 + 0.08 * k);
  }

  buildTerrain() {
    const L = this.L;
    // Rows across the line: every 12 m, plus extra ones where the ground changes suddenly.
    const rowSet = [];
    for (let s = -EXT; s <= L + EXT; s += 12) rowSet.push(s);
    for (const c of this.chunks) rowSet.push(c.s0, c.s1);
    for (const sb of this.overbridges) for (let d = -18; d <= 18; d += 3) rowSet.push(sb + d);
    for (const tn of this.tunnels) rowSet.push(tn.s0, tn.s1, tn.s0 - 4, tn.s1 + 4);
    rowSet.sort((a, b) => a - b);
    const rows = [];
    for (const s of rowSet) if (!rows.length || s - rows[rows.length - 1] > 0.5) rows.push(s);
    const nc = COLS.length;
    // Heights and positions of every grid point.
    const P = new Float32Array(rows.length * nc * 3);
    const f = { p: new THREE.Vector3(), t: new THREE.Vector3(), r: new THREE.Vector3(), l: new THREE.Vector3() };
    rows.forEach((s, i) => {
      this.frame(s, f);
      for (let k = 0; k < nc; k++) {
        const lat = COLS[k];
        const o = (i * nc + k) * 3;
        P[o] = f.p.x + f.r.x * lat;
        P[o + 1] = this.heightST(s, lat);
        P[o + 2] = f.p.z + f.r.z * lat;
      }
    });
    const mat = snowify(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), 0.88);
    const c = new THREE.Color();
    // One mesh per chunk; every patch gets its own flat colour, so the fields have crisp edges.
    for (const ch of this.chunks) {
      const r0 = rows.findIndex((s) => s >= ch.s0 - 0.01);
      let r1 = rows.findIndex((s) => s >= ch.s1 - 0.01);
      if (r1 < 0) r1 = rows.length - 1;
      if (r0 < 0 || r1 <= r0) continue;
      const cells = (r1 - r0) * (nc - 1);
      const pos = new Float32Array(cells * 18);
      const col = new Float32Array(cells * 18);
      let o = 0;
      const put = (i, k) => {
        const q = (i * nc + k) * 3;
        pos[o] = P[q];
        pos[o + 1] = P[q + 1];
        pos[o + 2] = P[q + 2];
        col[o] = c.r;
        col[o + 1] = c.g;
        col[o + 2] = c.b;
        o += 3;
      };
      for (let i = r0; i < r1; i++) {
        const sm = (rows[i] + rows[i + 1]) / 2;
        for (let k = 0; k < nc - 1; k++) {
          const lm = (COLS[k] + COLS[k + 1]) / 2;
          const ys = [P[(i * nc + k) * 3 + 1], P[(i * nc + k + 1) * 3 + 1], P[((i + 1) * nc + k) * 3 + 1], P[((i + 1) * nc + k + 1) * 3 + 1]];
          const h = (ys[0] + ys[1] + ys[2] + ys[3]) / 4;
          const slope = (Math.max(...ys) - Math.min(...ys)) / Math.max(1, Math.min(rows[i + 1] - rows[i], COLS[k + 1] - COLS[k]));
          this.groundColour(sm, lm, h, slope, c);
          put(i, k);
          put(i, k + 1);
          put(i + 1, k + 1);
          put(i, k);
          put(i + 1, k + 1);
          put(i + 1, k);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, mat);
      mesh.receiveShadow = true;
      ch.group.add(mesh);
    }
  }

  buildWater() {
    const mat = snowify(new THREE.MeshPhongMaterial({ color: 0x3f9ee8, shininess: 90, specular: 0x88bbff }), 0.6);
    for (const r of this.rivers) {
      // A strip of water along the river, from one side of the land to the other.
      const pts = [];
      for (let lat = -1000; lat <= 1000; lat += 16) pts.push(this.pointExt(this.riverS(r, lat), lat, r.water));
      const pos = [];
      const idx = [];
      const half = r.w / 2 + 5;
      pts.forEach((p, i) => {
        const a = pts[Math.max(0, i - 1)];
        const b = pts[Math.min(pts.length - 1, i + 1)];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const n = Math.hypot(dx, dz) || 1;
        pos.push(p.x - (dz / n) * half, p.y, p.z + (dx / n) * half, p.x + (dz / n) * half, p.y, p.z - (dx / n) * half);
        if (i > 0) {
          const q = (i - 1) * 2;
          idx.push(q, q + 2, q + 1, q + 1, q + 2, q + 3);
        }
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, mat);
      m.material.side = THREE.DoubleSide;
      m.receiveShadow = true;
      this.addAt(r.s, m);
    }
  }

  // ---------- The railway ----------
  buildTrack() {
    const L = this.L;
    const sleeperGeo = new THREE.BoxGeometry(2.5, 0.16, 0.26);
    const ballast = [
      [-2.6, -0.32],
      [-1.8, 0.25],
      [NB + 1.8, 0.25],
      [NB + 2.6, -0.32],
    ];
    const rail = (c) => [
      [c - 0.04, 0.39],
      [c - 0.04, RAIL_TOP],
      [c + 0.04, RAIL_TOP],
      [c + 0.04, 0.39],
    ];
    const tmp = new THREE.Matrix4();
    for (const ch of this.chunks) {
      const s0 = Math.max(-EXT, ch.s0);
      const s1 = Math.min(L, ch.s1);
      if (s1 <= s0) continue;
      // The curves are gentle enough for long steps along the line.
      const b = new THREE.Mesh(this.sweep(s0, s1, 6, ballast), this.mats.ballast);
      b.receiveShadow = true;
      ch.group.add(b);
      const rails = [];
      for (const lat of [0, NB]) {
        const a = lat === 0 ? Math.max(0, s0) : s0;
        if (s1 - a < 1) continue;
        for (const c of [-0.7175, 0.7175]) rails.push(this.sweep(a, s1, 6, rail(lat + c), true));
      }
      const r = new THREE.Mesh(mergeSimple(rails), this.mats.rail);
      r.castShadow = true;
      ch.group.add(r);
      // Sleepers come in short lengths, and only the ones near the camera are drawn.
      for (let p0 = s0; p0 < s1; p0 += SLEEPER_PIECE) {
        const p1 = Math.min(s1, p0 + SLEEPER_PIECE);
        const spots = [];
        for (const lat of [0, NB]) {
          const a = lat === 0 ? Math.max(0, p0) : p0;
          for (let s = Math.ceil((a - 0.3) / 0.7) * 0.7 + 0.3; s < p1; s += 0.7) if (s >= a) spots.push([s, lat]);
        }
        if (!spots.length) continue;
        const sl = new THREE.InstancedMesh(sleeperGeo, this.mats.sleeper, spots.length);
        spots.forEach(([s, lat], i) => {
          const f = this.frame(s);
          tmp.makeBasis(f.l, UP, f.t).setPosition(f.p.x + f.r.x * lat, 0.33, f.p.z + f.r.z * lat);
          sl.setMatrixAt(i, tmp);
        });
        sl.receiveShadow = true;
        sl.computeBoundingSphere();
        this.scene.add(sl);
        this.sleepers.push({ s0: p0, s1: p1, mesh: sl });
      }
    }
    // Buffer stop at the north end of our line, behind Grantham.
    const buf = this.bufferStop();
    this.track.place(buf, 0.5, 0, 0);
    this.addAt(0, buf);
  }

  bufferStop() {
    const g = new THREE.Mesh(
      build([
        [box(2.0, 0.9, 0.5, 0, 1.05, 0), 0xd63c2f],
        [box(2.02, 0.2, 0.52, 0, 1.05, 0), 0xf1c40f],
        [box(0.3, 1.4, 0.3, -0.75, 0.7, -0.6), 0x555555],
        [box(0.3, 1.4, 0.3, 0.75, 0.7, -0.6), 0x555555],
        [box(0.25, 0.25, 1.6, -0.75, 0.45, -0.9), 0x555555, (q) => q.rotateX(0.5)],
        [box(0.25, 0.25, 1.6, 0.75, 0.45, -0.9), 0x555555, (q) => q.rotateX(0.5)],
        [new THREE.CylinderGeometry(0.2, 0.2, 0.3, 10), 0x222222, (q) => q.rotateX(Math.PI / 2).translate(-0.6, 1.05, 0.35)],
        [new THREE.CylinderGeometry(0.2, 0.2, 0.3, 10), 0x222222, (q) => q.rotateX(Math.PI / 2).translate(0.6, 1.05, 0.35)],
        [box(0.4, 0.4, 0.1, 0, 1.9, 0), 0xff3030],
      ]),
      this.mats.vc,
    );
    g.castShadow = true;
    return g;
  }

  // ---------- Tunnels ----------
  buildTunnels() {
    const t = this.track;
    const A = 6.6; // half width
    const WH = 4.6; // wall height
    const B = 3.8; // rise of the arch
    const arch = [[MID + A, -0.3]];
    for (let i = 0; i <= 18; i++) {
      const a = (Math.PI * i) / 18;
      arch.push([MID + A * Math.cos(a), WH + B * Math.sin(a)]);
    }
    arch.push([MID - A, -0.3]);
    this.archTop = WH + B;
    const liningMat = new THREE.MeshLambertMaterial({ color: 0x6a6158, side: THREE.DoubleSide, flatShading: true });
    const floorMat = new THREE.MeshLambertMaterial({ color: 0x4a443e });
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xffb347 });
    const v2 = (pts) => pts.map(([x, y]) => new THREE.Vector2(x, y));
    const HW = 75;
    const dls = [];
    for (let d = -HW; d <= HW; d += 5) dls.push(d);
    for (const tn of this.tunnels) {
      const { s0, s1 } = tn;
      const add = (o) => this.addAt((s0 + s1) / 2, o);
      add(new THREE.Mesh(t.sweep(s0 - 0.8, s1 + 0.8, 3, arch), liningMat));
      add(
        new THREE.Mesh(
          t.sweep(s0 - 0.8, s1 + 0.8, 3, [
            [MID - A, -0.2],
            [MID + A, -0.2],
          ]),
          floorMat,
        ),
      );
      // The hill over the top, following the land around it, with a little skirt tucked under the ground at the edges.
      const ss = [];
      for (let s = s0; s < s1; s += 6) ss.push(s);
      ss.push(s1);
      const profile = (s) => [[-HW - 3, this.loafY(tn, s, -HW) - 1.5], ...dls.map((d) => [d, this.loafY(tn, s, d)]), [HW + 3, this.loafY(tn, s, HW) - 1.5]];
      const m = dls.length + 2;
      const pos = new Float32Array(ss.length * m * 3);
      const f = { p: new THREE.Vector3(), t: new THREE.Vector3(), r: new THREE.Vector3(), l: new THREE.Vector3() };
      ss.forEach((s, i) => {
        t.at(s, f);
        profile(s).forEach(([d, y], k) => {
          const o = (i * m + k) * 3;
          pos[o] = f.p.x + f.r.x * (MID + d);
          pos[o + 1] = y;
          pos[o + 2] = f.p.z + f.r.z * (MID + d);
        });
      });
      const idx = [];
      for (let i = 0; i < ss.length - 1; i++) {
        for (let k = 0; k < m - 1; k++) {
          const a = i * m + k;
          idx.push(a, a + 1, a + m + 1, a, a + m + 1, a + m);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      const hill = new THREE.Mesh(g, this.mats.hill);
      hill.receiveShadow = true;
      add(hill);
      // The ends of the hill, with the hole for the trains.
      for (const sAt of [s0, s1]) {
        const outer = profile(sAt).map(([d, y]) => [MID + d, y]);
        outer.push([MID + HW + 3, -1], [MID - HW - 3, -1]);
        const shape = new THREE.Shape(v2(outer));
        shape.holes.push(new THREE.Path(v2(arch)));
        add(new THREE.Mesh(t.crossSection(shape, sAt), this.mats.hill));
      }
      // Stone portals.
      const PW = A + 1.8;
      const PH = WH + B + 1.6;
      const facade = [
        [MID - PW, -0.3],
        [MID - PW, PH],
        [MID + PW, PH],
        [MID + PW, -0.3],
      ];
      const fShape = new THREE.Shape(v2(facade));
      fShape.holes.push(new THREE.Path(v2(arch)));
      for (const [a, b, face] of [
        [s0 - 0.8, s0 + 0.4, s0 - 0.8],
        [s1 - 0.4, s1 + 0.8, s1 + 0.8],
      ]) {
        add(new THREE.Mesh(t.crossSection(fShape, face), this.mats.stone));
        add(new THREE.Mesh(t.sweep(a, b, 0.6, facade), this.mats.stone));
      }
      // Lamps along the walls.
      const n = Math.floor((s1 - s0) / 16);
      const lamps = new THREE.InstancedMesh(new THREE.BoxGeometry(0.15, 0.3, 0.4), lampMat, n * 2);
      const mm = new THREE.Matrix4();
      for (let i = 0; i < n; i++) {
        const s = s0 + 8 + i * 16;
        lamps.setMatrixAt(i * 2, t.matrix(s, MID + A - 0.08, WH - 0.4, 1, mm));
        lamps.setMatrixAt(i * 2 + 1, t.matrix(s, MID - A + 0.08, WH - 0.4, 1, mm));
      }
      lamps.computeBoundingSphere();
      add(lamps);
      // Trees on top of the hill.
      tn.trees = [];
      for (let i = 0; i < 26; i++) {
        const d = (this.rand() - 0.5) * 120;
        const s = lerp(s0 + 8, s1 - 8, this.rand());
        tn.trees.push({ s, lat: MID + d, y: this.loafY(tn, s, d) - 0.3 });
      }
    }
  }

  // 1 inside a tunnel or nearly, fading to 0 by 50 m away (so the wheel camera can tuck in).
  tunnelNear(s) {
    let best = 0;
    for (const tn of this.tunnels) {
      if (s > tn.s0 && s < tn.s1) return 1;
      const d = Math.min(Math.abs(s - tn.s0), Math.abs(s - tn.s1));
      best = Math.max(best, 1 - smoothstep(20, 50, d));
    }
    return best;
  }
  // 0 outside, rising to 1 a little way inside a tunnel.
  tunnelFactor(s) {
    let best = 0;
    for (const tn of this.tunnels) {
      const d = Math.min(s - tn.s0, tn.s1 - s);
      if (d > 0) best = Math.max(best, smoothstep(0, 22, d));
    }
    return best;
  }

  // ---------- Bridges ----------
  // Steel girder bridges over the rivers.
  buildRiverBridges() {
    const t = this.track;
    for (const r of this.rivers) {
      if (r.valley) continue;
      const a = r.sAt - r.half;
      const b = r.sAt + r.half;
      const add = (o) => this.addAt(r.sAt, o);
      const deck = new THREE.Mesh(
        t.sweep(a, b, 2, [
          [-3.4, -1.6],
          [-3.4, -0.28],
          [NB + 3.4, -0.28],
          [NB + 3.4, -1.6],
        ], true),
        this.mats.concrete,
      );
      deck.castShadow = deck.receiveShadow = true;
      add(deck);
      // Girders along each side, with ribs.
      const geos = [];
      for (const lat of [-3.5, NB + 3.5]) {
        geos.push(
          t.sweep(a + 1, b - 1, 2, [
            [lat - 0.2, -1.4],
            [lat - 0.2, 2.1],
            [lat + 0.2, 2.1],
            [lat + 0.2, -1.4],
          ], true),
        );
        geos.push(
          t.sweep(a + 1, b - 1, 2, [
            [lat - 0.45, 2.0],
            [lat - 0.45, 2.25],
            [lat + 0.45, 2.25],
            [lat + 0.45, 2.0],
          ], true),
        );
        for (let s = a + 2.5; s < b - 1.5; s += 2.6) {
          const p = t.point(s, lat, 0);
          const f = t.at(s);
          const rib = new THREE.BoxGeometry(0.55, 3.4, 0.2);
          rib.applyMatrix4(new THREE.Matrix4().makeBasis(f.l, UP, f.t).setPosition(p.x, 0.4, p.z));
          geos.push(rib);
        }
      }
      const steel = new THREE.Mesh(mergeSimple(geos), this.mats.steel);
      steel.castShadow = true;
      add(steel);
      // Stone abutments at each end, and a pier in the middle of the wider river.
      const abut = new THREE.BoxGeometry(NB + 9, 9, 4).translate(0, -5, 0);
      for (const sAt of [a + 1, b - 1, ...(r.w > 20 ? [r.sAt] : [])]) {
        const m = new THREE.Mesh(sAt === r.sAt ? new THREE.BoxGeometry(NB + 6, 8, 2.4).translate(0, -5.6, 0) : abut, this.mats.stone);
        t.place(m, sAt, MID, 0);
        add(m);
      }
    }
  }

  // The tall brick viaduct over the deep valley, with lots of arches.
  buildViaduct() {
    const t = this.track;
    const { s, half } = this.viaduct;
    const a = s - half;
    const b = s + half;
    const W0 = -3.8;
    const W1 = NB + 3.8;
    const deckBottom = -1.6;
    const deck = new THREE.Mesh(
      t.sweep(a, b, 2, [
        [W0, deckBottom],
        [W0, 1.0],
        [W0 + 0.35, 1.0],
        [W0 + 0.35, -0.28],
        [W1 - 0.35, -0.28],
        [W1 - 0.35, 1.0],
        [W1, 1.0],
        [W1, deckBottom],
      ], true),
      this.mats.brick,
    );
    deck.castShadow = deck.receiveShadow = true;
    this.addAt(s, deck);
    // Each span: a slab of brick with an arched hole, from below the ground up to the deck.
    const span = 15;
    const n = Math.round((b - a) / span);
    const step = (b - a) / n;
    const geos = [];
    const f = t.at(s);
    for (let i = 0; i < n; i++) {
      const u0 = a + i * step;
      const g0 = Math.min(this.heightST(u0, MID), this.heightST(u0 + step, MID), this.heightST(u0 + step / 2, MID));
      const R = (step - 2.8) / 2;
      const spring = deckBottom - 0.9 - R;
      const holeBottom = Math.min(g0 - 1.5, spring);
      const bottom = holeBottom - 1.5;
      const shape = new THREE.Shape([new THREE.Vector2(0, bottom), new THREE.Vector2(step, bottom), new THREE.Vector2(step, deckBottom), new THREE.Vector2(0, deckBottom)]);
      const hole = new THREE.Path();
      hole.moveTo(1.4, holeBottom);
      hole.lineTo(step - 1.4, holeBottom);
      hole.lineTo(step - 1.4, spring);
      hole.absarc(step / 2, spring, R, 0, Math.PI, false);
      hole.lineTo(1.4, holeBottom);
      shape.holes.push(hole);
      const g = new THREE.ExtrudeGeometry(shape, { depth: W1 - W0 - 0.6, bevelEnabled: false, curveSegments: 10 });
      const p = t.point(u0, W0 + 0.3, 0);
      g.applyMatrix4(new THREE.Matrix4().makeBasis(f.t, UP, f.r).setPosition(p.x, 0, p.z));
      geos.push(g);
    }
    const arches = new THREE.Mesh(mergeSimple(geos), this.mats.brick);
    arches.castShadow = true;
    arches.receiveShadow = true;
    this.addAt(s, arches);
  }

  // Roads that go over the railway on bridges, with cars driving across.
  buildOverbridges() {
    const t = this.track;
    this.traffic = new Traffic(this.scene);
    const carMat = vcMat({ flatShading: true });
    const colours = [0xe74c3c, 0x3498db, 0xf1c40f, 0xffffff, 0x2ecc71, 0x34495e];
    for (const sb of this.overbridges) {
      const add = (o) => this.addAt(sb, o);
      const top = 8.2;
      // Deck and parapets.
      const deck = new THREE.Mesh(
        build([
          [box(24, 1.2, 9, 0, top - 0.6, 0), 0xb4ada2],
          [box(24, 1.0, 0.4, 0, top + 0.5, 4.3), 0xb4ada2],
          [box(24, 1.0, 0.4, 0, top + 0.5, -4.3), 0xb4ada2],
          [box(24, 0.05, 7, 0, top + 0.03, 0), 0x4a4d52],
          // Abutment walls, and wing walls holding back the cutting.
          [box(1.4, top + 0.4, 14, -10.2, top / 2 - 0.2, 0), 0x9c8f7c],
          [box(1.4, top + 0.4, 14, 10.2, top / 2 - 0.2, 0), 0x9c8f7c],
        ]),
        this.mats.vc,
      );
      deck.castShadow = deck.receiveShadow = true;
      // Box x runs across the railway.
      const f = t.at(sb);
      const p = t.point(sb, MID, 0);
      deck.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(f.r, UP, f.t.clone().negate()));
      deck.position.copy(p);
      add(deck);
      // The road, following the ground out each side.
      const pts = [];
      for (let lat = -560; lat <= 560; lat += 8) {
        const dl = Math.abs(lat - MID);
        const y = dl < 12 ? top + 0.05 : this.heightST(sb, lat) + 0.08;
        pts.push([lat, y]);
      }
      const pos = [];
      const idx = [];
      pts.forEach(([lat, y], i) => {
        const a = t.point(sb - 3.5, lat, y);
        const b = t.point(sb + 3.5, lat, y);
        pos.push(a.x, a.y, a.z, b.x, b.y, b.z);
        if (i > 0) {
          const q = (i - 1) * 2;
          idx.push(q, q + 1, q + 3, q, q + 3, q + 2);
        }
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      const road = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0x4a4d52, side: THREE.DoubleSide }));
      road.receiveShadow = true;
      add(road);
      // Two lanes of cars.
      for (const dir of [1, -1]) {
        const lane = pts.map(([lat, y]) => t.point(sb + dir * 1.8, lat, y + 0.02));
        if (dir < 0) lane.reverse();
        const ln = this.traffic.addLane(lane);
        for (let i = 0; i < 3; i++) this.traffic.add(carGeo(colours[(i * 2 + (dir > 0 ? 0 : 1)) % colours.length]), carMat, ln, (ln.length * (i + this.rand() * 0.5)) / 3, 11 + this.rand() * 4);
      }
    }
    this.updaters.push((dt) => this.traffic.update(dt));
  }

  // ---------- Stations ----------
  buildStations() {
    const t = this.track;
    this.stations = this.stationDefs.map((def, i) => new Station(this, def, i));
    const platMat = new THREE.MeshLambertMaterial({ color: 0xcfc8bb });
    const yellow = new THREE.MeshLambertMaterial({ color: 0xf4d03f });
    // The platform for the northbound line on the other side, at the two country stations.
    for (const st of this.stations.slice(0, 2)) {
      const a = st.s0;
      const b = st.s0 + st.length;
      const p0 = NB + 2.0;
      const p1 = NB + 7.5;
      const plat = new THREE.Mesh(
        t.sweep(a, b, 2, [
          [p0, -0.3],
          [p0, 1.0],
          [p1, 1.0],
          [p1, -0.3],
        ], true),
        platMat,
      );
      plat.receiveShadow = plat.castShadow = true;
      this.scene.add(plat);
      this.scene.add(
        new THREE.Mesh(
          t.sweep(a, b, 2, [
            [p0 + 0.15, 1.0],
            [p0 + 0.15, 1.015],
            [p0 + 0.5, 1.015],
            [p0 + 0.5, 1.0],
          ]),
          yellow,
        ),
      );
      const roof = new THREE.Mesh(
        t.sweep(a + 18, b - 22, 3, [
          [NB + 3.0, 4.3],
          [NB + 3.0, 4.55],
          [NB + 7.8, 4.55],
          [NB + 7.8, 4.3],
        ], true),
        st.accentMat,
      );
      roof.castShadow = true;
      this.scene.add(roof);
      for (let s = a + 22; s <= b - 22; s += 12) {
        const post = new THREE.Mesh(cyl(0.12, 0.12, 3.3, 8, 0, 2.65, 0), st.accentMat);
        t.place(post, s, NB + 5.4, 0);
        this.scene.add(post);
      }
      for (const s of [a + 16, a + 84]) {
        const board = new THREE.Mesh(new THREE.PlaneGeometry(4, 0.84), st.signMat);
        t.place(board, s, NB + 6.6, 3.7);
        board.rotateY(Math.PI / 2);
        this.scene.add(board);
      }
      // A few people waiting for a train going the other way.
      for (let i = 0; i < 6; i++) {
        const m = new THREE.Mesh(personGeometry(this.rand), this.mats.vc);
        const s = a + 25 + this.rand() * (st.length - 40);
        t.place(m, s, NB + 3.6 + this.rand() * 3, 1.0);
        m.rotateY(Math.PI / 2 + (this.rand() - 0.5) * 0.8);
        this.scene.add(m);
      }
      this.buildFootbridge(st.s0 + 28);
    }
  }

  // A covered footbridge over both lines, with stairs down to each platform.
  buildFootbridge(s) {
    const t = this.track;
    const deckY = 7.4;
    const g = new THREE.Mesh(
      build([
        // The span across, with sides and a roof.
        [box(19, 0.4, 3, 0, deckY, 0), 0x2e5c8a],
        [box(19, 2.4, 0.15, 0, deckY + 1.4, 1.45), 0x2e5c8a],
        [box(19, 2.4, 0.15, 0, deckY + 1.4, -1.45), 0x2e5c8a],
        [box(19.4, 0.2, 3.4, 0, deckY + 2.7, 0), 0x22476b],
        [box(19, 0.8, 0.17, 0, deckY + 1.6, 1.46), 0x9fd3e6],
        [box(19, 0.8, 0.17, 0, deckY + 1.6, -1.46), 0x9fd3e6],
        // Stair towers on each platform.
        [box(3, deckY + 3, 4, -8.5, (deckY + 3) / 2, 2.8), 0x2e5c8a],
        [box(3, deckY + 3, 4, 8.5, (deckY + 3) / 2, 2.8), 0x2e5c8a],
      ]),
      this.mats.vc,
    );
    g.castShadow = true;
    const f = t.at(s);
    const p = t.point(s, MID, 0.9);
    g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(f.r, UP, f.t.clone().negate()));
    g.position.copy(p);
    this.scene.add(g);
  }

  // ---------- Level crossings ----------
  buildCrossings() {
    const t = this.track;
    this.crossings = [];
    for (const sc of [...this.crossingS, this.emergencyS]) {
      const road = { a: t.point(sc, MID - 300, 0), b: t.point(sc, MID + 300, 0), inSign: 1 };
      const c = new Crossing(this, sc, { road, lat: MID, half: MID });
      this.crossings.push(c);
      if (sc === this.emergencyS) this.emergencyCrossing = c;
    }
  }

  // Signs that tell the driver to sound the horn: before every tunnel and level crossing.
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
    this.whistleBoards = [...this.tunnels.map((tn) => tn.s0 - 170), ...[...this.crossingS, this.emergencyS].map((s) => s - 210)].sort((a, b) => a - b);
    for (const s of this.whistleBoards) {
      const g = new THREE.Group();
      const post = new THREE.Mesh(cyl(0.06, 0.06, 2.6, 6, 0, 1.3, 0), postMat);
      const board = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1).rotateY(Math.PI), boardMat);
      board.position.set(0, 2.6, -0.05);
      g.add(post, board);
      this.track.place(g, s, -3.4, 0);
      this.addAt(s, g);
    }
  }

  // Masts and wires for the electric trains (the steam engine doesn't mind them).
  buildOLE() {
    const t = this.track;
    const L = this.L;
    const skip = [
      ...this.stationDefs.map((d) => [d.s0 - 8, d.s0 + d.length + 8]),
      ...this.tunnels.map((tn) => [tn.s0 - 6, tn.s1 + 6]),
      ...this.rivers.filter((r) => !r.valley).map((r) => [r.sAt - r.half - 2, r.sAt + r.half + 2]),
      ...this.overbridges.map((s) => [s - 12, s + 12]),
      ...[...this.crossingS, this.emergencyS].map((s) => [s - 12, s + 12]),
      [L - 260, L + 1],
    ];
    const portalGeo = build([
      [box(0.35, 7.4, 0.35, 3.7, 3.7, 0), 0x6b7378],
      [box(0.35, 7.4, 0.35, -NB - 3.7, 3.7, 0), 0x6b7378],
      [box(NB + 7.8, 0.4, 0.3, -NB / 2, 7.2, 0), 0x6b7378],
      [box(0.08, 1.5, 0.08, 0, 6.35, 0), 0x444444],
      [box(0.08, 1.5, 0.08, -NB, 6.35, 0), 0x444444],
    ]);
    const spots = [];
    for (let s = 40; s < L - 10; s += 60) {
      if (skip.some(([a, b]) => s > a && s < b)) continue;
      spots.push(s);
    }
    // Group the masts by chunk.
    const byChunk = new Map();
    for (const s of spots) {
      const ch = this.chunkAt(s);
      if (!byChunk.has(ch)) byChunk.set(ch, []);
      byChunk.get(ch).push(s);
    }
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const m = new THREE.Matrix4();
    for (const [ch, list] of byChunk) {
      const im = new THREE.InstancedMesh(portalGeo, mat, list.length);
      list.forEach((s, i) => im.setMatrixAt(i, t.matrix(s, 0, 0, 1, m)));
      im.castShadow = true;
      im.computeBoundingSphere();
      ch.group.add(im);
    }
    // Wires: from 20 m in to the end of the line, every 20 m, over both tracks.
    const pos = [];
    for (const lat of [0, NB]) {
      for (const y of [5.6, 6.6]) {
        for (let s = 20; s < L - 12; s += 20) {
          const a = t.point(s, lat, y);
          const b = t.point(Math.min(L - 12, s + 20), lat, y);
          pos.push(a.x, a.y, a.z, b.x, b.y, b.z);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const wires = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x2b2b2b }));
    wires.frustumCulled = false;
    this.scene.add(wires);
  }

  // ---------- Houses, trees and animals ----------
  // Is (s, lat) a good place for a house or a tree?
  clear(s, lat, gap = 18) {
    const dl = Math.abs(lat - MID);
    if (dl < gap) return false;
    if (this.isLondon(s - 60)) return false;
    for (const st of this.stationDefs) if (s > st.s0 - 30 && s < st.s0 + st.length + 30 && dl < 26) return false;
    for (const sc of [...this.crossingS, this.emergencyS]) if (Math.abs(s - sc) < 12) return false;
    for (const sb of this.overbridges) if (Math.abs(s - sb) < 12) return false;
    if (Math.abs(s - this.emergencyS) < 90 && dl < 70) return false; // room for the emergency
    for (const r of this.rivers) if (this.riverDist(r, s, lat) < r.w / 2 + 8) return false;
    for (const tn of this.tunnels) if (s > tn.s0 - 4 && s < tn.s1 + 4 && dl < 82) return false;
    return true;
  }

  buildTowns() {
    const rand = this.rand;
    this.houses = [];
    const walls = [0xf6e7c8, 0xffffff, 0xf2c9a0, 0xd9e8f0, 0xe8d8c0, 0xc98a6a, 0xb5654a];
    const roofs = [0xb5482f, 0x8e3b2a, 0x4a5566, 0xa05a2c, 0x5b5f66];
    const add = (s, lat, w, d, h, color, roof, yaw, packed = false) => {
      if (!this.clear(s, lat, 18)) return false;
      const y = this.heightST(s, lat);
      // Not on steep slopes.
      if (Math.abs(this.heightST(s + 5, lat) - y) > 2.5 || Math.abs(this.heightST(s, lat + 5) - y) > 2.5) return false;
      if (!packed) for (const o of this.houses) if (Math.abs(o.s - s) < 9 && Math.abs(o.lat - lat) < 9) return false;
      this.houses.push({ s, lat, y, w, d, h, color, roof, yaw });
      return true;
    };
    const pick = (a) => a[Math.floor(rand() * a.length)];
    for (const tw of this.towns) {
      if (tw.terrace) {
        // Rows of terraced houses facing the railway, street after street.
        for (const side of [-1, 1]) {
          for (let row = 0; row < 5; row++) {
            const lat = MID + side * (30 + row * 26);
            const brick = pick([0xb5654a, 0xa4553c, 0xc98a6a, 0xd8c3a5]);
            for (let s = tw.s0; s < tw.s1; s += 6.2) add(s, lat, 6, 9, 6.5, rand() < 0.15 ? pick(walls) : brick, 0x5b5f66, side > 0 ? -Math.PI / 2 : Math.PI / 2, true);
          }
        }
        continue;
      }
      const n = Math.round(((tw.s1 - tw.s0) / 10) * tw.dens);
      for (let i = 0; i < n; i++) {
        const s = lerp(tw.s0, tw.s1, rand());
        const side = rand() < 0.5 ? -1 : 1;
        const lat = MID + side * (24 + rand() ** 1.5 * 280);
        add(s, lat, 6 + rand() * 3, 6 + rand() * 2.5, 4 + rand() * 3, pick(walls), pick(roofs), side * (Math.PI / 2) + (rand() - 0.5) * 0.3);
      }
    }
    // Little villages and farms by the level crossings.
    for (const sc of this.crossingS) {
      for (let i = 0; i < 16; i++) {
        const side = i < 11 ? -1 : 1;
        add(sc - 140 + rand() * 280, MID + side * (30 + rand() * 120), 6 + rand() * 3, 6 + rand() * 2, 4 + rand() * 2.5, pick(walls), pick(roofs), (rand() - 0.5) * 0.4);
      }
    }
    // Farms dotted about the countryside.
    for (let s = k(1200); s < k(7400); s += 600 + rand() * 450) {
      const side = rand() < 0.5 ? -1 : 1;
      const lat = MID + side * (110 + rand() * 260);
      add(s, lat, 8, 7, 5, 0xf6e7c8, 0x8e3b2a, rand() * 3);
      add(s + 16, lat + 8, 16, 10, 7, 0xb83a2e, 0x5a4636, rand() * 3); // the barn
    }
  }

  buildHouseMeshes() {
    const bodyGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    const roofShape = new THREE.Shape([new THREE.Vector2(-0.5, 0), new THREE.Vector2(0.5, 0), new THREE.Vector2(0, 1)]);
    const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: 1, bevelEnabled: false }).translate(0, 0, -0.5);
    const bodyMat = new THREE.MeshLambertMaterial();
    const roofMat = snowify(new THREE.MeshLambertMaterial({ flatShading: true }), 0.8);
    const winMat = new THREE.MeshLambertMaterial({ color: 0x34495e, emissive: 0xffc966, emissiveIntensity: 0 });
    this.glowMats.push({ mat: winMat, prop: 'emissiveIntensity', day: 0, night: 1 });
    const winGeo = new THREE.BoxGeometry(1.1, 1.0, 0.12);
    const doorGeo = new THREE.BoxGeometry(1.1, 2.0, 0.12);
    const doorMat = new THREE.MeshLambertMaterial({ color: 0x6b3e26 });
    const byChunk = new Map();
    for (const h of this.houses) {
      const ch = this.chunkAt(h.s);
      if (!byChunk.has(ch)) byChunk.set(ch, []);
      byChunk.get(ch).push(h);
    }
    const base = new THREE.Matrix4();
    const m = new THREE.Matrix4();
    const tmp = new THREE.Object3D();
    const c = new THREE.Color();
    for (const [ch, list] of byChunk) {
      const n = list.length;
      const bodies = new THREE.InstancedMesh(bodyGeo, bodyMat, n);
      const roofs = new THREE.InstancedMesh(roofGeo, roofMat, n);
      const wins = new THREE.InstancedMesh(winGeo, winMat, n * 4);
      const doors = new THREE.InstancedMesh(doorGeo, doorMat, n);
      list.forEach((hs, i) => {
        this.placeExt(tmp, hs.s, hs.lat, hs.y - 0.6);
        tmp.rotateY(hs.yaw);
        tmp.updateMatrix();
        base.copy(tmp.matrix);
        const H = hs.h + 0.6;
        bodies.setMatrixAt(i, m.copy(base).multiply(new THREE.Matrix4().makeScale(hs.w, H, hs.d)));
        bodies.setColorAt(i, c.set(hs.color));
        roofs.setMatrixAt(i, m.copy(base).multiply(new THREE.Matrix4().makeTranslation(0, H, 0)).multiply(new THREE.Matrix4().makeScale(hs.w + 0.8, 2.6, hs.d + 0.6)));
        roofs.setColorAt(i, c.set(hs.roof));
        let k = 0;
        for (const zf of [1, -1]) {
          for (const xf of [-0.28, 0.28]) wins.setMatrixAt(i * 4 + k++, m.copy(base).multiply(new THREE.Matrix4().makeTranslation(xf * hs.w, H - 1.6, (zf * hs.d) / 2)));
        }
        doors.setMatrixAt(i, m.copy(base).multiply(new THREE.Matrix4().makeTranslation(0, 1.6, hs.d / 2)));
      });
      for (const im of [bodies, roofs, wins, doors]) {
        im.castShadow = true;
        im.receiveShadow = true;
        im.computeBoundingSphere();
        ch.group.add(im);
      }
    }
  }

  // A tall church spire at Grantham and a great cathedral at Peterborough, a brickworks and wind turbines.
  buildLandmarks() {
    const mat = this.mats.vc;
    const place = (geo, s, lat, yaw = 0) => {
      const m = new THREE.Mesh(geo, mat);
      this.track.place(m, s, lat, this.heightST(s, lat) - 0.5);
      m.rotateY(yaw);
      m.castShadow = true;
      m.receiveShadow = true;
      this.addAt(s, m);
      return m;
    };
    const stone = 0xd9c9a3;
    // Church: nave, tower and a very tall spire.
    place(
      build([
        [box(10, 9, 30, 0, 4.5, -10), stone],
        [new THREE.CylinderGeometry(6.4, 6.4, 30, 4, 1, false, Math.PI / 4), 0x7a6d5e, (g) => g.rotateX(Math.PI / 2).scale(1.1, 0.42, 1).translate(0, 9, -10)],
        [box(8, 26, 8, 0, 13, 9), stone],
        [new THREE.ConeGeometry(4.6, 34, 8), 0xc9b88f, (g) => g.translate(0, 26 + 17, 9)],
        ...[-1, 1].flatMap((sx) => [-1, 1].map((sz) => [new THREE.ConeGeometry(0.6, 4, 6), stone, (g) => g.translate(sx * 3.6, 28, 9 + sz * 3.6)])),
        [box(2, 4, 0.2, 0, 18, 13.05), 0x3a3a3a],
      ]),
      k(640),
      MID - 170,
      0.3,
    );
    // Cathedral: a huge west front with three tall arches, a long nave and a tower.
    const front = [];
    for (const [x, w, h] of [
      [-13, 9, 30],
      [0, 10, 33],
      [13, 9, 30],
    ]) {
      front.push([box(w, h, 4, x, h / 2, 0), stone]);
      front.push([box(w - 3, h - 8, 0.3, x, (h - 8) / 2 + 2, 2.05), 0x8a7a5e]);
      front.push([new THREE.ConeGeometry(w * 0.62, 7, 4, 1), stone, (g) => g.rotateY(Math.PI / 4).scale(1, 1, 0.5).translate(x, h + 3.5, 0)]);
    }
    for (const x of [-19, 19]) front.push([box(4, 38, 4, x, 19, 0), stone], [new THREE.ConeGeometry(2.4, 7, 6), 0x9a8a6a, (g) => g.translate(x, 41.5, 0)]);
    place(
      build([
        ...front,
        [box(22, 22, 90, 0, 11, -47), stone],
        [new THREE.CylinderGeometry(12, 12, 90, 4, 1, false, Math.PI / 4), 0x6f7a80, (g) => g.rotateX(Math.PI / 2).scale(1.3, 0.45, 1).translate(0, 22, -47)],
        [box(44, 20, 18, 0, 10, -60), stone],
        [box(16, 38, 16, 0, 19, -60), stone],
      ]),
      k(4230),
      MID - 250,
      Math.PI / 2 + 0.2,
    );
    // Brickworks chimneys near Peterborough.
    for (let i = 0; i < 4; i++) {
      place(build([[new THREE.CylinderGeometry(2, 3, 48, 10), 0x9a4a35, (g) => g.translate(0, 24, 0)], [new THREE.CylinderGeometry(2.3, 2.3, 2, 10), 0x6a3325, (g) => g.translate(0, 47, 0)]]), k(4880) + i * 45, MID + 420 + (i % 2) * 20);
    }
    place(build([[box(80, 10, 30, 0, 5, 0), 0xb98a6a], [box(80, 1, 32, 0, 10.5, 0), 0x6a4a3a]]), k(4950), MID + 470, Math.PI / 2);
    // Wind turbines turning on the hills.
    const towerGeo = build([
      [new THREE.CylinderGeometry(0.9, 1.6, 60, 10), 0xf4f6f8, (g) => g.translate(0, 30, 0)],
      [box(2.2, 2.2, 5, 0, 60, 0.6), 0xf4f6f8],
    ]);
    const bladeGeo = build([0, 1, 2].map((k) => [box(1.6, 27, 0.5, 0, 14, 0), 0xffffff, (g) => g.rotateZ((k * Math.PI * 2) / 3)]));
    for (let i = 0; i < 6; i++) {
      const s = k(3300) + i * 110;
      const lat = MID - 380 - (i % 2) * 70;
      const tower = place(towerGeo, s, lat, Math.PI / 2);
      const hub = new THREE.Mesh(bladeGeo, mat);
      hub.position.set(0, 60, 3.3);
      hub.rotation.z = i;
      tower.add(hub);
      this.updaters.push((dt) => (hub.rotation.z -= dt * (0.9 + i * 0.03)));
    }
  }

  buildTrees() {
    const rand = this.rand;
    this.trees = [];
    const add = (s, lat, scale, pine = false) => {
      if (!this.clear(s, lat, 16)) return;
      const y = this.heightST(s, lat);
      this.trees.push({ s, lat, y, scale, pine });
    };
    // Hedgerows along the edges of the fields.
    for (let b = 1; b < BANDS.length - 2; b++) {
      for (const side of [-1, 1]) {
        const dl = BANDS[b];
        for (let s = -EXT; s < this.LONDON; s += 18 + rand() * 30) {
          if (rand() < 0.35) continue;
          add(s, MID + side * (dl + (rand() - 0.5) * 4), 0.6 + rand() * 0.5);
        }
        // And across, where one field meets the next.
        const band = b * 2 + (side > 0 ? 1 : 0);
        const len = 130 + 110 * hash(band, 7);
        for (let s0 = Math.ceil((-EXT + 37 * band) / len) * len - 37 * band; s0 < this.LONDON; s0 += len) {
          for (let d = BANDS[b] + 10; d < BANDS[b + 1]; d += 20 + rand() * 18) if (rand() < 0.7) add(s0 + (rand() - 0.5) * 3, MID + side * d, 0.6 + rand() * 0.4);
        }
      }
    }
    // Woods on the hills, and trees along the line.
    for (let i = 0; i < 1800; i++) {
      const s = -EXT + rand() * (this.LONDON + EXT);
      const a = piecewise(AMP, s);
      if (rand() > 0.25 + a * 0.3) continue;
      const lat = MID + (rand() < 0.5 ? -1 : 1) * (20 + rand() ** 1.3 * 600);
      // Clumps: a few trees together.
      const n = 1 + Math.floor(rand() * 5);
      for (let k = 0; k < n; k++) add(s + (rand() - 0.5) * 30, lat + (rand() - 0.5) * 30, 0.8 + rand() * 0.6, rand() < 0.3 + a * 0.1);
    }
    // Willows by the rivers.
    for (const r of this.rivers) {
      for (let lat = -600; lat < 600; lat += 14 + rand() * 20) {
        const side = rand() < 0.5 ? -1 : 1;
        add(this.riverS(r, lat) + side * (r.w / 2 + 10 + rand() * 8), lat, 0.9 + rand() * 0.5);
      }
    }
    for (const tn of this.tunnels) for (const tr of tn.trees) this.trees.push({ ...tr, scale: 0.8 + rand() * 0.5, pine: rand() < 0.4 });
  }

  buildTreeMeshes() {
    const trunkGeo = new THREE.CylinderGeometry(0.25, 0.35, 2.4, 5).translate(0, 1.2, 0);
    const roundGeo = new THREE.IcosahedronGeometry(2.3, 0).translate(0, 4.0, 0);
    const pineGeo = mergeSimple([new THREE.ConeGeometry(2.4, 3.6, 7).translate(0, 3.4, 0), new THREE.ConeGeometry(1.8, 3.0, 7).translate(0, 5.0, 0), new THREE.ConeGeometry(1.1, 2.4, 7).translate(0, 6.6, 0)]);
    const trunkMat = new THREE.MeshLambertMaterial({ color: 0x7a5232 });
    const roundMat = snowify(new THREE.MeshLambertMaterial({ flatShading: true }), 0.55);
    const pineMat = snowify(new THREE.MeshLambertMaterial({ flatShading: true }), 0.5);
    const byChunk = new Map();
    for (const tr of this.trees) {
      const ch = this.chunkAt(tr.s);
      if (!byChunk.has(ch)) byChunk.set(ch, []);
      byChunk.get(ch).push(tr);
    }
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const c = new THREE.Color();
    const sc = new THREE.Vector3();
    const pos = new THREE.Vector3();
    const rand = this.rand;
    for (const [ch, list] of byChunk) {
      const round = list.filter((t) => !t.pine);
      const pine = list.filter((t) => t.pine);
      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, list.length);
      const rMesh = new THREE.InstancedMesh(roundGeo, roundMat, Math.max(1, round.length));
      const pMesh = new THREE.InstancedMesh(pineGeo, pineMat, Math.max(1, pine.length));
      rMesh.count = round.length;
      pMesh.count = pine.length;
      [...round, ...pine].forEach((tr, i) => {
        this.pointExt(tr.s, tr.lat, tr.y - 0.2, pos);
        q.setFromAxisAngle(UP, rand() * Math.PI * 2);
        m.compose(pos, q, sc.setScalar(tr.scale));
        trunks.setMatrixAt(i, m);
        if (i < round.length) {
          rMesh.setMatrixAt(i, m);
          rMesh.setColorAt(i, c.setHSL(0.24 + rand() * 0.1, 0.55, 0.32 + rand() * 0.12));
        } else {
          pMesh.setMatrixAt(i - round.length, m);
          pMesh.setColorAt(i - round.length, c.setHSL(0.33 + rand() * 0.05, 0.5, 0.24 + rand() * 0.08));
        }
      });
      for (const im of [trunks, rMesh, pMesh]) {
        im.castShadow = true;
        im.computeBoundingSphere();
        ch.group.add(im);
      }
    }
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
      ...[-1, 1].flatMap((sx) => [-1, 1].map((sz) => [box(0.25, 0.95, 0.25, sx * 0.45, 0.47, sz * 0.9), 0xffffff])),
    ]);
    this.sheepGeo = sheepGeo;
    const mat = this.mats.vc;
    const rand = this.rand;
    const herd = (geo, s, lat, n, spread) => {
      let made = 0;
      for (let i = 0; i < n * 4 && made < n; i++) {
        const ss = s + (rand() - 0.5) * spread;
        const ll = lat + (rand() - 0.5) * spread;
        if (!this.clear(ss, ll, 14)) continue;
        const y = this.heightST(ss, ll);
        const mesh = new THREE.Mesh(geo, mat);
        this.pointExt(ss, ll, y, mesh.position);
        mesh.rotation.y = rand() * Math.PI * 2;
        mesh.castShadow = true;
        this.addAt(ss, mesh);
        this.animals.push({ mesh, baseY: y, vy: 0, turn: (rand() - 0.5) * 0.2, t: rand() * 10 });
        made++;
      }
    };
    herd(sheepGeo, k(1250), MID - 55, 14, 50);
    herd(cowGeo, k(2700), MID + 60, 9, 50);
    herd(sheepGeo, k(3500), MID - 45, 12, 45);
    herd(cowGeo, k(5300), MID + 50, 8, 45);
    herd(sheepGeo, this.emergencyS, MID - 110, 16, 60); // the field by the emergency crossing
    herd(sheepGeo, k(6400), MID + 45, 10, 40);
  }

  // ---------- Every frame ----------
  horn(pos) {
    for (const a of this.animals) {
      const d = a.mesh.position.distanceTo(pos);
      if (d < 160 && a.mesh.position.y <= a.baseY + 0.01) a.vy = 3.5 + Math.random() * 2.5 + (160 - d) * 0.01;
    }
    for (const st of this.stations) st.horn(pos);
  }

  // Show only the chunks near the camera (the fog hides the rest anyway).
  updateChunks(cameraPos, train) {
    let s = train.front;
    const n = this.track.nearest(cameraPos.x, cameraPos.z);
    if (n.d < 150) s = n.s;
    for (const c of this.chunks) c.group.visible = c.s1 > s - SHOW && c.s0 < s + SHOW;
    for (const c of this.sleepers) c.mesh.visible = c.s1 > s - SLEEPER_SHOW && c.s0 < s + SLEEPER_SHOW;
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
    const allow = !this.noSpawn && train.front < this.L - 1800 && train.front > 0;
    this.northbound.update(dt, train, allow, game.cameraPos, game.audio);
    const span = this.northbound.span();
    for (const c of this.crossings) {
      c.otherNear = !!span && span[0] - c.s < 230 && span[1] - c.s > -120;
      c.update(dt, time, train, game);
    }
    for (const st of this.stations) st.update(dt, time, train, game);
    this.london.update(dt, time, train);
    this.updateChunks(game.cameraPos, train);
  }

  setNight(f) {
    for (const g of this.glowMats) g.mat[g.prop] = lerp(g.day, g.night, f);
    for (const st of this.stations) st.setNight(f);
  }
}
