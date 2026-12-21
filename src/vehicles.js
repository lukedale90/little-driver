import * as THREE from 'three';
import { build, box, cyl, vcMat } from './util.js';

// Road vehicles for the London mission, all facing +z with their wheels on the ground at y = 0.

const wheel = (r, w, x, z) => [new THREE.CylinderGeometry(r, r, w, 12), 0x16181b, (g) => g.rotateZ(Math.PI / 2).translate(x, r, z)];

export function carGeo(colour) {
  return build([
    [box(1.8, 0.8, 4.0, 0, 0.75, 0), colour],
    [box(1.6, 0.7, 2.2, 0, 1.5, -0.2), colour],
    [box(1.62, 0.5, 2.0, 0, 1.52, -0.2), 0x2c3e50],
    ...[-1, 1].flatMap((sx) => [-1, 1].map((sz) => wheel(0.36, 0.3, sx * 0.85, sz * 1.3))),
    [box(0.4, 0.2, 0.05, -0.6, 0.85, 2.0), 0xfff6c2],
    [box(0.4, 0.2, 0.05, 0.6, 0.85, 2.0), 0xfff6c2],
  ]);
}

// A red London double-decker bus.
export function busGeo() {
  const parts = [
    [box(2.5, 4.0, 10.2, 0, 2.4, 0), 0xd2231e],
    [box(2.4, 0.15, 10.0, 0, 4.47, 0), 0xb91d19],
    // Two rows of windows, and a cream band between them.
    [box(2.54, 0.85, 9.4, 0, 2.15, -0.2), 0x24303a],
    [box(2.54, 0.85, 9.6, 0, 3.75, 0), 0x24303a],
    [box(2.55, 0.18, 10.0, 0, 2.95, 0), 0xf3e9cf],
    [box(2.2, 0.5, 0.06, 0, 4.0, 5.1), 0xf1c40f], // destination blind
    [box(2.0, 1.0, 0.06, 0, 2.2, 5.11), 0x24303a], // windscreen
    [box(0.3, 0.2, 0.06, -0.85, 1.0, 5.11), 0xfff6c2],
    [box(0.3, 0.2, 0.06, 0.85, 1.0, 5.11), 0xfff6c2],
    ...[-1, 1].flatMap((sx) => [-3.2, 3.4].map((z) => wheel(0.5, 0.35, sx * 1.1, z))),
  ];
  return build(parts);
}

// A black London taxi with its yellow TAXI light.
export function cabGeo() {
  return build([
    [box(1.85, 0.8, 4.4, 0, 0.75, 0), 0x17191c],
    [box(1.7, 0.85, 2.6, 0, 1.55, -0.3), 0x17191c],
    [box(1.72, 0.55, 2.4, 0, 1.58, -0.3), 0x34495e],
    [box(0.6, 0.18, 0.25, 0, 2.06, 0.5), 0xf7c600],
    [box(1.7, 0.12, 0.4, 0, 0.95, 2.2), 0x9aa0a6], // grille
    [box(0.35, 0.3, 0.05, -0.62, 0.95, 2.21), 0xfff6c2],
    [box(0.35, 0.3, 0.05, 0.62, 0.95, 2.21), 0xfff6c2],
    ...[-1, 1].flatMap((sx) => [-1.45, 1.45].map((z) => wheel(0.36, 0.3, sx * 0.85, z))),
  ]);
}

// A farm tractor. Returns a group; group.userData.wheels are the four wheels (spin them about x).
export function makeTractor(colour = 0x2e8b3d) {
  const g = new THREE.Group();
  const mat = vcMat({ flatShading: true });
  const body = new THREE.Mesh(
    build([
      [box(1.3, 1.0, 2.6, 0, 1.35, 0.6), colour], // bonnet
      [box(1.6, 0.4, 1.5, 0, 1.05, -0.9), colour],
      [cyl(0.09, 0.09, 1.3, 6, 0.4, 2.4, 1.3), 0x333333], // exhaust
      // Cab: four posts, a roof and glass.
      ...[-1, 1].flatMap((sx) => [-1, 1].map((sz) => [box(0.1, 1.7, 0.1, sx * 0.75, 2.1, -0.9 + sz * 0.7), 0x222222])),
      [box(1.7, 0.12, 1.7, 0, 2.98, -0.9), colour],
      [box(0.6, 0.3, 0.6, 0, 1.4, -0.9), 0x222222], // seat
      [box(0.5, 0.15, 0.06, 0, 1.5, 1.92), 0xfff6c2],
    ]),
    mat,
  );
  body.castShadow = true;
  g.add(body);
  g.userData.body = body;
  // The cab's glass, so you can see the driver inside.
  const glass = new THREE.Mesh(box(1.45, 1.2, 1.3, 0, 2.15, -0.9), new THREE.MeshPhongMaterial({ color: 0x9fd3e6, transparent: true, opacity: 0.35, shininess: 90, depthWrite: false }));
  g.add(glass);
  const wheels = [];
  for (const [x, z, r, w] of [
    [-0.95, -0.9, 0.85, 0.5],
    [0.95, -0.9, 0.85, 0.5],
    [-0.75, 1.45, 0.48, 0.32],
    [0.75, 1.45, 0.48, 0.32],
  ]) {
    const wg = new THREE.Mesh(
      build([
        [new THREE.CylinderGeometry(r, r, w, 14), 0x1a1a1a, (q) => q.rotateZ(Math.PI / 2)],
        [new THREE.CylinderGeometry(r * 0.55, r * 0.55, w + 0.04, 10), 0xf1c40f, (q) => q.rotateZ(Math.PI / 2)],
        // Tread blocks so you can see it spinning.
        ...[0, 1, 2, 3].map((k) => [box(w + 0.06, 0.18, 0.3), 0x2a2a2a, (q) => q.translate(0, r - 0.05, 0).rotateX((k * Math.PI) / 2)]),
      ]),
      mat,
    );
    wg.position.set(x, r, z);
    wg.castShadow = true;
    g.add(wg);
    wheels.push({ mesh: wg, r });
  }
  g.userData.wheels = wheels;
  return g;
}

// Vehicles driving along lanes (lists of points). At the end of a lane they start again from the beginning.
export class Traffic {
  constructor(scene) {
    this.scene = scene;
    this.lanes = [];
    this.vehicles = [];
  }

  addLane(points) {
    const cum = [0];
    for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + points[i].distanceTo(points[i - 1]));
    const lane = { points, cum, length: cum[cum.length - 1], list: [] };
    this.lanes.push(lane);
    return lane;
  }

  add(geo, mat, lane, d, speed) {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    this.scene.add(mesh);
    const v = { mesh, lane, d, speed, v: speed, len: 6 };
    lane.list.push(v);
    this.vehicles.push(v);
    this.place(v);
    return v;
  }

  place(v) {
    const { points, cum } = v.lane;
    let i = 1;
    while (i < cum.length - 1 && cum[i] < v.d) i++;
    const a = points[i - 1];
    const b = points[i];
    const k = (v.d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
    v.mesh.position.lerpVectors(a, b, k);
    v.mesh.rotation.y = Math.atan2(b.x - a.x, b.z - a.z);
    v.mesh.rotation.x = -Math.atan2(b.y - a.y, Math.hypot(b.x - a.x, b.z - a.z));
  }

  update(dt) {
    for (const lane of this.lanes) {
      const L = lane.length;
      for (const v of lane.list) {
        // Keep a safe gap behind the one in front.
        let gap = Infinity;
        for (const o of lane.list) {
          if (o === v) continue;
          let g = o.d - v.d;
          if (g < 0) g += L;
          if (g < gap) gap = g;
        }
        const want = gap < 14 ? Math.max(0, (gap - 9) * 1.5) : v.speed;
        v.v += Math.max(-8 * dt, Math.min(2.5 * dt, want - v.v));
        v.d += v.v * dt;
        if (v.d > L) v.d -= L;
        this.place(v);
      }
    }
  }
}
