"""Tests for deprecated chart-option param aliases (#99).

Eric renames chart options occasionally (e.g. femaleSinger bool →
singerGender choice). Legacy setlist items / history entries still carry
the old key, which strict validation rejects with 400. _apply_param_aliases
maps deprecated names to canonical names (with optional value transform)
before validation, so saved performance contexts keep working across
backend updates.
"""
import os
import unittest

os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ.setdefault('GOOGLE_APPLICATION_CREDENTIALS', '')

from app import _apply_param_aliases


class TestApplyParamAliases(unittest.TestCase):
    def test_female_singer_true_translates_to_singer_gender_female(self):
        self.assertEqual(
            _apply_param_aliases({'femaleSinger': True}),
            {'singerGender': 'female'},
        )

    def test_female_singer_false_translates_to_singer_gender_male(self):
        # femaleSinger=False historically meant "male singer" in Eric's binary.
        self.assertEqual(
            _apply_param_aliases({'femaleSinger': False}),
            {'singerGender': 'male'},
        )

    def test_male_singer_true_translates_to_singer_gender_male(self):
        self.assertEqual(
            _apply_param_aliases({'maleSinger': True}),
            {'singerGender': 'male'},
        )

    def test_male_singer_false_translates_to_singer_gender_female(self):
        self.assertEqual(
            _apply_param_aliases({'maleSinger': False}),
            {'singerGender': 'female'},
        )

    def test_canonical_name_passes_through_unchanged(self):
        self.assertEqual(
            _apply_param_aliases({'singerGender': 'female'}),
            {'singerGender': 'female'},
        )

    def test_other_params_preserved(self):
        self.assertEqual(
            _apply_param_aliases({
                'femaleSinger': True,
                'hideLyrics': True,
                'alternateChords': 'billevans',
            }),
            {
                'singerGender': 'female',
                'hideLyrics': True,
                'alternateChords': 'billevans',
            },
        )

    def test_canonical_wins_when_both_present(self):
        # If a client sends both legacy and canonical, canonical is the
        # authoritative one. The legacy key is dropped (logged as collision).
        self.assertEqual(
            _apply_param_aliases({
                'femaleSinger': True,
                'singerGender': 'male',
            }),
            {'singerGender': 'male'},
        )

    def test_empty_dict_passthrough(self):
        self.assertEqual(_apply_param_aliases({}), {})

    def test_non_dict_passthrough(self):
        # Defensive: malformed input passes through. Validation rejects
        # non-dicts later; the aliaser stays out of the way.
        self.assertEqual(_apply_param_aliases('not a dict'), 'not a dict')
        self.assertIsNone(_apply_param_aliases(None))


if __name__ == '__main__':
    unittest.main()
