"""Parse a TeX book definition into an ordered Entry list.

Extracted from the retired book_builder.py (book generation now lives in
Eric's lilypond-data repo, Scripts/book_to_ly.py). The only piece MusicForge still
needs is this parser, consumed by tools/book_to_setlist.py to turn a book def
into an importable setlist.
"""
import os
import re
from dataclasses import dataclass

# Song macros and \oddstart directive, in source order.
_SONG_RE = re.compile(r'\\(d?[mx]?song)\{([^}]*)\}\{"([^"]+)"\}')


@dataclass(frozen=True)
class Entry:
    """One token from a book def: a song, or an \\oddstart directive.

    `source` records WHICH corpus the referenced file lives in. Eric's books
    interleave two: `../Wrappers/*.ly` (LilyPond, the MusicForge catalog) and
    `../Chords/*.pdf`, which are engraved from the .docx sources in
    https://github.com/neonscribe/chord-docx and have no catalog song behind
    them. Country Book is 74 wrappers + 156 chord refs; Five Way Stop, Extra
    Five Way Stop and All Chords 2024 are almost entirely chord refs. Treating
    the two the same is what produced garbage titles like
    "Wagon Wheel - Chords" and blocked projection of four books.
    """
    kind: str            # "song" | "oddstart"
    macro: str | None    # song | msong | xsong | dsong | dmsong | dxsong (None for oddstart)
    title: str | None
    wrapper_base: str | None   # basename of the referenced file (no extension)
    source: str = "wrapper"    # "wrapper" | "chords" | "other"


# The directory that marks a chord-PDF reference. Everything else is read as a
# LilyPond wrapper, which is what this parser has always assumed: books point at
# ../Wrappers/ today and ../Standard/ historically, and Eric's "Chords and Bass"
# entries turned out to be wrappers too. Only ../Chords/ is a different corpus,
# so only ../Chords/ is singled out -- an allowlist would silently drop any
# directory nobody thought to name.
_CHORDS_DIR = "chords"


def source_of_ref(path: str) -> str:
    """'../Chords/Wagon Wheel - Chords - A.pdf' -> 'chords', else 'wrapper'.

    Keyed on the immediate parent directory, case-folded.
    """
    parent = os.path.basename(os.path.dirname(path or "")).lower()
    return "chords" if parent == _CHORDS_DIR else "wrapper"


def _strip_tex_comments(tex_text: str) -> str:
    """Blank out LaTeX line comments so a commented-out song isn't parsed as live.
    A `%` starts a comment to end-of-line unless escaped (`\\%`). Eric disables songs
    in a book by commenting the line (`%%% \\dsong{...}`); without this they'd be
    included in the book anyway."""
    out = []
    for line in tex_text.splitlines():
        i, cut = 0, None
        while i < len(line):
            if line[i] == "\\":          # skip the escaped next char (e.g. \%)
                i += 2
                continue
            if line[i] == "%":
                cut = i
                break
            i += 1
        out.append(line if cut is None else line[:cut])
    return "\n".join(out)


def parse_book_def(tex_text: str) -> list[Entry]:
    """Return ordered Entry list. Songs and \\oddstart directives, interleaved
    in source order. The book-def path points at a precompiled PDF; the wrapper
    source shares its basename (Eric: name.pdf == name.ly in Wrappers/).
    LaTeX-commented (`%`) lines are ignored — Eric uses them to drop songs.

    Auto-detects Eric's newer plain two-line format (no \\song macros at all)
    and falls back to that parser when the TeX macro scan finds nothing."""
    tokens = []
    for m in re.finditer(r'\\(?:d?[mx]?song)\{[^}]*\}\{"[^"]+"\}|\\oddstart\b',
                         _strip_tex_comments(tex_text)):
        text = m.group(0)
        if text.startswith(r'\oddstart'):
            tokens.append(Entry("oddstart", None, None, None))
            continue
        sm = _SONG_RE.match(text)
        macro, title, path = sm.group(1), sm.group(2), sm.group(3)
        tokens.append(Entry("song", macro, title, os.path.basename(path),
                            source_of_ref(path)))
    if tokens:
        return tokens
    return _parse_plain_book_def(tex_text)


# Wrapper-filename marker Eric uses to separate the song title from the
# edition/key portion, e.g. "502 Blues - Ly - Am Standard". Mirrors
# book_to_setlist.title_from_wrapper_base's WRAPPER_MARKER — duplicated here
# (rather than imported) to avoid a circular import, since book_to_setlist
# imports this module.
_WRAPPER_MARKER = " - Ly - "


def _wrapper_derived_title(wrapper_base: str) -> str:
    """'502 Blues - Ly - Am Standard' -> '502 Blues'."""
    return wrapper_base.split(_WRAPPER_MARKER)[0].split(" - Ly")[0].strip()


def _parse_plain_book_def(tex_text: str) -> list[Entry]:
    """Eric's newer plain-text book format (no TeX macros at all):

        <book title>
        <blank line>
        <Display Title> - <Key annotation>
        ../Wrappers/<wrapper basename>.ly
        <blank line>
        ...

    Entries are blank-line-separated two-line blocks: a display-title line
    (title, then ` - `, then a key/edition annotation to discard) and a
    wrapper-path line. The first block is just the book title (one line, no
    wrapper path) and is skipped. No \\oddstart directive exists in this
    format, and it has no comment syntax to strip.

    A song repeated in multiple keys (alternate-key entries) gets "song" for
    its first occurrence and "xsong" for the rest, keyed on the WRAPPER's
    derived title (not the raw display line, which can drift — e.g. a
    parenthetical alternate name) — this is what main_songs_from_book's
    "x means alternate" filter already expects from the TeX macro format."""
    entries = []
    seen_wrapper_titles: set[str] = set()
    for block in re.split(r"\n\s*\n", tex_text.strip()):
        lines = [ln.strip() for ln in block.splitlines() if ln.strip()]
        if len(lines) < 2:
            continue  # book title line (first block), or a stray blank block
        title_line, path_line = lines[0], lines[1]
        if not path_line.startswith(".."):
            continue
        title = title_line.rsplit(" - ", 1)[0].strip() if " - " in title_line else title_line
        wrapper_base = os.path.splitext(os.path.basename(path_line))[0]
        wrapper_title = _wrapper_derived_title(wrapper_base)
        macro = "xsong" if wrapper_title in seen_wrapper_titles else "song"
        seen_wrapper_titles.add(wrapper_title)
        # `title` is only trustworthy for wrapper refs. A chord ref's display
        # line is the .docx filename ("Wagon Wheel - Chords - A"), so the
        # single-trailing-field strip above leaves "Wagon Wheel - Chords".
        # Deriving the real title needs the chord-docx filename grammar, which
        # lives in tools/chord_ref_resolver.py -- this parser only records
        # WHERE the reference points.
        entries.append(Entry("song", macro, title, wrapper_base,
                             source_of_ref(path_line)))
    return entries
