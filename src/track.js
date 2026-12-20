import * as THREE from 'three';
import { UP } from './util.js';

// The railway is one closed loop. Everything on it is positioned by "s":
// the distance in metres along the track from the start.
const CONTROL_POINTS = [
  [0, -320],
  [260, -300],
  [460, -200],
  [520, 0],
  [440, 200],
  [240, 300],
  [0, 280],
  [-180, 330],
  [-400, 260],
  [-520, 60],
  [-470, -160],
  [-260, -300],
];

// Heights (y) of the track layers above the ground plane.
export const RAIL_TOP = 0.55;

export class Track {
  constructor() {
    const pts = CONTROL_POINTS.map(([x, z]) => new THREE.Vector3(x, 0, z));
    this.curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
    this.curve.arcLengthDivisions = 8000;
    this.length = this.curve.getLength();

    // Pre-sample the curve every ~1 m so lookups are quick.
    this.n = Math.ceil(this.length);
    this.step = this.length / this.n;
    const n = this.n;
    this.px = new Float32Array(n + 1);
    this.pz = new Float32Array(n + 1);
    this.tx = new Float32Array(n + 1);
    this.tz = new Float32Array(n + 1);
    const p = new THREE.Vector3();
    const t = new THREE.Vector3();
    for (let i = 0; i <= n; i++) {
      const u = (i % n) / n;
      this.curve.getPointAt(u, p);
      this.curve.getTangentAt(u, t);
      t.y = 0;
      t.normalize();
      this.px[i] = p.x;
      this.pz[i] = p.z;
      this.tx[i] = t.x;
      this.tz[i] = t.z;
    }
    // Signed curvature (1/m), positive when turning right.
    this.curv = new Float32Array(n + 1);
    for (let i = 0; i <= n; i++) {
      const j = (i + 1) % n;
      const cross = this.tx[i] * this.tz[j] - this.tz[i] * this.tx[j];
      this.curv[i] = cross / this.step;
    }

    // Spatial grid of track samples for fast "how far is this point from the track?" queries.
    this.cell = 50;
    this.grid = new Map();
    for (let i = 0; i < n; i += 3) {
      const key = this._key(Math.floor(this.px[i] / this.cell), Math.floor(this.pz[i] / this.cell));
      if (!this.grid.has(key)) this.grid.set(key, []);
      this.grid.get(key).push(i);
    }

    this._tmp = { p: new THREE.Vector3(), t: new THREE.Vector3(), r: new THREE.Vector3(), l: new THREE.Vector3() };
  }

  _key(ix, iz) {
    return ix * 100000 + iz;
  }

  wrap(s) {
    s %= this.length;
    return s < 0 ? s + this.length : s;
  }

  // Position, unit tangent (forward), right and left vectors at distance s.
  at(s, out = { p: new THREE.Vector3(), t: new THREE.Vector3(), r: new THREE.Vector3(), l: new THREE.Vector3() }) {
    s = this.wrap(s);
    const f = s / this.step;
    const i = Math.min(this.n - 1, Math.floor(f));
    const a = f - i;
    const j = i + 1;
    out.p.set(this.px[i] + (this.px[j] - this.px[i]) * a, 0, this.pz[i] + (this.pz[j] - this.pz[i]) * a);
    out.t.set(this.tx[i] + (this.tx[j] - this.tx[i]) * a, 0, this.tz[i] + (this.tz[j] - this.tz[i]) * a).normalize();
    out.r.set(-out.t.z, 0, out.t.x);
    out.l.set(out.t.z, 0, -out.t.x);
    return out;
  }

  curvature(s) {
    const i = Math.floor(this.wrap(s) / this.step) % this.n;
    return this.curv[i];
  }

  // World position at distance s, offset sideways (lat, + = right) and up (y).
  point(s, lat = 0, y = 0, out = new THREE.Vector3()) {
    const f = this.at(s, this._tmp);
    return out.copy(f.p).addScaledVector(f.r, lat).setY(y);
  }

  // Put an object on the track: its local +Z faces along the track, +X is to the left.
  place(obj, s, lat = 0, y = 0) {
    const f = this.at(s, this._tmp);
    obj.position.copy(f.p).addScaledVector(f.r, lat).setY(y);
    const m = new THREE.Matrix4().makeBasis(f.l, UP, f.t);
    obj.quaternion.setFromRotationMatrix(m);
    return obj;
  }

  matrix(s, lat = 0, y = 0, scale = 1, out = new THREE.Matrix4()) {
    const f = this.at(s, this._tmp);
    out.makeBasis(f.l, UP, f.t);
    if (scale !== 1) out.scale(new THREE.Vector3(scale, scale, scale));
    const pos = f.p.clone().addScaledVector(f.r, lat).setY(y);
    out.setPosition(pos);
    return out;
  }

  // Distance from a point on the ground to the nearest bit of track (capped at ~100 m).
  distance(x, z) {
    const ix = Math.floor(x / this.cell);
    const iz = Math.floor(z / this.cell);
    let best = 1e9;
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        const list = this.grid.get(this._key(ix + dx, iz + dz));
        if (!list) continue;
        for (const i of list) {
          const ddx = this.px[i] - x;
          const ddz = this.pz[i] - z;
          const d = ddx * ddx + ddz * ddz;
          if (d < best) best = d;
        }
      }
    }
    return Math.min(Math.sqrt(best), 110);
  }

  // Sweep a 2D cross-section ([lat, y] pairs) along the track from s0 to s1.
  // Order profile points so the top is walked from left to right (-lat to +lat): faces then point outwards.
  sweep(s0, s1, step, profile, closed = false) {
    const count = Math.max(2, Math.ceil((s1 - s0) / step) + 1);
    const m = profile.length;
    const pos = new Float32Array(count * m * 3);
    const f = { p: new THREE.Vector3(), t: new THREE.Vector3(), r: new THREE.Vector3(), l: new THREE.Vector3() };
    for (let i = 0; i < count; i++) {
      const s = s0 + ((s1 - s0) * i) / (count - 1);
      this.at(s, f);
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
        const b = i * m + k2;
        const c = (i + 1) * m + k2;
        const d = (i + 1) * m + k;
        idx.push(a, b, c, a, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  // A flat 2D shape ([lat, y] coordinates) standing across the track at s.
  crossSection(shape, s) {
    const g = new THREE.ShapeGeometry(shape, 12);
    const f = this.at(s);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const lat = pos.getX(i);
      const y = pos.getY(i);
      pos.setXYZ(i, f.p.x + f.r.x * lat, y, f.p.z + f.r.z * lat);
    }
    g.computeVertexNormals();
    return g;
  }
}
