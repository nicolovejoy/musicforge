#!/bin/sh
# Manual check for lilypond/page-start-clef-key.ily (Lane A, Task 1).
#
# Usage: tools/page_start_manual_check.sh WRAPPER.ly OUTDIR [MAX_PASSES]
#
# Compiles WRAPPER.ly the way the backend will: pass one with an empty
# page-start list; while the chart is multi-page and a pass reports a page
# start that was not in its input list, another pass (up to MAX_PASSES,
# default 3) with the union of every page start seen so far.  Prints each
# pass's .pagestarts sidecar.  The wrapper's relative \include "../Core/..."
# must resolve from where it sits; every output goes to OUTDIR only.
set -eu
wrapper=$1
outdir=$2
max=${3:-3}
include="$(cd "$(dirname "$0")/.." && pwd)/lilypond/page-start-clef-key.ily"
mkdir -p "$outdir"
name=$(basename "$wrapper" .ly)
seen=""          # union of page starts so far, one "BAR NUM DEN" per line
i=1
while [ "$i" -le "$max" ]; do
  locs="'($(printf '%s\n' "$seen" | awk 'NF == 3 {printf "(%s %s . %s) ", $1, $2, $3}'))"
  settings="$outdir/$name.pass$i.pagestart-settings.ly"
  report="$outdir/$name.pass$i.pagestarts"
  printf '#(define page-start-report-file "%s")\n#(define page-start-locations %s)\n\\include "%s"\n' \
    "$report" "$locs" "$include" > "$settings"
  log="$outdir/$name.pass$i.log"
  if ! lilypond -dinclude-settings="$settings" -o "$outdir/$name.pass$i" "$wrapper" \
    > "$log" 2>&1; then
    echo "== pass $i: lilypond failed; its log ($log) follows" >&2
    cat "$log" >&2
    exit 1
  fi
  echo "== pass $i $locs"
  cat "$report"
  starts=$(sed -n '2,$p' "$report")
  if [ -z "$starts" ]; then echo "single page or no music after page 1: done"; break; fi
  new=$(printf '%s\n%s\n' "$seen" "$starts" | awk 'NF == 3' | sort -u)
  if [ "$new" = "$(printf '%s\n' "$seen" | awk 'NF == 3' | sort -u)" ]; then
    echo "converged: every page start is in the input list"; break
  fi
  seen=$new
  i=$((i + 1))
done
