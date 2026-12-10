// Content scripts declared in the manifest cannot be ES modules, and Vite cannot build several IIFE
// entries in one pass: build each one as a single self-contained IIFE file into dist/.
import { build } from 'vite';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const entries = {
  'content-loader': 'src/content/loader.ts',
  'gdocs-main': 'src/content/gdocs-main.ts', // world: MAIN
  'gdocs-bridge': 'src/content/gdocs-bridge.ts',
};

for (const [name, entry] of Object.entries(entries)) {
  await build({
    configFile: false,
    root,
    publicDir: false,
    build: {
      outDir: resolve(root, 'dist'),
      emptyOutDir: false,
      target: 'chrome111',
      lib: { entry: resolve(root, entry), formats: ['iife'], name: `OmniSpell_${name.replace(/-/g, '_')}`, fileName: () => `${name}.js` },
    },
  });
}
