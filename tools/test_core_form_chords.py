"""Tests for tools/core_form_chords.py: chord names from the pitches of a form log."""
import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))

from core_form_chords import (  # noqa: E402
    DISPLAY_TO_KIND,
    TABLE_PATH,
    name_chord,
    parse_pitches,
)
from gen_core_form_intervals import EXTRA_QUALITIES, suffixes  # noqa: E402
from ly_to_barstock import QUALITY_TO_DISPLAY  # noqa: E402

GEN = str(TOOLS / 'gen_core_form_intervals.py')
FIXTURES = TOOLS / 'fixtures' / 'core-form'


def chord(tsv_pitches, flags=None):
    if flags is None:
        flags = ' '.join('-' for _ in tsv_pitches.split())
    return name_chord(parse_pitches(tsv_pitches, flags))


def chord_lines(slug):
    """Yield (bar number, moment, (pitches, flags, octavations), chord-text)
    for each chord line."""
    bar = None
    text = None
    for line in (FIXTURES / f'{slug}.form.tsv').read_text().splitlines():
        cols = line.split('\t')
        kind = cols[1]
        if kind == 'bar':
            bar = int(cols[4])
        elif kind == 'chord-text':
            text = cols[4]
        elif kind == 'chord':
            yield bar, cols[2], (cols[5], cols[6], cols[7]), text


def test_e_flat_major_seventh():
    c = chord('0.2.-1/2 0.4.0 0.6.-1/2 1.1.0')
    assert (c['root'], c['kind'], c['text']) == ('Eb', 'major-seventh', 'maj7')
    assert c['pitches'] == ['Eb', 'G', 'Bb', 'D']


def test_minor_seventh_and_dominant():
    assert chord('0.0.0 0.2.-1/2 0.4.0 0.6.-1/2')['text'] == 'm7'
    assert chord('0.6.-1/2 1.1.0 1.3.0 1.5.-1/2')['kind'] == 'dominant'


def test_c_flat_root_follows_the_page():
    # bar 6 of Can't Help Lovin' Dat Man: written cf2:7, printed B7. Eric's
    # chordRootNamer respells the root; the pitches stay as written.
    c = chord('0.0.-1/2 0.2.-1/2 0.4.-1/2 0.6.-1')
    assert (c['root'], c['text']) == ('B', '7')
    assert c['pitches'][0] == 'Cb'


@pytest.mark.parametrize('written, page', [
    ('0.6.1/2 1.1.1 1.3.1', 'C'),           # bs: B sharp
    ('0.2.1/2 0.4.1/2 0.6.1/2', 'F'),       # es: E sharp
    ('0.3.-1/2 0.5.-1/2 1.0.-1/2', 'E'),    # ff: F flat
    ('0.6.-1 1.1.-1/2 1.3.-1/2', 'A'),      # bff: B double flat
    ('0.2.-1 0.4.-1/2 0.6.-1/2', 'D'),      # eff: E double flat
    ('0.4.1 0.6.1 1.1.1', 'A'),             # gss: G double sharp
    ('0.2.-1/2 0.4.0 0.6.-1/2', 'Eb'),      # ef: left alone
])
def test_roots_are_respelled_as_the_page_prints_them(written, page):
    assert chord(written)['root'] == page


def test_keep_weird_accidentals_keeps_b_sharp_e_sharp_c_flat_and_f_flat():
    # Eric's switch skips only that rule; a double accidental is still respelled.
    keep = lambda w: name_chord(parse_pitches(w, ' '.join('-' for _ in w.split())),  # noqa: E731
                                keep_weird_accidentals=True)['root']
    assert keep('0.0.-1/2 0.2.-1/2 0.4.-1/2') == 'Cb'
    assert keep('0.2.1/2 0.4.1/2 0.6.1/2') == 'E#'
    assert keep('0.6.-1 1.1.-1/2 1.3.-1/2') == 'A'


def test_a_bass_is_spelled_as_written():
    # The page prints a bass through LilyPond's own note namer, which does not
    # respell: c/+cf reads C/Cb, af:m/cf reads Abm/Cb (probe of 2026-11-29).
    added = name_chord(parse_pitches('-1.0.-1/2 0.0.0 0.2.0 0.4.0', 'b - - -'))
    assert (added['root'], added['bass']) == ('C', 'Cb')
    inverted = name_chord(parse_pitches('0.0.-1/2 0.2.-1/2 0.5.-1/2', 'i- - -', '-1 -1 0'))
    assert (inverted['root'], inverted['bass'], inverted['text']) == ('Ab', 'Cb', 'm')


def test_c_d_g_is_sus2():
    c = chord('0.0.0 0.1.0 0.4.0')
    assert (c['kind'], c['text'], c['intervalSet']) == ('suspended-second', 'sus2', '0,2,7')


def test_the_table_lists_the_suffixes_it_was_made_from():
    data = json.loads(TABLE_PATH.read_text())
    assert data['suffixes'] == [list(s) for s in suffixes()]


def test_unknown_interval_set_is_not_guessed():
    c = chord('0.0.0 0.1.0 0.2.0')
    assert c['kind'] is None and c['text'] is None and c['intervalSet'] == '0,2,4'


def test_every_display_name_has_a_kind():
    for _suffix, display in QUALITY_TO_DISPLAY + EXTRA_QUALITIES:
        assert display in DISPLAY_TO_KIND


def test_degrees_come_with_the_kind():
    c = chord('0.0.0 0.2.0 0.4.0 0.6.-1/2 1.1.-1/2')  # c:7.9-
    assert (c['kind'], c['text']) == ('dominant', '7b9')
    assert c['degrees'] == [{'value': 9, 'alter': -1, 'type': 'add'}]
    assert 'degrees' not in chord('0.0.0 0.2.0 0.4.0')
    assert 'bass' not in chord('0.0.0 0.2.0 0.4.0')


def test_canthelp_bar_13_is_e_flat_over_b_flat():
    # Written ef2/bf: the B flat is an inversion (flag "i-"), not an added bass.
    _bar, _moment, fields, _text = next(
        line for line in chord_lines('canthelp') if line[0] == 13)
    assert fields[1].split()[0] == 'i-'
    c = name_chord(parse_pitches(*fields))
    assert (c['root'], c['bass'], c['text']) == ('Eb', 'Bb', '')
    assert c['intervalSet'] == '0,4,7'


def test_rhythm_b_flat_seven_over_d():
    # Written bf2:7/d at 9/2. LilyPond moves the F and the A flat down with the
    # D (octavation -1), so the root B flat is the highest note of the log line;
    # as written it is the lowest.
    _bar, _moment, fields, text = next(
        line for line in chord_lines('rhythm') if line[1] == '9/2')
    assert text == 'Baccidentals.flat7/D'
    assert fields[2] == '-1 -1 -1 0'
    c = name_chord(parse_pitches(*fields))
    assert (c['root'], c['bass'], c['text']) == ('Bb', 'D', '7')


def test_added_bass_is_left_out_of_the_interval_set():
    # canthelp 16/1: written f:m7/+bf, the B flat carries the flag "b".
    _bar, _moment, fields, _text = next(
        line for line in chord_lines('canthelp') if line[1] == '16/1')
    c = name_chord(parse_pitches(*fields))
    assert (c['root'], c['bass'], c['text'], c['intervalSet']) == ('F', 'Bb', 'm7', '0,3,7,10')


def test_rhythm_b_flat_six_over_f():
    # Written bf:6/f at 6/1. g:m7/f logs the same pitches and flags; only the
    # octavations (the F and the G moved, the B flat did not) tell them apart.
    _bar, _moment, fields, text = next(
        line for line in chord_lines('rhythm') if line[1] == '6/1')
    assert text == 'Baccidentals.flat6/F'
    c = name_chord(parse_pitches(*fields))
    assert (c['root'], c['bass'], c['text']) == ('Bb', 'F', '6')


def test_manilove_g_half_diminished_over_f():
    # Printed GMI7(5)/F at 26/1 (the flat of the fifth is lost in the flattened
    # text): G B flat D flat F over F, not B flat minor six.
    _bar, _moment, fields, text = next(
        line for line in chord_lines('manilove') if line[1] == '26/1')
    assert text == 'GMI7(5)/F'
    c = name_chord(parse_pitches(*fields))
    assert (c['root'], c['bass'], c['kind'], c['text']) == ('G', 'F', 'half-diminished', 'm7b5')


def test_parse_pitches_reads_octavations():
    p = parse_pitches('-1.6.-1/2 0.2.-1/2 0.4.0', 'i- - -', '-1 0 0')
    assert [n.octavation for n in p] == [-1, 0, 0]
    assert [n.octavation for n in parse_pitches('0.0.0 0.2.0', '- -')] == [0, 0]
    with pytest.raises(ValueError):
        parse_pitches('0.0.0 0.2.0', '- -', '0')


@pytest.mark.skipif(shutil.which('lilypond') is None, reason='needs LilyPond')
def test_the_checked_in_table_is_what_the_generator_writes():
    assert subprocess.run([sys.executable, GEN, '--check']).returncode == 0
