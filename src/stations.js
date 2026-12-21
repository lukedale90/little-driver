import * as THREE from 'three';
import { lerp, build, box, cyl, sphere, vcMat, signTexture } from './util.js';

const PLATFORM_Y = 1.0;
const SKIN = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffdbac];
const CLOTHES = [0xe74c3c, 0x3498db, 0x2ecc71, 0xf1c40f, 0x9b59b6, 0xe67e22, 0x1abc9c, 0xff6fa8, 0x34495e];
const ACCENTS = [0xc0392b, 0x2471a3, 0x27ae60, 0x8e44ad];

let personGeos = null;
export function personGeometry(rand) {
  if (!personGeos) personGeos = [];
  if (personGeos.length < 24) {
    const shirt = CLOTHES[Math.floor(rand() * CLOTHES.length)];
    const legs = [0x2c3e50, 0x34495e, 0x5d4037, 0x1f3a93][Math.floor(rand() * 4)];
    const skin = SKIN[Math.floor(rand() * SKIN.length)];
    const hair = [0x2b1b0e, 0x6b4423, 0xd4a017, 0x111111, 0xa0522d][Math.floor(rand() * 5)];
    const child = rand() < 0.3;
    const k = child ? 0.7 : 1;
    const g = build([
      [box(0.22, 0.8, 0.22, -0.13, 0.4, 0), legs],
      [box(0.22, 0.8, 0.22, 0.13, 0.4, 0), legs],
      [new THREE.CapsuleGeometry(0.28, 0.5, 3, 8), shirt, (g) => g.translate(0, 1.15, 0)],
      [box(0.14, 0.62, 0.14, -0.38, 1.12, 0), shirt],
      [box(0.14, 0.62, 0.14, 0.38, 1.12, 0), shirt],
      [sphere(0.22, 0, 1.72, 0, 10, 8), skin],
      [sphere(0.23, 0, 1.79, -0.03, 10, 6), hair, (g) => g.scale(1, 0.75, 1)],
    ]);
    g.scale(k, k, k);
    personGeos.push(g);
    return g;
  }
  return personGeos[Math.floor(rand() * personGeos.length)];
}

export class Station {
  constructor(world, def, index) {
    this.world = world;
    this.track = world.track;
    this.name = def.name;
    this.s0 = def.s0;
    this.length = def.length;
    this.side = def.side;
    this.index = index;
    // Optional extras for the mission's bigger stations.
    this.opts = { building: true, canopy: true, signal: true, bothWays: true, waiting: true, terminus: false, ...def };
    this.stopS = def.s0 + def.length - 8; // where the front of the train should stop
    this.rand = world.rand;
    this.state = 'idle'; // idle → boarding → ready → done
    this.people = [];
    this.group = new THREE.Group();
    world.scene.add(this.group);
    this.accent = ACCENTS[index % ACCENTS.length];
    this.build();
    this.spawnWaiting();
  }

  build() {
    const t = this.track;
    const sd = this.side;
    const a = this.s0;
    const b = this.s0 + this.length;
    const scene = this.group;
    const lat = (v) => v * sd;
    const range = (x0, x1) => (sd > 0 ? [x0, x1] : [-x1, -x0]);

    // Platform and its yellow safety line.
    const [p0, p1] = range(2.0, 7.5);
    const platform = new THREE.Mesh(
      t.sweep(a, b, 2, [
        [p0, -0.3],
        [p0, PLATFORM_Y],
        [p1, PLATFORM_Y],
        [p1, -0.3],
      ], true),
      new THREE.MeshLambertMaterial({ color: 0xcfc8bb }),
    );
    platform.receiveShadow = true;
    platform.castShadow = true;
    scene.add(platform);
    const [y0, y1] = range(2.15, 2.5);
    scene.add(
      new THREE.Mesh(
        t.sweep(a, b, 2, [
          [y0, PLATFORM_Y],
          [y0, PLATFORM_Y + 0.015],
          [y1, PLATFORM_Y + 0.015],
          [y1, PLATFORM_Y],
        ]),
        new THREE.MeshLambertMaterial({ color: 0xf4d03f }),
      ),
    );

    // Canopy.
    const accentMat = new THREE.MeshLambertMaterial({ color: this.accent });
    this.accentMat = accentMat;
    const [c0, c1] = range(3.0, 7.8);
    const lampHead = new THREE.MeshBasicMaterial({ color: 0xdddddd });
    this.lampMat = lampHead;
    if (this.opts.canopy) {
      const roof = new THREE.Mesh(
        t.sweep(a + 18, b - 22, 3, [
          [c0, 4.3],
          [c0, 4.55],
          [c1, 4.55],
          [c1, 4.3],
        ], true),
        accentMat,
      );
      roof.castShadow = true;
      scene.add(roof);
      const postGeo = cyl(0.12, 0.12, 3.3, 8, 0, PLATFORM_Y + 1.65, 0);
      for (let s = a + 22; s <= b - 22; s += 12) {
        const post = new THREE.Mesh(postGeo, accentMat);
        t.place(post, s, lat(5.4), 0);
        post.castShadow = true;
        scene.add(post);
        const lamp = new THREE.Mesh(sphere(0.22, 0, 0, 0, 8, 6), lampHead);
        t.place(lamp, s, lat(4.0), 4.05);
        scene.add(lamp);
      }
    }

    // Benches.
    const benchGeo = build([
      [box(1.8, 0.1, 0.5, 0, 0.5, 0), 0x8b5a2b],
      [box(1.8, 0.5, 0.08, 0, 0.8, -0.22), 0x8b5a2b],
      [box(0.1, 0.5, 0.5, -0.8, 0.25, 0), 0x333333],
      [box(0.1, 0.5, 0.5, 0.8, 0.25, 0), 0x333333],
    ]);
    benchGeo.rotateY(Math.PI / 2);
    for (const s of [a + 30, a + 58]) {
      const bench = new THREE.Mesh(benchGeo, vcMat());
      t.place(bench, s, lat(6.8), PLATFORM_Y);
      if (sd < 0) bench.rotateY(Math.PI);
      scene.add(bench);
    }

    // Station building.
    const bw = 7;
    if (this.opts.building) {
      const building = new THREE.Mesh(
        build([
          [box(bw, 4.6, 18, 0, 2.3, 0), 0xf3e3c3],
          [box(bw + 0.2, 0.5, 18.2, 0, 0.25, 0), 0x8c7f6e],
          [new THREE.CylinderGeometry(bw / 2 + 0.7, bw / 2 + 0.7, 19, 3), this.accent, (g) => g.rotateX(Math.PI / 2).rotateZ(Math.PI).scale(1, 0.55, 1).translate(0, 4.6 + (bw / 2 + 0.7) * 0.275, 0)],
          [box(0.2, 2.4, 1.6, bw / 2, 1.2, 0), 0x5d3a1a],
          [box(0.2, 2.4, 1.6, -bw / 2, 1.2, 0), 0x5d3a1a],
          ...[-6, -3, 3, 6].flatMap((z) => [
            [box(0.2, 1.4, 1.4, bw / 2, 2.6, z), 0x5b7fa6],
            [box(0.2, 1.4, 1.4, -bw / 2, 2.6, z), 0x5b7fa6],
          ]),
          [box(0.6, 2.4, 0.6, 1.5, 5.9, 5), 0x9b4a32],
        ]),
        vcMat({ flatShading: true }),
      );
      t.place(building, a + 50, lat(11.5), PLATFORM_Y - 0.2);
      building.castShadow = true;
      building.receiveShadow = true;
      scene.add(building);
    }

    // Name signs facing the track.
    const signTex = signTexture(this.name, { w: 768, h: 160, font: 'bold 92px sans-serif' });
    const signMat = new THREE.MeshLambertMaterial({ map: signTex });
    const postMat = new THREE.MeshLambertMaterial({ color: 0x1d3f8f });
    for (const s of [a + 16, a + 84]) {
      const g = new THREE.Group();
      const board = new THREE.Mesh(new THREE.PlaneGeometry(4, 0.84), signMat);
      board.rotation.y = sd > 0 ? Math.PI / 2 : -Math.PI / 2;
      board.position.y = PLATFORM_Y + 2.7;
      g.add(board);
      for (const z of [-1.7, 1.7]) {
        const p = new THREE.Mesh(cyl(0.07, 0.07, 3.1, 6, 0, PLATFORM_Y + 1.55, z), postMat);
        g.add(p);
      }
      t.place(g, s, lat(6.6), 0);
      scene.add(g);
    }
    this.signMat = signMat;
    // Big sign on the building too.
    if (this.opts.building) {
      const big = new THREE.Mesh(new THREE.PlaneGeometry(8, 1.66), signMat);
      t.place(big, a + 50, lat(11.5 - bw / 2 - 0.15), PLATFORM_Y + 3.6);
      big.rotateY(sd > 0 ? Math.PI / 2 : -Math.PI / 2);
      scene.add(big);
    }

    // STOP board: the front of the train should stop next to this.
    const stopTex = signTexture('STOP', { w: 256, h: 256, bg: '#ffffff', fg: '#d11', font: 'bold 92px sans-serif', border: '#d11' });
    const stop = new THREE.Group();
    stop.add(new THREE.Mesh(cyl(0.06, 0.06, 2.4, 6, 0, 1.2, 0), new THREE.MeshLambertMaterial({ color: 0x333333 })));
    const stopBoard = new THREE.Mesh(new THREE.PlaneGeometry(0.75, 0.75).rotateY(Math.PI), new THREE.MeshLambertMaterial({ map: stopTex }));
    stopBoard.position.y = 2.5;
    stop.add(stopBoard);
    t.place(stop, this.stopS + 7, lat(2.6), PLATFORM_Y);
    scene.add(stop);
    // And one for trains coming the other way (after the engine has been turned round).
    if (this.opts.bothWays) {
      const stop2 = stop.clone();
      t.place(stop2, this.stopFor(-1) - 7, lat(2.6), PLATFORM_Y);
      stop2.rotateY(Math.PI);
      scene.add(stop2);
    }

    // Exit signal: red while the train is in the platform, green when it's time to go.
    const sig = new THREE.Group();
    sig.add(new THREE.Mesh(cyl(0.12, 0.12, 4.6, 8, 0, 2.3, 0), new THREE.MeshLambertMaterial({ color: 0x555555 })));
    sig.add(new THREE.Mesh(box(0.7, 1.5, 0.5, 0, 5.0, 0), new THREE.MeshLambertMaterial({ color: 0x111111 })));
    this.redMat = new THREE.MeshBasicMaterial({ color: 0xff2a2a });
    this.greenMat = new THREE.MeshBasicMaterial({ color: 0x1f4d2a });
    const red = new THREE.Mesh(sphere(0.2, 0, 5.4, -0.27, 10, 8), this.redMat);
    const green = new THREE.Mesh(sphere(0.2, 0, 4.65, -0.27, 10, 8), this.greenMat);
    sig.add(red, green);
    t.place(sig, b + 14, lat(this.opts.signalLat ?? -2.9), 0);
    if (this.opts.signal) scene.add(sig);
    this.setSignal(false);

    // Station light at night.
    this.light = new THREE.PointLight(0xffd9a0, 0, 45, 1.5);
    this.light.position.copy(t.point(a + 50, lat(4.5), 4));
    scene.add(this.light);
  }

  setSignal(go) {
    this.go = go;
    this.redMat.color.set(go ? 0x4d1515 : 0xff2a2a);
    this.greenMat.color.set(go ? 0x2bff6a : 0x1f4d2a);
  }

  setNight(f) {
    this.lampMat.color.setRGB(lerp(0.85, 1.0, f), lerp(0.85, 0.92, f), lerp(0.85, 0.6, f));
    this.light.intensity = f * 60;
  }

  spawnWaiting() {
    if (!this.opts.waiting) return;
    const n = 3 + Math.floor(this.rand() * 4);
    for (let i = 0; i < n; i++) {
      const s = this.s0 + 30 + this.rand() * (this.length - 40);
      const lat = this.side * (3.4 + this.rand() * 2.4);
      this.addPerson(s, lat, 'wait');
    }
  }

  addPerson(s, lat, state) {
    const mesh = new THREE.Mesh(personGeometry(this.rand), vcMat());
    mesh.castShadow = true;
    const p = this.track.point(s, lat, PLATFORM_Y);
    mesh.position.copy(p);
    // Face the track.
    const f = this.track.at(s);
    const face = f.r.clone().multiplyScalar(-this.side);
    mesh.rotation.y = Math.atan2(face.x, face.z);
    this.group.add(mesh);
    const person = { mesh, s, lat, state, vy: 0, t: this.rand() * 6, target: null, speed: 2.6 + this.rand() * 1.0 };
    this.people.push(person);
    return person;
  }

  removePerson(p) {
    this.group.remove(p.mesh);
    this.people = this.people.filter((q) => q !== p);
  }

  // Where the front of the train should stop, going the usual way round (dir = 1) or the other way.
  stopFor(dir) {
    return dir > 0 ? this.stopS : this.s0 + 8;
  }

  // Is the whole train standing alongside the platform?
  trainAtPlatform(train) {
    const rel = (x) => this.track.delta(this.s0, x);
    const a = rel(train.rear);
    const b = rel(train.front);
    return Math.min(a, b) >= -3 && Math.max(a, b) <= this.length + 3;
  }

  // Distance from the front of the train to the stop board (positive = still to go).
  distanceToStop(front, dir = 1) {
    return this.track.delta(front, this.stopFor(dir)) * dir;
  }

  startBoarding(train, game) {
    this.state = 'boarding';
    this.boarded = 0;
    this.alighted = 0;
    // Some passengers get off first (everyone, at the end of the line).
    const off = this.opts.terminus ? game.onboard : Math.min(game.onboard, 1 + Math.floor(this.rand() * 3));
    const doors = train.doorPositions();
    for (let i = 0; i < off; i++) {
      const ds = doors[Math.floor(this.rand() * doors.length)];
      const p = this.addPerson(ds, this.side * 2.3, 'alight');
      p.target = { s: ds + (this.rand() - 0.5) * 20, lat: this.side * 9.5 };
      p.delay = i * 0.4;
      game.onboard--;
      this.alighted++;
    }
    for (const p of this.people) {
      if (p.state !== 'wait') continue;
      let best = doors[0];
      for (const d of doors) if (Math.abs(d - p.s) < Math.abs(best - p.s)) best = d;
      p.state = 'board';
      p.target = { s: best, lat: this.side * 2.2 };
      p.delay = 0.4 + this.rand() * 1.2;
    }
  }

  // Start afresh with new passengers waiting, e.g. after changing train from the menu.
  reset() {
    this.state = 'idle';
    this.setSignal(false);
    for (const p of [...this.people]) this.removePerson(p);
    this.spawnWaiting();
  }

  // Called when the doors shut. Returns true if this stop counts for a star.
  finishBoarding() {
    const counted = this.state === 'boarding' || this.state === 'ready';
    for (const p of this.people) {
      if (p.state === 'board') {
        p.state = 'wait';
        p.target = null;
      }
    }
    this.state = 'done';
    this.setSignal(true);
    return counted && this.boarded + this.alighted > 0;
  }

  horn(pos) {
    for (const p of this.people) {
      if (p.state === 'wait' && p.mesh.position.distanceTo(pos) < 160 && p.vy === 0) p.vy = 2.5 + Math.random() * 1.5;
    }
  }

  update(dt, time, train, game) {
    const t = this.track;
    for (const p of [...this.people]) {
      p.t += dt;
      if (p.target && (p.delay -= dt) <= 0) {
        // Walk along the platform towards the target.
        const ds = p.target.s - p.s;
        const dl = p.target.lat - p.lat;
        const d = Math.hypot(ds, dl);
        const step = p.speed * dt;
        if (d <= step) {
          p.s = p.target.s;
          p.lat = p.target.lat;
          if (p.state === 'board') {
            this.removePerson(p);
            game.onboard++;
            this.boarded++;
            game.onPassenger?.();
            continue;
          }
          if (p.state === 'alight') {
            p.state = 'leave';
            p.target = null;
            p.fade = 1;
          }
        } else {
          p.s += (ds / d) * step;
          p.lat += (dl / d) * step;
          const dir = t.at(p.s).t.clone().multiplyScalar(ds).add(t.at(p.s).r.clone().multiplyScalar(dl));
          p.mesh.rotation.y = Math.atan2(dir.x, dir.z);
        }
        const pos = t.point(p.s, p.lat, PLATFORM_Y);
        p.mesh.position.x = pos.x;
        p.mesh.position.z = pos.z;
        p.mesh.position.y = PLATFORM_Y + Math.abs(Math.sin(p.t * 9)) * 0.06;
      } else if (p.vy !== 0 || p.mesh.position.y > PLATFORM_Y + 0.001) {
        p.vy -= 12 * dt;
        p.mesh.position.y += p.vy * dt;
        if (p.mesh.position.y <= PLATFORM_Y) {
          p.mesh.position.y = PLATFORM_Y;
          p.vy = 0;
        }
      }
      if (p.state === 'leave') {
        p.fade -= dt * 0.7;
        p.mesh.scale.setScalar(Math.max(0.01, p.fade));
        if (p.fade <= 0) this.removePerson(p);
      }
    }

    if (this.state === 'boarding' && !this.people.some((p) => p.state === 'board' || p.state === 'alight')) {
      this.state = 'ready';
      game.onBoardingDone?.(this);
    }

    // Reset once the train is well away, so there are new passengers next time round.
    if (this.state === 'done' || (this.state === 'idle' && !this.people.some((p) => p.state === 'wait'))) {
      const d = Math.abs(this.distanceToStop(train.front));
      if (d > 500 && !this.trainAtPlatform(train)) {
        this.state = 'idle';
        this.setSignal(false);
        for (const p of [...this.people]) this.removePerson(p);
        this.spawnWaiting();
      }
    }
  }
}
