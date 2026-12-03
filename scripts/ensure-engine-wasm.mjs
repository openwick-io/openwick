#!/usr/bin/env node
// The engine's wasm/ folder is a build output (gitignored upstream), so a fresh submodule checkout has no wasm.
// Build it with wasm-pack when missing:  pnpm engine:wasm   (needs Rust, the wasm32 target and wasm-pack)
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = join(root, 'vendor/openwick-engine/packages/engine-js');
if (!existsSync(join(pkg, 'package.json'))) {
  console.error(
    'ensure-engine-wasm: run `git submodule update --init` first (vendor/openwick-engine is missing).',
  );
  process.exit(1);
}
if (existsSync(join(pkg, 'wasm/openwick_engine_bg.wasm'))) process.exit(0);
console.log('ensure-engine-wasm: building the engine wasm (wasm-pack)...');
try {
  execSync('npm run build', { cwd: pkg, stdio: 'inherit' });
} catch {
  console.error(
    'ensure-engine-wasm: build failed. Install Rust + `rustup target add wasm32-unknown-unknown` + wasm-pack, then retry.',
  );
  process.exit(1);
}
