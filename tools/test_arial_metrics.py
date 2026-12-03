import os
import pytest
from arial_metrics import (
    ARIAL_BOLD,
    ARIAL_REGULAR,
    DEFAULT_WIDTH,
    text_width,
    unknown_chars,
)

# Word autocorrects straight quotes/dashes into these throughout the corpus.
TYPOGRAPHIC = "‘’“”–—…°"


def test_space_width_identical_in_both_weights():
    assert ARIAL_REGULAR[" "] == ARIAL_BOLD[" "] == 278


def test_bold_letters_are_wider():
    # The systematic-drift mechanism: every lowercase letter is >= regular,
    # and the common ones are strictly wider.
    for ch in "abcdefghijklmnopqrstuvwxyz":
        assert ARIAL_BOLD[ch] >= ARIAL_REGULAR[ch]
    for ch in "lrfbdghmnu":
        assert ARIAL_BOLD[ch] > ARIAL_REGULAR[ch]


def test_text_width_sums_advances():
    assert text_width("  ", bold=True) == 556
    assert text_width("I'm", bold=True) == ARIAL_BOLD["I"] + ARIAL_BOLD["'"] + ARIAL_BOLD["m"]


def test_typographic_punctuation_is_in_both_tables():
    # These were missing and fell through to DEFAULT_WIDTH = 556: a curly
    # apostrophe measured 2.5x its real 222/278, so every anchor after the
    # first contraction on a line drifted right.
    for ch in TYPOGRAPHIC:
        assert ch in ARIAL_REGULAR, ch
        assert ch in ARIAL_BOLD, ch


def test_the_curly_apostrophe_is_not_the_default_width():
    # The specific number that made this a real defect, not a tidy-up: the
    # corpus is contractions ("don't", "I'm", "can't") and Word curls them all.
    assert ARIAL_BOLD["’"] == 278 != DEFAULT_WIDTH
    assert ARIAL_REGULAR["’"] == 222 != DEFAULT_WIDTH


def test_unknown_chars_reports_the_fallbacks():
    assert unknown_chars("don’t") == []
    assert unknown_chars("a☃b☃") == ["☃", "☃"]
    # Weight-specific: the tables are checked independently.
    assert unknown_chars("’", bold=False) == []


ARIAL_BOLD_TTF = "/System/Library/Fonts/Supplemental/Arial Bold.ttf"
ARIAL_REGULAR_TTF = "/System/Library/Fonts/Supplemental/Arial.ttf"


@pytest.mark.skipif(not os.path.exists(ARIAL_BOLD_TTF), reason="macOS font not present")
def test_bold_table_matches_real_font():
    # Cross-check the AFM-derived table against the actual TTF Eric measured
    # with in chord-docx test.py. 1.5% tolerance covers hinting differences.
    PIL = pytest.importorskip("PIL.ImageFont")
    font = PIL.truetype(ARIAL_BOLD_TTF, 1000)
    for s in ["          D", "I'm a traveling man don't t", "Give Back My Heart",
              # The typographic characters in the shapes they actually occur
              # in: a curled contraction, a dash, an ellipsis.
              "I don’t know — really…", "98° in the shade"]:
        real = font.getlength(s)
        assert abs(text_width(s, bold=True) - real) <= real * 0.015


@pytest.mark.skipif(not os.path.exists(ARIAL_BOLD_TTF), reason="macOS font not present")
def test_typographic_chars_match_the_real_bold_font_exactly():
    # Per-character, no tolerance: these were measured off this exact TTF, so
    # any drift is a transcription error, not hinting.
    PIL = pytest.importorskip("PIL.ImageFont")
    font = PIL.truetype(ARIAL_BOLD_TTF, 1000)
    for ch in TYPOGRAPHIC:
        assert ARIAL_BOLD[ch] == font.getlength(ch), ch


@pytest.mark.skipif(not os.path.exists(ARIAL_REGULAR_TTF), reason="macOS font not present")
def test_typographic_chars_match_the_real_regular_font_exactly():
    PIL = pytest.importorskip("PIL.ImageFont")
    font = PIL.truetype(ARIAL_REGULAR_TTF, 1000)
    for ch in TYPOGRAPHIC:
        assert ARIAL_REGULAR[ch] == font.getlength(ch), ch
