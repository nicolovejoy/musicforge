"""#232 / #1020: the wrapper's subtitle (preset label, then a hand-chosen chord
set) and its page-number lines, and the cache rule that recompiles a PDF the
older wrapper drew differently.

The subtitle, Customizer and wrapper cases live in
tests/fixtures/chart-subtitle-cases.json, which the web's twins
(frontend/src/engine/lilypond/subtitleLogic.test.ts, wrapperLogic.test.ts)
read too: the server and the device must write the same wrapper.
"""
import json
import os
import unittest
from pathlib import Path
from unittest.mock import patch

os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ.setdefault('GOOGLE_APPLICATION_CREDENTIALS', '')

import app as _app

FIXTURE = json.loads(
    (Path(__file__).resolve().parent / 'fixtures' / 'chart-subtitle-cases.json').read_text(encoding='utf-8'))


class TestChartSubtitleSharedCases(unittest.TestCase):
    def test_subtitle_cases(self):
        for case in FIXTURE['subtitleCases']:
            with self.subTest(case['name']):
                got = _app.chart_subtitle(case['params'], case['defaultChordSet'], case['presets'],
                                          FIXTURE['chordLabels'], case['concertKey'], case['octaveOffset'])
                self.assertEqual(got, case['expected'])

    def test_default_cases(self):
        for case in FIXTURE['defaultCases']:
            with self.subTest(case['name']):
                self.assertEqual(
                    _app.default_chord_set_for(case['availableOptions'], lambda c=case: c['coreText']),
                    case['expected'])

    def test_the_core_is_read_only_when_the_row_has_no_list(self):
        reads = []
        options = {'choices': {'alternateChords': ['hlrb']}}
        self.assertEqual(_app.default_chord_set_for(options, lambda: reads.append(1) or ''), 'hlrb')
        self.assertEqual(reads, [])

    def test_customizer_cases(self):
        for case in FIXTURE['customizerCases']:
            with self.subTest(case['name']):
                self.assertEqual(_app.customizer_default_choice(case['coreText'], case['option']),
                                 case['expected'])

    def test_wrapper_cases(self):
        for case in FIXTURE['wrapperCases']:
            with self.subTest(case['name']):
                given = case['input']
                kwargs = {'subtitle': given['subtitle']} if 'subtitle' in given else {}
                if 'engravedOn' in given:
                    kwargs['engraved_on'] = given['engravedOn']
                got = _app.generate_wrapper_content(
                    given['coreFile'], given['writtenKey'], given['clef'],
                    octave_offset=given['renderOctave'], source='standard',
                    params=given.get('params'), **kwargs)
                self.assertEqual(got, case['expected'])


class TestChordSetLabels(unittest.TestCase):
    def test_labels_come_from_the_registry_choices(self):
        payload = {'options': [], 'choices': [
            {'option': 'alternateChords', 'name': 'billevans', 'description': 'Bill Evans Chords'},
            {'option': 'alternateChords', 'name': 'x', 'description': 'X Chords', 'label': 'Short X'},
            {'option': 'lyricsLanguage', 'name': 'french', 'description': 'French'},
        ]}
        self.assertEqual(_app.chord_set_labels(payload), {'billevans': 'Bill Evans Chords', 'x': 'Short X'})

    def test_the_server_reads_erics_labels(self):
        self.assertEqual(_app.CHORD_SET_LABELS.get('billevans'), 'Bill Evans Chords')


class TestCacheTargetSubtitle(unittest.TestCase):
    def _target(self, wrapper_params, available_options=None, presets=None):
        song_meta = {
            'fmt': 'standard',
            'source': 'standard',
            'core_modified': '2026-01-01T00:00:00Z',
            'core_files': ['Test.ly'],
            'available_options': available_options,
            'song_doc': {'presets': presets or []},
        }
        args = {
            'song_title': 'Test Song', 'concert_key': 'c', 'transposition': 'C', 'clef': 'treble',
            'instrument_label': '', 'octave_offset_provided': True, 'octave_offset': 0,
            'wrapper_params': wrapper_params,
        }
        with patch.object(_app.db, 'get_include_version', return_value='v1'), \
             patch.object(_app.db, 'get_song_by_title', return_value={'whatkey_octave': 0}):
            return _app._compute_lilypond_cache_target(args, song_meta)

    def test_a_hand_chosen_chord_set_is_named(self):
        target = self._target({'alternateChords': 'billevans'},
                              available_options={'choices': {'alternateChords': ['hlrb', 'billevans']}})
        self.assertEqual(target['subtitle'], 'Bill Evans Chords')
        self.assertFalse(target['legacy_subtitle_matches'])
        self.assertEqual(target['subtitle_hash'], _app.subtitle_stamp('Bill Evans Chords'))

    def test_the_default_chord_set_is_not_named(self):
        target = self._target({'alternateChords': 'hlrb'},
                              available_options={'choices': {'alternateChords': ['hlrb', 'billevans']}})
        self.assertEqual(target['subtitle'], '')
        self.assertTrue(target['legacy_subtitle_matches'])

    def test_a_row_with_no_list_reads_the_default_from_the_core(self):
        core = '%{\n"Customizer": { "choices": { "alternateChords": [ "billevans", "hlrb" ] } }\n%}\n'
        with patch.object(_app, '_read_core_text', return_value=core) as read:
            target = self._target({'alternateChords': 'billevans'}, available_options={'choices': {}})
        read.assert_called_once_with('Test.ly', 'standard')
        self.assertEqual(target['subtitle'], '')

    def test_the_core_is_not_read_without_a_chord_set(self):
        with patch.object(_app, '_read_core_text') as read:
            self._target({'singerPreset': 'Ella Key (C)'})
        read.assert_not_called()

    def test_the_current_preset_that_sets_the_chord_set(self):
        target = self._target(
            {'alternateChords': 'billevans', 'singerPreset': 'Ella Key (C)'},
            available_options={'choices': {'alternateChords': ['hlrb', 'billevans']}},
            presets=[{'subtitle': 'Ella Key', 'key': 'c', 'octave': 0, 'options': {'alternateChords': 'billevans'}}])
        self.assertEqual(target['subtitle'], 'Ella Key (C)')
        self.assertTrue(target['legacy_subtitle_matches'])

    def test_the_subtitle_does_not_change_the_s3_key(self):
        # The key is the params' hash; a subtitle change is caught by the
        # subtitleHash stamp instead, so only PDFs whose subtitle differs redraw.
        a = self._target({'alternateChords': 'billevans'})
        b = self._target({'alternateChords': 'billevans'},
                         available_options={'choices': {'alternateChords': ['hlrb']}})
        self.assertEqual(a['s3_key'], b['s3_key'])


class TestSubtitleStale(unittest.TestCase):
    """A cached PDF is drawn again only when its subtitle differs from today's."""

    def _target(self, subtitle, legacy_matches):
        return {'include_version': 'v1', 'core_modified': '2026-01-01T00:00:00Z',
                'song_id': 'x', 'song_title': 'X', 'subtitle': subtitle,
                'subtitle_hash': _app.subtitle_stamp(subtitle), 'legacy_subtitle_matches': legacy_matches}

    def _meta(self, **extra):
        meta = {'includeversion': 'v1', 'coremodified': '2026-01-01T00:00:00Z'}
        meta.update(extra)
        return meta

    def test_unstamped_pdfs_whose_subtitle_is_unchanged_are_hits_whatever_their_pages(self):
        target = self._target('Ella Key (C)', True)
        for pagestarts in (None, 'v1:single-page', 'v1:converged', 'v1:capped'):
            with self.subTest(pagestarts=pagestarts):
                meta = self._meta(**({'pagestarts': pagestarts} if pagestarts else {}))
                self.assertIsNone(_app._lilypond_cache_stale_reason(target, meta, now=0))

    def test_unstamped_pdf_with_a_hand_chosen_chord_set_recompiles(self):
        reason = _app._lilypond_cache_stale_reason(self._target('Bill Evans Chords', False), self._meta(), now=0)
        self.assertIn('subtitle changed', reason)

    def test_a_matching_stamp_is_a_hit(self):
        target = self._target('Bill Evans Chords', False)
        meta = self._meta(subtitlehash=_app.subtitle_stamp('Bill Evans Chords'))
        self.assertIsNone(_app._lilypond_cache_stale_reason(target, meta, now=0))

    def test_a_stamp_of_another_subtitle_recompiles(self):
        # e.g. Eric renamed the chord set's label.
        target = self._target('Bill Evans Reharm Chords', False)
        meta = self._meta(subtitlehash=_app.subtitle_stamp('Bill Evans Chords'))
        self.assertIn('subtitleHash', _app._lilypond_cache_stale_reason(target, meta, now=0))

    def test_a_target_without_subtitle_fields_is_not_judged_on_it(self):
        target = {'include_version': 'v1', 'core_modified': '2026-01-01T00:00:00Z'}
        self.assertIsNone(_app._lilypond_cache_stale_reason(target, self._meta(), now=0))


if __name__ == '__main__':
    unittest.main()
