# Shared Arial glyph-advance metrics, regular and bold weights.
#
# The chord-docx corpus is set in Arial Bold (Eric, #297); the original
# docx_to_barstock.py converter measures widths against a REGULAR-weight
# Arial table only, which is why chord x-positions (mostly spaces, which
# are the same width in both weights) measure about right while lyric
# prefixes (letters, which run wider in bold) are systematically
# understated -- the anchor drifts right as a line goes on.
#
# ARIAL_REGULAR is copied verbatim from the pre-existing table in
# tools/docx_to_barstock.py (_ARIAL_WIDTHS, lines 471-488). ARIAL_BOLD is
# derived from the Arial Bold / Helvetica-Bold AFM metrics (Arial is
# metric-compatible with Helvetica), cross-checked in
# tools/test_arial_metrics.py against the actual macOS Arial Bold.ttf
# Eric measured with in chord-docx's test.py.

ARIAL_REGULAR = {
    " ": 278, "!": 278, '"': 355, "#": 556, "$": 556, "%": 889, "&": 667,
    "'": 191, "(": 333, ")": 333, "*": 389, "+": 584, ",": 278, "-": 333,
    ".": 278, "/": 278, ":": 278, ";": 278, "<": 584, "=": 584, ">": 584,
    "?": 556, "@": 1015, "[": 278, "\\": 278, "]": 278, "^": 469, "_": 556,
    "`": 333, "{": 334, "|": 260, "}": 334, "~": 584,
    "A": 667, "B": 667, "C": 722, "D": 722, "E": 667, "F": 611, "G": 778,
    "H": 722, "I": 278, "J": 500, "K": 667, "L": 556, "M": 833, "N": 722,
    "O": 778, "P": 667, "Q": 778, "R": 722, "S": 667, "T": 611, "U": 722,
    "V": 667, "W": 944, "X": 667, "Y": 667, "Z": 611,
    "a": 556, "b": 556, "c": 500, "d": 556, "e": 556, "f": 278, "g": 556,
    "h": 556, "i": 222, "j": 222, "k": 500, "l": 222, "m": 833, "n": 556,
    "o": 556, "p": 556, "q": 556, "r": 333, "s": 500, "t": 278, "u": 556,
    "v": 500, "w": 722, "x": 500, "y": 500, "z": 500,
    # Typographic punctuation. Word's autocorrect produces these in the corpus
    # (curly quotes in every contraction, en/em dashes, ellipsis; the degree
    # sign shows up in chord text). Missing entries fell through to
    # DEFAULT_WIDTH = 556, which overstates a curly apostrophe by 2.5x and
    # therefore drags every anchor after it. TTF-measured, see
    # test_typographic_widths_match_the_real_font.
    "‘": 222, "’": 222,      # ' '
    "“": 333, "”": 333,      # " "
    "–": 556, "—": 1000,     # – —
    "…": 1000,                    # …
    "°": 400,                     # °
}
for _d in "0123456789":
    ARIAL_REGULAR[_d] = 556

ARIAL_BOLD = {
    " ": 278, "!": 333, '"': 474, "#": 556, "$": 556, "%": 889, "&": 722,
    "'": 238, "(": 333, ")": 333, "*": 389, "+": 584, ",": 278, "-": 333,
    ".": 278, "/": 278, ":": 333, ";": 333, "<": 584, "=": 584, ">": 584,
    "?": 611, "@": 975, "[": 333, "\\": 278, "]": 333, "^": 584, "_": 556,
    "`": 333, "{": 389, "|": 280, "}": 389, "~": 584,
    "A": 722, "B": 722, "C": 722, "D": 722, "E": 667, "F": 611, "G": 778,
    "H": 722, "I": 278, "J": 556, "K": 722, "L": 611, "M": 833, "N": 722,
    "O": 778, "P": 667, "Q": 778, "R": 722, "S": 667, "T": 611, "U": 722,
    "V": 667, "W": 944, "X": 667, "Y": 667, "Z": 611,
    "a": 556, "b": 611, "c": 556, "d": 611, "e": 556, "f": 333, "g": 611,
    "h": 611, "i": 278, "j": 278, "k": 556, "l": 278, "m": 889, "n": 611,
    "o": 611, "p": 611, "q": 611, "r": 389, "s": 556, "t": 333, "u": 611,
    "v": 556, "w": 778, "x": 556, "y": 556, "z": 500,
    # Typographic punctuation -- see the ARIAL_REGULAR block above. The bold
    # quotes are notably wider than the regular ones (278/500 vs 222/333),
    # which is why they are measured per weight rather than shared.
    "‘": 278, "’": 278,      # ' '
    "“": 500, "”": 500,      # " "
    "–": 556, "—": 1000,     # – —
    "…": 1000,                    # …
    "°": 400,                     # °
}
for _d in "0123456789":
    ARIAL_BOLD[_d] = 556

DEFAULT_WIDTH = 556


def text_width(s: str, bold: bool = True) -> int:
    """Advance width of `s` in Arial units (1000 per em)."""
    table = ARIAL_BOLD if bold else ARIAL_REGULAR
    return sum(table.get(ch, DEFAULT_WIDTH) for ch in s)


def unknown_chars(s: str, bold: bool = True):
    """Characters of `s` with no table entry, measured at DEFAULT_WIDTH.

    A table gap is silent: `text_width` falls back to 556 and the anchor it
    produces is simply wrong, with nothing to say so. Counting the fallbacks
    turns the next gap (the curly-quote class, found only by eye) into a number
    the corpus metric reports -- see `unknown_widths` in
    tools/docx_alignment_qa.py's rollup.
    """
    table = ARIAL_BOLD if bold else ARIAL_REGULAR
    return [ch for ch in s if ch not in table]
