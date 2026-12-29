#!/usr/bin/env node
// Builds crates/trade-wasm (the paper trading account) into apps/app/src/trade/wasm, a gitignored build output, when it
// is missing or older than its sources. Needs Rust, the wasm32 target and wasm-pack.
import { execSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'apps/app/src/trade/wasm');
const built = join(out, 'openwick_trade_bg.wasm');
const newest = Math.max(
  ...['crates/trade', 'crates/trade-wasm'].flatMap((c) => [
    statSync(join(root, c, 'Cargo.toml')).mtimeMs,
    ...readdirSync(join(root, c, 'src')).map((f) => statSync(join(root, c, 'src', f)).mtimeMs),
  ]),
);
if (existsSync(built) && statSync(built).mtimeMs >= newest) process.exit(0);
console.log('ensure-trade-wasm: building (wasm-pack)...');
try {
  execSync(
    `wasm-pack build crates/trade-wasm --release --target web --no-pack --out-name openwick_trade --out-dir "${out}"`,
    { cwd: root, stdio: 'inherit' },
  );
} catch {
  console.error(
    'ensure-trade-wasm: build failed. Install Rust + `rustup target add wasm32-unknown-unknown` + wasm-pack, then retry.',
  );
  process.exit(1);
}
