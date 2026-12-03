"""Tests for structured EVENT log emissions (Stage 4 observability).

Each EVENT line has a stable name so dashboards can count occurrences. These
tests verify the events fire with the expected payload — they're the contract
between dispatch logic and any operational dashboards built on top.
"""
import io
import json
import os
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ.setdefault('GOOGLE_APPLICATION_CREDENTIALS', '')

import app as _app
from app import (
    _normalize_polarity,
    _validate_generate_request,
    log_event,
)


def _capture_events():
    """Returns (run_capture(callable) -> list[dict])."""
    def run(fn):
        buf = io.StringIO()
        with redirect_stdout(buf):
            fn()
        events = []
        for line in buf.getvalue().splitlines():
            if line.startswith('EVENT '):
                # Format: "EVENT <name> <json>"
                _, _, payload = line.split(' ', 2)
                events.append(json.loads(payload))
        return events
    return run


class TestLogEventHelper(unittest.TestCase):
    def test_emits_event_line_with_stable_name(self):
        run = _capture_events()
        events = run(lambda: log_event('test_event', foo='bar', n=42))
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]['event'], 'test_event')
        self.assertEqual(events[0]['foo'], 'bar')
        self.assertEqual(events[0]['n'], 42)

    def test_default_level_is_info(self):
        run = _capture_events()
        events = run(lambda: log_event('something'))
        self.assertEqual(events[0]['level'], 'info')

    def test_explicit_level(self):
        run = _capture_events()
        events = run(lambda: log_event('something', level='warning'))
        self.assertEqual(events[0]['level'], 'warning')


class TestPolarityNormalizedEvent(unittest.TestCase):
    def test_polarity_translation_emits_event(self):
        run = _capture_events()
        events = run(lambda: _normalize_polarity({'showLyrics': False}))
        polarity = [e for e in events if e['event'] == 'polarity_normalized']
        self.assertEqual(len(polarity), 1)
        self.assertFalse(polarity[0]['collision'])
        self.assertEqual(polarity[0]['show_lyrics'], False)
        self.assertEqual(polarity[0]['hide_lyrics'], True)

    def test_collision_marks_event(self):
        run = _capture_events()
        events = run(lambda: _normalize_polarity({'showLyrics': True, 'hideLyrics': False}))
        polarity = [e for e in events if e['event'] == 'polarity_normalized']
        self.assertEqual(len(polarity), 1)
        self.assertTrue(polarity[0]['collision'])

    def test_no_event_when_no_legacy_field(self):
        run = _capture_events()
        events = run(lambda: _normalize_polarity({'hideLyrics': True}))
        self.assertEqual([e for e in events if e['event'] == 'polarity_normalized'], [])


class TestUnknownParamRejectedEvent(unittest.TestCase):
    def setUp(self):
        self._ctx = _app.app.app_context()
        self._ctx.push()

    def tearDown(self):
        self._ctx.pop()

    def test_unknown_param_emits_warning_event(self):
        run = _capture_events()
        body = {
            'song': 'Test', 'concert_key': 'c', 'transposition': 'C', 'clef': 'treble',
            'params': {'totallyMadeUp': True},
        }
        with patch.object(_app.db, 'get_song_by_title', return_value=None):
            events = run(lambda: _validate_generate_request(body))
        unknown = [e for e in events if e['event'] == 'unknown_param_rejected']
        self.assertEqual(len(unknown), 1)
        self.assertEqual(unknown[0]['param'], 'totallyMadeUp')
        self.assertEqual(unknown[0]['level'], 'warning')


class TestChoiceParamDispatchedEvent(unittest.TestCase):
    def setUp(self):
        self._ctx = _app.app.app_context()
        self._ctx.push()

    def tearDown(self):
        self._ctx.pop()

    def test_choice_dispatch_emits_event(self):
        run = _capture_events()
        body = {
            'song': 'Spring Is Here', 'concert_key': 'c', 'transposition': 'C', 'clef': 'treble',
            'params': {'alternateChords': 'billevans'},
        }
        song_record = {
            'available_options': {
                'choices': {'alternateChords': ['halleonard', 'billevans']},
                'toggles': [],
            }
        }
        with patch.object(_app.db, 'get_song_by_title', return_value=song_record):
            events = run(lambda: _validate_generate_request(body))
        dispatched = [e for e in events if e['event'] == 'choice_param_dispatched']
        self.assertEqual(len(dispatched), 1)
        self.assertEqual(dispatched[0]['param'], 'alternateChords')
        self.assertEqual(dispatched[0]['value'], 'billevans')
        self.assertEqual(dispatched[0]['song'], 'Spring Is Here')

    def test_no_dispatch_event_when_value_invalid(self):
        run = _capture_events()
        body = {
            'song': 'Spring Is Here', 'concert_key': 'c', 'transposition': 'C', 'clef': 'treble',
            'params': {'alternateChords': 'mystery'},
        }
        song_record = {
            'available_options': {
                'choices': {'alternateChords': ['halleonard', 'billevans']},
                'toggles': [],
            }
        }
        with patch.object(_app.db, 'get_song_by_title', return_value=song_record):
            events = run(lambda: _validate_generate_request(body))
        # Rejection path skips the dispatch event entirely
        self.assertEqual([e for e in events if e['event'] == 'choice_param_dispatched'], [])


class TestRegistryFallbackEvent(unittest.TestCase):
    def test_missing_files_emits_warning_event(self):
        # When options.json / choices.json don't exist on disk (e.g. the
        # Wrappers/ dir wasn't bundled into the container — see issue #48),
        # the endpoint must emit registry_fallback{reason: missing_files}.
        # Force the missing-files state regardless of the submodule's
        # actual contents on disk.
        with patch.object(Path, 'exists', return_value=False):
            run = _capture_events()
            client = _app.app.test_client()
            events = run(lambda: client.get('/api/v2/chart-options-registry'))
        fallback = [e for e in events if e['event'] == 'registry_fallback']
        self.assertEqual(len(fallback), 1)
        self.assertEqual(fallback[0]['reason'], 'missing_files')
        self.assertEqual(fallback[0]['level'], 'warning')


class TestTitleAliasEvent(unittest.TestCase):
    def test_alias_resolution_emits_event(self):
        # _load_song_metadata calls db.canonical_title; if it returns a
        # different title than requested, an event fires. We patch
        # canonical_title and the downstream lookups to short-circuit.
        run = _capture_events()
        with patch.object(_app.db, 'canonical_title', return_value='Crazy He (She) Calls Me'), \
             patch.object(_app, 'get_published_song', return_value=None), \
             patch.object(_app, 'firestore_db', None), \
             patch.object(_app.db, 'get_song_source', return_value='standard'), \
             patch.object(_app.db, 'get_core_files', return_value=['foo.ly']), \
             patch.object(_app.db, 'get_song_available_params', return_value=[]), \
             patch.object(_app.db, 'get_song_core_modified', return_value=None):
            events = run(lambda: _app._load_song_metadata('Crazy He Calls Me'))
        alias = [e for e in events if e['event'] == 'title_alias_fired']
        self.assertEqual(len(alias), 1)
        self.assertEqual(alias[0]['requested'], 'Crazy He Calls Me')
        self.assertEqual(alias[0]['resolved'], 'Crazy He (She) Calls Me')

    def test_no_alias_event_when_titles_match(self):
        run = _capture_events()
        with patch.object(_app.db, 'canonical_title', return_value='Autumn Leaves'), \
             patch.object(_app, 'get_published_song', return_value=None), \
             patch.object(_app, 'firestore_db', None), \
             patch.object(_app.db, 'get_song_source', return_value='standard'), \
             patch.object(_app.db, 'get_core_files', return_value=['foo.ly']), \
             patch.object(_app.db, 'get_song_available_params', return_value=[]), \
             patch.object(_app.db, 'get_song_core_modified', return_value=None):
            events = run(lambda: _app._load_song_metadata('Autumn Leaves'))
        self.assertEqual([e for e in events if e['event'] == 'title_alias_fired'], [])


if __name__ == '__main__':
    unittest.main()
