#!/usr/bin/env python3
"""Export a lyric corpus for repertoire-aware song identification.

Walks catalog.db + the LilyPond Core files and emits one JSON record per song:

    {
      "songID": "2026-06-01T22:14:47.680265Z",
      "title": "A Beautiful Friendship",
      "composer": "Donald Kahn",
      "defaultKey": "c",
      "tempo_bpm": 132,               # null when the score has no BPM (Freely, etc.)
      "hasLyrics": true,
      "firstLines": "this is the end of a beautiful friendship",   # normalized, for fuzzy match
      "fullLyrics": "This is the end of a beautiful friendship.\n..."  # readable, for chart-fill
    }

fullLyrics is the sung lines, then any verses the chart prints after the music
(the Core's afterText), which are plain text with no place in the melody.
firstLines comes from the sung lines, and from those verses only when the song
has no sung lines.

Consumed read-only by the split-recording project to name songs from their
transcribed opening lyrics and pull canonical lyrics into charts. songID is the
stable join key (#88) — match on it, not the title.

Usage:
    ./venv/bin/python tools/export_lyric_corpus.py --out build/song-corpus.json

Where it runs: Eric's `update-catalog.yml` (the workflow that builds catalog.db
and uploads it to S3) runs this right after the build and uploads the result to
s3://musicforge-pdfs/song-corpus.json, so the published corpus is always in
lockstep with the published catalog.db. split-recording pulls that object to its
local path (ETag-cached). Running this by hand still works for local checks, but
the S3 object is the interface. Design + options:
docs/archive.md.

BarStock songs are not in catalog.db, so they are not in this file. The backend
writes them to s3://musicforge-pdfs/song-corpus-barstock.json in the same
schema after every BarStock publish, rename and unpublish (barstock_corpus.py,
#965); split-recording pulls both files.

Guard: --min-songs (default 100, the same floor the post-deploy smoke uses)
makes a broken or truncated build exit non-zero BEFORE writing, so the upload
step never replaces a good corpus with an empty one.
"""

import argparse
import json
import re
import sqlite3
import sys
from pathlib import Path

# Reuse the Core lyric-block detection from the catalog builder so this exporter
# stays in lockstep with what `has_lyrics` is computed from.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from build_catalog import (  # noqa: E402
    LILYPOND_DATA,
    LYRIC_ASSIGN_RE,
    _NEXT_TOPLEVEL_RE,
)
# Shared with the BarStock corpus (#965) so both files normalize alike.
from barstock_corpus import first_lines, normalize  # noqa: E402,F401

CORE_DIR = LILYPOND_DATA / "Core"

_COMMENT_RE = re.compile(r"%.*")
_QUOTED_RE = re.compile(r'"[^"]*"')
_SCHEME_RE = re.compile(r"#\([^)]*\)?")
_LILY_CMD_RE = re.compile(r"\\[a-zA-Z]+")
# Tokens that survive command/scheme stripping but aren't sung syllables.
_NONWORDS = {"lyricmode", "lyricsto", "set", "override", "markup", "new", "context"}


def clean_lyric_line(raw: str) -> str:
    """Turn one LilyPond lyricmode line into readable text.

    Joins hyphenated syllables (``beau -- ti -- ful`` -> ``beautiful``), drops
    melisma extenders (``__``), skips (``_``), comments, quoted strings, scheme
    blocks, and ``\\commands``.
    """
    line = _COMMENT_RE.sub("", raw)
    line = _QUOTED_RE.sub(" ", line)
    line = _SCHEME_RE.sub(" ", line)
    line = _LILY_CMD_RE.sub(" ", line)
    line = line.replace("{", " ").replace("}", " ")

    words: list[str] = []
    join_next = False
    for tok in line.split():
        if tok in ("_", "__"):
            continue
        if tok == "--":
            join_next = True
            continue
        if tok.startswith("#") or tok in _NONWORDS:
            continue
        if join_next and words:
            words[-1] += tok
            join_next = False
        else:
            words.append(tok)
    return " ".join(words)


def extract_lyrics(core_filename: str) -> list[str]:
    """Return cleaned lyric phrases (one per source line) for a Core file, in
    document order across every section-prefixed lyric block."""
    path = CORE_DIR / core_filename
    if not path.exists():
        return []
    try:
        content = path.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return []

    phrases: list[str] = []
    for m in LYRIC_ASSIGN_RE.finditer(content):
        nxt = _NEXT_TOPLEVEL_RE.search(content, m.end())
        region = content[m.end():nxt.start() if nxt else len(content)]
        for raw in region.splitlines():
            cleaned = clean_lyric_line(raw)
            if cleaned:
                phrases.append(cleaned)
    return phrases


_AFTER_TEXT_RE = re.compile(r"^afterText\s*=", re.MULTILINE)
_BLOCK_COMMENT_RE = re.compile(r"%\{.*?%\}", re.DOTALL)
_INCLUDE_RE = re.compile(r"^\\include\b", re.MULTILINE)
_MARKUP_LINE_RE = re.compile(r"\\line\b(.*)")
_SCHEME_TOKEN_RE = re.compile(r"#\S+")
# A heading beside the verses ("Verse 2", "Bridge", "Guitar solo"), not words
# anyone sings.
_VERSE_LABEL_RE = re.compile(
    r"^(?:(?:verse|chorus|bridge|intro|outro|interlude|coda|tag|refrain|ending|repeat)"
    r"(?:\s+\d+)?(?:\s*\(\d+\))?"
    r"|(?:piano|guitar|bass|drum|horn|sax|trumpet|vocal)\s+(?:solo|intro|riff)"
    r"|solos?)[:.]?$",
    re.IGNORECASE,
)
# Unquoted lines that are still not words: a direction in brackets ("(Verse
# form)"), a bare number ("2."), a stray letter, a credit, a tempo or a road map.
_NOT_SUNG_RE = re.compile(
    r"^\(.*\)$|^\d+\.?$|^.$|^Lyrics by\b|\bBPM\b|\bvamp\b"
    r"|\b(?:verse|chorus|bridge)\b.* - .*\b(?:verse|chorus|bridge)\b",
    re.IGNORECASE,
)
# Fewer kept lines than this is a playing note, not a verse.
_MIN_VERSE_LINES = 3


def after_text_verses(content: str) -> list[str]:
    """Return the verses a Core prints after the music (its ``afterText``
    markup), one phrase per ``\\line``, in document order.

    Eric writes a verse line as bare words (``\\line { \\large { Saw my baby
    there } }``) and a playing note as a quoted string (``\\line { "Solos medium
    swing" }``), so quoted text is dropped, as are the section headings beside
    the verses, bracketed directions, credits, and anything inside a
    ``%{ ... %}`` block comment. Fewer than three kept lines is taken for a
    note and returns nothing. These lines are plain text: no syllable joins, no bar or beat positions.
    """
    content = _BLOCK_COMMENT_RE.sub("", content)
    m = _AFTER_TEXT_RE.search(content)
    if not m:
        return []
    ends = [
        e.start()
        for e in (
            _NEXT_TOPLEVEL_RE.search(content, m.end()),
            _INCLUDE_RE.search(content, m.end()),
        )
        if e
    ]
    region = content[m.end():min(ends) if ends else len(content)]

    verses: list[str] = []
    for raw in region.splitlines():
        line = _COMMENT_RE.sub("", _QUOTED_RE.sub(" ", raw))
        found = _MARKUP_LINE_RE.search(line)
        if not found:
            continue
        text = _SCHEME_TOKEN_RE.sub(" ", found.group(1))
        text = _LILY_CMD_RE.sub(" ", text)
        text = " ".join(text.replace("{", " ").replace("}", " ").split())
        if text and not _VERSE_LABEL_RE.match(text) and not _NOT_SUNG_RE.search(text):
            verses.append(text)
    return verses if len(verses) >= _MIN_VERSE_LINES else []


def extract_after_text(core_filename: str) -> list[str]:
    """`after_text_verses` for a Core file; empty when the file cannot be read."""
    path = CORE_DIR / core_filename
    try:
        return after_text_verses(path.read_text(encoding="utf-8", errors="ignore"))
    except OSError:
        return []


def build_corpus(db_path: Path) -> list[dict]:
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        "SELECT title, composer, default_key, tempo_bpm, has_lyrics, song_id, core_files "
        "FROM songs ORDER BY title"
    ).fetchall()
    conn.close()

    corpus = []
    for r in rows:
        try:
            core_files = json.loads(r["core_files"] or "[]")
        except (json.JSONDecodeError, TypeError):
            core_files = []
        phrases = extract_lyrics(core_files[0]) if core_files else []
        # Verses printed after the music follow the sung lines (ruled
        # 2026-12-08); they open firstLines only when nothing is sung.
        verses = extract_after_text(core_files[0]) if core_files else []
        full = "\n".join(phrases + verses)
        corpus.append(
            {
                "songID": r["song_id"],
                "title": r["title"],
                "composer": r["composer"],
                "defaultKey": r["default_key"],
                "tempo_bpm": r["tempo_bpm"],
                "hasLyrics": bool(r["has_lyrics"]),
                "firstLines": first_lines(phrases or verses),
                "fullLyrics": full,
            }
        )
    return corpus


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--db", default="catalog.db", help="path to catalog.db")
    ap.add_argument("--out", default="build/song-corpus.json",
                    help="output JSON path")
    ap.add_argument("--min-songs", type=int, default=100,
                    help="refuse to write (exit 2) if the corpus has fewer songs "
                         "than this; protects the published object from a broken build")
    args = ap.parse_args()

    db_path = Path(args.db)
    if not db_path.exists():
        print(f"error: catalog db not found at {db_path}", file=sys.stderr)
        return 1

    corpus = build_corpus(db_path)
    if len(corpus) < args.min_songs:
        print(f"error: corpus has {len(corpus)} songs, below --min-songs {args.min_songs}; "
              f"not writing {args.out}", file=sys.stderr)
        return 2
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(corpus, ensure_ascii=False, indent=2),
                        encoding="utf-8")

    with_lyrics = sum(1 for s in corpus if s["fullLyrics"])
    print(f"wrote {len(corpus)} songs ({with_lyrics} with lyrics) -> {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
