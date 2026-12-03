"""Tests for the showLyrics → hideLyrics polarity normalizer.

Stage 4 Phase 2: legacy clients send `showLyrics`; new clients send
`hideLyrics`. The normalizer translates the legacy field one-way and emits a
polarity_normalized EVENT line. Removable in Phase 5 once the count hits
zero for 7 days.
"""
import os
import unittest

os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ.setdefault('GOOGLE_APPLICATION_CREDENTIALS', '')

from app import _normalize_polarity


class TestNormalizePolarity(unittest.TestCase):
    def test_show_lyrics_false_translates_to_hide_lyrics_true(self):
        result = _normalize_polarity({'showLyrics': False})
        self.assertEqual(result, {'hideLyrics': True})

    def test_show_lyrics_true_translates_to_hide_lyrics_false(self):
        result = _normalize_polarity({'showLyrics': True})
        self.assertEqual(result, {'hideLyrics': False})

    def test_hide_lyrics_only_passes_through_unchanged(self):
        result = _normalize_polarity({'hideLyrics': True})
        self.assertEqual(result, {'hideLyrics': True})

    def test_both_fields_present_hidelyrics_wins(self):
        result = _normalize_polarity({'showLyrics': True, 'hideLyrics': False})
        self.assertEqual(result, {'hideLyrics': False})

    def test_empty_dict_passthrough(self):
        self.assertEqual(_normalize_polarity({}), {})

    def test_non_dict_passthrough(self):
        # Defensive: malformed input shouldn't blow up. Validation rejects
        # non-dicts later; the normalizer just gets out of the way.
        self.assertEqual(_normalize_polarity('not a dict'), 'not a dict')
        self.assertIsNone(_normalize_polarity(None))

    def test_other_params_preserved(self):
        result = _normalize_polarity({
            'showLyrics': False,
            'alternateChords': 'billevans',
            'noIntro': True,
        })
        self.assertEqual(result, {
            'hideLyrics': True,
            'alternateChords': 'billevans',
            'noIntro': True,
        })


if __name__ == '__main__':
    unittest.main()
