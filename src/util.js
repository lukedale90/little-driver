import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const UP = new THREE.Vector3(0, 1, 0);

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}
export const damp = (current, target, rate, dt) => lerp(current, target, 1 - Math.exp(-rate * dt));

// Small deterministic random number generator, so the world looks the same every time.
export function rng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Paint a whole geometry one colour (as a vertex colour attribute), so several
// coloured parts can be merged into a single mesh.
export function paint(geometry, color) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  if (g.attributes.uv) g.deleteAttribute('uv');
  return g;
}

// Build geometry from a list of [geometry, colour, transform] parts.
export function build(parts) {
  const geos = parts.map(([geo, color, fn]) => {
    if (fn) fn(geo);
    return paint(geo, color);
  });
  return mergeGeometries(geos, false);
}

// Merge geometries that may differ in attributes (keeps position + normal only).
export function mergeSimple(geos) {
  return mergeGeometries(
    geos.map((g) => {
      const n = g.index ? g.toNonIndexed() : g.clone();
      for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal') n.deleteAttribute(k);
      if (!n.attributes.normal) n.computeVertexNormals();
      return n;
    }),
    false,
  );
}

export const box = (w, h, d, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
export const cyl = (rt, rb, h, seg = 12, x = 0, y = 0, z = 0) =>
  new THREE.CylinderGeometry(rt, rb, h, seg).translate(x, y, z);
export const sphere = (r, x = 0, y = 0, z = 0, w = 10, h = 8) =>
  new THREE.SphereGeometry(r, w, h).translate(x, y, z);

export const vcMat = (opts = {}) => new THREE.MeshLambertMaterial({ vertexColors: true, ...opts });

// Draw text/emoji onto a canvas and return it as a texture.
export function canvasTexture(w, h, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export const EMOJI_FONT = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';

export function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// A sign board texture with centred text.
export function signTexture(text, { w = 512, h = 128, bg = '#1d3f8f', fg = '#ffffff', font = 'bold 72px sans-serif', border = '#ffffff' } = {}) {
  return canvasTexture(w, h, (ctx) => {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    if (border) {
      ctx.strokeStyle = border;
      ctx.lineWidth = Math.max(4, h * 0.06);
      ctx.strokeRect(ctx.lineWidth, ctx.lineWidth, w - ctx.lineWidth * 2, h - ctx.lineWidth * 2);
    }
    ctx.fillStyle = fg;
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, w / 2, h / 2 + 4);
  });
}

// Snow cover: one shared value (0..1) that whitens any material passed to snowify().
export const SNOW = { value: 0 };
export function snowify(mat, amount = 0.85) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSnow = SNOW;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uSnow;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>\n  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.93, 0.98), uSnow * ${amount.toFixed(2)});`,
      );
  };
  mat.customProgramCacheKey = () => 'snow' + amount;
  return mat;
}
