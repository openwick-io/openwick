#!/usr/bin/env node
// Sets the app version everywhere it is declared, so a release tag, the installers and the updater agree:
//   node scripts/set-version.mjs 0.1.0      write the version
//   node scripts/set-version.mjs --check    print the version and fail if the files disagree
//   node scripts/set-version.mjs --check v0.1.0   ...and also fail if it differs from a release tag
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cargoToml = resolve(root, 'Cargo.toml');
const jsonFiles = [
  resolve(root, 'apps/app/package.json'),
  resolve(root, 'apps/app/src-tauri/tauri.conf.json'),
];
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

const cargoRe = /(\[workspace\.package\][^[]*?\nversion\s*=\s*")([^"]+)(")/;
const readCargo = () => readFileSync(cargoToml, 'utf8').match(cargoRe)?.[2];
const readJson = (f) => JSON.parse(readFileSync(f, 'utf8')).version;

const [flag, arg] = process.argv.slice(2);
if (flag === '--check') {
  const versions = {
    'Cargo.toml': readCargo(),
    ...Object.fromEntries(jsonFiles.map((f) => [f.slice(root.length + 1), readJson(f)])),
  };
  const unique = new Set(Object.values(versions));
  if (unique.size !== 1) {
    console.error('Version mismatch:', versions);
    process.exit(1);
  }
  const [version] = unique;
  if (arg && arg.replace(/^v/, '') !== version) {
    console.error(
      `Tag ${arg} does not match the app version ${version}. Run: node scripts/set-version.mjs ${arg.replace(/^v/, '')}`,
    );
    process.exit(1);
  }
  console.log(version);
} else {
  const version = (flag ?? '').replace(/^v/, '');
  if (!SEMVER.test(version)) {
    console.error('Usage: node scripts/set-version.mjs <major.minor.patch>   (or --check [tag])');
    process.exit(1);
  }
  writeFileSync(cargoToml, readFileSync(cargoToml, 'utf8').replace(cargoRe, `$1${version}$3`));
  for (const f of jsonFiles) {
    // Keep the files' own formatting: replace only the top-level "version" value.
    writeFileSync(
      f,
      readFileSync(f, 'utf8').replace(/("version"\s*:\s*")[^"]+(")/, `$1${version}$2`),
    );
  }
  console.log(
    `Version set to ${version}. Commit, then tag: git tag v${version} && git push origin v${version}`,
  );
}
