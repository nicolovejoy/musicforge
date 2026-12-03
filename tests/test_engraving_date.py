"""#232 (ruled 2026-11-22): the engraving date in Eric's `\\now " " \\headerCopyright`
slot, set by the wrapper (`now = "YYYY-MM-DD"`) before the Core include.

- The date is the calendar day in America/Los_Angeles; its cases live in
  tests/fixtures/chart-subtitle-cases.json, which the device twin
  (frontend/src/engine/lilypond/wrapperLogic.test.ts) reads too.
- A wrapper with no date given writes no `now` line, so the book spike and the
  tools that build wrappers stay byte-identical.
- Cache: a cached PDF with no `engravedOn` stamp was drawn before the wrapper
  wrote the date and recompiles once; a stamped one is a hit whatever its day,
  so a PDF shows the day it was engraved and the cache never goes stale by date.
"""
import json
import os
import re
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import MagicMock, patch

os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ.setdefault('GOOGLE_APPLICATION_CREDENTIALS', '')

import app as _app

FIXTURE = json.loads(
    (Path(__file__).resolve().parent / 'fixtures' / 'chart-subtitle-cases.json').read_text(encoding='utf-8'))


def _utc(iso):
    return datetime.strptime(iso, '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=timezone.utc)


class TestEngravingDate(unittest.TestCase):
    def test_shared_cases_pacific_day(self):
        for case in FIXTURE['engravingDateCases']:
            with self.subTest(case['at']):
                self.assertEqual(_app.engraving_date(_utc(case['at'])), case['expected'])

    def test_default_is_now_as_yyyy_mm_dd(self):
        self.assertRegex(_app.engraving_date(), r'^\d{4}-\d{2}-\d{2}$')

    def test_a_missing_zone_falls_back_to_pst_and_says_so(self):
        def no_zone(name):
            raise _app.ZoneInfoNotFoundError(name)

        with patch.object(_app, 'log_event') as log:
            zone = _app._engraving_date_zone(no_zone)
        self.assertIs(zone, _app.ENGRAVING_DATE_FALLBACK_ZONE)
        log.assert_called_once()
        self.assertEqual(log.call_args.args[0], 'engraving_date_zone_fallback')
        self.assertEqual(log.call_args.kwargs['level'], 'warning')

    def test_the_zone_loads_here_without_a_warning(self):
        with patch.object(_app, 'log_event') as log:
            zone = _app._engraving_date_zone()
        self.assertEqual(str(zone), 'America/Los_Angeles')
        log.assert_not_called()

    def test_a_naive_datetime_is_refused(self):
        # A naive time has no zone to convert from: refuse rather than guess.
        with self.assertRaises(ValueError):
            _app.engraving_date(datetime(2026, 11, 23, 12, 0))


class TestWrapperDateLine(unittest.TestCase):
    def test_no_date_given_writes_no_now_line(self):
        wrapper = _app.generate_wrapper_content('x.ly', 'c', 'treble')
        self.assertNotIn('now =', wrapper)

    def test_the_date_line_comes_before_the_core_include(self):
        wrapper = _app.generate_wrapper_content('x.ly', 'c', 'treble', engraved_on='2026-11-23')
        self.assertIn('printPageNumbers = ##t\nnow = "2026-11-23"\n\n\\include "../Core/x.ly"\n', wrapper)
        self.assertLess(wrapper.index('now = '), wrapper.index('\\include "../Core/'))

    def test_the_date_is_escaped_like_any_string(self):
        wrapper = _app.generate_wrapper_content('x.ly', 'c', 'treble', engraved_on='a"b\\c')
        self.assertIn('now = "a\\"b\\\\c"\n', wrapper)


class TestCacheTargetDate(unittest.TestCase):
    def _target(self, when):
        song_meta = {'fmt': 'standard', 'source': 'standard', 'core_modified': '2026-01-01T00:00:00Z',
                     'core_files': ['Test.ly'], 'available_options': None, 'song_doc': {'presets': []}}
        args = {'song_title': 'Test Song', 'concert_key': 'c', 'transposition': 'C', 'clef': 'treble',
                'instrument_label': '', 'octave_offset_provided': True, 'octave_offset': 0,
                'wrapper_params': {}}
        with patch.object(_app.db, 'get_include_version', return_value='v1'), \
             patch.object(_app.db, 'get_song_by_title', return_value={'whatkey_octave': 0}), \
             patch.object(_app, '_engraving_clock', return_value=_utc(when)):
            return _app._compute_lilypond_cache_target(args, song_meta)

    def test_the_target_carries_todays_pacific_date(self):
        self.assertEqual(self._target('2026-11-23T07:00:00Z')['engraved_on'], '2026-11-22')

    def test_the_date_never_changes_the_s3_key(self):
        a = self._target('2026-11-23T20:00:00Z')
        b = self._target('2026-12-25T20:00:00Z')
        self.assertNotEqual(a['engraved_on'], b['engraved_on'])
        self.assertEqual(a['s3_key'], b['s3_key'])


class TestDateStale(unittest.TestCase):
    TARGET = {'include_version': 'v1', 'core_modified': 'abc', 'song_id': 'x', 'song_title': 'X',
              'engraved_on': '2026-11-23'}

    def _meta(self, **extra):
        meta = {'includeversion': 'v1', 'coremodified': 'abc'}
        meta.update(extra)
        return meta

    def test_a_pdf_with_no_date_stamp_recompiles_once(self):
        reason = _app._lilypond_cache_stale_reason(self.TARGET, self._meta(), now=0)
        self.assertIn('engravedOn', reason)

    def test_a_stamped_pdf_is_a_hit_whatever_its_day(self):
        for day in ('2026-11-23', '2026-11-24', '2025-01-01'):
            with self.subTest(day):
                self.assertIsNone(_app._lilypond_cache_stale_reason(self.TARGET, self._meta(engravedon=day), now=0))

    def test_a_target_without_a_date_is_not_judged_on_it(self):
        target = {k: v for k, v in self.TARGET.items() if k != 'engraved_on'}
        self.assertIsNone(_app._lilypond_cache_stale_reason(target, self._meta(), now=0))

    def test_an_include_change_still_wins(self):
        reason = _app._lilypond_cache_stale_reason(self.TARGET, {'includeversion': 'v0', 'coremodified': 'abc',
                                                                'engravedon': '2026-11-23'}, now=0)
        self.assertIn('includeVersion', reason)


class TestRenderLilypondRouteDates(unittest.TestCase):
    """The ly_source route (a Drive-held Core) writes the date too; it caches nothing."""

    def test_route_passes_the_date_to_the_wrapper(self):
        client = _app.app.test_client()
        seen = {}

        def fake_render(ly_source, **kwargs):
            seen['wrapper'] = kwargs['generate_wrapper_content']('x.ly', 'c', 'treble')
            return b'%PDF-1.4', None

        body = {'ly_source': 'refrainKey = c\n', 'concert_key': 'c', 'clef': 'treble', 'octave_offset': 0,
                'instrument': 'Standard Key', 'params': {}}
        mock_auth = MagicMock()
        mock_auth.verify_id_token.return_value = {'uid': 'u1'}
        with patch.object(_app, 'render_core_to_pdf_bytes', side_effect=fake_render), \
             patch.object(_app, 'firebase_credentials_valid', True), \
             patch.object(_app, 'firebase_auth', mock_auth), \
             patch.object(_app, 'RENDER_LILYPOND_UIDS', frozenset({'u1'})), \
             patch.object(_app, '_engraving_clock', return_value=_utc('2026-11-24T07:30:00Z')):
            resp = client.post('/api/v2/render/lilypond', json=body, headers={'Authorization': 'Bearer t'})
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertTrue(re.search(r'\nnow = "2026-11-23"\n', seen['wrapper']), seen['wrapper'])


if __name__ == '__main__':
    unittest.main()
