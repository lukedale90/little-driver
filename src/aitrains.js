import * as THREE from 'three';
import { build, box, cyl, vcMat } from './util.js';

// Trains the computer drives on the northbound line in the London mission, and the ones
// waiting at King's Cross. Each car is built facing +z with its wheels on the rails at y = 0.

const W = 2.9; // body width
const LOW = 1.2; // bottom of the body
const HIGH = 4.05; // top of the body

// A side profile (z along the car, y up) extruded across the car's width.
function profileGeo(points, width = W) {
  const shape = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y)));
  return new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false }).rotateY(-Math.PI / 2).translate(width / 2, 0, 0);
}

function bogies(len, parts, colour = 0x2b2f33) {
  for (const z of [-(len / 2 - 3.2), len / 2 - 3.2]) {
    parts.push([box(2.4, 0.7, 3.4, 0, 0.75, z), colour]);
    for (const dz of [-1.1, 1.1]) {
      parts.push([cyl(0.45, 0.45, 2.5, 10), 0x15181b, (g) => g.rotateZ(Math.PI / 2).translate(0, 0.48, z + dz)]);
    }
  }
}

// The long windows down each side, as their own geometry so they can light up at night.
function windowBand(z0, z1, y0 = 2.7, y1 = 3.45) {
  const geos = [];
  for (const sx of [-1, 1]) geos.push(box(0.06, y1 - y0, z1 - z0, sx * (W / 2 + 0.01), (y0 + y1) / 2, (z0 + z1) / 2));
  return build(geos.map((g) => [g, 0xffffff]));
}

// A power car with a sloping nose at the front (+z).
function powerCar(len, body, stripe, nose = 5.5) {
  const h = len / 2;
  const parts = [
    [
      profileGeo([
        [-h, LOW],
        [h - 0.4, LOW],
        [h, 1.7],
        [h - 1.3, 2.7],
        [h - nose, HIGH],
        [-h, HIGH],
      ]),
      body,
    ],
    // Windscreen on the slope of the nose.
    [box(2.3, 0.05, 2.2), 0x1b2633, (g) => g.rotateX(-Math.atan2(HIGH - 2.7, nose - 1.3)).translate(0, (2.7 + HIGH) / 2 + 0.06, h - (1.3 + nose) / 2 + 0.25)],
    [box(W + 0.02, 0.32, len - nose - 0.6, 0, 1.95, -nose / 2 - 0.1), stripe],
    [box(W - 0.4, 0.25, len - nose - 0.4, 0, HIGH + 0.12, -nose / 2), 0x8f979e],
    // Pantograph.
    [box(1.4, 0.12, 0.12, 0, HIGH + 1.0, -h + 4), 0x333333],
    [box(0.08, 1.0, 0.08, 0, HIGH + 0.55, -h + 3.4), 0x333333, (g) => g.rotateX(0.5)],
    // Headlights.
    [box(0.5, 0.16, 0.1, -0.85, 1.85, h - 0.22), 0xfff6c2],
    [box(0.5, 0.16, 0.1, 0.85, 1.85, h - 0.22), 0xfff6c2],
    // Cab door.
    ...[-1, 1].map((sx) => [box(0.05, 1.9, 0.9, sx * (W / 2 + 0.02), 2.35, h - nose - 0.8), 0x3a4048]),
  ];
  bogies(len, parts);
  return { geo: build(parts), win: windowBand(-h + 1.5, h - nose - 1.6) };
}

function coach(len, body, stripe, doors = 0x3a4048) {
  const h = len / 2;
  const parts = [
    [box(W, HIGH - LOW, len, 0, (LOW + HIGH) / 2, 0), body],
    [box(W - 0.3, 0.3, len - 0.4, 0, HIGH + 0.12, 0), 0x8f979e],
    [box(W + 0.02, 0.32, len - 0.2, 0, 1.95, 0), stripe],
    ...[-1, 1].flatMap((sx) => [-1, 1].map((sz) => [box(0.05, 2.0, 1.2, sx * (W / 2 + 0.02), 2.4, sz * (h - 2.2)), doors])),
  ];
  bogies(len, parts);
  return { geo: build(parts), win: windowBand(-h + 3.2, h - 3.2) };
}

function dieselLoco(len) {
  const h = len / 2;
  const parts = [
    [box(W, HIGH - LOW, len - 1.0, 0, (LOW + HIGH) / 2, 0), 0x1f5fa8],
    [box(W, HIGH - LOW, 0.5, 0, (LOW + HIGH) / 2, h - 0.25), 0xf4c20d],
    [box(W, HIGH - LOW, 0.5, 0, (LOW + HIGH) / 2, -h + 0.25), 0xf4c20d],
    [box(2.0, 0.7, 0.06, 0, 3.2, h + 0.01), 0x1b2633],
    [box(2.0, 0.7, 0.06, 0, 3.2, -h - 0.01), 0x1b2633],
    [box(W - 0.6, 0.35, len - 6, 0, HIGH + 0.17, 0), 0x2f3a45],
    [box(0.5, 0.16, 0.1, -0.85, 1.75, h + 0.03), 0xfff6c2],
    [box(0.5, 0.16, 0.1, 0.85, 1.75, h + 0.03), 0xfff6c2],
    [box(W + 0.02, 0.25, len - 2, 0, 1.6, 0), 0xf4c20d],
  ];
  bogies(len, parts);
  return { geo: build(parts), win: build([[box(0.06, 0.6, 1.2, W / 2 + 0.01, 3.2, h - 1.4), 0xffffff], [box(0.06, 0.6, 1.2, -W / 2 - 0.01, 3.2, h - 1.4), 0xffffff]]) };
}

const BOX_COLOURS = [0xc0392b, 0x2c6fbb, 0x27ae60, 0xe67e22, 0x7f8c8d, 0x8e44ad, 0xd4ac0d];
function containerWagon(len, rand) {
  const parts = [[box(2.6, 0.35, len - 0.6, 0, 1.25, 0), 0x3b3f44]];
  bogies(len, parts);
  const one = rand() < 0.5;
  const zs = one ? [0] : [-len / 4 + 0.1, len / 4 - 0.1];
  for (const z of zs) {
    const l = one ? len - 2 : len / 2 - 1.2;
    const c = BOX_COLOURS[Math.floor(rand() * BOX_COLOURS.length)];
    parts.push([box(2.5, 2.6, l, 0, 2.75, z), c]);
    // Ribs down the sides.
    for (let k = -l / 2 + 0.6; k < l / 2; k += 1.2) parts.push([box(2.56, 2.4, 0.12, 0, 2.75, z + k), c]);
  }
  return { geo: build(parts), win: null };
}

const KINDS = {
  // A long-distance express: a power car at each end.
  intercity: { speed: 42, body: 0xf2f2f0, stripe: 0x17a2b8 },
  // A local electric train.
  local: { speed: 31, body: 0x2a8f5a, stripe: 0xf1c40f },
  // A freight train with containers.
  freight: { speed: 22 },
};

// Builds a train as a list of cars (meshes facing +z). offsets: each car's middle, measured back from the front.
export function makeTrain(kind, winMat, rand) {
  const k = KINDS[kind];
  const mat = vcMat({ flatShading: true });
  const specs = [];
  if (kind === 'intercity') {
    specs.push(powerCar(21, k.body, k.stripe));
    for (let i = 0; i < 6; i++) specs.push(coach(23, k.body, k.stripe));
    specs.push({ ...powerCar(21, k.body, k.stripe), flip: true });
  } else if (kind === 'local') {
    specs.push(powerCar(20, k.body, k.stripe, 4));
    for (let i = 0; i < 2; i++) specs.push(coach(20, k.body, k.stripe, 0xf1c40f));
    specs.push({ ...powerCar(20, k.body, k.stripe, 4), flip: true });
  } else {
    specs.push(dieselLoco(20));
    for (let i = 0; i < 9; i++) specs.push(containerWagon(18.5, rand));
  }
  const lens = { intercity: [21, 23, 23, 23, 23, 23, 23, 21], local: [20, 20, 20, 20] };
  const cars = [];
  let back = 0;
  specs.forEach((sp, i) => {
    const len = kind === 'freight' ? (i === 0 ? 20 : 18.5) : lens[kind][i];
    const g = new THREE.Group();
    const body = new THREE.Mesh(sp.geo, mat);
    body.castShadow = true;
    g.add(body);
    if (sp.win) g.add(new THREE.Mesh(sp.win, winMat));
    if (sp.flip) {
      // The power car at the back faces backwards.
      for (const c of g.children) c.rotation.y = Math.PI;
    }
    cars.push({ group: g, offset: back + len / 2 });
    back += len + 0.6;
  });
  return { kind, cars, length: back, speed: k.speed };
}

// Puts a train on the line lat metres to the right of the track, its front at sHead.
// dir = -1: heading towards smaller s (northbound). place(obj, s, lat) puts one car.
export function placeTrain(train, place, sHead, lat, dir) {
  for (const c of train.cars) {
    const s = sHead - dir * c.offset;
    place(c.group, s, lat);
    if (dir < 0) c.group.rotateY(Math.PI);
  }
}

// The trains going the other way. They appear far ahead (in the haze), rush past, and vanish far behind.
export class Northbound {
  constructor(world, lat) {
    this.world = world;
    this.track = world.track;
    this.place = (obj, s, l) => world.placeExt(obj, s, l, 0);
    this.lat = lat;
    this.rand = world.rand;
    this.models = ['intercity', 'local', 'freight'].map((kind) => {
      const t = makeTrain(kind, world.trainWinMat, this.rand);
      for (const c of t.cars) {
        c.group.visible = false;
        world.scene.add(c.group);
      }
      return t;
    });
    this.reset();
  }

  // Take away the train that's going past (before a cut scene, say).
  clear() {
    if (this.active) for (const c of this.active.train.cars) c.group.visible = false;
    this.active = null;
  }

  reset() {
    this.active = null;
    this.timer = 9; // the first one goes past while the passengers get on at Grantham
    for (const m of this.models) for (const c of m.cars) c.group.visible = false;
  }

  // Where the active train is, for the level crossings: [front, back] in s.
  span() {
    if (!this.active) return null;
    return [this.active.s, this.active.s + this.active.train.length];
  }

  // allowSpawn: false near the emergency stop and the end of the line.
  update(dt, player, allowSpawn, cameraPos, audio) {
    const end = this.track.length;
    this.timer -= dt;
    if (!this.active && allowSpawn && this.timer <= 0) {
      const r = this.rand();
      const train = this.models[r < 0.5 ? 0 : r < 0.8 ? 1 : 2];
      const s = player.front + 1050 + this.rand() * 150;
      if (s + train.length < end - 40) {
        this.active = { train, s, v: train.speed, honked: false };
        for (const c of train.cars) c.group.visible = true;
      }
      this.timer = 28 + this.rand() * 30;
    }
    let roar = 0;
    const a = this.active;
    if (a) {
      a.s -= a.v * dt;
      placeTrain(a.train, this.place, a.s, this.lat, -1);
      // A friendly toot as it comes towards us.
      if (!a.honked && a.s - player.front < 420) {
        a.honked = true;
        if (this.rand() < 0.65) {
          const d = a.train.cars[0].group.position.distanceTo(cameraPos);
          audio.otherHorn(1 / (1 + (d / 220) ** 2));
        }
      }
      // How loud it is: the nearest car to the listener.
      let best = 1e9;
      for (const c of a.train.cars) best = Math.min(best, c.group.position.distanceToSquared(cameraPos));
      const d = Math.sqrt(best);
      roar = (1 / (1 + (d / 16) ** 2)) * (a.v / 40);
      if (a.s + a.train.length < player.rear - 700 || a.s < -620) {
        for (const c of a.train.cars) c.group.visible = false;
        this.active = null;
      }
    }
    audio.setPassing(roar);
  }
}
