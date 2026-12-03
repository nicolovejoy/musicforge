#!/usr/bin/env python3
"""Dry-run planner for chord-docx -> BarStock ingestion.

Context: docs/country-book-ingestion.md (§4 bottom line + §6 sequence). Eric's
`neonscribe/chord-docx` repo holds ~340 Word chord charts that four of his
books (`Country Book`, `Five Way Stop`, `Extra Five Way Stop`, `All Chords
2024`) reference via `../Chords/*.pdf` -- refs with no catalog song behind
them today. `tools/docx_to_barstock.py` converts one file; this tool answers
the next question for a whole book: which of its chord refs COULD become new
catalog songs, which are held out by an already-designed rule, and which
collide with a title that already exists.

Two decisions this tool deliberately does NOT make (docs/country-book-
ingestion.md §6, marked ⚑):
  - storage/identity for a title that collides with an existing song
    (Edition/Overlay question, #274-adjacent) -- colliding titles are
    reported, never planned for write.
  - ownership/audience for ingested rows -- planned docs carry `ownerId: None`
    and `audiences: ['public']` as a placeholder, not a decision.

THIS SCRIPT WRITES NOTHING. It has no --apply flag and no Firestore/S3 import
at all. `plan_book()` and `build_planned_doc()` are pure functions that return
a plan; wiring that plan to a Firestore write is future work, deliberately
kept out of this module so the planning logic stays testable without
credentials (mirrors tools/materialize_barstock_derived.py's DRY RUN default,
one step further back).

Exclusion rules applied before conversion (docs/capo-chart-design.md +
docs/country-book-ingestion.md §4):
  capo_hold             -- capo chart (fret stated or derived); held until the
                            capo instruction has a rendering home (decision 3)
  capo_mismatch         -- filename states two keys but they don't validate
                            against each other or the fret (decision 4);
                            Country Book's one instance is "Me and Bobby
                            McGee - Chords - C to D"
  wrong_key_pending_eric -- a pick-list resolution whose picked file's key
                            differs from the key the book actually asked for;
                            Country Book's one instance is Sally Sue Brown
                            (asks Dm, only a Gm source exists)

Everything else that resolves (exact/loose/pick-list-same-key) is converted
via docx_to_barstock.convert_docx_to_barstock() and checked for a title
collision against the live catalog (song identity = title string, CLAUDE.md).
Colliding titles are reported in their own buckets and never included in the
list of docs this tool would propose writing.

Usage:
    python3 tools/ingest_chord_docx.py \\
        "/Users/nico/src/lead-sheets-others/TeX/Country Book.book" \\
        /Users/nico/src/chord-docx \\
        --report /tmp/country-book-dryrun.md

    # Reuse a precomputed pick list instead of recomputing git history (~5s
    # for the full corpus; see tools/chord_docx_pick_list.py)
    python3 tools/ingest_chord_docx.py <book> <corpus_dir> --pick-list pl.json
"""
import argparse
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
for _p in (REPO_ROOT, REPO_ROOT / "tools"):
    if str(_p) not in sys.path:
        sys.path.insert(0, str(_p))

from tools import book_def as bb  # noqa: E402
from tools.chord_ref_resolver import index_corpus, resolve_book, _pick_list_index  # noqa: E402
from tools import chord_docx_pick_list as pick_list_tool  # noqa: E402
from docx_to_barstock import (  # noqa: E402
    convert_docx_to_barstock,
    parse_filename,
    CONVERTER_VERSION as DOCX_CONVERTER_VERSION,
)
from chart_to_lilypond import parse_chart  # noqa: E402
from utc_stamp import iso_utc_ms  # noqa: E402

DEFAULT_CATALOG_URL = "https://www.musicforge.org/api/v2/catalog"

# Exclusion category names, in report order. Order in `categorize_exclusion`
# also matters (see its docstring) -- this tuple is display order only.
EXCLUSION_CATEGORIES = ("capo_hold", "capo_mismatch", "wrong_key_pending_eric")

EXCLUSION_LABELS = {
    "capo_hold": "capo chart (held pending capo-note rendering home, "
                 "docs/capo-chart-design.md decision 3)",
    "capo_mismatch": "capo filename states two keys that don't validate "
                      "against each other/the fret (decision 4)",
    "wrong_key_pending_eric": "pick-list resolution's key differs from what "
                               "the book asked for -- needs a human/Eric call",
}


# ---------------------------------------------------------------------------
# Pure planning logic -- no Firestore, no S3, no network. Testable in
# isolation. convert_docx_to_barstock/parse_chart still read one .docx file
# each and are not pure themselves, but they're reused as-is per the brief
# rather than reimplemented; the ORCHESTRATION here (partitioning, exclusion,
# doc-shape assembly, collision bucketing) is what's under test.
# ---------------------------------------------------------------------------

def partition_rows(rows):
    """resolve_book() rows -> (wrapper_rows, chord_rows). Every row lands in
    exactly one bucket by construction of resolve_book (entry.source is
    'wrapper' or 'chords')."""
    wrapper = [r for r in rows if r["source"] == "wrapper"]
    chords = [r for r in rows if r["source"] == "chords"]
    return wrapper, chords


def categorize_exclusion(row, resolved_meta):
    """Which exclusion bucket a resolved chord row falls in, or None to
    include it in the convert set.

    `resolved_meta` is docx_to_barstock.parse_filename() run on the RESOLVED
    file's basename, not the book's requested ref -- a pick-list resolution
    can substitute a different file than what was asked for, and it's the
    file actually being converted whose capo status matters.

    Order matters: a pick-list resolution whose picked key differs from the
    REQUESTED key is a data problem (wrong song might get played in the wrong
    key) regardless of that file's own capo status, so it is checked first.
    """
    if row["resolution"] == "pick-list":
        requested_meta = parse_filename(row["ref"])
        if (requested_meta.sounding_key and resolved_meta.sounding_key
                and requested_meta.sounding_key != resolved_meta.sounding_key):
            return "wrong_key_pending_eric"
    if resolved_meta.capo_source == "mismatch":
        return "capo_mismatch"
    if resolved_meta.capo_source in ("stated", "derived"):
        return "capo_hold"
    return None


def plan_book(entries, corpus_index, winners, corpus_dir):
    """Resolve every entry in one book, exclude by rule, convert the rest.

    Returns:
        wrapper_rows   -- refs already in the catalog via a LilyPond wrapper
        missing_rows    -- chord refs with no source at all (should be empty
                            for Country Book per docs/country-book-ingestion.md)
        excluded        -- {category: [row-with-meta, ...]}
        planned         -- [{row, meta, conversion, parsed, path}, ...] for
                            every chord ref that converts and isn't excluded

    Reads one .docx per planned+excluded row (via parse_filename, which is
    filename-only, and convert_docx_to_barstock for planned rows only) --
    this is the single I/O boundary in an otherwise pure pipeline.
    """
    rows = resolve_book(entries, corpus_index, winners)
    wrapper_rows, chord_rows = partition_rows(rows)

    missing_rows = [r for r in chord_rows if r["resolution"] == "missing"]
    resolved_rows = [r for r in chord_rows if r["resolution"] != "missing"]

    excluded = {cat: [] for cat in EXCLUSION_CATEGORIES}
    planned = []
    for row in resolved_rows:
        basename = os.path.splitext(row["resolved_file"])[0]
        meta = parse_filename(basename)
        category = categorize_exclusion(row, meta)
        if category:
            excluded[category].append({**row, "meta": meta})
            continue
        path = os.path.join(corpus_dir, row["resolved_file"])
        conv = convert_docx_to_barstock(path)
        parsed = parse_chart(conv.chart)
        planned.append({
            "row": row, "meta": meta, "conversion": conv,
            "parsed": parsed, "path": path,
        })

    return {
        "wrapper_rows": wrapper_rows,
        "missing_rows": missing_rows,
        "excluded": excluded,
        "planned": planned,
    }


def build_planned_doc(planned_item, book_name, chord_docx_commit, book_repo_commit, now=None):
    """Assemble the publishedSongs document a materialization WOULD write for
    one planned song.

    Mirrors the live barstock write shape from songwriter_save()
    (app.py:2523-2554) field-for-field: title/format/ownerId/defaultKey/
    composer/tempoBpm/tempoStyle/tempoSource/tempoNoteValue/timeSignature/
    lowNoteMidi/highNoteMidi/availableParams/coreFiles/coreModified/scoreId/
    partName/s3SourceKey/chartContent/draftId/audiences/ingestSource/updatedAt/
    firstPublishedAt.
    Real barstock publishes leave most of these None/empty (they're LilyPond-
    format fields on a shared write path) -- reproduced here rather than
    trimmed, so a future --apply path writes the identical shape a hand
    publish would. songwriter_save's shape has `syncedFrom: None`; we omit
    the key entirely here rather than carry it, since app.py treats any
    truthy syncedFrom as catalog-locked (see the field comment below).

    Fields after the divider are ingest-only provenance, NOT part of the real
    publish schema -- flagged separately so a future --apply decision can
    choose to keep or drop them.

    `ownerId` is deliberately None: docs/country-book-ingestion.md §6 step 3
    (ownership/audience for ingested rows) is an open decision (⚑), not
    resolved by this tool.
    """
    row, meta = planned_item["row"], planned_item["meta"]
    conv, parsed = planned_item["conversion"], planned_item["parsed"]
    title = parsed["title"] or meta.title
    return {
        "title": title,
        "format": "barstock",
        "ownerId": None,
        "defaultKey": parsed["key"],
        "composer": parsed["author"] or None,
        "tempoBpm": parsed["tempo"],
        "tempoStyle": None,
        "tempoSource": None,
        "tempoNoteValue": None,
        "timeSignature": parsed["timeSignature"],
        "lowNoteMidi": None,
        "highNoteMidi": None,
        "availableParams": [],
        "coreFiles": [],
        "coreModified": None,
        "scoreId": None,
        "partName": None,
        "s3SourceKey": None,
        "chartContent": conv.chart,
        "draftId": None,
        "audiences": ["public"],
        # NOT syncedFrom: app.py catalog-locks any truthy syncedFrom (edit
        # app.py:2686, unpublish :2599, overwrite :2472). Ingested rows are
        # owner-editable per #304, so provenance uses its own field.
        "ingestSource": "chord-docx",
        "updatedAt": now,
        # #902: a doc this tool creates is first published when it is written,
        # like a hand publish (app.py). No `now` (the dry-run plan) -> None.
        "firstPublishedAt": iso_utc_ms(now) if now else None,
        # --- provenance: ingest-only, not part of the real publish schema ---
        "sourceRepo": "neonscribe/chord-docx",
        "sourceCommit": chord_docx_commit,
        "sourceFilename": row["resolved_file"],
        "bookName": book_name,
        "bookRepo": "neonscribe/lead-sheets-others",
        "bookCommit": book_repo_commit,
        "converterVersion": DOCX_CONVERTER_VERSION,
        "ingestWarningCount": len(conv.warnings),
    }


def bucket_collisions(planned_docs, catalog_titles):
    """Bucket planned docs by title collision against the live catalog.

    `catalog_titles`: {title: format} from the live catalog, exact string
    match ("song identity = title string", CLAUDE.md -- no case-folding, no
    punctuation-loosening; a near-miss is not the same song by this app's own
    rule and would need its own decision, not a silent merge).

    Returns (clean_new, collisions_lilypond, collisions_barstock) -- three
    lists of (doc, existing_format|None). `collisions_lilypond` covers
    standard/custom; anything else that collides (today only 'barstock' is
    possible) lands in `collisions_barstock`.
    """
    clean, lily, barstock = [], [], []
    for doc in planned_docs:
        existing_fmt = catalog_titles.get(doc["title"])
        if existing_fmt is None:
            clean.append(doc)
        elif existing_fmt in ("standard", "custom"):
            lily.append((doc, existing_fmt))
        else:
            barstock.append((doc, existing_fmt))
    return clean, lily, barstock


# ---------------------------------------------------------------------------
# I/O -- filesystem, git, network. Kept thin; everything above is what's
# under test.
# ---------------------------------------------------------------------------

def load_book_entries(book_path):
    text = Path(book_path).read_text(encoding="utf-8", errors="replace")
    return bb.parse_book_def(text)


def build_corpus_index(corpus_dir):
    filenames = sorted(
        p.name for p in Path(corpus_dir).glob("*.docx") if not p.name.startswith("~$")
    )
    return index_corpus(filenames)


def load_winners(corpus_dir, pick_list_path=None):
    """{folded title: winning filename}, from a cached JSON if given, else
    computed fresh via chord_docx_pick_list.build_pick_list (reads git
    history for every file in the corpus, ~5s for ~340 files)."""
    if pick_list_path:
        with open(pick_list_path) as f:
            data = json.load(f)
    else:
        data = pick_list_tool.build_pick_list(corpus_dir)
    return _pick_list_index(data)


def git_head(repo_dir):
    try:
        out = subprocess.run(
            ["git", "-C", str(repo_dir), "rev-parse", "HEAD"],
            capture_output=True, text=True, check=False,
        )
        return out.stdout.strip() if out.returncode == 0 else None
    except FileNotFoundError:
        return None


def fetch_catalog_titles(catalog_url):
    """{title: format} for every song in the live catalog. HTTPS GET,
    read-only -- no auth, no write. See main()'s --catalog-source note for
    why the live API is used instead of a local catalog.db."""
    with urllib.request.urlopen(catalog_url, timeout=30) as resp:
        data = json.load(resp)
    return {s["title"]: s.get("format") for s in data.get("songs", []) if s.get("title")}


# ---------------------------------------------------------------------------
# Report
# ---------------------------------------------------------------------------

def format_report(book_name, plan, clean, lily_collisions, barstock_collisions,
                   catalog_source):
    lines = [f"# Chord-docx ingestion dry run — {book_name}", ""]
    lines.append(f"Catalog source: {catalog_source}")
    lines.append("")

    total_chords = sum(len(v) for v in plan["excluded"].values()) + len(plan["planned"]) \
        + len(plan["missing_rows"])
    lines.append("## Counts")
    lines.append(f"- Wrapper refs (already in catalog, skipped): {len(plan['wrapper_rows'])}")
    lines.append(f"- Chord-docx refs total: {total_chords}")
    lines.append(f"- Missing (no source file): {len(plan['missing_rows'])}")
    for cat in EXCLUSION_CATEGORIES:
        rows = plan["excluded"][cat]
        lines.append(f"- Excluded — {cat} ({len(rows)}): {EXCLUSION_LABELS[cat]}")
        for r in rows:
            lines.append(f"    - {r['title']}  [{r['resolved_file']}]")
    lines.append(f"- Converted + planned (pre-collision-check): {len(plan['planned'])}")
    lines.append("")

    lines.append("## Collision buckets")
    lines.append(f"- Clean new titles (no collision): {len(clean)}")
    lines.append(f"- Collisions with LilyPond songs (standard/custom): {len(lily_collisions)}")
    lines.append(f"- Collisions with existing barstock songs: {len(barstock_collisions)}")
    lines.append("")
    lines.append(
        "Colliding titles are NOT proposed for writing — parked pending the "
        "identity/Edition-Overlay design call (docs/country-book-ingestion.md §6 step 2)."
    )
    lines.append("")

    if lily_collisions:
        lines.append("### Collisions with LilyPond songs")
        for doc, fmt in lily_collisions:
            lines.append(f"- {doc['title']}  (existing format: {fmt})")
        lines.append("")
    if barstock_collisions:
        lines.append("### Collisions with existing barstock songs")
        for doc, fmt in barstock_collisions:
            lines.append(f"- {doc['title']}  (existing format: {fmt})")
        lines.append("")

    lines.append(f"## Clean-new songs ({len(clean)}) — would be planned for --apply")
    for doc in sorted(clean, key=lambda d: d["title"].lower()):
        warn_n = doc["ingestWarningCount"]
        lines.append(
            f"- {doc['title']}  (key: {doc['defaultKey']}, warnings: {warn_n})"
        )
    lines.append("")

    return "\n".join(lines)


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("book", help="path to a .book/.tex definition (e.g. TeX/Country Book.book)")
    ap.add_argument("corpus_dir", help="chord-docx clone (flat .docx files)")
    ap.add_argument("--pick-list", help="precomputed chord_docx_pick_list.py JSON (skip recompute)")
    ap.add_argument("--catalog-url", default=DEFAULT_CATALOG_URL,
                     help=f"live catalog endpoint, read-only (default: {DEFAULT_CATALOG_URL})")
    ap.add_argument("--book-name", help="override the book display name (default: filename stem)")
    ap.add_argument("--report", help="write the full markdown report here")
    args = ap.parse_args(argv)

    book_path = Path(args.book)
    corpus_dir = Path(args.corpus_dir)
    book_name = args.book_name or book_path.stem

    entries = load_book_entries(book_path)
    corpus_index = build_corpus_index(corpus_dir)
    winners = load_winners(corpus_dir, args.pick_list)
    plan = plan_book(entries, corpus_index, winners, corpus_dir)

    chord_docx_commit = git_head(corpus_dir)
    book_repo_commit = git_head(book_path.parent.parent)

    # No `now`: this is a plan, not a write, so updatedAt and firstPublishedAt
    # are None here. A future writer must pass now= so both carry the write time
    # (a None stamp would be re-stamped by tools/backfill_first_published.py).
    planned_docs = [
        build_planned_doc(item, book_name, chord_docx_commit, book_repo_commit)
        for item in plan["planned"]
    ]

    try:
        catalog_titles = fetch_catalog_titles(args.catalog_url)
        catalog_source = f"live HTTPS GET {args.catalog_url} ({len(catalog_titles)} titles)"
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        print(f"WARNING: could not fetch catalog from {args.catalog_url}: {exc}", file=sys.stderr)
        print("Collision detection SKIPPED — all planned docs reported as clean-new "
              "(UNVERIFIED).", file=sys.stderr)
        catalog_titles = {}
        catalog_source = f"UNAVAILABLE ({exc}) — collision check skipped, results unverified"

    clean, lily_collisions, barstock_collisions = bucket_collisions(planned_docs, catalog_titles)

    report = format_report(book_name, plan, clean, lily_collisions, barstock_collisions,
                            catalog_source)
    print(report)
    if args.report:
        with open(args.report, "w") as f:
            f.write(report)
            f.write("\n")
        print(f"\nwrote {args.report}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
