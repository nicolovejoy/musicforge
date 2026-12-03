"""Tests for the pure planning logic in tools/strip_book_item_overrides.py (#300)."""

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'tools'))

from strip_book_item_overrides import (  # noqa: E402
    classify_key,
    octave_override,
    plan_item,
    plan_setlist,
    tempo_override,
)


class TestClassifyKey:
    def test_no_rendition_key(self):
        assert classify_key(None, {'concertKey': 'bf'}) == 'no_override'
        assert classify_key('', {'concertKey': 'bf'}) == 'no_override'

    def test_no_edition_snapshot(self):
        assert classify_key('bf', None) == 'no_edition'
        assert classify_key('bf', 'not-a-dict') == 'no_edition'

    def test_matches_edition_exact(self):
        assert classify_key('bf', {'concertKey': 'bf'}) == 'matches_edition'

    def test_matches_edition_tolerant_of_form(self):
        # API form vs chart form, and mode-suffix spelling.
        assert classify_key('Bb', {'concertKey': 'bf'}) == 'matches_edition'
        assert classify_key('bf', {'concertKey': 'Bb'}) == 'matches_edition'
        assert classify_key('Cm', {'concertKey': 'cm'}) == 'matches_edition'

    def test_differs(self):
        assert classify_key('d', {'concertKey': 'bf'}) == 'differs'
        assert classify_key('bf', {'concertKey': 'bfm'}) == 'differs'  # mode differs too

    def test_edition_key_missing_but_rendition_key_set(self):
        # edition present but its own concertKey is empty (book wrapper had no
        # key token) -- rendition key is then a real divergence.
        assert classify_key('bf', {'concertKey': ''}) == 'differs'


class TestOctaveOverride:
    def test_zero_is_not_an_override(self):
        assert octave_override({'octaveOffset': 0}) is None

    def test_missing_is_none(self):
        assert octave_override({}) is None
        assert octave_override(None) is None

    def test_nonzero_reported(self):
        assert octave_override({'octaveOffset': 1}) == 1
        assert octave_override({'octaveOffset': -1}) == -1

    def test_bool_not_mistaken_for_int(self):
        # isinstance(True, int) is True in Python -- guard against it.
        assert octave_override({'octaveOffset': True}) is None


class TestTempoOverride:
    def test_missing_is_none(self):
        assert tempo_override({}) is None
        assert tempo_override(None) is None

    def test_zero_or_negative_not_reported(self):
        assert tempo_override({'tempoBpm': 0}) is None
        assert tempo_override({'tempoBpm': -5}) is None

    def test_positive_reported(self):
        assert tempo_override({'tempoBpm': 132}) == 132


class TestPlanItem:
    def test_no_rendition_returns_none(self):
        assert plan_item({'songTitle': 'X'}) is None

    def test_rendition_with_nothing_to_report_returns_none(self):
        item = {
            'songTitle': 'Clean Song',
            'rendition': {'concertKey': '', 'octaveOffset': 0},
            'edition': {'concertKey': 'bf'},
        }
        assert plan_item(item) is None

    def test_matches_edition_reported_not_cleared(self):
        item = {
            'songTitle': 'Amie',
            'rendition': {'concertKey': 'Bb', 'octaveOffset': 0},
            'edition': {'concertKey': 'bf'},
        }
        plan = plan_item(item)
        assert plan['key_category'] == 'matches_edition'
        assert plan['clear'] is False

    def test_differs_flagged_for_clear(self):
        item = {
            'songTitle': 'Cold Cold World',
            'rendition': {'concertKey': 'd', 'octaveOffset': 0},
            'edition': {'concertKey': 'bf'},
        }
        plan = plan_item(item)
        assert plan['key_category'] == 'differs'
        assert plan['rendition_key'] == 'd'
        assert plan['edition_key'] == 'bf'
        assert plan['clear'] is True

    def test_no_edition_never_cleared(self):
        item = {
            'songTitle': 'Legacy Item',
            'rendition': {'concertKey': 'd', 'octaveOffset': 0},
        }
        plan = plan_item(item)
        assert plan['key_category'] == 'no_edition'
        assert plan['clear'] is False

    def test_octave_and_tempo_reported_alongside_matching_key(self):
        item = {
            'songTitle': 'Some Song',
            'rendition': {'concertKey': 'bf', 'octaveOffset': -1, 'tempoBpm': 96},
            'edition': {'concertKey': 'bf'},
        }
        plan = plan_item(item)
        assert plan['key_category'] == 'matches_edition'
        assert plan['octave_override'] == -1
        assert plan['tempo_override'] == 96
        assert plan['clear'] is False

    def test_octave_only_still_reported_with_no_key_override(self):
        item = {
            'songTitle': 'Octave Only',
            'rendition': {'concertKey': '', 'octaveOffset': 1},
        }
        plan = plan_item(item)
        assert plan is not None
        assert plan['key_category'] == 'no_override'
        assert plan['octave_override'] == 1
        assert plan['clear'] is False


class TestPlanSetlist:
    def test_clears_only_differing_key(self):
        items = [
            {
                'id': 'a',
                'songTitle': 'Amie',
                'rendition': {'concertKey': 'Bb', 'octaveOffset': 0},
                'edition': {'concertKey': 'bf'},
            },
            {
                'id': 'b',
                'songTitle': 'Cold Cold World',
                'rendition': {'concertKey': 'd', 'octaveOffset': 0},
                'edition': {'concertKey': 'bf'},
            },
        ]
        new_items, plans = plan_setlist(items)
        assert len(plans) == 2
        # Item a (matches edition) untouched.
        assert new_items[0]['rendition']['concertKey'] == 'Bb'
        # Item b (differs) reset to the edition's key.
        assert new_items[1]['rendition']['concertKey'] == 'bf'
        # Original input not mutated.
        assert items[1]['rendition']['concertKey'] == 'd'

    def test_other_rendition_fields_survive_a_clear(self):
        items = [{
            'id': 'a',
            'songTitle': 'Song',
            'rendition': {'concertKey': 'd', 'octaveOffset': -1, 'tempoBpm': 100,
                          'options': {'showBarlines': True}},
            'edition': {'concertKey': 'bf'},
        }]
        new_items, plans = plan_setlist(items)
        rendition = new_items[0]['rendition']
        assert rendition['concertKey'] == 'bf'
        assert rendition['octaveOffset'] == -1
        assert rendition['tempoBpm'] == 100
        assert rendition['options'] == {'showBarlines': True}

    def test_edition_missing_key_clears_to_empty_string(self):
        items = [{
            'id': 'a',
            'songTitle': 'Song',
            'rendition': {'concertKey': 'd', 'octaveOffset': 0},
            'edition': {'concertKey': ''},
        }]
        new_items, plans = plan_setlist(items)
        assert new_items[0]['rendition']['concertKey'] == ''

    def test_no_plans_when_nothing_flagged(self):
        items = [{
            'id': 'a', 'songTitle': 'Song',
            'rendition': {'concertKey': '', 'octaveOffset': 0},
            'edition': {'concertKey': 'bf'},
        }]
        new_items, plans = plan_setlist(items)
        assert plans == []
        assert new_items == items

    def test_matches_edition_still_reported_but_not_cleared(self):
        items = [{
            'id': 'a', 'songTitle': 'Song',
            'rendition': {'concertKey': 'bf', 'octaveOffset': 0},
            'edition': {'concertKey': 'bf'},
        }]
        new_items, plans = plan_setlist(items)
        assert len(plans) == 1
        assert plans[0][1]['key_category'] == 'matches_edition'
        assert new_items[0]['rendition']['concertKey'] == 'bf'

    def test_non_dict_items_tolerated(self):
        items = [None, 'garbage', {'songTitle': 'X'}]
        new_items, plans = plan_setlist(items)
        assert plans == []
        assert new_items == items

    def test_idempotent_second_pass_is_a_noop(self):
        items = [{
            'id': 'a', 'songTitle': 'Song',
            'rendition': {'concertKey': 'd', 'octaveOffset': 0},
            'edition': {'concertKey': 'bf'},
        }]
        once, _ = plan_setlist(items)
        twice, plans_2 = plan_setlist(once)
        # Second pass sees a matches_edition item (reported) but nothing to clear.
        assert twice[0]['rendition']['concertKey'] == 'bf'
        assert all(not p['clear'] for _, p in plans_2)
