#!/usr/bin/env node
// Prints the CHANGELOG.md section for a version:  node scripts/release-notes.mjs 0.1.0   (a leading "v" is fine)
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const version = (process.argv[2] ?? '').replace(/^v/, '');
if (!version) {
  console.error('usage: release-notes.mjs <version>');
  process.exit(2);
}
const file = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'CHANGELOG.md');
const lines = readFileSync(file, 'utf8').split('\n');
const start = lines.findIndex((l) => l.startsWith(`## [${version}]`));
if (start < 0) {
  console.error(`CHANGELOG.md has no section for ${version}`);
  process.exit(1);
}
let end = lines.findIndex((l, i) => i > start && /^## \[/.test(l));
if (end < 0) end = lines.length;
const body = lines
  .slice(start + 1, end)
  .filter((l) => !/^\[[^\]]+\]: https?:/.test(l))
  .join('\n')
  .trim();
const tag = `v${version}`;
const repo = 'https://github.com/openwick-io/openwick';
console.log(`${body}

## Download

| Platform | File |
| --- | --- |
| Linux (x64) | \`.AppImage\`, \`.deb\`, \`.rpm\` |
| macOS (Apple Silicon, Intel) | \`.dmg\` |
| Windows (x64) | \`.msi\`, \`.exe\` |
| Android | \`.apk\` (allow installs from your browser when asked) |

Or use the web app at [openwick.io/app](https://openwick.io/app) with nothing to install. The installers are not
code-signed yet, so macOS and Windows may show a security warning on first start. Linux users can also build from
source with \`./scripts/install-linux.sh\`, see [docs/install.md](${repo}/blob/${tag}/docs/install.md).

---

**Full changelog:** [CHANGELOG.md](${repo}/blob/${tag}/CHANGELOG.md)`);
