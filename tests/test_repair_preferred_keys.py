"""Tests for the pure transform in tools/repair_preferred_keys.py (#240/#275)."""

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'tools'))

from repair_preferred_keys import (  # noqa: E402
    build_song_index,
    is_minor,
    plan_user,
    repaired_value,
)


class TestIsMinor:
    def test_api_forms(self):
        assert is_minor('am')
        assert is_minor('efm')
        assert not is_minor('a')
        assert not is_minor('ef')

    def test_display_and_word_forms(self):
        assert is_minor('Ebm')
        assert is_minor('E♭m')
        assert is_minor('F min')
        assert is_minor('A minor')
        assert not is_minor('Eb')
        assert not is_minor('F major')

    def test_empty(self):
        assert not is_minor('')
        assert not is_minor(None)


class TestRepairedValue:
    def test_minor_song_modeless_value_gains_mode(self):
        assert repaired_value('f', 'am') == 'fm'
        assert repaired_value('C', 'am') == 'cm'
        assert repaired_value('Bb', 'cm') == 'bfm'
        assert repaired_value('F#', 'efm') == 'fsm'

    def test_tonic_is_preserved_mode_comes_from_song(self):
        # The song is A minor; the user chose B flat. Result keeps B flat.
        assert repaired_value('Bb', 'am') == 'bfm'

    def test_major_song_never_touched(self):
        assert repaired_value('f', 'c') is None
        assert repaired_value('Bb', 'ef') is None
        assert repaired_value('BB_GARBAGE', 'c') is None

    def test_value_already_mode_carrying_untouched(self):
        assert repaired_value('fm', 'am') is None
        assert repaired_value('Ebm', 'am') is None
        assert repaired_value('F min', 'am') is None

    def test_value_equal_to_song_default_still_repaired_not_deleted(self):
        # Sparse-clear is the picker's job; the repair only fixes the form.
        assert repaired_value('a', 'am') == 'am'

    def test_empty_and_non_string(self):
        assert repaired_value('', 'am') is None
        assert repaired_value('   ', 'am') is None
        assert repaired_value(None, 'am') is None
        assert repaired_value(42, 'am') is None

    def test_song_without_default_key(self):
        assert repaired_value('f', '') is None
        assert repaired_value('f', None) is None


class TestBuildSongIndex:
    def test_indexes_both_ways(self):
        by_id, by_title = build_song_index([
            {'songID': 'S1', 'title': 'Sunny', 'defaultKey': 'am'},
            {'songID': 'S2', 'title': 'Misty', 'defaultKey': 'ef'},
        ])
        assert by_id['S1'] == ('S1', 'Sunny', 'am')
        assert by_title['Misty'] == ('S2', 'Misty', 'ef')

    def test_missing_fields_tolerated(self):
        by_id, by_title = build_song_index([{'title': 'No ID'}, {'songID': 'S3'}])
        assert 'S3' in by_id
        assert by_title['No ID'] == (None, 'No ID', '')


CATALOG = [
    {'songID': 'S1', 'title': 'Sunny', 'defaultKey': 'am'},
    {'songID': 'S2', 'title': 'Misty', 'defaultKey': 'ef'},
    {'songID': 'S3', 'title': 'Blue Bossa', 'defaultKey': 'cm'},
]


def _plan(pref_map):
    by_id, by_title = build_song_index(CATALOG)
    return plan_user(pref_map, by_id, by_title)


class TestPlanUser:
    def test_dual_write_pair_repaired_together(self):
        pairs, unresolved = _plan({'S1': 'f', 'Sunny': 'f'})
        assert unresolved == []
        assert len(pairs) == 1
        halves = {(k, kind, old, new) for k, kind, old, new in pairs[0]['halves']}
        assert halves == {('S1', 'songID', 'f', 'fm'), ('Sunny', 'title', 'f', 'fm')}
        assert pairs[0]['ambiguous'] is False

    def test_single_half_still_repaired(self):
        pairs, _ = _plan({'Blue Bossa': 'Eb'})
        assert len(pairs) == 1
        assert pairs[0]['halves'] == [('Blue Bossa', 'title', 'Eb', 'efm')]

    def test_major_song_produces_no_pair(self):
        pairs, _ = _plan({'S2': 'g', 'Misty': 'g'})
        assert pairs == []

    def test_disagreeing_halves_flagged_ambiguous(self):
        pairs, _ = _plan({'S1': 'f', 'Sunny': 'g'})
        assert len(pairs) == 1
        assert pairs[0]['ambiguous'] is True

    def test_halves_agreeing_in_different_spellings_not_ambiguous(self):
        pairs, _ = _plan({'S1': 'Bb', 'Sunny': 'bf'})
        assert pairs[0]['ambiguous'] is False

    def test_already_repaired_half_does_not_make_pair_ambiguous(self):
        pairs, _ = _plan({'S1': 'fm', 'Sunny': 'f'})
        assert pairs[0]['ambiguous'] is False
        news = {new for _, _, _, new in pairs[0]['halves']}
        assert news == {None, 'fm'}

    def test_unresolved_keys_reported_not_changed(self):
        pairs, unresolved = _plan({'Not In Catalog': 'f'})
        assert pairs == []
        assert unresolved == [('Not In Catalog', 'f')]

    def test_non_string_values_ignored(self):
        pairs, unresolved = _plan({'S1': {'nested': 'x'}})
        assert pairs == []
        assert unresolved == []
