import * as THREE from 'three';
import { UP } from './util.js';

// The railway as a little network: the main loop plus yard roads, joined by points,
// and a turntable whose bridge is a short bit of track that swings round.
//
// Every bit of track is a "path" measured in metres (s). A path end can be:
//   { type: 'buffer' }                 a dead end
//   { type: 'junction', j }            the diverging leg of a set of points
//   { type: 'turntable', tt }          the edge of a turntable pit
// A set of points sits part-way along a "host" path. Trains going the facing way ("dir")
// take the diverging leg when the points are set to 'branch'. Coming the other way they just
// run through, and the points flip to match (like spring points), so nothing ever derails.

const TAU = Math.PI * 2;
const angleDiff = (a, b) => {
  let d = (a - b) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
};

// The turntable's bridge: a straight bit of track through the middle of the pit that turns.
// s = 0 is end A, s = length is end B; end B points along `angle`.
export class BridgePath {
  constructor(centre, half, name = 'turntable') {
    this.c = centre.clone();
    this.half = half;
    this.length = half * 2;
    this.closed = false;
    this.name = name;
    this.angle = 0;
    this.isBridge = true;
    this._tmp = { p: new THREE.Vector3(), t: new THREE.Vector3(), r: new THREE.Vector3(), l: new THREE.Vector3() };
  }
  wrap(s) {
    return s < 0 ? 0 : s > this.length ? this.length : s;
  }
  at(s, out = { p: new THREE.Vector3(), t: new THREE.Vector3(), r: new THREE.Vector3(), l: new THREE.Vector3() }) {
    const ux = Math.cos(this.angle);
    const uz = Math.sin(this.angle);
    const d = this.wrap(s) - this.half;
    out.p.set(this.c.x + ux * d, 0, this.c.z + uz * d);
    out.t.set(ux, 0, uz);
    out.r.set(-uz, 0, ux);
    out.l.set(uz, 0, -ux);
    return out;
  }
  curvature() {
    return 0;
  }
  point(s, lat = 0, y = 0, out = new THREE.Vector3()) {
    const f = this.at(s, this._tmp);
    return out.copy(f.p).addScaledVector(f.r, lat).setY(y);
  }
  place(obj, s, lat = 0, y = 0) {
    const f = this.at(s, this._tmp);
    obj.position.copy(f.p).addScaledVector(f.r, lat).setY(y);
    obj.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(f.l, UP, f.t));
    return obj;
  }
  mainS() {
    return this.ms ?? 0;
  }
}

export class Network {
  constructor(main) {
    this.main = main;
    this.paths = [];
    this.junctions = [];
    this.turntables = [];
    this.addPath(main);
  }

  addPath(path) {
    path.id = this.paths.length;
    path.taps = [];
    if (!path.closed) path.ends = path.ends || [{ type: 'buffer' }, { type: 'buffer' }];
    this.paths.push(path);
    return path;
  }

  // Points on `host` at distance s. The diverging leg is `branch`, joined at its end bEnd (0 or 1),
  // and it leaves the host heading in host direction `dir`.
  addJunction(def) {
    const j = { state: 'main', blade: 0, ...def, id: this.junctions.length };
    j.host.taps.push(j);
    j.branch.ends[j.bEnd] = { type: 'junction', j };
    this.junctions.push(j);
    return j;
  }

  // A turntable at `centre`. Each track meets the pit edge at one end and points out along `angle`.
  addTurntable(bridge, tracks) {
    const tt = { bridge, tracks, id: this.turntables.length };
    bridge.ends = [{ type: 'bridge', tt, end: 0 }, { type: 'bridge', tt, end: 1 }];
    this.addPath(bridge);
    bridge.ends = [{ type: 'bridge', tt, end: 0 }, { type: 'bridge', tt, end: 1 }];
    for (const tr of tracks) tr.path.ends[tr.end] = { type: 'turntable', tt, track: tr };
    this.turntables.push(tt);
    return tt;
  }

  // Which turntable track (if any) a bridge end is lined up with. End B points along the bridge angle.
  alignedTrack(tt, bridgeEnd) {
    const a = tt.bridge.angle + (bridgeEnd === 1 ? 0 : Math.PI);
    return tt.tracks.find((tr) => Math.abs(angleDiff(tr.angle, a)) < 0.003) || null;
  }

  // The next thing that happens when moving from (path, s) in direction dir: points to take,
  // points we trail through, or the end of the path. Returns null for a closed path with nothing ahead.
  nextEvent(path, s, dir, skip, facingAll) {
    let best = null;
    const consider = (dist, ev) => {
      if (dist < 0) return;
      if (!best || dist < best.dist) best = { dist, ...ev };
    };
    for (const j of path.taps) {
      if (j === skip) continue;
      let d = (j.s - s) * dir;
      if (path.closed) {
        d %= path.length;
        if (d < 0) d += path.length;
      }
      if (d < -1e-9) continue;
      if (j.dir === dir) {
        if (j.state === 'branch' || facingAll) consider(d, { type: 'facing', j });
      } else consider(d, { type: 'trailing', j });
    }
    if (!path.closed) consider(dir > 0 ? path.length - s : s, { type: 'end', end: dir > 0 ? 1 : 0 });
    return best;
  }

  // Where you end up after leaving a path end, or null if you can't go on (buffers, turntable not lined up).
  leave(path, end, live) {
    const info = path.ends[end];
    if (!info || info.type === 'buffer') return null;
    if (info.type === 'junction') {
      const j = info.j;
      if (live) j.state = 'branch';
      return { path: j.host, s: j.s, dir: -j.dir, from: j };
    }
    if (info.type === 'turntable') {
      const tt = info.tt;
      for (const be of [0, 1]) {
        if (this.alignedTrack(tt, be) === info.track) {
          const b = tt.bridge;
          return be === 1 ? { path: b, s: b.length, dir: -1 } : { path: b, s: 0, dir: 1 };
        }
      }
      return null;
    }
    if (info.type === 'bridge') {
      const tr = this.alignedTrack(info.tt, info.end);
      if (!tr) return null;
      return tr.end === 0 ? { path: tr.path, s: 0, dir: 1 } : { path: tr.path, s: tr.path.length, dir: -1 };
    }
    return null;
  }

  // Walk from (path, s) in direction dir for up to dist metres, following the points.
  // live = true for real train moves: trailing points flip to match.
  // Returns the pieces of track covered ({ path, a, b, d }) and whether we were stopped.
  walk(path, s, dir, dist, live = false, opts = {}) {
    const pieces = [];
    const facing = [];
    let left = dist;
    let skip = opts.skip || null;
    for (let guard = 0; guard < 40; guard++) {
      const ev = this.nextEvent(path, s, dir, skip, opts.facingAll);
      skip = null;
      if (!ev || ev.dist >= left) {
        if (left > 0) pieces.push({ path, a: s, b: s + dir * left, d: dir });
        s += dir * left;
        return { pieces, blocked: false, moved: dist, path, s, dir, facing };
      }
      if (ev.dist > 0) pieces.push({ path, a: s, b: s + dir * ev.dist, d: dir });
      s += dir * ev.dist;
      left -= ev.dist;
      if (ev.type === 'trailing') {
        if (live) ev.j.state = 'main';
        skip = ev.j;
        continue;
      }
      if (ev.type === 'facing') {
        if (opts.facingAll) facing.push({ j: ev.j, at: dist - left });
        if (ev.j.state !== 'branch') {
          skip = ev.j;
          continue;
        }
        const j = ev.j;
        path = j.branch;
        s = j.bEnd === 0 ? 0 : j.branch.length;
        dir = j.bEnd === 0 ? 1 : -1;
        continue;
      }
      // End of the path.
      const next = this.leave(path, ev.end, live);
      if (!next) return { pieces, blocked: true, moved: dist - left, path, s, dir, facing };
      path = next.path;
      s = next.s;
      dir = next.dir;
      skip = next.from || null;
    }
    return { pieces, blocked: true, moved: dist - left, path, s, dir, facing };
  }
}

// The stretch of track a train (or a rake of coaches) is standing on: a chain of pieces from end A to end B.
export class Route {
  constructor(net, segs = []) {
    this.net = net;
    this.segs = segs;
  }

  static on(net, path, a, b) {
    return new Route(net, [{ path, a, b, d: b >= a ? 1 : -1 }]);
  }

  clone() {
    return new Route(
      this.net,
      this.segs.map((g) => ({ ...g })),
    );
  }

  get length() {
    let L = 0;
    for (const g of this.segs) L += Math.abs(g.b - g.a);
    return L;
  }

  reverse() {
    this.segs.reverse();
    for (const g of this.segs) {
      const t = g.a;
      g.a = g.b;
      g.b = t;
      g.d = -g.d;
    }
    return this;
  }

  // The end of the route and the direction pointing away from the route there.
  endB() {
    const g = this.segs[this.segs.length - 1];
    return { path: g.path, s: g.b, dir: g.d };
  }
  endA() {
    const g = this.segs[0];
    return { path: g.path, s: g.a, dir: -g.d };
  }

  pushB(pc) {
    const g = this.segs[this.segs.length - 1];
    if (g && g.path === pc.path && g.d === pc.d) {
      let gap = pc.a - g.b;
      if (pc.path.closed) gap = ((gap % pc.path.length) + pc.path.length * 1.5) % pc.path.length - pc.path.length / 2;
      if (Math.abs(gap) < 1e-6) {
        g.b += pc.b - pc.a;
        return;
      }
    }
    this.segs.push({ ...pc });
  }

  // Grow end B along the track. Returns the walk (with .moved and .blocked).
  extendB(dist, live) {
    const e = this.endB();
    const w = this.net.walk(e.path, e.s, e.dir, dist, live);
    for (const pc of w.pieces) this.pushB(pc);
    return w;
  }
  extendA(dist, live) {
    this.reverse();
    const w = this.extendB(dist, live);
    this.reverse();
    return w;
  }

  // Shrink from end A.
  trimA(dist) {
    while (dist > 1e-9 && this.segs.length) {
      const g = this.segs[0];
      const len = Math.abs(g.b - g.a);
      if (len <= dist && this.segs.length > 1) {
        this.segs.shift();
        dist -= len;
      } else {
        g.a += g.d * Math.min(dist, len);
        dist = 0;
      }
    }
  }
  trimB(dist) {
    this.reverse();
    this.trimA(dist);
    this.reverse();
  }

  // Where along the track a point u metres from end A is.
  at(u) {
    let acc = 0;
    for (let i = 0; i < this.segs.length; i++) {
      const g = this.segs[i];
      const len = Math.abs(g.b - g.a);
      if (u <= acc + len || i === this.segs.length - 1) return { path: g.path, s: g.a + g.d * (u - acc), d: g.d };
      acc += len;
    }
    const g = this.segs[0];
    return { path: g.path, s: g.a, d: g.d };
  }

  point(u, out = new THREE.Vector3()) {
    const p = this.at(u);
    return p.path.point(p.s, 0, 0, out);
  }

  // A new route covering just u0..u1 of this one.
  slice(u0, u1) {
    const r = this.clone();
    r.trimB(Math.max(0, r.length - u1));
    r.trimA(u0);
    return r;
  }

  // Add another route on to end B (it must start where this one ends).
  append(other) {
    for (const g of other.segs) this.pushB(g);
    return this;
  }

  onlyOn(path) {
    return this.segs.every((g) => g.path === path);
  }
  touches(path) {
    return this.segs.some((g) => g.path === path);
  }

  // Distance along the walk to the first bit of this route, or Infinity.
  // walk = result of Network.walk (its pieces in order).
  hitDistance(walk) {
    let acc = 0;
    let best = Infinity;
    for (const pc of walk.pieces) {
      const len = Math.abs(pc.b - pc.a);
      for (const g of this.segs) {
        if (g.path !== pc.path) continue;
        const lo = Math.min(g.a, g.b);
        const hi = Math.max(g.a, g.b);
        const P = pc.path.length;
        let d;
        if (pc.d > 0) {
          let edge = lo;
          if (pc.path.closed) edge = lo + Math.ceil((pc.a - lo) / P) * P;
          // Inside already?
          const inside = pc.path.closed ? ((((pc.a - lo) % P) + P) % P) <= hi - lo : pc.a >= lo && pc.a <= hi;
          d = inside ? 0 : edge - pc.a;
        } else {
          let edge = hi;
          if (pc.path.closed) edge = hi + Math.floor((pc.a - hi) / P) * P;
          const inside = pc.path.closed ? ((((pc.a - lo) % P) + P) % P) <= hi - lo : pc.a >= lo && pc.a <= hi;
          d = inside ? 0 : pc.a - edge;
        }
        if (d >= 0 && d <= len + 1e-6) best = Math.min(best, acc + d);
      }
      if (best < Infinity) return best;
      acc += len;
    }
    return best;
  }
}
