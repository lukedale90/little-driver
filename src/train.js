import * as THREE from 'three';
import { CONFIG } from './config.js';
import { clamp, canvasTexture } from './util.js';
import { Route } from './network.js';

const CAR_LEN = 19;
const CAR_PITCH = 20; // centre-to-centre spacing
const NOSE = 9.95; // front car: centre to tip of the nose
const BOGIE = 6.5;
const BOTTOM = 1.3;
const TOP = 4.2;

export const TRAIN_LENGTH = NOSE + CAR_PITCH * 2 + CAR_LEN / 2;

const YARD_KMH = 25; // speed limit off the main line

// What every train shares: where it is on the track, how fast it goes, and its doors.
//
// The cars stand on a Route (a stretch of track from end A to end B, see network.js).
// Normally the whole train is one "consist". In the yard the engine can be unhooked,
// and then the coaches are left standing on their own route while the engine drives about.
export class TrainBase {
  constructor(scene, track) {
    this.scene = scene;
    this.track = track;
    this.v = 0; // m/s, + = the way the engine faces
    this.odometer = 0; // total distance, always counting up
    this.travel = 0; // signed distance, for turning the wheels
    this.doorOpen = 0; // 0..1 animation
    this.doorTarget = 0;
    this.doorSide = 1;
    this.topSpeedKmh = CONFIG.topSpeedKmh;
    this.pull = 1.4; // acceleration at full power, m/s²
    this.viewCar = 1; // which car the outside camera circles
    this.engineCars = 1; // how many cars stay with the engine when the coaches are unhooked
    this.gap = 1.0;
    this.bump = 0; // speed of the last knock against buffers or coaches (read and cleared by the game)
    this.scriptV = null; // when set, the train moves at exactly this speed (cut scenes)
  }

  // Which track network the train runs on (the little loop's, or the London mission's).
  setNetwork(net, track = this.track) {
    this.net = net;
    this.track = track;
  }

  // Put the whole train back together on the main line, its front at s,
  // facing the usual way round (dir = 1) or turned round (dir = -1).
  reset(s, dir = 1) {
    let cars, r;
    if (dir > 0) {
      cars = [...this.cars].reverse().map((car) => ({ car, o: 1 }));
      r = Route.on(this.net, this.track, s - this.length, s);
    } else {
      cars = this.cars.map((car) => ({ car, o: -1 }));
      r = Route.on(this.net, this.track, s, s + this.length);
    }
    this.engine = { route: r, cars };
    this.rake = null;
    this.v = 0;
    for (const car of this.cars) car.travel = car.travel || 0;
    this.place();
  }

  // Start with the engine and the coaches apart. Each route runs from the back to the front.
  resetApart(engineRoute, rakeRoute) {
    const n = this.engineCars;
    this.engine = { route: engineRoute, cars: this.cars.slice(0, n).reverse().map((car) => ({ car, o: 1 })) };
    this.rake = { route: rakeRoute, cars: this.cars.slice(n).reverse().map((car) => ({ car, o: 1 })) };
    this.v = 0;
    for (const car of this.cars) car.travel = car.travel || 0;
    this.place();
  }

  get coupled() {
    return !this.rake;
  }

  // The loco's entry in its consist.
  get lead() {
    return this.engine.cars.find((c) => c.car === this.cars[0]);
  }

  // Ends of the engine consist, as {path, s, dir}: front = the end the engine faces.
  frontEnd() {
    return this.lead.o > 0 ? this.engine.route.endB() : this.engine.route.endA();
  }
  rearEnd() {
    return this.lead.o > 0 ? this.engine.route.endA() : this.engine.route.endB();
  }

  // Rough positions on the main loop, for stations, the crossing and the tunnel.
  get front() {
    const e = this.frontEnd();
    return this.track.wrap(e.path.mainS(e.s));
  }
  get rear() {
    const e = this.rearEnd();
    return this.track.wrap(e.path.mainS(e.s));
  }
  // +1 if the engine faces the usual way round the main line, -1 if it has been turned.
  get mainDir() {
    const e = this.frontEnd();
    if (e.path === this.track) return e.dir;
    return this._mainDir || 1;
  }
  // Is the whole engine (and train, if coupled) on the main line?
  get onMain() {
    return this.engine.route.onlyOn(this.track);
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

  carLen(car) {
    return car.spec.front + car.spec.back;
  }

  consistLength(cars) {
    let L = 0;
    for (const c of cars) L += this.carLen(c.car);
    return L + this.gap * (cars.length - 1);
  }

  // Where each car's middle is, measured from end A of its consist's route.
  forEachCar(fn) {
    for (const con of [this.engine, this.rake]) {
      if (!con) continue;
      let u = 0;
      for (const c of con.cars) {
        const sp = c.car.spec;
        fn(c, u + (c.o > 0 ? sp.back : sp.front), con);
        u += this.carLen(c.car) + this.gap;
      }
    }
  }

  // Simple, forgiving physics: power pushes, brakes slow, a little drag. No derailing!
  physics(dt, power, brake, dir, tractionAllowed) {
    if (this.scriptV !== null) {
      this.v = this.scriptV;
      const ds = this.moveEngine(this.v * dt);
      this.odometer += Math.abs(ds);
      this.travel += ds;
      return;
    }
    const yard = !this.onMain;
    const vmax = (yard ? YARD_KMH : this.topSpeedKmh) / 3.6;
    const vmaxRev = Math.min(8, vmax);
    let a = 0;
    if (power > 0 && tractionAllowed) {
      const vm = dir > 0 ? vmax : vmaxRev;
      const along = this.v * dir;
      const fade = along < 0 ? 1 : clamp(1 - along / vm, 0, 1);
      a += dir * power * this.pull * Math.sqrt(fade);
    }
    this.v += a * dt;
    // Too fast for the yard: ease off gently.
    if (yard && this.speed > vmax + 0.5) this.v -= Math.sign(this.v) * Math.min(this.speed - vmax, 2.5 * dt);
    const decel = (0.035 + 0.00022 * this.v * this.v + brake * 2.4) * dt;
    if (Math.abs(this.v) <= decel && a === 0) this.v = 0;
    else if (this.v !== 0) this.v -= Math.sign(this.v) * Math.min(Math.abs(this.v), decel);

    const ds = this.moveEngine(this.v * dt);
    this.odometer += Math.abs(ds);
    this.travel += ds;
    this.doorOpen = clamp(this.doorOpen + (this.doorTarget ? dt : -dt) * 1.4, 0, 1);
  }

  // How far the engine could move along its route (towards end B if du > 0) before it
  // hits the buffers, a turntable that isn't lined up, or the coaches.
  room(du, look) {
    const r = this.engine.route;
    const end = du > 0 ? r.endB() : r.endA();
    const probe = this.net.walk(end.path, end.s, end.dir, look, false);
    let room = probe.blocked ? probe.moved : Infinity;
    if (this.rake) {
      const h = this.rake.route.hitDistance(probe);
      if (h < Infinity) room = Math.min(room, h - this.gap);
    }
    return Math.max(0, room);
  }

  // Move the engine (and the coaches, if coupled) ds metres the way it faces. Returns how far it went.
  moveEngine(ds) {
    if (ds === 0) return 0;
    const c = this.engine;
    const e = this.frontEnd();
    if (e.path === this.track) this._mainDir = e.dir;
    const du = ds * this.lead.o;
    const want = Math.abs(du);
    const room = this.room(du, want + this.gap + 0.5);
    let go = Math.min(want, room);
    if (go < want - 1e-6) {
      // Bump! Stop against whatever is in the way.
      this.bump = Math.max(this.bump, this.speed);
      this.v = 0;
    }
    if (go <= 0) return 0;
    const w = du > 0 ? c.route.extendB(go, true) : c.route.extendA(go, true);
    go = w.moved;
    if (du > 0) c.route.trimA(go);
    else c.route.trimB(go);
    const step = Math.sign(du) * go;
    for (const k of c.cars) k.car.travel = (k.car.travel || 0) + step * k.o;
    return Math.sign(ds) * go;
  }

  // Leave the coaches here. Returns false if there aren't any to leave.
  uncouple() {
    if (this.rake || this.cars.length <= this.engineCars) return false;
    const con = this.engine;
    // The engine's cars are next to each other at one end of the consist.
    const atA = con.cars[0].car.index < this.engineCars;
    const n = this.engineCars;
    const engCars = atA ? con.cars.slice(0, n) : con.cars.slice(con.cars.length - n);
    const rakeCars = atA ? con.cars.slice(n) : con.cars.slice(0, con.cars.length - n);
    const le = this.consistLength(engCars);
    const total = con.route.length;
    const lr = total - le - this.gap;
    if (atA) {
      this.engine = { route: con.route.slice(0, le), cars: engCars };
      this.rake = { route: con.route.slice(total - lr, total), cars: rakeCars };
    } else {
      this.rake = { route: con.route.slice(0, lr), cars: rakeCars };
      this.engine = { route: con.route.slice(total - le, total), cars: engCars };
    }
    return true;
  }

  // Which end of the engine (+1 = route end B, -1 = end A) is next to the coaches, and the gap.
  rakeSide() {
    if (!this.rake) return null;
    let best = null;
    for (const du of [1, -1]) {
      const r = this.engine.route;
      const end = du > 0 ? r.endB() : r.endA();
      const probe = this.net.walk(end.path, end.s, end.dir, 8, false);
      const h = this.rake.route.hitDistance(probe);
      if (!best || h < best.gap) best = { du, gap: h };
    }
    return best && best.gap < Infinity ? best : null;
  }

  rakeGap() {
    const r = this.rakeSide();
    return r ? r.gap : Infinity;
  }

  // Creep towards the coaches (for hooking up). Returns true once touching.
  creepToRake(dt) {
    const side = this.rakeSide();
    if (!side) return false;
    const left = side.gap - this.gap;
    if (left <= 0.005) return true;
    const step = Math.min(left, 0.9 * dt);
    this.moveEngine(step * side.du * this.lead.o);
    return false;
  }

  // Hook back on to the coaches if they're touching the engine.
  couple() {
    const side = this.rakeSide();
    if (!side || side.gap > this.gap + 0.05) return false;
    const du = side.du;
    // Turn things round so the end being coupled is end B.
    const joined = du > 0 ? this.engine.route.clone() : this.engine.route.clone().reverse();
    let engCars = [...this.engine.cars];
    if (du < 0) engCars = engCars.reverse().map((c) => ({ car: c.car, o: -c.o }));
    joined.extendB(this.gap, false);
    const at = joined.point(joined.length);
    let rr = this.rake.route.clone();
    let rakeCars = [...this.rake.cars];
    if (rr.point(0).distanceTo(at) > rr.point(rr.length).distanceTo(at)) {
      rr.reverse();
      rakeCars = rakeCars.reverse().map((c) => ({ car: c.car, o: -c.o }));
    }
    for (const g of rr.segs) joined.segs.push({ ...g });
    this.engine = { route: joined, cars: [...engCars, ...rakeCars] };
    this.rake = null;
    return true;
  }

  // Is any train standing on (or about to run on) this bit of track?
  occupies(path, s, margin = 2) {
    for (const con of [this.engine, this.rake]) {
      if (!con) continue;
      for (const g of con.route.segs) {
        if (g.path !== path) continue;
        const lo = Math.min(g.a, g.b) - margin;
        const hi = Math.max(g.a, g.b) + margin;
        if (path.closed) {
          const P = path.length;
          const off = (((s - lo) % P) + P) % P;
          if (off <= hi - lo) return true;
        } else if (s >= lo && s <= hi) return true;
      }
    }
    return false;
  }

  // A set of points can't be changed with a train standing on them.
  pointsLocked(j) {
    return this.occupies(j.host, j.s, 3) || this.occupies(j.branch, j.bEnd === 0 ? 0 : j.branch.length, 3);
  }

  // The first set of points ahead (in the direction dir: +1 = the way the engine faces).
  pointsAhead(dir, look = 260) {
    const r = this.engine.route;
    const du = dir * this.lead.o;
    const end = du > 0 ? r.endB() : r.endA();
    const w = this.net.walk(end.path, end.s, end.dir, look, false, { facingAll: true });
    return w.facing[0] || null;
  }

  // Where a point on a car (offset metres forwards from its middle) is along the track.
  locate(car, offset = 0) {
    let out = null;
    this.forEachCar((c, u, con) => {
      if (c.car !== car) return;
      const at = u + c.o * offset;
      out = { ...con.route.at(at), o: c.o, con, u: at };
    });
    return out;
  }

  // How sharply the track bends just behind the front (+ = to the right), for the cab sway.
  curvature(back = 8) {
    const r = this.engine.route;
    const o = this.lead.o;
    const u = clamp(o > 0 ? r.length - back : back, 0, r.length);
    const p = r.at(u);
    return p.path.curvature(p.s) * p.d * o;
  }

  // Put every car in its place along its route.
  place() {
    const pf = new THREE.Vector3();
    const pr = new THREE.Vector3();
    const dir = new THREE.Vector3();
    const left = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const basis = new THREE.Matrix4();
    const leadO = this.lead.o;
    this.forEachCar((c, u, con) => {
      const car = c.car;
      const bg = car.spec.bogie;
      con.route.point(u + c.o * bg, pf);
      con.route.point(u - c.o * bg, pr);
      dir.subVectors(pf, pr).normalize();
      left.set(dir.z, 0, -dir.x);
      car.group.position.addVectors(pf, pr).multiplyScalar(0.5);
      basis.makeBasis(left, up, dir);
      car.group.quaternion.setFromRotationMatrix(basis);
      // A car turned the other way round has its sides swapped.
      car.flip = con === this.engine && c.o !== leadO ? -1 : 1;
      this.placeDoors(car, con === this.engine);
    });
    this.placeTails();
    this.animate?.();
  }

  // Red lamps on the back of the last car (cars that have them at both ends).
  placeTails() {
    const list = this.engine.cars;
    const leadAtA = list[0].car === this.cars[0];
    for (const con of [this.engine, this.rake]) {
      if (!con) continue;
      con.cars.forEach((c, i) => {
        if (!c.car.tails) return;
        const last = con === this.engine && list.length > this.engineCars && (leadAtA ? i === list.length - 1 : i === 0);
        // The outward end of the last car, in the car's own +z/-z terms.
        const outward = leadAtA ? c.o : -c.o;
        for (const end of [1, -1]) for (const m of c.car.tails[end]) m.visible = last && end === outward;
      });
    }
  }

  // Where the doors are along the main line (for passengers to walk to).
  doorPositions() {
    const out = [];
    const leadO = this.lead.o;
    this.forEachCar((c, u, con) => {
      if (con !== this.engine) return;
      const doors = c.car.doors[c.o === leadO ? 1 : -1];
      for (const d of doors) {
        const p = con.route.at(u + c.o * d.z);
        out.push(this.track.wrap(p.path.mainS(p.s)));
      }
    });
    return out;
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
      car.spec = { front: i === 0 ? NOSE : CAR_LEN / 2, back: CAR_LEN / 2, bogie: BOGIE };
      scene.add(car.group);
      this.cars.push(car);
    }
    this.gap = CAR_PITCH - CAR_LEN;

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
    // Tail lamps at both ends of the coaches: only the ones at the very back of the train are shown.
    let tails = null;
    if (!front) {
      tails = { 1: [], [-1]: [] };
      for (const end of [1, -1]) {
        for (const x of [-1.15, 1.15]) {
          const tl = add(new THREE.CircleGeometry(0.14, 12), m.tail, group, false);
          tl.position.set(x, 2.0, end * 9.6);
          if (end < 0) tl.rotation.y = Math.PI;
          tl.visible = last && end < 0;
          tails[end].push(tl);
        }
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
    return { group, body, doors, index, tails };
  }

  get length() {
    return TRAIN_LENGTH;
  }

  setHeadlights(on, night) {
    this.mats.head.color.set(on ? 0xfffbe6 : 0x9a9a9a);
    this.headlight.intensity = on ? 40 + night * 260 : 0;
  }

  setTailLights(on) {
    this.mats.tail.color.set(on ? 0xff2020 : 0x661111);
  }

  placeDoors(car, attached) {
    for (const side of [1, -1]) {
      const open = attached && side * car.flip === this.doorSide ? this.doorOpen : 0;
      for (const d of car.doors[side]) d.group.position.z = d.z + open * 0.8;
    }
  }
}
