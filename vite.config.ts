import { defineConfig } from 'vite';

// GitHub Pages serves this project from https://einkaktus64.github.io/lumenfall/
// so assets must be referenced relative to that sub-path.
export default defineConfig({
  base: '/lumenfall/',
  build: {
    target: 'es2022',
    sourcemap: false,
    assetsInlineLimit: 0,
  },
  server: {
    host: true,
  },
});