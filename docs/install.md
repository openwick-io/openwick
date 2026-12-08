# Install

Openwick runs in the browser at [openwick.io/app](https://openwick.io/app) with nothing to install. The desktop app
adds the native script engine and a saved local workspace.

## Download

Installers for Linux, macOS and Windows are attached to each
[GitHub release](https://github.com/openwick-io/openwick/releases) and listed on
[openwick.io/download](https://openwick.io/download).

| Platform             | File                        |
| -------------------- | --------------------------- |
| Linux (x64)          | `.AppImage`, `.deb`, `.rpm` |
| macOS (Apple, Intel) | `.dmg`                      |
| Windows (x64)        | `.msi`, `.exe`              |
| Android (7 or newer) | `.apk`                      |

The builds are not code-signed yet. macOS and Windows may show a security warning on first start.

## Build and install on Linux

```sh
git clone --recurse-submodules https://github.com/openwick-io/openwick.git && cd openwick
./scripts/install-linux.sh        # builds from source, installs to ~/.local (menu entry + `openwick` command)
./scripts/install-linux.sh --uninstall
```

The script checks for the WebKitGTK libraries, Node 20+, pnpm, Rust and wasm-pack, offers to install what is
missing (apt, dnf, pacman and zypper are recognised), then builds and installs without root. Re-run it after
`git pull` to update. Options: `--prefix DIR`, `--yes`, `--no-build`.

## Run the web app locally

```sh
pnpm install
pnpm dev                       # http://localhost:5173
pnpm build && pnpm preview     # production build
```

Append `?demo=1` to use the demo data without touching the network, and `?symbol=ETHUSDT&tf=15m` to pick a
symbol and timeframe.
