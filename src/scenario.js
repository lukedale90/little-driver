import * as THREE from 'three';
import { build, box, sphere, vcMat, lerp, smoothstep, clamp } from './util.js';
import { makeTractor } from './vehicles.js';

// The emergency stops in the London mission. Each one is only seen in the little cut scenes:
// the problem on the line, the train stopping just in time, and then it being sorted out.
// Everything is placed by s (along the railway) and lat (to the right of our line).

const mat = vcMat({ flatShading: true });

// A person with an arm that can wave. Faces +z.
function figure({ shirt = 0x2e7d32, legs = 0x2c3e50, skin = 0xf1c27d, hat = null, vest = null, boots = 0x1b5e20 }) {
  const g = new THREE.Group();
  const parts = [
    [box(0.22, 0.55, 0.22, -0.13, 0.55, 0), legs],
    [box(0.22, 0.55, 0.22, 0.13, 0.55, 0), legs],
    [box(0.24, 0.3, 0.3, -0.13, 0.15, 0.03), boots],
    [box(0.24, 0.3, 0.3, 0.13, 0.15, 0.03), boots],
    [new THREE.CapsuleGeometry(0.28, 0.5, 3, 8), vest || shirt, (q) => q.translate(0, 1.15, 0)],
    [box(0.14, 0.62, 0.14, -0.38, 1.12, 0), shirt],
    [sphere(0.22, 0, 1.72, 0, 10, 8), skin],
  ];
  if (vest) parts.push([box(0.6, 0.06, 0.58, 0, 1.25, 0), 0xdddddd]);
  if (hat === 'cap') parts.push([new THREE.CylinderGeometry(0.24, 0.24, 0.1, 10), 0x6d5a3c, (q) => q.translate(0, 1.88, 0)], [box(0.3, 0.04, 0.2, 0, 1.86, 0.2), 0x6d5a3c]);
  if (hat === 'helmet') parts.push([sphere(0.25, 0, 1.82, 0, 10, 6), 0xffffff, (q) => q.scale(1, 0.75, 1)]);
  const body = new THREE.Mesh(build(parts), mat);
  body.castShadow = true;
  g.add(body);
  const arm = new THREE.Mesh(build([[box(0.14, 0.62, 0.14, 0, -0.28, 0), shirt]]), mat);
  arm.position.set(0.38, 1.42, 0);
  g.add(arm);
  g.userData.arm = arm;
  return g;
}

function dogMesh() {
  return new THREE.Mesh(
    build([
      [box(0.4, 0.4, 1.0, 0, 0.55, 0), 0x1a1a1a],
      [box(0.42, 0.25, 0.5, 0, 0.45, 0.2), 0xffffff],
      [box(0.32, 0.32, 0.4, 0, 0.8, 0.6), 0x1a1a1a],
      [box(0.2, 0.16, 0.25, 0, 0.72, 0.85), 0xffffff],
      [box(0.08, 0.15, 0.08, -0.1, 1.0, 0.55), 0x1a1a1a],
      [box(0.08, 0.15, 0.08, 0.1, 1.0, 0.55), 0x1a1a1a],
      [box(0.1, 0.1, 0.45, 0, 0.7, -0.6), 0xffffff, (q) => q.rotateX(-0.5)],
      ...[-1, 1].flatMap((sx) => [-1, 1].map((sz) => [box(0.1, 0.38, 0.1, sx * 0.14, 0.19, sz * 0.38), 0x1a1a1a])),
    ]),
    mat,
  );
}

// Aim a mesh (facing +z) along a direction on the ground.
function face(obj, dx, dz) {
  if (Math.abs(dx) + Math.abs(dz) > 1e-6) obj.rotation.y = Math.atan2(dx, dz);
}

class Scene {
  constructor(world) {
    this.world = world;
    this.track = world.track;
    this.sE = world.emergencyS;
    this.NB = world.NB; // the other line, to the right
    this.group = new THREE.Group();
    this.group.visible = false;
    world.scene.add(this.group);
    this._a = new THREE.Vector3();
    this._b = new THREE.Vector3();
  }
  P(s, lat, y, out = new THREE.Vector3()) {
    return this.world.pointExt(s, lat, y, out);
  }
  ground(s, lat) {
    return this.world.groundAt(s, lat);
  }
  // Where the front of the train comes to a stand: just short of the trouble.
  get stopS() {
    return this.obstacleS - 16;
  }
  show() {
    this.group.visible = true;
  }
  hide(audio) {
    this.group.visible = false;
    audio?.setTractor(0);
  }
  // Put an object at (s, lat) on the ground, facing along a direction given in (ds, dlat).
  put(obj, s, lat, y, ds = 1, dl = 0) {
    this.P(s, lat, y, obj.position);
    const f = this.world.frame(s);
    face(obj, f.t.x * ds + f.r.x * dl, f.t.z * ds + f.r.z * dl);
  }
  shot(pos, look) {
    return { pos, look };
  }
  // The first look: the camera circles slowly round the trouble.
  circle(t, s, lat, R, y, look) {
    const a = -2.2 + t * 0.16;
    return this.shot(this.P(s + Math.cos(a) * R, lat + Math.sin(a) * R, y), look || this.P(s, lat, 1.2));
  }
  // Keep going after it's all sorted (the tractor driving away, say).
  after() {}
}

// 1. A tractor stuck on a level crossing.
class TractorStuck extends Scene {
  constructor(world) {
    super(world);
    this.kind = 'tractor';
    this.crossing = world.emergencyCrossing;
    this.obstacleS = this.sE - 3;
    this.tractor = makeTractor(0x2e8b3d);
    this.group.add(this.tractor);
    const farmer = figure({ shirt: 0x3b6ea5, hat: 'cap' });
    farmer.scale.setScalar(0.85);
    farmer.position.set(0, 0.95, -0.9);
    this.tractor.add(farmer);
    this.farmer = farmer;
    // Clods of mud thrown up by the back wheels.
    this.mud = [];
    const mudGeo = new THREE.IcosahedronGeometry(0.12, 0);
    const mudMat = new THREE.MeshLambertMaterial({ color: 0x5a3d22 });
    for (let i = 0; i < 18; i++) {
      const m = new THREE.Mesh(mudGeo, mudMat);
      this.group.add(m);
      this.mud.push({ m, life: 0, v: new THREE.Vector3() });
    }
    this.captions = {
      preview: 'Uh-oh! A tractor is stuck on the level crossing! 🚜',
      resolve: 'Vroom! The farmer gets the tractor going again 🚜',
    };
    this.setup();
  }
  setup() {
    this.u = -this.NB / 2; // right across our line
    this.v = 0;
    this.spin = 0;
    this.done = false;
    this.crossing.stuck = false;
    this.place(0);
  }
  place(rock) {
    const c = this.crossing;
    c.roadPoint(this.u, -1.8 * c.wSign, c.roadHeight(this.u), this.tractor.position);
    face(this.tractor, c.roadDir.x, c.roadDir.z);
    this.tractor.rotation.z = rock;
    this.tractor.rotation.x = -Math.abs(rock) * 0.6;
  }
  spinWheels(dt, rate) {
    this.spin += dt * rate;
    for (const w of this.tractor.userData.wheels) w.mesh.rotation.x = this.spin / w.r;
  }
  throwMud(dt, k) {
    const back = this.tractor.localToWorld(this._a.set(0, 0.5, -1.6));
    for (const p of this.mud) {
      p.life -= dt;
      if (p.life <= 0 && Math.random() < k * dt * 20) {
        p.life = 0.6 + Math.random() * 0.4;
        p.m.position.copy(back).add(this._b.set((Math.random() - 0.5) * 1.6, 0, (Math.random() - 0.5) * 0.5));
        const f = this.crossing.roadDir;
        p.v.set(-f.x * (2 + Math.random() * 3), 3 + Math.random() * 3, -f.z * (2 + Math.random() * 3));
      }
      p.m.visible = p.life > 0;
      if (p.life > 0) {
        p.v.y -= 12 * dt;
        p.m.position.addScaledVector(p.v, dt);
      }
    }
  }
  // Stuck: the wheels spin, the tractor rocks, and mud flies.
  preview(t, dt, audio) {
    this.spinWheels(dt, 9);
    this.place(Math.sin(t * 9) * 0.025);
    this.throwMud(dt, 1);
    audio.setTractor(2);
  }
  stopping(t, dt, audio) {
    this.crossing.stuck = true;
    this.spinWheels(dt, 4);
    this.place(Math.sin(t * 6) * 0.015);
    this.throwMud(dt, 0.4);
    audio.setTractor(1.3);
  }
  resolve(t, dt, audio) {
    if (t < 2.4) {
      // One more go...
      this.spinWheels(dt, 12);
      this.place(Math.sin(t * 11) * 0.03);
      this.throwMud(dt, 1.4);
      audio.setTractor(2);
    } else {
      // ...and it's free!
      this.v = Math.min(5.5, this.v + dt * (t < 3 ? 1.2 : 2.2));
      this.u += this.v * dt;
      this.spinWheels(dt, this.v * 1.1);
      this.place(0);
      this.throwMud(dt, t < 3.4 ? 0.8 : 0);
      audio.setTractor(1.6);
      if (this.u > 9) this.crossing.stuck = false;
    }
    if (this.farmer.userData.arm) this.farmer.userData.arm.rotation.x = t > 4 ? -2.6 + Math.sin(t * 8) * 0.4 : 0;
    return t > 8.5;
  }
  after(dt, audio) {
    if (this.u > 300) return;
    this.v = Math.min(6, this.v + dt);
    this.u += this.v * dt;
    this.spinWheels(dt, this.v);
    this.place(0);
    this.throwMud(dt, 0);
    audio.setTractor(this.u < 120 ? 1 : 0);
  }
  previewShot(t) {
    return this.circle(t, this.sE, 0, 15, 4.5, this.P(this.sE, 0, 1.4));
  }
  stopShot(t) {
    // From beyond the crossing, so the tractor is in front and the train stops just short of it.
    return this.shot(this.P(this.sE + 26 - t * 0.6, -9, 2.8), this.P(this.sE - 60, 1.2, 1.6));
  }
  resolveShot(t) {
    const look = this.tractor.position.clone();
    look.y = 1.5;
    return this.shot(this.P(this.sE - 30, -19, 6.5), this.P(this.sE - 4, lerp(1, 8, smoothstep(2, 8, t)), 1.6).lerp(look, 0.35));
  }
}

// 2. Sheep wandering about on the line.
class SheepOnLine extends Scene {
  constructor(world) {
    super(world);
    this.kind = 'sheep';
    this.centre = this.sE - 32;
    this.obstacleS = this.centre - 9;
    const rand = world.rand;
    this.sheep = [];
    for (let i = 0; i < 9; i++) {
      const m = new THREE.Mesh(world.sheepGeo, mat);
      m.castShadow = true;
      this.group.add(m);
      this.sheep.push({
        m,
        s0: this.centre + (rand() - 0.5) * 16,
        l0: -1.5 + rand() * 8,
        goal: { s: this.centre - 14 + rand() * 28, lat: -24 - rand() * 22 },
        delay: 1.6 + rand() * 2.2,
        speed: 3 + rand() * 1.5,
        hop: rand() * 6,
      });
    }
    this.farmer = figure({ shirt: 0x6d4c41, legs: 0x37474f, hat: 'cap' });
    this.dog = dogMesh();
    this.group.add(this.farmer, this.dog);
    // The field fence, with a broken bit where the sheep got through.
    const fence = [];
    for (let s = this.sE - 130; s < this.sE - 9; s += 3) {
      const inGap = Math.abs(s - this.centre) < 4;
      const p = this.P(s, -9.5, 0);
      fence.push([box(0.12, 1.2, 0.12, p.x, 0.45, p.z), 0x7a5a3a]);
      if (!inGap) {
        const q = this.P(s + 3, -9.5, 0);
        const len = p.distanceTo(q);
        for (const y of [0.55, 0.95]) fence.push([box(0.06, 0.1, len, 0, 0, 0), 0x9a7a52, (g) => g.rotateY(Math.atan2(q.x - p.x, q.z - p.z)).translate((p.x + q.x) / 2, y, (p.z + q.z) / 2)]);
      }
    }
    // Broken rails lying on the ground in the gap.
    const g0 = this.P(this.centre - 2, -10.5, 0);
    fence.push([box(0.06, 0.08, 3, 0, 0, 0), 0x9a7a52, (g) => g.rotateY(0.6).translate(g0.x, 0.05, g0.z)]);
    const fenceMesh = new THREE.Mesh(build(fence), mat);
    // The fence sits on the ground: lower or raise each part to it later.
    fenceMesh.position.y = this.ground(this.centre, -9.5);
    this.group.add(fenceMesh);
    this.captions = {
      preview: 'Oh no! Sheep have got out on to the line! 🐑',
      resolve: 'The farmer and the sheepdog round up the sheep 🐕',
    };
    this.setup();
  }
  setup() {
    for (const sh of this.sheep) {
      sh.s = sh.s0;
      sh.lat = sh.l0;
      sh.phase = 0; // 0 on the line, 1 heading for the gap, 2 into the field, 3 grazing
      this.put(sh.m, sh.s, sh.lat, 0.5, Math.random() - 0.5, Math.random() - 0.5);
    }
    this.farmerPos = { s: this.centre + 6, lat: -42 };
    this.dogPos = { s: this.centre - 4, lat: -44 };
    this.put(this.farmer, this.farmerPos.s, this.farmerPos.lat, this.ground(this.farmerPos.s, this.farmerPos.lat), 0, 1);
    this.put(this.dog, this.dogPos.s, this.dogPos.lat, this.ground(this.dogPos.s, this.dogPos.lat), 0, 1);
    this.farmer.visible = this.dog.visible = false;
    this.baaTimer = 0.5;
    this.dogLeg = 0;
  }
  baa(dt, audio, rate = 1) {
    this.baaTimer -= dt * rate;
    if (this.baaTimer <= 0) {
      this.baaTimer = 0.6 + Math.random() * 1.4;
      audio.baa(0.7 + Math.random() * 0.3);
    }
  }
  // Grazing on the line, wandering about a little.
  mill(t, dt) {
    this.sheep.forEach((sh, i) => {
      const y = sh.lat < -6 ? this.ground(sh.s, sh.lat) : 0.5;
      sh.m.position.y = y + Math.max(0, Math.sin(t * 3 + i)) * 0.05;
      sh.m.rotation.y += Math.sin(t * 0.7 + i * 2) * dt * 0.5;
    });
  }
  preview(t, dt, audio) {
    this.mill(t, dt);
    this.baa(dt, audio);
  }
  stopping(t, dt, audio) {
    this.mill(t, dt);
    this.baa(dt, audio, 1.5);
  }
  walkTo(obj, pos, target, speed, dt, yOff = 0) {
    const ds = target.s - pos.s;
    const dl = target.lat - pos.lat;
    const d = Math.hypot(ds, dl);
    const step = Math.min(d, speed * dt);
    if (d > 1e-3) {
      pos.s += (ds / d) * step;
      pos.lat += (dl / d) * step;
    }
    this.put(obj, pos.s, pos.lat, this.ground(pos.s, pos.lat) + yOff, ds, dl);
    return d < 0.2;
  }
  resolve(t, dt, audio) {
    this.farmer.visible = this.dog.visible = true;
    // The farmer walks up to the fence, waving.
    this.walkTo(this.farmer, this.farmerPos, { s: this.centre + 6, lat: -13 }, 1.8, dt, Math.abs(Math.sin(t * 7)) * 0.05);
    this.farmer.userData.arm.rotation.x = -2.4 + Math.sin(t * 6) * 0.5;
    // The dog dashes round behind the sheep, then chases them through the gap.
    const dogPath = [
      { s: this.centre - 18, lat: -12 },
      { s: this.centre - 14, lat: this.NB + 4 },
      { s: this.centre + 12, lat: this.NB + 4 },
      { s: this.centre + 4, lat: 0 },
      { s: this.centre, lat: -14 },
    ];
    if (this.dogLeg < dogPath.length && this.walkTo(this.dog, this.dogPos, dogPath[this.dogLeg], 9, dt, Math.abs(Math.sin(t * 14)) * 0.12)) this.dogLeg++;
    if (Math.random() < dt * 1.5) audio.woof(0.9);
    // The sheep trot off through the gap into their field.
    const gap = { s: this.centre, lat: -9.5 };
    this.sheep.forEach((sh, i) => {
      if (t < sh.delay) {
        sh.m.position.y = 0.5;
        return;
      }
      const target = sh.lat > -9 ? { s: gap.s + (i % 3) - 1, lat: -11 } : sh.goal;
      const pos = { s: sh.s, lat: sh.lat };
      const near = this.walkTo(sh.m, pos, target, sh.lat > -9 ? sh.speed : sh.speed * 0.8, dt);
      sh.s = pos.s;
      sh.lat = pos.lat;
      const base = sh.lat > -6 ? 0.5 : this.ground(sh.s, sh.lat);
      sh.hop += dt * 12;
      sh.m.position.y = base + (near ? 0 : Math.abs(Math.sin(sh.hop)) * 0.25);
    });
    this.baa(dt, audio, 2);
    return t > 9.5;
  }
  after(dt) {
    this.farmer.userData.arm.rotation.x *= 1 - dt * 2;
  }
  previewShot(t) {
    return this.circle(t, this.centre, 2, 18, 5, this.P(this.centre, 2, 0.8));
  }
  stopShot(t) {
    return this.shot(this.P(this.centre + 14 - t * 0.5, -7.5, 2.2), this.P(this.centre - 80, 0.5, 2.0));
  }
  resolveShot() {
    return this.shot(this.P(this.centre - 26, this.NB + 20, 7.5), this.P(this.centre + 2, -12, 0.8));
  }
}

// 3. A tree blown down across the line, pulled clear by a tractor.
class FallenTree extends Scene {
  constructor(world) {
    super(world);
    this.kind = 'tree';
    this.at = this.sE - 48;
    this.obstacleS = this.at - 6; // the branches reach a little way up the line
    // The tree, built lying along +x (across the railway), roots at x = 0.
    const tree = new THREE.Mesh(
      build([
        [new THREE.CylinderGeometry(0.35, 0.5, 26, 9), 0x6e4b2e, (g) => g.rotateZ(Math.PI / 2).translate(13, 0, 0)],
        [new THREE.CylinderGeometry(2.4, 2.4, 0.5, 10), 0x5a4030, (g) => g.rotateZ(Math.PI / 2).translate(-0.2, 0.4, 0)],
        [new THREE.CylinderGeometry(0.12, 0.2, 7, 6), 0x6e4b2e, (g) => g.rotateZ(Math.PI / 2).rotateY(0.6).translate(19, 0.4, 2.3)],
        [new THREE.CylinderGeometry(0.12, 0.2, 7, 6), 0x6e4b2e, (g) => g.rotateZ(Math.PI / 2).rotateY(-0.7).translate(18, 0.3, -2.4)],
        [new THREE.IcosahedronGeometry(3.4, 0), 0x3f8f2f, (g) => g.translate(24, 1.6, 0)],
        [new THREE.IcosahedronGeometry(2.8, 0), 0x4a9a35, (g) => g.translate(20.5, 1.4, 2.8)],
        [new THREE.IcosahedronGeometry(2.8, 0), 0x3a8429, (g) => g.translate(20, 1.2, -3.0)],
        [new THREE.IcosahedronGeometry(2.4, 0), 0x4f9f3a, (g) => g.translate(27, 1.0, 1.4)],
        [new THREE.IcosahedronGeometry(2.2, 0), 0x46953a, (g) => g.translate(16.5, 1.6, 0.8)],
      ]),
      mat,
    );
    tree.castShadow = true;
    this.tree = tree;
    this.group.add(tree);
    // The hole in the ground where it came up.
    this.hole = new THREE.Mesh(new THREE.CircleGeometry(2.4, 12).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x4a3222 }));
    this.group.add(this.hole);
    this.tractor = makeTractor(0xe0a400);
    this.group.add(this.tractor);
    this.workers = [0, 1].map(() => {
      const w = figure({ shirt: 0xff7a00, vest: 0xffa21a, legs: 0x263238, hat: 'helmet', boots: 0x222222 });
      this.group.add(w);
      return w;
    });
    this.chain = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1, 5).translate(0, 0.5, 0).rotateX(Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x777777 }));
    this.group.add(this.chain);
    this.captions = {
      preview: 'Look out! A tree has blown down across the line! 🌳',
      resolve: 'The workers pull the tree off the line 🌳',
    };
    this.setup();
  }
  setup() {
    this.pull = 0; // how far the tree has been dragged
    this.placeTree();
    this.P(this.at, -17.5, this.ground(this.at, -17.5) + 0.03, this.hole.position);
    this.tractorLat = -50;
    this.placeTractor(0);
    this.workers.forEach((w, i) => {
      w.userData.pos = { s: this.at - 8 + i * 15, lat: -26 - i * 3 };
      this.put(w, w.userData.pos.s, w.userData.pos.lat, this.ground(w.userData.pos.s, w.userData.pos.lat), 0, 1);
      w.visible = false;
    });
    this.tractor.visible = false;
    this.chain.visible = false;
  }
  placeTree() {
    const lat0 = -16 - this.pull;
    const mid = lat0 + 13;
    const y = lerp(0.75, this.ground(this.at, mid) + 0.5, smoothstep(0, 10, this.pull));
    this.P(this.at, lat0, y, this.tree.position);
    const f = this.world.frame(this.at);
    // Local +x points to the right across the line; a little twist as it's dragged.
    this.tree.rotation.set(0, Math.atan2(-f.r.z, f.r.x) + this.pull * 0.012, 0.05);
  }
  placeTractor(spin) {
    const s = this.at - 1;
    // Facing away from the line, so it can pull.
    this.put(this.tractor, s, this.tractorLat, this.ground(s, this.tractorLat), 0, -1);
    for (const w of this.tractor.userData.wheels) w.mesh.rotation.x = spin / w.r;
  }
  sway(t) {
    // Leaves rustling in the wind.
    this.tree.rotation.z = 0.05 + Math.sin(t * 3) * 0.01;
  }
  preview(t) {
    this.sway(t);
  }
  stopping(t) {
    this.sway(t);
  }
  resolve(t, dt, audio) {
    this.tractor.visible = true;
    for (const w of this.workers) w.visible = true;
    let spin = this.tractor.userData.spin || 0;
    if (t < 2.6) {
      // Back the tractor up close to the tree, while the workers walk over.
      const before = this.tractorLat;
      this.tractorLat = Math.min(-27, this.tractorLat + 9.5 * dt);
      spin -= (this.tractorLat - before) * 1.0;
      audio.setTractor(1.3);
    } else if (t < 3.6) {
      audio.setTractor(1);
    } else if (t < 9) {
      // Pull!
      const k = smoothstep(3.6, 9, t);
      const before = this.pull;
      this.pull = 22 * k;
      this.tractorLat = -27 - this.pull;
      spin += (this.pull - before) * 1.0;
      audio.setTractor(2);
    } else audio.setTractor(0.8);
    this.tractor.userData.spin = spin;
    this.placeTractor(spin);
    this.placeTree();
    this.sway(t);
    // Workers: walk to the trunk, hook on the chain, step back and wave.
    this.workers.forEach((w, i) => {
      const p = w.userData.pos;
      const spot = t < 3.6 ? { s: this.at - 2 + i * 4, lat: -12 - this.pull } : { s: this.at - 10 + i * 20, lat: -20 - this.pull * 0.6 };
      this.walkTo(w, p, spot, 2.6, dt);
      w.userData.arm.rotation.x = t > 9 ? -2.6 + Math.sin(t * 7 + i) * 0.4 : t > 2.4 && t < 3.6 ? -1.2 : 0;
    });
    // The chain from the tractor to the tree.
    this.chain.visible = t > 2.9;
    if (this.chain.visible) {
      const a = this.tractor.localToWorld(this._a.set(0, 0.9, -1.9));
      const b = this.P(this.at, -9 - this.pull, this.tree.position.y + 0.2, this._b);
      this.chain.position.copy(a);
      this.chain.lookAt(b);
      this.chain.scale.set(1, 1, a.distanceTo(b));
    }
    return t > 10.5;
  }
  walkTo(obj, pos, target, speed, dt) {
    const ds = target.s - pos.s;
    const dl = target.lat - pos.lat;
    const d = Math.hypot(ds, dl);
    const step = Math.min(d, speed * dt);
    if (d > 1e-3) {
      pos.s += (ds / d) * step;
      pos.lat += (dl / d) * step;
    }
    const bob = d > 0.2 ? Math.abs(Math.sin(pos.s * 3 + pos.lat * 3)) * 0.06 : 0;
    this.put(obj, pos.s, pos.lat, this.ground(pos.s, pos.lat) + bob, d > 0.2 ? ds : -1, d > 0.2 ? dl : 0.2);
  }
  after(dt) {
    for (const w of this.workers) w.userData.arm.rotation.x *= 1 - dt * 2;
  }
  previewShot(t) {
    return this.circle(t, this.at, -1, 30, 10, this.P(this.at, -1, 1.2));
  }
  stopShot(t) {
    // Up high behind the tree, looking over it at the train.
    return this.shot(this.P(this.at + 17 - t * 0.5, -8, 6), this.P(this.at - 60, 0.5, 0.5));
  }
  resolveShot() {
    return this.shot(this.P(this.at - 44, this.NB + 24, 9), this.P(this.at, -16, 1.5));
  }
}

export const SCENARIOS = ['tractor', 'sheep', 'tree'];

export function makeScenarios(world) {
  return { tractor: new TractorStuck(world), sheep: new SheepOnLine(world), tree: new FallenTree(world) };
}
