#!/usr/bin/env python3
"""
QA harness for the .docx -> BarStock spike converter (tools/docx_to_barstock.py).

Same shape as tools/ly_to_barstock_qa.py: a black-box harness that runs the
converter over a corpus and scores the output against fixed checks, so a
hardening pass can be measured rather than asserted.

Checks:

  runs             converter completes without raising and without emitting its
                    own "# ERROR:" marker
  valid_barstock   output parses via the backend barstock parser
                    (chart_to_lilypond.parse_chart) -- the same parser the app
                    uses for authored charts
  headers          Title and Key are present and non-empty
  chords           at least one bar line survived into the output (skipped
                    for filenames marked Lyrics, which are lyrics-only by
                    design)
  chord_symbols    every chord cell in every bar line is a recognizable chord
                    symbol (validated with chord_converter.parse_root, the
                    backend's own root parser) or an explicit "-" no-chord
  lyrics           at least one lyric line survived (skipped for filenames
                    marked Bass -- including the "Chords Only" synonym --
                    which are chord-only by design)

A song "passes" only if every applicable check passes. Warnings emitted by the
converter (capo, bar-less source, dropped text, title mismatch, ...) are
counted and categorized separately -- they are lossy-conversion reports, not
failures.

Usage:
    python3 tools/docx_to_barstock_qa.py <dir-of-docx>
    python3 tools/docx_to_barstock_qa.py <file.docx> [...] --table
    python3 tools/docx_to_barstock_qa.py <dir> --json > report.json

Exit code is nonzero if any song fails any check.
"""
import argparse
import collections
import json
import os
import re
import sys
from dataclasses import asdict, dataclass, field
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
for _p in (REPO_ROOT, REPO_ROOT / "tools"):
    if str(_p) not in sys.path:
        sys.path.insert(0, str(_p))

from docx_to_barstock import convert_docx_to_barstock, parse_filename  # noqa: E402
from chart_to_lilypond import parse_chart  # noqa: E402
from chord_converter import parse_root  # noqa: E402

CHECK_NAMES = [
    "runs",
    "valid_barstock",
    "headers",
    "chords",
    "chord_symbols",
    "lyrics",
]

# Converter warnings are free text; these patterns bucket them for the report.
WARNING_CATEGORIES = [
    ("capo", re.compile(r"^capo \d+")),
    ("bar-less source", re.compile(r"bar-less")),
    ("inline meter change", re.compile(r"inline meter")),
    ("dropped pre-bar text", re.compile(r"dropped non-chord text")),
    ("unrecognized chord token", re.compile(r"unrecognized chord token")),
    ("title mismatch", re.compile(r"title mismatch")),
    ("two keys in filename", re.compile(r"names two keys")),
    ("bass chart", re.compile(r"BASS chart")),
    ("lyrics-only filename", re.compile(r"marks this LYRICS-only")),
    ("no chords recovered", re.compile(r"no chord bars recovered")),
    ("Roman-numeral chart", re.compile(r"Roman-numeral")),
    ("arrangement ruler dropped", re.compile(r"arrangement ruler")),
    ("rhythm glyph line dropped", re.compile(r"rhythm/count-in glyph")),
    ("repeat markers dropped", re.compile(r"repeat markers on a lyric line")),
]


def categorize_warning(text):
    for name, pattern in WARNING_CATEGORIES:
        if pattern.search(text):
            return name
    return "other"


def output_bar_lines(chart):
    for section in chart["sections"]:
        for line in section["lines"]:
            if line["type"] == "bars":
                yield line


def output_has_lyrics(chart):
    for section in chart["sections"]:
        for line in section["lines"]:
            if line["type"] == "lyrics" and line["content"].strip():
                return True
    return False


def bad_chord_symbols(chart):
    """Chord cells that the backend's own root parser cannot read.

    A BarStock bar cell may hold several space-separated chords, a "-"
    no-chord, a "%" repeat, or a "/" beat repeat -- all legal and skipped here.
    Annotation prefixes (^ stop, > push, * hold) are stripped before parsing.
    """
    bad = []
    for line in output_bar_lines(chart):
        for cell in line["chords"]:
            for tok in cell.split():
                tok = tok.lstrip("^>*")
                if tok in ("-", "%", "/", ""):
                    continue
                root, _rest = parse_root(tok)
                if root is None:
                    bad.append(tok)
    return bad


@dataclass
class QAResult:
    path: str
    title: str = ""
    error: str = ""
    checks: dict = field(default_factory=dict)
    details: dict = field(default_factory=dict)
    warnings: list = field(default_factory=list)
    stats: dict = field(default_factory=dict)

    @property
    def applicable(self):
        names = list(CHECK_NAMES)
        kind = self.stats.get("kind")
        if kind == "bass":
            # Chords-only by design (includes the "Chords Only" filename
            # synonym) -- no lyrics to check.
            names.remove("lyrics")
        elif kind == "lyrics":
            # Lyrics-only by design -- no chords to check.
            names.remove("chords")
        return names

    @property
    def passed(self):
        return bool(self.checks) and all(
            self.checks.get(name, False) for name in self.applicable
        )


def _all_fail(result, reason):
    result.error = reason
    result.checks = {name: False for name in CHECK_NAMES}
    # Both error paths reach here -- the converter raising (before any trace
    # exists) and a chart that came back "# ERROR:" (after `evaluate_song`
    # already set these two from a real trace). Stamping 0.0 either way keeps
    # every row of the report the same shape, so a consumer never has to guess
    # whether a missing key means "no chords" or "errored".
    result.stats["alignmentExactPct"] = 0.0
    result.stats["alignmentNearPct"] = 0.0
    return result


def _alignment_agreement_pcts(conv):
    """Corpus-agreement percentages for one conversion's alignment trace.

    Delegates to tools/docx_alignment_qa.py's scorer so a per-file report
    carries the same exact/near definition as the corpus-wide agreement run
    (docs/archive.md), instead of a
    second implementation drifting from it. Imported lazily -- docx_alignment_qa
    imports `collect_paths` from this module at its own top, so an eager
    import here would be circular at module-load time; by the time a song is
    evaluated, both modules are fully loaded either way.
    """
    from docx_alignment_qa import score_conversion  # noqa: E402 (lazy, see above)

    totals = score_conversion(conv)
    total = totals["total"]
    return {
        "alignmentExactPct": round(100.0 * totals["exact"] / total, 1) if total else 0.0,
        "alignmentNearPct": round(100.0 * totals["near"] / total, 1) if total else 0.0,
    }


def evaluate_song(path):
    path = Path(path)
    result = QAResult(path=str(path))
    meta = parse_filename(path.stem)
    result.title = meta.title
    result.stats = {"kind": meta.kind}

    try:
        conv = convert_docx_to_barstock(str(path))
    except Exception as exc:  # noqa: BLE001 - converter treated as a black box
        return _all_fail(result, f"converter raised {type(exc).__name__}: {exc}")

    result.warnings = list(conv.warnings)
    # `alignmentTrace` is per-chord observability for tools/docx_alignment_qa.py,
    # which reads it off the Conversion directly. Copying it here would carry
    # every chord and lyric line of the corpus into this report's --json (a 9x
    # size increase) for checks that never look at it.
    result.stats.update({k: v for k, v in conv.stats.items()
                         if k != "alignmentTrace"})
    result.stats.update(_alignment_agreement_pcts(conv))

    if conv.chart.startswith("# ERROR:"):
        return _all_fail(result, conv.chart.strip())
    result.checks["runs"] = True

    try:
        chart = parse_chart(conv.chart)
    except Exception as exc:  # noqa: BLE001
        result.checks["valid_barstock"] = False
        result.details["valid_barstock"] = f"parse_chart raised {type(exc).__name__}: {exc}"
        for name in CHECK_NAMES:
            result.checks.setdefault(name, False)
        return result
    result.checks["valid_barstock"] = True

    result.checks["headers"] = bool(chart.get("title", "").strip()) and bool(
        chart.get("key", "").strip()
    )
    if not result.checks["headers"]:
        result.details["headers"] = (
            f"title={chart.get('title')!r} key={chart.get('key')!r}"
        )

    bars = list(output_bar_lines(chart))
    result.checks["chords"] = bool(bars)
    if not bars:
        result.details["chords"] = "no bar lines in output"

    bad = bad_chord_symbols(chart)
    result.checks["chord_symbols"] = not bad
    if bad:
        seen = sorted(set(bad))
        result.details["chord_symbols"] = f"{len(bad)} bad cells: {seen[:8]}"

    result.checks["lyrics"] = output_has_lyrics(chart)
    if not result.checks["lyrics"]:
        result.details["lyrics"] = "no lyric lines in output"

    return result


def collect_paths(targets):
    paths = []
    for t in targets:
        p = Path(t)
        if p.is_dir():
            paths.extend(sorted(p.glob("*.docx")))
        else:
            paths.append(p)
    return [p for p in paths if not p.name.startswith("~$")]


def run_qa(paths):
    return [evaluate_song(p) for p in paths]


def format_summary(results):
    lines = []
    total = len(results)
    lines.append(f"songs: {total}")
    clean = [r for r in results if r.passed and not r.warnings]
    warned = [r for r in results if r.passed and r.warnings]
    failed = [r for r in results if not r.passed]
    lines.append(f"  convert clean (all checks, no warnings): {len(clean)}")
    lines.append(f"  convert with warnings (all checks pass): {len(warned)}")
    lines.append(f"  fail (>=1 check):                        {len(failed)}")
    lines.append("")
    lines.append("per-check pass rate:")
    for name in CHECK_NAMES:
        applicable = [r for r in results if name in r.applicable]
        ok = sum(1 for r in applicable if r.checks.get(name))
        lines.append(f"  {name:16s} {ok}/{len(applicable)}")

    counts = collections.Counter()
    for r in results:
        for w in r.warnings:
            counts[categorize_warning(w)] += 1
    songs = collections.Counter()
    for r in results:
        for cat in {categorize_warning(w) for w in r.warnings}:
            songs[cat] += 1
    if counts:
        lines.append("")
        lines.append("warning categories (occurrences / songs affected):")
        for cat, n in counts.most_common():
            lines.append(f"  {cat:26s} {n:5d} / {songs[cat]}")

    aligned = sum(r.stats.get("aligned", 0) for r in results)
    alignable = sum(r.stats.get("alignable", 0) for r in results)
    if alignable:
        pct = 100.0 * aligned / alignable
        lines.append("")
        lines.append(
            f"caret alignment: {aligned}/{alignable} chord+lyric pairs aligned ({pct:.1f}%)"
        )
    lines.append(
        f"total bars emitted: {sum(r.stats.get('bars', 0) for r in results)}"
    )

    if failed:
        lines.append("")
        lines.append("failures:")
        for r in failed:
            bad = [n for n in r.applicable if not r.checks.get(n)]
            why = r.error or ", ".join(f"{n}: {r.details.get(n, '')}" for n in bad)
            lines.append(f"  {Path(r.path).stem}")
            lines.append(f"      {why}")
    return "\n".join(lines)


def format_table(results):
    header = f"{'song':52s} " + " ".join(f"{n[:9]:>9s}" for n in CHECK_NAMES) + "  warn"
    rows = [header, "-" * len(header)]
    for r in sorted(results, key=lambda x: x.path):
        marks = " ".join(
            f"{('ok' if r.checks.get(n) else ('--' if n not in r.applicable else 'FAIL')):>9s}"
            for n in CHECK_NAMES
        )
        rows.append(f"{Path(r.path).stem[:52]:52s} {marks}  {len(r.warnings)}")
    return "\n".join(rows)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[1])
    ap.add_argument("targets", nargs="+", help=".docx files or directories")
    ap.add_argument("--table", action="store_true", help="per-song check table")
    ap.add_argument("--json", action="store_true", help="machine-readable output")
    ap.add_argument("--warnings", action="store_true", help="list every warning")
    args = ap.parse_args(argv)

    paths = collect_paths(args.targets)
    if not paths:
        print("no .docx files found", file=sys.stderr)
        return 2
    results = run_qa(paths)

    if args.json:
        print(json.dumps([asdict(r) | {"passed": r.passed} for r in results], indent=2))
    else:
        if args.table:
            print(format_table(results))
            print()
        print(format_summary(results))
        if args.warnings:
            print("\nall warnings:")
            for r in results:
                for w in r.warnings:
                    print(f"  [{Path(r.path).stem[:40]}] {w}")

    return 0 if all(r.passed for r in results) else 1


if __name__ == "__main__":
    sys.exit(main())
