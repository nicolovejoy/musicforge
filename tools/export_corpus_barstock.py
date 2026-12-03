#!/usr/bin/env python3
"""Batch-convert a whole .docx chord-chart corpus into BarStock .chart files.

Context: Eric (docs/archive.md, issue #304) --

    "Apply now and I will hand-fix. Run the conversion on the entire
    repository and put the resulting BarStock documents in a place where I
    can edit them. It isn't worth spending any more time on this batch of
    charts. We will leave this chart format behind."

tools/docx_to_barstock.py converts ONE file well (`convert_docx_to_barstock`).
tools/ingest_chord_docx.py is a book-aware, exclusion-applying, Firestore-
shaped PLANNER for four specific books and deliberately writes nothing. This
tool is neither of those: it is a flat, whole-corpus, filesystem-only batch
export -- every .docx in a directory becomes a sibling .chart file, no book
resolution, no exclusion rules (Eric said apply now, not "hold the capo
charts back"), no Firestore/S3 anywhere in this module.

Output convention: `.chart` is this project's established extension for
BarStock source text (see tools/migrate_to_firestore.py,
tools/backfill_chart_content.py) -- NOT `.txt`, which is what
docx_to_barstock.py's own --out flag writes (that flag predates there being
anywhere real for the output to go).

This is a ONE-WAY MIGRATION, not an ongoing projection: Eric is abandoning
the .docx sources and will hand-fix the emitted .chart files from here on.
That changes what "idempotent" has to mean -- a re-run must never clobber a
hand edit just because the freshly re-converted .docx would produce
different text than what's on disk now. The manifest (written into --out,
meant to be committed alongside the charts) records a sha256 of every file
THIS TOOL writes; a re-run only ever overwrites a target that is either
missing or still hashes to exactly what this tool last wrote there. Anything
else on disk -- a hand edit, or a file this tool never wrote in the first
place -- is left alone and reported as "modified-downstream", never
silently overwritten. See decide_action() for the exact rule, and --force
to override it when you explicitly want to discard downstream edits.

Honest failure handling: a raised exception, or a chart whose own first line
is an "# ERROR:" stub (the shape docx_to_barstock.py's CLI prints to stderr
on a caught exception -- see its main()), is recorded as failed and NO .chart
file is written for it. A missing chart is a visible gap; a garbage chart
that silently passes as real content is worse.

Presentation: the raw converter output is written to the author, not just
compared bit-for-bit -- see transform_chart_for_export(). This module owns
that transform (not docx_to_barstock.py, whose text also feeds the alignment
gallery and QA harness and must not change shape for those consumers).

Usage:
    python3 tools/export_corpus_barstock.py <corpus_dir> --out <dir> \\
        [--capo-key sounding|shape] [--manifest path.json] [--report path.md] \\
        [--force]
"""
import argparse
import hashlib
import json
import os
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
for _p in (REPO_ROOT, REPO_ROOT / "tools"):
    if str(_p) not in sys.path:
        sys.path.insert(0, str(_p))

from docx_to_barstock import CONVERTER_VERSION, convert_docx_to_barstock  # noqa: E402
from docx_to_barstock_qa import categorize_warning  # noqa: E402 -- reused, not duplicated

# Other document formats that occasionally sit next to a real .docx in Eric's
# corpus (e.g. a LibreOffice save of the same chart). This tool only converts
# .docx, but the report is meant to be a complete accounting of the corpus
# directory, so these are surfaced as "skipped" rather than silently invisible.
_OTHER_DOC_EXTENSIONS = {".odt", ".fodt", ".doc", ".rtf"}

CHART_EXTENSION = ".chart"

# Every status an ExportRow can carry. "written"/"updated" both mean this run
# wrote the file; "unchanged"/"modified-downstream" both mean it left the
# on-disk file exactly alone (the latter because it looks hand-edited).
STATUSES = ("written", "updated", "unchanged", "modified-downstream", "skipped", "failed")
WRITE_STATUSES = {"written", "updated"}


# ---------------------------------------------------------------------------
# Pure helpers
# ---------------------------------------------------------------------------

def _iter_files(corpus_dir):
    corpus_dir = Path(corpus_dir)
    return sorted((p for p in corpus_dir.iterdir() if p.is_file()), key=lambda p: p.name)


def discover_docx_files(corpus_dir):
    """Sorted list of top-level *.docx files (case-insensitive extension)."""
    return [p for p in _iter_files(corpus_dir) if p.suffix.lower() == ".docx"]


def discover_skipped_files(corpus_dir):
    """Sorted list of other document-format files this tool won't convert."""
    return [p for p in _iter_files(corpus_dir) if p.suffix.lower() in _OTHER_DOC_EXTENSIONS]


def output_basename(docx_path):
    """<name>.docx -> <name>.chart. Only the extension changes."""
    return Path(docx_path).stem + CHART_EXTENSION


def is_error_stub(chart_text):
    """True if `chart_text` IS an error report rather than a chart.

    Mirrors docx_to_barstock.py's CLI convention: on a caught exception it
    prints "# ERROR: <path>: <ExceptionType>: <message>" instead of a chart.
    convert_docx_to_barstock() itself never returns this today (its own
    failure mode is to raise), but a defensive check here means a future
    change to that convention can't silently start writing garbage files.
    """
    if not chart_text or not chart_text.strip():
        return True
    return chart_text.strip().splitlines()[0].lstrip().startswith("# ERROR:")


def count_chords(chart_text):
    """Count individual chord tokens across every bar line of an emitted chart.

    Mirrors the cell convention docx_to_barstock.py's `_bars_text` writes:
    "| cell | cell | ... |", where a cell may hold several space-separated
    chords, an explicit "-" (no chord), "%"/"/" (repeats), or an annotation
    prefix (^ push, > hold, * accent -- see docx_to_barstock_qa.bad_chord_
    symbols, which strips the same three characters for the same reason).
    Those placeholder tokens are not chords and are not counted.
    """
    total = 0
    for raw_line in chart_text.splitlines():
        line = raw_line.strip()
        if len(line) < 2 or not (line.startswith("|") and line.endswith("|")):
            continue
        for cell in line.strip("|").split("|"):
            for tok in cell.split():
                tok = tok.lstrip("^>*")
                if tok in ("", "-", "%", "/"):
                    continue
                total += 1
    return total


def sha256_hex(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


# ---------------------------------------------------------------------------
# Export presentation: header + duplicate-warning collapsing
#
# convert_docx_to_barstock()'s raw output is right for its other consumers
# (the alignment gallery, the QA harness) but wrong to hand to the author
# verbatim: its provenance line says "-- SPIKE", and a bar-less source can
# repeat the identical "# WARNING: bar-less chord line..." once per chord
# line -- 33 consecutive copies is typical, burying the actual chart. Both
# fixes are cosmetic to the comment block only; the Title/Key/Time headers
# and the chart body are untouched, byte-for-byte.
# ---------------------------------------------------------------------------

_WARNING_LINE_RE = re.compile(r"^# WARNING: ")
_ALREADY_COUNTED_RE = re.compile(r" \(x\d+\)$")


def build_export_header(source_name, converter_version=CONVERTER_VERSION):
    """Neutral, accurate provenance line for a file headed for hand-editing.
    No timestamp, no absolute path -- either would break determinism."""
    return (f'# Converted by tools/export_corpus_barstock.py '
            f'(docx_to_barstock.py {converter_version}) from "{source_name}" '
            f'-- for hand correction.')


def _collapse_warning_lines(lines):
    """Collapse RUNS of adjacent, byte-identical '# WARNING: ...' lines into
    one line with a "(xN)" count suffix. A warning that occurs once is left
    exactly as-is. Distinct warnings, and the existing order, are preserved
    -- only adjacent exact duplicates ever merge.

    Idempotent by construction: a first pass leaves at most one line per
    run, so a second pass over already-collapsed text finds no runs of
    length > 1 to merge. The `_ALREADY_COUNTED_RE` check is a defensive
    fallback for the pathological case of an already-suffixed line somehow
    repeating -- it merges without stacking a second "(xN)" suffix.
    """
    out = []
    i, n = 0, len(lines)
    while i < n:
        line = lines[i]
        if not _WARNING_LINE_RE.match(line):
            out.append(line)
            i += 1
            continue
        j = i
        while j < n and lines[j] == line:
            j += 1
        run_len = j - i
        if run_len == 1 or _ALREADY_COUNTED_RE.search(line):
            out.append(line)
        else:
            out.append(f"{line} (x{run_len})")
        i = j
    return out


def transform_chart_for_export(chart_text, source_name, converter_version=CONVERTER_VERSION):
    """Rewrite raw convert_docx_to_barstock() output for hand-editing.

    Two changes, both to the leading comment block only:
      1. the provenance comment line is replaced with a neutral one naming
         this exporter, the converter version, and the source .docx --
         build_export_header(). If line 0 isn't a comment (defensive: should
         never happen for real converter output), the header is PREPENDED
         instead of overwriting real content.
      2. consecutive identical "# WARNING: ..." lines collapse into one line
         with a count suffix -- _collapse_warning_lines().

    Idempotent: transforming already-transformed text is a no-op. Line 0 is
    either replaced with the same canonical value it already had (still a
    comment, so the "replace" branch fires again) or, in the prepend branch,
    becomes a comment itself -- so a second pass always takes the replace
    branch. Warning collapsing is idempotent per its own docstring.

    Warning COUNTS for the manifest/report must keep coming from the
    structured `conv.warnings` list, never from this transformed text --
    that contract lives in convert_one(), not here.
    """
    lines = chart_text.split("\n")
    header = build_export_header(source_name, converter_version)
    if lines and lines[0].lstrip().startswith("#"):
        lines[0] = header
    else:
        lines.insert(0, header)
    lines = _collapse_warning_lines(lines)
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Per-file conversion
# ---------------------------------------------------------------------------

@dataclass
class ExportRow:
    source: str
    output: str = ""
    status: str = "failed"          # one of STATUSES
    chords: int = 0
    warnings: list = field(default_factory=list)
    reason: str = ""
    sha256: str = None

    def to_manifest_dict(self):
        return {
            "source": self.source,
            "output": self.output,
            "status": self.status,
            "chords": self.chords,
            "warningCount": len(self.warnings),
            "warnings": list(self.warnings),
            "reason": self.reason,
            "sha256": self.sha256,
        }


def convert_one(path, capo_key, converter=convert_docx_to_barstock):
    """Run `converter` over one file. Never raises.

    Returns (ExportRow, chart_text_or_None). chart_text is None exactly when
    status is "failed" -- callers must not write a file in that case.
    Row.status starts as "written" as a placeholder; export_corpus() is what
    actually decides written/updated/unchanged/modified-downstream, since
    that decision needs to see the filesystem.
    """
    source = Path(path).name
    output = output_basename(path)
    try:
        conv = converter(path, capo_key=capo_key)
    except Exception as exc:  # noqa: BLE001 - a batch must survive one bad file
        return ExportRow(source, output, "failed", reason=f"{type(exc).__name__}: {exc}"), None
    if is_error_stub(conv.chart):
        reason = (conv.chart.strip().splitlines()[0]
                   if conv.chart and conv.chart.strip() else "empty conversion output")
        return ExportRow(source, output, "failed", reason=reason), None
    chart_text = transform_chart_for_export(conv.chart, source)
    row = ExportRow(
        source, output, "written",
        chords=count_chords(chart_text),
        warnings=list(conv.warnings),  # structured -- never derived from the collapsed text
    )
    return row, chart_text


def decide_action(existing_text, prior_hash, new_text, force=False):
    """Pure decision for one output file against what's on disk.

    existing_text -- current on-disk content, or None if no file exists yet
    prior_hash    -- sha256 THIS TOOL last recorded as its own write for this
                      output (from a prior manifest), or None if there's no
                      such record
    new_text      -- freshly (re)converted content this run would write
    force         -- when True, always prefer new_text -- DESTROYS any hand
                      edit found on disk

    Returns "written" | "updated" | "unchanged" | "modified-downstream".
    "written"/"updated" mean the caller should write new_text; the other two
    mean leave the file alone. A file is only ever overwritten (non-force)
    when nothing is there yet, or what's there hashes to exactly what this
    tool last wrote -- anything else (a hand edit, or a file this tool never
    wrote) is "modified-downstream" and is never silently clobbered.
    """
    if existing_text is None:
        return "written"
    if force:
        return "unchanged" if existing_text == new_text else "updated"
    if prior_hash is not None and sha256_hex(existing_text) == prior_hash:
        return "unchanged" if existing_text == new_text else "updated"
    return "modified-downstream"


def export_corpus(corpus_dir, out_dir, capo_key="sounding", converter=convert_docx_to_barstock,
                   prior_hashes=None, force=False):
    """Convert every *.docx in corpus_dir into out_dir/<name>.chart.

    A migration, not a projection: once written, a target is only ever
    overwritten again if it still matches what this tool last wrote there
    (per `prior_hashes`, normally loaded from a prior manifest) -- see
    decide_action(). Anything else on disk is reported "modified-downstream"
    and left untouched, unless `force=True`. Other document formats sitting
    in corpus_dir are reported "skipped", not silently ignored. Returns rows
    sorted by source basename.
    """
    corpus_dir = Path(corpus_dir)
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    prior_hashes = prior_hashes or {}

    rows = []
    for path in discover_docx_files(corpus_dir):
        row, chart_text = convert_one(path, capo_key, converter=converter)
        if chart_text is not None:
            out_path = out_dir / row.output
            existing = out_path.read_text() if out_path.exists() else None
            prior_hash = prior_hashes.get(row.output)
            status = decide_action(existing, prior_hash, chart_text, force=force)
            if status in WRITE_STATUSES:
                out_path.write_text(chart_text)
                row.sha256 = sha256_hex(chart_text)
            elif status == "modified-downstream":
                # Never adopt a hand-edited (or unrecognized) file's hash as
                # "ours" -- carry the OLD recorded hash forward unchanged
                # (may be None) so the protection persists on every future
                # run, not just this one, until --force is used.
                row.sha256 = prior_hash
            else:  # unchanged
                row.sha256 = sha256_hex(chart_text)
            row.status = status
        rows.append(row)

    for path in discover_skipped_files(corpus_dir):
        rows.append(ExportRow(
            path.name, "", "skipped",
            reason=f"{path.suffix} is not a .docx source -- not converted",
        ))

    rows.sort(key=lambda r: r.source)
    return rows


# ---------------------------------------------------------------------------
# Manifest (machine-readable)
# ---------------------------------------------------------------------------

def load_prior_hashes(manifest_path):
    """output basename -> sha256 this tool recorded as its own last write,
    read from a prior manifest. {} if the path is missing or unreadable --
    the safe default, since it makes every on-disk file "unrecognized"
    (modified-downstream) rather than silently adopting it as ours."""
    manifest_path = Path(manifest_path)
    if not manifest_path.exists():
        return {}
    try:
        data = json.loads(manifest_path.read_text())
    except (json.JSONDecodeError, OSError):
        return {}
    return {
        f["output"]: f["sha256"]
        for f in data.get("files", [])
        if f.get("output") and f.get("sha256")
    }


def build_manifest(rows, capo_key, converter_version=CONVERTER_VERSION):
    """JSON-serializable manifest. Stable-sorted so it diffs cleanly.

    Belongs in --out and should be committed alongside the .chart files --
    it IS the hand-edit protection record; without it, the next run treats
    every file as unrecognized (see load_prior_hashes()'s safe default).
    """
    rows_sorted = sorted(rows, key=lambda r: r.source)
    totals = {status: sum(1 for r in rows_sorted if r.status == status) for status in STATUSES}
    return {
        "converterVersion": converter_version,
        "capoKey": capo_key,
        "totals": totals,
        "files": [r.to_manifest_dict() for r in rows_sorted],
    }


def write_manifest(manifest, path):
    text = json.dumps(manifest, indent=2, sort_keys=True) + "\n"
    Path(path).write_text(text)
    return text


# ---------------------------------------------------------------------------
# Report (human-facing, content completeness only)
# ---------------------------------------------------------------------------

def _group_warnings(rows):
    """{category: count} across every warning on a row that has a chart
    (written/updated/unchanged/modified-downstream -- not skipped/failed).
    Always derived from the structured `row.warnings`, never from the
    collapsed on-disk text, so these totals don't move when the collapse
    transform's presentation does."""
    counts = {}
    for row in rows:
        if row.status in ("skipped", "failed"):
            continue
        for w in row.warnings:
            cat = categorize_warning(w)
            counts[cat] = counts.get(cat, 0) + 1
    return counts


def render_report(rows, capo_key, converter_version=CONVERTER_VERSION):
    """Markdown report: content completeness only (documents -> charts).

    Deliberately never computes or prints a percentage anywhere -- this
    project was burned once already by a report that blended content
    completeness with a *different* measure (reference completeness against
    a book) into one number that understated how much work was left. This
    tool only ever sees the corpus directory, has no notion of reference
    completeness, and reports raw counts for exactly that reason.
    """
    rows = sorted(rows, key=lambda r: r.source)
    totals = {status: sum(1 for r in rows if r.status == status) for status in STATUSES}
    total_chords = sum(r.chords for r in rows)
    converted = (totals["written"] + totals["updated"]
                 + totals["unchanged"] + totals["modified-downstream"])
    considered = converted + totals["failed"]

    lines = []
    lines.append("# Chord-docx corpus export report")
    lines.append("")
    lines.append(f"Converter: `{converter_version}` -- capo-key: `{capo_key}`")
    lines.append("")
    lines.append("## Content completeness")
    lines.append("")
    lines.append(f"- {converted} of {considered} .docx source documents became charts")
    lines.append(f"  ({totals['written']} written this run, {totals['updated']} updated, "
                  f"{totals['unchanged']} already up to date, "
                  f"{totals['modified-downstream']} protected as hand-edited)")
    lines.append(f"- {totals['failed']} failed conversion")
    lines.append(f"- {totals['skipped']} other-format file(s) skipped (not .docx)")
    lines.append(f"- {total_chords} chords across all converted charts")
    lines.append("")
    lines.append("This is content completeness only -- how many documents became charts, "
                  "and how many chords they carry. It says nothing about reference "
                  "completeness (how many of some book's chart references have a chart "
                  "behind them), which is a separate measure this tool doesn't compute. "
                  "The two are never combined into a single number here.")
    lines.append("")

    modified = [r for r in rows if r.status == "modified-downstream"]
    if modified:
        lines.append(f"## Hand-edited downstream, protected ({len(modified)}) -- not overwritten")
        lines.append("")
        lines.append("These .chart files no longer match what this tool last wrote (or it "
                      "never wrote them). Left alone this run. Pass --force only if you "
                      "intend to discard those edits.")
        lines.append("")
        for r in modified:
            lines.append(f"- `{r.output}`")
        lines.append("")

    failed = [r for r in rows if r.status == "failed"]
    if failed:
        lines.append(f"## Failed ({len(failed)}) -- look here first")
        lines.append("")
        for r in failed:
            lines.append(f"- `{r.source}` -- {r.reason}")
        lines.append("")

    warn_counts = _group_warnings(rows)
    if warn_counts:
        lines.append("## Warnings by kind (most first)")
        lines.append("")
        for cat, n in sorted(warn_counts.items(), key=lambda kv: (-kv[1], kv[0])):
            lines.append(f"- {cat}: {n}")
        lines.append("")

        warned = [r for r in rows if r.status not in ("skipped", "failed") and r.warnings]
        warned.sort(key=lambda r: (-len(r.warnings), r.source))
        if warned:
            lines.append("### Charts carrying the most warnings (top 20)")
            lines.append("")
            for r in warned[:20]:
                lines.append(f"- `{r.source}` ({len(r.warnings)} warning(s))")
            lines.append("")

    skipped = [r for r in rows if r.status == "skipped"]
    if skipped:
        lines.append(f"## Skipped ({len(skipped)})")
        lines.append("")
        for r in skipped:
            lines.append(f"- `{r.source}` -- {r.reason}")
        lines.append("")

    return "\n".join(lines).rstrip() + "\n"


def write_report(text, path):
    Path(path).write_text(text)


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("corpus_dir", help="directory of .docx chord-chart sources")
    ap.add_argument("--out", required=True,
                     help="directory to write <name>.chart into "
                          "(pass the corpus dir itself for side-by-side output -- "
                          "there is no implicit default)")
    ap.add_argument("--capo-key", choices=("sounding", "shape"), default="sounding",
                     help="what the Key header means on a capo chart (default: sounding)")
    ap.add_argument("--manifest", help="path for the JSON manifest "
                                        "(default: <out>/export-manifest.json -- keep it "
                                        "committed alongside the charts; it IS the hand-"
                                        "edit protection record for the next run)")
    ap.add_argument("--report", help="path for the Markdown report "
                                      "(default: <out>/export-report.md)")
    ap.add_argument("--force", action="store_true",
                     help="overwrite files that look hand-edited since the last export "
                          "too. DESTROYS hand edits found on disk -- use only when you "
                          "explicitly intend to discard downstream changes.")
    args = ap.parse_args(argv)

    manifest_path = args.manifest or os.path.join(args.out, "export-manifest.json")
    prior_hashes = load_prior_hashes(manifest_path)

    rows = export_corpus(args.corpus_dir, args.out, capo_key=args.capo_key,
                          prior_hashes=prior_hashes, force=args.force)
    manifest = build_manifest(rows, args.capo_key)
    write_manifest(manifest, manifest_path)

    report_path = args.report or os.path.join(args.out, "export-report.md")
    write_report(render_report(rows, args.capo_key), report_path)

    t = manifest["totals"]
    print(f"written={t['written']} updated={t['updated']} unchanged={t['unchanged']} "
          f"modified-downstream={t['modified-downstream']} "
          f"skipped={t['skipped']} failed={t['failed']}")
    print(f"manifest: {manifest_path}")
    print(f"report:   {report_path}")
    return 1 if t["failed"] else 0


if __name__ == "__main__":
    sys.exit(main())
