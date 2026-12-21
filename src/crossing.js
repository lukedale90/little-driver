import * as THREE from 'three';
import { build, box, cyl, sphere, vcMat, canvasTexture, clamp, damp, smoothstep } from './util.js';

const SOUND_SPEED = 343; // m/s, for the change in pitch as the train goes past

const CAR_COLOURS = [0xe74c3c, 0x3498db, 0xf1c40f, 0x2ecc71, 0xffffff, 0xff8c1a];

// A level crossing: barriers come down, lights flash and the bell rings when a train is near.
// opts (for the London mission): road = {a, b, inSign}; lat = where across the railway the
// middle of the crossing is; half = how much wider than one track it is (each side).
export class Crossing {
  constructor(world, s, opts = {}) {
    this.world = world;
    this.track = world.track;
    this.s = s;
    const road = opts.road || world.road;
    this.half = opts.half || 0;
    this.otherNear = false; // another train (not the one being driven) is close
    this.stuck = false; // something is stuck on the crossing: barriers stay up, cars wait
    this.active = false;
    this.angle = Math.PI / 2; // barrier arm angle; 0 = down across the road
    this.flash = 0;
    this.bellTimer = 0;
    this.holdTimer = 0;
    this.lastHeard = null; // how far away the listener was last frame
    this.closing = 0; // how fast the listener is coming towards the bell (m/s)

    const t = this.track;
    const f = t.at(s);
    this.origin = t.point(s, opts.lat || 0, 0);
    this.bellPos = this.origin.clone().setY(3.4);
    this.roadDir = f.r.clone().multiplyScalar(road.inSign); // +u heads into the loop
    this.alongTrack = f.t.clone();
    this.uMin = -road.a.distanceTo(this.origin);
    this.uMax = road.b.distanceTo(this.origin) - 4;

    this.buildRoad();
    this.buildBarriers();
    this.buildCars();
  }

  // World position from road coordinates: u along the road, w across it.
  roadPoint(u, w, y, out = new THREE.Vector3()) {
    return out.copy(this.origin).addScaledVector(this.roadDir, u).addScaledVector(this.alongTrack, w).setY(y);
  }

  roadHeight(u) {
    const a = Math.abs(u) - this.half;
    if (a < 2.8) return 0.53;
    if (a < 6) return 0.53 * (1 - (a - 2.8) / 3.2) + 0.03 * ((a - 2.8) / 3.2);
    return 0.03;
  }

  buildRoad() {
    const h = this.half;
    const us = [this.uMin, -6 - h, -2.8 - h, 2.8 + h, 6 + h, this.uMax + 4];
    const pos = [];
    const idx = [];
    us.forEach((u, i) => {
      const y = this.roadHeight(u);
      const a = this.roadPoint(u, -3.5, y);
      const b = this.roadPoint(u, 3.5, y);
      pos.push(a.x, a.y, a.z, b.x, b.y, b.z);
      if (i > 0) {
        const o = (i - 1) * 2;
        idx.push(o, o + 1, o + 3, o, o + 3, o + 2);
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const road = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0x4a4d52, side: THREE.DoubleSide }));
    road.receiveShadow = true;
    this.world.scene.add(road);

    // Dashed centre line.
    const dashes = [];
    for (let u = this.uMin + 2; u < this.uMax; u += 6) {
      if (Math.abs(u) < 8 + this.half) continue;
      dashes.push(u);
    }
    const dashMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.18, 0.02, 2.6), new THREE.MeshBasicMaterial({ color: 0xf5f5f5 }), dashes.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), this.roadDir);
    dashes.forEach((u, i) => {
      m.compose(this.roadPoint(u, 0, 0.05), q, new THREE.Vector3(1, 1, 1));
      dashMesh.setMatrixAt(i, m);
    });
    dashMesh.computeBoundingSphere();
    this.world.scene.add(dashMesh);
  }

  buildBarriers() {
    const scene = this.world.scene;
    this.group = new THREE.Group();
    this.group.position.copy(this.origin);
    // Local frame: x = along road (u), z = along track (w).
    const basis = new THREE.Matrix4().makeBasis(this.roadDir, new THREE.Vector3(0, 1, 0), this.roadDir.clone().cross(new THREE.Vector3(0, 1, 0)));
    this.group.quaternion.setFromRotationMatrix(basis);
    // Make sure local z really matches the track direction (sign), for placing things on the correct side.
    this.wSign = Math.sign(new THREE.Vector3(0, 0, 1).applyQuaternion(this.group.quaternion).dot(this.alongTrack)) || 1;
    scene.add(this.group);

    const stripe = canvasTexture(256, 32, (ctx, w, h) => {
      for (let i = 0; i < 8; i++) {
        ctx.fillStyle = i % 2 ? '#ffffff' : '#e02020';
        ctx.fillRect((i * w) / 8, 0, w / 8, h);
      }
    });
    const armMat = new THREE.MeshLambertMaterial({ map: stripe });
    const postMat = new THREE.MeshLambertMaterial({ color: 0xeeeeee });
    const darkMat = new THREE.MeshLambertMaterial({ color: 0x222222 });
    this.lampMats = [new THREE.MeshBasicMaterial({ color: 0x441111 }), new THREE.MeshBasicMaterial({ color: 0x441111 })];
    this.arms = [];
    // One barrier on each side of the railway, each closing its half of the road.
    for (const side of [-1, 1]) {
      const u = side * (5.4 + this.half);
      const w = side * 3.9 * this.wSign;
      const post = new THREE.Mesh(box(0.4, 1.3, 0.4, u, 0.65, w), postMat);
      this.group.add(post);
      const pivot = new THREE.Group();
      pivot.position.set(u, 1.15, w);
      const armLen = 7.2;
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, armLen).translate(0, 0, (-side * this.wSign * armLen) / 2), armMat);
      pivot.add(arm);
      this.group.add(pivot);
      this.arms.push({ pivot, side });

      // Flashing lights on a post facing the road traffic.
      const lp = new THREE.Group();
      lp.position.set(side * (6.6 + this.half), 0, -side * 4.3 * this.wSign);
      lp.add(new THREE.Mesh(cyl(0.09, 0.09, 3.7, 8, 0, 1.85, 0), postMat));
      lp.add(new THREE.Mesh(box(1.4, 0.5, 0.12, 0, 2.6, 0), darkMat));
      for (let k = 0; k < 2; k++) {
        const lamp = new THREE.Mesh(sphere(0.2, (k - 0.5) * 0.9, 2.6, 0, 10, 8), this.lampMats[k]);
        lamp.scale.z = 0.5;
        lp.add(lamp);
      }
      // Crossing sign (white X) on the front of the post, facing the cars coming towards it.
      // Each bar is turned about its own middle before being lifted up the post, so they cross.
      const xz = side * 0.12;
      const xs = new THREE.Mesh(
        build([
          [box(1.4, 0.22, 0.06, 0, 0, 0), 0xffffff, (g) => g.rotateZ(0.6).translate(0, 3.35, xz)],
          [box(1.4, 0.22, 0.06, 0, 0, 0), 0xffffff, (g) => g.rotateZ(-0.6).translate(0, 3.35, xz + side * 0.01)],
        ]),
        vcMat(),
      );
      lp.add(xs);
      lp.rotation.y = Math.PI / 2;
      this.group.add(lp);
    }
  }

  buildCars() {
    const rand = this.world.rand;
    this.cars = [];
    const scene = this.world.scene;
    for (let i = 0; i < 5; i++) {
      const color = CAR_COLOURS[i % CAR_COLOURS.length];
      const geo = build([
        [box(1.8, 0.8, 4.0, 0, 0.75, 0), color],
        [box(1.6, 0.7, 2.2, 0, 1.5, -0.2), color],
        [box(1.62, 0.5, 2.0, 0, 1.52, -0.2), 0x2c3e50],
        ...[-1, 1].flatMap((sx) => [-1, 1].map((sz) => [new THREE.CylinderGeometry(0.36, 0.36, 0.3, 10), 0x111111, (g) => g.rotateZ(Math.PI / 2).translate(sx * 0.85, 0.36, sz * 1.3)])),
        [box(0.4, 0.2, 0.05, -0.6, 0.85, 2.0), 0xfff6c2],
        [box(0.4, 0.2, 0.05, 0.6, 0.85, 2.0), 0xfff6c2],
      ]);
      const mesh = new THREE.Mesh(geo, vcMat({ flatShading: true }));
      mesh.castShadow = true;
      scene.add(mesh);
      const dir = i % 2 ? 1 : -1;
      this.cars.push({ mesh, dir, u: this.uMin + rand() * (this.uMax - this.uMin), speed: 8 + rand() * 4 });
    }
  }

  update(dt, time, train, game) {
    const t = this.track;
    const rel = (x) => t.delta(x, this.s);
    // Active while any part of the train is close to the crossing.
    const dir = train.mainDir;
    const ahead = rel(train.front) * dir; // + = crossing is ahead of the front
    const behind = rel(train.rear) * dir;
    const near = (ahead > -5 && ahead < 230) || (behind < 5 && behind > -120) || (ahead < 0 && behind > 0) || this.otherNear;
    if (near) this.holdTimer = 2.5;
    else this.holdTimer -= dt;
    const wasActive = this.active;
    this.active = this.holdTimer > 0;

    // Where the listener (the camera) is compared with the bell on the post.
    const d = game.cameraPos.distanceTo(this.bellPos);
    if (this.lastHeard !== null && dt > 0 && Math.abs(this.lastHeard - d) < 5) {
      this.closing = damp(this.closing, clamp((this.lastHeard - d) / dt, -45, 45), 6, dt);
    } else this.closing = 0; // the camera jumped (changed view)
    this.lastHeard = d;
    this.heardFrom = d;

    const target = this.active && !this.stuck ? 0 : Math.PI / 2;
    const rate = 1.1 * dt;
    if (this.active && this.angle > target) this.angle = Math.max(target, this.angle - rate);
    if (!this.active && this.angle < target) this.angle = Math.min(target, this.angle + rate);
    for (const a of this.arms) a.pivot.rotation.x = a.side * this.wSign * this.angle;

    // Lights and bell.
    if (this.active) {
      this.flash += dt;
      const on = Math.floor(this.flash * 2.6) % 2;
      this.lampMats[0].color.set(on ? 0xff2020 : 0x441111);
      this.lampMats[1].color.set(on ? 0x441111 : 0xff2020);
      this.bellTimer -= dt;
      if (this.bellTimer <= 0) {
        this.bellTimer = 0.42;
        // Quiet far away, loudest right beside the crossing, and quiet again once past.
        const d = this.heardFrom;
        const vol = (1 / (1 + (d / 32) ** 2)) * (1 - smoothstep(140, 220, d));
        // Doppler: a little higher while coming towards it, lower going away.
        game.audio.crossingDing(vol, (SOUND_SPEED + this.closing) / SOUND_SPEED);
      }
    } else {
      this.lampMats[0].color.set(0x441111);
      this.lampMats[1].color.set(0x441111);
      this.flash = 0;
    }
    if (this.active && !wasActive) this.bellTimer = 0;

    // Cars wait at the barriers.
    const closed = this.active || this.stuck || this.angle < Math.PI / 2 - 0.05;
    for (const car of [...this.cars]) {
      const stopLine = -car.dir * (9.5 + this.half);
      let v = car.speed;
      const before = car.dir > 0 ? car.u < stopLine : car.u > stopLine;
      if (closed && before) {
        const dist = Math.abs(stopLine - car.u);
        v = Math.min(v, Math.max(0, dist - 0.5) * 1.5);
      }
      // Don't drive into the car in front.
      for (const o of this.cars) {
        if (o === car || o.dir !== car.dir) continue;
        const gap = (o.u - car.u) * car.dir;
        if (gap > 0 && gap < 7) v = Math.min(v, Math.max(0, gap - 5.5) * 2);
      }
      // Something on the crossing itself (the stuck tractor) drives at its own speed.
      if (car.own) v = car.speed;
      car.u += v * car.dir * dt;
      if (car.once && (car.u > this.uMax || car.u < this.uMin)) {
        // Off to the farm: gone for good.
        car.mesh.visible = false;
        this.cars = this.cars.filter((c) => c !== car);
        continue;
      }
      if (car.u > this.uMax) car.u = this.uMin;
      if (car.u < this.uMin) car.u = this.uMax;
      const w = (car.dir > 0 ? -1.8 : 1.8) * this.wSign;
      const p = this.roadPoint(car.u, w, this.roadHeight(car.u));
      car.mesh.position.copy(p);
      const d = this.roadDir.clone().multiplyScalar(car.dir);
      car.mesh.rotation.y = Math.atan2(d.x, d.z);
    }
  }
}
