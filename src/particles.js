import * as THREE from 'three';

// Soft round puffs of smoke and steam, drawn as camera-facing quads in one draw call.
export class Puffs {
  constructor(scene, max = 600) {
    this.max = max;
    this.list = [];
    const base = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    geo.setAttribute('uv', base.attributes.uv);
    const attr = (n) => new THREE.InstancedBufferAttribute(new Float32Array(max * n), n).setUsage(THREE.DynamicDrawUsage);
    this.aOffset = attr(3);
    this.aSize = attr(1);
    this.aAlpha = attr(1);
    this.aTint = attr(3);
    geo.setAttribute('offset', this.aOffset);
    geo.setAttribute('psize', this.aSize);
    geo.setAttribute('palpha', this.aAlpha);
    geo.setAttribute('ptint', this.aTint);
    geo.instanceCount = 0;
    this.geo = geo;

    this.uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { light: { value: 1 } }]);
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      fog: true,
      vertexShader: `
        attribute vec3 offset; attribute float psize; attribute float palpha; attribute vec3 ptint;
        varying vec2 vUv; varying float vAlpha; varying vec3 vTint;
        #include <common>
        #include <fog_pars_vertex>
        void main() {
          vUv = uv; vAlpha = palpha; vTint = ptint;
          vec4 mvPosition = viewMatrix * vec4(offset, 1.0);
          mvPosition.xy += position.xy * psize;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `
        uniform float light;
        varying vec2 vUv; varying float vAlpha; varying vec3 vTint;
        #include <common>
        #include <fog_pars_fragment>
        void main() {
          float d = length(vUv - 0.5) * 2.0;
          float a = (1.0 - smoothstep(0.25, 1.0, d)) * vAlpha;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vTint * light, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    scene.add(this.mesh);
  }

  // pos/vel are world-space Vector3s. grey: 0 = black smoke, 1 = white steam. color overrides grey.
  emit(pos, vel, { life = 3, size0 = 0.8, size1 = 4, alpha = 0.7, grey = 0.5, color = null, rise = 1.5, drag = 0.6, glow = false } = {}) {
    if (this.list.length >= this.max) this.list.shift();
    const tint = color || [grey, grey, grey * 1.02];
    this.list.push({ p: pos.clone(), v: vel.clone(), age: 0, life, size0, size1, alpha, tint, rise, drag, glow });
  }

  update(dt, light = 1) {
    this.uniforms.light.value = light;
    const keep = [];
    for (const q of this.list) {
      q.age += dt;
      if (q.age >= q.life) continue;
      const k = Math.exp(-q.drag * dt);
      q.v.x *= k;
      q.v.z *= k;
      q.v.y = q.v.y * k + q.rise * dt;
      q.p.addScaledVector(q.v, dt);
      keep.push(q);
    }
    this.list = keep;
    const n = keep.length;
    for (let i = 0; i < n; i++) {
      const q = keep[i];
      const t = q.age / q.life;
      this.aOffset.setXYZ(i, q.p.x, q.p.y, q.p.z);
      this.aSize.setX(i, q.size0 + (q.size1 - q.size0) * Math.sqrt(t));
      this.aAlpha.setX(i, q.alpha * Math.min(1, q.age * 8) * (1 - t) * (1 - t));
      // Glowing sparks ignore the night and tunnel darkness.
      const k = q.glow ? 1 / Math.max(0.05, this.uniforms.light.value) : 1;
      this.aTint.setXYZ(i, q.tint[0] * k, q.tint[1] * k, q.tint[2] * k);
    }
    for (const a of [this.aOffset, this.aSize, this.aAlpha, this.aTint]) a.needsUpdate = true;
    this.geo.instanceCount = n;
  }
}
