import * as THREE from 'three';
import { clamp, lerp, damp, canvasTexture, EMOJI_FONT, roundRect } from './util.js';
import { LookAround } from './look.js';

// Positions of the power/brake lever. Negative = brake, 0 = off, positive = power.
export const NOTCHES = [-1, -0.66, -0.33, 0, 0.25, 0.5, 0.75, 1];

const PITCH = -0.16; // camera looks slightly down at the desk
const DESK_TILT = 0.61; // radians, desk surface tilted towards the driver
const DESK_CENTRE = new THREE.Vector3(0, -0.388, -0.673);
const WS_BOTTOM = new THREE.Vector3(0, -0.262, -1.14);
const WS_TOP = new THREE.Vector3(0, 0.29, -0.84);

export function iconTexture(emoji, size = 128) {
  return canvasTexture(size, size, (ctx, w, h) => {
    ctx.font = `${Math.round(w * 0.7)}px ${EMOJI_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(emoji, w / 2, h / 2 + w * 0.05);
  });
}

function wiperIconTexture() {
  return canvasTexture(128, 128, (ctx, w, h) => {
    ctx.strokeStyle = '#ffffff';
    ctx.lineCap = 'round';
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.arc(w / 2, h * 0.82, w * 0.4, Math.PI * 1.05, Math.PI * 1.95);
    ctx.stroke();
    ctx.lineWidth = 11;
    ctx.beginPath();
    ctx.moveTo(w / 2, h * 0.82);
    ctx.lineTo(w * 0.28, h * 0.32);
    ctx.stroke();
    ctx.fillStyle = '#7fd3ff';
    for (const [x, y] of [
      [0.66, 0.36],
      [0.78, 0.55],
      [0.56, 0.58],
    ]) {
      ctx.beginPath();
      ctx.arc(w * x, h * y, 7, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

function dialTexture() {
  return canvasTexture(512, 512, (ctx, w, h) => {
    const cx = w / 2;
    const cy = h / 2;
    ctx.fillStyle = '#10161d';
    ctx.beginPath();
    ctx.arc(cx, cy, 250, 0, Math.PI * 2);
    ctx.fill();
    // Coloured band: green, yellow, red.
    const band = (a0, a1, col) => {
      ctx.strokeStyle = col;
      ctx.lineWidth = 26;
      ctx.beginPath();
      ctx.arc(cx, cy, 205, a0 - Math.PI / 2, a1 - Math.PI / 2);
      ctx.stroke();
    };
    const ang = (v) => ((-120 + (240 * v) / 120) * Math.PI) / 180;
    band(ang(0), ang(60), '#2ecc71');
    band(ang(60), ang(90), '#f1c40f');
    band(ang(90), ang(120), '#e74c3c');
    ctx.strokeStyle = '#fff';
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 50px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let v = 0; v <= 120; v += 10) {
      const a = ang(v);
      const major = v % 20 === 0;
      const r0 = major ? 160 : 175;
      ctx.lineWidth = major ? 9 : 5;
      ctx.beginPath();
      ctx.moveTo(cx + Math.sin(a) * r0, cy - Math.cos(a) * r0);
      ctx.lineTo(cx + Math.sin(a) * 192, cy - Math.cos(a) * 192);
      ctx.stroke();
      if (major) ctx.fillText(String(v), cx + Math.sin(a) * 118, cy - Math.cos(a) * 118);
    }
    ctx.font = 'bold 34px sans-serif';
    ctx.fillStyle = '#9fb3c8';
    ctx.fillText('km/h', cx, cy + 120);
  });
}

function leverLabelTexture() {
  return canvasTexture(160, 512, (ctx, w, h) => {
    ctx.fillStyle = '#2a3037';
    roundRect(ctx, 0, 0, w, h, 24);
    ctx.fill();
    // Top half green (go), bottom half red (stop).
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#2ecc71');
    g.addColorStop(0.42, '#1e5631');
    g.addColorStop(0.5, '#555');
    g.addColorStop(0.58, '#6b1e1e');
    g.addColorStop(1, '#e74c3c');
    ctx.fillStyle = g;
    roundRect(ctx, 14, 14, w - 28, h - 28, 18);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 54px sans-serif';
    ctx.fillText('GO', w / 2, 70);
    ctx.font = 'bold 40px sans-serif';
    ctx.fillText('STOP', w / 2, h - 66);
    ctx.font = 'bold 60px sans-serif';
    ctx.fillText('▲', w / 2, 140);
    ctx.fillText('▼', w / 2, h - 135);
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.fillRect(18, h / 2 - 4, w - 36, 8);
  });
}

export function reverserTexture() {
  return canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#20262d';
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, 124, 0, Math.PI * 2);
    ctx.fill();
    const arrow = (y, dir, col) => {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(w / 2, y - dir * 44);
      ctx.lineTo(w / 2 + 34, y);
      ctx.lineTo(w / 2 + 13, y);
      ctx.lineTo(w / 2 + 13, y + dir * 26);
      ctx.lineTo(w / 2 - 13, y + dir * 26);
      ctx.lineTo(w / 2 - 13, y);
      ctx.lineTo(w / 2 - 34, y);
      ctx.closePath();
      ctx.fill();
    };
    arrow(58, 1, '#2ecc71');
    arrow(h - 58, -1, '#f39c12');
  });
}

export class Cab {
  constructor(camera, accentHex) {
    this.camera = camera;
    this.rig = new THREE.Group();
    this.sway = new THREE.Group();
    this.rig.add(this.sway);
    this.sway.add(camera);
    camera.position.set(0, 0, 0);
    this.look = new LookAround(camera, { basePitch: PITCH, yawMax: 1.0, pitchMin: -0.35, pitchMax: 0.25 });
    this.type = 'electric';

    this.controls = {};
    this.hitMeshes = [];
    this.active = new Map();
    this.raycaster = new THREE.Raycaster();
    this.time = 0;
    this.hint = null;
    this.onAction = () => {};

    this.mats = {
      wall: new THREE.MeshLambertMaterial({ color: 0xc9cfd4, emissive: 0x3a4148 }),
      header: new THREE.MeshLambertMaterial({ color: 0xb4bcc4, emissive: 0x4a525a }),
      pillar: new THREE.MeshLambertMaterial({ color: 0x2b3038 }),
      dash: new THREE.MeshLambertMaterial({ color: 0x2a2f36 }),
      desk: new THREE.MeshLambertMaterial({ color: 0x4f5964 }),
      bezel: new THREE.MeshLambertMaterial({ color: 0x1c1f24 }),
      metal: new THREE.MeshPhongMaterial({ color: 0xb8bec5, shininess: 90 }),
      accent: new THREE.MeshLambertMaterial({ color: accentHex }),
      hidden: new THREE.MeshBasicMaterial({ visible: false }),
      hint: new THREE.MeshBasicMaterial({ color: 0xfff35c, transparent: true, opacity: 0, depthWrite: false }),
    };

    this.buildShell();
    this.desk = new THREE.Group();
    this.desk.position.copy(DESK_CENTRE);
    this.desk.rotation.x = DESK_TILT;
    this.sway.add(this.desk);
    this.buildDesk();
    this.buildWipers();

    this.cabLight = new THREE.PointLight(0xfff0d0, 0, 4, 1.5);
    this.cabLight.position.set(0, 0.45, -0.35);
    this.sway.add(this.cabLight);
  }

  setAccent(hex) {
    this.mats.accent.color.set(hex);
  }

  // A box stretched between two points.
  beam(a, b, w, d, mat) {
    const len = a.distanceTo(b);
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, len, d), mat);
    m.position.addVectors(a, b).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    this.sway.add(m);
    return m;
  }

  addBox(w, h, d, x, y, z, mat, parent = this.sway) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  }

  buildShell() {
    const m = this.mats;
    const W = 1.17;
    // Dashboard top between the desk and the windscreen.
    this.addBox(W * 2, 0.03, 0.26, 0, -0.262, -1.03, m.dash);
    this.addBox(2.2, 0.035, 0.035, 0, WS_BOTTOM.y, WS_BOTTOM.z, m.bezel);
    // Header above the windscreen and the roof.
    this.addBox(2.6, 0.5, 0.9, 0, WS_TOP.y + 0.25, WS_TOP.z + 0.45, m.header);
    this.addBox(2.1, 0.04, 0.05, 0, WS_TOP.y, WS_TOP.z, m.bezel);
    this.addBox(2.5, 0.06, 0.14, 0, WS_TOP.y + 0.04, WS_TOP.z + 0.04, m.accent);
    // Pillars either side of the windscreen.
    for (const s of [-1, 1]) {
      this.beam(new THREE.Vector3(s * 1.1, WS_BOTTOM.y - 0.02, WS_BOTTOM.z), new THREE.Vector3(s * 1.02, WS_TOP.y + 0.02, WS_TOP.z), 0.16, 0.12, m.pillar);
      // Side walls with a window between sill and roof.
      this.addBox(0.06, 1.0, 1.7, s * W, WS_BOTTOM.y - 0.5, -0.3, m.wall);
      this.addBox(0.06, 0.5, 1.7, s * W, WS_TOP.y + 0.25, -0.3, m.wall);
      this.addBox(0.07, 0.05, 1.7, s * (W - 0.02), WS_BOTTOM.y + 0.01, -0.3, m.accent);
      // Window frame post behind the side window.
      this.addBox(0.08, 0.6, 0.08, s * W, 0.02, 0.35, m.pillar);
    }
    // Faint windscreen glass.
    const glassH = WS_BOTTOM.distanceTo(WS_TOP);
    this.glass = new THREE.Group();
    this.glass.position.copy(WS_BOTTOM);
    this.glass.rotation.x = Math.atan2(WS_TOP.z - WS_BOTTOM.z, WS_TOP.y - WS_BOTTOM.y);
    this.sway.add(this.glass);
    this.glassH = glassH;
    const pane = new THREE.Mesh(
      new THREE.PlaneGeometry(2.1, glassH).translate(0, glassH / 2, 0),
      new THREE.MeshBasicMaterial({ color: 0xa8d4f0, transparent: true, opacity: 0.07, depthWrite: false }),
    );
    this.glass.add(pane);
  }

  // ---------- Controls ----------

  addHit(control, geo, x, y, z) {
    const hit = new THREE.Mesh(geo, this.mats.hidden);
    hit.position.set(x, y, z);
    hit.userData.control = control;
    control.group.add(hit);
    this.hitMeshes.push(hit);
  }

  addHintRing(control, r) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(r, r + 0.018, 40).rotateX(-Math.PI / 2), this.mats.hint.clone());
    ring.position.y = 0.004;
    control.group.add(ring);
    control.ring = ring;
  }

  makeGroup(name, type, x, z) {
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    this.desk.add(group);
    const c = { name, type, group, baseX: x, z, pressed: false, value: 0, on: false };
    this.controls[name] = c;
    return c;
  }

  addButton(name, x, z, r, colour, icon, { momentary = false } = {}) {
    const c = this.makeGroup(name, 'button', x, z);
    c.momentary = momentary;
    const bezel = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.25, r * 1.32, 0.022, 32), this.mats.bezel);
    bezel.position.y = 0.011;
    c.group.add(bezel);
    c.cap = new THREE.Group();
    c.cap.position.y = 0.022;
    c.group.add(c.cap);
    c.capMat = new THREE.MeshPhongMaterial({ color: colour, emissive: colour, emissiveIntensity: 0.18, shininess: 80 });
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.02, 0.036, 32), c.capMat);
    cap.position.y = 0.018;
    c.cap.add(cap);
    const iconMesh = new THREE.Mesh(
      new THREE.CircleGeometry(r * 0.82, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: typeof icon === 'string' ? iconTexture(icon) : icon, transparent: true, depthWrite: false }),
    );
    iconMesh.position.y = 0.037;
    c.cap.add(iconMesh);
    this.addHit(c, new THREE.CylinderGeometry(r * 1.6, r * 1.6, 0.12, 16), 0, 0.05, 0);
    this.addHintRing(c, r * 1.4);
    return c;
  }

  addSwitch(name, x, z, icon) {
    const c = this.makeGroup(name, 'switch', x, z);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.014, 0.095), this.mats.bezel);
    plate.position.y = 0.007;
    c.group.add(plate);
    c.pivot = new THREE.Group();
    c.pivot.position.y = 0.014;
    c.group.add(c.pivot);
    const bat = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.011, 0.065, 10).translate(0, 0.0325, 0), this.mats.metal);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.017, 14, 10), this.mats.metal);
    tip.position.y = 0.067;
    c.pivot.add(bat, tip);
    c.pivot.rotation.x = 0.55;
    c.ledMat = new THREE.MeshBasicMaterial({ color: 0x1a3320 });
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.009, 10, 8), c.ledMat);
    led.position.set(0, 0.012, 0.058);
    c.group.add(led);
    const label = new THREE.Mesh(
      new THREE.PlaneGeometry(0.075, 0.075).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: typeof icon === 'string' ? iconTexture(icon) : icon, transparent: true, depthWrite: false }),
    );
    label.position.set(-0.075, 0.002, 0);
    c.group.add(label);
    this.addHit(c, new THREE.BoxGeometry(0.2, 0.15, 0.16), -0.03, 0.05, 0);
    this.addHintRing(c, 0.07);
    return c;
  }

  buildDesk() {
    const m = this.mats;
    // Desk surface.
    this.addBox(2.34, 0.03, 0.52, 0, -0.015, 0, m.desk, this.desk);
    this.addBox(2.34, 0.034, 0.014, 0, -0.012, -0.255, m.accent, this.desk);

    // Power / brake lever.
    const lever = this.makeGroup('lever', 'lever', -0.43, -0.085);
    lever.value = 0;
    lever.shown = 0;
    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.006, 0.3), m.bezel);
    slot.position.y = 0.003;
    lever.group.add(slot);
    const labels = new THREE.Mesh(new THREE.PlaneGeometry(0.085, 0.3).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: leverLabelTexture() }));
    labels.position.set(0.075, 0.002, 0);
    lever.group.add(labels);
    lever.pivot = new THREE.Group();
    lever.pivot.position.y = -0.25;
    lever.group.add(lever.pivot);
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.014, 0.36, 10).translate(0, 0.18, 0), m.metal);
    lever.knobMat = new THREE.MeshPhongMaterial({ color: 0xe02a2a, emissive: 0xe02a2a, emissiveIntensity: 0.15, shininess: 100 });
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.042, 20, 14), lever.knobMat);
    knob.position.y = 0.37;
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.09, 12).rotateZ(Math.PI / 2), lever.knobMat);
    grip.position.y = 0.35;
    lever.pivot.add(stick, knob, grip);
    lever.knob = knob;
    this.addHit(lever, new THREE.BoxGeometry(0.24, 0.34, 0.42), 0, 0.12, 0);
    this.addHintRing(lever, 0.07);
    lever.ring.position.z = -0.12;

    // Direction knob (forwards / backwards).
    const rev = this.makeGroup('reverser', 'knob', -0.26, -0.15);
    rev.on = true; // true = forwards
    const plate = new THREE.Mesh(new THREE.CircleGeometry(0.062, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: reverserTexture() }));
    plate.position.y = 0.002;
    rev.group.add(plate);
    rev.handle = new THREE.Group();
    rev.group.add(rev.handle);
    rev.handleMat = new THREE.MeshPhongMaterial({ color: 0xf5f5f5, shininess: 60 });
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.025, 0.03, 16), rev.handleMat);
    hub.position.y = 0.015;
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.028, 0.075), rev.handleMat);
    bar.position.set(0, 0.028, -0.02);
    const point = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.03, 4).rotateX(-Math.PI / 2), rev.handleMat);
    point.position.set(0, 0.028, -0.07);
    rev.handle.add(hub, bar, point);
    rev.angle = 0;
    this.addHit(rev, new THREE.CylinderGeometry(0.09, 0.09, 0.12, 16), 0, 0.05, 0);
    this.addHintRing(rev, 0.07);

    // Speedometer.
    const speedo = new THREE.Group();
    speedo.position.set(-0.1, 0, -0.15);
    this.desk.add(speedo);
    this.speedoGroup = speedo;
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.084, 0.088, 0.016, 40), m.bezel);
    rim.position.y = 0.008;
    const face = new THREE.Mesh(new THREE.CircleGeometry(0.076, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: dialTexture() }));
    face.position.y = 0.0165;
    this.needle = new THREE.Group();
    this.needle.position.y = 0.019;
    const needle = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.003, 0.064).translate(0, 0, -0.026), new THREE.MeshBasicMaterial({ color: 0xff5533 }));
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.006, 12), new THREE.MeshBasicMaterial({ color: 0xdddddd }));
    this.needle.add(needle, cap);
    speedo.add(rim, face, this.needle);

    // Driver's screen.
    const dmi = new THREE.Group();
    dmi.position.set(0.12, 0, -0.15);
    this.desk.add(dmi);
    this.dmiGroup = dmi;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.02, 0.16), m.bezel);
    frame.position.y = 0.01;
    this.dmiCanvas = document.createElement('canvas');
    this.dmiCanvas.width = 640;
    this.dmiCanvas.height = 360;
    this.dmiTex = new THREE.CanvasTexture(this.dmiCanvas);
    this.dmiTex.colorSpace = THREE.SRGBColorSpace;
    this.dmiTex.anisotropy = 4;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.25, 0.14).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: this.dmiTex }));
    screen.position.y = 0.0205;
    dmi.add(frame, screen);

    // Switches.
    this.addSwitch('headlights', 0.37, -0.13, '🔦');
    this.addSwitch('wipers', 0.56, -0.13, wiperIconTexture());

    // Push buttons.
    this.addButton('doors', -0.25, 0.03, 0.05, 0x27ae60, '🚪');
    this.addButton('bell', -0.11, 0.03, 0.05, 0x2e86de, '🔔', { momentary: true });
    this.addButton('announce', 0.03, 0.03, 0.05, 0xf39c12, '📢', { momentary: true });
    this.addSwitch('cablight', 0.23, 0.04, '💡');
    this.addButton('horn', 0.41, 0.03, 0.075, 0xf1c40f, '📯', { momentary: true });
  }

  // Spread the controls out on wide screens, squeeze them on narrow ones.
  layout(aspect) {
    const hfov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * aspect);
    const halfW = 0.64 * Math.tan(hfov / 2);
    const k = clamp(halfW / 0.5, 0.86, 1.5);
    for (const c of Object.values(this.controls)) c.group.position.x = c.baseX * k;
    this.speedoGroup.position.x = -0.1 * k;
    this.dmiGroup.position.x = 0.12 * k;
  }

  // ---------- Wipers and rain drops ----------

  buildWipers() {
    const len = Math.min(0.55, this.glassH * 0.92);
    this.wiperLen = len;
    this.wipers = [];
    const mat = new THREE.MeshLambertMaterial({ color: 0x111111 });
    for (const x of [-0.52, 0.42]) {
      const pivot = new THREE.Group();
      pivot.position.set(x, 0.03, -0.012);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.016, len, 0.012).translate(0, len / 2, 0), mat);
      pivot.add(arm);
      this.glass.add(pivot);
      this.wipers.push(pivot);
    }
    this.wiperAngle = -Math.PI / 2;
    this.wiperPhase = 0;
    this.wipersOn = false;

    this.maxDrops = 260;
    this.drops = [];
    this.dropMesh = new THREE.InstancedMesh(
      new THREE.CircleGeometry(1, 10),
      new THREE.MeshBasicMaterial({ color: 0xdff3ff, transparent: true, opacity: 0.55, depthWrite: false }),
      this.maxDrops,
    );
    this.dropMesh.count = 0;
    this.dropMesh.frustumCulled = false;
    this.glass.add(this.dropMesh);
  }

  updateWipers(dt, raining) {
    const prev = this.wiperAngle;
    if (this.wipersOn || this.wiperPhase % (Math.PI * 2) > 0.05) {
      this.wiperPhase += dt * 2.6;
      if (!this.wipersOn && this.wiperPhase % (Math.PI * 2) < 0.1) this.wiperPhase = 0;
    }
    const sweep = 0.5 - 0.5 * Math.cos(this.wiperPhase);
    this.wiperAngle = -Math.PI / 2 + sweep * (Math.PI * 0.55);
    for (const w of this.wipers) w.rotation.z = this.wiperAngle;

    // New drops land on the glass.
    let changed = false;
    if (raining > 0.05 && this.drops.length < this.maxDrops && Math.random() < raining * dt * 40) {
      this.drops.push({ x: (Math.random() - 0.5) * 2.0, y: 0.04 + Math.random() * (this.glassH - 0.08), r: 0.005 + Math.random() * 0.01 });
      changed = true;
    }
    // Wipers sweep drops away.
    const lo = Math.min(prev, this.wiperAngle) - 0.02;
    const hi = Math.max(prev, this.wiperAngle) + 0.02;
    if (hi - lo > 0.045) {
      const before = this.drops.length;
      this.drops = this.drops.filter((d) => {
        for (const w of this.wipers) {
          const rx = d.x - w.position.x;
          const ry = d.y - w.position.y;
          if (Math.hypot(rx, ry) > this.wiperLen) continue;
          const a = Math.atan2(-rx, ry);
          if (a >= lo && a <= hi) return false;
        }
        return true;
      });
      if (this.drops.length !== before) changed = true;
    }
    if (!raining && this.drops.length && Math.random() < dt * 2) {
      this.drops.shift();
      changed = true;
    }
    if (changed) {
      const m = new THREE.Matrix4();
      this.drops.forEach((d, i) => {
        m.makeScale(d.r, d.r * 1.15, 1).setPosition(d.x, d.y, -0.004);
        this.dropMesh.setMatrixAt(i, m);
      });
      this.dropMesh.count = this.drops.length;
      this.dropMesh.instanceMatrix.needsUpdate = true;
    }
  }

  // ---------- Input ----------

  pick(clientX, clientY, w, h) {
    const ndc = new THREE.Vector2((clientX / w) * 2 - 1, -(clientY / h) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.hitMeshes, false);
    return hits.length ? hits[0].object.userData.control : null;
  }

  pointerDown(e, w, h) {
    const c = this.pick(e.clientX, e.clientY, w, h);
    if (!c) return false;
    this.active.set(e.pointerId, { c, startY: e.clientY, startX: e.clientX, startValue: c.value, moved: 0 });
    if (c.type === 'lever') {
      // nothing until it moves
    } else if (c.type === 'button') {
      c.pressed = true;
      this.onAction(c.name, true);
    } else if (c.type === 'switch' || c.type === 'knob') {
      this.onAction(c.name);
    }
    return true;
  }

  pointerMove(e, w, h) {
    const a = this.active.get(e.pointerId);
    if (!a) return false;
    a.moved = Math.max(a.moved, Math.hypot(e.clientX - a.startX, e.clientY - a.startY));
    if (a.c.type === 'lever') {
      const raw = a.startValue + (a.startY - e.clientY) / (h * 0.2);
      this.setLever(nearestNotch(clamp(raw, -1, 1)));
    }
    return true;
  }

  pointerUp(e, w, h) {
    const a = this.active.get(e.pointerId);
    if (!a) return false;
    this.active.delete(e.pointerId);
    if (a.c.type === 'lever' && a.moved < 8) {
      // A tap: nudge the lever one notch towards where you tapped.
      const knob = a.c.knob.getWorldPosition(new THREE.Vector3()).project(this.camera);
      const knobY = (-knob.y * 0.5 + 0.5) * h;
      this.stepLever(e.clientY < knobY ? 1 : -1);
    }
    if (a.c.type === 'button') {
      a.c.pressed = false;
      this.onAction(a.c.name, false);
    }
    return true;
  }

  setLever(v) {
    const c = this.controls.lever;
    if (v !== c.value) {
      const crossedZero = (c.value < 0 && v >= 0) || (c.value > 0 && v <= 0);
      c.value = v;
      this.onAction('lever', v, crossedZero);
    }
  }

  // The power slider in the outside view: -1 = full brake, 0 = off, 1 = full power.
  setPower(v) {
    this.setLever(nearestNotch(v));
  }

  stepLever(dir) {
    const i = NOTCHES.indexOf(nearestNotch(this.controls.lever.value));
    this.setLever(NOTCHES[clamp(i + dir, 0, NOTCHES.length - 1)]);
  }

  get lever() {
    return this.controls.lever.value;
  }

  // How hard to pull and how hard to brake, from the one combined lever.
  // Back to how the cab starts: lever in the middle.
  resetControls() {
    this.controls.lever.value = 0;
  }

  drive() {
    const v = this.controls.lever.value;
    return { power: Math.max(0, v), brake: Math.max(0, -v) };
  }

  // ---------- Per-frame ----------

  setStates(s) {
    const c = this.controls;
    c.headlights.on = s.headlights;
    c.wipers.on = s.wipers;
    c.cablight.on = s.cabLight;
    c.reverser.on = s.forward;
    c.doors.lit = s.doorsOpen;
    this.wipersOn = s.wipers;
    this.cabLight.intensity = s.cabLight ? 2.2 : 0;
  }

  setHint(name) {
    this.hint = name;
  }

  update(dt, info) {
    this.time += dt;
    this.look.update(dt);
    const c = this.controls;
    // Lever follows its notch smoothly.
    const lv = c.lever;
    lv.shown = damp(lv.shown, lv.value, 18, dt);
    lv.pivot.rotation.x = -lv.shown * 0.37;
    lv.knobMat.emissiveIntensity = 0.15;

    for (const ctl of Object.values(c)) {
      if (ctl.type === 'button') {
        const target = ctl.pressed ? -0.014 : 0;
        ctl.cap.position.y = damp(ctl.cap.position.y, 0.022 + target, 30, dt);
        ctl.capMat.emissiveIntensity = ctl.pressed || ctl.lit ? 0.85 : 0.18;
      }
      if (ctl.type === 'switch') {
        ctl.pivot.rotation.x = damp(ctl.pivot.rotation.x, ctl.on ? -0.55 : 0.55, 25, dt);
        ctl.ledMat.color.set(ctl.on ? 0x3dff7a : 0x1a3320);
      }
      if (ctl.ring) {
        const want = this.hint === ctl.name;
        const pulse = 0.5 + 0.5 * Math.sin(this.time * 6);
        ctl.ring.material.opacity = damp(ctl.ring.material.opacity, want ? 0.35 + 0.6 * pulse : 0, 10, dt);
        ctl.ring.scale.setScalar(want ? 1 + pulse * 0.25 : 1);
      }
    }
    // Direction knob turns to point the way the train will go.
    const rv = c.reverser;
    rv.angle = damp(rv.angle, rv.on ? 0 : Math.PI, 14, dt);
    rv.handle.rotation.y = rv.angle;

    // Speedometer needle: 0..120 km/h across 240 degrees.
    const kmh = clamp(info.speed * 3.6, 0, 120);
    const target = -THREE.MathUtils.degToRad(-120 + (240 * kmh) / 120);
    this.needle.rotation.y = damp(this.needle.rotation.y, target, 8, dt);

    this.updateWipers(dt, info.rain);

    // Gentle rocking as the train rolls along.
    const v = info.speed;
    const k = Math.min(1, v / 20);
    this.bounce = (this.bounce || 0) * Math.exp(-dt * 9);
    if (info.joint) this.bounce -= 0.006 * k;
    const shake = Math.sin(this.time * 11.3) * 0.0012 * k + Math.sin(this.time * 17.1) * 0.0007 * k;
    this.sway.position.y = this.bounce + shake;
    this.sway.rotation.z = damp(this.sway.rotation.z, clamp(-info.curvature * v * v * 0.02, -0.025, 0.025) + Math.sin(this.time * 1.7) * 0.003 * k, 3, dt);
    this.sway.rotation.x = damp(this.sway.rotation.x, clamp(-info.accel * 0.006, -0.01, 0.01), 3, dt);
  }

  drawDMI(d) {
    const ctx = this.dmiCanvas.getContext('2d');
    const W = this.dmiCanvas.width;
    const H = this.dmiCanvas.height;
    ctx.fillStyle = '#0c1724';
    ctx.fillRect(0, 0, W, H);
    // Next station.
    ctx.textBaseline = 'middle';
    ctx.font = `44px ${EMOJI_FONT}`;
    ctx.textAlign = 'left';
    ctx.fillText(d.atStation ? '🚉' : '➡️', 20, 46);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 46px sans-serif';
    ctx.fillText(d.station, 84, 48);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#8fd3ff';
    ctx.font = 'bold 40px sans-serif';
    ctx.fillText(d.distance, W - 20, 48);
    // Progress bar to the next stop.
    ctx.fillStyle = '#1f3349';
    roundRect(ctx, 20, 88, W - 40, 22, 11);
    ctx.fill();
    ctx.fillStyle = d.progressColour;
    roundRect(ctx, 20, 88, Math.max(22, (W - 40) * d.progress), 22, 11);
    ctx.fill();
    // Big speed.
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 110px sans-serif';
    ctx.fillText(String(d.kmh), 24, 186);
    const sw = ctx.measureText(String(d.kmh)).width;
    ctx.font = 'bold 34px sans-serif';
    ctx.fillStyle = '#9fb3c8';
    ctx.fillText('km/h', 36 + sw, 206);
    // Passengers and stars.
    ctx.textAlign = 'right';
    ctx.font = `bold 44px ${EMOJI_FONT}`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(`🧑 ${d.onboard}`, W - 24, 160);
    ctx.fillText(`⭐ ${d.stars}`, W - 24, 222);
    // Message line.
    if (d.message) {
      ctx.fillStyle = d.messageBg || '#f1c40f';
      roundRect(ctx, 14, 262, W - 28, 84, 18);
      ctx.fill();
      ctx.fillStyle = '#10161d';
      ctx.textAlign = 'center';
      ctx.font = `bold 42px ${EMOJI_FONT}`;
      ctx.fillText(d.message, W / 2, 306);
    }
    this.dmiTex.needsUpdate = true;
  }
}

export function nearestNotch(v) {
  let best = NOTCHES[0];
  for (const n of NOTCHES) if (Math.abs(n - v) < Math.abs(best - v)) best = n;
  return best;
}
