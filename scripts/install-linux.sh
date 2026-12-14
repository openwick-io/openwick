#!/usr/bin/env bash
# Build Openwick from source and install it as a normal desktop app (no root needed for the app itself).
#
#   ./scripts/install-linux.sh              install to ~/.local  (binary, icon, menu entry)
#   ./scripts/install-linux.sh --uninstall  remove everything it installed
#   ./scripts/install-linux.sh --help
#
# Options:  --prefix DIR   install under DIR instead of ~/.local
#           --yes          don't ask before installing system packages / toolchains
#           --no-build     reuse an existing release build (target/release/openwick-app)
set -euo pipefail

PREFIX="${HOME}/.local"
ASSUME_YES=0
DO_BUILD=1
UNINSTALL=0

while [ $# -gt 0 ]; do
  case "$1" in
    --prefix) PREFIX="${2:?--prefix needs a directory}"; shift 2 ;;
    --yes | -y) ASSUME_YES=1; shift ;;
    --no-build) DO_BUILD=0; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    -h | --help) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option: $1 (try --help)" >&2; exit 2 ;;
  esac
done

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BIN_DIR="$PREFIX/bin"
APP_DIR="$PREFIX/share/applications"
ICON_BASE="$PREFIX/share/icons/hicolor"
BIN="$BIN_DIR/openwick"
DESKTOP="$APP_DIR/openwick.desktop"

if [ -t 1 ]; then B=$'\033[1m'; G=$'\033[32m'; Y=$'\033[33m'; R=$'\033[31m'; N=$'\033[0m'; else B=; G=; Y=; R=; N=; fi
step() { printf '%s==>%s %s%s%s\n' "$G" "$N" "$B" "$*" "$N"; }
warn() { printf '%swarning:%s %s\n' "$Y" "$N" "$*" >&2; }
die() { printf '%serror:%s %s\n' "$R" "$N" "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

confirm() {
  [ "$ASSUME_YES" = 1 ] && return 0
  [ -t 0 ] || return 1
  read -r -p "$1 [y/N] " a
  [[ "$a" =~ ^[Yy] ]]
}

# ---------------------------------------------------------------- uninstall
if [ "$UNINSTALL" = 1 ]; then
  step "Removing Openwick from $PREFIX"
  rm -fv "$BIN" "$DESKTOP"
  find "$ICON_BASE" -name 'openwick.png' -print -delete 2>/dev/null || true
  have update-desktop-database && update-desktop-database "$APP_DIR" 2>/dev/null || true
  have gtk-update-icon-cache && gtk-update-icon-cache -q -t "$ICON_BASE" 2>/dev/null || true
  echo "Done. Your workspace data (drawings, scripts) lives in the app's webview storage and was left alone."
  exit 0
fi

[ "$(uname -s)" = "Linux" ] || die "this installer is for Linux (use 'pnpm tauri:build' on other systems)."

# ---------------------------------------------------------------- system libraries (Tauri 2 needs WebKitGTK)
install_system_deps() {
  . /etc/os-release 2>/dev/null || true
  local id="${ID:-} ${ID_LIKE:-}" cmd
  case "$id" in
    *debian* | *ubuntu*)
      cmd="apt-get update && apt-get install -y build-essential curl wget file pkg-config libssl-dev libxdo-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev" ;;
    *fedora* | *rhel* | *centos*)
      cmd="dnf install -y webkit2gtk4.1-devel openssl-devel curl wget file libappindicator-gtk3-devel librsvg2-devel libxdo-devel pkgconf-pkg-config gcc gcc-c++ make && dnf group install -y c-development" ;;
    *arch* | *manjaro*)
      cmd="pacman -S --needed --noconfirm webkit2gtk-4.1 base-devel curl wget file openssl xdotool libappindicator-gtk3 librsvg" ;;
    *suse*)
      cmd="zypper install -y webkit2gtk3-devel libopenssl-devel curl wget file libappindicator3-devel librsvg-devel xdotool gcc gcc-c++ make pkg-config" ;;
    *) warn "unknown distribution; install the Tauri prerequisites yourself: https://v2.tauri.app/start/prerequisites/#linux"; return 1 ;;
  esac
  echo "  sudo sh -c '$cmd'"
  if confirm "Install these packages with sudo?"; then
    sudo sh -c "$cmd"
  else
    die "missing system libraries. Install them with the command above and re-run."
  fi
}

step "Checking system libraries"
have pkg-config || { warn "pkg-config is missing"; install_system_deps || true; }
missing=0
for lib in webkit2gtk-4.1 libsoup-3.0 gtk+-3.0 openssl; do
  pkg-config --exists "$lib" 2>/dev/null || { warn "missing development files for $lib"; missing=1; }
done
[ "$missing" = 0 ] || install_system_deps

# ---------------------------------------------------------------- toolchains
step "Checking toolchains"
if ! have node || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  die "Node.js 20 or newer is required (https://nodejs.org or your package manager)."
fi

TMP_BIN=""
if ! have pnpm; then
  have corepack || die "pnpm is missing and corepack isn't available. Install pnpm: https://pnpm.io/installation"
  TMP_BIN="$(mktemp -d)"
  trap 'rm -rf "$TMP_BIN"' EXIT
  corepack enable --install-directory "$TMP_BIN"
  export PATH="$TMP_BIN:$PATH"
fi

if ! have cargo; then
  echo "Rust is required to build the desktop app."
  if confirm "Install Rust via rustup (https://rustup.rs)?"; then
    curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
    # shellcheck disable=SC1091
    . "$HOME/.cargo/env"
  else
    die "install Rust from https://rustup.rs and re-run."
  fi
fi

# The frontend bundles the engine's wasm build (used by the browser worker), so wasm tooling is needed too.
# The target may come from rustup or from a distribution package (e.g. Arch's rust-wasm), so look in the sysroot.
if [ ! -d "$(rustc --print sysroot)/lib/rustlib/wasm32-unknown-unknown" ]; then
  have rustup && rustup target add wasm32-unknown-unknown || die "add the wasm32-unknown-unknown Rust target (rustup target add wasm32-unknown-unknown, or your distribution's package for it)."
fi
if ! have wasm-pack; then
  step "Installing wasm-pack (one-off, via cargo)"
  cargo install wasm-pack --locked
fi

# ---------------------------------------------------------------- build
if [ "$DO_BUILD" = 1 ]; then
  cd "$ROOT"
  step "Installing JavaScript dependencies"
  pnpm install --frozen-lockfile
  step "Building the script engine (wasm)"
  pnpm engine:wasm
  step "Building the desktop app (first build takes a few minutes)"
  pnpm --filter @openwick/app tauri build --no-bundle
fi

BUILT=""
for c in "$ROOT/target/release/openwick-app" "$ROOT/apps/app/src-tauri/target/release/openwick-app"; do
  [ -x "$c" ] && BUILT="$c" && break
done
[ -n "$BUILT" ] || die "release binary not found (expected target/release/openwick-app)."

# ---------------------------------------------------------------- install
step "Installing into $PREFIX"
install -Dm755 "$BUILT" "$BIN"

ICONS="$ROOT/apps/app/src-tauri/icons"
install -Dm644 "$ICONS/32x32.png" "$ICON_BASE/32x32/apps/openwick.png"
install -Dm644 "$ICONS/128x128.png" "$ICON_BASE/128x128/apps/openwick.png"
install -Dm644 "$ICONS/128x128@2x.png" "$ICON_BASE/256x256/apps/openwick.png"
[ -f "$ICONS/icon.png" ] && install -Dm644 "$ICONS/icon.png" "$ICON_BASE/512x512/apps/openwick.png"

mkdir -p "$APP_DIR"
cat > "$DESKTOP" <<EOF
[Desktop Entry]
Type=Application
Name=Openwick
GenericName=Charting platform
Comment=Free, open-source charting and backtesting
Exec=$BIN
Icon=openwick
Terminal=false
Categories=Office;Finance;
Keywords=trading;charts;crypto;candles;backtest;tradingview;
StartupWMClass=openwick-app
EOF
chmod 644 "$DESKTOP"

have update-desktop-database && update-desktop-database "$APP_DIR" 2>/dev/null || true
have gtk-update-icon-cache && gtk-update-icon-cache -q -t "$ICON_BASE" 2>/dev/null || true

echo
step "Openwick is installed"
echo "  Launch it from your application menu, or run: openwick"
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) warn "$BIN_DIR is not in your PATH; add it to start Openwick from a terminal." ;;
esac
echo "  Update: git pull && ./scripts/install-linux.sh        Remove: ./scripts/install-linux.sh --uninstall"
