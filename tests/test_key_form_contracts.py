"""Cross-platform key-form contract (#240 phase 1).

Drives tests/fixtures/key-form-contracts.json — the same fixture read by
frontend/src/utils/keyFormContract.test.ts and
MusicForge/MusicForgeTests/KeyFormContractTests.swift. The three surfaces
must agree on what a stored key normalizes to, or a preference written on one
platform reads as a different key on another.
"""

import json
import os

import pytest

from app import concert_to_written, get_key_offset
from transpose_chart import normalize_lily_key, normalize_concert_key

FIXTURE = os.path.join(
    os.path.dirname(os.path.abspath(__file__)),
    'fixtures', 'key-form-contracts.json',
)


def load_contract():
    with open(FIXTURE) as f:
        return json.load(f)


CONTRACT = load_contract()


def case_inputs():
    """(input, canonical) for every spelling of every case."""
    return [
        pytest.param(raw, case['canonical'], id=f"{case['canonical']}<-{raw!r}")
        for case in CONTRACT['cases']
        for raw in case['inputs']
    ]


class TestFixtureShape:
    def test_canonical_form_is_api(self):
        assert CONTRACT['canonicalForm'] == 'api'

    def test_every_case_lists_its_canonical_value_as_an_input(self):
        for case in CONTRACT['cases']:
            assert case['canonical'] in case['inputs'], case['canonical']

    def test_minor_and_major_cases_both_present(self):
        modes = {case['mode'] for case in CONTRACT['cases']}
        assert modes == {'major', 'minor'}

    def test_canonical_values_are_unique(self):
        canonicals = [case['canonical'] for case in CONTRACT['cases']]
        assert len(canonicals) == len(set(canonicals))


class TestNormalizeLilyKeyContract:
    @pytest.mark.parametrize('raw,canonical', case_inputs())
    def test_every_spelling_normalizes_to_canonical(self, raw, canonical):
        assert normalize_lily_key(raw) == canonical

    @pytest.mark.parametrize('case', CONTRACT['passthrough'],
                             ids=lambda c: repr(c['input']))
    def test_passthrough(self, case):
        assert normalize_lily_key(case['input']) == case['canonical']

    @pytest.mark.parametrize('canonical', CONTRACT['idempotent']['inputs'])
    def test_idempotent(self, canonical):
        assert normalize_lily_key(normalize_lily_key(canonical)) == canonical


class TestNormalizeConcertKeyContract:
    """The /api/v2/generate parameter form: canonical, minus the mode."""

    @pytest.mark.parametrize('raw,canonical', case_inputs())
    def test_every_spelling_reaches_the_mode_free_root(self, raw, canonical):
        expected = canonical[:-1] if canonical.endswith('m') and len(canonical) > 1 else canonical
        assert normalize_concert_key(raw) == expected

    def test_mode_free_result_is_a_valid_api_key(self):
        from app import VALID_KEYS
        for case in CONTRACT['cases']:
            for raw in case['inputs']:
                assert normalize_concert_key(raw) in VALID_KEYS, raw


class TestConsumersAreTolerant:
    """The read sites that used to fail silently on the other spelling."""

    def test_key_offset_agrees_across_spellings(self):
        assert get_key_offset('Eb', 'F') == get_key_offset('ef', 'f')
        assert get_key_offset('Ebm', 'F') == get_key_offset('ef', 'f')
        assert get_key_offset('Bb major', 'C') == get_key_offset('bf', 'c')

    def test_key_offset_unknown_key_still_zero(self):
        assert get_key_offset('H', 'c') == 0

    def test_concert_to_written_agrees_across_spellings(self):
        for transposition in ('C', 'Bb', 'Eb'):
            assert concert_to_written('Eb', transposition) == concert_to_written('ef', transposition)
            assert concert_to_written('Db', transposition) == concert_to_written('df', transposition)
            assert concert_to_written('F min', transposition) == concert_to_written('f', transposition)

    def test_concert_to_written_unknown_key_returned_as_is(self):
        assert concert_to_written('Zz', 'C') == 'Zz'


class TestWrittenKeyContract:
    """The #397 spelling rule. app.concert_to_written IS the reference — this
    pins its table so the two client ports can be checked against the same
    fixture, and so a future backend edit cannot drift away from them silently.
    """

    @pytest.mark.parametrize('case', CONTRACT['written'],
                             ids=lambda c: f"{c['concert']}/{c['transposition']}")
    def test_written_table(self, case):
        assert concert_to_written(case['concert'], case['transposition']) == case['written']

    def test_table_covers_every_accepted_spelling_times_every_transposition(self):
        concerts = {c['concert'] for c in CONTRACT['written']}
        transpositions = {c['transposition'] for c in CONTRACT['written']}
        assert transpositions == {'C', 'Bb', 'Eb'}
        assert len(concerts) == 17
        assert len(CONTRACT['written']) == 51

    def test_named_regression_cases_are_present(self):
        cases = {(c['concert'], c['transposition']): c['written'] for c in CONTRACT['written']}
        # #33: Body and Soul is Db in the catalog and must not respell to C#.
        assert cases[('df', 'C')] == 'df'
        # Concert B on a Bb horn reads C#, not Db (web's answer; iOS changes).
        assert cases[('b', 'Bb')] == 'cs'

    def test_writtenMinor_is_client_only_and_deliberately_skipped(self):
        """The backend drops the mode by design (normalize_concert_key), so it
        cannot satisfy writtenMinor. Assert that explicitly rather than letting
        a future reader wire it up and see a confusing failure."""
        assert CONTRACT['writtenMinor'], 'fixture must carry client-only minor cases'
        for case in CONTRACT['writtenMinor']:
            assert case['written'].endswith('m')
            assert not concert_to_written(case['concert'], case['transposition']).endswith('m')
