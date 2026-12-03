"""Tests for chart-options dispatch — Stage 4 Phase 2.

Validates the request-level handling of post-overhaul option names without
involving LilyPond compilation. The validator exposes the full surface we
need: vocabulary acceptance, polarity normalization, per-song choice
validation, whatClef regex, and wrapper-content rendering of whatClef.
"""
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ.setdefault('GOOGLE_APPLICATION_CREDENTIALS', '')

import app as _app
from app import _validate_generate_request, generate_wrapper_content


def _base_body(**overrides):
    body = {
        'song': 'Test Song',
        'concert_key': 'c',
        'transposition': 'C',
        'clef': 'treble',
    }
    body.update(overrides)
    return body


class _ValidatorTestCase(unittest.TestCase):
    """Common base — _validate_generate_request calls jsonify on errors,
    which needs an app context."""

    def setUp(self):
        self._ctx = _app.app.app_context()
        self._ctx.push()

    def tearDown(self):
        self._ctx.pop()


class TestParamVocabulary(_ValidatorTestCase):
    """Acceptance / rejection of param names."""

    def test_legacy_bool_param_accepted(self):
        body = _base_body(params={'useBillEvansChords': True})
        with patch.object(_app.db, 'get_song_by_title', return_value=None):
            args, err = _validate_generate_request(body)
        self.assertIsNone(err)
        self.assertEqual(args['wrapper_params'], {'useBillEvansChords': True})

    def test_new_bool_param_accepted(self):
        body = _base_body(params={'hideLyrics': True})
        with patch.object(_app.db, 'get_song_by_title', return_value=None):
            args, err = _validate_generate_request(body)
        self.assertIsNone(err)
        self.assertTrue(args['wrapper_params']['hideLyrics'])

    def test_new_choice_param_accepted_when_song_has_no_options(self):
        body = _base_body(params={'alternateChords': 'billevans'})
        with patch.object(_app.db, 'get_song_by_title', return_value=None):
            args, err = _validate_generate_request(body)
        self.assertIsNone(err)
        self.assertEqual(args['wrapper_params']['alternateChords'], 'billevans')

    def test_unknown_param_rejected(self):
        body = _base_body(params={'totallyMadeUp': True})
        with patch.object(_app.db, 'get_song_by_title', return_value=None):
            args, err = _validate_generate_request(body)
        self.assertIsNone(args)
        self.assertEqual(err[1], 400)
        self.assertIn('totallyMadeUp', err[0].get_json()['error'])

    def test_string_param_must_be_string(self):
        body = _base_body(params={'lyricsLanguage': True})
        with patch.object(_app.db, 'get_song_by_title', return_value=None):
            args, err = _validate_generate_request(body)
        self.assertIsNone(args)
        self.assertEqual(err[1], 400)

    def test_bool_param_must_be_bool(self):
        body = _base_body(params={'noIntro': 'yes'})
        with patch.object(_app.db, 'get_song_by_title', return_value=None):
            args, err = _validate_generate_request(body)
        self.assertIsNone(args)
        self.assertEqual(err[1], 400)


class TestPerSongChoiceValidation(_ValidatorTestCase):
    """Choice-typed params are validated against the song's available_options
    when populated; otherwise (legacy songs, null available_options) the value
    is passed through untouched."""

    def test_value_in_song_allowed_list_passes(self):
        song_record = {
            'available_options': {
                'choices': {'alternateChords': ['halleonard', 'billevans']},
                'toggles': [],
            }
        }
        body = _base_body(params={'alternateChords': 'billevans'})
        with patch.object(_app.db, 'get_song_by_title', return_value=song_record):
            args, err = _validate_generate_request(body)
        self.assertIsNone(err)
        self.assertEqual(args['wrapper_params']['alternateChords'], 'billevans')

    def test_value_outside_song_allowed_list_rejected(self):
        song_record = {
            'available_options': {
                'choices': {'alternateChords': ['halleonard', 'billevans']},
                'toggles': [],
            }
        }
        body = _base_body(params={'alternateChords': 'mystery'})
        with patch.object(_app.db, 'get_song_by_title', return_value=song_record):
            args, err = _validate_generate_request(body)
        self.assertIsNone(args)
        self.assertEqual(err[1], 400)
        msg = err[0].get_json()['error']
        self.assertIn('alternateChords', msg)
        self.assertIn('mystery', msg)
        self.assertIn('halleonard', msg)

    def test_null_available_options_skips_validation(self):
        song_record = {'available_options': None}
        body = _base_body(params={'alternateChords': 'anythinggoes'})
        with patch.object(_app.db, 'get_song_by_title', return_value=song_record):
            args, err = _validate_generate_request(body)
        self.assertIsNone(err)
        self.assertEqual(args['wrapper_params']['alternateChords'], 'anythinggoes')

    def test_choice_not_in_song_options_skips_that_check(self):
        # Song advertises only alternateChords; sending singerGender skips
        # the per-song check (no allowed list for it).
        song_record = {
            'available_options': {
                'choices': {'alternateChords': ['halleonard']},
                'toggles': [],
            }
        }
        body = _base_body(params={'singerGender': 'female'})
        with patch.object(_app.db, 'get_song_by_title', return_value=song_record):
            args, err = _validate_generate_request(body)
        self.assertIsNone(err)
        self.assertEqual(args['wrapper_params']['singerGender'], 'female')


class TestWhatClef(_ValidatorTestCase):
    def test_whatclef_passes_validator(self):
        for clef in ['treble', 'bass_8', 'alto', 'tenor^15', 'soprano']:
            body = _base_body(params={'whatClef': clef})
            with patch.object(_app.db, 'get_song_by_title', return_value=None):
                args, err = _validate_generate_request(body)
            self.assertIsNone(err, f'{clef} should pass')
            self.assertEqual(args['wrapper_params']['whatClef'], clef)

    def test_invalid_whatclef_rejected(self):
        for clef in ['mystery', 'treble_42', 'BASS', 'bass_8_extra']:
            body = _base_body(params={'whatClef': clef})
            with patch.object(_app.db, 'get_song_by_title', return_value=None):
                args, err = _validate_generate_request(body)
            self.assertIsNone(args, f'{clef} should be rejected')
            self.assertEqual(err[1], 400)

    def test_whatclef_overrides_wrapper_clef(self):
        # generate_wrapper_content emits the param value, not the request clef
        wrapper = generate_wrapper_content(
            core_file='Test.ly',
            target_key='c',
            clef='treble',
            instrument='Piano',
            params={'whatClef': 'bass_8'},
        )
        self.assertIn('whatClef = "bass_8"', wrapper)
        # whatClef must NOT appear inside the param_lines block as a duplicate
        self.assertEqual(wrapper.count('whatClef ='), 1)

    def test_whatclef_default_when_not_in_params(self):
        wrapper = generate_wrapper_content(
            core_file='Test.ly',
            target_key='c',
            clef='treble',
            instrument='Piano',
        )
        self.assertIn('whatClef = "treble"', wrapper)

    def test_subtitle_is_blank_regardless_of_instrument(self):
        # #228: the instrument label must never reach the printed subtitle
        # (it rendered a meaningless "Piano" under every concert-pitch title).
        # The variable stays defined so Eric's Core `headerSubtitle = \subtitle`
        # still resolves.
        for instrument in ('Piano', 'Trumpet', 'Alto Sax', ''):
            wrapper = generate_wrapper_content(
                core_file='Test.ly',
                target_key='c',
                clef='treble',
                instrument=instrument,
            )
            self.assertIn('subtitle = ""', wrapper)
            if instrument:
                self.assertNotIn(f'subtitle = "{instrument}"', wrapper)


class TestSingerPresetSubtitle(_ValidatorTestCase):
    """#265: a preset-driven render carries the preset's label into the PDF
    subtitle; plain renders keep the #228 blank subtitle."""

    def test_singer_preset_param_accepted_by_validator(self):
        body = _base_body(params={'singerPreset': 'Rosemary Clooney Key (F)'})
        with patch.object(_app.db, 'get_song_by_title', return_value=None):
            args, err = _validate_generate_request(body)
        self.assertIsNone(err)
        self.assertEqual(args['wrapper_params']['singerPreset'], 'Rosemary Clooney Key (F)')

    def test_singer_preset_engraved_into_subtitle(self):
        wrapper = generate_wrapper_content(
            core_file='Test.ly',
            target_key='c',
            clef='treble',
            instrument='Piano',
            params={'singerPreset': 'Rosemary Clooney Key (F)'},
        )
        self.assertIn('subtitle = "Rosemary Clooney Key (F)"', wrapper)

    def test_singer_preset_absent_keeps_subtitle_blank(self):
        wrapper = generate_wrapper_content(
            core_file='Test.ly',
            target_key='c',
            clef='treble',
            instrument='Piano',
            params={'whatClef': 'bass_8'},
        )
        self.assertIn('subtitle = ""', wrapper)

    def test_singer_preset_not_duplicated_as_a_wrapper_variable(self):
        # singerPreset is consumed into subtitle, not also emitted as a
        # generic `singerPreset = "..."` LilyPond variable (mirrors the
        # whatClef dedup test above).
        wrapper = generate_wrapper_content(
            core_file='Test.ly',
            target_key='c',
            clef='treble',
            params={'singerPreset': 'Ella Fitzgerald Key (E flat)'},
        )
        self.assertNotIn('singerPreset', wrapper)

    def test_singer_preset_escaped_for_ly_string_literal(self):
        # An unescaped quote or backslash would terminate the LilyPond string
        # early (or worse) and break the generated file.
        raw = 'Nico "the Voice" O\\Brien Key (C)'
        wrapper = generate_wrapper_content(
            core_file='Test.ly',
            target_key='c',
            clef='treble',
            params={'singerPreset': raw},
        )
        self.assertNotIn(f'subtitle = "{raw}"', wrapper)
        expected = 'Nico \\"the Voice\\" O\\\\Brien Key (C)'
        self.assertIn(f'subtitle = "{expected}"', wrapper)


class TestSingerPresetCacheIdentity(unittest.TestCase):
    """#265: a preset-driven render must not collide in the S3 cache with the
    plain render of the same key — singerPreset has to flow into the same
    params_hash/S3-key machinery every other wrapper param already uses."""

    def _target(self, wrapper_params):
        song_meta = {
            'fmt': 'standard',
            'source': 'standard',
            'core_modified': '2026-01-01T00:00:00Z',
            'core_files': ['Test.ly'],
        }
        args = {
            'song_title': 'Test Song',
            'concert_key': 'c',
            'transposition': 'C',
            'clef': 'treble',
            'instrument_label': '',
            'octave_offset_provided': True,
            'octave_offset': 0,
            'wrapper_params': wrapper_params,
        }
        with patch.object(_app.db, 'get_include_version', return_value='v1'), \
             patch.object(_app.db, 'get_song_by_title', return_value={'whatkey_octave': 0}):
            return _app._compute_lilypond_cache_target(args, song_meta)

    def test_singer_preset_changes_the_s3_key(self):
        plain = self._target({})
        preset = self._target({'singerPreset': 'Rosemary Clooney Key (F)'})
        self.assertNotEqual(plain['s3_key'], preset['s3_key'])

    def test_different_preset_labels_get_different_keys(self):
        a = self._target({'singerPreset': 'Rosemary Clooney Key (F)'})
        b = self._target({'singerPreset': 'Barbra Streisand Key (Bb)'})
        self.assertNotEqual(a['s3_key'], b['s3_key'])


class TestPolarityIntegrationWithValidator(_ValidatorTestCase):
    """The validator runs the polarity normalizer, so legacy showLyrics must
    arrive at the dispatch layer as hideLyrics."""

    def test_show_lyrics_translated_inside_validator(self):
        body = _base_body(params={'showLyrics': False})
        with patch.object(_app.db, 'get_song_by_title', return_value=None):
            with patch.object(_app.app.logger, 'warning'):
                args, err = _validate_generate_request(body)
        self.assertIsNone(err)
        self.assertEqual(args['wrapper_params'], {'hideLyrics': True})


class TestRegistryEndpoint(unittest.TestCase):
    def setUp(self):
        self.client = _app.app.test_client()

    def test_registry_returns_payload(self):
        resp = self.client.get('/api/v2/chart-options-registry')
        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.data)
        self.assertIn('options', data)
        self.assertIn('choices', data)
        self.assertGreater(len(data['options']), 0)

    def test_registry_payload_includes_known_option_names(self):
        resp = self.client.get('/api/v2/chart-options-registry')
        data = json.loads(resp.data)
        names = {o['name'] for o in data['options']}
        # Option names the modal renders from the registry. hideLyrics is NOT
        # here on purpose: it's a universal frontend toggle gated on has_lyrics,
        # not one of Eric's options.json entries.
        self.assertIn('alternateChords', names)
        self.assertIn('singerGender', names)
        self.assertIn('lyricsLanguage', names)

    def test_every_option_carries_a_label(self):
        resp = self.client.get('/api/v2/chart-options-registry')
        data = json.loads(resp.data)
        for o in data['options']:
            self.assertTrue(o.get('label'), f"option {o['name']} missing label")

    def test_every_choice_carries_a_label(self):
        resp = self.client.get('/api/v2/chart-options-registry')
        data = json.loads(resp.data)
        for c in data['choices']:
            self.assertTrue(c.get('label'), f"choice {c} missing label")

    def test_singer_gender_choices_synthesized_with_labels(self):
        resp = self.client.get('/api/v2/chart-options-registry')
        data = json.loads(resp.data)
        gender = {c['name']: c['label'] for c in data['choices']
                  if c['option'] == 'singerGender'}
        self.assertEqual(gender.get('male'), 'Male')
        self.assertEqual(gender.get('female'), 'Female')


class TestRegistryFallbackNoBareCodes(unittest.TestCase):
    """#191: when options.json/choices.json aren't on disk, the bundled
    fallback must never surface one of Eric's short codes (e.g. 'hlrb') as
    the on-screen label — it must resolve to a full human-readable name."""

    def setUp(self):
        self.client = _app.app.test_client()

    def _fallback_choices(self):
        with patch.object(Path, 'exists', return_value=False):
            resp = self.client.get('/api/v2/chart-options-registry')
        self.assertEqual(resp.status_code, 200)
        return json.loads(resp.data)['choices']

    def test_hlrb_resolves_to_a_full_name(self):
        choices = self._fallback_choices()
        hlrb = next(c for c in choices if c['option'] == 'alternateChords' and c['name'] == 'hlrb')
        self.assertIn('Hal Leonard', hlrb['label'])
        self.assertNotEqual(hlrb['label'], 'hlrb')

    def test_no_alternate_chords_choice_falls_back_to_its_bare_code(self):
        choices = self._fallback_choices()
        alt = [c for c in choices if c['option'] == 'alternateChords']
        self.assertGreater(len(alt), 1)
        for c in alt:
            with self.subTest(choice=c['name']):
                self.assertNotEqual(c['label'], c['name'])


class TestEnrichRegistry(unittest.TestCase):
    """_enrich_registry: label precedence + singerGender synthesis (pure)."""

    def test_label_override_wins_over_description(self):
        out = _app._enrich_registry({
            'options': [{'name': 'alternateChords', 'type': 'choice',
                         'description': 'Choose a different set of chords'}],
            'choices': [],
        })
        self.assertEqual(out['options'][0]['label'], 'Chords')

    def test_label_falls_back_to_description_for_unknown_option(self):
        out = _app._enrich_registry({
            'options': [{'name': 'mysteryOption', 'type': 'toggle',
                         'description': 'Some help text'}],
            'choices': [],
        })
        self.assertEqual(out['options'][0]['label'], 'Some help text')

    def test_real_label_passes_through_untouched(self):
        out = _app._enrich_registry({
            'options': [{'name': 'noIntro', 'type': 'toggle',
                         'label': "Eric's own label", 'description': 'x'}],
            'choices': [],
        })
        self.assertEqual(out['options'][0]['label'], "Eric's own label")

    def test_singer_gender_not_duplicated_when_already_present(self):
        out = _app._enrich_registry({
            'options': [],
            'choices': [{'option': 'singerGender', 'name': 'male',
                         'description': 'Male'}],
        })
        male = [c for c in out['choices']
                if c['option'] == 'singerGender' and c['name'] == 'male']
        self.assertEqual(len(male), 1)


class TestLoadSongMetadataMergesOptions(unittest.TestCase):
    """Phase 3 fix: _load_song_metadata must merge available_options into
    available_params so per-song validation accepts new Customizer keys.

    Without this merge, a song whose only available_params source is the
    new Customizer block (post-overhaul, most songs) would 400 the moment
    the modal dispatches singerGender / alternateChords / lyricsLanguage.
    """

    def setUp(self):
        self._ctx = _app.app.app_context()
        self._ctx.push()

    def tearDown(self):
        self._ctx.pop()

    def test_firestore_path_merges_choices_keys(self):
        song_doc = {
            'format': 'standard',
            'coreFiles': ['Crazy.ly'],
            'availableParams': [],  # legacy is empty
            'availableOptions': {
                'choices': {'singerGender': ['female', 'male']},
            },
        }
        with patch.object(_app, 'firestore_db', object()), \
             patch.object(_app, 'get_published_song', return_value=song_doc), \
             patch.object(_app.db, 'canonical_title', return_value=None):
            meta = _app._load_song_metadata('Crazy He (She) Calls Me')
        self.assertIsNotNone(meta)
        self.assertIn('singerGender', meta['available_params'])
        # whatClef is universal — should always be present.
        self.assertIn('whatClef', meta['available_params'])
        # available_options exposed for downstream callers.
        self.assertEqual(
            meta['available_options'],
            {'choices': {'singerGender': ['female', 'male']}},
        )

    def test_firestore_path_merges_toggles(self):
        song_doc = {
            'format': 'standard',
            'coreFiles': ['Spring.ly'],
            'availableParams': [],
            'availableOptions': {
                'toggles': ['hideLyrics', 'noIntro'],
            },
        }
        with patch.object(_app, 'firestore_db', object()), \
             patch.object(_app, 'get_published_song', return_value=song_doc), \
             patch.object(_app.db, 'canonical_title', return_value=None):
            meta = _app._load_song_metadata('Spring Is Here')
        self.assertIn('hideLyrics', meta['available_params'])
        self.assertIn('noIntro', meta['available_params'])

    def test_catalog_path_merges_options(self):
        # No Firestore — falls back to db lookups. Must merge from
        # db.get_song_by_title()['available_options'].
        song_row = {
            'available_options': {'choices': {'lyricsLanguage': ['english', 'french']}},
        }
        with patch.object(_app, 'firestore_db', None), \
             patch.object(_app.db, 'canonical_title', return_value=None), \
             patch.object(_app.db, 'get_song_source', return_value='standard'), \
             patch.object(_app.db, 'get_core_files', return_value=['Foo.ly']), \
             patch.object(_app.db, 'get_song_available_params', return_value=[]), \
             patch.object(_app.db, 'get_song_by_title', return_value=song_row), \
             patch.object(_app.db, 'get_song_core_modified', return_value=None):
            meta = _app._load_song_metadata('Foo')
        self.assertIn('lyricsLanguage', meta['available_params'])
        self.assertIn('whatClef', meta['available_params'])

    def test_legacy_song_with_no_options_still_has_whatClef(self):
        # Songs with no Customizer block (most pre-overhaul) still get
        # whatClef as a universal param.
        song_doc = {
            'format': 'standard',
            'coreFiles': ['Foo.ly'],
            'availableParams': ['useBillEvansChords'],
            # availableOptions absent
        }
        with patch.object(_app, 'firestore_db', object()), \
             patch.object(_app, 'get_published_song', return_value=song_doc), \
             patch.object(_app.db, 'canonical_title', return_value=None):
            meta = _app._load_song_metadata('Foo')
        self.assertIn('useBillEvansChords', meta['available_params'])
        self.assertIn('whatClef', meta['available_params'])
        self.assertIsNone(meta['available_options'])


class TestRegistryDerivedToggles(_ValidatorTestCase):
    """#616 — the dialog and the render route read the same options.json.

    The bug: /api/v2/chart-options-registry served Eric's new `isMinor` toggle
    the moment his push deployed, while the render route validated against a
    hard-coded Python set that had never heard of it, so flipping the toggle
    400d with "Unknown param: isMinor".
    """

    def test_every_registry_toggle_is_an_accepted_render_param(self):
        # The regression guard the issue asks for: whatever the modal can
        # offer, the render route must accept. Asserted against the live
        # options.json in the submodule, so the next toggle Eric adds cannot
        # reopen this without turning the suite red first.
        payload, _ = _app.load_chart_options_registry()
        toggles = _app.registry_toggle_params(payload)
        self.assertTrue(toggles, 'no toggles found in options.json or the fallback')
        self.assertLessEqual(toggles, set(_app.ALL_KNOWN_PARAMS))
        self.assertLessEqual(toggles, set(_app.KNOWN_BOOL_PARAMS))

    def test_registry_endpoint_offers_no_toggle_the_render_route_rejects(self):
        # Same assertion one level up, through the endpoint the modal calls.
        resp = _app.app.test_client().get('/api/v2/chart-options-registry')
        offered = {o['name'] for o in json.loads(resp.data)['options']
                   if o['type'] == 'toggle'}
        for name in offered:
            with self.subTest(toggle=name):
                self.assertIn(name, _app.ALL_KNOWN_PARAMS)

    def test_toggle_names_are_read_from_options_json(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            (root / 'options.json').write_text(json.dumps([
                {'name': 'aFreshToggle', 'category': 'structure',
                 'type': 'toggle', 'description': 'Added upstream this morning'},
                {'name': 'alternateChords', 'category': 'chords',
                 'type': 'choice', 'description': 'Chords'},
            ]))
            (root / 'choices.json').write_text('[]')
            payload, reason = _app.load_chart_options_registry(root)
        self.assertIsNone(reason)
        self.assertEqual(_app.registry_toggle_params(payload), {'aFreshToggle'})

    def test_missing_options_json_falls_back_without_crashing(self):
        with tempfile.TemporaryDirectory() as d:
            payload, reason = _app.load_chart_options_registry(Path(d))
        self.assertEqual(reason, 'missing_files')
        self.assertIs(payload, _app._FALLBACK_CHART_OPTIONS_REGISTRY)
        # The fallback's toggles are still a vocabulary the render route knows,
        # so a submodule-less deploy degrades to the pre-overhaul behaviour
        # rather than rejecting toggles fielded clients already send.
        self.assertLessEqual(_app.registry_toggle_params(payload),
                             set(_app.ALL_KNOWN_PARAMS))

    def test_malformed_options_json_falls_back_without_crashing(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            (root / 'options.json').write_text('{ this is not json')
            (root / 'choices.json').write_text('[]')
            payload, reason = _app.load_chart_options_registry(root)
        self.assertEqual(reason, 'parse_error: JSONDecodeError')
        self.assertIs(payload, _app._FALLBACK_CHART_OPTIONS_REGISTRY)

    def test_hard_coded_floor_survives_any_registry_state(self):
        # hideLyrics is not in options.json at all (universal since
        # lilypond-data 92c357d3) and must never drop out of the vocabulary.
        self.assertLessEqual(_app.LEGACY_NEW_BOOL_PARAMS, set(_app.ALL_KNOWN_PARAMS))
        self.assertIn('hideLyrics', _app.ALL_KNOWN_PARAMS)

    def test_a_derived_toggle_is_a_bool_and_gated_per_song(self):
        # Vocabulary acceptance is global; permission stays per-song. Simulated
        # with a name no hard-coded list carries, so it passes at any pin.
        name = 'aFreshToggle'
        with patch.object(_app, 'ALL_KNOWN_PARAMS', set(_app.ALL_KNOWN_PARAMS) | {name}):
            body = _base_body(params={name: True})
            with patch.object(_app.db, 'get_song_by_title', return_value=None):
                args, err = _validate_generate_request(body)
            self.assertIsNone(err)
            self.assertEqual(args['wrapper_params'], {name: True})

            # Declared by the song → kept.
            kept, dropped, unknown = _app.partition_song_params({name: True}, {name})
            self.assertEqual((kept, dropped, unknown), ({name: True}, [], []))

            # Not declared → never applied, and not always-allowed either.
            kept, dropped, unknown = _app.partition_song_params(
                {name: True}, {'lyricsLanguage'})
            self.assertEqual((kept, dropped, unknown), ({}, [name], []))
        self.assertNotIn(name, _app.ALWAYS_ALLOWED_PARAMS)

    def test_a_declaring_song_accepts_is_minor_end_to_end(self):
        # The acceptance song: 'Round Midnight' is the one Core file testing
        # (defined? 'isMinor) at Eric's 4cf1ff62, and customizers.json gives it
        # "toggles": ["isMinor"]. Skips on an older submodule pin.
        if 'isMinor' not in _app.REGISTRY_TOGGLE_PARAMS:
            self.skipTest('submodule pin predates isMinor in Wrappers/options.json')
        declaring = _generate_with_toggle('isMinor', declared=True)
        self.assertEqual(declaring.status_code, 200, declaring.data)

    def test_a_non_declaring_song_never_applies_is_minor(self):
        if 'isMinor' not in _app.REGISTRY_TOGGLE_PARAMS:
            self.skipTest('submodule pin predates isMinor in Wrappers/options.json')
        # Per-song validation does not widen: the song that does not declare
        # the toggle renders exactly as if it had never been sent (same cache
        # key as a plain render), rather than getting a minor key signature.
        _, key_declared = _generate_with_toggle('isMinor', declared=True, want_key=True)
        _, key_undeclared = _generate_with_toggle('isMinor', declared=False, want_key=True)
        _, key_plain = _generate_with_toggle(None, declared=False, want_key=True)
        self.assertEqual(key_undeclared, key_plain)
        self.assertNotEqual(key_declared, key_plain)


def _generate_with_toggle(name, declared, want_key=False):
    """POST a cache-hit /api/v2/generate for a song that does or does not
    declare `name` in its Customizer toggles. Returns the response, or
    (response, s3_key) when want_key. Mirrors the mocking in
    test_chart_param_contracts.TestOrphanedParamLeniency."""
    include_version, core_modified = 'v42', 'abc123'
    song_doc = {
        'format': 'standard',
        'coreFiles': ['core/RoundMidnight.ly'],
        'availableParams': [],
        'availableOptions': {'toggles': [name] if (name and declared) else [],
                             'choices': {}},
        'coreModified': core_modified,
    }
    mock_s3 = MagicMock()
    mock_s3.head_object.return_value = {
        'Metadata': {'includeversion': include_version, 'coremodified': core_modified,
                     'engravedon': '2026-11-23'}}
    mock_s3.generate_presigned_url.return_value = 'https://s3.example.com/x.pdf'

    mock_db = MagicMock()
    mock_db.get_include_version.return_value = include_version
    mock_db.get_song_by_title.return_value = {'whatkey_octave': 0}

    body = _base_body(song='Round Midnight', concert_key='ef')
    if name:
        body['params'] = {name: True}

    with patch.object(_app, 'firestore_db', MagicMock()), \
         patch.object(_app, 'get_published_song', return_value=song_doc), \
         patch.object(_app, 's3_client', mock_s3), \
         patch.object(_app, 'db', mock_db), \
         patch.object(_app, 'firebase_credentials_valid', True), \
         patch.object(_app, 'firebase_auth', MagicMock(**{'verify_id_token.return_value': {'uid': 'u1'}})):
        resp = _app.app.test_client().post(
            '/api/v2/generate', json=body, content_type='application/json',
            headers={'Authorization': 'Bearer t'})

    if not want_key:
        return resp
    key = (mock_s3.head_object.call_args.kwargs['Key']
           if mock_s3.head_object.call_args else None)
    return resp, key


if __name__ == '__main__':
    unittest.main()
