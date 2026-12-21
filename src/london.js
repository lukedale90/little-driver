import * as THREE from 'three';
import { UP, build, box, cyl, vcMat, canvasTexture, mergeSimple, rng } from './util.js';
import { Path, RAIL_TOP } from './track.js';
import { busGeo, cabGeo, carGeo, Traffic } from './vehicles.js';
import { makeTrain, placeTrain } from './aitrains.js';
import { personGeometry } from './stations.js';

// London at the end of the mission: tall buildings, red buses and black cabs, and a big
// station loosely like King's Cross (four platforms under two arched roofs, a yellow brick
// front with a clock tower). Everything is placed by s (along the railway) and lat (to the right).

// Building walls: a grid of windows. The vertex colour tints the walls; at night some windows light up.
function windowTextures(glass) {
  const rand = rng(glass ? 5 : 3);
  const lit = [];
  const map = canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#f2f2f2';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        const x = i * 64;
        const y = j * 64;
        ctx.fillStyle = glass ? '#5f84a6' : '#2c3a46';
        if (glass) ctx.fillRect(x + 4, y + 8, 56, 50);
        else ctx.fillRect(x + 14, y + 12, 36, 40);
        if (glass) {
          ctx.fillStyle = 'rgba(255,255,255,0.18)';
          ctx.fillRect(x + 6, y + 10, 20, 46);
        }
        lit.push(rand() < 0.55);
      }
    }
  });
  const glow = canvasTexture(256, 256, (ctx) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#ffd27a';
    let k = 0;
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        if (lit[k++]) {
          if (glass) ctx.fillRect(i * 64 + 4, j * 64 + 8, 56, 50);
          else ctx.fillRect(i * 64 + 14, j * 64 + 12, 36, 40);
        }
      }
    }
  });
  for (const t of [map, glow]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
  }
  return { map, glow };
}

function clockTexture() {
  return canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#1d2a3a';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fbf6e6';
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, 112, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#222';
    ctx.lineWidth = 6;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(w / 2 + Math.sin(a) * 92, h / 2 - Math.cos(a) * 92);
      ctx.lineTo(w / 2 + Math.sin(a) * 106, h / 2 - Math.cos(a) * 106);
      ctx.stroke();
    }
    // Ten past ten.
    ctx.lineCap = 'round';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(w / 2, h / 2);
    ctx.lineTo(w / 2 + Math.sin(-1.66) * 60, h / 2 - Math.cos(-1.66) * 60);
    ctx.stroke();
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(w / 2, h / 2);
    ctx.lineTo(w / 2 + Math.sin(1.05) * 90, h / 2 - Math.cos(1.05) * 90);
    ctx.stroke();
  });
}

// Collects boxes (four walls and a roof) with window UVs into one geometry.
class Blocks {
  constructor() {
    this.pos = [];
    this.nrm = [];
    this.uv = [];
    this.col = [];
  }
  // A box standing on the ground: centre c, axes a (length w) and b (length d), height h.
  add(c, a, b, w, d, h, colour, y0 = -0.3) {
    const col = new THREE.Color(colour);
    const corners = [
      [-w / 2, -d / 2],
      [w / 2, -d / 2],
      [w / 2, d / 2],
      [-w / 2, d / 2],
    ].map(([u, v]) => new THREE.Vector3(c.x + a.x * u + b.x * v, 0, c.z + a.z * u + b.z * v));
    const y1 = y0 + h;
    const tri = (p, n, uv) => {
      for (let i = 0; i < 3; i++) {
        this.pos.push(p[i].x, p[i].y, p[i].z);
        this.nrm.push(n.x, n.y, n.z);
        this.uv.push(uv[i][0], uv[i][1]);
        this.col.push(col.r, col.g, col.b);
      }
    };
    let u0 = 0;
    for (let i = 0; i < 4; i++) {
      const p = corners[i];
      const q = corners[(i + 1) % 4];
      const len = p.distanceTo(q);
      const n = new THREE.Vector3(q.z - p.z, 0, p.x - q.x).normalize();
      // Make sure the wall faces outwards.
      const mid = p.clone().add(q).multiplyScalar(0.5);
      if (n.dot(mid.clone().sub(c).setY(0)) < 0) n.negate();
      const A = new THREE.Vector3(p.x, y0, p.z);
      const B = new THREE.Vector3(q.x, y0, q.z);
      const C = new THREE.Vector3(q.x, y1, q.z);
      const D = new THREE.Vector3(p.x, y1, p.z);
      const ua = u0 / 16;
      const ub = (u0 + len) / 16;
      const va = 0;
      const vb = h / 14;
      // Wind each triangle so it faces along n.
      const fwd = new THREE.Vector3().subVectors(B, A).cross(new THREE.Vector3().subVectors(C, A)).dot(n) > 0;
      if (fwd) {
        tri([A, B, C], n, [[ua, va], [ub, va], [ub, vb]]);
        tri([A, C, D], n, [[ua, va], [ub, vb], [ua, vb]]);
      } else {
        tri([A, C, B], n, [[ua, va], [ub, vb], [ub, va]]);
        tri([A, D, C], n, [[ua, va], [ua, vb], [ub, vb]]);
      }
      u0 += len;
    }
    // Flat roof (a bit of plain wall from the texture's corner).
    const r = corners.map((p) => new THREE.Vector3(p.x, y1, p.z));
    const up = new THREE.Vector3(0, 1, 0);
    const z = [0.01, 0.01];
    const fwd = new THREE.Vector3().subVectors(r[1], r[0]).cross(new THREE.Vector3().subVectors(r[2], r[0])).y > 0;
    if (fwd) {
      tri([r[0], r[1], r[2]], up, [z, z, z]);
      tri([r[0], r[2], r[3]], up, [z, z, z]);
    } else {
      tri([r[0], r[2], r[1]], up, [z, z, z]);
      tri([r[0], r[3], r[2]], up, [z, z, z]);
    }
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeBoundingSphere();
    return g;
  }
}

export class London {
  constructor(world) {
    this.world = world;
    this.track = world.track;
    this.rand = rng(23);
    this.group = new THREE.Group();
    world.scene.add(this.group);
    this.updaters = [];
    const NB = world.NB;
    this.NB = NB;
    this.MID = NB / 2;
    this.S0 = world.LONDON; // out of the last tunnel
    this.E = world.L; // the buffers at the end of the line
    this.kx = world.stations[world.stations.length - 1];

    const brick = windowTextures(false);
    const glass = windowTextures(true);
    this.brickMat = new THREE.MeshLambertMaterial({ map: brick.map, vertexColors: true, emissive: 0xffffff, emissiveMap: brick.glow, emissiveIntensity: 0 });
    this.glassMat = new THREE.MeshLambertMaterial({ map: glass.map, vertexColors: true, emissive: 0xffffff, emissiveMap: glass.glow, emissiveIntensity: 0 });
    world.glowMats.push({ mat: this.brickMat, prop: 'emissiveIntensity', day: 0, night: 0.9 });
    world.glowMats.push({ mat: this.glassMat, prop: 'emissiveIntensity', day: 0, night: 0.8 });
    this.vc = vcMat({ flatShading: true });
    this.clockMat = new THREE.MeshLambertMaterial({ map: clockTexture(), emissive: 0xfff2c0, emissiveIntensity: 0 });
    world.glowMats.push({ mat: this.clockMat, prop: 'emissiveIntensity', day: 0, night: 0.5 });

    this.buildStationTracks();
    this.buildTrainShed();
    this.buildFacade();
    this.buildRoads();
    this.buildPancras();
    this.buildGasholders();
    this.buildBuildings();
    this.buildLandmarks();
    this.buildPeople();
    this.buildParkedTrains();
  }

  pt(s, lat, y = 0, out) {
    return this.world.pointExt(s, lat, y, out);
  }
  frame(s) {
    const f = this.world.frame(s);
    return { p: f.p.clone(), t: f.t.clone(), r: f.r.clone(), l: f.l.clone() };
  }
  // A mesh at (s, lat) with its x across the railway (to the right) and z along it (backwards).
  place(mesh, s, lat, y = 0) {
    const f = this.world.frame(s);
    mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(f.r, UP, f.t.clone().negate()));
    this.pt(s, lat, y, mesh.position);
    this.group.add(mesh);
    return mesh;
  }

  // The two extra platform tracks, the island platform between them, and the buffer stops.
  buildStationTracks() {
    const w = this.world;
    const t = this.track;
    const { MID, NB, E } = this;
    const s0 = this.kx.s0;
    const ballastMat = w.mats.ballast;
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
    const sm = (a, b, x) => {
      const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
      return k * k * (3 - 2 * k);
    };
    for (const [from, to] of [
      [0, -9.5],
      [NB, 13.5],
    ]) {
      const a = s0 - 280;
      const pts = [];
      for (let s = a; s <= E; s += 4) pts.push(t.point(s, from + (to - from) * sm(a, s0 - 110, s), 0));
      const path = new Path(pts, 'platform', t);
      const b = new THREE.Mesh(path.sweep(0, path.length, 2, ballast), ballastMat);
      b.receiveShadow = true;
      this.group.add(b);
      const r = new THREE.Mesh(mergeSimple([path.sweep(0, path.length, 2, rail(-0.7175), true), path.sweep(0, path.length, 2, rail(0.7175), true)]), w.mats.rail);
      this.group.add(r);
      const count = Math.floor(path.length / 0.7);
      const sl = new THREE.InstancedMesh(new THREE.BoxGeometry(2.5, 0.16, 0.26), w.mats.sleeper, count);
      const m = new THREE.Matrix4();
      for (let i = 0; i < count; i++) sl.setMatrixAt(i, path.matrix(i * 0.7 + 0.3, 0, 0.33, 1, m));
      sl.computeBoundingSphere();
      this.group.add(sl);
    }
    // The second island platform, between the northbound line and the far track.
    const plat = new THREE.Mesh(
      t.sweep(s0, E - 2, 2, [
        [NB + 2.0, -0.3],
        [NB + 2.0, 1.0],
        [11.5, 1.0],
        [11.5, -0.3],
      ], true),
      new THREE.MeshLambertMaterial({ color: 0xcfc8bb }),
    );
    plat.receiveShadow = true;
    this.group.add(plat);
    for (const lat of [NB + 2.3, 11.2]) {
      this.group.add(
        new THREE.Mesh(
          t.sweep(s0, E - 2, 2, [
            [lat - 0.17, 1.0],
            [lat - 0.17, 1.015],
            [lat + 0.17, 1.015],
            [lat + 0.17, 1.0],
          ]),
          new THREE.MeshLambertMaterial({ color: 0xf4d03f }),
        ),
      );
    }
    // The far side of our island platform, for the track on the left.
    // (Our side is the station's own platform.)
    // Buffer stops at the end of every track.
    for (const lat of [0, NB, -9.5, 13.5]) {
      const buf = w.bufferStop();
      t.place(buf, E - 0.6, lat, 0);
      buf.rotateY(Math.PI); // facing the trains coming in
      this.group.add(buf);
    }
  }

  // Two great arched roofs over the platforms, held up by brick walls and a row of columns.
  buildTrainShed() {
    const w = this.world;
    const { MID, E } = this;
    const a = this.kx.s0 - 25;
    const b = E + 5;
    const WALL = 8.5;
    const spans = [
      [-14, MID],
      [MID, 18.5],
    ];
    const glass = new THREE.MeshPhongMaterial({ color: 0xbfd8e8, transparent: true, opacity: 0.38, side: THREE.DoubleSide, shininess: 80, depthWrite: false });
    const ribMat = new THREE.MeshLambertMaterial({ color: 0x3b4148, side: THREE.DoubleSide });
    const ribs = [];
    for (const [l0, l1] of spans) {
      const c = (l0 + l1) / 2;
      const R = (l1 - l0) / 2;
      const arc = [];
      for (let i = 0; i <= 20; i++) {
        const th = Math.PI - (Math.PI * i) / 20;
        arc.push([c + R * Math.cos(th), WALL + R * Math.sin(th)]);
      }
      const roof = new THREE.Mesh(w.sweep(a, b, 4, arc), glass);
      roof.renderOrder = 2;
      this.group.add(roof);
      for (let s = a; s <= b; s += 8) ribs.push(w.sweep(s, s + 0.5, 0.5, arc.map(([l, y]) => [l, y - 0.15])));
      // Along the top of each side.
      for (const l of [l0, l1]) {
        ribs.push(
          w.sweep(a, b, 4, [
            [l - 0.3, WALL - 0.5],
            [l - 0.3, WALL],
            [l + 0.3, WALL],
            [l + 0.3, WALL - 0.5],
          ], true),
        );
      }
    }
    this.group.add(new THREE.Mesh(mergeSimple(ribs), ribMat));
    // Columns between the two roofs.
    const cols = [];
    for (let s = a + 4; s < b; s += 8) {
      const p = this.pt(s, MID, 0);
      cols.push(new THREE.CylinderGeometry(0.28, 0.32, WALL, 8).translate(p.x, WALL / 2, p.z));
    }
    const colMesh = new THREE.Mesh(mergeSimple(cols), ribMat);
    colMesh.castShadow = true;
    this.group.add(colMesh);
    // Brick side walls with windows.
    const blocks = new Blocks();
    const f = this.frame((a + b) / 2);
    for (const lat of [-15, 19.5]) {
      blocks.add(this.pt((a + b) / 2, lat), f.t, f.r, b - a, 2, WALL + 1, 0xd2b483);
    }
    const walls = new THREE.Mesh(blocks.geometry(), this.brickMat);
    walls.castShadow = walls.receiveShadow = true;
    this.group.add(walls);
  }

  // The yellow brick front, with two great arched windows and the clock tower in the middle.
  buildFacade() {
    const { MID, E } = this;
    const L0 = -16;
    const L1 = 20.5;
    const H = 22;
    const shape = new THREE.Shape([new THREE.Vector2(L0, -0.3), new THREE.Vector2(L1, -0.3), new THREE.Vector2(L1, H), new THREE.Vector2(L0, H)]);
    const windows = [];
    for (const c of [(-14 + MID) / 2, (MID + 18.5) / 2]) {
      const R = 7.2;
      const hole = new THREE.Path();
      hole.moveTo(c - R, 2.5);
      hole.lineTo(c + R, 2.5);
      hole.lineTo(c + R, 9);
      hole.absarc(c, 9, R, 0, Math.PI, false);
      hole.lineTo(c - R, 2.5);
      shape.holes.push(hole);
      windows.push(new THREE.Shape(hole.getPoints(16)));
    }
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 3, bevelEnabled: false, curveSegments: 16 });
    const front = this.place(new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: 0xd8c38a, flatShading: true })), E + 8, 0, 0);
    front.castShadow = front.receiveShadow = true;
    // Glass in the windows, with glazing bars.
    const glassMat = new THREE.MeshPhongMaterial({ color: 0x9ec3dc, shininess: 90, side: THREE.DoubleSide, emissive: 0xffe2a0, emissiveIntensity: 0 });
    this.world.glowMats.push({ mat: glassMat, prop: 'emissiveIntensity', day: 0, night: 0.35 });
    for (const w of windows) this.place(new THREE.Mesh(new THREE.ShapeGeometry(w, 16), glassMat), E + 6.5, 0, 0);
    const bars = [];
    for (const c of [(-14 + MID) / 2, (MID + 18.5) / 2]) {
      for (let k = -2; k <= 2; k++) bars.push(box(0.25, 14, 0.3, c + k * 2.8, 9, 1.3));
      for (const y of [5.5, 9, 12.5]) bars.push(box(14.4, 0.25, 0.3, c, y, 1.3));
    }
    this.place(new THREE.Mesh(mergeSimple(bars), new THREE.MeshLambertMaterial({ color: 0x3b4148 })), E + 8, 0, 0);
    // Clock tower, standing out a little from both sides of the wall.
    const tower = build([
      [box(6, 36, 6, MID, 18, 1.5), 0xd8c38a],
      [box(6.6, 1, 6.6, MID, 26, 1.5), 0xc4ad78],
      [box(6.6, 1, 6.6, MID, 34, 1.5), 0xc4ad78],
      [new THREE.ConeGeometry(4.6, 7, 4), 0x5b6b5e, (g) => g.rotateY(Math.PI / 4).translate(MID, 39.5, 1.5)],
      [box(0.3, 3, 0.3, MID, 44, 1.5), 0xd4af37],
    ]);
    this.place(new THREE.Mesh(tower, this.vc), E + 8, 0, 0).castShadow = true;
    // Clock faces on both sides: towards the platforms and towards the road.
    const face = new THREE.PlaneGeometry(4.6, 4.6);
    this.place(new THREE.Mesh(face, this.clockMat), E + 3.47, MID, 30);
    this.place(new THREE.Mesh(face, this.clockMat), E + 9.53, MID, 30).rotateY(Math.PI);
    // Concourse floor in front.
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(90, 40).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0xc9c2b4 }));
    this.place(floor, E + 30, MID, -0.18);
  }

  // Roads: one along the right-hand side of the railway, and a big one across in front of the station.
  buildRoads() {
    const { MID, E, S0 } = this;
    const roadMat = new THREE.MeshLambertMaterial({ color: 0x45484d });
    const lineMat = new THREE.MeshBasicMaterial({ color: 0xeeeeee });
    const front = E + 52;
    const side = MID + 32;
    const pts = (list) => list.map(([s, lat]) => this.pt(s, lat, -0.16));
    // The road surfaces as flat ribbons.
    const ribbon = (centre, half) => {
      const pos = [];
      const idx = [];
      centre.forEach((p, i) => {
        const q = centre[Math.min(i + 1, centre.length - 1)];
        const o = centre[Math.max(i - 1, 0)];
        const dx = q.x - o.x;
        const dz = q.z - o.z;
        const n = Math.hypot(dx, dz) || 1;
        pos.push(p.x - (dz / n) * half, -0.16, p.z + (dx / n) * half, p.x + (dz / n) * half, -0.16, p.z - (dx / n) * half);
        if (i > 0) {
          const k = (i - 1) * 2;
          idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
        }
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, roadMat);
      m.material.side = THREE.DoubleSide;
      m.receiveShadow = true;
      this.group.add(m);
    };
    const sideLine = [];
    for (let s = S0 + 40; s <= front; s += 10) sideLine.push([s, side]);
    const frontLine = [];
    for (let lat = -720; lat <= 720; lat += 20) frontLine.push([front, lat]);
    ribbon(pts(sideLine), 4.2);
    ribbon(pts(frontLine), 5.2);
    const inLine = [];
    for (let lat = side; lat <= MID + 540; lat += 20) inLine.push([S0 + 40, lat]);
    ribbon(pts(inLine), 4.2);
    // White dashes down the middle.
    const dashes = [];
    for (const [s, lat] of [...sideLine, ...frontLine]) dashes.push(this.pt(s, lat, -0.12));
    const dm = new THREE.InstancedMesh(new THREE.BoxGeometry(0.2, 0.03, 3), lineMat, dashes.length);
    const m4 = new THREE.Matrix4();
    const f = this.frame(E);
    const qa = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), f.t);
    const qb = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), f.r);
    dashes.forEach((p, i) => dm.setMatrixAt(i, m4.compose(p, i < sideLine.length ? qa : qb, new THREE.Vector3(1, 1, 1))));
    dm.computeBoundingSphere();
    this.group.add(dm);

    // Traffic: red buses, black cabs and a few cars.
    this.traffic = new Traffic(this.group);
    const lane = (list) => this.traffic.addLane(pts(list));
    // Up the side road, then right along the front road.
    const upSide = lane([[S0 + 40, MID + 520], [S0 + 40, side - 1.8], ...sideLine.map(([s]) => [s, side - 1.8]).slice(1, -1), [front - 2.2, side - 1.8], [front - 2.2, 720]]);
    // Back again: in from the right along the front road, then down the side road and away.
    const downSide = lane([[front + 2.2, 720], [front + 2.2, side + 1.8], ...[...sideLine].reverse().map(([s]) => [s, side + 1.8]).slice(1, -1), [S0 + 40, side + 1.8], [S0 + 40, MID + 520]]);
    const across = lane([[front - 2.2, -720], [front - 2.2, 720]]);
    const back = lane([[front + 2.2, 720], [front + 2.2, -720]]);
    const bus = busGeo();
    const cab = cabGeo();
    const mat = vcMat({ flatShading: true });
    const fill = (ln, n, speed) => {
      for (let i = 0; i < n; i++) {
        const r = this.rand();
        const geo = r < 0.4 ? bus : r < 0.85 ? cab : carGeo([0xffffff, 0x3498db, 0x95a5a6][i % 3]);
        this.traffic.add(geo, mat, ln, (ln.length * (i + this.rand() * 0.4)) / n, speed * (0.85 + this.rand() * 0.3));
      }
    };
    fill(upSide, 7, 10);
    fill(downSide, 7, 10);
    fill(across, 9, 11);
    fill(back, 9, 11);
    this.updaters.push((dt) => this.traffic.update(dt));
    // Plane trees along the far side of the front road.
    const trees = [];
    for (let lat = -400; lat <= 420; lat += 16) {
      if (Math.abs(lat - side) < 10) continue;
      const p = this.pt(front + 9, lat, -0.2);
      trees.push(new THREE.CylinderGeometry(0.25, 0.35, 3, 6).translate(p.x, 1.3, p.z));
    }
    this.group.add(new THREE.Mesh(mergeSimple(trees), new THREE.MeshLambertMaterial({ color: 0x6e5236 })));
    const crowns = [];
    for (let lat = -400; lat <= 420; lat += 16) {
      if (Math.abs(lat - side) < 10) continue;
      const p = this.pt(front + 9, lat, 0);
      crowns.push(new THREE.IcosahedronGeometry(2.6, 0).translate(p.x, 4.6, p.z));
    }
    const cm = new THREE.Mesh(mergeSimple(crowns), new THREE.MeshLambertMaterial({ color: 0x4f8f3a, flatShading: true }));
    cm.castShadow = true;
    this.group.add(cm);
    // Brick walls along the railway into the station.
    const blocks = new Blocks();
    const a = S0 + 50;
    const b = this.kx.s0 - 25;
    for (let s = a; s < b; s += 30) {
      const fr = this.frame(s + 15);
      blocks.add(this.pt(s + 15, MID + 24), fr.t, fr.r, 30.2, 0.8, 3.4, 0xa4553c);
      blocks.add(this.pt(s + 15, -16.5), fr.t, fr.r, 30.2, 0.8, 3.4, 0xa4553c);
    }
    this.group.add(new THREE.Mesh(blocks.geometry(), this.brickMat));
  }

  // A grand red brick hotel with a tall clock tower, beside the station.
  buildPancras() {
    const { E } = this;
    const brickRed = 0xb5523a;
    const blocks = new Blocks();
    const f = this.frame(E);
    blocks.add(this.pt(E - 70, -62), f.t, f.r, 190, 20, 24, brickRed);
    blocks.add(this.pt(E + 20, -78), f.t, f.r, 26, 30, 30, brickRed);
    const m = new THREE.Mesh(blocks.geometry(), this.brickMat);
    m.castShadow = m.receiveShadow = true;
    this.group.add(m);
    const roof = build([
      [new THREE.CylinderGeometry(11, 11, 190, 4, 1, false, Math.PI / 4), 0x59606a, (g) => g.rotateX(Math.PI / 2).scale(1.0, 0.5, 1).translate(0, 23.7, 0)],
    ]);
    this.place(new THREE.Mesh(roof, this.vc), E - 70, -62, 0);
    // The clock tower at the corner, with a spire.
    const tower = build([
      [box(9, 58, 9, 0, 29, 0), brickRed],
      [box(9.6, 1.2, 9.6, 0, 50, 0), 0xe3d6b8],
      [new THREE.ConeGeometry(6.4, 20, 4), 0x59606a, (g) => g.rotateY(Math.PI / 4).translate(0, 68, 0)],
      ...[-1, 1].flatMap((x) => [-1, 1].map((z) => [new THREE.ConeGeometry(0.9, 6, 6), 0x59606a, (g) => g.translate(x * 4.2, 61, z * 4.2)])),
    ]);
    const tw = this.place(new THREE.Mesh(tower, this.vc), E + 28, -55, -0.3);
    tw.castShadow = true;
    for (const [ds, dl, rot] of [
      [-4.55, 0, Math.PI],
      [4.55, 0, 0],
    ]) {
      const face = this.place(new THREE.Mesh(new THREE.PlaneGeometry(5, 5), this.clockMat), E + 28 - ds, -55 + dl, 44);
      face.rotateY(rot);
    }
  }

  // Old iron gasholder frames: rings held up by columns.
  buildGasholders() {
    const geos = [];
    const { S0, MID } = this;
    for (const [s, lat, R] of [
      [S0 + 170, MID + 92, 17],
      [S0 + 215, MID + 120, 14],
      [S0 + 262, MID + 92, 17],
    ]) {
      const c = this.pt(s, lat, 0);
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        geos.push(new THREE.BoxGeometry(0.8, 30, 0.8).translate(c.x + Math.cos(a) * R, 15, c.z + Math.sin(a) * R));
      }
      for (const y of [8, 16, 24, 30]) geos.push(new THREE.TorusGeometry(R, 0.35, 4, 32).rotateX(Math.PI / 2).translate(c.x, y, c.z));
    }
    const m = new THREE.Mesh(mergeSimple(geos), new THREE.MeshLambertMaterial({ color: 0x46564e }));
    m.castShadow = true;
    this.group.add(m);
  }

  // Which bits of London are kept clear of buildings (s0, s1, lat0, lat1).
  isClear(s, lat, w, d) {
    const { MID, E, S0 } = this;
    const front = E + 52;
    const keep = [
      [-Infinity, E + 12, -24, MID + 40], // the railway, the side road and the station
      [this.kx.s0 - 40, E + 48, -100, MID + 60], // station, hotel, concourse
      [front - 16, front + 16, -Infinity, Infinity], // the front road
      [S0 + 135, S0 + 300, MID + 60, MID + 150], // gasholders
      [S0 + 20, S0 + 60, MID + 30, MID + 540], // the road coming in on the right
    ];
    for (const [a, b, c, e] of keep) {
      if (s + w / 2 > a && s - w / 2 < b && lat + d / 2 > c && lat - d / 2 < e) return false;
    }
    return true;
  }

  buildBuildings() {
    const rand = this.rand;
    const { E, S0, MID } = this;
    const brick = new Blocks();
    const glass = new Blocks();
    const stoneCols = [0xd8c9a8, 0xc9b28a, 0xb5654a, 0xa4553c, 0xe6e0d4, 0x9c8f86, 0xcfc6b8];
    const glassCols = [0xbfd3e6, 0xa9c6db, 0xd0dde6, 0x9fb7c9, 0xc8d8c8];
    for (let s = S0 + 60; s < E + 760; s += 32) {
      for (let lat = -720; lat <= 720; lat += 32) {
        if (rand() < 0.22) continue;
        const w = 16 + rand() * 12;
        const d = 16 + rand() * 12;
        const ss = s + (rand() - 0.5) * 4;
        const ll = lat + (rand() - 0.5) * 4;
        if (!this.isClear(ss, ll, w, d)) continue;
        // Taller further from the railway, and towards the city beyond the station.
        const away = Math.min(1, Math.abs(ll - MID) / 400);
        const city = Math.min(1, Math.max(0, (ss - E + 200) / 600));
        let h = 12 + rand() * 18 + away * 25 * rand() + city * 40 * rand();
        const tower = rand() < 0.05 + city * 0.08;
        if (tower) h = 70 + rand() * 70;
        const f = this.frame(ss);
        const isGlass = tower || rand() < 0.2 + city * 0.3;
        const list = isGlass ? glass : brick;
        const cols = isGlass ? glassCols : stoneCols;
        list.add(this.pt(ss, ll), f.t, f.r, w, d, h, cols[Math.floor(rand() * cols.length)]);
        // Some have a smaller block on top.
        if (!tower && h > 22 && rand() < 0.35) list.add(this.pt(ss, ll), f.t, f.r, w * 0.6, d * 0.6, h + 6, cols[Math.floor(rand() * cols.length)]);
      }
    }
    for (const [b, mat] of [
      [brick, this.brickMat],
      [glass, this.glassMat],
    ]) {
      const m = new THREE.Mesh(b.geometry(), mat);
      m.castShadow = true;
      m.receiveShadow = true;
      this.group.add(m);
    }
  }

  // Far-off London: a pointed glass tower, a rounded one, a big wheel and a clock tower.
  buildLandmarks() {
    const { E, MID } = this;
    const glassMat = new THREE.MeshPhongMaterial({ color: 0x9fbad0, shininess: 100, specular: 0xbbccdd, flatShading: true });
    const spike = new THREE.Mesh(new THREE.ConeGeometry(24, 200, 6).translate(0, 100, 0), glassMat);
    this.place(spike, E + 640, MID - 330, -0.3);
    const egg = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 14).scale(24, 75, 24).translate(0, 60, 0), new THREE.MeshPhongMaterial({ color: 0x5f8f8a, shininess: 80, flatShading: true }));
    this.place(egg, E + 560, MID + 290, 0);
    // The big wheel turns slowly.
    const R = 52;
    const wheel = new THREE.Group();
    const rim = mergeSimple([
      new THREE.TorusGeometry(R, 0.9, 6, 64),
      new THREE.TorusGeometry(R - 3, 0.5, 6, 64),
      ...Array.from({ length: 16 }, (_, i) => new THREE.BoxGeometry(0.5, R * 2, 0.5).rotateZ((i / 16) * Math.PI)),
    ]);
    wheel.add(new THREE.Mesh(rim, new THREE.MeshLambertMaterial({ color: 0xf2f2f2 })));
    const pods = [];
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      pods.push(new THREE.SphereGeometry(2, 8, 6).scale(1, 0.8, 1.6).translate(Math.cos(a) * (R + 1.5), Math.sin(a) * (R + 1.5), 0));
    }
    wheel.add(new THREE.Mesh(mergeSimple(pods), new THREE.MeshLambertMaterial({ color: 0xdde8f0 })));
    wheel.position.y = R + 8;
    const holder = new THREE.Group();
    holder.add(wheel);
    const legs = mergeSimple([
      new THREE.BoxGeometry(1.4, R + 12, 1.4).translate(0, (R + 12) / 2, 0).rotateZ(0.32).translate(-10, 0, -6),
      new THREE.BoxGeometry(1.4, R + 12, 1.4).translate(0, (R + 12) / 2, 0).rotateZ(-0.32).translate(10, 0, -6),
    ]);
    holder.add(new THREE.Mesh(legs, new THREE.MeshLambertMaterial({ color: 0xe6e6e6 })));
    this.place(holder, E + 660, MID + 70, -0.3);
    this.updaters.push((dt) => (wheel.rotation.z += dt * 0.04));
    // A tall stone clock tower with a pointed top.
    const tower = build([
      [box(11, 62, 11, 0, 31, 0), 0xd9c69a],
      [box(13, 12, 13, 0, 68, 0), 0xd9c69a],
      [new THREE.ConeGeometry(9, 26, 4), 0x4d5a52, (g) => g.rotateY(Math.PI / 4).translate(0, 87, 0)],
      [box(0.6, 8, 0.6, 0, 103, 0), 0xd4af37],
    ]);
    const tw = this.place(new THREE.Mesh(tower, this.vc), E + 720, MID - 120, -0.3);
    for (const rot of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      const face = new THREE.Mesh(new THREE.PlaneGeometry(9, 9), this.clockMat);
      face.position.set(Math.sin(rot) * 6.55, 68, Math.cos(rot) * 6.55);
      face.rotation.y = rot;
      tw.add(face);
    }
  }

  // People waiting on the other platform and on the concourse.
  buildPeople() {
    const t = this.track;
    const { E, NB, MID } = this;
    const mat = vcMat();
    const rand = this.rand;
    for (let i = 0; i < 10; i++) {
      const m = new THREE.Mesh(personGeometry(rand), mat);
      t.place(m, this.kx.s0 + 20 + rand() * 160, NB + 3.4 + rand() * 4.5, 1.0);
      m.rotateY(rand() * Math.PI * 2);
      this.group.add(m);
    }
    for (let i = 0; i < 26; i++) {
      const m = new THREE.Mesh(personGeometry(rand), mat);
      this.pt(E + 12 + rand() * 30, MID - 30 + rand() * 60, -0.18, m.position);
      m.rotation.y = rand() * Math.PI * 2;
      this.group.add(m);
    }
  }

  // Trains waiting at the other platforms.
  buildParkedTrains() {
    const w = this.world;
    const place = (obj, s, lat) => w.placeExt(obj, s, lat, 0);
    const winMat = w.trainWinMat;
    const a = makeTrain('intercity', winMat, this.rand);
    placeTrain(a, place, this.E - 6, -9.5, 1);
    const b = makeTrain('local', winMat, this.rand);
    placeTrain(b, place, this.E - 6, 13.5, 1);
    const c = makeTrain('intercity', winMat, this.rand);
    placeTrain(c, place, this.kx.s0 + 6, this.NB, -1);
    for (const tr of [a, b, c]) for (const car of tr.cars) this.group.add(car.group);
  }

  update(dt, time, train) {
    // Only bother with London when it's close.
    this.group.visible = train.front > this.S0 - 1300 || this.world.chunkAt(this.E).group.visible;
    if (!this.group.visible) return;
    for (const fn of this.updaters) fn(dt, time);
  }
}
