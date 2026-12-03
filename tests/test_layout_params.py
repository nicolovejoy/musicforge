"""Tests for the chart-layout render params (#987).

noManualBreaks, noManualPageBreaks and noSectionBreaks are one setting (how a
chart is laid out) in three names, read by Eric's Include files. They must be
accepted boolean render params on every song (so clients can send them without
the song declaring them) but must NOT surface as toggles in the chart-options
modal, even if Eric later lists them in Wrappers/options.json.
"""
import os
import unittest

os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ.setdefault('GOOGLE_APPLICATION_CREDENTIALS', '')

import app


LAYOUT = {'noManualBreaks', 'noManualPageBreaks', 'noSectionBreaks'}


class TestLayoutParams(unittest.TestCase):
    def test_known_boolean_and_always_allowed(self):
        self.assertEqual(app.LAYOUT_BOOL_PARAMS, LAYOUT)
        self.assertLessEqual(LAYOUT, app.KNOWN_BOOL_PARAMS)
        self.assertLessEqual(LAYOUT, app.ALWAYS_ALLOWED_PARAMS)
        self.assertFalse(LAYOUT & app.KNOWN_STRING_PARAMS)

    def test_never_surfaced_as_toggles(self):
        self.assertFalse(LAYOUT & app.UNIVERSAL_BOOL_PARAMS)
        self.assertFalse(LAYOUT & app.NEW_BOOL_PARAMS)
        self.assertFalse(LAYOUT & app.REGISTRY_TOGGLE_PARAMS)

    def test_kept_for_a_song_that_declares_nothing(self):
        # Same call shape as test_personal_params.py: a song's available_params
        # already unions ALWAYS_ALLOWED_PARAMS.
        kept, dropped, unknown = app.partition_song_params(
            {'noManualBreaks': True, 'noManualPageBreaks': True, 'noSectionBreaks': False},
            set(app.ALWAYS_ALLOWED_PARAMS))
        self.assertEqual(set(kept), LAYOUT)
        self.assertFalse(dropped)
        self.assertFalse(unknown)

    def test_wrapper_writes_the_variables(self):
        content = app.generate_wrapper_content(
            'besame-mucho.ly', 'c', 'treble',
            params={'noManualBreaks': True, 'noManualPageBreaks': True})
        self.assertIn('noManualBreaks = ##t\n', content)
        self.assertIn('noManualPageBreaks = ##t\n', content)
        self.assertNotIn('noSectionBreaks', content)


if __name__ == "__main__":
    unittest.main()
