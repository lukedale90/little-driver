import * as THREE from 'three';
import { UP } from './util.js';

// The little railway is one closed loop. Everything on it is positioned by "s":
// the distance in metres along the track from the start. (The London mission uses an
// open track instead, built from its own points.)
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

// Shared by every bit of track: the main loop, the yard roads and so on.
// A path is sampled about every metre so lookups by distance are quick.
class SampledPath {
  sample(curve, closed) {
    this.closed = closed;
    this.curve = curve;
    curve.arcLengthDivisions = Math.max(200, Math.ceil(curve.getLength() * 3));
    this.length = curve.getLength();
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
      const u = closed ? (i % n) / n : i / n;
      curve.getPointAt(u, p);
      curve.getTangentAt(u, t);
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
      const j = closed ? (i + 1) % n : Math.min(n, i + 1);
      const cross = this.tx[i] * this.tz[j] - this.tz[i] * this.tx[j];
      this.curv[i] = cross / this.step;
    }
    this._tmp = { p: new THREE.Vector3(), t: new THREE.Vector3(), r: new THREE.Vector3(), l: new THREE.Vector3() };
  }

  wrap(s) {
    if (!this.closed) return s < 0 ? 0 : s > this.length ? this.length : s;
    s %= this.length;
    return s < 0 ? s + this.length : s;
  }

  // How far it is from a to b along the track (b - a). Round a loop, the short way.
  delta(a, b) {
    let d = b - a;
    if (this.closed) {
      const L = this.length;
      d %= L;
      if (d > L / 2) d -= L;
      else if (d <= -L / 2) d += L;
    }
    return d;
  }

  // Position, unit tangent (forward), right and left vectors at distance s.
  at(s, out = { p: new THREE.Vector3(), t: new THREE.Vector3(), r: new THREE.Vector3(), l: new THREE.Vector3() }) {
    s = this.wrap(s);
    const f = s / this.step;
    const i = Math.max(0, Math.min(this.n - 1, Math.floor(f)));
    const a = f - i;
    const j = i + 1;
    out.p.set(this.px[i] + (this.px[j] - this.px[i]) * a, 0, this.pz[i] + (this.pz[j] - this.pz[i]) * a);
    out.t.set(this.tx[i] + (this.tx[j] - this.tx[i]) * a, 0, this.tz[i] + (this.tz[j] - this.tz[i]) * a).normalize();
    out.r.set(-out.t.z, 0, out.t.x);
    out.l.set(out.t.z, 0, -out.t.x);
    return out;
  }

  curvature(s) {
    const i = Math.min(this.n, Math.floor(this.wrap(s) / this.step) % (this.closed ? this.n : this.n + 1));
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

export class Track extends SampledPath {
  // With no points, the little loop. Otherwise an open line through the points.
  constructor(points = null) {
    super();
    const closed = !points;
    const pts = points || CONTROL_POINTS.map(([x, z]) => new THREE.Vector3(x, 0, z));
    this.sample(new THREE.CatmullRomCurve3(pts, closed, 'centripetal'), closed);
    this.name = 'main';
    const n = this.n;

    // Spatial grid of track samples for fast "how far is this point from the track?" queries.
    this.cell = 50;
    this.grid = new Map();
    for (let i = 0; i < n; i += 3) {
      const key = this._key(Math.floor(this.px[i] / this.cell), Math.floor(this.pz[i] / this.cell));
      if (!this.grid.has(key)) this.grid.set(key, []);
      this.grid.get(key).push(i);
    }
  }

  mainS(s) {
    return s;
  }

  // The distance along the loop of the nearest bit of track to a ground point.
  nearestS(x, z) {
    let best = 1e18;
    let bi = 0;
    for (let i = 0; i < this.n; i++) {
      const dx = this.px[i] - x;
      const dz = this.pz[i] - z;
      const d = dx * dx + dz * dz;
      if (d < best) {
        best = d;
        bi = i;
      }
    }
    return bi * this.step;
  }

  _key(ix, iz) {
    return ix * 100000 + iz;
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

  // The nearest bit of track to a ground point: distance along it (s) and how far to the side (lat, + = right).
  nearest(x, z) {
    const ix = Math.floor(x / this.cell);
    const iz = Math.floor(z / this.cell);
    let best = 1e18;
    let bi = -1;
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        const list = this.grid.get(this._key(ix + dx, iz + dz));
        if (!list) continue;
        for (const i of list) {
          const d = (this.px[i] - x) ** 2 + (this.pz[i] - z) ** 2;
          if (d < best) {
            best = d;
            bi = i;
          }
        }
      }
    }
    if (bi < 0) bi = Math.round(this.nearestS(x, z) / this.step);
    // Refine to the nearest sample (the grid only holds every third one).
    const i0 = Math.max(0, bi - 3);
    const i1 = Math.min(this.n, bi + 3);
    best = 1e18;
    for (let i = i0; i <= i1; i++) {
      const d = (this.px[i] - x) ** 2 + (this.pz[i] - z) ** 2;
      if (d < best) {
        best = d;
        bi = i;
      }
    }
    const s = bi * this.step;
    // Right of the track = (-tz, tx) in the ground plane (matches at()).
    const lat = (x - this.px[bi]) * -this.tz[bi] + (z - this.pz[bi]) * this.tx[bi];
    return { s, lat, d: Math.sqrt(best) };
  }

}


// An open stretch of track through a list of ground points (yard roads, sidings).
export class Path extends SampledPath {
  constructor(points, name, main) {
    super();
    this.name = name;
    this.sample(new THREE.CatmullRomCurve3(points, false, 'centripetal'), false);
    // Nearest distance along the main loop for each sample, so the rest of the game has a rough idea where we are.
    this.ms = new Float32Array(this.n + 1);
    for (let i = 0; i <= this.n; i++) this.ms[i] = main.nearestS(this.px[i], this.pz[i]);
  }

  mainS(s) {
    return this.ms[Math.round(this.wrap(s) / this.step)];
  }
}

// Builds a smooth track centre line from a start point and heading, using straights and curves.
// Headings are angles in the ground plane: 0 = +x, π/2 = +z.
export class PathBuilder {
  constructor(x, z, heading) {
    this.x = x;
    this.z = z;
    this.h = heading;
    this.points = [new THREE.Vector3(x, 0, z)];
  }
  straight(len, step = 2) {
    const n = Math.max(1, Math.ceil(len / step));
    for (let i = 1; i <= n; i++) {
      const d = len / n;
      this.x += Math.cos(this.h) * d;
      this.z += Math.sin(this.h) * d;
      this.points.push(new THREE.Vector3(this.x, 0, this.z));
    }
    return this;
  }
  // Positive angle turns towards +heading (to the right when looking down with +z towards you).
  arc(radius, angle, step = 2) {
    const len = Math.abs(radius * angle);
    const n = Math.max(1, Math.ceil(len / step));
    for (let i = 1; i <= n; i++) {
      const dh = angle / n;
      const d = len / n;
      // Move along the chord of each little bit of the curve.
      this.x += Math.cos(this.h + dh / 2) * d;
      this.z += Math.sin(this.h + dh / 2) * d;
      this.h += dh;
      this.points.push(new THREE.Vector3(this.x, 0, this.z));
    }
    return this;
  }
}
