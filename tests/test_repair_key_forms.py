"""Tests for the pure transforms in tools/repair_key_forms.py (#240 phase 3).

The Firestore walk is exercised only by the dry run against prod; everything
that decides WHAT changes lives in pure functions and is tested here.
"""

import copy
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'tools'))

from repair_key_forms import (  # noqa: E402
    Change,
    _read_back,
    format_change,
    is_api_form,
    plan_prefs,
    plan_scalar_field,
    plan_setlist,
    repair_value,
)

FIXTURE = os.path.join(
    os.path.dirname(os.path.abspath(__file__)), 'fixtures', 'key-form-contracts.json')


class TestRepairValue:
    def test_chart_form_becomes_api_form(self):
        assert repair_value('Bb') == 'bf'
        assert repair_value('Ebm') == 'efm'
        assert repair_value('F#m') == 'fsm'

    def test_word_form(self):
        assert repair_value('F min') == 'fm'
        assert repair_value('Bb major') == 'bf'

    def test_unicode_and_padding(self):
        assert repair_value(' E♭ ') == 'ef'
        assert repair_value('E♭m') == 'efm'

    def test_already_canonical_is_a_no_op(self):
        for canonical in ('c', 'ef', 'efm', 'fsm', 'bf', 'b'):
            assert repair_value(canonical) is None

    def test_non_strings_and_blanks_are_left_alone(self):
        assert repair_value(None) is None
        assert repair_value(42) is None
        assert repair_value('') is None
        assert repair_value('   ') is None

    def test_unknown_root_is_lowercased_not_invented(self):
        # normalize_lily_key's documented behaviour: never garbage.
        assert repair_value('Zz') == 'zz'

    def test_idempotent(self):
        once = repair_value('Ebm')
        assert repair_value(once) is None

    def test_never_returns_a_value_the_verifier_would_reject(self):
        # 'm' and 'maj' are bare mode markers with no root; normalize_lily_key
        # strips the mode and leaves '', which is_api_form rejects. Before the
        # output guard, repair_value proposed Change(old='m', new=''), and the
        # write loop would have committed an empty string before verify caught
        # it. repair_value must refuse to propose anything is_api_form would
        # reject, so the two predicates always agree.
        assert repair_value('m') is None
        assert repair_value('maj') is None
        assert not is_api_form('')


class TestIsApiForm:
    def test_accepts_canonical(self):
        for k in ('c', 'cs', 'df', 'ef', 'fsm', 'bf', 'b', 'am'):
            assert is_api_form(k), k

    def test_rejects_chart_and_word_forms(self):
        for k in ('C', 'Eb', 'F#m', 'F min', 'E♭', 'Bb'):
            assert not is_api_form(k), k


class TestPlanPrefs:
    def test_repairs_both_dual_write_halves(self):
        changes = plan_prefs('AbC123', {'song-42': 'Bb', 'St. Thomas': 'Bb'})
        assert sorted(c.path for c in changes) == [
            'users/AbC123.preferredKeys[St. Thomas]',
            'users/AbC123.preferredKeys[song-42]',
        ]
        assert {c.new for c in changes} == {'bf'}

    def test_a_dotted_title_is_carried_as_a_whole_key(self):
        # 'St. Thomas' / 'E.S.P.' must never be split on the dot — that is what
        # a FieldPath is for, and the change's raw key is what main() feeds it.
        changes = plan_prefs('u1', {'E.S.P.': 'Ebm'})
        assert len(changes) == 1
        assert changes[0].path == 'users/u1.preferredKeys[E.S.P.]'
        assert changes[0].raw_key == 'E.S.P.'
        assert changes[0].new == 'efm'

    def test_canonical_entries_produce_nothing(self):
        assert plan_prefs('u1', {'song-42': 'bf', 'Sunny': 'am'}) == []

    def test_non_string_values_are_skipped(self):
        assert plan_prefs('u1', {'song-42': 42, 'Sunny': None}) == []

    def test_missing_map_is_not_an_error(self):
        assert plan_prefs('u1', None) == []
        assert plan_prefs('u1', 'not a map') == []


class TestPlanSetlist:
    def test_repairs_all_four_key_fields_on_one_item(self):
        items = [{
            'songTitle': 'Sunny',
            'concertKey': 'Am',
            'params': {'whatKey': 'Am', 'tempoBpm': '140'},
            'rendition': {'concertKey': 'Am', 'octaveOffset': 0},
            'edition': {'concertKey': 'Am', 'options': {'useAlternateChords': True}},
        }]
        new_items, changes = plan_setlist('xY9', items)
        assert sorted(c.path for c in changes) == [
            'setlists/xY9.items[0].concertKey',
            'setlists/xY9.items[0].edition.concertKey',
            'setlists/xY9.items[0].params.whatKey',
            'setlists/xY9.items[0].rendition.concertKey',
        ]
        assert new_items[0]['concertKey'] == 'am'
        assert new_items[0]['params']['whatKey'] == 'am'
        assert new_items[0]['rendition']['concertKey'] == 'am'
        assert new_items[0]['edition']['concertKey'] == 'am'
        # Everything else survives byte for byte.
        assert new_items[0]['songTitle'] == 'Sunny'
        assert new_items[0]['params']['tempoBpm'] == '140'
        assert new_items[0]['edition']['options'] == {'useAlternateChords': True}

    def test_edition_key_is_repaired_on_its_own(self):
        # An item whose rendition is already canonical but whose book-projected
        # edition is not. Ruled 2026-09-04: canonical storage form applies to
        # every stored key field, edition included.
        items = [{'songTitle': 'Sunny',
                  'rendition': {'concertKey': 'am'},
                  'edition': {'concertKey': 'F min'}}]
        new_items, changes = plan_setlist('s1', items)
        assert [c.path for c in changes] == ['setlists/s1.items[0].edition.concertKey']
        assert (changes[0].old, changes[0].new) == ('F min', 'fm')
        assert new_items[0]['edition']['concertKey'] == 'fm'

    def test_index_is_the_item_position(self):
        items = [
            {'songTitle': 'A', 'rendition': {'concertKey': 'c'}},
            {'songTitle': 'B', 'rendition': {'concertKey': 'Eb'}},
        ]
        _, changes = plan_setlist('s1', items)
        assert [c.path for c in changes] == ['setlists/s1.items[1].rendition.concertKey']

    def test_a_clean_setlist_yields_no_changes_and_the_same_items(self):
        items = [{'songTitle': 'A', 'rendition': {'concertKey': 'am'}, 'params': {'whatKey': 'am'}}]
        new_items, changes = plan_setlist('s1', items)
        assert changes == []
        assert new_items == items

    def test_set_breaks_keyless_items_and_editionless_items_are_untouched(self):
        items = [{'isSetBreak': True, 'position': 0}, {'songTitle': 'A'},
                 {'songTitle': 'B', 'edition': None}]
        new_items, changes = plan_setlist('s1', items)
        assert changes == []
        assert new_items == items

    def test_the_input_list_is_not_mutated(self):
        items = [{'songTitle': 'A', 'rendition': {'concertKey': 'Eb'}}]
        plan_setlist('s1', items)
        assert items[0]['rendition']['concertKey'] == 'Eb'


class TestPlanScalarField:
    def test_published_song_default_key(self):
        changes = plan_scalar_field('publishedSongs', 'song-0042', {'defaultKey': 'F min'}, 'defaultKey')
        assert len(changes) == 1
        assert changes[0].path == 'publishedSongs/song-0042.defaultKey'
        assert (changes[0].old, changes[0].new) == ('F min', 'fm')

    def test_derived_chart_default_key(self):
        changes = plan_scalar_field('derivedCharts', 'd1', {'defaultKey': 'Ebm'}, 'defaultKey')
        assert changes[0].path == 'derivedCharts/d1.defaultKey'
        assert changes[0].new == 'efm'

    def test_absent_or_canonical_field(self):
        assert plan_scalar_field('publishedSongs', 'x', {}, 'defaultKey') == []
        assert plan_scalar_field('publishedSongs', 'x', {'defaultKey': 'fm'}, 'defaultKey') == []

    def test_chart_content_is_never_touched(self):
        doc = {'defaultKey': 'Ebm', 'chartContent': 'Key: Ebm\n'}
        changes = plan_scalar_field('publishedSongs', 'x', doc, 'defaultKey')
        assert [c.path for c in changes] == ['publishedSongs/x.defaultKey']
        assert doc['chartContent'] == 'Key: Ebm\n'


class TestFormatChange:
    def test_log_line_shape(self):
        line = format_change(Change(
            path='users/AbC123.preferredKeys[St. Thomas]',
            raw_key='St. Thomas', old='Bb', new='bf'))
        assert line.startswith('users/AbC123.preferredKeys[St. Thomas]')
        assert line.rstrip().endswith("'Bb' -> 'bf'")

    def test_a_real_uid_length_path_still_gets_a_separator(self):
        # A real uid is 28 chars, so 'users/<uid>.preferredKeys[Some Song Title]'
        # can exceed the old 52-char pad with nothing left over — the old
        # f-string had no explicit space, so the arrow ran into the path.
        line = format_change(Change(
            path='users/AbCdEfGhIjKlMnOpQrStUvWxYz01.preferredKeys[Some Song Title]',
            raw_key='Some Song Title', old='G', new='g'))
        assert " 'G' -> 'g'" in line
        assert "]'G'" not in line


class TestRepairValueSecondPassIsANoOp:
    def test_every_fixture_spelling_settles_to_a_fixed_point_in_one_pass(self):
        # Idempotency is what makes a partially-failed --apply safe to
        # re-run. Assert it across every accepted spelling in both modes
        # (34 canonical values, driven by every spelling fixture lists for
        # them), not just the one 'Ebm' case this used to rest on.
        with open(FIXTURE) as fh:
            contract = json.load(fh)
        for case in contract['cases']:
            for raw in case['inputs']:
                once = repair_value(raw)
                second_input = once if once is not None else raw
                assert repair_value(second_input) is None, (raw, once)


class TestReadBack:
    """_read_back is a pure function of (fresh_dict, Change), exercised only
    against prod under --apply otherwise. Change objects come from the real
    plan_* functions where possible, so these pin the actual round trip
    (path produced by planning -> path parsed by verify) rather than a
    hand-written path string that could drift from what the planner emits.
    """

    def test_prefs_shape_including_a_title_with_dots_and_brackets(self):
        # 'St. Thomas' style titles carry dots; this one also carries ']' and
        # '[' to pin that raw_key-first dispatch (never path-string parsing)
        # is a contract, not an accident.
        title = 'Song [Live] Vol. 2'
        changes = plan_prefs('u1', {title: 'Bb'})
        assert len(changes) == 1
        change = changes[0]
        fresh = {'preferredKeys': {title: change.new}}
        assert _read_back(fresh, change) == 'bf'

    def test_setlist_items_concert_key(self):
        items = [{'songTitle': 'A', 'concertKey': 'Am'}]
        new_items, changes = plan_setlist('s1', items)
        assert len(changes) == 1
        fresh = {'items': new_items}
        assert _read_back(fresh, changes[0]) == 'am'

    def test_setlist_items_params_what_key(self):
        items = [{'songTitle': 'A', 'params': {'whatKey': 'F#'}}]
        new_items, changes = plan_setlist('s1', items)
        assert len(changes) == 1
        fresh = {'items': new_items}
        assert _read_back(fresh, changes[0]) == 'fs'

    def test_setlist_items_rendition_concert_key(self):
        items = [{'songTitle': 'A', 'rendition': {'concertKey': 'Eb'}}]
        new_items, changes = plan_setlist('s1', items)
        assert len(changes) == 1
        fresh = {'items': new_items}
        assert _read_back(fresh, changes[0]) == 'ef'

    def test_setlist_items_edition_concert_key(self):
        items = [{'songTitle': 'A', 'edition': {'concertKey': 'F min'}}]
        new_items, changes = plan_setlist('s1', items)
        assert len(changes) == 1
        fresh = {'items': new_items}
        assert _read_back(fresh, changes[0]) == 'fm'

    def test_scalar_default_key(self):
        changes = plan_scalar_field('publishedSongs', 'song-0042', {'defaultKey': 'F min'}, 'defaultKey')
        assert len(changes) == 1
        fresh = {'defaultKey': changes[0].new}
        assert _read_back(fresh, changes[0]) == 'fm'

    def test_items_array_shortened_by_a_concurrent_edit_returns_none(self):
        # Two items so the planner produces an index-1 change, then the
        # "fresh" read simulates someone shortening the array between the
        # write and the verify re-read.
        items = [{'songTitle': 'A', 'concertKey': 'am'},
                 {'songTitle': 'B', 'concertKey': 'Eb'}]
        new_items, changes = plan_setlist('s1', items)
        assert [c.path for c in changes] == ['setlists/s1.items[1].concertKey']
        fresh = {'items': new_items[:1]}   # index 1 no longer exists
        assert _read_back(fresh, changes[0]) is None

    def test_non_dict_intermediate_node_returns_none(self):
        items = [{'songTitle': 'A', 'params': {'whatKey': 'Eb'}}]
        new_items, changes = plan_setlist('s1', items)
        assert [c.path for c in changes] == ['setlists/s1.items[0].params.whatKey']
        # Simulate a concurrent edit that replaced the params object with a
        # non-dict value by the time verify re-reads the document.
        corrupted = copy.deepcopy(new_items)
        corrupted[0]['params'] = 'not-a-dict-any-more'
        fresh = {'items': corrupted}
        assert _read_back(fresh, changes[0]) is None

    def test_prefs_preferred_keys_replaced_by_a_non_dict_returns_none(self):
        # Same structural-surprise treatment as the setlist branch: if a
        # concurrent edit left preferredKeys as something other than a dict
        # (a list, say) by the time verify re-reads the user doc, `.get(...)`
        # on it must not raise.
        changes = plan_prefs('u1', {'Sunny': 'Bb'})
        assert len(changes) == 1
        fresh = {'preferredKeys': ['not', 'a', 'dict']}
        assert _read_back(fresh, changes[0]) is None
