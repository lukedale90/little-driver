import * as THREE from 'three';
import { clamp, lerp, damp, canvasTexture, EMOJI_FONT } from './util.js';
import { LookAround } from './look.js';
import { iconTexture, reverserTexture } from './cab.js';

// Inside the steam engine's cab. The camera sits at the origin looking along -Z,
// +X is to the right, +Y is up. The firebox (the "backhead") is straight ahead.

const PITCH = -0.34;
const FACE_Z = -1.0; // front face of the backhead
const FRONT_Z = -1.2; // cab front wall
const FLOOR_Y = -1.7;
const ROOF_Y = 0.7;
const DOOR = { x: 0, y: -0.8, rx: 0.21, ry: 0.16 };

export const REG_NOTCHES = [0, 0.25, 0.5, 0.75, 1];
export const BRAKE_NOTCHES = [0, 0.33, 0.66, 1];

const nearest = (list, v) => list.reduce((best, n) => (Math.abs(n - v) < Math.abs(best - v) ? n : best), list[0]);
const V = new THREE.Vector3();

function woodTexture() {
  const tex = canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#8a5a34';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 8; i++) {
      const x = (i * w) / 8;
      ctx.fillStyle = i % 2 ? 'rgba(255,220,170,0.08)' : 'rgba(60,30,10,0.12)';
      ctx.fillRect(x, 0, w / 8, h);
      ctx.fillStyle = 'rgba(40,20,8,0.55)';
      ctx.fillRect(x, 0, 2, h);
    }
    ctx.strokeStyle = 'rgba(50,25,10,0.18)';
    for (let i = 0; i < 40; i++) {
      const x = Math.random() * w;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.bezierCurveTo(x + 6, h * 0.3, x - 6, h * 0.6, x + 3, h);
      ctx.stroke();
    }
  });
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  return tex;
}

function fireTexture() {
  const tex = canvasTexture(256, 256, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h * 0.75, 10, w / 2, h * 0.6, w * 0.7);
    g.addColorStop(0, '#fff6c0');
    g.addColorStop(0.25, '#ffc23a');
    g.addColorStop(0.55, '#ff6a10');
    g.addColorStop(1, '#5a0d00');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    // Flame tongues.
    for (let i = 0; i < 14; i++) {
      const x = Math.random() * w;
      const top = h * (0.05 + Math.random() * 0.4);
      ctx.fillStyle = i % 2 ? 'rgba(255,230,120,0.55)' : 'rgba(255,150,30,0.5)';
      ctx.beginPath();
      ctx.moveTo(x - 22, h);
      ctx.quadraticCurveTo(x - 18, h * 0.55, x, top);
      ctx.quadraticCurveTo(x + 18, h * 0.55, x + 22, h);
      ctx.fill();
    }
    // Glowing coals along the bottom.
    for (let i = 0; i < 26; i++) {
      ctx.fillStyle = Math.random() < 0.5 ? '#3a0c02' : '#ff8a1c';
      ctx.beginPath();
      ctx.arc(Math.random() * w, h * (0.85 + Math.random() * 0.15), 8 + Math.random() * 10, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

function gaugeTexture(kind) {
  return canvasTexture(256, 256, (ctx, w, h) => {
    const cx = w / 2;
    const cy = h / 2;
    ctx.fillStyle = '#f5edd6';
    ctx.beginPath();
    ctx.arc(cx, cy, 126, 0, Math.PI * 2);
    ctx.fill();
    const ang = (v) => ((-135 + 270 * v) * Math.PI) / 180;
    const band = (a, b, col) => {
      ctx.strokeStyle = col;
      ctx.lineWidth = 20;
      ctx.beginPath();
      ctx.arc(cx, cy, 98, ang(a) - Math.PI / 2, ang(b) - Math.PI / 2);
      ctx.stroke();
    };
    if (kind === 'pressure') {
      band(0, 0.3, '#e74c3c');
      band(0.3, 0.55, '#f1c40f');
      band(0.55, 0.94, '#2ecc71');
      band(0.94, 1, '#c0392b');
    } else {
      band(0, 1, '#d6c9a4');
    }
    ctx.strokeStyle = '#222';
    ctx.fillStyle = '#222';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const steps = 10;
    for (let i = 0; i <= steps; i++) {
      const a = ang(i / steps);
      const major = i % 2 === 0;
      ctx.lineWidth = major ? 6 : 3;
      ctx.beginPath();
      ctx.moveTo(cx + Math.sin(a) * (major ? 76 : 84), cy - Math.cos(a) * (major ? 76 : 84));
      ctx.lineTo(cx + Math.sin(a) * 108, cy - Math.cos(a) * 108);
      ctx.stroke();
      if (kind === 'speed' && major) {
        ctx.font = 'bold 26px Georgia, serif';
        ctx.fillText(String(i * 10), cx + Math.sin(a) * 56, cy - Math.cos(a) * 56);
      }
    }
    ctx.font = kind === 'pressure' ? `40px ${EMOJI_FONT}` : 'bold 22px Georgia, serif';
    ctx.fillText(kind === 'pressure' ? '💨' : 'km/h', cx, cy + 62);
    ctx.lineWidth = 8;
    ctx.strokeStyle = '#3a2a10';
    ctx.beginPath();
    ctx.arc(cx, cy, 124, 0, Math.PI * 2);
    ctx.stroke();
  });
}

function labelTexture(text, colour) {
  return canvasTexture(256, 128, (ctx, w, h) => {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.roundRect?.(8, 8, w - 16, h - 16, 30);
    if (!ctx.roundRect) ctx.rect(8, 8, w - 16, h - 16);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 70px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, w / 2, h / 2 + 4);
  });
}

export class SteamCab {
  constructor(camera, accentHex) {
    this.camera = camera;
    this.type = 'steam';
    this.rig = new THREE.Group();
    this.sway = new THREE.Group();
    this.rig.add(this.sway);
    this.sway.add(camera);
    this.look = new LookAround(camera, { basePitch: PITCH, yawMax: 1.35, pitchMin: -0.45, pitchMax: 0.4, lean: 2.3 });

    this.controls = {};
    this.hitMeshes = [];
    this.active = new Map();
    this.raycaster = new THREE.Raycaster();
    this.time = 0;
    this.hint = null;
    this.onAction = () => {};
    this.fireOpen = 0;
    this.fireTarget = 0;
    this.shovelT = -1; // -1 = resting, 0..1 = shovelling
    this.onSparks = null;

    const wood = woodTexture();
    this.mats = {
      wood: new THREE.MeshLambertMaterial({ map: wood, color: 0xc08a58, emissive: 0x2a1708 }),
      woodDark: new THREE.MeshLambertMaterial({ color: 0x5e3c22, emissive: 0x1c1006 }),
      floor: new THREE.MeshLambertMaterial({ color: 0x4a3322, emissive: 0x120a05 }),
      outer: new THREE.MeshLambertMaterial({ color: 0x1b1d21 }),
      backhead: new THREE.MeshPhongMaterial({ color: 0x2e3136, specular: 0x5a5a5a, shininess: 35, emissive: 0x121316 }),
      iron: new THREE.MeshPhongMaterial({ color: 0x555a62, specular: 0x777777, shininess: 40, emissive: 0x15161a }),
      brass: new THREE.MeshPhongMaterial({ color: 0xd8ab45, specular: 0xfff0b0, shininess: 90, emissive: 0x3a2808 }),
      copper: new THREE.MeshPhongMaterial({ color: 0xc0703a, specular: 0xffc8a0, shininess: 70, emissive: 0x2a1206 }),
      steel: new THREE.MeshPhongMaterial({ color: 0xc4c9cf, specular: 0xffffff, shininess: 100, emissive: 0x1a1a1a }),
      leather: new THREE.MeshLambertMaterial({ color: 0x7a3322, emissive: 0x1a0805 }),
      rope: new THREE.MeshLambertMaterial({ color: 0xe0cfa0, emissive: 0x2a2416 }),
      handle: new THREE.MeshLambertMaterial({ color: 0x9a6433, emissive: 0x2a1608 }),
      coal: new THREE.MeshLambertMaterial({ color: 0x18181b, flatShading: true }),
      accent: new THREE.MeshLambertMaterial({ color: accentHex }),
      fire: new THREE.MeshBasicMaterial({ map: fireTexture() }),
      hole: new THREE.MeshBasicMaterial({ color: 0xc2410c, side: THREE.BackSide }),
      glow: new THREE.MeshBasicMaterial({ color: 0xff7a1a, transparent: true, opacity: 0.9 }),
      glass: new THREE.MeshBasicMaterial({ color: 0xa8d4f0, transparent: true, opacity: 0.05, depthWrite: false }),
      hidden: new THREE.MeshBasicMaterial({ visible: false }),
      hint: new THREE.MeshBasicMaterial({ color: 0xfff35c, transparent: true, opacity: 0, depthWrite: false, depthTest: false }),
    };

    this.buildShell();
    this.buildBackhead();
    this.buildLevers();
    this.buildCords();
    this.buildConsoles();

    this.cabLight = new THREE.PointLight(0xffd9a0, 0, 4.5, 1.3);
    this.cabLight.position.set(0, 0.45, -0.25);
    this.sway.add(this.cabLight);
    this.fireLight = new THREE.PointLight(0xff7a2a, 0, 4.5, 1.2);
    this.fireLight.position.set(0, DOOR.y + 0.05, FACE_Z + 0.25);
    this.sway.add(this.fireLight);
  }

  setAccent(hex) {
    this.mats.accent.color.set(hex);
  }

  add(geo, mat, x = 0, y = 0, z = 0, parent = this.sway) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  }

  box(w, h, d, x, y, z, mat, parent = this.sway) {
    return this.add(new THREE.BoxGeometry(w, h, d), mat, x, y, z, parent);
  }

  // ---------- The cab itself ----------

  buildShell() {
    const m = this.mats;
    // Front wall around the big front window (above the boiler).
    this.box(3.0, 1.25, 0.06, 0, -1.075, FRONT_Z, m.wood);
    this.box(3.0, 0.32, 0.06, 0, 0.54, FRONT_Z, m.wood);
    for (const sd of [-1, 1]) this.box(0.2, 0.83, 0.06, sd * 1.4, -0.035, FRONT_Z, m.wood);
    this.box(2.6, 0.035, 0.04, 0, 0.38, FRONT_Z + 0.03, m.brass);
    this.box(2.62, 0.05, 0.1, 0, -0.45, FRONT_Z + 0.04, m.woodDark);
    for (const sd of [-1, 1]) this.box(0.035, 0.83, 0.04, sd * 1.3, -0.035, FRONT_Z + 0.03, m.brass);
    this.add(new THREE.PlaneGeometry(2.6, 0.83), m.glass, 0, -0.035, FRONT_Z);

    // Side walls with open windows (you can lean out of these).
    for (const sd of [-1, 1]) {
      const x = sd * 1.5;
      const pieces = [
        [1.3, 3.1, -1.05, 0.35],
        [0.35, 3.1, 0.525, 0.35],
        [0.75, 0.15, -0.025, -1.125],
        [0.75, 1.35, -0.025, 1.225],
      ];
      for (const [h, d, y, z] of pieces) {
        this.box(0.06, h, d, x, y, z, m.wood);
        this.box(0.02, h, d, x + sd * 0.045, y, z, m.outer);
      }
      this.box(0.14, 0.05, 1.6, sd * 1.46, -0.4, -0.25, m.woodDark);
      this.box(0.16, 0.06, 0.8, sd * 1.36, -0.36, 0.2, m.leather);
      this.box(0.04, 0.03, 1.6, x + sd * 0.06, -0.62, -0.25, m.accent);
      // Seats.
      this.box(0.5, 0.1, 0.5, sd * 1.15, -1.0, 0.9, m.leather);
      this.box(0.5, 0.5, 0.08, sd * 1.15, -0.7, 1.16, m.leather);
      this.box(0.08, 0.7, 0.08, sd * 1.15, -1.4, 0.9, m.iron);
    }
    // Roof and floor.
    this.box(3.06, 0.05, 3.2, 0, ROOF_Y + 0.025, 0.35, m.woodDark);
    this.box(3.3, 0.06, 3.7, 0, ROOF_Y + 0.08, 0.35, m.outer);
    for (const z of [-0.9, -0.1, 0.7, 1.5]) this.box(3.0, 0.05, 0.07, 0, ROOF_Y - 0.02, z, m.woodDark);
    this.box(3.0, 0.06, 3.2, 0, FLOOR_Y - 0.03, 0.35, m.floor);

    // A little brass lamp in the corner.
    const lamp = new THREE.Group();
    lamp.position.set(-1.25, 0.42, -0.9);
    this.sway.add(lamp);
    this.box(0.12, 0.03, 0.12, 0, 0.12, 0, m.brass, lamp);
    this.lampGlass = new THREE.MeshBasicMaterial({ color: 0x6a5a40 });
    this.add(new THREE.CylinderGeometry(0.045, 0.05, 0.16, 12), this.lampGlass, 0, 0.02, 0, lamp);
    this.box(0.11, 0.025, 0.11, 0, -0.07, 0, m.brass, lamp);
  }

  buildBackhead() {
    const m = this.mats;
    // The back of the boiler, with a hole for the firebox door.
    const shape = new THREE.Shape();
    shape.moveTo(-0.9, FLOOR_Y);
    shape.lineTo(0.9, FLOOR_Y);
    shape.lineTo(0.9, -1.32);
    shape.absarc(0, -1.32, 0.9, 0, Math.PI, false);
    shape.lineTo(-0.9, FLOOR_Y);
    const hole = new THREE.Path();
    hole.absellipse(DOOR.x, DOOR.y, DOOR.rx, DOOR.ry, 0, Math.PI * 2, true);
    shape.holes.push(hole);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.25, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 2, curveSegments: 40 });
    this.add(geo, m.backhead, 0, 0, FACE_Z - 0.27);

    // The fire inside.
    const tunnel = new THREE.CylinderGeometry(1, 1, 0.15, 32, 1, true).rotateX(Math.PI / 2).scale(DOOR.rx, DOOR.ry, 1);
    this.add(tunnel, m.hole, DOOR.x, DOOR.y, FACE_Z - 0.075);
    this.firePlane = this.add(new THREE.PlaneGeometry(0.5, 0.4), m.fire, DOOR.x, DOOR.y, FACE_Z - 0.145);
    this.add(new THREE.TorusGeometry(1, 0.11, 8, 40).scale(DOOR.rx + 0.03, DOOR.ry + 0.03, 0.2), m.brass, DOOR.x, DOOR.y, FACE_Z + 0.006);

    // Firebox door on a hinge at its left edge.
    const c = this.makeControl('firebox', 'door', DOOR.x, DOOR.y, FACE_Z);
    c.hinge = new THREE.Group();
    c.hinge.position.set(-DOOR.rx - 0.01, 0, 0.035);
    c.group.add(c.hinge);
    const ds = new THREE.Shape();
    ds.absellipse(0, 0, DOOR.rx + 0.012, DOOR.ry + 0.012, 0, Math.PI * 2, false);
    const door = new THREE.Mesh(new THREE.ExtrudeGeometry(ds, { depth: 0.03, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 1, curveSegments: 32 }), m.iron);
    door.position.set(DOOR.rx + 0.01, 0, -0.015);
    c.hinge.add(door);
    const trim = new THREE.Mesh(new THREE.TorusGeometry(1, 0.06, 6, 36).scale(DOOR.rx - 0.02, DOOR.ry - 0.02, 0.3), m.brass);
    trim.position.set(DOOR.rx + 0.01, 0, 0.025);
    c.hinge.add(trim);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      this.add(new THREE.SphereGeometry(0.009, 8, 6), m.brass, DOOR.rx + 0.01 + Math.cos(a) * (DOOR.rx - 0.05), Math.sin(a) * (DOOR.ry - 0.05), 0.03, c.hinge);
    }
    this.add(new THREE.CylinderGeometry(0.014, 0.014, 0.09, 8), m.brass, DOOR.rx * 2 - 0.02, 0, 0.06, c.hinge);
    this.add(new THREE.SphereGeometry(0.026, 12, 10), m.brass, DOOR.rx * 2 - 0.02, 0.05, 0.06, c.hinge);
    this.box(0.04, 0.02, 0.04, DOOR.rx * 2 - 0.02, -0.045, 0.04, m.brass, c.hinge);
    for (const y of [-0.05, 0, 0.05]) this.box(0.15, 0.012, 0.01, DOOR.rx + 0.01, y, 0.033, m.glow, c.hinge);
    this.box(0.03, 0.08, 0.04, -0.005, 0.09, 0, m.brass, c.hinge);
    this.box(0.03, 0.08, 0.04, -0.005, -0.09, 0, m.brass, c.hinge);
    this.addHit(c, new THREE.BoxGeometry(0.56, 0.42, 0.2), 0, 0, 0.05);
    c.hintPoint = new THREE.Vector3(0, 0, 0.06);
    c.hintSize = 0.27;

    // Gauges: steam pressure (left) and speed (right).
    this.needles = {};
    for (const [kind, x] of [
      ['pressure', -0.17],
      ['speed', 0.17],
    ]) {
      const g = new THREE.Group();
      g.position.set(x, -0.53, FACE_Z + 0.03);
      g.rotation.x = -0.3;
      this.sway.add(g);
      this.add(new THREE.CylinderGeometry(0.092, 0.095, 0.035, 32).rotateX(Math.PI / 2), m.brass, 0, 0, 0, g);
      this.add(new THREE.CircleGeometry(0.08, 40), new THREE.MeshBasicMaterial({ map: gaugeTexture(kind) }), 0, 0, 0.018, g);
      const needle = new THREE.Group();
      needle.position.z = 0.021;
      this.add(new THREE.BoxGeometry(0.007, 0.064, 0.003).translate(0, 0.026, 0), new THREE.MeshBasicMaterial({ color: 0x111111 }), 0, 0, 0, needle);
      this.add(new THREE.CylinderGeometry(0.009, 0.009, 0.006, 12).rotateX(Math.PI / 2), m.brass, 0, 0, 0.002, needle);
      g.add(needle);
      needle.rotation.z = (135 * Math.PI) / 180;
      this.needles[kind] = needle;
      this.box(0.03, 0.08, 0.03, 0, -0.1, -0.01, m.brass, g);
    }

    // Steam turret along the top, with little red valve wheels.
    this.box(0.34, 0.045, 0.06, 0, -0.43, FACE_Z - 0.02, m.brass);
    for (const x of [-0.12, 0, 0.12]) {
      this.add(new THREE.CylinderGeometry(0.009, 0.009, 0.04, 8), m.brass, x, -0.39, FACE_Z - 0.02);
      this.add(new THREE.TorusGeometry(0.02, 0.005, 6, 14).rotateX(Math.PI / 2), new THREE.MeshPhongMaterial({ color: 0xc0392b, emissive: 0x300a06 }), x, -0.37, FACE_Z - 0.02);
    }
    // Copper pipe across the top of the backhead.
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.8, -0.82, FACE_Z + 0.0),
      new THREE.Vector3(-0.62, -0.5, FACE_Z + 0.0),
      new THREE.Vector3(-0.3, -0.44, FACE_Z - 0.02),
    ]);
    this.add(new THREE.TubeGeometry(curve, 20, 0.014, 8, false), m.copper);
    // Water gauge glass.
    this.add(new THREE.CylinderGeometry(0.02, 0.02, 0.22, 10), new THREE.MeshPhongMaterial({ color: 0xdff4ff, transparent: true, opacity: 0.45, shininess: 120 }), -0.32, -0.82, FACE_Z + 0.05);
    this.add(new THREE.CylinderGeometry(0.014, 0.014, 0.13, 8), new THREE.MeshBasicMaterial({ color: 0x3b8ed8 }), -0.32, -0.865, FACE_Z + 0.05);
    this.box(0.06, 0.035, 0.06, -0.32, -0.7, FACE_Z + 0.04, m.brass);
    this.box(0.06, 0.035, 0.06, -0.32, -0.94, FACE_Z + 0.04, m.brass);

    // Coal tray and shovel beside the firebox door.
    const trayMat = new THREE.MeshLambertMaterial({ color: 0x2a2b2f, emissive: 0x0a0a0b });
    this.box(0.28, 0.06, 0.22, 0.32, -0.99, FACE_Z + 0.1, trayMat);
    for (let i = 0; i < 16; i++) this.add(new THREE.IcosahedronGeometry(0.026 + Math.random() * 0.016, 0), m.coal, 0.2 + Math.random() * 0.24, -0.955 + Math.random() * 0.02, FACE_Z + 0.02 + Math.random() * 0.16);
    const sh = this.makeControl('shovel', 'shovel', 0.33, -0.9, FACE_Z + 0.12);
    sh.tool = new THREE.Group();
    sh.group.add(sh.tool);
    this.box(0.15, 0.012, 0.17, 0, 0, 0, m.iron, sh.tool).rotation.x = 0.25;
    this.box(0.15, 0.04, 0.01, 0, 0.018, -0.083, m.iron, sh.tool);
    sh.coal = new THREE.Group();
    sh.tool.add(sh.coal);
    for (let i = 0; i < 4; i++) this.add(new THREE.IcosahedronGeometry(0.028, 0), m.coal, (i % 2 - 0.5) * 0.06, 0.025, (i < 2 ? -0.03 : 0.03), sh.coal);
    const handle = this.add(new THREE.CylinderGeometry(0.013, 0.013, 0.4, 8).translate(0, 0.2, 0), m.handle, 0, 0.0, 0.07, sh.tool);
    handle.rotation.x = 0.45;
    this.add(new THREE.TorusGeometry(0.035, 0.009, 6, 14), m.handle, 0, 0.39, 0.25, sh.tool).rotation.x = 0.45;
    this.addHit(sh, new THREE.BoxGeometry(0.24, 0.46, 0.3), 0, 0.15, 0.1);
    sh.hintPoint = new THREE.Vector3(0, 0.06, 0.05);
    sh.hintSize = 0.12;
    this.shovelRest = { p: sh.tool.position.clone(), q: sh.tool.quaternion.clone() };
    this.shovelThrow = {
      p: new THREE.Vector3(DOOR.x - 0.33, DOOR.y + 0.9 - 0.02, -0.02),
      q: new THREE.Quaternion().setFromEuler(new THREE.Euler(1.25, 0, 0.35)),
    };
  }

  // ---------- Controls ----------

  makeControl(name, type, x, y, z, parent = this.sway) {
    const group = new THREE.Group();
    group.position.set(x, y, z);
    parent.add(group);
    const c = { name, type, group, pressed: false, value: 0, shown: 0, on: false, hintSize: 0.07, hintPoint: new THREE.Vector3() };
    this.controls[name] = c;
    const ring = new THREE.Mesh(new THREE.RingGeometry(1, 1.18, 40), this.mats.hint.clone());
    ring.renderOrder = 20;
    this.sway.add(ring);
    c.ring = ring;
    return c;
  }

  addHit(control, geo, x, y, z, parent = control.group) {
    const hit = new THREE.Mesh(geo, this.mats.hidden);
    hit.position.set(x, y, z);
    hit.userData.control = control;
    parent.add(hit);
    this.hitMeshes.push(hit);
  }

  // A lever that swings across the front of the boiler, like the hand of a clock.
  swingLever(name, x, y, a0, a1, notches, knobColour, arcColours, label, labelColour) {
    const m = this.mats;
    const c = this.makeControl(name, 'lever', x, y, FACE_Z + 0.04);
    Object.assign(c, { notches, a0, a1, len: 0.24 });
    const angleOf = (v) => lerp(a0, a1, v);
    c.knobLocal = (v) => new THREE.Vector3(-Math.sin(angleOf(v)) * c.len, Math.cos(angleOf(v)) * c.len, 0.04);
    const th = (v) => Math.PI / 2 + angleOf(v);
    const lo = Math.min(th(0), th(1));
    const span = Math.abs(th(1) - th(0));
    this.add(new THREE.RingGeometry(0.15, 0.27, 24, 1, lo - 0.1, span + 0.2), new THREE.MeshLambertMaterial({ color: 0x15171a }), 0, 0, -0.016, c.group);
    for (let i = 0; i < notches.length - 1; i++) {
      const s0 = th(notches[i]);
      const s1 = th(notches[i + 1]);
      this.add(new THREE.RingGeometry(0.175, 0.245, 8, 1, Math.min(s0, s1) + 0.01, Math.abs(s1 - s0) - 0.02), new THREE.MeshBasicMaterial({ color: arcColours[i] }), 0, 0, -0.012, c.group);
    }
    const tag = this.add(new THREE.PlaneGeometry(0.13, 0.065), new THREE.MeshBasicMaterial({ map: labelTexture(label, labelColour), transparent: true }), 0, 0, -0.01, c.group);
    tag.position.set(-Math.sin(a1) * 0.34, Math.cos(a1) * 0.34, -0.01);
    c.pivot = new THREE.Group();
    c.group.add(c.pivot);
    this.add(new THREE.CylinderGeometry(0.04, 0.04, 0.05, 16).rotateX(Math.PI / 2), m.brass, 0, 0, 0, c.pivot);
    this.add(new THREE.BoxGeometry(0.024, c.len, 0.024).translate(0, c.len / 2, 0.02), m.steel, 0, 0, 0, c.pivot);
    c.knobMat = new THREE.MeshPhongMaterial({ color: knobColour, emissive: knobColour, emissiveIntensity: 0.2, shininess: 100 });
    c.knob = this.add(new THREE.SphereGeometry(0.042, 20, 14), c.knobMat, 0, c.len, 0.04, c.pivot);
    this.add(new THREE.CylinderGeometry(0.02, 0.02, 0.09).rotateX(Math.PI / 2), c.knobMat, 0, c.len - 0.01, 0.08, c.pivot);
    const mid = angleOf(0.5);
    this.addHit(c, new THREE.BoxGeometry(0.42, 0.38, 0.2), -Math.sin(mid) * 0.15, Math.cos(mid) * 0.15 + 0.02, 0.04);
    c.pivot.rotation.z = a0;
    return c;
  }

  buildLevers() {
    this.swingLever('regulator', 0.45, -0.72, 0.3, -0.62, [0, 0.25, 0.5, 0.75, 1], 0x27ae60, [0x6c8f73, 0x41b866, 0x2ecc71, 0x5dff94], 'GO', '#1e9d55');
    this.swingLever('brake', -0.45, -0.72, -0.3, 0.62, [0, 0.33, 0.66, 1], 0xe02a2a, [0x9a6c6c, 0xe07a5a, 0xe74c3c], 'STOP', '#c0392b');
  }

  // Pull cords hanging from the roof: whistle (right) and bell (left).
  cord(name, x, z, handleY, ring) {
    const m = this.mats;
    const c = this.makeControl(name, 'cord', x, 0, z);
    c.pull = new THREE.Group();
    c.group.add(c.pull);
    const len = ROOF_Y - handleY;
    this.add(new THREE.CylinderGeometry(0.006, 0.006, len, 6), m.rope, 0, handleY + len / 2, 0, c.pull);
    this.add(new THREE.CylinderGeometry(0.016, 0.016, 0.1, 10).rotateZ(Math.PI / 2), m.handle, 0, handleY, 0, c.pull);
    if (ring) this.add(new THREE.TorusGeometry(0.022, 0.006, 6, 14), m.brass, 0, handleY + 0.036, 0, c.pull);
    else this.add(new THREE.SphereGeometry(0.022, 12, 10), new THREE.MeshPhongMaterial({ color: 0xc0392b, emissive: 0x300a06 }), 0, handleY + 0.03, 0, c.pull);
    this.box(0.06, 0.04, 0.06, 0, ROOF_Y - 0.02, 0, m.brass, c.group);
    this.addHit(c, new THREE.BoxGeometry(0.2, 0.3, 0.2), 0, handleY + 0.06, 0);
    c.hintPoint = new THREE.Vector3(0, handleY + 0.01, 0);
    c.hintSize = 0.065;
    return c;
  }

  buildCords() {
    this.cord('whistle', 0.4, -0.9, 0.1, true);
    this.cord('bell', -0.4, -0.9, 0.1, false);
  }

  // Wooden stands either side of the boiler for the switches and buttons.
  console(x) {
    // A wooden desk turned to face the driver, with a sloping top like a lectern.
    const m = this.mats;
    const Z = -0.74;
    const desk = new THREE.Group();
    desk.position.set(x, 0, Z);
    desk.rotation.y = Math.atan2(-x, -Z);
    this.sway.add(desk);
    // A steep slope so the panel faces the driver's eye and the switches are easy to see.
    const W = 0.36; // width
    const D = 0.13; // half depth
    const yFront = -0.9;
    const yBack = yFront + 2 * D * Math.tan(THREE.MathUtils.degToRad(50));
    const side = new THREE.Shape();
    side.moveTo(-D, FLOOR_Y);
    side.lineTo(D, FLOOR_Y);
    side.lineTo(D, yFront);
    side.lineTo(-D, yBack);
    side.closePath();
    // Shape x is the desk's depth (local +Z towards the driver), so turn it to lie along Z.
    const body = new THREE.ExtrudeGeometry(side, { depth: W, bevelEnabled: false }).translate(0, 0, -W / 2).rotateY(-Math.PI / 2);
    this.add(body, m.wood, 0, 0, 0, desk);
    // Brass edging along the front lip.
    this.box(W + 0.02, 0.025, 0.025, 0, yFront - 0.005, D, m.brass, desk);

    // The control panel sits flush on the sloping top.
    const slope = Math.atan2(yBack - yFront, 2 * D);
    const S = 1.1;
    const top = new THREE.Group();
    top.rotation.x = slope;
    top.scale.setScalar(S);
    // Local y = 0 is the panel's surface; lift it so the brass plate rests on the slope.
    const lift = 0.022 * S;
    top.position.set(0, (yFront + yBack) / 2 + lift * Math.cos(slope), lift * Math.sin(slope));
    desk.add(top);
    const len = (2 * D) / Math.cos(slope) / S;
    this.box(W / S, 0.012, len, 0, -0.016, 0, m.brass, top);
    this.box(W / S - 0.03, 0.012, len - 0.03, 0, -0.006, 0, m.woodDark, top);
    return top;
  }

  button(parent, name, x, z, r, colour, icon, momentary) {
    const m = this.mats;
    const c = this.makeControl(name, 'button', x, 0, z, parent);
    c.momentary = momentary;
    this.add(new THREE.CylinderGeometry(r * 1.25, r * 1.32, 0.022, 32), m.brass, 0, 0.011, 0, c.group);
    c.cap = new THREE.Group();
    c.cap.position.y = 0.022;
    c.group.add(c.cap);
    c.capMat = new THREE.MeshPhongMaterial({ color: colour, emissive: colour, emissiveIntensity: 0.18, shininess: 80 });
    this.add(new THREE.CylinderGeometry(r, r * 1.02, 0.036, 32), c.capMat, 0, 0.018, 0, c.cap);
    this.add(new THREE.CircleGeometry(r * 0.82, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: iconTexture(icon), transparent: true, depthWrite: false }), 0, 0.037, 0, c.cap);
    this.addHit(c, new THREE.CylinderGeometry(r * 1.6, r * 1.6, 0.12, 16), 0, 0.05, 0);
    c.hintPoint = new THREE.Vector3(0, 0.05, 0);
    c.hintSize = r * 1.35;
    return c;
  }

  toggle(parent, name, x, z, icon) {
    const m = this.mats;
    const c = this.makeControl(name, 'switch', x, 0, z, parent);
    this.box(0.075, 0.014, 0.095, 0, 0.007, 0, m.iron, c.group);
    c.pivot = new THREE.Group();
    c.pivot.position.y = 0.014;
    c.group.add(c.pivot);
    this.add(new THREE.CylinderGeometry(0.008, 0.011, 0.065, 10).translate(0, 0.0325, 0), m.brass, 0, 0, 0, c.pivot);
    this.add(new THREE.SphereGeometry(0.017, 14, 10), m.brass, 0, 0.067, 0, c.pivot);
    c.pivot.rotation.x = 0.55;
    c.ledMat = new THREE.MeshBasicMaterial({ color: 0x1a3320 });
    this.add(new THREE.SphereGeometry(0.009, 10, 8), c.ledMat, 0, 0.012, 0.058, c.group);
    this.add(new THREE.PlaneGeometry(0.075, 0.075).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: iconTexture(icon), transparent: true, depthWrite: false }), -0.075, 0.002, 0, c.group);
    this.addHit(c, new THREE.BoxGeometry(0.2, 0.15, 0.16), -0.03, 0.05, 0);
    c.hintPoint = new THREE.Vector3(-0.03, 0.04, 0);
    c.hintSize = 0.085;
    return c;
  }

  buildConsoles() {
    const left = this.console(-0.62);
    // Each switch has its picture to its left, so the pair sits a little right of centre.
    // Controls sit on the upper half of each desk, where they're easiest to see and reach.
    this.toggle(left, 'headlights', -0.05, -0.1, '🔦');
    this.toggle(left, 'cablight', 0.12, -0.1, '💡');

    const right = this.console(0.62);
    this.button(right, 'doors', -0.075, -0.1, 0.048, 0x27ae60, '🚪', false);
    this.button(right, 'announce', 0.075, -0.1, 0.048, 0xf39c12, '📢', true);

    // Direction dial on the backhead: arrow up = forwards, arrow down = backwards.
    const m = this.mats;
    const rev = this.makeControl('reverser', 'knob', -0.455, -0.975, FACE_Z + 0.03);
    rev.on = true;
    this.add(new THREE.CylinderGeometry(0.088, 0.09, 0.025, 32).rotateX(Math.PI / 2), m.brass, 0, 0, -0.005, rev.group);
    this.add(new THREE.CircleGeometry(0.078, 32), new THREE.MeshBasicMaterial({ map: reverserTexture() }), 0, 0, 0.0085, rev.group);
    rev.handle = new THREE.Group();
    rev.handle.position.z = 0.012;
    rev.group.add(rev.handle);
    rev.handleMat = new THREE.MeshPhongMaterial({ color: 0xf5f5f5, shininess: 80, emissive: 0x222222 });
    this.add(new THREE.CylinderGeometry(0.024, 0.024, 0.03, 16).rotateX(Math.PI / 2), rev.handleMat, 0, 0, 0.012, rev.handle);
    this.box(0.026, 0.07, 0.022, 0, 0.03, 0.018, rev.handleMat, rev.handle);
    this.add(new THREE.ConeGeometry(0.02, 0.032, 4), rev.handleMat, 0, 0.075, 0.018, rev.handle);
    rev.angle = 0;
    this.addHit(rev, new THREE.BoxGeometry(0.22, 0.22, 0.12), 0, 0, 0.04);
    rev.hintPoint = new THREE.Vector3(0, 0, 0.03);
    rev.hintSize = 0.1;
  }

  // Use a wider view on squarer screens, so the controls always fit.
  layout(aspect) {
    const want = THREE.MathUtils.radToDeg(2 * Math.atan(1.07 / aspect));
    this.camera.fov = Math.max(62, want);
    this.camera.updateProjectionMatrix();
  }

  // ---------- Input ----------

  pick(x, y, w, h) {
    const ndc = new THREE.Vector2((x / w) * 2 - 1, -(y / h) * 2 + 1);
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.hitMeshes, false);
    return hits.length ? hits[0].object.userData.control : null;
  }

  screenOf(c, v, w, h) {
    V.copy(c.knobLocal(v));
    c.group.localToWorld(V);
    V.project(this.camera);
    return { x: (V.x * 0.5 + 0.5) * w, y: (-V.y * 0.5 + 0.5) * h };
  }

  pointerDown(e, w, h) {
    const c = this.pick(e.clientX, e.clientY, w, h);
    if (!c) return false;
    const a = { c, startX: e.clientX, startY: e.clientY, moved: 0 };
    if (c.type === 'lever') {
      const k = this.screenOf(c, c.value, w, h);
      a.offX = k.x - e.clientX;
      a.offY = k.y - e.clientY;
    } else if (c.type === 'button' || c.type === 'cord') {
      c.pressed = true;
      this.onAction(c.name, true);
    } else {
      this.onAction(c.name);
    }
    this.active.set(e.pointerId, a);
    return true;
  }

  pointerMove(e, w, h) {
    const a = this.active.get(e.pointerId);
    if (!a) return false;
    a.moved = Math.max(a.moved, Math.hypot(e.clientX - a.startX, e.clientY - a.startY));
    if (a.c.type === 'lever' && a.moved >= 6) {
      // Find the lever position whose knob is closest to the finger.
      const tx = e.clientX + a.offX;
      const ty = e.clientY + a.offY;
      let best = 0;
      let bestD = Infinity;
      for (let i = 0; i <= 40; i++) {
        const v = i / 40;
        const p = this.screenOf(a.c, v, w, h);
        const d = (p.x - tx) ** 2 + (p.y - ty) ** 2;
        if (d < bestD) {
          bestD = d;
          best = v;
        }
      }
      this.setControl(a.c, nearest(a.c.notches, best));
    }
    return true;
  }

  pointerUp(e, w, h) {
    const a = this.active.get(e.pointerId);
    if (!a) return false;
    this.active.delete(e.pointerId);
    const c = a.c;
    if (c.type === 'lever' && a.moved < 8) {
      // A tap moves the lever one notch towards where you tapped.
      const i = c.notches.indexOf(nearest(c.notches, c.value));
      const options = [i - 1, i + 1].filter((j) => j >= 0 && j < c.notches.length);
      let best = options[0];
      let bestD = Infinity;
      for (const j of options) {
        const p = this.screenOf(c, c.notches[j], w, h);
        const d = (p.x - e.clientX) ** 2 + (p.y - e.clientY) ** 2;
        if (d < bestD) {
          bestD = d;
          best = j;
        }
      }
      this.setControl(c, c.notches[best]);
    }
    if (c.type === 'button' || c.type === 'cord') {
      c.pressed = false;
      this.onAction(c.name, false);
    }
    return true;
  }

  setControl(c, v) {
    if (v === c.value) return;
    c.value = v;
    this.onAction(c.name, v);
  }

  stepControl(c, dir) {
    const i = c.notches.indexOf(nearest(c.notches, c.value));
    this.setControl(c, c.notches[clamp(i + dir, 0, c.notches.length - 1)]);
  }

  // Arrow keys and the outside buttons: up = less brake, then more steam; down = the opposite.
  stepLever(dir) {
    const r = this.controls.regulator;
    const b = this.controls.brake;
    if (dir > 0) {
      if (b.value > 0) this.stepControl(b, -1);
      else this.stepControl(r, 1);
    } else if (r.value > 0) this.stepControl(r, -1);
    else this.stepControl(b, 1);
  }

  // The power slider in the outside view: -1 = full brake, 0 = both off, 1 = regulator wide open.
  setPower(v) {
    const r = this.controls.regulator;
    const b = this.controls.brake;
    if (v >= 0) {
      this.setControl(b, 0);
      this.setControl(r, nearest(r.notches, v));
    } else {
      this.setControl(r, 0);
      this.setControl(b, nearest(b.notches, -v));
    }
  }

  // Back to how the cab starts: regulator shut, brake off.
  resetControls() {
    this.controls.regulator.value = 0;
    this.controls.brake.value = 0;
  }

  drive() {
    return { power: this.controls.regulator.value, brake: this.controls.brake.value };
  }

  get lever() {
    return this.controls.regulator.value - this.controls.brake.value;
  }

  // ---------- Per frame ----------

  setStates(s) {
    const c = this.controls;
    c.headlights.on = s.headlights;
    c.cablight.on = s.cabLight;
    c.reverser.on = s.forward;
    c.doors.lit = s.doorsOpen;
    this.fireTarget = s.fireDoor ? 1 : 0;
    this.cabLight.intensity = s.cabLight ? 2.4 : 0;
    this.lampGlass.color.set(s.cabLight ? 0xfff0c8 : 0x6a5a40);
  }

  setHint(name) {
    this.hint = name;
  }

  startShovel() {
    if (this.shovelT >= 0) return false;
    this.shovelT = 0;
    this.sparked = false;
    return true;
  }

  get shovelling() {
    return this.shovelT >= 0;
  }

  update(dt, info) {
    this.time += dt;
    this.look.update(dt);
    const c = this.controls;

    for (const ctl of Object.values(c)) {
      if (ctl.type === 'lever') {
        ctl.shown = damp(ctl.shown, ctl.value, 16, dt);
        ctl.pivot.rotation.z = lerp(ctl.a0, ctl.a1, ctl.shown);
      } else if (ctl.type === 'button') {
        ctl.cap.position.y = damp(ctl.cap.position.y, ctl.pressed ? 0.008 : 0.022, 30, dt);
        ctl.capMat.emissiveIntensity = ctl.pressed || ctl.lit ? 0.85 : 0.18;
      } else if (ctl.type === 'cord') {
        ctl.pull.position.y = damp(ctl.pull.position.y, ctl.pressed ? -0.09 : 0, 20, dt);
      } else if (ctl.type === 'switch') {
        ctl.pivot.rotation.x = damp(ctl.pivot.rotation.x, ctl.on ? -0.55 : 0.55, 25, dt);
        ctl.ledMat.color.set(ctl.on ? 0x3dff7a : 0x1a3320);
      }
    }
    const rv = c.reverser;
    rv.angle = damp(rv.angle, rv.on ? 0 : Math.PI, 14, dt);
    rv.handle.rotation.z = rv.angle;

    // Firebox door and the fire.
    this.fireOpen = damp(this.fireOpen, this.fireTarget, 7, dt);
    c.firebox.hinge.rotation.y = -this.fireOpen * 1.9;
    const flicker = 0.75 + 0.15 * Math.sin(this.time * 23) + 0.1 * Math.sin(this.time * 37 + 1.3) + Math.random() * 0.08;
    this.fireLight.intensity = (0.25 + this.fireOpen * 2.6) * flicker;
    this.mats.fire.color.setScalar(0.85 + 0.15 * flicker);
    this.mats.fire.map.offset.x = (this.time * 0.05) % 1;
    this.firePlane.scale.y = 1 + 0.04 * Math.sin(this.time * 17);
    this.mats.glow.opacity = 0.55 + 0.4 * flicker;

    // Shovelling coal into the fire.
    const sh = c.shovel;
    if (this.shovelT >= 0) {
      this.shovelT += dt / 1.1;
      const t = this.shovelT;
      const k = t < 0.45 ? smooth(t / 0.45) : t < 0.6 ? 1 : 1 - smooth((t - 0.6) / 0.4);
      sh.tool.position.lerpVectors(this.shovelRest.p, this.shovelThrow.p, k);
      sh.tool.quaternion.slerpQuaternions(this.shovelRest.q, this.shovelThrow.q, k);
      if (t >= 0.45 && !this.sparked) {
        this.sparked = true;
        sh.coal.visible = false;
        if (this.onSparks) {
          V.set(DOOR.x, DOOR.y, FACE_Z + 0.05);
          this.sway.localToWorld(V);
          this.onSparks(V.clone());
        }
      }
      if (t > 0.9) sh.coal.visible = true;
      if (t >= 1) {
        this.shovelT = -1;
        sh.tool.position.copy(this.shovelRest.p);
        sh.tool.quaternion.copy(this.shovelRest.q);
      }
    }

    // Gauges.
    const needle = (n, v) => (n.rotation.z = damp(n.rotation.z, ((135 - 270 * clamp(v, 0, 1)) * Math.PI) / 180, 6, dt));
    needle(this.needles.pressure, info.pressure ?? 0.8);
    needle(this.needles.speed, (info.speed * 3.6) / 100);

    // Hint rings face the camera.
    this.camera.getWorldPosition(V);
    const camPos = V.clone();
    for (const ctl of Object.values(c)) {
      const want = this.hint === ctl.name;
      const mat = ctl.ring.material;
      mat.opacity = damp(mat.opacity, want ? 0.45 + 0.5 * (0.5 + 0.5 * Math.sin(this.time * 6)) : 0, 10, dt);
      ctl.ring.visible = mat.opacity > 0.01;
      if (!ctl.ring.visible) continue;
      const p = ctl.type === 'lever' ? ctl.knobLocal(ctl.shown) : ctl.hintPoint;
      const wp = ctl.group.localToWorld(p.clone());
      ctl.ring.position.copy(this.sway.worldToLocal(wp.clone()));
      ctl.ring.lookAt(camPos);
      const pulse = 1 + 0.2 * Math.sin(this.time * 6);
      ctl.ring.scale.setScalar((ctl.type === 'lever' ? 0.075 : ctl.hintSize) * pulse * ctl.group.parent.scale.x);
    }

    // Rocking, bumping and the push-pull surge of the pistons.
    const v = info.speed;
    const k = Math.min(1, v / 20);
    this.bounce = (this.bounce || 0) * Math.exp(-dt * 9);
    if (info.joint) this.bounce -= 0.006 * k;
    const shake = Math.sin(this.time * 11.3) * 0.0012 * k + Math.sin(this.time * 17.1) * 0.0007 * k;
    const surge = Math.sin((info.wheel || 0) * 2) * 0.006 * (info.power || 0) * Math.max(0, 1 - v / 15);
    this.sway.position.y = this.bounce + shake;
    this.sway.position.z = surge;
    this.sway.rotation.z = damp(this.sway.rotation.z, clamp(-info.curvature * v * v * 0.02, -0.025, 0.025) + Math.sin(this.time * 1.7) * 0.003 * k, 3, dt);
    this.sway.rotation.x = damp(this.sway.rotation.x, clamp(-info.accel * 0.006, -0.01, 0.01), 3, dt);
  }
}

function smooth(t) {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
}
