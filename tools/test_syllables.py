"""Tests for the orthographic syllabifier behind chord-anchor snapping (#304).

Eric, #304: "Can we put the chords on syllable boundaries? That makes more
sense than random letters." These pin the boundaries the converter snaps to.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from syllables import syllable_starts, snap_to_syllable_start  # noqa: E402


class TestMonosyllables:
    """The dominant corpus case: a caret one character into a short word."""

    def test_a_one_syllable_word_has_one_start(self):
        for word in ("else", "now", "to", "do", "you", "run", "look", "time"):
            assert syllable_starts(word) == [0], word

    def test_silent_final_e_does_not_open_a_syllable(self):
        # "time" is one syllable, not "ti-me".
        assert syllable_starts("time") == [0]
        assert syllable_starts("wide") == [0]


class TestPolysyllables:
    def test_single_consonant_between_vowels_opens_the_syllable(self):
        assert syllable_starts("again") == [0, 1]      # a-gain
        assert syllable_starts("away") == [0, 1]       # a-way
        assert syllable_starts("about") == [0, 1]      # a-bout
        assert syllable_starts("prison") == [0, 3]     # pri-son

    def test_double_consonant_splits_between(self):
        assert syllable_starts("gonna") == [0, 3]      # gon-na
        assert syllable_starts("little") == [0, 3]     # lit-tle

    def test_dictionary_quality_where_available(self):
        # These are the ones a bare vowel-group rule gets wrong; pyphen has
        # them, so the hybrid keeps the dictionary's answer.
        assert syllable_starts("myself") == [0, 2]         # my-self
        assert syllable_starts("whatever") == [0, 4, 6]    # what-ev-er
        assert syllable_starts("traveling") == [0, 4, 6]   # trav-el-ing
        assert syllable_starts("wednesday") == [0, 6]      # wednes-day


class TestLyricVocabulary:
    def test_contractions_stay_whole(self):
        assert syllable_starts("y'all") == [0]
        assert syllable_starts("don't") == [0]

    def test_starts_are_ascending_and_in_range(self):
        for word in ("everything", "darlin", "outta", "prairie", "Sunday"):
            starts = syllable_starts(word)
            assert starts[0] == 0
            assert starts == sorted(starts)
            assert all(0 <= s < len(word) for s in starts)

    def test_empty_and_non_alphabetic_are_safe(self):
        assert syllable_starts("") == [0]
        assert syllable_starts("...") == [0]


class TestSnapToSyllableStart:
    """Snap left to the onset of the syllable the offset falls in."""

    def test_offset_inside_a_syllable_snaps_to_its_onset(self):
        assert snap_to_syllable_start("myself", 4) == 2     # my-|self
        assert snap_to_syllable_start("else", 1) == 0       # ^else
        assert snap_to_syllable_start("run", 2) == 0        # ^run

    def test_an_offset_already_on_an_onset_does_not_move(self):
        assert snap_to_syllable_start("myself", 2) == 2
        assert snap_to_syllable_start("myself", 0) == 0

    def test_it_never_moves_right(self):
        for off in range(len("whatever")):
            assert snap_to_syllable_start("whatever", off) <= off
