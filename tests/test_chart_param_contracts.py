"""Chart-option parameter contract — backend half.

Pins app.py's param vocabulary against tests/fixtures/chart-param-contracts.json,
which the web (vitest) and iOS (XCTest) suites read too. The point is drift
detection: if the backend gains, loses, or retypes a param, this goes red and
whoever made the change has to update the fixture — which is what makes the two
client suites go red as well.

The failure being prevented: a client sends a param the backend rejects and the
song simply will not open ("Invalid params for this song", HTTP 400).
"""
import json
import os
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ.setdefault('GOOGLE_APPLICATION_CREDENTIALS', '')

from signed_in import signed_in_client  # noqa: E402

FIXTURE = Path(__file__).parent / 'fixtures' / 'chart-param-contracts.json'


def load_fixture():
    with open(FIXTURE, encoding='utf-8') as f:
        return json.load(f)


class TestParamVocabulary(unittest.TestCase):
    def setUp(self):
        import app
        self.app = app
        self.fx = load_fixture()

    def test_fixture_lists_nothing_the_backend_would_reject(self):
        # A fixture entry the backend would now 400 on is a client shipping a
        # param that cannot work. One exception (#616): a `source: registry`
        # entry is a toggle Eric declares in Wrappers/options.json, so this
        # checkout only knows it if its lilypond-data pin is new enough. CI
        # tests the pin; production builds against his head.
        missing = set(self.fx['params']) - set(self.app.ALL_KNOWN_PARAMS)
        from_registry = {n for n in missing
                         if self.fx['params'][n].get('source') == 'registry'}
        self.assertEqual(
            sorted(missing - from_registry),
            [],
            'the contract fixture lists params the backend no longer accepts',
        )

    def test_registry_sourced_fixture_entries_are_toggles(self):
        # The exemption above is only sound for toggle-shaped names: a
        # `source: registry` string param would be silently unvalidated.
        for name, spec in self.fx['params'].items():
            if spec.get('source') == 'registry':
                with self.subTest(param=name):
                    self.assertEqual(spec['type'], 'bool')
                    self.assertFalse(spec['alwaysAllowed'])

    def test_backend_gains_nothing_the_clients_do_not_know_about(self):
        # The other direction, with one sanctioned exception (#616): toggles
        # derived live from Eric's Wrappers/options.json may run ahead of the
        # fixture, because the whole point is that a toggle he adds upstream
        # works with no MusicForge change. Anything else is real drift.
        extra = set(self.app.ALL_KNOWN_PARAMS) - set(self.fx['params'])
        self.assertEqual(
            sorted(extra - set(self.app.REGISTRY_TOGGLE_PARAMS)),
            [],
            'backend ALL_KNOWN_PARAMS drifted from the shared contract fixture',
        )

    def test_types_match(self):
        # Sending a bool where the backend wants a string is a 400 even when the
        # param name is valid — that is a distinct failure from an unknown name.
        for name, spec in self.fx['params'].items():
            if (spec.get('source') == 'registry'
                    and name not in self.app.ALL_KNOWN_PARAMS):
                continue  # see test_fixture_lists_nothing_the_backend_would_reject
            with self.subTest(param=name):
                if spec['type'] == 'string':
                    self.assertIn(name, self.app.KNOWN_STRING_PARAMS)
                    self.assertNotIn(name, self.app.KNOWN_BOOL_PARAMS)
                else:
                    self.assertIn(name, self.app.KNOWN_BOOL_PARAMS)
                    self.assertNotIn(name, self.app.KNOWN_STRING_PARAMS)

    def test_always_allowed_matches(self):
        self.assertEqual(
            sorted(self.fx['alwaysAllowed']),
            sorted(self.app.ALWAYS_ALLOWED_PARAMS),
            'ALWAYS_ALLOWED_PARAMS drifted; clients gate on this set',
        )

    def test_always_allowed_flag_is_consistent(self):
        always = set(self.fx['alwaysAllowed'])
        for name, spec in self.fx['params'].items():
            with self.subTest(param=name):
                self.assertEqual(spec['alwaysAllowed'], name in always)

    def test_always_allowed_params_are_a_subset_of_the_vocabulary(self):
        self.assertLessEqual(set(self.fx['alwaysAllowed']), set(self.fx['params']))


class TestRegistryFallback(unittest.TestCase):
    """The bundled client fallback may only offer params the backend accepts."""

    def setUp(self):
        import app
        self.app = app
        self.fx = load_fixture()
        self.options = self.fx['registryFallback']['options']
        self.choices = self.fx['registryFallback']['choices']

    def test_every_offered_option_is_a_known_param(self):
        # An option the UI offers but the backend rejects is a guaranteed 400
        # the moment a user picks it.
        for opt in self.options:
            with self.subTest(option=opt['name']):
                self.assertIn(opt['name'], self.app.ALL_KNOWN_PARAMS)

    def test_offered_option_types_agree_with_the_backend(self):
        # toggle -> bool, choice -> string.
        for opt in self.options:
            with self.subTest(option=opt['name']):
                expected = 'bool' if opt['type'] == 'toggle' else 'string'
                self.assertEqual(self.fx['params'][opt['name']]['type'], expected)

    def test_every_choice_belongs_to_an_offered_choice_option(self):
        choice_options = {o['name'] for o in self.options if o['type'] == 'choice'}
        for ch in self.choices:
            with self.subTest(choice=f"{ch['option']}.{ch['name']}"):
                self.assertIn(ch['option'], choice_options)

    def test_offered_per_song_options_are_not_always_allowed(self):
        # Documents the actual hazard: alternateChords, lyricsLanguage and
        # singerGender are per-song. The registry offers them globally, so a
        # client MUST intersect them with the song's available_params before
        # sending. hideLyrics is the only offered option that is always safe.
        always = set(self.fx['alwaysAllowed'])
        gated = sorted(o['name'] for o in self.options if o['name'] not in always)
        self.assertEqual(
            gated,
            ['alternateChords', 'lyricsLanguage', 'noIntro', 'petulaLyrics',
             'singerGender', 'withPianoAndBass'],
            'the set of registry options requiring per-song gating changed',
        )


class TestPartitionSongParams(unittest.TestCase):
    """The pure three-way classifier behind the generate-path leniency."""

    def setUp(self):
        import app
        self.app = app

    def test_declared_param_is_kept(self):
        kept, dropped, unknown = self.app.partition_song_params(
            {'lyricsLanguage': 'english'}, {'lyricsLanguage'})
        self.assertEqual(kept, {'lyricsLanguage': 'english'})
        self.assertEqual(dropped, [])
        self.assertEqual(unknown, [])

    def test_known_but_undeclared_param_is_dropped(self):
        kept, dropped, unknown = self.app.partition_song_params(
            {'alternateChords': 'billevans'}, {'lyricsLanguage'})
        self.assertEqual(kept, {})
        self.assertEqual(dropped, ['alternateChords'])
        self.assertEqual(unknown, [])

    def test_param_outside_the_vocabulary_is_unknown(self):
        kept, dropped, unknown = self.app.partition_song_params(
            {'notARealParam': True}, {'lyricsLanguage'})
        self.assertEqual(kept, {})
        self.assertEqual(dropped, [])
        self.assertEqual(unknown, ['notARealParam'])

    def test_classes_are_independent(self):
        kept, dropped, unknown = self.app.partition_song_params(
            {
                'lyricsLanguage': 'english',
                'alternateChords': 'billevans',
                'noIntro': True,
                'notARealParam': True,
            },
            {'lyricsLanguage'},
        )
        self.assertEqual(kept, {'lyricsLanguage': 'english'})
        self.assertEqual(dropped, ['alternateChords', 'noIntro'])
        self.assertEqual(unknown, ['notARealParam'])

    def test_every_always_allowed_param_survives_any_song(self):
        # _load_song_metadata unions ALWAYS_ALLOWED_PARAMS into available_params,
        # so the union is what a request is partitioned against.
        available = {'lyricsLanguage'} | self.app.ALWAYS_ALLOWED_PARAMS
        for name in self.app.ALWAYS_ALLOWED_PARAMS:
            with self.subTest(param=name):
                kept, dropped, unknown = self.app.partition_song_params(
                    {name: 'x'}, available)
                self.assertEqual(list(kept), [name])
                self.assertEqual(dropped, [])
                self.assertEqual(unknown, [])


class TestOrphanedParamLeniency(unittest.TestCase):
    """Shaped exactly like Agua de Beber: the song declares only lyricsLanguage,
    the fielded client still sends a stored alternateChords. Before the fix the
    whole request 400d and the song could never open again."""

    SONG = 'Agua de Beber (Water to Drink)'
    INCLUDE_VERSION = 'v42'
    CORE_MODIFIED = 'abc123'

    def setUp(self):
        import app as _app
        self.app = _app
        self.client = signed_in_client(self, _app)

    def _generate(self, params=None, available=('lyricsLanguage',)):
        """POST a LilyPond cache-hit generate. Returns (response, s3_key_probed)."""
        mock_song_doc = {
            'format': 'standard',
            'coreFiles': ['core/AguaDeBeber.ly'],
            'availableParams': list(available),
            'coreModified': self.CORE_MODIFIED,
        }
        mock_s3 = MagicMock()
        mock_s3.head_object.return_value = {
            'Metadata': {
                'includeversion': self.INCLUDE_VERSION,
                'coremodified': self.CORE_MODIFIED,
                'engravedon': '2026-11-23',
            }
        }
        mock_s3.generate_presigned_url.return_value = 'https://s3.example.com/x.pdf'

        mock_db = MagicMock()
        mock_db.get_include_version.return_value = self.INCLUDE_VERSION
        mock_db.get_song_by_title.return_value = {'whatkey_octave': 0}

        body = {
            'song': self.SONG,
            'concert_key': 'a',
            'transposition': 'C',
            'clef': 'treble',
        }
        if params is not None:
            body['params'] = params

        with patch.object(self.app, 'firestore_db', MagicMock()), \
             patch.object(self.app, 'get_published_song', return_value=mock_song_doc), \
             patch.object(self.app, 's3_client', mock_s3), \
             patch.object(self.app, 'db', mock_db):
            resp = self.client.post(
                '/api/v2/generate', json=body, content_type='application/json')

        probed = (mock_s3.head_object.call_args.kwargs['Key']
                  if mock_s3.head_object.call_args else None)
        return resp, probed

    def test_orphaned_param_no_longer_400s(self):
        resp, _ = self._generate({'alternateChords': 'billevans'})
        self.assertEqual(resp.status_code, 200, resp.data)

    def test_orphaned_param_is_dropped_before_the_cache_key(self):
        # The load-bearing assertion: dropping has to happen before
        # params_hash(), or the orphan would fork a second cache entry that no
        # pre-warmed PDF and no other client ever populates.
        with_orphan, key_with = self._generate({'alternateChords': 'billevans'})
        without, key_without = self._generate({})
        self.assertEqual(with_orphan.status_code, 200, with_orphan.data)
        self.assertEqual(without.status_code, 200, without.data)
        self.assertEqual(key_with, key_without)

    def test_declared_param_still_varies_the_cache_key(self):
        # Guard against "drop everything" passing the test above: a param the
        # song does declare must still reach params_hash.
        _, key_plain = self._generate({})
        _, key_declared = self._generate({'lyricsLanguage': 'portuguese'})
        self.assertNotEqual(key_plain, key_declared)

    def test_drop_is_logged(self):
        with patch.object(self.app, 'log_event') as mock_log:
            resp, _ = self._generate({'alternateChords': 'billevans'})
        self.assertEqual(resp.status_code, 200, resp.data)
        events = [c for c in mock_log.call_args_list
                  if c.args and c.args[0] == 'orphaned_param_dropped']
        self.assertEqual(len(events), 1, mock_log.call_args_list)
        self.assertEqual(events[0].kwargs['song'], self.SONG)
        self.assertEqual(events[0].kwargs['params'], ['alternateChords'])

    def test_unknown_param_still_400s(self):
        # Class 3 keeps the loud signal: a typo or a retired name is a confused
        # client, not an orphaned preference.
        resp, _ = self._generate({'notARealParam': True})
        self.assertEqual(resp.status_code, 400)

    def test_declared_param_is_not_dropped(self):
        with patch.object(self.app, 'log_event') as mock_log:
            resp, _ = self._generate({'lyricsLanguage': 'portuguese'})
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(
            [c for c in mock_log.call_args_list
             if c.args and c.args[0] == 'orphaned_param_dropped'],
            [],
        )


if __name__ == '__main__':
    unittest.main()
