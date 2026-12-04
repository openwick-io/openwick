#!/usr/bin/env node
// Bundles the Openwick Library (git submodule at vendor/openwick-library) into a generated JSON asset that the
// app lazy-loads when the Indicators & Strategies dialog opens. It is the offline fallback for the live catalogue.
//
//   node scripts/sync-library.mjs
//
// Every script is checked against the sha256 in index.json, so a corrupt checkout fails loudly here.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const lib = join(root, 'vendor/openwick-library');
const out = join(root, 'apps/app/src/generated/library-snapshot.json');

if (!existsSync(join(lib, 'index.json'))) {
  if (existsSync(out)) {
    console.log(
      'sync-library: vendor/openwick-library is not checked out, keeping the committed snapshot.',
    );
    process.exit(0);
  }
  console.error(
    'sync-library: run `git submodule update --init` first (vendor/openwick-library is missing).',
  );
  process.exit(1);
}

const index = JSON.parse(readFileSync(join(lib, 'index.json'), 'utf8'));
if (index.format !== 1 || !Array.isArray(index.scripts)) {
  console.error('sync-library: unsupported index.json format');
  process.exit(1);
}
const sources = {};
for (const s of index.scripts) {
  const bytes = readFileSync(join(lib, s.path));
  const sha = createHash('sha256').update(bytes).digest('hex');
  if (sha !== s.sha256) {
    console.error(
      `sync-library: ${s.path} does not match its sha256 in index.json (run tools/build-index.mjs in the library)`,
    );
    process.exit(1);
  }
  sources[s.id] = bytes.toString('utf8');
}
let commit = null;
try {
  commit = execFileSync('git', ['-C', lib, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
} catch {
  /* not a git checkout */
}
const json = JSON.stringify({ commit, index, sources });
if (!existsSync(out) || readFileSync(out, 'utf8') !== json) {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, json);
  console.log(
    `sync-library: ${index.scripts.length} scripts bundled (${(json.length / 1024).toFixed(1)} KB)`,
  );
} else {
  console.log(`sync-library: up to date (${index.scripts.length} scripts)`);
}
