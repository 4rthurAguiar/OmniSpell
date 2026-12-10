import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const src = resolve(import.meta.dirname, 'src');

// Emits src/manifest.json into dist/ with the version from package.json.
const manifest = (): Plugin => ({
  name: 'emit-manifest',
  generateBundle() {
    const json = JSON.parse(readFileSync(resolve(src, 'manifest.json'), 'utf8'));
    json.version = JSON.parse(readFileSync(resolve(import.meta.dirname, 'package.json'), 'utf8')).version;
    this.emitFile({ type: 'asset', fileName: 'manifest.json', source: JSON.stringify(json, null, 2) });
  },
});

// Main build: popup/options pages, the service worker and the lazily imported content engine (all ES modules).
// The content-script loader must be a classic script, so it has its own IIFE build (vite.loader.config.ts).
export default defineConfig({
  root: src,
  base: '',
  plugins: [react(), manifest()],
  build: {
    outDir: resolve(import.meta.dirname, 'dist'),
    emptyOutDir: true,
    target: 'chrome110',
    modulePreload: false,
    rolldownOptions: {
      // Keep content-engine's `start` export: loader.ts imports it at runtime.
      preserveEntrySignatures: 'exports-only',
      input: {
        popup: resolve(src, 'popup/index.html'),
        options: resolve(src, 'options/index.html'),
        sidepanel: resolve(src, 'sidepanel/index.html'),
        background: resolve(src, 'background/index.ts'),
        'content-engine': resolve(src, 'content/engine.ts'),
      },
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
});
