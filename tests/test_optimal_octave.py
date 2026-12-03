"""Auto-octave calculation (browse-open, iOS sends no octave_offset).

Piano users saw +1/+2 on most of the catalog: the treble reading-zone range
plus a >=-tie-break that walked upward meant 591/801 songs auto-calced to +1.
Contract now: piano gets concert pitch (no range); shifting off octave 0
requires a strictly better fit; upward wins only a genuine tie between +N/-N.
"""
import os
import unittest
from unittest.mock import MagicMock, patch

os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ.setdefault('GOOGLE_APPLICATION_CREDENTIALS', '')


class TestCalculateOptimalOctave(unittest.TestCase):
    def setUp(self):
        import app as _app
        self.app = _app

    def _calc(self, instrument, song_low, song_high, concert_key='c', default_key='c'):
        mock_db = MagicMock()
        mock_db.get_song_note_range.return_value = (song_low, song_high)
        mock_db.get_song_default_key.return_value = (default_key, None, 0)
        with patch.object(self.app, 'db', mock_db):
            return self.app.calculate_optimal_octave('Test Song', concert_key, instrument)

    def test_piano_always_concert_pitch(self):
        # Typical jazz melody range (concert A3-F5) — used to auto-calc to +1
        self.assertEqual(self._calc('Piano', 57, 77), 0)

    def test_piano_low_song_still_concert_pitch(self):
        self.assertEqual(self._calc('Piano', 48, 65), 0)

    def test_octave_zero_wins_ties(self):
        # Clarinet (52-91): song written 55-75 fits fully at 0 AND +1.
        # A tie must stay at 0, not walk upward.
        self.assertEqual(self._calc('Clarinet', 55, 75), 0)

    def test_shift_when_strictly_better(self):
        # Flute (60-96): song 48-68 only partially fits at 0 (60-68),
        # fully fits at +1 (60-80) — genuine improvement, shift up.
        self.assertEqual(self._calc('Flute', 48, 68), 1)

    def test_shift_down_when_strictly_better(self):
        # Trombone (40-70): song 60-82 partially fits at 0 (60-70),
        # fully fits at -1 (48-70).
        self.assertEqual(self._calc('Trombone', 60, 82), -1)

    def test_unknown_instrument_returns_zero(self):
        self.assertEqual(self._calc('Kazoo', 57, 77), 0)


if __name__ == '__main__':
    unittest.main()
