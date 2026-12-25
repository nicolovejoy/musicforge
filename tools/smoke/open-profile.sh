#!/bin/sh
# Opens Edge on a signed-in smoke profile with a DevTools port, so cdp-run.mjs can
# drive it while Playwright MCP drives the primary account (two-account smokes).
# Usage: SMOKE_PROFILE=<profile folder name> tools/smoke/open-profile.sh [url]
#   SMOKE_PROFILE names a folder under ~/Library/Application Support/musicforge-smoke-profiles/.
#   The profiles and their accounts are listed in the private ops notes, not here.
#   SMOKE_CDP_PORT (default 9333).
# Always --mute-audio: headless or not, the metronome would play on the Mac's speakers.
if [ -z "$SMOKE_PROFILE" ]; then
  echo "Set SMOKE_PROFILE to the name of a smoke profile folder." >&2
  exit 1
fi
PORT="${SMOKE_CDP_PORT:-9333}"
PROFILE="$HOME/Library/Application Support/musicforge-smoke-profiles/$SMOKE_PROFILE"
if [ ! -d "$PROFILE" ]; then
  echo "No profile folder at $PROFILE" >&2
  exit 1
fi
exec "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" \
  --user-data-dir="$PROFILE" --remote-debugging-port="$PORT" --no-first-run --mute-audio \
  --window-size=834,1194 "${1:-https://www.musicforge.org/}"
