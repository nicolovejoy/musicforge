#!/usr/bin/env python3
"""
QA harness for the LilyPond -> BarStock converter (tools/ly_to_barstock.py).

Runs the converter against LilyPond Core files and evaluates output quality
against six checks:

  runs               converter completes without raising and without emitting
                      its own "# ERROR:" failure marker
  valid_barstock      output parses cleanly via the backend barstock parser
                      (chart_to_lilypond.parse_chart) -- the same parser the
                      app uses for authored barstock charts
  headers             Title / Key / Time present; Tempo required only when
                      the source has a \\tempo command
  section_coverage    every named \\sect / \\sectStart mark in the source
                      appears, in order, as a [Section] label in the output
                      (catches the volta/\\alternative section-drop bug)
  bar_count           output bar count is within tolerance of the source's
                      melody-block measure count (approximate -- flags large
                      mismatches, not off-by-one)
  lyrics              if the source has a non-empty \\lyricmode block, the
                      output has at least one lyric line (catches the
                      silently-empty-lyrics bug)

This is a black-box harness: it imports and calls ly_to_barstock.py and
chart_to_lilypond.py as-is, it does not reimplement or modify either.

Usage:
    # explicit files / directories (directories are globbed for *.ly)
    python3 tools/ly_to_barstock_qa.py "lilypond-data/Core/All of Me - Ly Core - C.ly"
    python3 tools/ly_to_barstock_qa.py lilypond-data/Core

    # a list of song titles, resolved fuzzily against a Core directory
    python3 tools/ly_to_barstock_qa.py --songs-file singing-setlist.txt --core-dir lilypond-data/Core

    # machine-readable output
    python3 tools/ly_to_barstock_qa.py lilypond-data/Core --json > report.json

Exit code is nonzero if any resolved song fails any check.
"""
import argparse
import json
import re
import sys
import unicodedata
from dataclasses import asdict, dataclass, field
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
for _p in (REPO_ROOT, REPO_ROOT / "tools"):
    if str(_p) not in sys.path:
        sys.path.insert(0, str(_p))

from ly_to_barstock import (  # noqa: E402
    convert_ly_to_barstock,
    extract_block,
    extract_syllables,
    extract_tempo,
)
from chart_to_lilypond import parse_chart  # noqa: E402

CHECK_NAMES = [
    "runs",
    "valid_barstock",
    "headers",
    "section_coverage",
    "bar_count",
    "lyrics",
]

BAR_COUNT_TOLERANCE_FRACTION = 0.15
BAR_COUNT_TOLERANCE_MIN = 2

CORE_FILENAME_MARKER = " - Ly Core - "

# Independent of ly_to_barstock.extract_sections_from_melody. \sect\w* covers
# every corpus variant (\sectNoBar, \sectNoBarNoBreak, \sectPageBreak, \sectGap,
# \sectSegno, ...). The xTextMark leg is bounded to one line ([^"\n]*) so it
# can't leak across a newline and capture the following \bar "..." literal
# instead of the mark's own label (seen on Yardbird Suite).
SECTION_MARK_RE = re.compile(
    r'\\sect\w*\s+"([^"]*)"'
    r'|\\xTextMark\s+\\markup\s*\{[^"\n]*"([^"]*)"'
)


# ---------------------------------------------------------------------------
# Title matching (song title -> Core filepath)
# ---------------------------------------------------------------------------

def normalize_title(title):
    """Fold a song title to a matching key: strip accents, parentheticals,
    punctuation, and case, so 'Água de Beber (Water to Drink)' and 'Agua de
    Beber' resolve to the same key."""
    folded = unicodedata.normalize("NFKD", title)
    folded = "".join(c for c in folded if not unicodedata.combining(c))
    folded = re.sub(r"\([^)]*\)", "", folded)
    folded = folded.lower()
    folded = re.sub(r"[^a-z0-9]+", " ", folded)
    return re.sub(r"\s+", " ", folded).strip()


def index_core_dir(core_dir):
    """Map normalized title -> Core filepath for every '<Title> - Ly Core -
    <Key>.ly' file in core_dir. When a title has multiple key variants, the
    alphabetically-first file wins (arbitrary but deterministic)."""
    index = {}
    for path in sorted(Path(core_dir).glob("*.ly")):
        stem = path.stem
        if CORE_FILENAME_MARKER not in stem:
            continue
        title = stem.split(CORE_FILENAME_MARKER)[0]
        key = normalize_title(title)
        index.setdefault(key, path)
    return index


def resolve_song_titles(titles, core_dir):
    """Resolve a list of song titles to Core filepaths.

    Returns (resolved_paths, unresolved_titles).
    """
    index = index_core_dir(core_dir)
    resolved = []
    unresolved = []
    for title in titles:
        path = index.get(normalize_title(title))
        if path is not None:
            resolved.append(path)
        else:
            unresolved.append(title)
    return resolved, unresolved


# ---------------------------------------------------------------------------
# Source-side (LilyPond) ground truth
# ---------------------------------------------------------------------------

def source_bar_count(content):
    """Independent measure count from the melody block: counts '|' bar
    checks (after stripping \\bar "..." literals, which can themselves
    contain '|'). Returns None if there is no refrainMelody block."""
    melody_block = extract_block(content, "refrainMelody")
    if not melody_block:
        return None
    count = 0
    for line in melody_block.split("\n"):
        cleaned = re.sub(r'\\bar\s+"[^"]*"', "", line.strip())
        count += cleaned.count("|")
    return count


def source_section_names(content):
    """Named section marks from the melody block, in playing order. Scans
    independently of ly_to_barstock's own section extraction (see
    SECTION_MARK_RE) so this can serve as ground truth even when the
    converter itself misses a mark variant."""
    melody_block = extract_block(content, "refrainMelody") or ""
    names = []
    for m in SECTION_MARK_RE.finditer(melody_block):
        name = m.group(1) if m.group(1) is not None else m.group(2)
        if name and name.strip():
            names.append(name)
    return names


def source_has_lyrics(content):
    lyrics_block = extract_block(content, "refrainLyrics")
    return len(extract_syllables(lyrics_block)) > 0


def source_tempo(content):
    melody_block = extract_block(content, "refrainMelody")
    return extract_tempo(melody_block)


# ---------------------------------------------------------------------------
# Output-side (BarStock, as parsed by the backend parser)
# ---------------------------------------------------------------------------

def output_bar_count(chart):
    total = 0
    for section in chart["sections"]:
        for line in section["lines"]:
            if line["type"] == "bars":
                total += len(line["chords"])
    return total


def output_section_names(chart):
    return [s["name"] for s in chart["sections"] if s["name"].strip()]


# chart_to_lilypond.parse_chart's header regex requires a non-empty value
# (`\s*:\s*(.+)$`), so an emitted "Title: " line with an empty title (see
# the headerTitle-vs-title finding in the baseline report -- true for
# ~817/818 Core files today) fails to match as a header and falls through
# to being parsed as a stray lyrics line reading "Title:". Left unguarded
# this line alone would satisfy output_has_lyrics for nearly the whole
# corpus regardless of whether real lyrics survived conversion, silently
# defeating the check it exists to run.
_STRAY_HEADER_ARTIFACT_RE = re.compile(r"^(title|author|key|tempo|time)\s*:\s*$", re.IGNORECASE)


def output_has_lyrics(chart):
    for section in chart["sections"]:
        for line in section["lines"]:
            if line["type"] != "lyrics":
                continue
            content = line["content"].strip()
            if content and not _STRAY_HEADER_ARTIFACT_RE.match(content):
                return True
    return False


def match_subsequence(needle, haystack):
    """Greedily match `needle` against `haystack` in order. Returns the list
    of needle items that could not be matched (missing, or present but out
    of order relative to earlier matches).

    A failed match does not consume the rest of the haystack -- the search
    for the next needle item resumes from the same position -- so multiple
    missing items are each reported individually instead of cascading into
    "everything after the first miss is also missing"."""
    missing = []
    hay_idx = 0
    n = len(haystack)
    for item in needle:
        j = hay_idx
        found = False
        while j < n:
            if haystack[j] == item:
                hay_idx = j + 1
                found = True
                break
            j += 1
        if not found:
            missing.append(item)
    return missing


# ---------------------------------------------------------------------------
# Per-song evaluation
# ---------------------------------------------------------------------------

@dataclass
class QAResult:
    path: str
    title: str = ""
    error: str = ""
    checks: dict = field(default_factory=dict)
    details: dict = field(default_factory=dict)
    output: str = ""

    @property
    def passed(self):
        return bool(self.checks) and all(self.checks.get(name, False) for name in CHECK_NAMES)


def _all_fail(result, reason):
    result.error = reason
    result.checks = {name: False for name in CHECK_NAMES}
    return result


def evaluate_song(path):
    """Run the converter on a single Core .ly file and evaluate all checks."""
    path = Path(path)
    result = QAResult(path=str(path))

    try:
        content = path.read_text()
    except Exception as exc:  # noqa: BLE001 - report any read failure
        return _all_fail(result, f"could not read file: {exc}")

    try:
        output = convert_ly_to_barstock(str(path))
    except Exception as exc:  # noqa: BLE001 - converter is treated as a black box
        return _all_fail(result, f"converter raised {type(exc).__name__}: {exc}")

    result.output = output

    if output.startswith("# ERROR:"):
        return _all_fail(result, output.strip())

    result.checks["runs"] = True

    try:
        chart = parse_chart(output)
    except Exception as exc:  # noqa: BLE001
        result.checks["valid_barstock"] = False
        result.details["valid_barstock"] = f"parse_chart raised {type(exc).__name__}: {exc}"
        for name in CHECK_NAMES:
            result.checks.setdefault(name, False)
        return result

    result.checks["valid_barstock"] = True
    result.title = chart.get("title", "") or path.stem.split(CORE_FILENAME_MARKER)[0]

    # headers
    missing_headers = []
    if not chart.get("title", "").strip():
        missing_headers.append("Title")
    if not chart.get("key", "").strip():
        missing_headers.append("Key")
    if not chart.get("timeSignature", "").strip():
        missing_headers.append("Time")
    if source_tempo(content) is not None and chart.get("tempo") is None:
        missing_headers.append("Tempo")
    result.checks["headers"] = not missing_headers
    if missing_headers:
        result.details["headers"] = "missing: " + ", ".join(missing_headers)

    # section coverage
    src_sections = source_section_names(content)
    out_sections = output_section_names(chart)
    missing_sections = match_subsequence(src_sections, out_sections)
    result.checks["section_coverage"] = not missing_sections
    if missing_sections:
        result.details["section_coverage"] = (
            f"source={src_sections} output={out_sections} missing/out-of-order={missing_sections}"
        )

    # bar count
    src_bars = source_bar_count(content)
    out_bars = output_bar_count(chart)
    if src_bars is None:
        result.checks["bar_count"] = True
        result.details["bar_count"] = "no refrainMelody block found; unable to verify"
    else:
        tolerance = max(BAR_COUNT_TOLERANCE_MIN, round(BAR_COUNT_TOLERANCE_FRACTION * src_bars))
        diff = out_bars - src_bars
        result.checks["bar_count"] = abs(diff) <= tolerance
        result.details["bar_count"] = f"source={src_bars} output={out_bars} diff={diff:+d} tolerance=±{tolerance}"

    # lyrics
    if source_has_lyrics(content):
        has_out_lyrics = output_has_lyrics(chart)
        result.checks["lyrics"] = has_out_lyrics
        if not has_out_lyrics:
            result.details["lyrics"] = "source has lyric syllables but output has no lyric lines"
    else:
        result.checks["lyrics"] = True

    return result


def run_qa(paths):
    return [evaluate_song(p) for p in paths]


# ---------------------------------------------------------------------------
# Reporting
# ---------------------------------------------------------------------------

def format_summary(results):
    total = len(results)
    passed = sum(1 for r in results if r.passed)
    lines = [f"{passed}/{total} songs passed all checks"]
    for name in CHECK_NAMES:
        applicable = [r for r in results if r.checks]
        failed = [r for r in applicable if not r.checks.get(name, False)]
        lines.append(
            f"  {name}: {len(applicable) - len(failed)}/{len(applicable)} passed"
            + (f"  ({len(failed)} failed)" if failed else "")
        )
    errored = [r for r in results if r.error and not r.checks]
    if errored:
        lines.append(f"  {len(errored)} songs errored before any check ran")
    return "\n".join(lines)


def format_table(results):
    lines = []
    for r in results:
        status = "PASS" if r.passed else "FAIL"
        title = r.title or Path(r.path).stem
        lines.append(f"{status}  {title}")
        if r.error and not r.checks.get("runs", True):
            lines.append(f"      error: {r.error.splitlines()[0]}")
            continue
        for name in CHECK_NAMES:
            if not r.checks.get(name, False):
                detail = r.details.get(name, "")
                suffix = f": {detail}" if detail else ""
                lines.append(f"      FAIL {name}{suffix}")
    lines.append("")
    lines.append(format_summary(results))
    return "\n".join(lines)


def format_json(results):
    return json.dumps([asdict(r) for r in results], indent=2)


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def read_titles(songs_file):
    path = Path(songs_file)
    text = path.read_text()
    if path.suffix.lower() == ".json":
        data = json.loads(text)
        return [str(t) for t in data]
    titles = []
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        titles.append(stripped)
    return titles


def collect_paths(targets, songs_file, core_dir):
    paths = []
    if songs_file:
        titles = read_titles(songs_file)
        resolved, unresolved = resolve_song_titles(titles, core_dir)
        paths.extend(resolved)
        for title in unresolved:
            print(f"warning: no Core file found for {title!r} under {core_dir}", file=sys.stderr)
    for target in targets:
        p = Path(target)
        if p.is_dir():
            paths.extend(sorted(p.glob("*.ly")))
        elif p.is_file():
            paths.append(p)
        else:
            print(f"warning: path not found: {target}", file=sys.stderr)
    return paths


def main(argv=None):
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument(
        "targets", nargs="*", help="Core .ly files or directories (directories are globbed for *.ly)"
    )
    parser.add_argument(
        "--songs-file",
        help="text (one title per line, # comments allowed) or .json (list of strings) file of "
        "song titles to resolve against --core-dir",
    )
    parser.add_argument(
        "--core-dir",
        default=str(REPO_ROOT / "lilypond-data" / "Core"),
        help="directory of Core .ly files used to resolve --songs-file titles "
        "(default: lilypond-data/Core relative to the repo root)",
    )
    parser.add_argument("--json", action="store_true", help="emit machine-readable JSON instead of a table")
    args = parser.parse_args(argv)

    paths = collect_paths(args.targets, args.songs_file, args.core_dir)
    if not paths:
        print("no input files resolved", file=sys.stderr)
        return 2

    results = run_qa(paths)

    if args.json:
        print(format_json(results))
    else:
        print(format_table(results))

    return 0 if all(r.passed for r in results) else 1


if __name__ == "__main__":
    sys.exit(main())
