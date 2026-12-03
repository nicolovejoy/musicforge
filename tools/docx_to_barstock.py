#!/usr/bin/env python3
"""SPIKE: convert Eric's chord-chart .docx sources into BarStock charts.

Source corpus: https://github.com/neonscribe/chord-docx -- 201 flat .docx files
(plus a README) whose names carry the song title and key, e.g.
"Act Naturally - Chords - E.docx". These are the sources behind the
`../Chords/*.pdf` references in `TeX/Country Book.book` (and three other books)
in https://github.com/neonscribe/lead-sheets-others.

This is a SPIKE, in the sense `tools/ly_to_barstock.py` was one before #267:
it converts, it reports what it could not represent, and it is deliberately
NOT wired into ci.yml or any production write path. Findings, numbers and open
questions live in `docs/archive.md`.

A .docx is a zip of XML; text is extracted with the standard library only
(zipfile + xml.etree), preserving paragraph breaks, `<w:br/>` line breaks and
`<w:tab/>` tabs. Column alignment is load-bearing here -- the sources place
chord symbols *spatially above* the lyric syllable they land on -- so tabs are
expanded to fixed 8-column stops and horizontal position is carried through
into BarStock caret (`^`) alignment.

Usage:
    python3 tools/docx_to_barstock.py <file.docx> [...]        # print charts
    python3 tools/docx_to_barstock.py --out DIR <file.docx>    # write .txt
"""
import argparse
import bisect
import os
import re
import sys
import unicodedata
import zipfile
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from pathlib import Path

_REPO_ROOT = Path(__file__).resolve().parent.parent
for _p in (_REPO_ROOT, _REPO_ROOT / "tools"):
    if str(_p) not in sys.path:
        sys.path.insert(0, str(_p))

from arial_metrics import text_width  # noqa: E402
from syllables import snap_to_syllable_start  # noqa: E402

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"

# Stamped into every emitted chart's header comment and onto planned ingest
# docs (tools/ingest_chord_docx.py). Bump whenever caret placement or chart
# text changes, so a stored chart names the converter that produced it:
# docx-spike-2 = word-snapped, regular-weight metrics; docx-3-char-anchor =
# bold metrics + character-resolution anchoring (2026-08-13); docx-4-glyph-
# anchor = every chord anchors on its own glyph, including the first in a bar
# (2026-08-14, #304).
CONVERTER_VERSION = "docx-4-glyph-anchor"

# What the single `Key:` header means on a capo chart. "sounding" files the song
# under the key the band calls it by and leaves the written shapes alone;
# "shape" is the spike's original behaviour. docs/capo-chart-design.md
# decision 1 -- and decision 3, the ingest gate that comes with it.
CAPO_KEY_DEFAULT = "sounding"

# Word's default tab stop is 0.5in; there is no monospace grid in the source,
# so any expansion is an approximation. 8 columns is the conventional stop and
# is what the alignment heuristics below assume. 45 of 201 files use tabs.
TAB_STOP = 8


# ---------------------------------------------------------------------------
# .docx text extraction
# ---------------------------------------------------------------------------

def _paragraph_text(p):
    """Flatten one <w:p> into text. <w:br/> becomes a newline, <w:tab/> a tab.

    Uses `iter()` over the whole paragraph subtree rather than walking runs,
    because the sources split a single visual line across many <w:r> runs
    (formatting changes mid-line) and occasionally nest content in
    <w:hyperlink>/<w:smartTag> wrappers.
    """
    out = []
    for node in p.iter():
        if node.tag == W + "t":
            out.append(node.text or "")
        elif node.tag == W + "tab":
            out.append("\t")
        elif node.tag == W + "br":
            out.append("\n")
    return "".join(out)


def docx_text(path):
    """Extract the visible text of a .docx as newline-separated lines.

    Tabs are expanded to `TAB_STOP` columns per line so that horizontal
    position survives into caret alignment.
    """
    with zipfile.ZipFile(path) as z:
        xml = z.read("word/document.xml")
    root = ET.fromstring(xml)
    body = root.find(W + "body")
    if body is None:
        return ""
    lines = []
    for p in body.iter(W + "p"):
        for chunk in _paragraph_text(p).split("\n"):
            lines.append(chunk.expandtabs(TAB_STOP).rstrip())
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Filename grammar
# ---------------------------------------------------------------------------

# "<Title> - <Kind> - <Key>", where Kind is one of a small closed set and Key
# may carry a capo and/or a shape->sounding pair. 195 of 201 files match the
# three-part shape exactly; the rest are handled by the fallbacks below.
#
# "Chords Only" is a filename synonym for Bass -- both are the chords-without-
# lyrics exemption class (see _BASS_KIND_SYNONYMS below). Eric renamed
# "Arm's Length Away - Bass - C.docx" to "... - Chords Only - C.docx" in
# chord-docx commit 6ac8d08; general because more synonyms may show up.
_KIND_RE = re.compile(
    r"^(?:(?P<nocapo>No\s+Capo|Official\s+Capo)|Capo\s*(?P<capoA>\d+))?\s*"
    r"(?P<kind>Chords\s+Only|Chords|Bass|Lyrics|.*?lyrics)$",
    re.IGNORECASE,
)

# Kind-field spellings (lowercased, whitespace-collapsed) that mean "chords
# without lyrics, by design" -- the same exemption class Bass gets in the QA
# harness (chords check exempted) and here (no lyrics-only warning path).
_BASS_KIND_SYNONYMS = ("bass", "chords only")
# Key field: "E", "Fsm", "Am-Cm", "C to E Capo 4", "E Capo 2"
_KEY_RE = re.compile(
    r"^(?P<from>[A-G][b#s]?m?)"
    r"(?:\s+to\s+(?P<to>[A-G][b#s]?m?))?"
    r"(?:\s*-\s*(?P<alt>[A-G][b#s]?m?))?"
    r"(?:\s*Capo\s*(?P<capo>\d+))?$",
    re.IGNORECASE,
)

_SEMITONES = {
    "C": 0, "C#": 1, "Db": 1, "D": 2, "D#": 3, "Eb": 3, "E": 4, "F": 5,
    "F#": 6, "Gb": 6, "G": 7, "G#": 8, "Ab": 8, "A": 9, "A#": 10, "Bb": 10, "B": 11,
}
_PC_NAMES = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]


def _normalize_key_token(tok):
    """'Fsm' -> 'F#m', 'eb' -> 'Eb', 'am' -> 'Am'.

    `Fsm` is the app's own API key form (`fsm`) leaking into a filename -- Eric
    writes the s-for-sharp spelling MusicForge uses internally.
    """
    if not tok:
        return None
    tok = tok.strip()
    m = re.match(r"^([A-Ga-g])([b#s]?)(m?)$", tok)
    if not m:
        return None
    root, acc, minor = m.groups()
    acc = "#" if acc.lower() == "s" else acc
    return root.upper() + acc + ("m" if minor.lower() == "m" else "")


def transpose_key(key, semitones):
    """Transpose a key name by `semitones`, preserving major/minor. Flat-biased."""
    if not key:
        return None
    m = re.match(r"^([A-G][b#]?)(m?)$", key)
    if not m:
        return None
    root, minor = m.groups()
    if root not in _SEMITONES:
        return None
    return _PC_NAMES[(_SEMITONES[root] + semitones) % 12] + minor


def key_interval(low, high):
    """Semitones from `low` up to `high`, 0-11. None if either is unparseable."""
    for key in (low, high):
        if not key:
            return None
    m_low = re.match(r"^([A-G][b#]?)m?$", low or "")
    m_high = re.match(r"^([A-G][b#]?)m?$", high or "")
    if not m_low or not m_high:
        return None
    if m_low.group(1) not in _SEMITONES or m_high.group(1) not in _SEMITONES:
        return None
    return (_SEMITONES[m_high.group(1)] - _SEMITONES[m_low.group(1)]) % 12


def _is_minor(key):
    return bool(key) and key.endswith("m")


def validate_capo(shape_key, sounding_key, fret):
    """Check a fully-stated capo filename against itself.

    Eric's regularized template states shape key, sounding key AND fret, so the
    three are mutually checkable: the fret must be the interval between the two
    keys, and both keys must be the same mode. Returns None when they agree, or
    a human-readable description of the discrepancy.

    Deliberately does NOT resolve a disagreement -- see docs/capo-chart-design.md
    decision 4. A guess here would launder a data error into a chart that reads
    as correct.
    """
    if not shape_key or not sounding_key:
        return None
    if _is_minor(shape_key) != _is_minor(sounding_key):
        return (f"shape key {shape_key} and sounding key {sounding_key} "
                "are different modes")
    if not fret:
        return (f"filename states two keys ({shape_key} to {sounding_key}) "
                "but no fret count")
    interval = key_interval(shape_key, sounding_key)
    if interval is None:
        return f"cannot compute the interval between {shape_key} and {sounding_key}"
    if interval != fret % 12:
        return (f"capo {fret} does not match the interval from {shape_key} to "
                f"{sounding_key} ({interval} semitones)")
    return None


@dataclass
class FileMeta:
    """What the filename alone tells us."""
    title: str = ""
    kind: str = "chords"          # chords | bass | lyrics
    capo: int = 0
    sounding_key: str = None      # key as the filename states it
    shape_key: str = None         # key the written chord symbols are in
    modulates_to: str = None      # second key in an "Am-Cm" filename
    explicit_shape: bool = False  # filename spelled "C to E" (shape stated)
    # How the capo facts were obtained, for docs/capo-chart-design.md decision 2:
    #   none     -- not a capo chart
    #   stated   -- regularized template, both keys given and self-consistent
    #   derived  -- old-style name, one key given, the shape computed from it
    #   mismatch -- both keys given and they disagree with the fret (capo_issue)
    capo_source: str = "none"
    capo_issue: str = None


def parse_filename(basename):
    """Parse '<Title> - <Kind> - <Key>' into a FileMeta.

    Convention established empirically across the corpus (see the evaluation
    doc): the key in the filename is the SOUNDING key, while the chord symbols
    written in the body are the CAPO SHAPES. So "Capo 2 Chords - D" holds C
    shapes.

    Since 2026-08-07 the capo names are regularized to state both keys and the
    fret -- "<Title> - Chords - <shape> to <sounding> Capo <fret>" -- which
    makes the three facts mutually checkable (`validate_capo`).
    """
    meta = FileMeta(title=basename.strip())
    parts = [p.strip() for p in basename.split(" - ")]
    if len(parts) < 2:
        return meta  # bare title, no kind/key -- e.g. "A Song for You"

    # Trailing key field is optional ("Forbidden Wine - Chords").
    key_field = None
    kind_field = None
    if len(parts) >= 3:
        key_field = parts[-1]
        kind_field = parts[-2]
        title_parts = parts[:-2]
    else:
        kind_field = parts[-1]
        title_parts = parts[:-1]

    km = _KIND_RE.match(kind_field or "")
    if not km:
        # Not a recognized kind -- treat the whole basename as the title.
        return meta
    meta.title = " - ".join(title_parts).strip() or basename
    kind = re.sub(r"\s+", " ", (km.group("kind") or "")).strip().lower()
    meta.kind = ("bass" if kind in _BASS_KIND_SYNONYMS
                 else "lyrics" if "lyric" in kind else "chords")
    if km.group("capoA"):
        meta.capo = int(km.group("capoA"))

    if key_field:
        kk = _KEY_RE.match(key_field)
        if kk:
            if kk.group("capo"):
                meta.capo = int(kk.group("capo"))
            first = _normalize_key_token(kk.group("from"))
            to = _normalize_key_token(kk.group("to"))
            alt = _normalize_key_token(kk.group("alt"))
            if to:
                # "C to E Capo 4": shape C, sounding E -- both stated.
                meta.shape_key, meta.sounding_key = first, to
                meta.explicit_shape = True
            else:
                meta.sounding_key = first
                meta.modulates_to = alt
        else:
            meta.sounding_key = _normalize_key_token(key_field)

    if meta.shape_key is None:
        if meta.capo and meta.sounding_key:
            meta.shape_key = transpose_key(meta.sounding_key, -meta.capo)
        else:
            meta.shape_key = meta.sounding_key

    # Classify how much the filename actually told us about the capo. Both keys
    # stated is the regularized (2026-08-07) template and is self-checking; one
    # key plus a fret is the old form and has nothing to check against.
    if meta.explicit_shape:
        meta.capo_issue = validate_capo(meta.shape_key, meta.sounding_key, meta.capo)
        meta.capo_source = "mismatch" if meta.capo_issue else "stated"
    elif meta.capo:
        meta.capo_source = "derived"
    return meta


def capo_comment(meta):
    """The structured capo line written into a converted chart.

    `# capo: fret=4 shape-key=C sounding-key=E source=stated`

    A comment, so it never renders and never reaches `parse_chart`
    (docs/song-formats.md), but it is the only place the two keys and the fret
    survive together -- BarStock has one `Key:` header and no capo vocabulary.
    """
    fields = [
        f"fret={meta.capo}",
        f"shape-key={meta.shape_key or '?'}",
        f"sounding-key={meta.sounding_key or '?'}",
        f"source={meta.capo_source}",
    ]
    return "# capo: " + " ".join(fields)


# Sweep verdicts, in the order the report groups them.
CAPO_VERDICTS = ("regularized", "mismatch", "old-style", "not-capo", "unparsed")


def audit_filename(basename):
    """Classify one filename against Eric's regularized capo template.

    Filename-only -- the .docx body is never opened -- so this runs over a bare
    directory listing. Returns a dict per file; `verdict` is one of
    CAPO_VERDICTS:

      regularized -- "<Title> - Chords - <shape> to <sounding> Capo <fret>",
                     self-consistent
      mismatch    -- both keys stated but the fret disagrees, or the modes do
      old-style   -- a capo with only one key stated; the shape was derived
      not-capo    -- no capo in the name
      unparsed    -- the name does not yield a title/kind/key at all
    """
    meta = parse_filename(basename)
    if meta.capo_source == "stated":
        verdict = "regularized"
    elif meta.capo_source == "mismatch":
        verdict = "mismatch"
    elif meta.capo_source == "derived":
        verdict = "old-style"
    elif meta.sounding_key is None and meta.kind == "chords" and " - " not in basename:
        verdict = "unparsed"
    else:
        verdict = "not-capo"
    return {
        "file": basename,
        "verdict": verdict,
        "title": meta.title,
        "kind": meta.kind,
        "fret": meta.capo,
        "shape_key": meta.shape_key,
        "sounding_key": meta.sounding_key,
        "issue": meta.capo_issue,
        # Charts that must not be published until the capo instruction has a
        # place to render (docs/capo-chart-design.md decision 3).
        "hold": bool(meta.capo),
    }


# ---------------------------------------------------------------------------
# Chord tokens
# ---------------------------------------------------------------------------

# Decorations the sources sprinkle through chord lines. Musical glyphs are
# rhythm/count-in hints (quarter notes, rests, fermatas) with no BarStock
# equivalent; the emoji and "(stop)"/"(hold)" map onto BarStock annotations.
_STOP_MARKS = ("(stop)", "(Stop)", "(STOP)", "\U0001F6D1")
_HOLD_MARKS = ("(hold)", "(Hold)", "\U0001D110")   # U+1D110 MUSICAL SYMBOL FERMATA
_BEAT_DIVIDER = "⋮"                            # used to split beats inside a bar
# Rhythm/count-in glyphs with no BarStock equivalent: the Musical Symbols block
# (notes, rests, fermatas) plus the BMP note characters. U+266D/U+266F (flat and
# sharp) are deliberately NOT stripped -- they can appear inside a chord symbol.
# This class must never match a space: column position is load-bearing for caret
# alignment, and a stripped glyph shifts the rest of the line left by its width.
_MUSIC_GLYPH_RE = re.compile("[\U0001D100-\U0001D1FF\u2669-\u266C\U0001F6D1]")

# Delta = major seventh in this corpus ("C\u22069", "G\u22067"). Both the
# INCREMENT (U+2206) and GREEK CAPITAL DELTA (U+0394) spellings occur.
_DELTA_RE = re.compile("[\u2206\u0394]")

_CHORD_RE = re.compile(
    r"^[A-G][b#\u266d\u266f]?"            # root
    r"(?:maj|Maj|MAJ|M|min|Min|m|dim|aug|sus|add|alt|\u00b0|o|\u00f8|\+)?"
    r"[0-9#b\u266d\u266f+\-()susadimjMno]*"  # extensions / alterations
    r"(?:/[A-G][b#]?)?$"                   # slash bass
)
# Scrubbed out of a bar cell before tokenizing: repeat colons ("||:" / ":||")
# and an inline meter change ("| 3/4 D |"). BarStock carries neither -- repeats
# are unfolded by convention and meter is one header for the whole chart -- so
# both are warned about and removed rather than parsed as chords.
_CELL_NOISE_RE = re.compile(r"(?<![A-Za-z0-9]):|:(?![A-Za-z0-9])|\b\d{1,2}\s*/\s*[248]\b")

_NC_RE = re.compile(r"^(?:N\.?C\.?|NC)$", re.IGNORECASE)


def clean_chord_token(tok):
    """Strip decorations from a raw token, returning (chord, annotation)."""
    ann = ""
    for mark in _STOP_MARKS:
        if mark in tok:
            tok = tok.replace(mark, "")
            ann = "^"
    for mark in _HOLD_MARKS:
        if mark in tok:
            tok = tok.replace(mark, "")
            ann = ann or "*"
    tok = _DELTA_RE.sub("maj", tok)
    tok = _MUSIC_GLYPH_RE.sub("", tok)
    return tok.strip(), ann


def is_chord_token(tok):
    """True if `tok` is legal content for a BarStock bar cell.

    That is wider than "is a chord": "/" (repeat previous chord for one beat)
    and "%" (repeat previous chord) are BarStock's own beat vocabulary, and a
    token that is nothing but an annotation -- "(stop)" written as its own word
    after the chord -- carries a mark rather than a symbol. Rejecting either
    dropped real content: 70 "/" beat divisions and 4 bar-1 chords were lost to
    this before it was widened.
    """
    raw = tok.strip()
    if raw in ("/", "%"):
        return True
    tok, ann = clean_chord_token(tok)
    if not tok:
        return bool(ann)          # annotation-only token, e.g. "(stop)"
    if _NC_RE.match(tok):
        return True
    return bool(_CHORD_RE.match(tok))


def normalize_chord(tok):
    """Canonical BarStock spelling for one token.

    '-' for an explicit no-chord, '/' and '%' passed through, '' for a token
    that was pure annotation (the caller attaches the mark to the chord before
    it, which BarStock spells as a prefix).
    """
    raw = tok.strip()
    if raw in ("/", "%"):
        return raw
    tok, ann = clean_chord_token(tok)
    if not tok:
        return ""
    if _NC_RE.match(tok):
        return "-"
    return ann + tok


# ---------------------------------------------------------------------------
# Horizontal position
# ---------------------------------------------------------------------------

# The sources are set in Arial Bold (14,766 of 15,076 run-level font
# declarations across the corpus are Arial; the Courier/Liberation Mono
# entries live only in the default style tables, never on a run; the bold
# weight is Eric's, per #297). Arial is PROPORTIONAL, so the authors aligned
# chords over syllables by eye against rendered widths -- a space is 278/1000
# em while a capital W is 944 (bold: 278 and 944 too, but a lowercase "l" is
# 222 regular vs 278 bold, and that drift compounds across a lyric prefix).
# Counting characters therefore does not reproduce what they saw: a chord 20
# spaces in sits ~5.6 em along, but 20 characters of lyric can be anywhere
# from 4.4 to 18 em.
#
# So position is measured in Arial Bold advance units (per 1000 em, from
# `tools/arial_metrics.py`, cross-checked against the actual Arial Bold.ttf)
# rather than in columns. One caveat this does not model: a run could in
# principle carry a different point size than its neighbors -- uniform within
# a line in every file inspected, and em units cancel when both the chord
# line and the lyric line share a size, which holds corpus-wide.


# ---------------------------------------------------------------------------
# Line classification
# ---------------------------------------------------------------------------

_LABEL_RE = re.compile(r"^\s*([A-Za-z][A-Za-z0-9 #'&/\.\-]{0,28}):\s*(.*)$")
_TEMPO_RE = re.compile(
    r"(?:[\U0001D15D-\U0001D164♩-♯]\s*\.?\s*=\s*(\d{2,3}))"
    r"|(?:\b(\d{2,3})\s*BPM\b)",
    re.IGNORECASE,
)
_TIMESIG_RE = re.compile(r"(?<![\d/])([2-9]|1[0-2])\s*/\s*([248])(?![\d/])")
_INLINE_METER_RE = re.compile(r"\|\s*\d{1,2}\s*/\s*[248]\s")

# Words that appear as a "Label:" prefix but are performance/arrangement notes
# rather than a form section. Kept as section labels anyway -- BarStock renders
# any alphabetic section name -- but listed so the QA harness can count them.
_SECTION_HINTS = (
    "intro", "verse", "chorus", "bridge", "solo", "solos", "outro", "instrumental",
    "middle", "vamp", "turnaround", "tag", "coda", "ending", "break", "interlude",
)


def looks_like_chord_line(text):
    """True if every whitespace-separated token in `text` reads as a chord.

    Used for the bar-less variant of the format (10 files), where chord symbols
    float above lyrics with no barlines at all. Requires at least one token and
    rejects the empty string.
    """
    toks = text.split()
    if not toks:
        return False
    if not all(is_chord_token(t) for t in toks):
        return False
    # At least one token must be an actual symbol. Without this a lyric line
    # reading just "(stop)" -- or a stray "/" -- would be adopted as a bar-less
    # chord line, since annotations and beat marks are legal cell content.
    return any(normalize_chord(t) not in ("", "/", "%") for t in toks)


# A line can contain barlines and still not be chords. Three such kinds occur:
#
#   rhythm       "| q  R  q | R  q  R  q |" -- count-in/groove notation drawn
#                with Musical-Symbol glyphs, no chord symbols at all
#   ruler        "||------steel-------||  ||------fiddle------||" -- who solos
#                over which bars, drawn as dashed spans
#   numeral      "| I | I | I7 | IV |" -- a Nashville/Roman-numeral chart
#
# and a fourth kind is a genuine LYRIC that merely carries repeat markers
# ("||: Panama Red, Panama Red, ... :||"). These must be told apart: dropping a
# lyric loses words, while emitting a rhythm line as lyrics is worse than it
# sounds -- chart_to_lilypond.parse_chart treats ANY line containing "|" as a
# bar line, so the glyphs would come back as chord cells.
_RULER_RE = re.compile(r"-{3,}")
_ROMAN_RE = re.compile(r"^(?:I{1,3}|IV|VI{0,3}|VII)[0-9#b+\-()susadimMno]*$")
_ARRANGEMENT_WORDS = {
    "steel", "fiddle", "guitar", "keys", "pedal", "horns", "bass", "drums",
    "harmonica", "piano", "banjo", "mandolin", "sax", "organ", "solo", "vocal",
}


def classify_barline_content(line):
    """Classify a line that contains barlines but yielded no chord symbols.

    Returns one of "rhythm", "ruler", "numeral", "lyric".
    """
    stripped = _MUSIC_GLYPH_RE.sub(" ", line)
    stripped = stripped.replace(_BEAT_DIVIDER, " ")
    has_ruler = bool(_RULER_RE.search(stripped))
    stripped = re.sub(r"[|:\-]", " ", stripped)
    toks = stripped.split()
    if not toks:
        return "rhythm"
    words = [t for t in toks if re.search(r"[A-Za-z]", t)]
    if words and all(_ROMAN_RE.match(t) for t in words):
        return "numeral"
    if has_ruler and (not words or any(
            w.strip("().,").lower() in _ARRANGEMENT_WORDS for w in words)):
        return "ruler"
    if has_ruler and len(words) <= 2:
        return "ruler"
    return "lyric"


def strip_bar_markup(line):
    """Remove barlines and repeat colons from a line destined to be lyrics.

    BarStock has no repeat/volta vocabulary (converters unfold instead), and a
    surviving "|" would make the backend parser read the words as chord cells.
    """
    return re.sub(r"\s{2,}", "  ", re.sub(r"[|]+:?|:[|]+", " ", line)).strip()


@dataclass
class ChordLine:
    """One parsed chord line."""
    bars: list = field(default_factory=list)      # list[str], one entry per bar
    columns: list = field(default_factory=list)   # (column, chord) in source order
    label: str = None                             # "Solo" from "Solo: || ..."
    barless: bool = False
    kind: str = "chords"          # chords | rhythm | ruler | numeral | lyric
    leading_pickup: bool = False                  # lyrics start before bar 1
    warnings: list = field(default_factory=list)
    # Observability only -- nothing in the emit path reads these. `raw` is the
    # source line as handed to parse_chord_line; `measured` is the string whose
    # prefixes produced each entry of `columns` (it differs from `raw` only when
    # a "Label:" prefix was blanked out). tools/docx_alignment_qa.py needs
    # `measured` to re-measure the same prefixes in BOLD Arial units.
    raw: str = ""
    measured: str = ""


def parse_chord_line(line):
    """Parse a chord line into bars plus the source column of each chord.

    Handles: an optional "Label:" or bare-word prefix before the first barline
    ("Solo:", "pedal steel"), single and double barlines, the U+22EE beat
    divider, (stop)/(hold)/emoji annotations, and the bar-less variant.
    Returns None if the line does not read as chords at all.
    """
    cl = ChordLine()
    cl.raw = line
    work = line

    # A "Label:" prefix may introduce a chord line ("Solo: || B7 | B7 |").
    m = _LABEL_RE.match(work)
    if m and ("|" in m.group(2) or looks_like_chord_line(m.group(2))):
        cl.label = m.group(1).strip()
        pad = len(work) - len(m.group(2))
        work = " " * pad + m.group(2)
    elif m and not m.group(2).strip():
        cl.label = m.group(1).strip()
        cl.measured = work
        return cl  # bare label line

    cl.measured = work

    if "|" not in work:
        if looks_like_chord_line(work):
            cl.barless = True
            for mm in re.finditer(r"\S+", work):
                cl.columns.append((text_width(work[:mm.start()]), normalize_chord(mm.group(0))))
                cl.bars.append(normalize_chord(mm.group(0)))
            cl.warnings.append("bar-less chord line: measures not recoverable")
            return cl
        return None

    if _INLINE_METER_RE.search(work):
        cl.warnings.append("inline meter change (e.g. '| 3/4 D |') -- BarStock has no per-bar meter")

    # Split into cells on runs of barlines, keeping each cell's start column.
    # Every chord anchors on its OWN glyph, including the first in a bar.
    # Eric, #304: "The lyrics are aligned with the chord symbols, not the bar
    # lines. The bar lines can fall anywhere between chord symbols." An earlier
    # version anchored the first chord of each cell on the opening pipe, which
    # biased every barred chord left by the width of "| " (558 advance units,
    # about one character) -- and because docx_alignment_qa's reference model
    # derives from these same columns, the agreement metric could not see it.
    cells = []
    pos = 0
    for mm in re.finditer(r"\|+", work):
        cells.append((pos, work[pos:mm.start()]))
        pos = mm.end()
    cells.append((pos, work[pos:]))

    first_col, first_text = cells[0]
    if first_text.strip():
        stripped = _MUSIC_GLYPH_RE.sub(
            " ", first_text.replace(_BEAT_DIVIDER, " ")).strip()
        stripped = re.sub(r"^\d{1,2}\s*/\s*[248]\s*", "", stripped)  # leading time sig
        if stripped and looks_like_chord_line(stripped):
            pass  # genuine bar 1 with no opening barline
        else:
            if stripped:
                cl.warnings.append(f"dropped non-chord text before first barline: {stripped!r}")
            cells[0] = (first_col, "")
    else:
        cl.leading_pickup = first_col > 0

    for col, text in cells:
        cell_offset = col
        text = _MUSIC_GLYPH_RE.sub(" ", text.replace(_BEAT_DIVIDER, " "))
        text = _CELL_NOISE_RE.sub(" ", text)
        if not text.strip():
            continue
        chords = []
        for mm in re.finditer(r"\S+", text):
            raw = mm.group(0)
            norm = normalize_chord(raw)
            if not norm:
                continue
            if not is_chord_token(raw):
                cl.warnings.append(f"unrecognized chord token {raw!r}")
                continue
            chords.append(norm)
            anchor = cell_offset + mm.start()
            cl.columns.append((text_width(work[:anchor]), norm))
        if chords:
            cl.bars.append(" ".join(chords))

    if not cl.bars:
        cl.kind = classify_barline_content(line)
        cl.warnings = [w for w in cl.warnings
                       if not w.startswith("unrecognized chord token")]
        if cl.kind == "numeral":
            cl.warnings.append(
                "Roman-numeral (Nashville) chart line -- not convertible to "
                "BarStock chord symbols without a key")
        elif cl.kind == "ruler":
            cl.warnings.append("dropped arrangement ruler line (who solos where)")
        elif cl.kind == "rhythm":
            cl.warnings.append("dropped rhythm/count-in glyph line")
    return cl


# ---------------------------------------------------------------------------
# Caret alignment
# ---------------------------------------------------------------------------

# A lyric "word" for snapping purposes: letters, plus the apostrophes that sit
# inside them ("don't", "y'all", and the curly U+2019 the sources actually use).
_APOSTROPHES = "'‘’ʼ´`"


def _is_word_char(ch):
    return ch.isalpha() or ch in _APOSTROPHES


def snap_index_to_syllable(lyric, i):
    """Move `i` back to the onset of the syllable it falls inside.

    Eric, #304: "Can we put the chords on syllable boundaries? That makes more
    sense than random letters." Word geometry routinely lands a chord a
    character or two into a word -- partly real, partly measurement noise --
    and the author placed the symbol over a syllable, not over a letter.
    Snapping is deliberately LEFT-only: it recovers the syllable the position
    already falls in rather than guessing a nearer one.

    The reference model in tools/docx_alignment_qa.py does NOT snap; it stays
    raw geometry, so the agreement metric measures how far snapping moved each
    chord. That asymmetry is the point -- a reference that snapped the same way
    could not see snapping go wrong, which is exactly how the bar-line anchor
    bug (#304) stayed invisible at 98% agreement.
    """
    if i is None or i >= len(lyric) or not _is_word_char(lyric[i]):
        return i
    a = i
    while a > 0 and _is_word_char(lyric[a - 1]):
        a -= 1
    b = i
    while b < len(lyric) and _is_word_char(lyric[b]):
        b += 1
    return a + snap_to_syllable_start(lyric[a:b], i - a)


def align_lyrics(lyric, columns):
    """Insert BarStock `^` markers into `lyric` at the chord columns.

    Anchoring is at CHARACTER resolution: a chord anchors to the character
    whose horizontal span its column falls in, mid-word included. Mid-word
    carets are legal BarStock and all three render paths split a word around
    one: the web player and both web print layouts (via
    frontend/src/lib/chordLyricAlign.ts's `noLeadingSpace`) and the backend
    WeasyPrint PDF (`align_lyric_fragments` in chart_to_html.py, ported from
    it). The backend path was NOT among them until 2026-08-13 -- it joined
    fragments with an unconditional space, printing "wan^dered" as "wan
    dered" -- so this claim was false when character-resolution anchoring
    landed and made mid-word carets the common case. Quantizing to word starts
    instead threw away the only information the source geometry carries about
    which syllable is under the chord.

    BarStock maps carets to chords positionally and in order, so caret *i*
    belongs to chord *i*. A chord whose column falls past the end of the lyric
    simply has no syllable under it -- that is legal and common, since a
    four-bar chord line is typically twice the width of the words below it.
    With character resolution that is the ONLY reason a chord goes unplaced,
    and since columns arrive sorted ascending, every later chord is past the
    end too: the run ends there and the mapping stays a prefix.

    Two chords can still land on the same character (a chord line packs two
    changes above one syllable). The old word-snapped loop ended the run there.
    That kept the caret->chord mapping honest -- it never emitted caret *i+1*
    without caret *i*, which would shift every remaining chord one syllable
    left -- but it paid for that by DROPPING every remaining chord on the line
    (40 corpus lines lost their tail that way). A collision now force-places
    the caret at the next legal character instead: picks stay strictly
    increasing and the mapping stays intact, and the chords truncation threw
    away get placed. The cost is horizontal, and it ACCUMULATES within a run of
    collisions -- each forced caret sits one character right of where the
    previous one landed, so a pileup of four chords over one syllable puts the
    last caret three characters late. One character per collision; per chain,
    the length of the chain.

    A caret is also never placed immediately before a beat-offset marker
    ("^. words"); see `unaddressable`. That is the second documented divergence
    from the reference model (collision force-place is the first): both are
    BarStock addressability constraints the reference deliberately does not
    model, so both are charged against the agreement percentage.

    Conformance note: `char_at` below deliberately implements the same rule as
    the reference model in tools/docx_alignment_qa.py apart from the two
    divergences just named, and `test_picks_match_the_reference_model_anchors`
    pins the two together so neither can drift silently. That makes the agreement percentage that tool
    reports a measure of CONFORMANCE (does the converter apply the shared
    rule), not of VALIDATION (is the rule right). The rule itself is validated
    elsewhere: the Arial advance widths both sides measure in are cross-checked
    against the real TTF (tools/arial_metrics.py), and the boundary convention
    was settled on corpus evidence (see `char_at`).

    Returns (text, aligned: bool, picks: list[int]) -- `picks` are character
    indices into the RAW `lyric` string, one per placed caret, in source order.
    They are pure observability for tools/docx_alignment_qa.py: inserting a "^"
    at each pick (right to left) reproduces `text` up to the outer strip().
    """
    if not lyric.strip() or not columns:
        return lyric.strip(), False, []

    # Character spans in the same Arial advance units as the chord positions:
    # character i occupies [prefix[i], prefix[i + 1]).
    prefix = [0]
    for ch in lyric:
        prefix.append(prefix[-1] + text_width(ch))

    def unaddressable(i):
        """True when a caret may not be placed immediately before `lyric[i]`.

        Whitespace: a caret on a space is not addressable in BarStock -- it
        belongs to the next word's first character.

        A dot run followed by whitespace: "^. words" is the #234 BEAT-OFFSET
        MARKER on every reader (frontend/src/lib/chordLyricAlign.ts's
        DOT_PATTERN, and iOS), so a caret placed there would silently turn a
        chord anchor into a beat offset and swallow the dots. Only that exact
        shape counts -- trailing lyric dots with no following word ("day ...")
        are punctuation and render literally (confirmed intent, 2026-07-12).
        Advancing past it like whitespace puts the caret on the next real word.
        """
        ch = lyric[i]
        if ch.isspace():
            return True
        if ch != '.':
            return False
        j = i
        while j < len(lyric) and lyric[j] == '.':
            j += 1
        return j < len(lyric) and lyric[j].isspace()

    def char_at(x):
        """Index of the character whose span contains x; None past the end.

        An exact boundary belongs to the character on its LEFT, matching the
        reference model in tools/docx_alignment_qa.py. The tie is common and
        not cosmetic: chord columns are bar anchors, so a chord line opening
        with spaces routinely lands exactly on a lyric character boundary, and
        biasing right there pushes the caret off the start of the line ("I
        ^don't" instead of "^I don't") because the whitespace skip then jumps a
        whole word.

        Unaddressable characters (whitespace, and a beat-marker dot run) are
        skipped -- see `unaddressable`.
        """
        i = max(0, bisect.bisect_left(prefix, x) - 1)
        while i < len(lyric) and unaddressable(i):
            i += 1
        return i if i < len(lyric) else None

    picks = []
    for col, _chord in columns:
        i = char_at(col)
        if i is None:
            break                      # chord sits past the last character: fine
        i = snap_index_to_syllable(lyric, i)
        if picks and i <= picks[-1]:
            i = picks[-1] + 1          # collision: force-place, keep order
            while i < len(lyric) and unaddressable(i):
                i += 1
            if i >= len(lyric):
                break
        picks.append(i)

    if not picks:
        return lyric.strip(), False, []

    out = []
    prev = 0
    for pos in picks:
        out.append(lyric[prev:pos])
        out.append("^")
        prev = pos
    out.append(lyric[prev:])
    return "".join(out).strip(), True, picks


# ---------------------------------------------------------------------------
# Conversion
# ---------------------------------------------------------------------------

@dataclass
class Conversion:
    chart: str = ""
    warnings: list = field(default_factory=list)
    stats: dict = field(default_factory=dict)


def _extract_meta_lines(lines):
    """Pull title/author/tempo/time out of the document head.

    Position is not fixed -- two files lead with a blank paragraph, and the
    tempo may sit on the author line ("Country rock, walking bass q = 165").
    So the head is scanned rather than indexed.
    """
    body_title = None
    author = None
    tempo = None
    timesig = None
    consumed = set()

    head_limit = min(len(lines), 8)
    for i in range(head_limit):
        line = lines[i]
        s = line.strip()
        if not s:
            continue
        tm = _TEMPO_RE.search(s)
        if tm and tempo is None:
            tempo = int(tm.group(1) or tm.group(2))
            consumed.add(i)
            residue = _TEMPO_RE.sub("", s).strip(" .,")
            if residue and author is None and body_title is not None \
                    and not looks_like_chord_line(residue) and "|" not in residue:
                author = residue
            continue
        if "|" in s or looks_like_chord_line(s):
            break
        if re.search(r"\bwaltz\b", s, re.IGNORECASE) and timesig is None:
            timesig = "3/4"
            consumed.add(i)
            continue
        ts = _TIMESIG_RE.search(s)
        if ts and len(s) <= 24 and timesig is None:
            timesig = f"{ts.group(1)}/{ts.group(2)}"
            consumed.add(i)
            continue
        if body_title is None:
            body_title = s
            consumed.add(i)
        elif author is None:
            author = s
            consumed.add(i)
    return body_title, author, tempo, timesig, consumed


def convert_docx_to_barstock(path, source_text=None, capo_key=CAPO_KEY_DEFAULT):
    """Convert one .docx (or pre-extracted text) into a BarStock chart.

    Returns a Conversion. Anything the format cannot carry is emitted as a
    `# WARNING:` comment line in the chart itself -- the convention
    `ly_to_barstock` settled on in #267, so losses are visible in the artifact
    rather than only in a report.

    `capo_key` decides what the single `Key:` header means on a capo chart:
    "sounding" (default) files the song under the key the band calls it by,
    leaving the written shapes untouched; "shape" restores the spike's
    behaviour. See docs/capo-chart-design.md decision 1.
    """
    if capo_key not in ("sounding", "shape"):
        raise ValueError(f"capo_key must be 'sounding' or 'shape', got {capo_key!r}")
    conv = Conversion()
    basename = os.path.splitext(os.path.basename(path))[0]
    meta = parse_filename(basename)

    text = source_text if source_text is not None else docx_text(path)
    lines = text.split("\n")
    body_title, author, tempo, timesig, consumed = _extract_meta_lines(lines)

    title = meta.title or body_title or basename
    if body_title:
        if _loose(body_title) != _loose(title):
            # Strip a parenthetical the body adds ("Angel From Montgomery (Capo 2)").
            bare = re.sub(r"\s*\([^)]*\)\s*$", "", body_title)
            if _loose(bare) != _loose(title):
                conv.warnings.append(
                    f"title mismatch: filename {title!r} vs document {body_title!r}"
                )

    if meta.kind == "bass":
        conv.warnings.append("filename marks this a BASS chart, not a chord chart")
    if meta.kind == "lyrics":
        conv.warnings.append("filename marks this LYRICS-only")
    if meta.capo:
        conv.warnings.append(
            f"capo {meta.capo}: written shapes are in {meta.shape_key}, "
            f"sounding key is {meta.sounding_key}"
        )
    if meta.capo_issue:
        # Never resolved here -- all three stated values are kept verbatim and
        # the discrepancy is reported (docs/capo-chart-design.md decision 4).
        conv.warnings.append(f"capo mismatch: {meta.capo_issue}")
    if meta.modulates_to:
        conv.warnings.append(
            f"filename names two keys ({meta.sounding_key}/{meta.modulates_to}) "
            "-- BarStock carries one Key header"
        )

    # --- body ---------------------------------------------------------------
    out_sections = []            # list[(label|None, list[str])]
    current = []
    current_label = None
    pending_chords = None
    section_seq = 0
    n_bars = n_lyrics = n_aligned = n_alignable = 0
    alignment_trace = []         # one entry per chord+lyric pair, observability only

    def flush():
        nonlocal current, current_label, section_seq
        if current:
            if current_label is None:
                section_seq += 1
                out_sections.append((str(section_seq), current))
            else:
                out_sections.append((current_label, current))
        current = []
        current_label = None

    blank_run = 0
    for idx, raw in enumerate(lines):
        if idx in consumed:
            continue
        line = raw.rstrip()
        if not line.strip():
            blank_run += 1
            if pending_chords is not None:
                current.append(_bars_text(pending_chords))
                n_bars += len(pending_chords.bars)
                pending_chords = None
            if blank_run >= 1 and current:
                flush()
            continue
        blank_run = 0

        cl = parse_chord_line(line)
        if cl is not None:
            if pending_chords is not None:
                current.append(_bars_text(pending_chords))
                n_bars += len(pending_chords.bars)
                pending_chords = None
            for w in cl.warnings:
                conv.warnings.append(f"{w}")
            if cl.label:
                flush()
                current_label = cl.label
            if cl.bars:
                pending_chords = cl
                continue
            if cl.kind != "lyric":
                continue   # rhythm / ruler / numeral: dropped, already warned
            # A lyric line that merely carried repeat markers -- keep the words.
            conv.warnings.append(
                "repeat markers on a lyric line dropped (BarStock has no repeats)")
            line = strip_bar_markup(line)
            if not line.strip():
                continue

        # Not chords -- a label-only line, or lyrics.
        m = _LABEL_RE.match(line)
        if m and not m.group(2).strip():
            if pending_chords is not None:
                current.append(_bars_text(pending_chords))
                n_bars += len(pending_chords.bars)
                pending_chords = None
            flush()
            current_label = m.group(1).strip()
            continue

        # Lyrics.
        if pending_chords is not None:
            n_alignable += 1
            aligned, ok, picks = align_lyrics(line, pending_chords.columns)
            # Contract pinned by test_alignment_trace_entries_carry_the_scorer_contract
            # in tools/test_docx_to_barstock.py: lyric/chordLine/picks, read by
            # tools/docx_alignment_qa.py via .get(). No `columns` -- the scorer
            # re-derives them from `chordLine` (bold_columns), and carrying them
            # was the bulk of the trace's size.
            alignment_trace.append({
                "lyric": line,
                "chordLine": pending_chords.raw,
                "picks": picks,
            })
            if ok:
                n_aligned += 1
            current.append(_bars_text(pending_chords))
            n_bars += len(pending_chords.bars)
            current.append(strip_bar_markup(aligned) if "|" in aligned else aligned)
            pending_chords = None
        else:
            current.append(strip_bar_markup(line) if "|" in line else line.strip())
        n_lyrics += 1

    if pending_chords is not None:
        current.append(_bars_text(pending_chords))
        n_bars += len(pending_chords.bars)
    flush()

    if n_bars == 0:
        conv.warnings.append("no chord bars recovered -- lyrics-only output")

    # --- emit ---------------------------------------------------------------
    head = [f"Title: {title}"]
    if author:
        head.append(f"Author: {author}")
    if capo_key == "shape":
        key = meta.shape_key or meta.sounding_key
    else:
        key = meta.sounding_key or meta.shape_key
    if key:
        head.append(f"Key: {key}")
    if tempo:
        head.append(f"Tempo: {tempo}")
    head.append(f"Time: {timesig or '4/4'}")

    body = []
    for label, block in out_sections:
        if not block:
            continue
        body.append(f"[{label}]")
        body.extend(block)
        body.append("")

    parts = [f"# generated by tools/docx_to_barstock.py ({CONVERTER_VERSION}) -- SPIKE"]
    if meta.capo or meta.explicit_shape:
        # Machine-readable, inert to every consumer that exists today: `#` lines
        # never render and never reach parse_chart. This is what an ingest reads
        # to carry the capo instruction into song `notes`, which is the gate on
        # publishing any of these charts (docs/capo-chart-design.md decision 3).
        parts.append(capo_comment(meta))
    parts.extend(f"# WARNING: {w}" for w in conv.warnings)
    parts.append("")
    parts.extend(head)
    parts.append("")
    parts.extend(body)
    conv.chart = "\n".join(parts).rstrip() + "\n"
    conv.stats = {
        "bars": n_bars,
        "lyric_lines": n_lyrics,
        "aligned": n_aligned,
        "alignable": n_alignable,
        "sections": len(out_sections),
        "capo": meta.capo,
        "kind": meta.kind,
        # Per-chord anchor picks, for tools/docx_alignment_qa.py. Emitted charts
        # do not depend on this in any way.
        "alignmentTrace": alignment_trace,
    }
    return conv


def _bars_text(cl):
    return "| " + " | ".join(cl.bars) + " |"


def _loose(s):
    """Fold case, quotes, punctuation and accents for title comparison."""
    s = unicodedata.normalize("NFKD", s or "")
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = s.replace("’", "'").replace("‘", "'")
    s = re.sub(r"[^a-z0-9]+", "", s.lower())
    return s


def capo_report(paths):
    """Sweep filenames and return (rows, counts) grouped by verdict."""
    rows = [audit_filename(os.path.splitext(os.path.basename(p))[0]) for p in paths]
    rows.sort(key=lambda r: (CAPO_VERDICTS.index(r["verdict"]), r["file"]))
    counts = {v: sum(1 for r in rows if r["verdict"] == v) for v in CAPO_VERDICTS}
    return rows, counts


def _print_capo_report(rows, counts):
    for verdict in CAPO_VERDICTS:
        group = [r for r in rows if r["verdict"] == verdict]
        if not group:
            continue
        print(f"\n## {verdict} ({len(group)})")
        for r in group:
            bits = [r["file"]]
            if r["fret"]:
                bits.append(
                    f"capo {r['fret']} {r['shape_key']} -> {r['sounding_key']}")
            if r["issue"]:
                bits.append(f"!! {r['issue']}")
            print("  " + "  |  ".join(bits))
    total = sum(counts.values())
    print(f"\ntotal {total}: " + ", ".join(f"{k} {v}" for k, v in counts.items() if v))
    held = sum(1 for r in rows if r["hold"])
    if held:
        print(f"{held} capo chart(s) HOLD -- do not publish until the capo "
              "instruction renders (docs/capo-chart-design.md decision 3)")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("paths", nargs="+", help=".docx files to convert")
    ap.add_argument("--out", help="write <name>.txt into this directory")
    ap.add_argument("--capo-key", choices=("sounding", "shape"),
                    default=CAPO_KEY_DEFAULT,
                    help="what the Key header means on a capo chart "
                         f"(default: {CAPO_KEY_DEFAULT})")
    ap.add_argument("--capo-report", action="store_true",
                    help="classify filenames against the regularized capo "
                         "template and exit; reads no .docx bodies")
    args = ap.parse_args(argv)

    if args.capo_report:
        _print_capo_report(*capo_report(args.paths))
        return 0

    os.makedirs(args.out, exist_ok=True) if args.out else None
    for p in args.paths:
        try:
            conv = convert_docx_to_barstock(p, capo_key=args.capo_key)
        except Exception as exc:  # noqa: BLE001 - CLI reports, never crashes the batch
            print(f"# ERROR: {p}: {type(exc).__name__}: {exc}", file=sys.stderr)
            continue
        if args.out:
            name = os.path.splitext(os.path.basename(p))[0] + ".txt"
            with open(os.path.join(args.out, name), "w") as f:
                f.write(conv.chart)
        else:
            print(conv.chart)
    return 0


if __name__ == "__main__":
    sys.exit(main())
