#!/usr/bin/env python3
"""Caret-alignment agreement metric for the .docx -> BarStock converter.

tools/docx_to_barstock.py decides, for every chord over a lyric line, which
syllable the chord belongs to. That decision has never been measured -- the
existing QA harness only counts whether a line aligned at all, not whether it
aligned in the right PLACE. This tool computes, independently of the converter,
the *reference anchor* for each chord (the character of the lyric that the
source document's own geometry puts the chord over) and scores the converter's
picks against it.

Reference model
---------------
The chord-docx corpus is set in Arial Bold, so the reference measures the lyric
in BOLD advance widths and at CHARACTER resolution:

  * each character of the lyric occupies the span [w(lyric[:i]), w(lyric[:i+1]))
  * a chord at x anchors to the character whose span x falls in, with an exact
    boundary belonging to the character on its LEFT (a chord whose left edge
    sits exactly at the right edge of "t" is over the "t")
  * a chord over whitespace belongs to the next word's first character
  * a chord past the last character is excluded -- a four-bar chord line is
    routinely twice as wide as the words under it, and those trailing chords
    legally have no syllable

Chord x positions come from the converter's own parse (`parse_chord_line`, so
the bar-anchor convention is shared and the metric isolates the LYRIC-side
error), but they are inverted back to a character index and re-measured in
bold via `bold_columns` before scoring -- not read off `ChordLine.columns`
directly. As of #4 the converter's own `text_width` measures in bold too, so
this re-measure is now an identity map (see the Honesty note below); the
indirection is kept because it is what makes the metric correct regardless of
which weight the converter happens to use, rather than something that must be
re-derived if that changes again.

What the headline number MEANS (read before quoting it)
-------------------------------------------------------
"Exact" is agreement with RAW WORD GEOMETRY, and since #304 the converter
deliberately does not reproduce raw geometry: it snaps every anchor back to
the onset of the syllable it falls inside. So the number fell from ~98% to
~74% exact / ~95% near the day snapping landed, and that drop is the feature,
not a regression. The distribution is the part to read: leftward deltas are
snapping, rightward deltas are the collision force-place.

This asymmetry is deliberate and load-bearing. The reference must NOT snap.
When it shared the converter's anchoring convention wholesale, it was blind to
the convention being wrong -- the bar-line anchor bug (#304) biased every
barred chord a full character left and the metric read 98% throughout, because
the reference derived its anchors from the same columns. A reference that
models only the source geometry can see the converter's rules go wrong; one
that models the converter's rules cannot.

Honesty note
------------
The converter switched to bold metrics and character-resolution anchoring in
#4, so the converter and this reference now share a width model and
agreement partly measures self-consistency. Its value is:

  1. the baseline -- how far off word-snapping plus regular metrics were,
  2. catching parse-layer bugs where the converter's effective geometry
     diverges from the raw line, PROVIDED the divergence is one this reference
     does not share. A blanked-out "Label:" prefix is NOT such a case and was
     wrongly cited here: `bold_columns` re-measures the converter's own
     `ChordLine.measured`, so a prefix the parser blanks is blanked on both
     sides and the metric scores the pair as agreeing. What it does catch is
     the converter applying a different anchoring RULE to the same geometry
     (word-snapping, the collision force-place, the beat-marker skip),
  3. a regression net.

A fully independent gold standard -- chord positions extracted from the
source's own PDF rendering -- is a follow-up, not this tool.

Usage:
    python3 tools/docx_alignment_qa.py                   # default corpus
    python3 tools/docx_alignment_qa.py <dir-or-file> ... # explicit targets
    python3 tools/docx_alignment_qa.py --json > report.json
"""
import argparse
import bisect
import collections
import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
for _p in (REPO_ROOT, REPO_ROOT / "tools"):
    if str(_p) not in sys.path:
        sys.path.insert(0, str(_p))

from arial_metrics import text_width, unknown_chars  # noqa: E402
from docx_to_barstock import (  # noqa: E402
    convert_docx_to_barstock,
    parse_chord_line,
)
from docx_to_barstock import text_width as converter_width  # noqa: E402
from docx_to_barstock_qa import collect_paths  # noqa: E402

# The chord-docx clone. A superset of the Country Book set (the four books draw
# on the same flat corpus), so the baseline covers Country Book and then some.
DEFAULT_CORPUS = Path.home() / "src" / "chord-docx"

# A caret within this many characters of the reference counts as "near". Two is
# roughly one syllable's slack: it forgives "sitting on the 'r' of 'traveling'
# instead of the 't'", not "sitting on the wrong word".
NEAR_TOLERANCE = 2


# ---------------------------------------------------------------------------
# Reference anchors
# ---------------------------------------------------------------------------

def _prefix_widths(s, bold=True):
    """Cumulative advance width before each character, plus the total."""
    out = [0]
    for ch in s:
        out.append(out[-1] + text_width(ch, bold=bold))
    return out


def reference_anchors_from_columns(columns, lyric):
    """Expected caret character index per chord, from source geometry alone.

    For each chord x (bold advance units): the index i of the character whose
    horizontal span (width(lyric[:i]), width(lyric[:i+1])] contains x, skipping
    whitespace (a chord over a space belongs to the next word's first char).
    Chords past the last character are excluded (legal trailing chords).
    Indices are non-decreasing by construction since columns are sorted.
    """
    if not lyric.strip():
        return []
    prefix = _prefix_widths(lyric)

    anchors = []
    for entry in columns:
        x = entry[0]
        # Boundary belongs to the character on the left, so step back one from
        # the first prefix at or beyond x. A chord past the lyric's right edge
        # lands past the last character and falls out below.
        i = max(0, bisect.bisect_left(prefix, x) - 1)
        while i < len(lyric) and lyric[i].isspace():
            i += 1
        if i >= len(lyric):
            continue          # past the end, or only trailing space under it
        anchors.append(i)
    return anchors


def bold_columns(chord_line_parse):
    """Re-measure a parsed chord line's anchors in bold Arial units.

    `ChordLine.columns` carries each anchor as a width of a prefix of
    `ChordLine.measured`, measured in whatever weight the converter's own
    `text_width` uses (bold, as of #4 -- it was regular before). That prefix
    is recovered exactly via `converter_width`, the SAME function the
    converter used to produce `columns` (its outputs are strictly increasing,
    so the inversion is unique), and then re-measured in bold. Post-#4 the two
    weights are identical, so this is an identity map over `columns` -- kept
    anyway so the metric stays correct if the converter's weight ever diverges
    from bold again, without needing to be re-derived; see the Honesty note
    at the top of this file.
    """
    measured = chord_line_parse.measured
    converter = [0]
    for ch in measured:
        converter.append(converter[-1] + converter_width(ch))
    bold = _prefix_widths(measured)

    out = []
    for x, chord in chord_line_parse.columns:
        i = bisect.bisect_left(converter, x)
        if i >= len(converter) or converter[i] != x:
            # Unreachable by construction: every column is a prefix width of
            # `measured`. Raising rather than clamping is deliberate -- a
            # clamp here would silently shift the reference anchor for that
            # chord, which is exactly the class of quiet wrongness this branch
            # of work exists to remove. If this ever fires, the converter's
            # column convention and `measured` have come apart.
            raise ValueError(
                f"chord column {x} is not a prefix width of the measured "
                f"chord line {chord_line_parse.measured!r} (chord {chord!r})"
            )
        out.append((bold[i], chord))
    return out


def reference_anchors(chord_line, lyric):
    """Expected caret character index per chord of a raw chord line."""
    cl = parse_chord_line(chord_line)
    if cl is None:
        return []
    return reference_anchors_from_columns(bold_columns(cl), lyric)


# ---------------------------------------------------------------------------
# Scoring
# ---------------------------------------------------------------------------

def score(trace_entry, expected):
    """Compare one trace entry's picks against the reference anchors.

    Picks and reference anchors are paired positionally -- caret i belongs to
    chord i on both sides. `total` is the larger of the two counts, so a
    converter that placed fewer (or more) carets than the source geometry calls
    for is charged for the difference rather than having it disappear.
    """
    picks = trace_entry.get("picks") or []
    exact = near = 0
    for pick, ref in zip(picks, expected):
        delta = abs(pick - ref)
        if delta == 0:
            exact += 1
        if delta <= NEAR_TOLERANCE:
            near += 1
    return {"exact": exact, "near": near, "total": max(len(picks), len(expected))}


def score_entry(trace_entry):
    """Score a trace entry against anchors recomputed from its own chord line."""
    expected = reference_anchors(
        trace_entry.get("chordLine", ""), trace_entry.get("lyric", "")
    )
    return score(trace_entry, expected)


def entry_deltas(trace_entry, expected):
    """Signed pick-minus-reference offset for every positionally paired chord.

    Positive means the placed caret sits to the RIGHT of the reference
    character (after it); negative means to the left; zero is an exact match.
    Pairs the same way `score()` does (stops at the shorter of picks/
    expected), so an unpaired chord on either side contributes no delta --
    see `unplaced_count` for that count instead. This is the evidence behind
    the "every disagreement is to the RIGHT" / "deltas skip +1" claims in
    docs/archive.md, which the
    exact/near/total triple alone cannot reproduce.
    """
    picks = trace_entry.get("picks") or []
    return [pick - ref for pick, ref in zip(picks, expected)]


def unplaced_count(trace_entry, expected):
    """Reference anchors this entry's picks reach no caret for at all.

    Source geometry can call for more chords than the converter placed (the
    prefix rule stops at the first chord it cannot place); those anchors are
    already charged against `score()`'s `total` but don't appear in
    `entry_deltas` (nothing to subtract them from). This isolates that count.
    """
    picks = trace_entry.get("picks") or []
    return max(0, len(expected) - len(picks))


def score_conversion(conv):
    """Roll up every alignment-trace entry of one conversion.

    `exact`/`near`/`total` are the original three keys, unchanged (`score()`
    and `score_entry()` are pinned to that exact shape by TestScore/
    TestScoreEntry -- this is the aggregation layer, free to grow). `histogram`
    (signed pick-minus-reference tally, `entry_deltas`) and `unplaced`
    (`unplaced_count`) are additive: together they let the direction/tail
    evidence in the agreement report be regenerated from a fresh run, not just
    asserted.

    `unknownWidths` is `{char: count}` over every character of every scored
    line that has no entry in the Arial table and was therefore measured at
    `DEFAULT_WIDTH`. A gap there is otherwise silent -- both the converter and
    this reference guess the same wrong width, so agreement stays high while
    the anchors are wrong. The curly-quote/dash/ellipsis class was found by eye
    (Task I2); this makes the next one a number in the report.
    """
    totals = {"exact": 0, "near": 0, "total": 0}
    histogram = collections.Counter()
    unknown = collections.Counter()
    unplaced = 0
    for entry in conv.stats.get("alignmentTrace", []):
        lyric = entry.get("lyric", "")
        chord_line = entry.get("chordLine", "")
        expected = reference_anchors(chord_line, lyric)
        s = score(entry, expected)
        for k in totals:
            totals[k] += s[k]
        for d in entry_deltas(entry, expected):
            histogram[d] += 1
        unplaced += unplaced_count(entry, expected)
        unknown.update(unknown_chars(lyric))
        unknown.update(unknown_chars(chord_line))
    totals["histogram"] = dict(histogram)
    totals["unplaced"] = unplaced
    totals["unknownWidths"] = dict(unknown)
    return totals


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def evaluate_file(path):
    row = {"path": str(path), "song": Path(path).stem,
           "exact": 0, "near": 0, "total": 0, "error": ""}
    try:
        conv = convert_docx_to_barstock(str(path))
    except Exception as exc:  # noqa: BLE001 - converter treated as a black box
        row["error"] = f"{type(exc).__name__}: {exc}"
        return row
    row.update(score_conversion(conv))
    return row


def rollup(rows):
    """Corpus-wide summary. `deltas`/`unplaced` are additive to the original
    files/chords/exact/near/*_pct keys -- see `score_conversion`'s docstring.
    Rows from files that errored (no `histogram`/`unplaced` keys, since
    `evaluate_file` returns before scoring) contribute nothing, via `.get`.
    """
    total = sum(r["total"] for r in rows)
    exact = sum(r["exact"] for r in rows)
    near = sum(r["near"] for r in rows)

    histogram = collections.Counter()
    unknown = collections.Counter()
    for r in rows:
        histogram.update(r.get("histogram", {}))
        unknown.update(r.get("unknownWidths", {}))
    unplaced = sum(r.get("unplaced", 0) for r in rows)
    paired = sum(histogram.values())
    rightward = sum(v for d, v in histogram.items() if d > 0)
    leftward = sum(v for d, v in histogram.items() if d < 0)

    return {
        "files": len(rows),
        "files_with_errors": sum(1 for r in rows if r["error"]),
        "files_with_chords_over_lyrics": sum(1 for r in rows if r["total"]),
        "chords": total,
        "exact": exact,
        "near": near,
        "exact_pct": round(100.0 * exact / total, 1) if total else 0.0,
        "near_pct": round(100.0 * near / total, 1) if total else 0.0,
        "unplaced": unplaced,
        # Characters measured at DEFAULT_WIDTH for want of a table entry --
        # a silent-wrong-anchor class, surfaced as a number. See
        # `score_conversion`.
        "unknown_widths": {
            "chars": sum(unknown.values()),
            "distinct": len(unknown),
            "histogram": dict(unknown),
        },
        "deltas": {
            "paired": paired,
            "rightward": rightward,
            "leftward": leftward,
            "histogram": dict(histogram),
        },
    }


def format_report(rows, summary):
    lines = [f"{'song':56s} {'exact':>7s} {'near':>7s} {'total':>7s}",
             "-" * 80]
    for r in sorted(rows, key=lambda x: x["song"]):
        if r["error"]:
            lines.append(f"{r['song'][:56]:56s} {'ERROR':>7s}  {r['error'][:40]}")
            continue
        lines.append(f"{r['song'][:56]:56s} {r['exact']:7d} {r['near']:7d} {r['total']:7d}")
    lines.append("")
    lines.append(f"files:                      {summary['files']}")
    lines.append(f"  with chords over lyrics:  {summary['files_with_chords_over_lyrics']}")
    lines.append(f"  converter errors:         {summary['files_with_errors']}")
    lines.append(f"chords scored:              {summary['chords']}")
    lines.append(f"  exact:                    {summary['exact']} ({summary['exact_pct']}%)")
    lines.append(f"  near (<={NEAR_TOLERANCE} chars):          {summary['near']} ({summary['near_pct']}%)")
    lines.append(f"  unplaced (no caret at all): {summary['unplaced']}")

    u = summary["unknown_widths"]
    lines.append(
        f"chars with no width entry:  {u['chars']} ({u['distinct']} distinct)"
    )
    if u["chars"]:
        top = sorted(u["histogram"].items(), key=lambda kv: -kv[1])[:8]
        lines.append("  " + "  ".join(f"{ch!r}: {n}" for ch, n in top))

    d = summary["deltas"]
    if d["paired"]:
        zero = d["histogram"].get(0, 0)
        lines.append("")
        lines.append(
            f"paired deltas (pick - reference): {d['paired']}  "
            f"rightward {d['rightward']}  leftward {d['leftward']}  zero {zero}"
        )
        top = sorted(d["histogram"].items(), key=lambda kv: -kv[1])[:8]
        lines.append("  top offsets (delta: count, % of paired):")
        for delta, count in top:
            pct = 100.0 * count / d["paired"]
            lines.append(f"    {delta:+4d}: {count:6d} ({pct:4.1f}%)")
    return "\n".join(lines)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("targets", nargs="*",
                    help=f".docx files or directories (default: {DEFAULT_CORPUS})")
    ap.add_argument("--json", action="store_true", help="machine-readable output")
    args = ap.parse_args(argv)

    targets = args.targets or [str(DEFAULT_CORPUS)]
    paths = collect_paths(targets)
    if not paths:
        print(f"no .docx files found in {targets}", file=sys.stderr)
        return 2

    rows = [evaluate_file(p) for p in paths]
    summary = rollup(rows)
    if args.json:
        print(json.dumps({"corpus": summary, "files": rows}, indent=2))
    else:
        print(format_report(rows, summary))
    return 0


if __name__ == "__main__":
    sys.exit(main())
