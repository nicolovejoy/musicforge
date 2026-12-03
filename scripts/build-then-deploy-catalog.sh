#!/usr/bin/env bash
#
# Build catalog, upload to S3, and deploy to Fly.
#
# Usage:
#   ./scripts/build-then-deploy-catalog.sh            # build + upload + deploy
#   ./scripts/build-then-deploy-catalog.sh --no-deploy # build + upload only
#   ./scripts/build-then-deploy-catalog.sh --dry-run   # build only (no upload, no deploy)
#
# Prerequisites:
#   - Python 3 with sqlite3 (standard lib)
#   - AWS CLI configured (for S3 upload)
#   - Fly CLI authenticated (for deploy)
#   - lilypond-data/ submodule checked out

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"

DEPLOY=true
UPLOAD=true

for arg in "$@"; do
  case "$arg" in
    --no-deploy) DEPLOY=false ;;
    --dry-run)   DEPLOY=false; UPLOAD=false ;;
    -h|--help)
      sed -n '2,/^$/{ s/^# //; s/^#//; p }' "$0"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

echo "=== Building catalog ==="
python3 "$PROJECT_DIR/build_catalog.py" \
  --ranges-file "$PROJECT_DIR/lilypond-data/Wrappers/range-data.txt" \
  --custom-dir "$PROJECT_DIR/custom-charts"

# Quick sanity check: count songs with tempo
TOTAL=$(sqlite3 "$PROJECT_DIR/catalog.db" "SELECT COUNT(*) FROM songs")
WITH_TEMPO=$(sqlite3 "$PROJECT_DIR/catalog.db" "SELECT COUNT(*) FROM songs WHERE tempo_bpm IS NOT NULL")
echo "Catalog: $TOTAL songs, $WITH_TEMPO with tempo data"

if [ "$WITH_TEMPO" -eq 0 ]; then
  echo "WARNING: No songs have tempo data. Tempo parser may be broken." >&2
fi

if [ "$UPLOAD" = true ]; then
  echo "=== Uploading catalog.db to S3 ==="
  aws s3 cp "$PROJECT_DIR/catalog.db" s3://musicforge-pdfs/catalog.db
  echo "Uploaded."
else
  echo "=== Skipping S3 upload (dry run) ==="
fi

if [ "$DEPLOY" = true ]; then
  echo "=== Deploying to Fly ==="
  flyctl deploy --config "$PROJECT_DIR/fly.toml"
  echo "Deployed. Firestore sync runs on startup."
else
  echo "=== Skipping deploy ==="
fi

echo "=== Done ==="
