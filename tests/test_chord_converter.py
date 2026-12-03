"""Tests for chord_converter.py"""

import pytest
from chord_converter import (
    QUALITY_MAP,
    parse_root,
    parse_quality,
    convert_chord,
    infer_duration,
    parse_time_sig,
    convert_bar,
    convert_bars_line,
)


class TestParseRoot:
    def test_natural_notes(self):
        assert parse_root('C') == ('c', '')
        assert parse_root('D') == ('d', '')
        assert parse_root('G') == ('g', '')

    def test_flats(self):
        assert parse_root('Bb') == ('bf', '')
        assert parse_root('Eb') == ('ef', '')
        assert parse_root('Db') == ('df', '')
        assert parse_root('Ab') == ('af', '')
        assert parse_root('Gb') == ('gf', '')

    def test_sharps(self):
        assert parse_root('F#') == ('fs', '')
        assert parse_root('C#') == ('cs', '')
        assert parse_root('G#') == ('gs', '')

    def test_remainder(self):
        assert parse_root('Bbm7') == ('bf', 'm7')
        assert parse_root('F#m7b5') == ('fs', 'm7b5')
        assert parse_root('Cmaj7') == ('c', 'maj7')

    def test_invalid(self):
        assert parse_root('') == (None, '')
        assert parse_root('x') == (None, 'x')


class TestParseQuality:
    def test_major(self):
        assert parse_quality('') == ''

    def test_minor(self):
        assert parse_quality('m') == ':m'
        assert parse_quality('min') == ':m'
        assert parse_quality('-') == ':m'

    def test_seventh(self):
        assert parse_quality('7') == ':7'
        assert parse_quality('maj7') == ':maj7'
        assert parse_quality('m7') == ':m7'
        assert parse_quality('dim7') == ':dim7'

    def test_diminished(self):
        assert parse_quality('dim') == ':dim'
        assert parse_quality('o') == ':dim'

    def test_augmented(self):
        assert parse_quality('aug') == ':aug'
        assert parse_quality('+') == ':aug'

    def test_half_diminished(self):
        assert parse_quality('m7b5') == ':m7.5-'

    def test_suspended(self):
        assert parse_quality('sus4') == ':sus4'
        assert parse_quality('sus2') == ':sus2'
        assert parse_quality('sus') == ':sus4'

    def test_altered(self):
        assert parse_quality('7#9') == ':7.9+'
        assert parse_quality('7b9') == ':7.9-'
        assert parse_quality('7#5') == ':7.5+'
        assert parse_quality('7b5') == ':7.5-'
        assert parse_quality('7alt') == ':7.5-.9-'

    def test_ninths(self):
        assert parse_quality('9') == ':9'
        assert parse_quality('maj9') == ':maj9'
        assert parse_quality('m9') == ':m9'
        assert parse_quality('add9') == ':5.9'

    def test_elevenths(self):
        assert parse_quality('11') == ':11'
        assert parse_quality('maj11') == ':maj11'

    def test_thirteenths(self):
        assert parse_quality('13') == ':13'
        assert parse_quality('13b9') == ':13.9-'

    def test_sixths(self):
        assert parse_quality('6') == ':6'
        assert parse_quality('m6') == ':m6'
        assert parse_quality('6/9') == ':6.9'
        assert parse_quality('69') == ':6.9'

    def test_complex(self):
        assert parse_quality('7#9#5') == ':7.9+.5+'
        assert parse_quality('7b9b5') == ':7.9-.5-'
        assert parse_quality('maj13#11') == ':maj13.11+'
        assert parse_quality('9#11') == ':9.11+'

    def test_minor_major_seventh(self):
        assert parse_quality('mmaj7') == ':m7+'
        assert parse_quality('mM7') == ':m7+'


class TestConvertChord:
    def test_major(self):
        assert convert_chord('C') == 'c'
        assert convert_chord('Bb') == 'bf'
        assert convert_chord('F#') == 'fs'

    def test_minor(self):
        assert convert_chord('Am') == 'a:m'
        assert convert_chord('Ebm') == 'ef:m'

    def test_seventh(self):
        assert convert_chord('G7') == 'g:7'
        assert convert_chord('Bbmaj7') == 'bf:maj7'
        assert convert_chord('Dm7') == 'd:m7'

    def test_half_diminished(self):
        assert convert_chord('Bm7b5') == 'b:m7.5-'
        assert convert_chord('F#m7b5') == 'fs:m7.5-'

    def test_slash_chords(self):
        assert convert_chord('C/E') == 'c/e'
        assert convert_chord('Dm7/A') == 'd:m7/a'
        assert convert_chord('Bb/F') == 'bf/f'
        assert convert_chord('G7/B') == 'g:7/b'
        assert convert_chord('Am/G') == 'a:m/g'

    def test_augmented(self):
        assert convert_chord('C+') == 'c:aug'
        assert convert_chord('Caug') == 'c:aug'

    def test_diminished(self):
        assert convert_chord('Cdim') == 'c:dim'
        assert convert_chord('Bdim7') == 'b:dim7'

    def test_suspended(self):
        assert convert_chord('Csus4') == 'c:sus4'
        assert convert_chord('Dsus2') == 'd:sus2'
        assert convert_chord('Gsus') == 'g:sus4'

    def test_whitespace(self):
        assert convert_chord('  Bb7  ') == 'bf:7'

    def test_empty(self):
        assert convert_chord('') == ''


class TestInferDuration:
    def test_one_chord_in_4_4(self):
        assert infer_duration(4, 1) == '1'

    def test_two_chords_in_4_4(self):
        assert infer_duration(4, 2) == '2'

    def test_four_chords_in_4_4(self):
        assert infer_duration(4, 4) == '4'

    def test_one_chord_in_3_4(self):
        assert infer_duration(3, 1) == '2.'

    def test_three_chords_in_3_4(self):
        assert infer_duration(3, 3) == '4'

    def test_one_chord_in_6_8(self):
        # 6/8 = 6 eighth notes = treated as 6 beats if denominator is 8
        assert infer_duration(6, 1) == '1.'

    def test_zero_chords(self):
        assert infer_duration(4, 0) == '1'


class TestParseTimeSig:
    def test_common_time(self):
        assert parse_time_sig('4/4') == (4, 4)

    def test_waltz(self):
        assert parse_time_sig('3/4') == (3, 4)

    def test_six_eight(self):
        assert parse_time_sig('6/8') == (6, 8)

    def test_invalid(self):
        assert parse_time_sig('bad') == (4, 4)

    def test_whitespace(self):
        assert parse_time_sig(' 3/4 ') == (3, 4)


class TestConvertBar:
    def test_single_chord(self):
        result = convert_bar(['Bb7'], 4)
        assert result == ['bf1:7']

    def test_two_chords(self):
        result = convert_bar(['C', 'Am'], 4)
        assert result == ['c2', 'a2:m']

    def test_four_chords(self):
        result = convert_bar(['C', 'Am', 'F', 'G'], 4)
        assert result == ['c4', 'a4:m', 'f4', 'g4']

    def test_repeat_marker(self):
        result = convert_bar(['%'], 4)
        assert result == [None]

    def test_empty(self):
        result = convert_bar([], 4)
        assert result == []


class TestConvertBarsLine:
    def test_simple_bars(self):
        ly, last = convert_bars_line('| Bb7 | Eb7 | Bb7 | Bb7 |', 4)
        assert ly == 'bf1:7 | ef1:7 | bf1:7 | bf1:7'
        assert last == 'bf1:7'

    def test_repeat(self):
        ly, last = convert_bars_line('| C | Am | F | % |', 4, None)
        assert 'f1' in ly
        # The % should be replaced with the previous chord (f1)
        parts = ly.split(' | ')
        assert parts[-1] == 'f1'

    def test_repeat_with_prev(self):
        ly, last = convert_bars_line('| % |', 4, 'g1:7')
        assert 'g1:7' in ly

    def test_two_chords_per_bar(self):
        ly, _ = convert_bars_line('| C Am | F G |', 4)
        assert 'c2' in ly
        assert 'a2:m' in ly

    def test_tracks_last_chord(self):
        _, last = convert_bars_line('| C | Dm | G7 |', 4)
        assert last == 'g1:7'


class TestFullConversion:
    """Integration tests for realistic chord charts."""

    def test_blues_in_bb(self):
        line = '| Bb7 | Eb7 | Bb7 | Bb7 |'
        ly, _ = convert_bars_line(line, 4)
        assert 'bf1:7' in ly
        assert 'ef1:7' in ly

    def test_ii_v_i(self):
        line = '| Dm7 | G7 | Cmaj7 | % |'
        ly, _ = convert_bars_line(line, 4)
        assert 'd1:m7' in ly
        assert 'g1:7' in ly
        assert 'c1:maj7' in ly
        # % should repeat Cmaj7
        parts = ly.split(' | ')
        assert parts[-1] == 'c1:maj7'

    def test_waltz_time(self):
        line = '| C | Am | Dm G7 |'
        ly, _ = convert_bars_line(line, 3)
        # Single chord in 3/4 = dotted half
        assert 'c2.' in ly
        assert 'a2.:m' in ly
        # Two chords in 3/4: 3/2 = dotted quarter
        assert 'd4.:m' in ly
        assert 'g4.:7' in ly


class TestQualityLookupDegradation:
    """The property that makes it safe to leave the dormant table in the live tree.

    QUALITY_MAP is an ORDERED PREFIX table, and the shape of #282's bug was that
    a missing entry does not raise — it degrades silently into the first shorter
    entry that prefix-matches. In `tools/ly_to_barstock.py` that turned `:maj`
    (LilyPond for a major SEVENTH) into `:m` and rendered a MINOR chord: 828
    wrong chords across 216 songs, discovered only because someone read a chart.

    This file's table converts the other direction and carries the same shape.
    It is currently reachable only from attic/chart_to_lilypond_render.py, so it
    cannot mislead anyone today — but the moment that renderer is revived, or a
    new caller imports `convert_chord`, the hazard is live again. These tests pin
    the two properties that keep the degradation bounded, so a reviver inherits a
    guarantee instead of a landmine.
    """

    def test_exact_match_wins_over_a_shorter_prefix(self):
        # The #282 fix, stated as a property: every entry in the table must
        # resolve to ITSELF, never to a shorter entry that happens to prefix it.
        for pattern, expected in QUALITY_MAP:
            assert parse_quality(pattern) == expected, (
                f"{pattern!r} did not round-trip — it degraded to a prefix match"
            )

    def test_no_pattern_is_shadowed_by_a_shorter_prefix_ahead_of_it(self):
        # The invariant that actually governs the fallback. The table's own
        # comment claims it is "sorted longest first" — it is NOT (lengths run
        # 8,7,5,4,4,5,...), and a strict length sort is not what matters anyway.
        # What matters is that no entry is preceded by a shorter entry that
        # prefixes it, because the fallback scans in order and takes the first
        # prefix hit.
        #
        # There is exactly ONE violation today and it is inert: 'm' precedes
        # 'min', and both map to ':m', so nothing can be misread through it.
        # Pinned as a known exception rather than reordered — this table is
        # dormant (attic-only, see the module header) and shuffling a live-tree
        # lookup table during the pre-camp freeze buys nothing. A NEW violation
        # is a different matter, and this test is what catches it.
        known_inert = {("m", "min")}
        patterns = [p for p, _ in QUALITY_MAP]
        qualities = dict(QUALITY_MAP)
        shadowed = []
        for i, short in enumerate(patterns):
            if not short:
                continue
            for long in patterns[i + 1:]:
                if long != short and long.startswith(short):
                    if (short, long) in known_inert and qualities[short] == qualities[long]:
                        continue
                    shadowed.append((short, long))
        assert shadowed == [], (
            f"a shorter pattern precedes one it prefixes, so the fallback can never "
            f"reach the longer entry: {shadowed}"
        )

    def test_unknown_quality_degrades_rather_than_raising(self):
        # Documenting the behaviour rather than endorsing it: an unrecognised
        # suffix silently becomes its longest known prefix, and a wholly unknown
        # one becomes a bare triad. A reviver needs to know this is what happens.
        assert parse_quality('7zzz') == parse_quality('7')
        assert parse_quality('zzz') == ''
