import * as THREE from 'three';
import { CONFIG } from './config.js';
import { clamp, canvasTexture } from './util.js';

const CAR_LEN = 19;
const CAR_PITCH = 20; // centre-to-centre spacing
const NOSE = 9.95; // front car: centre to tip of the nose
const BOGIE = 6.5;
const BOTTOM = 1.3;
const TOP = 4.2;

export const TRAIN_LENGTH = NOSE + CAR_PITCH * 2 + CAR_LEN / 2;

// What every train shares: where it is on the track, how fast it goes, and its doors.
export class TrainBase {
  constructor(scene, track) {
    this.scene = scene;
    this.track = track;
    this.s = 0; // position of the front of the train
    this.v = 0; // m/s, + = forwards
    this.odometer = 0; // total distance, always counting up
    this.travel = 0; // signed distance, for turning the wheels
    this.doorOpen = 0; // 0..1 animation
    this.doorTarget = 0;
    this.doorSide = 1;
    this.topSpeedKmh = CONFIG.topSpeedKmh;
    this.pull = 1.4; // acceleration at full power, m/s²
    this.viewCar = 1; // which car the outside camera circles
  }

  get front() {
    return this.s;
  }
  get rear() {
    return this.s - this.length;
  }
  get speed() {
    return Math.abs(this.v);
  }

  setDoors(open, side) {
    this.doorTarget = open ? 1 : 0;
    if (open) this.doorSide = side;
  }

  // Add or remove the whole train (and its lights) from the scene.
  setActive(on) {
    for (const car of this.cars) {
      if (on) this.scene.add(car.group);
      else this.scene.remove(car.group);
    }
  }

  // Simple, forgiving physics: power pushes, brakes slow, a little drag. No derailing!
  physics(dt, power, brake, dir, tractionAllowed) {
    const vmax = this.topSpeedKmh / 3.6;
    const vmaxRev = 8;
    let a = 0;
    if (power > 0 && tractionAllowed) {
      const vm = dir > 0 ? vmax : vmaxRev;
      const along = this.v * dir;
      const fade = along < 0 ? 1 : clamp(1 - along / vm, 0, 1);
      a += dir * power * this.pull * Math.sqrt(fade);
    }
    this.v += a * dt;
    const decel = (0.035 + 0.00022 * this.v * this.v + brake * 2.4) * dt;
    if (Math.abs(this.v) <= decel && a === 0) this.v = 0;
    else if (this.v !== 0) this.v -= Math.sign(this.v) * Math.min(Math.abs(this.v), decel);

    const ds = this.v * dt;
    this.s = this.track.wrap(this.s + ds);
    this.odometer += Math.abs(ds);
    this.travel += ds;
    this.doorOpen = clamp(this.doorOpen + (this.doorTarget ? dt : -dt) * 1.4, 0, 1);
  }

  update(dt, power, brake, dir, tractionAllowed) {
    this.physics(dt, power, brake, dir, tractionAllowed);
    this.place();
  }
}

export class Train extends TrainBase {
  constructor(scene, track, accent) {
    super(scene, track);

    this.mats = {
      white: new THREE.MeshPhongMaterial({ color: 0xf4f4f2, shininess: 40 }),
      accent: new THREE.MeshPhongMaterial({ color: accent, shininess: 50 }),
      glass: new THREE.MeshPhongMaterial({ color: 0x1b2633, shininess: 120, specular: 0x88aacc }),
      yellow: new THREE.MeshPhongMaterial({ color: 0xf7d117, shininess: 40 }),
      dark: new THREE.MeshLambertMaterial({ color: 0x30363c }),
      black: new THREE.MeshLambertMaterial({ color: 0x15181b }),
      roof: new THREE.MeshLambertMaterial({ color: 0x9aa3ab }),
      head: new THREE.MeshBasicMaterial({ color: 0xa0a0a0 }),
      tail: new THREE.MeshBasicMaterial({ color: 0x661111 }),
    };

    this.cars = [];
    for (let i = 0; i < 3; i++) {
      const car = this.buildCar(i);
      scene.add(car.group);
      this.cars.push(car);
    }

    // Headlight beam.
    this.headlight = new THREE.SpotLight(0xfff3d6, 0, 190, 0.5, 0.6, 1.1);
    this.headlight.position.set(0, 2.2, 10.4);
    this.headlight.target.position.set(0, 0.2, 60);
    this.cars[0].group.add(this.headlight, this.headlight.target);
  }

  setAccent(hex) {
    this.mats.accent.color.set(hex);
    this.drawNameplate(hex);
  }

  drawNameplate(hex) {
    const name = CONFIG.driverName ? `${CONFIG.driverName}'s Express` : `${CONFIG.title} Express`;
    const colour = '#' + new THREE.Color(hex).getHexString();
    if (!this.plateTex) {
      this.plateTex = canvasTexture(512, 80, () => {});
    }
    const ctx = this.plateTex.image.getContext('2d');
    ctx.fillStyle = colour;
    ctx.fillRect(0, 0, 512, 80);
    ctx.strokeStyle = '#f5d76e';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, 504, 72);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 44px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, 256, 42);
    this.plateTex.needsUpdate = true;
  }

  buildCar(index) {
    const m = this.mats;
    const group = new THREE.Group();
    const body = new THREE.Group(); // the parts we hide when sitting in the cab
    group.add(body);
    const front = index === 0;
    const last = index === 2;
    const add = (geo, mat, parent = body, shadow = true) => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = shadow;
      parent.add(mesh);
      return mesh;
    };
    const extrude = (pts, width, bevel = 0.08) => {
      const shape = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
      const g = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 6 });
      g.rotateY(-Math.PI / 2);
      g.translate(width / 2, 0, 0);
      return g;
    };

    if (front) {
      add(
        extrude(
          [
            [-9.5, BOTTOM],
            [9.75, BOTTOM],
            [9.95, 1.6],
            [9.95, 2.6],
            [9.75, 2.85],
            [8.95, 3.95],
            [8.6, 4.15],
            [8.2, TOP],
            [-9.5, TOP],
          ],
          2.8,
        ),
        m.white,
      );
      add(
        extrude(
          [
            [-9.5, BOTTOM],
            [9.75, BOTTOM],
            [9.95, 1.6],
            [9.95, 2.5],
            [-9.5, 2.5],
          ],
          2.84,
        ),
        m.accent,
      );
      // Windscreen on the sloping nose.
      const slope = Math.atan2(9.75 - 8.95, 3.95 - 2.85);
      const ws = add(new THREE.PlaneGeometry(2.5, 1.3), m.glass, body, false);
      ws.position.set(0, (2.85 + 3.95) / 2 + 0.03, (9.75 + 8.95) / 2 + 0.1);
      ws.rotation.x = -slope;
      // Yellow warning panel and lights.
      const panel = add(new THREE.PlaneGeometry(2.7, 1.0), m.yellow, body, false);
      panel.position.set(0, 2.05, 10.05);
      for (const x of [-0.85, 0.85]) {
        const hl = add(new THREE.CircleGeometry(0.17, 16), m.head, group, false);
        hl.position.set(x, 2.0, 10.07);
        const tl = add(new THREE.CircleGeometry(0.09, 12), m.tail, group, false);
        tl.position.set(x * 1.35, 2.0, 10.07);
      }
      add(new THREE.BoxGeometry(1.8, 0.35, 0.5), m.black).position.set(0, 1.25, 9.9);
    } else {
      add(
        extrude(
          [
            [-9.5, BOTTOM],
            [9.5, BOTTOM],
            [9.5, TOP],
            [-9.5, TOP],
          ],
          2.8,
        ),
        m.white,
      );
      add(
        extrude(
          [
            [-9.5, BOTTOM],
            [9.5, BOTTOM],
            [9.5, 2.5],
            [-9.5, 2.5],
          ],
          2.84,
        ),
        m.accent,
      );
      // Gangway to the car in front.
      add(new THREE.BoxGeometry(1.9, 2.6, 0.8), m.black).position.set(0, 2.7, 9.8);
    }
    if (last) {
      for (const x of [-0.85, 0.85]) {
        const tl = add(new THREE.CircleGeometry(0.14, 12), m.tail, group, false);
        tl.position.set(x, 2.0, -9.6);
        tl.rotation.y = Math.PI;
      }
    }

    // Roof, underframe, bogies and wheels.
    add(new THREE.BoxGeometry(2.4, 0.12, front ? 17 : 18.4), m.roof).position.set(0, TOP + 0.1, front ? -0.9 : 0);
    add(new THREE.BoxGeometry(2.5, 0.35, 16), m.dark).position.set(0, BOTTOM - 0.1, 0);
    const wheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.14, 14).rotateZ(Math.PI / 2);
    for (const bz of [-BOGIE, BOGIE]) {
      add(new THREE.BoxGeometry(2.2, 0.4, 3.2), m.dark).position.set(0, 0.95, bz);
      for (const wx of [-0.72, 0.72]) for (const wz of [-1.05, 1.05]) add(wheelGeo, m.black).position.set(wx, 0.97, bz + wz);
    }

    // Windows and doors along both sides.
    const doorsZ = front ? [-6, 2.5] : [-5.5, 5.5];
    const doors = { 1: [], [-1]: [] };
    for (const side of [1, -1]) {
      const x = -side * 1.5; // +X is the train's left, so the right side (+1) is at -X
      const band = add(new THREE.BoxGeometry(0.04, 0.85, front ? 15.6 : 18), m.glass, body, false);
      band.position.set(x, 3.12, front ? -1.2 : 0);
      if (front) add(new THREE.BoxGeometry(0.04, 0.9, 1.3), m.glass, body, false).position.set(x, 3.15, 7.9);
      for (const dz of doorsZ) {
        const door = new THREE.Group();
        door.position.set(x - side * 0.025, 0, dz);
        add(new THREE.BoxGeometry(0.05, 2.2, 1.35), m.accent, door, false).position.y = 2.55;
        add(new THREE.BoxGeometry(0.06, 0.8, 0.8), m.glass, door, false).position.y = 3.05;
        body.add(door);
        doors[side].push({ group: door, z: dz });
      }
    }
    if (front) {
      const plate = add(new THREE.PlaneGeometry(3.4, 0.53), new THREE.MeshBasicMaterial({ map: null }), body, false);
      this.plateMeshes = [plate];
      plate.position.set(1.53, 2.0, -2.2);
      plate.rotation.y = Math.PI / 2;
      const plate2 = plate.clone();
      plate2.position.x = -1.53;
      plate2.rotation.y = -Math.PI / 2;
      body.add(plate2);
      this.plateMeshes.push(plate2);
      this.drawNameplate(m.accent.color.getHex());
      for (const p of this.plateMeshes) p.material.map = this.plateTex;
    }
    return { group, body, doors, index };
  }

  get length() {
    return TRAIN_LENGTH;
  }

  carCentre(i) {
    return this.s - NOSE - i * CAR_PITCH;
  }

  doorPositions() {
    const out = [];
    this.cars.forEach((car, i) => {
      for (const d of car.doors[1]) out.push(this.carCentre(i) + d.z);
    });
    return out;
  }

  setHeadlights(on, night) {
    this.mats.head.color.set(on ? 0xfffbe6 : 0x9a9a9a);
    this.headlight.intensity = on ? 40 + night * 260 : 0;
  }

  setTailLights(on) {
    this.mats.tail.color.set(on ? 0xff2020 : 0x661111);
  }

  place() {
    const t = this.track;
    const pf = new THREE.Vector3();
    const pr = new THREE.Vector3();
    const dir = new THREE.Vector3();
    const left = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const basis = new THREE.Matrix4();
    this.cars.forEach((car, i) => {
      const c = this.carCentre(i);
      t.point(c + BOGIE, 0, 0, pf);
      t.point(c - BOGIE, 0, 0, pr);
      dir.subVectors(pf, pr).normalize();
      left.set(dir.z, 0, -dir.x);
      car.group.position.addVectors(pf, pr).multiplyScalar(0.5);
      basis.makeBasis(left, up, dir);
      car.group.quaternion.setFromRotationMatrix(basis);
      for (const side of [1, -1]) {
        const open = side === this.doorSide ? this.doorOpen : 0;
        for (const d of car.doors[side]) d.group.position.z = d.z + open * 0.8;
      }
    });
  }
}
