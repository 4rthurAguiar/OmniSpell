import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Content scripts declared in the manifest cannot be ES modules: build the tiny loader as one IIFE file.
export default defineConfig({
  publicDir: false,
  build: {
    outDir: resolve(import.meta.dirname, 'dist'),
    emptyOutDir: false,
    target: 'chrome110',
    lib: {
      entry: resolve(import.meta.dirname, 'src/content/loader.ts'),
      formats: ['iife'],
      name: 'SpellcheckLoader',
      fileName: () => 'content-loader.js',
    },
  },
});
