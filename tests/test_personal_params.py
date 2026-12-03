"""Tests for per-user render params (#140 Part C, #524).

printNoteNames and multiMeasureChords are per-user "always or never" settings,
not per-song chart options. They must be accepted boolean render params (so
clients can send them from the user's profile and vary the render/cache key)
but must NOT surface as toggles in the chart-options modal. LilyPond Include
guards make them work on every lead sheet.

Run: python test_personal_params.py
"""
import os
import unittest

os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ.setdefault('GOOGLE_APPLICATION_CREDENTIALS', '')

import app
import build_catalog


PERSONAL_PARAMS = ('printNoteNames', 'multiMeasureChords')


class TestPersonalParams(unittest.TestCase):
    def test_accepted_as_known_param(self):
        for name in PERSONAL_PARAMS:
            with self.subTest(param=name):
                self.assertIn(name, app.ALL_KNOWN_PARAMS)

    def test_is_boolean_not_string(self):
        for name in PERSONAL_PARAMS:
            with self.subTest(param=name):
                self.assertIn(name, app.KNOWN_BOOL_PARAMS)
                self.assertNotIn(name, app.KNOWN_STRING_PARAMS)

    def test_not_surfaced_in_modal(self):
        # UNIVERSAL_BOOL_PARAMS drives the per-song modal toggles; a per-user
        # param must stay out of it.
        for name in PERSONAL_PARAMS:
            with self.subTest(param=name):
                self.assertNotIn(name, app.UNIVERSAL_BOOL_PARAMS)

    def test_survives_per_song_validation(self):
        # Per-song validation only accepts params in the
        # song's available_params, into which _load_song_metadata merges
        # ALWAYS_ALLOWED_PARAMS. Personal params must be in that set or every
        # render carrying one would 400.
        for name in PERSONAL_PARAMS:
            with self.subTest(param=name):
                self.assertIn(name, app.ALWAYS_ALLOWED_PARAMS)

    def test_not_a_catalog_available_param(self):
        # build_catalog only keeps params it knows; personal params are not
        # per-song available_params, so they never land in a song's modal list.
        known = set(build_catalog.KNOWN_PARAMS) | set(build_catalog.KNOWN_STRING_PARAMS)
        for name in PERSONAL_PARAMS:
            with self.subTest(param=name):
                self.assertNotIn(name, known)

    def test_multi_measure_chords_writes_lilypond_true_variable(self):
        wrapper = app.generate_wrapper_content(
            'Song - Ly Core - c.ly', 'c', 'treble',
            params={'multiMeasureChords': True},
        )
        self.assertIn('multiMeasureChords = ##t\n', wrapper)


if __name__ == "__main__":
    unittest.main()


class TestClefFieldDisplacement(unittest.TestCase):
    """#532: the request's `clef` field accepts an octave displacement
    (treble_8) so a reader's clef preference reaches the wrapper. Regression
    for the 2026-09-14 prod 400 "Invalid clef. Must be one of: bass, treble"."""

    def _validate(self, clef):
        with app.app.test_request_context():
            return app._validate_generate_request({
                'song': 'All of Me', 'concert_key': 'c', 'clef': clef,
            })

    def test_treble_8_accepted(self):
        args, err = self._validate('treble_8')
        self.assertIsNone(err)
        self.assertEqual(args['clef'], 'treble_8')

    def test_plain_clefs_still_accepted(self):
        for clef in ('treble', 'bass'):
            args, err = self._validate(clef)
            self.assertIsNone(err, clef)

    def test_unknown_clef_rejected(self):
        _, err = self._validate('alto')
        self.assertIsNotNone(err)
        self.assertEqual(err[1], 400)

    def test_base_clef(self):
        self.assertEqual(app.base_clef('treble_8'), 'treble')
        self.assertEqual(app.base_clef('bass^8'), 'bass')
        self.assertEqual(app.base_clef('bass'), 'bass')

    def test_wrapper_uses_base_clef_for_bass_octave(self):
        treble = app.generate_wrapper_content('x.ly', 'c', 'treble_8')
        bass = app.generate_wrapper_content('x.ly', 'c', 'bass_8')
        self.assertIn('whatKey = c\n', treble)
        self.assertIn('whatKey = c,\n', bass)
        self.assertIn('whatClef = "treble_8"', treble)
