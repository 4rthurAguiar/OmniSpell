// Fails the build if dist/manifest.json references a file that was not emitted (including assets of its HTML pages).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';

const dist = join(import.meta.dirname, '..', 'dist');
const manifest = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));

const refs = [
  manifest.background?.service_worker,
  manifest.action?.default_popup,
  manifest.options_page,
  manifest.side_panel?.default_path,
  ...Object.values(manifest.action?.default_icon ?? {}),
  ...Object.values(manifest.icons ?? {}),
  ...(manifest.content_scripts ?? []).flatMap((c) => [...(c.js ?? []), ...(c.css ?? [])]),
  ...(manifest.web_accessible_resources ?? []).flatMap((w) => w.resources),
].filter(Boolean);

// Assets referenced by the extension HTML pages.
for (const page of refs.filter((r) => r.endsWith('.html'))) {
  const html = readFileSync(join(dist, page), 'utf8');
  for (const [, url] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    if (!/^(https?:|data:|#)/.test(url)) refs.push(posix.normalize(posix.join(posix.dirname(page), url)).replace(/^\//, ''));
  }
}

const missing = refs.filter((ref) => {
  if (!ref.includes('*')) return !existsSync(join(dist, ref));
  const dir = join(dist, dirname(ref));
  return !existsSync(dir) || readdirSync(dir).length === 0;
});

if (missing.length) {
  console.error(`dist/manifest.json references missing files:\n  ${missing.join('\n  ')}`);
  process.exit(1);
}
console.log(`verify-dist: OK — ${new Set(refs).size} files referenced by dist/manifest.json are present.`);
