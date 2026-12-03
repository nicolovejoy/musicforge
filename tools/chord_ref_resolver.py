#!/usr/bin/env python3
"""Resolve a book's `../Chords/*.pdf` references against the chord-docx corpus.

Eric's books interleave two corpora. `../Wrappers/*.ly` refs have LilyPond
songs behind them and project into a setlist today. `../Chords/*.pdf` refs are
engraved from the Word sources in https://github.com/neonscribe/chord-docx and
have NO catalog song behind them -- so four books cannot be projected at all:

    Country Book          230 refs (74 wrappers + 156 chords)
    All Chords 2024       286 refs (280 chords)
    Extra Five Way Stop    87 refs (all chords)
    Five Way Stop Book     46 refs (all chords)

Roughly 570 chord references with nothing behind them. `tools/book_def.py` used
to read a chord ref as if it were a wrapper and produce a garbage title
("Wagon Wheel - Chords"); it now records `source="chords"` and leaves the
resolution here.

This tool answers one question per book: for every reference, is it resolved via
a wrapper, resolved via a chord-docx file, or genuinely missing? It writes NO
Firestore document and creates no setlist -- the output is a report plus a
projection plan for a laptop session to apply.

Resolution ladder for a chord ref, most to least confident:

  exact       basename matches a .docx byte for byte
  loose       basename matches after folding case, smart quotes, punctuation
              and accents (940 smart quotes in this corpus -- the #251 class)
  pick-list   the exact key is absent but the TITLE exists in another key, and
              the multi-key pick list (tools/chord_docx_pick_list.py) names a
              definitive file. Eric on #252: multi-key titles are ONE SONG.
  missing     no source file

Usage:
    python3 tools/chord_ref_resolver.py ../lead-sheets-others/TeX ../chord-docx
    python3 tools/chord_ref_resolver.py ../lead-sheets-others/TeX ../chord-docx \
        --pick-list tests/fixtures/chord-docx-pick-list.json --json report.json
"""
import argparse
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from tools import book_def as bb  # noqa: E402
from docx_to_barstock import _loose, parse_filename  # noqa: E402

# How a reference was resolved, best first. Also the report's group order.
RESOLUTIONS = ("wrapper", "exact", "loose", "pick-list", "missing")


def chord_title(basename: str) -> str:
    """'Wagon Wheel - Chords - A' -> 'Wagon Wheel'.

    The chord-docx filename grammar, not the book's display line: the trailing
    ` - <Kind> - <Key>` fields are a record, not part of the song's name.
    """
    return parse_filename(basename).title


def index_corpus(filenames):
    """Build the lookup tables a resolution needs.

    Returns (by_exact, by_loose, by_title) where by_title maps a folded title to
    every file carrying it -- that last one is what makes a multi-key rescue
    possible.
    """
    by_exact, by_loose, by_title = {}, {}, {}
    for name in filenames:
        base = os.path.splitext(os.path.basename(name))[0]
        by_exact[base] = name
        by_loose.setdefault(_loose(base), name)
        by_title.setdefault(_loose(chord_title(base)), []).append(name)
    return by_exact, by_loose, by_title


def _pick_list_index(pick_list):
    """{folded title: winning filename} from a chord_docx_pick_list.py payload."""
    if not pick_list:
        return {}
    out = {}
    for entry in pick_list.get("titles", []):
        if entry.get("winner"):
            out[_loose(entry["title"])] = entry["winner"]
    return out


def resolve_ref(basename, corpus_index, winners):
    """Resolve one chord reference. Returns (resolution, filename|None, note)."""
    by_exact, by_loose, by_title = corpus_index
    if basename in by_exact:
        return "exact", by_exact[basename], ""
    folded = _loose(basename)
    if folded in by_loose:
        return "loose", by_loose[folded], "matched after folding case/punctuation"
    title_key = _loose(chord_title(basename))
    winner = winners.get(title_key)
    if winner:
        return ("pick-list", winner,
                f"book asks for {basename!r}; that key is absent, pick list "
                f"names {winner!r}")
    candidates = by_title.get(title_key, [])
    if len(candidates) == 1:
        return ("pick-list", candidates[0],
                f"book asks for {basename!r}; only other key present is "
                f"{os.path.basename(candidates[0])!r}")
    if candidates:
        names = ", ".join(sorted(os.path.basename(c) for c in candidates))
        return "missing", None, f"title present in other keys ({names}) but no pick"
    return "missing", None, "no source file for this title"


def resolve_book(entries, corpus_index, winners):
    """Per-entry resolution rows for one book, in book order."""
    rows = []
    for i, entry in enumerate(e for e in entries if e.kind == "song"):
        if entry.source == "wrapper":
            rows.append({
                "index": i,
                "ref": entry.wrapper_base,
                "source": "wrapper",
                "resolution": "wrapper",
                "title": entry.title,
                "resolved_file": None,
                "note": "",
                "alternate": entry.macro.startswith(("x", "dx")) if entry.macro else False,
            })
            continue
        resolution, path, note = resolve_ref(entry.wrapper_base, corpus_index, winners)
        rows.append({
            "index": i,
            "ref": entry.wrapper_base,
            "source": "chords",
            "resolution": resolution,
            "title": chord_title(entry.wrapper_base),
            "resolved_file": os.path.basename(path) if path else None,
            "note": note,
            "alternate": entry.macro.startswith(("x", "dx")) if entry.macro else False,
        })
    return rows


def coverage(rows):
    counts = {r: 0 for r in RESOLUTIONS}
    for row in rows:
        counts[row["resolution"]] += 1
    resolved_chords = counts["exact"] + counts["loose"] + counts["pick-list"]
    return {
        "refs": len(rows),
        "via_wrappers": counts["wrapper"],
        "via_chord_docx": resolved_chords,
        "missing": counts["missing"],
        "by_resolution": counts,
        # What a projection could actually place TODAY: only the wrapper refs,
        # because no chord-docx chart has been ingested yet.
        "projectable_today": counts["wrapper"],
    }


def build_report(tex_dir, corpus_dir, pick_list=None):
    tex_dir, corpus_dir = Path(tex_dir), Path(corpus_dir)
    corpus_files = sorted(p.name for p in corpus_dir.glob("*.docx"))
    corpus_index = index_corpus(corpus_files)
    winners = _pick_list_index(pick_list)

    books = []
    for path in sorted(tex_dir.glob("*.book")) + sorted(tex_dir.glob("*.tex")):
        entries = bb.parse_book_def(path.read_text(encoding="utf-8", errors="replace"))
        rows = resolve_book(entries, corpus_index, winners)
        books.append({
            "book": path.stem,
            "coverage": coverage(rows),
            "entries": rows,
        })
    return {
        "generated_by": "tools/chord_ref_resolver.py",
        "corpus_files": len(corpus_files),
        "pick_list_winners": len(winners),
        "books": books,
    }


def format_report(report, verbose=False):
    lines = ["book                        refs  wrappers  chord-docx  missing",
             "-" * 66]
    for book in report["books"]:
        c = book["coverage"]
        lines.append(f"{book['book'][:26]:<26}  {c['refs']:>4}  {c['via_wrappers']:>8}  "
                     f"{c['via_chord_docx']:>10}  {c['missing']:>7}")
    lines.append("")
    for book in report["books"]:
        missing = [r for r in book["entries"] if r["resolution"] == "missing"]
        rescued = [r for r in book["entries"] if r["resolution"] in ("loose", "pick-list")]
        if missing:
            lines.append(f"## {book['book']} -- {len(missing)} unresolved")
            for r in missing:
                lines.append(f"   {r['ref']}   {r['note']}")
        if rescued and verbose:
            lines.append(f"## {book['book']} -- {len(rescued)} rescued")
            for r in rescued:
                lines.append(f"   {r['ref']} -> {r['resolved_file']}   ({r['note']})")
    lines.append("")
    lines.append("NOTE: chord-docx charts are NOT in the catalog, so `projectable_today` "
                 "is the wrapper column alone. Ingesting the corpus is what turns the "
                 "chord-docx column into setlist items.")
    return "\n".join(lines)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("tex_dir", help="directory of *.book / *.tex definitions")
    ap.add_argument("corpus_dir", help="chord-docx clone (flat .docx files)")
    ap.add_argument("--pick-list", help="chord_docx_pick_list.py JSON, for multi-key titles")
    ap.add_argument("--json", help="write the full report here")
    ap.add_argument("--verbose", action="store_true", help="also list rescued refs")
    args = ap.parse_args(argv)

    pick_list = json.load(open(args.pick_list)) if args.pick_list else None
    report = build_report(args.tex_dir, args.corpus_dir, pick_list)
    print(format_report(report, verbose=args.verbose))
    if args.json:
        with open(args.json, "w") as f:
            json.dump(report, f, indent=2)
            f.write("\n")
        print(f"\nwrote {args.json}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
