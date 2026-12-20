import { clamp, damp, smoothstep } from './util.js';

// Drag to look around the cab, within limits so you can't get lost.
// In the steam cab, looking far to one side leans you out of the window
// to watch the wheels and rods.
export class LookAround {
  constructor(camera, { basePitch = 0, yawMax = 1, pitchMin = -0.4, pitchMax = 0.3, lean = 0 } = {}) {
    this.camera = camera;
    this.basePitch = basePitch;
    this.yawMax = yawMax;
    this.pitchMin = pitchMin;
    this.pitchMax = pitchMax;
    this.leanDist = lean;
    this.yaw = 0; // where we want to look (+ = left)
    this.pitch = 0; // (+ = up)
    this.cy = 0; // smoothed
    this.cp = 0;
    this.drag = null;
    this.leanAmount = 0;
    camera.rotation.order = 'YXZ';
    this.apply();
  }

  start(e) {
    this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, yaw: this.yaw, pitch: this.pitch };
  }

  move(e, w, h) {
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return false;
    // Drag the view, like moving a photo with your finger.
    this.yaw = clamp(d.yaw + ((e.clientX - d.x) / w) * 2.6, -this.yawMax, this.yawMax);
    this.pitch = clamp(d.pitch + ((e.clientY - d.y) / h) * 1.5, this.pitchMin, this.pitchMax);
    return true;
  }

  end(e) {
    if (this.drag && this.drag.id === e.pointerId) this.drag = null;
  }

  recentre() {
    this.yaw = 0;
    this.pitch = 0;
    this.drag = null;
  }

  get away() {
    return Math.abs(this.yaw) > 0.15 || Math.abs(this.pitch) > 0.12;
  }

  update(dt) {
    this.cy = damp(this.cy, this.yaw, 10, dt);
    this.cp = damp(this.cp, this.pitch, 10, dt);
    this.apply();
  }

  apply() {
    const cam = this.camera;
    let yaw = this.cy;
    let pitch = this.basePitch + this.cp;
    let L = 0;
    if (this.leanDist) {
      // Past about 40 degrees, lean out of the side window and look forwards along the engine.
      const a = Math.abs(this.cy);
      L = smoothstep(0.7, this.yawMax, a);
      const side = Math.sign(this.cy);
      yaw = this.cy * (1 - L) - side * 0.1 * L;
      pitch -= 0.2 * L;
      cam.position.set(-side * this.leanDist * L, -0.2 * L, -0.4 * L);
    }
    this.leanAmount = L;
    cam.rotation.set(pitch, yaw, 0);
  }
}
