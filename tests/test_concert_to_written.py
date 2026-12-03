"""
Tests for app.concert_to_written — concert key → written key conversion
honoring flat-vs-sharp spelling preference.

Regression for #33: Body and Soul (catalog default 'df'/Db) was rendering as
C# major / D# minor in the LilyPond output because concert_to_written was
returning 'cs' (the sharp enharmonic stored in KEYS_CHROMATIC) for Db inputs.
"""

import pytest

from app import concert_to_written


@pytest.mark.parametrize("concert,transposition,expected", [
    # The bug: flat-spelled inputs that land on a sharp slot in KEYS_CHROMATIC
    # ('cs' or 'fs') must map back to flat for output.
    ("df", "C", "df"),    # Db Piano — was 'cs'
    ("gf", "C", "gf"),    # Gb Piano — was 'fs'
    ("df", "Bb", "ef"),   # Db Piano transposed for Bb instrument
    ("df", "Eb", "bf"),   # Db Piano transposed for Eb instrument
    ("gf", "Bb", "af"),   # Gb Piano transposed for Bb instrument

    # Sharp-spelled inputs preserve sharp spelling (user picked them deliberately).
    ("fs", "C", "fs"),
    ("cs", "C", "cs"),

    # Already-flat or natural inputs unchanged.
    ("ef", "C", "ef"),
    ("af", "C", "af"),
    ("bf", "C", "bf"),
    ("c", "C", "c"),
    ("g", "C", "g"),

    # Pre-existing case from the docstring example.
    ("ef", "Bb", "f"),
])
def test_concert_to_written(concert, transposition, expected):
    assert concert_to_written(concert, transposition) == expected
