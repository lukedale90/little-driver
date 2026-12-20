import { defineConfig } from 'vite';

// Relative base so the built game works from any folder (GitHub Pages, Netlify, a USB stick...)
export default defineConfig({
  base: './',
  server: { host: true },
  // three.js is most of the bundle; one file is fine for a game like this.
  build: { chunkSizeWarningLimit: 900 },
});
