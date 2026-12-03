"""Chord names for the form file, from the pitches LilyPond records.

A `chord` line of a core-form log (`lilypond/core-form.ily`) carries the notes
of one chord as `octave.notename.alteration` triples, one flag per note and one
octavation per note. `parse_pitches` reads those fields; the root is the lowest
pitch as written (octave minus octavation) of the notes that are not an added
bass. `name_chord` names the chord through
`core_form_intervals.json`, a table from interval set to BarStock display name
that `gen_core_form_intervals.py` generates from `QUALITY_TO_DISPLAY`.

Spelling follows the page. The root is respelled as Eric's chordRootNamer
prints it (`page_root`: C flat reads B). The bass is printed by LilyPond's own
note namer, which does not respell, so it stays as written (C/Cb), and so do
`pitches`.

An interval set the table does not hold is not guessed: `kind` and `text` are
None.
"""

import json
import sys
from fractions import Fraction
from pathlib import Path
from typing import NamedTuple

TOOLS = Path(__file__).resolve().parent
if str(TOOLS) not in sys.path:
    sys.path.insert(0, str(TOOLS))

from ly_to_barstock import PITCH_TO_DISPLAY  # noqa: E402

TABLE_PATH = TOOLS / 'core_form_intervals.json'

STEP_NAMES = 'cdefgab'
STEP_SEMITONES = (0, 2, 4, 5, 7, 9, 11)
FLAGS = {'-': (False, False), 'b': (True, False), 'i-': (False, True), 'ib': (True, True)}


class Pitch(NamedTuple):
    octave: int        # as logged, after any inversion move
    step: int          # 0 to 6, C to B
    alter: Fraction    # in whole tones, as LilyPond writes it: -1/2 is a flat
    bass: bool         # an added bass (`/+x`), not a chord tone
    inversion: bool    # a chord tone moved to the bottom (`/x`)
    octavation: int = 0  # octaves LilyPond moved the note by; written = octave - octavation


def _add(value, alter=0, type_='add'):
    return {'value': value, 'alter': alter, 'type': type_}


# BarStock display name -> (MusicXML 4.0 kind-value, degrees).
DISPLAY_TO_KIND = {
    '': ('major', []),
    'm': ('minor', []),
    '7': ('dominant', []),
    'maj7': ('major-seventh', []),
    'm7': ('minor-seventh', []),
    '6': ('major-sixth', []),
    'm6': ('minor-sixth', []),
    'dim': ('diminished', []),
    'dim7': ('diminished-seventh', []),
    'm7b5': ('half-diminished', []),
    'aug': ('augmented', []),
    'mM7': ('major-minor', []),
    '9': ('dominant-ninth', []),
    'maj9': ('major-ninth', []),
    'm9': ('minor-ninth', []),
    '11': ('dominant-11th', []),
    'maj11': ('major-11th', []),
    'm11': ('minor-11th', []),
    '13': ('dominant-13th', []),
    'maj13': ('major-13th', []),
    'm13': ('minor-13th', []),
    'sus4': ('suspended-fourth', []),
    'sus2': ('suspended-second', []),
    # The nearest plain kind plus degrees. A degree the kind already holds is
    # an `alter`; one it does not hold is an `add`.
    'maj13#11': ('major-13th', [_add(11, 1, 'alter')]),
    'maj9#11': ('major-ninth', [_add(11, 1)]),
    'maj7#11': ('major-seventh', [_add(11, 1)]),
    'maj7b5': ('major-seventh', [_add(5, -1, 'alter')]),
    '13#11': ('dominant-13th', [_add(11, 1, 'alter')]),
    '13b9': ('dominant-13th', [_add(9, -1, 'alter')]),
    '9#11': ('dominant-ninth', [_add(11, 1)]),
    '7#9#5': ('dominant', [_add(9, 1), _add(5, 1, 'alter')]),
    '7#9b5': ('dominant', [_add(9, 1), _add(5, -1, 'alter')]),
    '7b9#5': ('dominant', [_add(9, -1), _add(5, 1, 'alter')]),
    '7b9b5': ('dominant', [_add(9, -1), _add(5, -1, 'alter')]),
    '7alt': ('dominant', [_add(9, -1), _add(5, -1, 'alter')]),
    '7#9': ('dominant', [_add(9, 1)]),
    '7b9': ('dominant', [_add(9, -1)]),
    '7b13': ('dominant', [_add(13, -1)]),
    '7#5': ('dominant', [_add(5, 1, 'alter')]),
    '7b5': ('dominant', [_add(5, -1, 'alter')]),
    '7#11': ('dominant', [_add(11, 1)]),
    '9#5': ('dominant-ninth', [_add(5, 1, 'alter')]),
    '9b5': ('dominant-ninth', [_add(5, -1, 'alter')]),
    'add9': ('major', [_add(9)]),
    '9sus4': ('suspended-fourth', [_add(7, -1), _add(9)]),
    'm7#5': ('minor-seventh', [_add(5, 1, 'alter')]),
    '7sus4': ('suspended-fourth', [_add(7, -1)]),
    '7sus2': ('suspended-second', [_add(7, -1)]),
    '13sus4': ('suspended-fourth', [_add(7, -1), _add(9), _add(13)]),
    'm6/9': ('minor-sixth', [_add(9)]),
    '6/9': ('major-sixth', [_add(9)]),
    'm#5': ('minor', [_add(5, 1, 'alter')]),
    # gen_core_form_intervals.EXTRA_QUALITIES
    '5': ('power', []),
    'maj7#5': ('major-seventh', [_add(5, 1, 'alter')]),
    'mM9': ('major-minor', [_add(9)]),
    'm11b5': ('half-diminished', [_add(11)]),
    '13b9b5': ('dominant-13th', [_add(9, -1, 'alter'), _add(5, -1, 'alter')]),
}


def parse_pitches(pitches_field, flags_field, octavations_field=None):
    """Read the pitches, flags and octavations fields of a `chord` line, in log
    order. With no octavations field every octavation is 0."""
    triples = pitches_field.split()
    flags = flags_field.split()
    octavations = (['0'] * len(triples) if octavations_field is None
                   else octavations_field.split())
    if not len(triples) == len(flags) == len(octavations):
        raise ValueError(f'{len(triples)} pitches, {len(flags)} flags, '
                         f'{len(octavations)} octavations: {pitches_field!r} / '
                         f'{flags_field!r} / {octavations_field!r}')
    out = []
    for triple, flag, octavation in zip(triples, flags, octavations):
        if flag not in FLAGS:
            raise ValueError(f'unknown chord flag {flag!r}')
        octave, step, alter = triple.split('.')
        bass, inversion = FLAGS[flag]
        out.append(Pitch(int(octave), int(step), Fraction(alter), bass, inversion,
                         int(octavation)))
    return out


def _semitone(p):
    semis = 2 * p.alter
    if semis.denominator != 1:
        raise ValueError(f'quarter-tone alteration {p.alter} is not supported')
    return STEP_SEMITONES[p.step] + int(semis)


def _written_height(p):
    """How high the note was as written, before LilyPond moved it."""
    return ((p.octave - p.octavation) * 7 + p.step, p.alter)


def spell(p):
    """`Eb`, `F#`, `Bbb`: the note name as written."""
    semis = 2 * p.alter
    if semis.denominator != 1:
        raise ValueError(f'quarter-tone alteration {p.alter} is not supported')
    n = int(semis)
    letter = STEP_NAMES[p.step]
    if abs(n) == 1:
        return PITCH_TO_DISPLAY[letter + ('s' if n > 0 else 'f')]
    return letter.upper() + ('#' * n if n > 0 else 'b' * -n)


def page_root(p, keep_weird_accidentals=False):
    """The root as Eric's page prints it: `no-double-accidental-pitch` in
    `Include/utilities.ily`, which his `chordRootNamer` calls, ported as it is.

    A double accidental moves one letter and loses a whole tone; then, unless the
    Core sets `keepWeirdAccidentals`, B sharp and E sharp move up a letter and C
    flat and F flat down one, losing a semitone. As in the Scheme, F double
    flat and C double flat come out E and B, and B and E double sharp C and F."""
    a = int(4 * p.alter)  # quarter tones, as the Scheme counts them
    n = p.step
    if a > 2:
        a, n = a - 4, n + 1
    elif a < -2:
        a, n = a + 4, n - 1
    if not keep_weird_accidentals:
        if a > 1 and n in (6, 2):
            a, n = a - 2, n + 1
        elif a < -1 and n in (0, 3):
            a, n = a + 2, n - 1
    return p._replace(step=n % 7, alter=Fraction(a, 4))


def _tones(pitches):
    return [p for p in pitches if not p.bass]


def root_of(pitches):
    """The lowest note as written among the notes that are not an added bass."""
    return min(_tones(pitches), key=_written_height)


def interval_key(pitches):
    """Sorted semitone offsets from the root, mod 12, of every note that is not
    an added bass: `"0,4,7,11"`."""
    r = _semitone(root_of(pitches))
    return ','.join(str(s) for s in sorted({(_semitone(p) - r) % 12
                                            for p in _tones(pitches)}))


_TABLE = None


def load_table():
    """The generated table: interval set -> BarStock display name."""
    global _TABLE
    if _TABLE is None:
        _TABLE = json.loads(TABLE_PATH.read_text())['table']
    return _TABLE


def name_chord(pitches, keep_weird_accidentals=False):
    """Name one chord. See the module docstring for the keys. `bass` is the
    inverted note when there is one, else the added bass."""
    table = load_table()
    root = root_of(pitches)
    key = interval_key(pitches)
    display = table.get(key)
    kind, degrees = DISPLAY_TO_KIND[display] if display is not None else (None, [])
    out = {'root': spell(page_root(root, keep_weird_accidentals)), 'kind': kind, 'text': display}
    if degrees:
        out['degrees'] = [dict(d) for d in degrees]
    inv = next((p for p in _tones(pitches) if p.inversion), None)
    bass = inv if inv is not None else next((p for p in pitches if p.bass), None)
    if bass is not None:
        out['bass'] = spell(bass)
    out['pitches'] = [spell(p) for p in pitches]
    out['intervalSet'] = key
    return out
