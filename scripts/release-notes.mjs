#!/usr/bin/env node
// Prints the text of a draft release:  node scripts/release-notes.mjs 0.1.0   (a leading "v" is fine)
const version = (process.argv[2] ?? '').replace(/^v/, '');
if (!version) {
  console.error('usage: release-notes.mjs <version>');
  process.exit(2);
}
const tag = `v${version}`;
const repo = 'https://github.com/openwick-io/openwick';
console.log(`## Download

| Platform | File |
| --- | --- |
| Linux (x64) | \`.AppImage\`, \`.deb\`, \`.rpm\` |
| macOS (Apple Silicon, Intel) | \`.dmg\` |
| Windows (x64) | \`.msi\`, \`.exe\` |
| Android | \`.apk\` (allow installs from your browser when asked) |

Or use the web app at [openwick.io/app](https://openwick.io/app) with nothing to install. The installers are not
code-signed yet, so macOS and Windows may show a security warning on first start. Linux users can also build from
source with \`./scripts/install-linux.sh\`, see [docs/install.md](${repo}/blob/${tag}/docs/install.md).`);
