import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG } from './config.js';
import { TrainBase } from './train.js';
import { clamp, lerp, paint, mergeSimple, canvasTexture } from './util.js';
import { Puffs } from './particles.js';

// A big black steam engine with a tender and two old-fashioned coaches.
// Loco coordinates: +Z forwards, +X to the left, y up from the bottom of the track.

const RAIL = 0.55; // top of the rails
const R_D = 0.8; // driving wheel radius
const AXLE_Y = RAIL + R_D;
const DRIVERS = [2.7, 0.9, -0.9, -2.7];
const MAIN_Z = -0.9; // the driving wheel the big rod pushes
const CRANK = 0.36;
const MAIN_ROD = 4.9;
const ECC = 0.24; // return crank radius
const LINK_Z = 1.25; // expansion link pivot
const LINK_Y = 1.95;
const ECC_ROD = 2.15;
const RADIUS_ROD = 2.25;
const VALVE_Y = 2.05;
const BOILER_Y = 2.9;
const GAP = 0.4;
const CHUFF_DIST = (2 * Math.PI * R_D) / 4; // four puffs per turn of the wheels

// The train: how far each car reaches forwards and backwards from its middle, and its bogie spacing.
const CARS = [
  { kind: 'loco', front: 8.5, back: 8.3, bogie: 5.0 },
  { kind: 'tender', front: 5.3, back: 5.3, bogie: 3.3 },
  { kind: 'coach', front: 9.3, back: 9.3, bogie: 6.4 },
  { kind: 'coach', front: 9.3, back: 9.3, bogie: 6.4 },
];
let total = 0;
for (const c of CARS) {
  c.offset = total + c.front;
  total += c.front + c.back + GAP;
}
export const STEAM_LENGTH = total - GAP;

// Where the driver's eyes are, in loco coordinates (the cab rig is mounted here).
export const STEAM_EYE = new THREE.Vector3(0, 4.3, -6.4);

const cylZ = (r1, r2, len, seg, x, y, z) => new THREE.CylinderGeometry(r1, r2, len, seg).rotateX(Math.PI / 2).translate(x, y, z);
const cylX = (r, len, seg, x, y, z) => new THREE.CylinderGeometry(r, r, len, seg).rotateZ(Math.PI / 2).translate(x, y, z);
const cylY = (r1, r2, h, seg, x, y, z) => new THREE.CylinderGeometry(r1, r2, h, seg).translate(x, y, z);
const boxG = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

// Side profile (z, y) pushed out sideways into a solid, centred on x = 0.
function extrudeX(pts, width) {
  const shape = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false });
  g.rotateY(-Math.PI / 2);
  g.translate(width / 2, 0, 0);
  return g;
}

// Collects static parts by material and merges them into one mesh per material.
class Bins {
  constructor() {
    this.map = new Map();
  }
  add(mat, geo) {
    if (!this.map.has(mat)) this.map.set(mat, []);
    this.map.get(mat).push(geo);
  }
  build(parent, shadow = true) {
    for (const [mat, geos] of this.map) {
      const mesh = new THREE.Mesh(mergeSimple(geos), mat);
      mesh.castShadow = shadow;
      parent.add(mesh);
    }
  }
}

// One pair of wheels on an axle, as a single mesh with painted colours.
function wheelsetGeo(r, { spokes = 0, white = true, crank = null, main = false } = {}) {
  const parts = [];
  for (const side of [1, -1]) {
    const x = side * 0.72;
    parts.push(paint(cylX(r, 0.13, 32, x, 0, 0), 0x8a9097)); // steel tyre
    parts.push(paint(cylX(r - 0.1, 0.15, 24, x, 0, 0), 0x1b1d20)); // wheel centre
    if (white) parts.push(paint(new THREE.RingGeometry(r - 0.11, r - 0.025, 32).rotateY(side * Math.PI / 2).translate(x + side * 0.0665, 0, 0), 0xf4f2ea));
    for (let k = 0; k < spokes; k++) {
      const a = (k / spokes) * Math.PI * 2;
      const len = r - 0.24;
      parts.push(paint(new THREE.BoxGeometry(0.035, len, 0.06).translate(0, len / 2 + 0.14, 0).rotateX(a).translate(x + side * 0.08, 0, 0), 0x34383d));
    }
    parts.push(paint(cylX(0.15, 0.22, 16, x + side * 0.03, 0, 0), 0x1b1d20)); // hub
    parts.push(paint(cylX(0.07, 0.26, 10, x + side * 0.05, 0, 0), 0xb9bec4)); // hub cap
    if (crank !== null) {
      const psi0 = side > 0 ? 0 : Math.PI / 2; // the two sides are a quarter turn apart
      // Counterweight on the opposite side to the crank pin.
      const cw = new THREE.CylinderGeometry(r - 0.13, r - 0.13, 0.07, 14, 1, false, psi0 + Math.PI - 1.1, 2.2).rotateZ(Math.PI / 2);
      parts.push(paint(cw.translate(x + side * 0.085, 0, 0), 0x25282c));
      // Crank pin.
      const pinLen = main ? 0.34 : 0.22;
      parts.push(paint(cylX(0.065, pinLen, 10, x + side * (0.065 + pinLen / 2), CRANK * Math.sin(psi0), CRANK * Math.cos(psi0)), 0xc4c9cf));
      parts.push(paint(cylX(0.11, 0.06, 14, x + side * 0.09, CRANK * Math.sin(psi0), CRANK * Math.cos(psi0)), 0x25282c));
      if (main) {
        // Return crank: a short arm from the crank pin out to the eccentric rod.
        const pz = CRANK * Math.cos(psi0);
        const py = CRANK * Math.sin(psi0);
        const ez = ECC * Math.cos(psi0 + Math.PI / 2);
        const ey = ECC * Math.sin(psi0 + Math.PI / 2);
        const len = Math.hypot(ez - pz, ey - py);
        const arm = new THREE.BoxGeometry(0.05, len, 0.09).rotateX(Math.atan2(ez - pz, ey - py));
        parts.push(paint(arm.translate(side * 1.12, (py + ey) / 2, (pz + ez) / 2), 0xc4c9cf));
        parts.push(paint(cylX(0.05, 0.1, 10, side * 1.14, ey, ez), 0xc4c9cf));
      }
    }
  }
  parts.push(paint(cylX(0.09, 1.3, 10, 0, 0, 0), 0x2a2d31)); // axle
  return mergeGeometries(parts, false);
}

function letteringTexture(text, w = 1024, h = 128, size = 76) {
  return canvasTexture(w, h, (ctx) => {
    ctx.font = `bold ${size}px Georgia, "Times New Roman", serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#5a3d0a';
    ctx.strokeText(text, w / 2, h / 2 + 4);
    const g = ctx.createLinearGradient(0, h * 0.2, 0, h * 0.8);
    g.addColorStop(0, '#fff2b0');
    g.addColorStop(0.5, '#e8b93c');
    g.addColorStop(1, '#a8761c');
    ctx.fillStyle = g;
    ctx.fillText(text, w / 2, h / 2 + 4);
  });
}

function starPlateTexture() {
  return canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#d9b54a';
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, 124, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1c2a4a';
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, 108, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f3d36b';
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const r = i % 2 ? 34 : 82;
      ctx.lineTo(w / 2 + Math.cos(a) * r, h / 2 + Math.sin(a) * r + 6);
    }
    ctx.closePath();
    ctx.fill();
  });
}

const V1 = new THREE.Vector3();
const V2 = new THREE.Vector3();
const V3 = new THREE.Vector3();

export class SteamTrain extends TrainBase {
  constructor(scene, track, accent) {
    super(scene, track);
    this.kind = 'steam';
    this.topSpeedKmh = CONFIG.steamTopSpeedKmh || 90;
    this.pull = 1.25;
    this.viewCar = 0;
    this.gear = 1; // valve gear: 1 = forwards, -1 = backwards (animated)
    this.gearTarget = 1;
    this.lastChuff = 0;
    this.chuffEvents = 0;
    this.time = 0;
    this.idleTimer = 0;
    this.whistleTimer = 0;
    this.safetyTimer = 0;
    this.bellSwing = 0;

    this.mats = {
      black: new THREE.MeshPhongMaterial({ color: 0x1b1d21, specular: 0x4a4f57, shininess: 55 }),
      smoke: new THREE.MeshPhongMaterial({ color: 0x2f3236, specular: 0x222222, shininess: 12 }),
      steel: new THREE.MeshPhongMaterial({ color: 0xc4c9cf, specular: 0xffffff, shininess: 110 }),
      dark: new THREE.MeshPhongMaterial({ color: 0x3d4248, specular: 0x666666, shininess: 50 }),
      brass: new THREE.MeshPhongMaterial({ color: 0xd8ab45, specular: 0xfff0b0, shininess: 90, emissive: 0x2a1c04 }),
      trim: new THREE.MeshPhongMaterial({ color: 0x6d737a, specular: 0x999999, shininess: 70 }),
      accent: new THREE.MeshPhongMaterial({ color: accent, shininess: 60 }),
      coal: new THREE.MeshLambertMaterial({ color: 0x141518, flatShading: true }),
      coach: new THREE.MeshPhongMaterial({ color: 0x1f3a2f, specular: 0x3a4a44, shininess: 40 }),
      roof: new THREE.MeshLambertMaterial({ color: 0x3b3e42 }),
      gold: new THREE.MeshPhongMaterial({ color: 0xd9b04a, specular: 0xfff0b0, shininess: 80 }),
      window: new THREE.MeshLambertMaterial({ color: 0x3a2a12, emissive: 0xffc56a, emissiveIntensity: 0.5 }),
      wheel: new THREE.MeshLambertMaterial({ vertexColors: true }),
      head: new THREE.MeshBasicMaterial({ color: 0x9a9a9a }),
      tail: new THREE.MeshBasicMaterial({ color: 0x661111 }),
      inside: new THREE.MeshLambertMaterial({ color: 0x120d0a }),
    };

    this.axles = []; // { mesh, r }
    this.cars = CARS.map((spec, i) => {
      const car = spec.kind === 'loco' ? this.buildLoco() : spec.kind === 'tender' ? this.buildTender() : this.buildCoach(i === CARS.length - 1);
      car.spec = spec;
      car.index = i;
      scene.add(car.group);
      return car;
    });

    this.headlight = new THREE.SpotLight(0xfff3d6, 0, 190, 0.5, 0.6, 1.1);
    this.headlight.position.set(0, 4.05, 7.6);
    this.headlight.target.position.set(0, 0.2, 60);
    this.cars[0].group.add(this.headlight, this.headlight.target);

    this.puffs = new Puffs(scene, 700);
    this.place();
  }

  get length() {
    return STEAM_LENGTH;
  }

  setActive(on) {
    super.setActive(on);
    this.puffs.mesh.visible = on;
  }

  carCentre(i) {
    return this.s - CARS[i].offset;
  }

  // ---------- Building ----------

  addAxle(parent, geo, r, z, y = r + RAIL) {
    const mesh = new THREE.Mesh(geo, this.mats.wheel);
    mesh.position.set(0, y, z);
    mesh.castShadow = true;
    parent.add(mesh);
    this.axles.push({ mesh, r });
    return mesh;
  }

  buildLoco() {
    const m = this.mats;
    const group = new THREE.Group();
    const body = new THREE.Group(); // the cab shell, hidden when you sit inside
    group.add(body);
    const g = new Bins();
    const b = new Bins();

    // Boiler, firebox and smokebox.
    g.add(m.black, cylZ(0.78, 0.82, 10.6, 32, 0, BOILER_Y, 0.1));
    for (const z of [4.3, 2.0, -0.6, -3.0]) g.add(m.trim, cylZ(0.835, 0.835, 0.05, 32, 0, BOILER_Y, z));
    g.add(m.black, boxG(1.8, 1.2, 2.0, 0, 2.3, -4.2));
    g.add(m.black, cylZ(0.9, 0.9, 2.0, 32, 0, BOILER_Y, -4.2));
    g.add(m.smoke, cylZ(0.86, 0.86, 2.0, 32, 0, BOILER_Y, 6.4));
    g.add(m.smoke, cylZ(0.88, 0.88, 0.08, 32, 0, BOILER_Y, 7.36));
    g.add(m.dark, cylZ(0.64, 0.68, 0.1, 32, 0, BOILER_Y - 0.05, 7.43));
    g.add(m.black, boxG(1.6, 0.9, 1.1, 0, 1.65, 5.55)); // saddle

    // Chimney, domes, headlight, whistle, safety valves.
    g.add(m.black, cylY(0.28, 0.25, 0.8, 24, 0, 4.0, 6.4));
    g.add(m.black, cylY(0.36, 0.32, 0.12, 24, 0, 4.42, 6.4));
    for (const z of [2.6, 0.0]) {
      g.add(m.black, cylY(0.3, 0.37, 0.42, 24, 0, 3.74, z));
      g.add(m.black, new THREE.SphereGeometry(0.3, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.55, 1).translate(0, 3.95, z));
    }
    g.add(m.black, cylZ(0.25, 0.28, 0.45, 24, 0, 4.05, 7.2));
    g.add(m.black, boxG(0.32, 0.32, 0.32, 0, 3.8, 7.2));
    g.add(m.brass, new THREE.TorusGeometry(0.25, 0.03, 8, 28).translate(0, 4.05, 7.43));
    g.add(m.brass, cylY(0.065, 0.065, 0.32, 12, 0.3, 3.92, -3.8));
    g.add(m.brass, cylY(0.09, 0.05, 0.07, 12, 0.3, 4.11, -3.8));
    for (const x of [-0.15, 0.15]) g.add(m.brass, cylY(0.06, 0.06, 0.2, 10, x, 3.85, -3.4));

    // Frames, running boards, cylinders and slide bars.
    for (const sd of [1, -1]) {
      g.add(m.black, boxG(0.1, 0.75, 13.4, sd * 0.52, 1.45, 0.5));
      g.add(m.black, boxG(0.34, 0.05, 12.6, sd * 1.08, 2.25, 1.1));
      g.add(m.black, boxG(0.03, 0.18, 12.6, sd * 1.24, 2.15, 1.1));
      g.add(m.accent, boxG(0.035, 0.05, 12.6, sd * 1.257, 2.13, 1.1));
      g.add(m.black, cylZ(0.3, 0.3, 1.1, 20, sd * 1.08, AXLE_Y, 5.55));
      g.add(m.steel, cylZ(0.32, 0.32, 0.06, 20, sd * 1.08, AXLE_Y, 6.12));
      g.add(m.steel, cylZ(0.32, 0.32, 0.06, 20, sd * 1.08, AXLE_Y, 4.98));
      g.add(m.black, cylZ(0.15, 0.15, 1.1, 14, sd * 1.1, VALVE_Y, 5.55));
      g.add(m.steel, cylZ(0.165, 0.165, 0.05, 14, sd * 1.1, VALVE_Y, 6.12));
      g.add(m.black, boxG(0.5, 0.35, 1.1, sd * 1.0, 1.8, 5.55));
      g.add(m.steel, boxG(0.05, 0.04, 1.75, sd * 1.06, AXLE_Y + 0.12, 4.15));
      g.add(m.steel, boxG(0.05, 0.04, 1.75, sd * 1.06, AXLE_Y - 0.12, 4.15));
      g.add(m.black, boxG(0.05, 0.5, 0.35, sd * 1.2, 2.0, LINK_Z));
      g.add(m.steel, cylZ(0.02, 0.02, 10.4, 6, sd * 0.86, 3.3, 0.2));
      g.add(m.black, boxG(0.32, 0.05, 0.5, sd * 1.42, 1.55, -5.6));
      g.add(m.black, boxG(0.12, 0.4, 2.2, sd * 0.95, 1.0, -5.3)); // trailing truck frame
      g.add(m.black, boxG(0.1, 0.25, 0.9, sd * 0.95, 0.97, 6.6)); // pilot truck frame
    }

    // Front: deck, buffer beam, cowcatcher with slats, coupler.
    g.add(m.black, boxG(2.5, 0.08, 1.0, 0, 2.25, 7.75));
    g.add(m.black, boxG(2.6, 0.38, 0.32, 0, 1.3, 7.75));
    g.add(m.dark, extrudeX([[7.6, 1.12], [7.95, 1.12], [8.5, 0.28], [8.5, 0.18], [7.6, 0.18]], 2.2));
    const slope = Math.atan2(8.5 - 7.95, 0.28 - 1.12);
    for (let i = -3; i <= 3; i++) g.add(m.steel, new THREE.BoxGeometry(0.05, 1.0, 0.03).rotateX(slope).translate(i * 0.3, 0.7, 8.25));
    g.add(m.dark, boxG(0.25, 0.22, 0.45, 0, 1.0, 8.2));

    // Headlight lens and the star plate on the smokebox door.
    this.headLens = new THREE.Mesh(new THREE.CircleGeometry(0.22, 24), m.head);
    this.headLens.position.set(0, 4.05, 7.435);
    group.add(this.headLens);
    const plate = new THREE.Mesh(new THREE.CircleGeometry(0.24, 32), new THREE.MeshLambertMaterial({ map: starPlateTexture() }));
    plate.position.set(0, BOILER_Y - 0.05, 7.485);
    group.add(plate);

    // Bell on top of the boiler (it swings when rung).
    this.bellPivot = new THREE.Group();
    this.bellPivot.position.set(0, 4.2, 4.5);
    const bell = new THREE.Mesh(
      new THREE.LatheGeometry([new THREE.Vector2(0.02, 0), new THREE.Vector2(0.11, -0.02), new THREE.Vector2(0.14, -0.12), new THREE.Vector2(0.17, -0.26), new THREE.Vector2(0.2, -0.3)], 16),
      m.brass,
    );
    this.bellPivot.add(bell);
    group.add(this.bellPivot);
    g.add(m.black, boxG(0.5, 0.05, 0.08, 0, 4.22, 4.5));
    for (const x of [-0.24, 0.24]) g.add(m.black, boxG(0.05, 0.6, 0.08, x, 3.93, 4.5));

    // Cab shell (hidden from inside).
    for (const sd of [1, -1]) {
      b.add(m.black, boxG(0.06, 1.6, 3.1, sd * 1.5, 3.1, -6.75));
      b.add(m.black, boxG(0.06, 0.3, 3.1, sd * 1.5, 4.8, -6.75));
      b.add(m.black, boxG(0.06, 0.75, 0.15, sd * 1.5, 4.275, -5.275));
      b.add(m.black, boxG(0.06, 0.75, 1.35, sd * 1.5, 4.275, -7.625));
      b.add(m.black, boxG(0.2, 0.83, 0.06, sd * 1.4, 4.265, -5.2));
      b.add(m.accent, boxG(0.07, 0.08, 3.1, sd * 1.53, 2.45, -6.75));
      b.add(m.accent, boxG(0.07, 0.06, 1.6, sd * 1.53, 3.88, -6.15));
    }
    b.add(m.black, boxG(3.0, 1.55, 0.06, 0, 3.075, -5.2));
    b.add(m.black, boxG(3.0, 0.27, 0.06, 0, 4.815, -5.2));
    b.add(m.black, boxG(3.3, 0.1, 3.7, 0, 5.0, -6.75));
    b.add(m.inside, boxG(2.85, 2.4, 2.9, 0, 3.6, -6.75));
    g.add(m.black, boxG(3.0, 0.1, 3.3, 0, 2.3, -6.75));

    g.build(group);
    b.build(body);

    // Wheels.
    for (const z of DRIVERS) this.addAxle(group, wheelsetGeo(R_D, { spokes: 14, crank: true, main: z === MAIN_Z }), R_D, z);
    const small = wheelsetGeo(0.42, { spokes: 8 });
    this.addAxle(group, small, 0.42, 6.6);
    const trailing = wheelsetGeo(0.45, { spokes: 8 });
    this.addAxle(group, trailing, 0.45, -4.7);
    this.addAxle(group, trailing, 0.45, -5.9);

    // Rods and valve gear, one set each side.
    this.gearParts = [1, -1].map((sd) => this.buildRods(group, sd));

    return { group, body, doors: { 1: [], [-1]: [] } };
  }

  beam(parent, w, d, mat = this.mats.steel) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, 1, d), mat);
    mesh.castShadow = true;
    parent.add(mesh);
    return mesh;
  }

  buildRods(group, sd) {
    const m = this.mats;
    const rods = { sd, psi0: sd > 0 ? 0 : Math.PI / 2 };
    // Coupling rod joining all four driving wheels.
    const cr = [new THREE.BoxGeometry(0.07, 0.15, DRIVERS[0] - DRIVERS[3] + 0.2)];
    for (const z of DRIVERS) cr.push(cylX(0.1, 0.09, 14, 0, 0, z));
    rods.coupling = new THREE.Mesh(mergeSimple(cr), m.steel);
    rods.coupling.castShadow = true;
    group.add(rods.coupling);
    // Main rod from the crosshead to the crank pin.
    rods.main = new THREE.Mesh(
      mergeSimple([new THREE.BoxGeometry(0.075, MAIN_ROD, 0.16), cylX(0.13, 0.1, 16, 0, -MAIN_ROD / 2, 0), cylX(0.09, 0.1, 12, 0, MAIN_ROD / 2, 0)]),
      m.steel,
    );
    rods.main.castShadow = true;
    group.add(rods.main);
    rods.crosshead = new THREE.Mesh(mergeSimple([boxG(0.14, 0.2, 0.36, 0, 0, 0), boxG(0.06, 0.28, 0.06, 0, -0.2, -0.1)]), m.steel);
    group.add(rods.crosshead);
    rods.piston = new THREE.Mesh(cylZ(0.045, 0.045, 1.5, 8, 0, 0, 0.75), m.steel);
    group.add(rods.piston);
    // Walschaerts valve gear (simplified).
    rods.ecc = this.beam(group, 0.05, 0.08);
    rods.link = this.beam(group, 0.07, 0.12, m.dark);
    rods.radius = this.beam(group, 0.05, 0.08);
    rods.combo = this.beam(group, 0.05, 0.08);
    rods.union = this.beam(group, 0.04, 0.06);
    rods.valve = this.beam(group, 0.04, 0.04);
    return rods;
  }

  buildTender() {
    const m = this.mats;
    const group = new THREE.Group();
    const g = new Bins();
    g.add(m.black, boxG(2.9, 0.35, 10.4, 0, 1.45, 0));
    g.add(m.black, boxG(2.96, 2.05, 10.2, 0, 2.62, -0.1));
    for (const sd of [1, -1]) {
      g.add(m.black, boxG(0.06, 0.55, 5.6, sd * 1.45, 3.9, 2.3));
      g.add(m.accent, boxG(0.04, 0.07, 10.2, sd * 1.485, 1.75, -0.1));
      g.add(m.gold, boxG(0.02, 0.035, 10.0, sd * 1.485, 3.45, -0.1));
      for (const bz of [3.3, -3.3]) g.add(m.black, boxG(0.12, 0.45, 2.6, sd * 0.95, 0.95, bz));
      g.add(m.steel, boxG(0.04, 1.6, 0.04, sd * 1.5, 2.6, -5.1)); // grab rails
    }
    g.add(m.black, boxG(2.96, 0.55, 0.06, 0, 3.9, -0.5));
    g.add(m.black, boxG(2.4, 0.5, 0.06, 0, 3.9, 5.1));
    g.add(m.coal, extrudeX([[5.0, 3.62], [4.6, 4.18], [3.0, 4.48], [0.8, 4.32], [-0.45, 3.98], [-0.45, 3.62]], 2.8));
    g.add(m.black, cylY(0.35, 0.35, 0.15, 16, 0, 3.72, -3.2));
    g.build(group);

    const geo = wheelsetGeo(0.45, { spokes: 0 });
    for (const bz of [3.3, -3.3]) for (const dz of [-0.8, 0.8]) this.addAxle(group, geo, 0.45, bz + dz);

    // Gold lettering on both sides.
    const name = CONFIG.driverName ? `${CONFIG.driverName}'s Express` : `${CONFIG.title} Express`;
    const tex = letteringTexture(name);
    const mat = new THREE.MeshLambertMaterial({ map: tex, transparent: true });
    for (const sd of [1, -1]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(7.6, 0.95), mat);
      p.position.set(sd * 1.49, 2.65, -0.1);
      p.rotation.y = sd * (Math.PI / 2);
      group.add(p);
    }
    return { group, body: new THREE.Group(), doors: { 1: [], [-1]: [] } };
  }

  buildCoach(last) {
    const m = this.mats;
    const group = new THREE.Group();
    const g = new Bins();
    g.add(m.coach, boxG(2.95, 2.8, 18.0, 0, 2.75, 0));
    g.add(
      m.roof,
      new THREE.CylinderGeometry(1.52, 1.52, 18.3, 24, 1, false, -Math.PI / 2, Math.PI)
        .rotateX(-Math.PI / 2)
        .scale(1, 0.28, 1)
        .translate(0, 4.14, 0),
    );
    g.add(m.black, boxG(2.5, 0.35, 15.6, 0, 1.2, 0));
    for (const end of [1, -1]) g.add(m.dark, boxG(1.3, 2.4, 0.3, 0, 2.7, end * 9.15));
    const doorZ = [8.25, -8.25];
    for (const sd of [1, -1]) {
      for (let k = 0; k < 10; k++) g.add(m.window, boxG(0.03, 0.72, 1.0, sd * 1.48, 3.0, -6.75 + k * 1.5));
      g.add(m.gold, boxG(0.02, 0.035, 17.6, sd * 1.48, 2.52, 0));
      g.add(m.gold, boxG(0.02, 0.035, 17.6, sd * 1.48, 3.5, 0));
      g.add(m.accent, boxG(0.03, 0.1, 17.6, sd * 1.485, 1.75, 0));
      for (const bz of [6.4, -6.4]) g.add(m.black, boxG(0.12, 0.42, 2.8, sd * 0.95, 0.95, bz));
      for (const dz of doorZ) {
        g.add(m.black, boxG(0.35, 0.12, 0.8, sd * 1.45, 1.25, dz));
        g.add(m.inside, boxG(0.02, 2.0, 0.8, sd * 1.478, 2.5, dz));
      }
    }
    if (last) {
      for (const x of [-0.8, 0.8]) {
        const tl = new THREE.Mesh(new THREE.CircleGeometry(0.12, 14), m.tail);
        tl.position.set(x, 2.2, -9.02);
        tl.rotation.y = Math.PI;
        group.add(tl);
      }
    }
    g.build(group);

    const geo = wheelsetGeo(0.45, { spokes: 0, white: false });
    for (const bz of [6.4, -6.4]) for (const dz of [-1.0, 1.0]) this.addAxle(group, geo, 0.45, bz + dz);

    // Doors at each end that swing open.
    const doors = { 1: [], [-1]: [] };
    for (const sd of [1, -1]) {
      for (const dz of doorZ) {
        const pivot = new THREE.Group();
        pivot.position.set(sd * 1.495, 0, dz + 0.4);
        const panel = new THREE.Mesh(boxG(0.04, 2.0, 0.8, 0, 2.5, -0.4), m.coach);
        const win = new THREE.Mesh(boxG(0.05, 0.55, 0.45, 0, 3.05, -0.4), m.window);
        pivot.add(panel, win);
        group.add(pivot);
        // Side 1 is the train's right, which is -X.
        doors[-sd].push({ group: pivot, z: dz, sign: -sd });
      }
    }

    // Name along the top of the windows.
    const tex = letteringTexture(CONFIG.title.toUpperCase(), 1024, 96, 60);
    const mat = new THREE.MeshLambertMaterial({ map: tex, transparent: true });
    for (const sd of [1, -1]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 0.6), mat);
      p.position.set(sd * 1.49, 3.82, 0);
      p.rotation.y = sd * (Math.PI / 2);
      group.add(p);
    }
    return { group, body: new THREE.Group(), doors };
  }

  // ---------- Things the game changes ----------

  setAccent(hex) {
    this.mats.accent.color.set(hex);
  }

  setHeadlights(on, night) {
    this.mats.head.color.set(on ? 0xfffbe6 : 0x9a9a9a);
    this.headlight.intensity = on ? 40 + night * 260 : 0;
  }

  setTailLights(on) {
    this.mats.tail.color.set(on ? 0xff2020 : 0x661111);
  }

  setNight(n) {
    this.mats.window.emissiveIntensity = 0.5 + n * 1.2;
  }

  ringBell() {
    this.bellSwing = 1;
  }

  doorPositions() {
    const out = [];
    this.cars.forEach((car, i) => {
      for (const d of car.doors[1]) out.push(this.carCentre(i) + d.z);
    });
    return out;
  }

  update(dt, power, brake, dir, tractionAllowed) {
    this.physics(dt, power, brake, dir, tractionAllowed);
    this.chuffEvents = 0;
    const q = Math.floor(this.odometer / CHUFF_DIST);
    if (q !== this.lastChuff) {
      this.chuffEvents = Math.min(4, q - this.lastChuff);
      this.lastChuff = q;
    }
    this.gear = lerp(this.gear, this.gearTarget, 1 - Math.exp(-dt * 4));
    this.place();
  }

  place() {
    const t = this.track;
    const up = V3.set(0, 1, 0);
    const basis = new THREE.Matrix4();
    const left = new THREE.Vector3();
    const dir = new THREE.Vector3();
    this.cars.forEach((car, i) => {
      const c = this.carCentre(i);
      const bg = car.spec.bogie;
      t.point(c + bg, 0, 0, V1);
      t.point(c - bg, 0, 0, V2);
      dir.subVectors(V1, V2).normalize();
      left.set(dir.z, 0, -dir.x);
      car.group.position.addVectors(V1, V2).multiplyScalar(0.5);
      basis.makeBasis(left, up, dir);
      car.group.quaternion.setFromRotationMatrix(basis);
      for (const side of [1, -1]) {
        const open = side === this.doorSide ? this.doorOpen : 0;
        const ease = open * open * (3 - 2 * open);
        for (const d of car.doors[side]) d.group.rotation.y = d.sign * ease * 1.45;
      }
    });
    this.animate();
  }

  // Turn the wheels and move the rods to match.
  animate() {
    for (const a of this.axles) a.mesh.rotation.x = this.travel / a.r;
    const wheel = this.travel / R_D;
    for (const r of this.gearParts) {
      const x = (v) => r.sd * v;
      const psi = r.psi0 - wheel;
      const pz = MAIN_Z + CRANK * Math.cos(psi);
      const py = AXLE_Y + CRANK * Math.sin(psi);
      // Coupling rod moves round in a circle without tipping.
      r.coupling.position.set(x(0.88), AXLE_Y + CRANK * Math.sin(psi), CRANK * Math.cos(psi));
      // Main rod and crosshead: the crosshead slides back and forth on its bars.
      const dy = py - AXLE_Y;
      const cz = pz + Math.sqrt(MAIN_ROD * MAIN_ROD - dy * dy);
      this.setBeam(r.main, x(1.0), pz, py, cz, AXLE_Y, false);
      r.crosshead.position.set(x(1.06), AXLE_Y, cz);
      r.piston.position.set(x(1.08), AXLE_Y, cz);
      // Valve gear.
      const ez = MAIN_Z + ECC * Math.cos(psi + Math.PI / 2);
      const ey = AXLE_Y + ECC * Math.sin(psi + Math.PI / 2);
      const sa = clamp((ez + ECC_ROD - LINK_Z) / 0.35, -0.95, 0.95);
      const ca = Math.sqrt(1 - sa * sa);
      const bz = LINK_Z + 0.35 * sa;
      const by = LINK_Y - 0.35 * ca;
      this.setBeam(r.ecc, x(1.15), ez, ey, bz, by);
      this.setBeam(r.link, x(1.14), bz, by, LINK_Z - 0.35 * sa, LINK_Y + 0.35 * ca);
      const dz = LINK_Z - this.gear * 0.17 * sa;
      const dyy = LINK_Y + this.gear * 0.17 * ca;
      const vz = dz + RADIUS_ROD;
      this.setBeam(r.radius, x(1.16), dz, dyy, vz, VALVE_Y - 0.08);
      const uz = cz - 0.3;
      const uy = AXLE_Y - 0.32;
      this.setBeam(r.combo, x(1.16), vz + 0.05, VALVE_Y, uz, uy);
      this.setBeam(r.union, x(1.12), uz, uy, cz - 0.1, AXLE_Y - 0.3);
      this.setBeam(r.valve, x(1.12), vz + 0.05, VALVE_Y, vz + 1.75, VALVE_Y);
    }
  }

  // Point a unit-length (along Y) beam from (z1, y1) to (z2, y2).
  setBeam(mesh, x, z1, y1, z2, y2, stretch = true) {
    const dz = z2 - z1;
    const dy = y2 - y1;
    mesh.position.set(x, (y1 + y2) / 2, (z1 + z2) / 2);
    mesh.rotation.x = Math.atan2(dz, dy);
    if (stretch) mesh.scale.y = Math.hypot(dz, dy);
  }

  // ---------- Smoke and steam ----------

  updateFx(dt, { power = 0, whistle = false, light = 1, safety = false, cocks = false } = {}) {
    this.time += dt;
    const loco = this.cars[0].group;
    loco.updateMatrixWorld();
    const fwd = V1.set(0, 0, 1).transformDirection(loco.matrixWorld);
    const carry = fwd.clone().multiplyScalar(this.v);
    const at = (x, y, z) => loco.localToWorld(V2.set(x, y, z)).clone();
    const jitter = () => (Math.random() - 0.5) * 0.8;
    const puffs = this.puffs;

    const n = Math.min(this.chuffEvents, 2);
    // At speed the smoke is swept back along the train instead of rising straight up.
    const flat = 1 - 0.65 * Math.min(1, this.speed / 18);
    for (let i = 0; i < n; i++) {
      const vel = carry.clone().multiplyScalar(0.7);
      vel.y += (2.5 + power * 5) * flat;
      vel.x += jitter();
      vel.z += jitter();
      puffs.emit(at(0, 4.5, 6.4), vel, {
        life: 2.8 + power * 1.5,
        size0: 0.7,
        size1: 3.5 + power * 3 + Math.min(this.speed, 20) * 0.12,
        alpha: 0.3 + power * 0.45,
        grey: lerp(0.72, 0.22, power),
        rise: 0.6 * flat,
        drag: 1.1,
      });
      if (cocks) {
        // Cylinder drain cocks: white jets out of both sides when starting off.
        for (const sd of [1, -1]) {
          const side = V3.set(sd, 0, 0).transformDirection(loco.matrixWorld).multiplyScalar(4 + Math.random() * 2);
          puffs.emit(at(sd * 1.3, 1.0, 6.0), side.add(carry).setY(0.4), { life: 1.1, size0: 0.3, size1: 2.4, alpha: 0.6, grey: 0.95, rise: 0.8, drag: 2.5 });
        }
      }
    }
    // A lazy wisp of smoke even when standing still.
    this.idleTimer -= dt;
    if (this.idleTimer <= 0) {
      this.idleTimer = 0.28;
      const vel = carry.clone().multiplyScalar(0.7);
      vel.y += 1.4;
      vel.x += jitter() * 0.4;
      puffs.emit(at(0, 4.5, 6.4), vel, { life: 3.5, size0: 0.5, size1: 3.0, alpha: 0.22, grey: 0.5, rise: 0.4, drag: 1.0 });
    }
    // Whistle steam.
    if (whistle) {
      this.whistleTimer += dt;
      while (this.whistleTimer > 0.035) {
        this.whistleTimer -= 0.035;
        const vel = carry.clone().multiplyScalar(0.8);
        vel.y += 5 + Math.random() * 2;
        puffs.emit(at(0.3, 4.18, -3.8), vel, { life: 1.2, size0: 0.15, size1: 1.6, alpha: 0.75, grey: 0.97, rise: 0.5, drag: 1.6 });
      }
    }
    // Safety valve blowing off when the boiler is full.
    if (safety) {
      this.safetyTimer += dt;
      while (this.safetyTimer > 0.03) {
        this.safetyTimer -= 0.03;
        const vel = carry.clone().multiplyScalar(0.8);
        vel.y += 8 + Math.random() * 3;
        vel.x += jitter();
        puffs.emit(at(0, 3.98, -3.4), vel, { life: 1.6, size0: 0.25, size1: 2.6, alpha: 0.7, grey: 0.97, rise: 0.4, drag: 1.4 });
      }
    }
    // Swinging bell.
    this.bellSwing = Math.max(0, this.bellSwing - dt * 0.45);
    this.bellPivot.rotation.x = Math.sin(this.time * 9) * 0.55 * this.bellSwing;

    puffs.update(dt, light);
  }

  // Steam for the firebox sparks shown in the cab.
  sparks(worldPos, count = 14) {
    const loco = this.cars[0].group;
    const fwd = V1.set(0, 0, 1).transformDirection(loco.matrixWorld);
    const carry = fwd.multiplyScalar(this.v);
    for (let i = 0; i < count; i++) {
      const vel = new THREE.Vector3((Math.random() - 0.5) * 1.2, Math.random() * 1.4 + 0.3, (Math.random() - 0.5) * 1.2).add(carry);
      this.puffs.emit(worldPos, vel, { life: 0.5 + Math.random() * 0.4, size0: 0.04, size1: 0.01, alpha: 1, color: [1, 0.6 + Math.random() * 0.3, 0.15], rise: -2, drag: 0, glow: true });
    }
  }
}
