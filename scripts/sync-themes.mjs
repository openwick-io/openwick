#!/usr/bin/env node
// Bundles the Openwick themes (github.com/openwick-io/openwick-themes) into a generated JSON asset that
// the app lazy-loads when the theme list opens. It is the offline fallback for the live catalogue.
//
//   node scripts/sync-themes.mjs
//
// The themes are read from OPENWICK_THEMES_DIR, else vendor/openwick-themes. Without either, the
// committed snapshot is kept. Every theme is checked against the sha256 in index.json.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = process.env.OPENWICK_THEMES_DIR
  ? resolve(process.env.OPENWICK_THEMES_DIR)
  : join(root, 'vendor/openwick-themes');
const out = join(root, 'apps/app/src/generated/themes-snapshot.json');

if (!existsSync(join(dir, 'index.json'))) {
  if (existsSync(out)) {
    console.log(`sync-themes: ${dir} is not checked out, keeping the committed snapshot.`);
    process.exit(0);
  }
  console.error(`sync-themes: no themes at ${dir} (set OPENWICK_THEMES_DIR to a checkout).`);
  process.exit(1);
}

const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));
if (index.format !== 1 || !Array.isArray(index.themes)) {
  console.error('sync-themes: unsupported index.json format');
  process.exit(1);
}
const sources = {};
for (const t of index.themes) {
  const bytes = readFileSync(join(dir, t.path));
  if (createHash('sha256').update(bytes).digest('hex') !== t.sha256) {
    console.error(
      `sync-themes: ${t.path} does not match its sha256 in index.json (run tools/build.mjs in the themes repository)`,
    );
    process.exit(1);
  }
  sources[t.id] = bytes.toString('utf8');
}
let commit = null;
try {
  commit = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
} catch {
  /* not a git checkout */
}
const json = JSON.stringify({ commit, index, sources });
if (!existsSync(out) || readFileSync(out, 'utf8') !== json) {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, json);
  console.log(
    `sync-themes: ${index.themes.length} themes bundled (${(json.length / 1024).toFixed(1)} KB)`,
  );
} else {
  console.log(`sync-themes: up to date (${index.themes.length} themes)`);
}
