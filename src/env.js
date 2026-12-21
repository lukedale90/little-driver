import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, lerp, damp, rng, SNOW, canvasTexture } from './util.js';

const SKY = {
  day: { top: new THREE.Color(0x3d8fe0), horizon: new THREE.Color(0xc4e6fa) },
  night: { top: new THREE.Color(0x050a1c), horizon: new THREE.Color(0x1a2648) },
  rain: { top: new THREE.Color(0x6d7a86), horizon: new THREE.Color(0xa9b3bb) },
  snow: { top: new THREE.Color(0x9aa7b4), horizon: new THREE.Color(0xdfe5ec) },
};

// Sky, sun and moon, lights, clouds, stars, fog and rain.
export class Env {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.night = 0; // 0..1, eased
    this.rain = 0;
    this.nightTarget = 0;
    this.rainTarget = 0;
    this.snow = 0;
    this.snowTarget = 0;
    this.lastCam = null;
    this.dark = 0; // tunnel darkness

    this.skyUniforms = {
      top: { value: SKY.day.top.clone() },
      horizon: { value: SKY.day.horizon.clone() },
    };
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(1800, 24, 12),
      new THREE.ShaderMaterial({
        uniforms: this.skyUniforms,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: `uniform vec3 top; uniform vec3 horizon; varying vec3 vDir;
          void main(){ float h = clamp(vDir.y, 0.0, 1.0); vec3 c = mix(horizon, top, pow(smoothstep(0.0, 0.6, h), 0.8));
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          }`,
      }),
    );
    sky.renderOrder = -10;
    sky.frustumCulled = false;
    scene.add(sky);
    this.sky = sky;

    scene.fog = new THREE.Fog(SKY.day.horizon.clone(), 150, 950);

    this.hemi = new THREE.HemisphereLight(0xdff2ff, 0x5d7a3a, 1.5);
    scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff1d8, 2.6);
    this.sunDir = new THREE.Vector3(-0.45, 0.75, 0.35).normalize();
    this.sun.castShadow = true;
    const isMobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
    this.sun.shadow.mapSize.set(isMobile ? 1024 : 2048, isMobile ? 1024 : 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -70;
    sc.right = 70;
    sc.top = 70;
    sc.bottom = -70;
    sc.near = 10;
    sc.far = 400;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.04;
    scene.add(this.sun, this.sun.target);

    // Sun and moon discs.
    this.sunDisc = new THREE.Mesh(new THREE.SphereGeometry(40, 16, 12), new THREE.MeshBasicMaterial({ color: 0xfff5c0, fog: false }));
    this.moonDisc = new THREE.Mesh(new THREE.SphereGeometry(28, 16, 12), new THREE.MeshBasicMaterial({ color: 0xf2eedc, fog: false }));
    scene.add(this.sunDisc, this.moonDisc);

    // Stars.
    const rand = rng(99);
    const starPos = [];
    for (let i = 0; i < 1400; i++) {
      const th = rand() * Math.PI * 2;
      const y = 0.08 + rand() * 0.92;
      const r = Math.sqrt(1 - y * y);
      starPos.push(Math.cos(th) * r * 1500, y * 1500, Math.sin(th) * r * 1500);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
    this.starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false });
    this.stars = new THREE.Points(sg, this.starMat);
    this.stars.frustumCulled = false;
    scene.add(this.stars);

    // Puffy clouds.
    this.cloudMat = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.35, fog: false, flatShading: true });
    this.clouds = new THREE.Group();
    for (let i = 0; i < 16; i++) {
      const parts = [];
      const n = 4 + Math.floor(rand() * 4);
      for (let k = 0; k < n; k++) {
        parts.push(new THREE.IcosahedronGeometry(18 + rand() * 18, 1).translate((k - n / 2) * 22 + rand() * 10, rand() * 10, rand() * 20));
      }
      const cloud = new THREE.Mesh(mergeGeometries(parts), this.cloudMat);
      const a = rand() * Math.PI * 2;
      const r = 600 + rand() * 600;
      cloud.position.set(Math.cos(a) * r, 160 + rand() * 120, Math.sin(a) * r);
      cloud.rotation.y = rand() * Math.PI;
      cloud.scale.y = 0.6;
      this.clouds.add(cloud);
    }
    scene.add(this.clouds);

    // Rain streaks that follow the camera around.
    this.rainCount = 1600;
    const rp = new Float32Array(this.rainCount * 6);
    for (let i = 0; i < this.rainCount; i++) {
      const x = (Math.random() - 0.5) * 90;
      const y = Math.random() * 40 - 12;
      const z = (Math.random() - 0.5) * 90;
      rp.set([x, y, z, x + 0.15, y - 1.1, z], i * 6);
    }
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.BufferAttribute(rp, 3));
    this.rainLines = new THREE.LineSegments(rg, new THREE.LineBasicMaterial({ color: 0xc8dcf0, transparent: true, opacity: 0.0, depthWrite: false }));
    this.rainLines.frustumCulled = false;
    scene.add(this.rainLines);

    // Snowflakes drift down in a box that travels with the camera.
    this.flakeCount = 2400;
    this.flakes = new Float32Array(this.flakeCount * 3);
    this.flakeBase = new Float32Array(this.flakeCount * 3);
    for (let i = 0; i < this.flakeCount; i++) {
      this.flakeBase[i * 3] = (Math.random() - 0.5) * 80;
      this.flakeBase[i * 3 + 1] = Math.random() * 36 - 10;
      this.flakeBase[i * 3 + 2] = (Math.random() - 0.5) * 80;
    }
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.BufferAttribute(this.flakes, 3));
    const dot = canvasTexture(64, 64, (ctx, w, h) => {
      const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.5, 'rgba(255,255,255,0.8)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });
    this.snowPoints = new THREE.Points(fg, new THREE.PointsMaterial({ size: 0.22, map: dot, transparent: true, opacity: 0, depthWrite: false, color: 0xffffff }));
    this.snowPoints.frustumCulled = false;
    scene.add(this.snowPoints);
  }

  setWeather(w) {
    this.rainTarget = w === 'rain' ? 1 : 0;
    this.snowTarget = w === 'snow' ? 1 : 0;
  }

  setNight(on) {
    this.nightTarget = on ? 1 : 0;
  }
  setRain(on) {
    this.rainTarget = on ? 1 : 0;
  }

  update(dt, cameraPos, focus, tunnelDark) {
    this.night = damp(this.night, this.nightTarget, 1.6, dt);
    this.rain = damp(this.rain, this.rainTarget, 1.6, dt);
    if (Math.abs(this.night - this.nightTarget) < 0.002) this.night = this.nightTarget;
    if (Math.abs(this.rain - this.rainTarget) < 0.002) this.rain = this.rainTarget;
    this.snow = damp(this.snow, this.snowTarget, 1.2, dt);
    if (Math.abs(this.snow - this.snowTarget) < 0.002) this.snow = this.snowTarget;
    SNOW.value = this.snow;
    const sn = this.snow;
    this.dark = damp(this.dark, tunnelDark, 6, dt);
    const n = this.night;
    const r = this.rain * (1 - n * 0.5);

    // Sky colours.
    this.skyUniforms.top.value.copy(SKY.day.top).lerp(SKY.rain.top, r).lerp(SKY.snow.top, sn).lerp(SKY.night.top, n);
    const hor = this.skyUniforms.horizon.value.copy(SKY.day.horizon).lerp(SKY.rain.horizon, r).lerp(SKY.snow.horizon, sn * (1 - n * 0.6)).lerp(SKY.night.horizon, n * (1 - sn * 0.3));
    this.scene.fog.color.copy(hor);
    this.scene.fog.near = lerp(lerp(lerp(150, 50, this.rain), 45, sn), 60, n);
    this.scene.fog.far = lerp(lerp(lerp(950, 420, this.rain), 480, sn), 650, n);
    this.sky.position.copy(cameraPos);
    this.stars.position.copy(cameraPos);

    // Lights.
    const lightK = 1 - 0.9 * this.dark;
    this.hemi.intensity = lerp(lerp(lerp(1.5, 1.2, r), 1.35, sn), 0.32 + sn * 0.12, n) * lightK;
    this.hemi.color.setHex(n > 0.5 ? 0x8fa6e0 : 0xdff2ff);
    this.sun.intensity = lerp(lerp(lerp(2.6, 0.7, r), 1.1, sn), 0.45, n) * lightK;
    this.sun.color.setHex(n > 0.5 ? 0x9fb4ff : 0xfff1d8);
    this.sun.position.copy(focus).addScaledVector(this.sunDir, 150);
    this.sun.target.position.copy(focus);

    this.sunDisc.position.copy(cameraPos).addScaledVector(this.sunDir, 1500);
    this.sunDisc.visible = n < 0.5 && r < 0.6 && sn < 0.6;
    this.moonDisc.position.copy(cameraPos).addScaledVector(new THREE.Vector3(0.5, 0.55, -0.6).normalize(), 1500);
    this.moonDisc.visible = n > 0.5;
    this.starMat.opacity = clamp((n - 0.3) * 1.5, 0, 1) * (1 - this.rain * 0.8) * (1 - sn * 0.6);

    const cg = lerp(lerp(1, 0.62, r), 0.85, sn);
    this.cloudMat.color.setRGB(lerp(cg, 0.18, n), lerp(cg * 1.03, 0.22, n), lerp(cg * 1.08, 0.33, n));
    this.cloudMat.emissiveIntensity = lerp(0.35, 0.02, n);
    this.clouds.rotation.y += dt * 0.004;
    // The clouds stay overhead wherever the train goes (the London mission is a long way).
    this.clouds.position.set(cameraPos.x, 0, cameraPos.z);

    // Rain falls around the camera, but not inside tunnels.
    this.rainLines.material.opacity = this.rain * 0.55 * (1 - this.dark);
    this.rainLines.visible = this.rain > 0.01;
    if (this.rainLines.visible) {
      const pos = this.rainLines.geometry.attributes.position;
      const a = pos.array;
      const fall = dt * 26;
      for (let i = 0; i < this.rainCount; i++) {
        const o = i * 6;
        let y = a[o + 1] - fall;
        if (y < -12) y += 40;
        a[o + 1] = y;
        a[o + 4] = y - 1.1;
      }
      pos.needsUpdate = true;
      this.rainLines.position.copy(cameraPos);
    }

    // Snow drifts past as the camera moves (so it streams by when the train is going fast).
    const move = this.lastCam ? cameraPos.clone().sub(this.lastCam) : new THREE.Vector3();
    if (move.lengthSq() > 400) move.set(0, 0, 0); // jumped to a new view
    this.lastCam = cameraPos.clone();
    this.snowPoints.material.opacity = Math.min(1, sn * 1.3) * (1 - this.dark);
    this.snowPoints.material.color.setScalar(lerp(1, 0.8, n));
    this.snowPoints.visible = sn > 0.01;
    if (this.snowPoints.visible) {
      const b = this.flakeBase;
      const f = this.flakes;
      this.flakeTime = (this.flakeTime || 0) + dt;
      const wrap = (v, half) => ((((v + half) % (half * 2)) + half * 2) % (half * 2)) - half;
      for (let i = 0; i < this.flakeCount; i++) {
        const o = i * 3;
        b[o] = wrap(b[o] - move.x, 40);
        b[o + 1] = wrap(b[o + 1] - move.y - dt * (1.4 + (i % 5) * 0.15) - 8, 18) + 8;
        b[o + 2] = wrap(b[o + 2] - move.z, 40);
        f[o] = b[o] + Math.sin(this.flakeTime * 0.9 + i) * 0.4;
        f[o + 1] = b[o + 1];
        f[o + 2] = b[o + 2] + Math.cos(this.flakeTime * 0.7 + i * 1.3) * 0.4;
      }
      this.snowPoints.geometry.attributes.position.needsUpdate = true;
      this.snowPoints.position.copy(cameraPos);
    }
  }
}
