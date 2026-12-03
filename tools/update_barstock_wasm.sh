#!/usr/bin/env bash
#
# Regenerate the vendored WASM build of barstock-core
# (frontend/src/wasm/barstock-core/).
#
# Run this after bumping the barstock-core submodule pin (#273) — same
# pin-bump-then-refresh shape as lilypond-data's catalog pipeline. The
# vendored copy is what actually ships: Vercel builds the frontend straight
# from frontend/src/wasm/barstock-core/, no Rust toolchain involved, so a pin
# bump with no re-vendor silently keeps shipping the old chart engine.
#
# Also writes frontend/src/wasm/barstock-core/VENDORED_FROM with the
# barstock-core commit SHA this build ran against. CI compares that stamp to
# the submodule's pinned SHA and fails the build if they diverge, so a
# pin-bumped-but-not-revendored commit can't merge silently.
#
# Requires: Rust + wasm32-unknown-unknown target, wasm-pack.
#   rustup target add wasm32-unknown-unknown
#   cargo install wasm-pack
#
# Usage (from repo root or anywhere):
#   tools/update_barstock_wasm.sh

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$HERE/.." && pwd)"
SUBMODULE_DIR="$REPO_ROOT/barstock-core"
VENDOR_DIR="$REPO_ROOT/frontend/src/wasm/barstock-core"
BUILD_OUT="$SUBMODULE_DIR/pkg"

if [ ! -f "$SUBMODULE_DIR/Cargo.toml" ]; then
  echo "error: barstock-core submodule not checked out." >&2
  echo "  run: git submodule update --init barstock-core" >&2
  exit 1
fi

if ! command -v wasm-pack >/dev/null 2>&1; then
  echo "error: wasm-pack not found. Install: cargo install wasm-pack" >&2
  exit 1
fi

rm -rf "$BUILD_OUT"

# wasm-pack must run from the crate directory; contained to this subshell so
# the rest of the script stays at the repo root.
(
  cd "$SUBMODULE_DIR"
  wasm-pack build --target web --out-dir pkg --features wasm
)

# Filenames match what's already vendored — see: ls frontend/src/wasm/barstock-core/
VENDORED_FILES=(
  barstock_core_bg.wasm
  barstock_core_bg.wasm.d.ts
  barstock_core.d.ts
  barstock_core.js
  package.json
  README.md
)

for f in "${VENDORED_FILES[@]}"; do
  cp "$BUILD_OUT/$f" "$VENDOR_DIR/$f"
done

BUILT_SHA="$(cd "$SUBMODULE_DIR" && git rev-parse HEAD)"
printf '%s\n' "$BUILT_SHA" > "$VENDOR_DIR/VENDORED_FROM"

rm -rf "$BUILD_OUT"

echo "Vendored WASM refreshed from barstock-core @ $BUILT_SHA"
echo "Review the diff (git status / git diff frontend/src/wasm/barstock-core/), then commit."
