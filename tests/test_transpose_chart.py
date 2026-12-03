"""Tests for transpose_chart.py — Python-side BarStock chord transposition."""

import pytest
from transpose_chart import (
    transpose_chord, transpose_content, lily_to_display, display_to_lily,
    normalize_lily_key, normalize_concert_key,
)


# ---------------------------------------------------------------------------
# lily_to_display — LilyPond key names to chart display format
# ---------------------------------------------------------------------------

class TestLilyToDisplay:
    def test_simple_key(self):
        assert lily_to_display('c') == 'C'

    def test_flat_key(self):
        assert lily_to_display('ef') == 'Eb'
        assert lily_to_display('bf') == 'Bb'
        assert lily_to_display('af') == 'Ab'

    def test_sharp_key(self):
        assert lily_to_display('fs') == 'F#'
        assert lily_to_display('cs') == 'C#'

    def test_uppercase_input(self):
        assert lily_to_display('EF') == 'Eb'

    def test_unknown_returns_as_is(self):
        assert lily_to_display('xyz') == 'xyz'

    def test_minor_keys(self):
        assert lily_to_display('cm') == 'Cm'
        assert lily_to_display('efm') == 'Ebm'
        assert lily_to_display('am') == 'Am'


# ---------------------------------------------------------------------------
# display_to_lily — chart display format to LilyPond key names
# ---------------------------------------------------------------------------

class TestDisplayToLily:
    def test_display_flats(self):
        assert display_to_lily('Eb') == 'ef'
        assert display_to_lily('Bb') == 'bf'
        assert display_to_lily('Ab') == 'af'
        assert display_to_lily('Db') == 'df'
        assert display_to_lily('Gb') == 'gf'

    def test_display_sharps(self):
        assert display_to_lily('C#') == 'cs'
        assert display_to_lily('F#') == 'fs'
        assert display_to_lily('G#') == 'gs'

    def test_simple_keys(self):
        assert display_to_lily('C') == 'c'
        assert display_to_lily('D') == 'd'
        assert display_to_lily('G') == 'g'

    def test_already_lilypond(self):
        assert display_to_lily('ef') == 'ef'
        assert display_to_lily('bf') == 'bf'
        assert display_to_lily('cs') == 'cs'
        assert display_to_lily('c') == 'c'

    def test_lowercased_display(self):
        """Lowercased display format like 'eb' should normalize to LilyPond 'ef'."""
        assert display_to_lily('eb') == 'ef'
        assert display_to_lily('bb') == 'bf'
        assert display_to_lily('ab') == 'af'

    def test_minor_suffix_stripped(self):
        assert display_to_lily('Ebm') == 'ef'
        assert display_to_lily('Am') == 'a'

    def test_word_suffixes_stripped(self):
        """'A minor', 'Bb major', etc. from chart Key: headers."""
        assert display_to_lily('A minor') == 'a'
        assert display_to_lily('A Minor') == 'a'
        assert display_to_lily('Bb major') == 'bf'
        assert display_to_lily('Eb min') == 'ef'
        assert display_to_lily('C maj') == 'c'

    def test_round_trip_all_keys(self):
        """Every LilyPond key should survive lily_to_display -> display_to_lily."""
        for lily_key in ['c', 'cs', 'd', 'ef', 'e', 'f', 'fs', 'g', 'af', 'a', 'bf', 'b']:
            display = lily_to_display(lily_key)
            back = display_to_lily(display)
            assert back == lily_key, f'{lily_key} -> {display} -> {back}'


# ---------------------------------------------------------------------------
# normalize_lily_key — mode-preserving normalization for stored key names (#264)
# ---------------------------------------------------------------------------

class TestNormalizeLilyKey:
    def test_lily_minor_preserved(self):
        assert normalize_lily_key('cm') == 'cm'
        assert normalize_lily_key('efm') == 'efm'
        assert normalize_lily_key('bfm') == 'bfm'

    def test_display_minor_normalized(self):
        assert normalize_lily_key('Ebm') == 'efm'
        assert normalize_lily_key('Am') == 'am'

    def test_word_forms_preserve_mode(self):
        assert normalize_lily_key('F min') == 'fm'
        assert normalize_lily_key('A minor') == 'am'
        assert normalize_lily_key('Bb major') == 'bf'
        assert normalize_lily_key('C maj') == 'c'

    def test_major_passthrough(self):
        assert normalize_lily_key('c') == 'c'
        assert normalize_lily_key('Eb') == 'ef'
        assert normalize_lily_key('ef') == 'ef'

    # #240 phase 1 — the tolerance added for canonicalization
    def test_padded_values(self):
        assert normalize_lily_key('  Eb  ') == 'ef'
        assert normalize_lily_key('  Ebm  ') == 'efm'

    def test_unicode_accidentals(self):
        assert normalize_lily_key('E♭') == 'ef'
        assert normalize_lily_key('F♯m') == 'fsm'
        assert normalize_lily_key('B♭ minor') == 'bfm'

    def test_lowercased_display_flat(self):
        assert normalize_lily_key('bb') == 'bf'
        assert normalize_lily_key('eb') == 'ef'

    def test_unknown_root_keeps_mode_and_lowercases(self):
        assert normalize_lily_key('H') == 'h'
        assert normalize_lily_key('Hm') == 'hm'

    def test_empty(self):
        assert normalize_lily_key('') == ''


# ---------------------------------------------------------------------------
# normalize_concert_key — the mode-free API parameter form (#240)
# ---------------------------------------------------------------------------

class TestNormalizeConcertKey:
    def test_drops_the_mode(self):
        assert normalize_concert_key('efm') == 'ef'
        assert normalize_concert_key('Ebm') == 'ef'
        assert normalize_concert_key('Eb minor') == 'ef'
        assert normalize_concert_key('am') == 'a'

    def test_major_unchanged(self):
        assert normalize_concert_key('ef') == 'ef'
        assert normalize_concert_key('Eb') == 'ef'
        assert normalize_concert_key('Bb major') == 'bf'

    def test_single_letter_key_survives(self):
        # 'b' is B natural, not a mode marker
        assert normalize_concert_key('b') == 'b'
        assert normalize_concert_key('B') == 'b'


# ---------------------------------------------------------------------------
# transpose_chord — individual chord transposition
# ---------------------------------------------------------------------------

class TestTransposeChord:
    def test_simple_up_two_semitones(self):
        assert transpose_chord('C', 'C', 'D') == 'D'

    def test_flat_key(self):
        # C -> Eb is +3 semitones; Eb prefers flats
        assert transpose_chord('Cmaj7', 'C', 'Eb') == 'Ebmaj7'

    def test_sharp_key(self):
        # F in key C -> key A: +9 semitones, F(5)+9=14%12=2 -> D
        assert transpose_chord('F', 'C', 'A') == 'D'

    def test_bass_note(self):
        assert transpose_chord('C/E', 'C', 'G') == 'G/B'

    def test_percent_unchanged(self):
        assert transpose_chord('%', 'C', 'D') == '%'

    def test_dash_unchanged(self):
        assert transpose_chord('-', 'C', 'D') == '-'

    def test_empty_unchanged(self):
        assert transpose_chord('', 'C', 'D') == ''

    def test_same_key_unchanged(self):
        assert transpose_chord('Am7', 'C', 'C') == 'Am7'

    def test_flat_root(self):
        # Bb7 from F to G: +2 semitones; Bb(10)+2=0 -> C
        assert transpose_chord('Bb7', 'F', 'G') == 'C7'

    def test_sharp_root(self):
        # F#m from G to A: +2 semitones; F#(6)+2=8 -> G# (A prefers sharps)
        assert transpose_chord('F#m', 'G', 'A') == 'G#m'

    def test_minor_key(self):
        # E7 from Am to Dm: +5 semitones; E(4)+5=9 -> A (Dm prefers flats)
        assert transpose_chord('E7', 'Am', 'Dm') == 'A7'

    def test_bass_accidental(self):
        # Dm7/Bb from F to G: +2; D->E, Bb->C
        assert transpose_chord('Dm7/Bb', 'F', 'G') == 'Em7/C'


# ---------------------------------------------------------------------------
# transpose_content — full chart text transposition
# ---------------------------------------------------------------------------

class TestTransposeContent:
    def test_transposes_chords_and_key_header(self):
        content = (
            "Title: Test\n"
            "Key: C\n"
            "Tempo: 120\n"
            "Time: 4/4\n"
            "\n"
            "[Verse]\n"
            "| C | Am | F | G |\n"
            "^Some lyrics ^here"
        )
        result = transpose_content(content, 'C', 'D')
        assert 'Key: D' in result
        assert '| D | Bm | G | A |' in result
        assert '^Some lyrics ^here' in result

    def test_slash_chords(self):
        content = "Key: G\n[1]\n| Cmaj7/E | Am7/G |"
        result = transpose_content(content, 'G', 'A')
        assert 'Key: A' in result
        assert 'Dmaj7/F#' in result
        assert 'Bm7/A' in result

    def test_multiple_chords_per_cell(self):
        content = "Key: C\n[1]\n| E9 E7b9 | Ab |"
        result = transpose_content(content, 'C', 'D')
        assert 'F#9' in result
        assert 'F#7b9' in result

    def test_percent_repeats_unchanged(self):
        content = "Key: C\n[1]\n| C | % | F | % |"
        result = transpose_content(content, 'C', 'Eb')
        assert '| Eb | % | Ab | % |' in result

    def test_lyrics_lines_unchanged(self):
        content = "Key: C\n[Verse]\n| C | G |\n^Hello world"
        result = transpose_content(content, 'C', 'F')
        assert '^Hello world' in result

    def test_non_bar_lines_pass_through(self):
        content = "Title: My Song\nAuthor: Me\nKey: C\n[Intro]\n| C | G |"
        result = transpose_content(content, 'C', 'G')
        assert 'Title: My Song' in result
        assert 'Author: Me' in result

    def test_same_key_is_noop(self):
        content = "Key: Eb\n[1]\n| Eb | Ab | Bb7 |"
        result = transpose_content(content, 'Eb', 'Eb')
        assert result == content
