"""Smoke tests for POST /api/v2/generate — cache-hit paths, plus the
LilyPond compile path's scratch-file discipline and failure logging.

The cache-hit tests are tripwires: they verify the three happy-path branches
return the correct response shape after each refactor step. The compile-path
tests (bottom half) pin the concurrency fix: two requests that resolve to the
same cache identity must not share local scratch filenames, and one request's
cleanup must never delete another's files.
"""
import io
import json
import os
import subprocess
import tempfile
import unittest
import uuid as uuid_module
from contextlib import nullcontext, redirect_stdout
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

# Ensure auth is disabled and Firebase credentials absent before importing app
os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ.setdefault('GOOGLE_APPLICATION_CREDENTIALS', '')

# Patch USE_S3 and s3_client at module level before import so the app starts cleanly
import boto3  # noqa: F401 – confirm importable before patching

from signed_in import TEST_UID, signed_in_client


def _make_presigned_url(song, key):
    return f'https://s3.example.com/{song}-{key}.pdf'


class TestGenerateRequiresSignIn(unittest.TestCase):
    """The route needs a signed-in user: no valid Firebase ID token, no PDF."""

    BODY = {'song': 'Autumn Leaves', 'concert_key': 'g'}
    SONG_DOC = {'format': 'barstock', 'defaultKey': 'G', 'coreFiles': [],
                'availableParams': [], 'coreModified': None}

    def setUp(self):
        import app as _app
        self.app = _app
        self.s3 = MagicMock()
        self.s3.generate_presigned_url.return_value = _make_presigned_url('Autumn Leaves', 'g')
        self.lookup = MagicMock(return_value=self.SONG_DOC)

    def _post(self, client, headers=None, body=BODY):
        with patch.object(self.app, 'firestore_db', MagicMock()), \
             patch.object(self.app, 'get_published_song', self.lookup), \
             patch.object(self.app, 's3_client', self.s3):
            return client.post('/api/v2/generate', json=body, headers=headers or {})

    def _assert_refused(self, resp):
        self.assertEqual(resp.status_code, 401)
        self.assertEqual(json.loads(resp.data), {'error': 'Authentication required'})
        # Refused before the song is looked up or anything is signed.
        self.lookup.assert_not_called()
        self.s3.generate_presigned_url.assert_not_called()

    def test_no_token_is_401(self):
        with patch.object(self.app, 'firebase_credentials_valid', True), \
             patch.object(self.app, 'firebase_auth', MagicMock()):
            resp = self._post(self.app.app.test_client())
        self._assert_refused(resp)

    def test_no_token_is_401_before_the_body_is_validated(self):
        with patch.object(self.app, 'firebase_credentials_valid', True), \
             patch.object(self.app, 'firebase_auth', MagicMock()):
            resp = self._post(self.app.app.test_client(), body={})
        self._assert_refused(resp)

    def test_a_token_that_does_not_verify_is_401(self):
        mock_auth = MagicMock()
        mock_auth.verify_id_token.side_effect = self.app.firebase_auth.InvalidIdTokenError('bad')
        with patch.object(self.app, 'firebase_credentials_valid', True), \
             patch.object(self.app, 'firebase_auth', mock_auth):
            resp = self._post(self.app.app.test_client(), headers={'Authorization': 'Bearer nope'})
        self._assert_refused(resp)

    def test_basic_credentials_are_401(self):
        with patch.object(self.app, 'firebase_credentials_valid', True), \
             patch.object(self.app, 'firebase_auth', MagicMock()):
            resp = self._post(self.app.app.test_client(), headers={'Authorization': 'Basic YWRtaW46Y2hhbmdlbWU='})
        self._assert_refused(resp)

    def test_a_server_that_cannot_verify_tokens_is_401(self):
        with patch.object(self.app, 'firebase_credentials_valid', False):
            resp = self._post(self.app.app.test_client(), headers={'Authorization': 'Bearer ok'})
        self._assert_refused(resp)

    def test_a_valid_token_gets_the_pdf_as_before(self):
        resp = self._post(signed_in_client(self, self.app))
        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.data)
        self.assertEqual(data['url'], self.s3.generate_presigned_url.return_value)
        self.assertTrue(data['cached'])
        self.assertEqual(data['octave_offset'], 0)
        self.app.firebase_auth.verify_id_token.assert_called_once_with('test-token')
        self.assertEqual(TEST_UID, 'test-uid')


class TestGenerateBarstockDefaultKey(unittest.TestCase):
    """Barstock song requested at its default key → serve pre-built PDF (no transpose)."""

    def setUp(self):
        import app as _app
        self.app = _app
        self.client = signed_in_client(self, _app)

    def test_barstock_default_key_cache_hit(self):
        song = 'Autumn Leaves'
        key = 'g'

        mock_song_doc = {
            'format': 'barstock',
            'defaultKey': 'G',
            'coreFiles': [],
            'availableParams': [],
            'coreModified': None,
        }
        presigned = _make_presigned_url(song, key)

        mock_s3 = MagicMock()
        mock_s3.generate_presigned_url.return_value = presigned

        with patch.object(self.app, 'firestore_db', MagicMock()), \
             patch.object(self.app, 'get_published_song', return_value=mock_song_doc), \
             patch.object(self.app, 's3_client', mock_s3):
            resp = self.client.post(
                '/api/v2/generate',
                json={'song': song, 'concert_key': key},
                content_type='application/json',
            )

        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.data)
        self.assertIn('url', data)
        self.assertTrue(data['cached'])
        self.assertEqual(data['url'], presigned)
        self.assertEqual(data['octave_offset'], 0)


class TestGenerateBarstockTransposedCacheHit(unittest.TestCase):
    """Barstock song at a different key, S3 HEAD finds cached transposed PDF."""

    def setUp(self):
        import app as _app
        self.app = _app
        self.client = signed_in_client(self, _app)

    def test_barstock_transposed_cache_hit(self):
        song = 'Autumn Leaves'
        key = 'bf'  # Bb in LilyPond notation, different from defaultKey 'G'

        mock_song_doc = {
            'format': 'barstock',
            'defaultKey': 'G',
            'coreFiles': [],
            'availableParams': [],
            'coreModified': None,
        }
        presigned = _make_presigned_url(song, key)

        mock_s3 = MagicMock()
        mock_s3.head_object.return_value = {}  # HEAD succeeds → cache hit
        mock_s3.generate_presigned_url.return_value = presigned

        with patch.object(self.app, 'firestore_db', MagicMock()), \
             patch.object(self.app, 'get_published_song', return_value=mock_song_doc), \
             patch.object(self.app, 's3_client', mock_s3):
            resp = self.client.post(
                '/api/v2/generate',
                json={'song': song, 'concert_key': key},
                content_type='application/json',
            )

        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.data)
        self.assertIn('url', data)
        self.assertTrue(data['cached'])
        self.assertEqual(data['url'], presigned)
        self.assertEqual(data['octave_offset'], 0)


class TestGenerateBarstockLilypondDefaultKey(unittest.TestCase):
    """#217: Firestore stores barstock defaultKey in LilyPond format ('af'),
    not display format ('Ab'). Requesting the song at its own default key must
    serve the pre-built PDF — not fall into the transpose branch because
    'af' != 'ab'."""

    def setUp(self):
        import app as _app
        self.app = _app
        self.client = signed_in_client(self, _app)

    def test_default_key_match_despite_lilypond_format(self):
        song = 'Monday Comes too Early'
        key = 'af'  # same key the chart is written in

        mock_song_doc = {
            'format': 'barstock',
            'defaultKey': 'af',  # LilyPond format, as written by publish (app.py display_to_lily)
            'coreFiles': [],
            'availableParams': [],
            'coreModified': None,
        }
        presigned = _make_presigned_url(song, key)

        mock_s3 = MagicMock()
        mock_s3.generate_presigned_url.return_value = presigned

        with patch.object(self.app, 'firestore_db', MagicMock()), \
             patch.object(self.app, 'get_published_song', return_value=mock_song_doc), \
             patch.object(self.app, 's3_client', mock_s3):
            resp = self.client.post(
                '/api/v2/generate',
                json={'song': song, 'concert_key': key},
                content_type='application/json',
            )

        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.data)
        self.assertTrue(data['cached'])
        self.assertEqual(data['url'], presigned)
        # Default-key path serves generated/<title>.pdf — no transposed-cache HEAD probe
        mock_s3.head_object.assert_not_called()
        call_kwargs = mock_s3.generate_presigned_url.call_args.kwargs
        self.assertEqual(call_kwargs['Params']['Key'], f'generated/{song}.pdf')


class TestGenerateBarstockTransposeFromKey(unittest.TestCase):
    """#217: the transpose branch must hand transpose_content DISPLAY-format
    keys. With defaultKey stored as 'af', from_key must arrive as 'Ab' — not
    the raw LilyPond string, which transpose_content silently treats as C."""

    def setUp(self):
        import app as _app
        self.app = _app
        self.client = signed_in_client(self, _app)

    def test_transpose_called_with_display_keys(self):
        from botocore.exceptions import ClientError
        song = 'Monday Comes too Early'
        chart = 'Title: Monday Comes too Early\nKey: Ab\n\n| Ab | Db7 |'

        mock_song_doc = {
            'format': 'barstock',
            'defaultKey': 'af',  # LilyPond format
            'coreFiles': [],
            'availableParams': [],
            'coreModified': None,
        }

        mock_s3 = MagicMock()
        # No cached transposed PDF
        mock_s3.head_object.side_effect = ClientError({'Error': {'Code': '404'}}, 'HeadObject')
        mock_s3.get_object.return_value = {'Body': MagicMock(read=lambda: chart.encode())}
        mock_s3.generate_presigned_url.return_value = _make_presigned_url(song, 'bf')

        mock_transpose = MagicMock(return_value=chart)

        with patch.object(self.app, 'firestore_db', MagicMock()), \
             patch.object(self.app, 'get_published_song', return_value=mock_song_doc), \
             patch.object(self.app, 's3_client', mock_s3), \
             patch.object(self.app, 'WEASYPRINT_AVAILABLE', True), \
             patch.object(self.app, 'transpose_content', mock_transpose), \
             patch.object(self.app, 'chart_content_to_pdf_bytes', return_value=(b'%PDF', 1, None)):
            resp = self.client.post(
                '/api/v2/generate',
                json={'song': song, 'concert_key': 'bf'},
                content_type='application/json',
            )

        self.assertEqual(resp.status_code, 200)
        mock_transpose.assert_called_once()
        _, from_key, to_key = mock_transpose.call_args.args
        self.assertEqual(from_key, 'Ab')
        self.assertEqual(to_key, 'Bb')


class TestGenerateLilypondCacheHit(unittest.TestCase):
    """Standard (LilyPond) song, S3 HEAD returns matching metadata → cache hit."""

    def setUp(self):
        import app as _app
        self.app = _app
        self.client = signed_in_client(self, _app)

    def test_lilypond_cache_hit(self):
        song = 'All of Me'
        key = 'c'
        include_ver = 'v42'

        mock_song_doc = {
            'format': 'standard',
            'coreFiles': ['core/AllOfMe.ly'],
            'availableParams': [],
            'coreModified': 'abc123',
        }
        presigned = _make_presigned_url(song, key)

        mock_s3 = MagicMock()
        mock_s3.head_object.return_value = {
            'Metadata': {
                'includeversion': include_ver,
                'coremodified': 'abc123',
                'engravedon': '2026-11-23',
            }
        }
        mock_s3.generate_presigned_url.return_value = presigned

        mock_db = MagicMock()
        mock_db.get_include_version.return_value = include_ver
        mock_db.get_song_by_title.return_value = {'whatkey_octave': 0}

        with patch.object(self.app, 'firestore_db', MagicMock()), \
             patch.object(self.app, 'get_published_song', return_value=mock_song_doc), \
             patch.object(self.app, 's3_client', mock_s3), \
             patch.object(self.app, 'db', mock_db):
            resp = self.client.post(
                '/api/v2/generate',
                json={'song': song, 'concert_key': key, 'transposition': 'C', 'clef': 'treble'},
                content_type='application/json',
            )

        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.data)
        self.assertIn('url', data)
        self.assertTrue(data['cached'])
        self.assertEqual(data['url'], presigned)
        self.assertIn('octave_offset', data)
        self.assertIn('includeVersion', data)
        self.assertEqual(data['includeVersion'], include_ver)


class TestGenerateWhatkeyOctaveNotEchoed(unittest.TestCase):
    """whatkey_octave is a per-song render baseline: it belongs in the wrapper
    and the S3 cache key, but NOT in the response's octave_offset — iOS adopts
    that value as the user-visible offset and would show +1/+2 on the 21
    whatkey songs (and re-adding it on the next explicit request escalates)."""

    def setUp(self):
        import app as _app
        self.app = _app
        self.client = signed_in_client(self, _app)

    def test_response_octave_excludes_whatkey(self):
        mock_song_doc = {
            'format': 'standard',
            'coreFiles': ['core/MoodIndigo.ly'],
            'availableParams': [],
            'coreModified': 'abc123',
        }
        mock_s3 = MagicMock()
        mock_s3.head_object.return_value = {
            'Metadata': {'includeversion': 'v1', 'coremodified': 'abc123', 'engravedon': '2026-11-23'}
        }
        mock_s3.generate_presigned_url.return_value = 'https://s3.example.com/x.pdf'

        mock_db = MagicMock()
        mock_db.get_include_version.return_value = 'v1'
        mock_db.get_song_by_title.return_value = {'whatkey_octave': 1}

        with patch.object(self.app, 'firestore_db', MagicMock()), \
             patch.object(self.app, 'get_published_song', return_value=mock_song_doc), \
             patch.object(self.app, 's3_client', mock_s3), \
             patch.object(self.app, 'db', mock_db):
            resp = self.client.post(
                '/api/v2/generate',
                json={'song': 'Mood Indigo', 'concert_key': 'c', 'transposition': 'C', 'clef': 'treble'},
                content_type='application/json',
            )

        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.data)
        # User-visible offset: what the request implied (0), not 0 + whatkey
        self.assertEqual(data['octave_offset'], 0)
        # Render/cache still uses the summed octave
        head_key = mock_s3.head_object.call_args.kwargs['Key']
        self.assertTrue(head_key.endswith('-1.pdf'), head_key)


class TestGenerateBarstockTransposedCacheStale(unittest.TestCase):
    """Deep review 2026-07-12 (#217 sibling): a same-title chart edit bumps the
    doc's coreModified but the transposed cache key has no fingerprint. The hit
    path must compare the doc's coreModified against the S3 object's stamped
    metadata and regenerate on drift, then re-stamp the fresh copy."""

    def setUp(self):
        import app as _app
        self.app = _app
        self.client = signed_in_client(self, _app)

    def test_stale_metadata_triggers_regenerate_and_restamp(self):
        song = 'Monday Comes too Early'
        chart = 'Title: Monday Comes too Early\nKey: Ab\n\n| Ab | Db7 |'

        mock_song_doc = {
            'format': 'barstock',
            'defaultKey': 'af',
            'coreFiles': [],
            'availableParams': [],
            'coreModified': 'v2-new',  # doc edited since the cached PDF was made
        }

        mock_s3 = MagicMock()
        # HEAD succeeds but the cached object carries the OLD fingerprint.
        mock_s3.head_object.return_value = {'Metadata': {'coremodified': 'v1-old'}}
        mock_s3.get_object.return_value = {'Body': MagicMock(read=lambda: chart.encode())}
        mock_s3.generate_presigned_url.return_value = _make_presigned_url(song, 'bf')

        mock_transpose = MagicMock(return_value=chart)

        with patch.object(self.app, 'firestore_db', MagicMock()), \
             patch.object(self.app, 'get_published_song', return_value=mock_song_doc), \
             patch.object(self.app, 's3_client', mock_s3), \
             patch.object(self.app, 'WEASYPRINT_AVAILABLE', True), \
             patch.object(self.app, 'transpose_content', mock_transpose), \
             patch.object(self.app, 'chart_content_to_pdf_bytes', return_value=(b'%PDF', 1, None)):
            resp = self.client.post(
                '/api/v2/generate',
                json={'song': song, 'concert_key': 'bf'},
                content_type='application/json',
            )

        self.assertEqual(resp.status_code, 200)
        # Stale hit fell through to regeneration rather than serving the old PDF.
        mock_transpose.assert_called_once()
        # The re-uploaded PDF is stamped with the current fingerprint.
        put_kwargs = mock_s3.put_object.call_args.kwargs
        self.assertEqual(put_kwargs['Metadata'], {'coreModified': 'v2-new'})

    def test_matching_metadata_serves_cache(self):
        song = 'Monday Comes too Early'

        mock_song_doc = {
            'format': 'barstock',
            'defaultKey': 'af',
            'coreFiles': [],
            'availableParams': [],
            'coreModified': 'v2-new',
        }
        presigned = _make_presigned_url(song, 'bf')

        mock_s3 = MagicMock()
        mock_s3.head_object.return_value = {'Metadata': {'coremodified': 'v2-new'}}
        mock_s3.generate_presigned_url.return_value = presigned

        with patch.object(self.app, 'firestore_db', MagicMock()), \
             patch.object(self.app, 'get_published_song', return_value=mock_song_doc), \
             patch.object(self.app, 's3_client', mock_s3):
            resp = self.client.post(
                '/api/v2/generate',
                json={'song': song, 'concert_key': 'bf'},
                content_type='application/json',
            )

        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.data)
        self.assertTrue(data['cached'])
        self.assertEqual(data['url'], presigned)
        mock_s3.put_object.assert_not_called()


class TestBulkCachedKeysParser(unittest.TestCase):
    """Deep review 2026-07-12: the bulk /api/v2/cached-keys parser assumed a
    4-segment filename but the generate path writes 5-6 segments
    ({slug}-{key}-{trans}-{clef}-{octave}[-{p_hash}]), so it matched nothing
    current. Endpoint is live (iOS BrowseView), so it must parse the real names."""

    def setUp(self):
        import app as _app
        self.app = _app
        self.client = signed_in_client(self, _app)

    def _run(self, keys, transposition='Bb', clef='treble'):
        mock_s3 = MagicMock()
        paginator = MagicMock()
        paginator.paginate.return_value = [
            {'Contents': [{'Key': k} for k in keys]}
        ]
        mock_s3.get_paginator.return_value = paginator
        with patch.object(self.app, 's3_client', mock_s3):
            resp = self.client.get(
                f'/api/v2/cached-keys?transposition={transposition}&clef={clef}'
            )
        return resp

    def test_parses_five_and_six_segment_names(self):
        keys = [
            'generated/502-blues-a-Bb-treble-0.pdf',        # 5-seg, octave 0
            'generated/502-blues-bf-Bb-treble-0-abc123.pdf',  # 6-seg, p_hash tail
            'generated/autumn-leaves-ef-Bb-treble--1.pdf',   # hyphenated slug + negative octave
            'generated/502-blues-c-Eb-treble-0.pdf',         # different transposition → excluded
            'generated/502-blues-d-Bb-bass-0.pdf',           # different clef → excluded
        ]
        resp = self._run(keys, transposition='Bb', clef='treble')
        self.assertEqual(resp.status_code, 200)
        cached = json.loads(resp.data)['cached_keys']
        self.assertEqual(sorted(cached.get('502-blues', [])), ['a', 'bf'])
        self.assertEqual(cached.get('autumn-leaves'), ['ef'])


def _fake_uuid_module(*hexes):
    """Stand-in for app.py's `uuid` reference with a scripted uuid4() sequence.

    Patching the module attribute (rather than uuid.uuid4 itself) keeps the
    stdlib module untouched for everything else running in the process.
    """
    seq = list(hexes)

    def uuid4():
        return SimpleNamespace(hex=seq.pop(0))

    return SimpleNamespace(uuid4=uuid4)


class _CompilePathHarness(unittest.TestCase):
    """Drives POST /api/v2/generate all the way into the LilyPond compile path.

    The S3 HEAD misses, `subprocess.run` is replaced by a scripted fake that
    writes whatever artifacts the scenario wants, and GENERATED_DIR is a temp
    dir so the assertions can look at real files on disk.

    pdf_concurrency.NATIVE_PDF_SEMAPHORE is disabled here: the nested-request test runs
    request B inside request A's compile on one thread to stand in for two
    worker PROCESSES, which each have their own semaphore in production.
    TestNativePdfSemaphore covers the semaphore itself.

    Request is fixed so the cache identity is known exactly:
    'All of Me' / c / C / treble / octave 0 → file_base 'all-of-me-c-C-treble-0'.
    """

    FILE_BASE = 'all-of-me-c-C-treble-0'
    REQUEST_JSON = {'song': 'All of Me', 'concert_key': 'c',
                    'transposition': 'C', 'clef': 'treble'}
    AVAILABLE_PARAMS = ()  # the song doc's availableParams

    def setUp(self):
        import app as _app
        self.app = _app
        self.client = signed_in_client(self, _app)
        self._tmp = tempfile.TemporaryDirectory()
        self.generated = Path(self._tmp.name)
        self.compile_targets = []  # the `-o Generated/<base>` bases, in order

    def tearDown(self):
        self._tmp.cleanup()

    def _fake_subprocess(self, on_run=None, write_pdf=True, write_midi=False, stderr=''):
        """A subprocess stand-in exposing just what app.py touches."""
        def run(cmd, **kwargs):
            base = cmd[cmd.index('-o') + 1].split('/')[-1]
            self.compile_targets.append(base)
            if write_pdf:
                (self.generated / f'{base}.pdf').write_bytes(b'%PDF-1.4 fake')
            if write_midi:
                (self.generated / f'{base}.midi').write_bytes(b'MThd')
            if on_run is not None:
                on_run(base)
            return SimpleNamespace(returncode=0, stdout='', stderr=stderr)

        return SimpleNamespace(run=run, TimeoutExpired=subprocess.TimeoutExpired)

    def _post(self, fake_subprocess, nonces=('aaaaaaaa',), s3=True, capture_stdout=False):
        mock_song_doc = {
            'format': 'standard',
            'coreFiles': ['core/AllOfMe.ly'],
            'availableParams': list(self.AVAILABLE_PARAMS),
            'coreModified': 'abc123',
        }

        mock_s3 = None
        if s3:
            from botocore.exceptions import ClientError
            mock_s3 = MagicMock()
            mock_s3.head_object.side_effect = ClientError(
                {'Error': {'Code': '404'}}, 'HeadObject')
            mock_s3.generate_presigned_url.return_value = 'https://s3.example.com/x.pdf'

        mock_db = MagicMock()
        mock_db.get_include_version.return_value = 'v1'
        mock_db.get_song_by_title.return_value = {'whatkey_octave': 0}

        def do_post():
            return self.client.post(
                '/api/v2/generate',
                json=self.REQUEST_JSON,
                content_type='application/json',
            )

        buf = io.StringIO()
        with patch.object(self.app, 'firestore_db', MagicMock()), \
             patch.object(self.app, 'get_published_song', return_value=mock_song_doc), \
             patch.object(self.app, 's3_client', mock_s3), \
             patch.object(self.app, 'db', mock_db), \
             patch.object(self.app, 'GENERATED_DIR', self.generated), \
             patch.object(self.app, 'CROP_DETECTION_AVAILABLE', False), \
             patch.object(self.app, 'subprocess', fake_subprocess), \
             patch.object(self.app.pdf_concurrency, 'NATIVE_PDF_SEMAPHORE', nullcontext()), \
             patch.object(self.app, 'uuid', _fake_uuid_module(*nonces)):
            if capture_stdout:
                with redirect_stdout(buf):
                    resp = do_post()
            else:
                resp = do_post()
        return resp, mock_s3, buf.getvalue()

    def _names(self):
        return sorted(p.name for p in self.generated.iterdir())


class TestConcurrentCompilePaths(_CompilePathHarness):
    """The compile path is deterministic by design — file_base IS the cache
    identity — so two workers racing the same stale-cache miss computed the
    same local .ly/.pdf paths, compiled into each other, and the loser 500'd
    when the winner's cleanup deleted the shared PDF. Scratch names now carry a
    per-request nonce; the S3 key must NOT."""

    def test_two_generates_use_distinct_scratch_paths_same_s3_key(self):
        first, s3_first, _ = self._post(self._fake_subprocess(), nonces=('aaaaaaaa',))
        second, s3_second, _ = self._post(self._fake_subprocess(), nonces=('bbbbbbbb',))

        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 200)

        base_a, base_b = self.compile_targets
        self.assertNotEqual(base_a, base_b)
        self.assertEqual(base_a, f'{self.FILE_BASE}-aaaaaaaa')
        self.assertEqual(base_b, f'{self.FILE_BASE}-bbbbbbbb')

        # Cache identity is untouched: same S3 object key for both requests.
        key_a = s3_first.upload_file.call_args.args[2]
        key_b = s3_second.upload_file.call_args.args[2]
        self.assertEqual(key_a, key_b)
        self.assertEqual(key_a, f'generated/{self.FILE_BASE}.pdf')
        # ...and the same key the HEAD probe looked for.
        self.assertEqual(s3_first.head_object.call_args.kwargs['Key'], key_a)

    def test_second_request_completing_mid_compile_does_not_break_the_first(self):
        """The production incident, reproduced end to end.

        Two workers miss the same stale cache and both compile. The one that
        finishes first uploads and deletes its scratch files. Before the nonce
        those were the OTHER request's files too, so the loser hit
        `if not pdf_path.exists()` and returned a bare 500. Here request B runs
        to completion — upload and cleanup included — in the middle of request
        A's compile; A must still find its own PDF."""
        nested = {}

        def run_request_b(_a_base):
            if nested:
                return  # the nested request re-enters this fake; don't recurse
            nested['pending'] = True
            nested['resp'] = self.client.post(
                '/api/v2/generate', json=self.REQUEST_JSON,
                content_type='application/json')

        resp, _, _ = self._post(
            self._fake_subprocess(on_run=run_request_b, write_midi=True),
            nonces=('aaaaaaaa', 'bbbbbbbb'),
        )

        # The loser of the race still gets its PDF — this is the 500 that hit
        # production, so it is asserted before anything else.
        self.assertEqual(resp.status_code, 200, json.loads(resp.data))
        self.assertEqual(nested['resp'].status_code, 200)
        self.assertFalse(json.loads(resp.data)['cached'])
        # Both requests compiled, under distinct scratch bases.
        self.assertEqual(
            self.compile_targets,
            [f'{self.FILE_BASE}-aaaaaaaa', f'{self.FILE_BASE}-bbbbbbbb'],
        )
        # Each cleaned up after itself — wrapper, PDF and the midi sibling.
        self.assertEqual(self._names(), [])

    def test_failed_compile_leaves_no_scratch_behind(self):
        resp, _, _ = self._post(
            self._fake_subprocess(write_pdf=False, stderr='x.ly:3:1: error: syntax error'),
            nonces=('aaaaaaaa',),
        )
        self.assertEqual(resp.status_code, 500)
        self.assertEqual(self._names(), [])

    def test_timeout_leaves_no_scratch_behind(self):
        def blow_up(cmd, **kwargs):
            (self.generated / f"{cmd[cmd.index('-o') + 1].split('/')[-1]}.pdf").write_bytes(b'partial')
            raise subprocess.TimeoutExpired(cmd, 60)

        fake = SimpleNamespace(run=blow_up, TimeoutExpired=subprocess.TimeoutExpired)
        resp, _, _ = self._post(fake, nonces=('aaaaaaaa',))
        self.assertEqual(resp.status_code, 500)
        self.assertIn('timed out', json.loads(resp.data)['error'])
        # Including the half-written PDF — exactly the file that must never
        # reach S3 under a valid includeVersion.
        self.assertEqual(self._names(), [])

    def test_local_fallback_keeps_its_own_pdf_only(self):
        """No S3: the response points at the PDF on disk, so cleanup must spare
        it — and only it. The URL carries the nonce, so two racing requests get
        two distinct local files."""
        resp, _, _ = self._post(
            self._fake_subprocess(write_midi=True), nonces=('aaaaaaaa',), s3=False)

        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.data)
        # ?title= drives a readable Content-Disposition on the /generated
        # route (pdf_filename.content_disposition) — it's a query string, not
        # part of the on-disk filename or any cache identity.
        self.assertEqual(data['url'], f'/generated/{self.FILE_BASE}-aaaaaaaa.pdf?title=All%20of%20Me')
        self.assertEqual(self._names(), [f'{self.FILE_BASE}-aaaaaaaa.pdf'])


class TestEngravingDateOnCompile(_CompilePathHarness):
    """#232: a compile writes today's Pacific date into the wrapper's `now`
    line and stamps the upload `engravedOn`, the stamp that tells a dated PDF
    from one drawn before the wrapper wrote the date."""

    def test_wrapper_and_upload_carry_the_same_date(self):
        wrappers = []

        def read_wrapper(base):
            wrappers.append((self.generated / f'{base}.ly').read_text())

        clock = datetime(2026, 11, 24, 7, 30, tzinfo=timezone.utc)  # 23:30 on the 23rd, Pacific
        with patch.object(self.app, '_engraving_clock', return_value=clock):
            resp, s3, _ = self._post(self._fake_subprocess(on_run=read_wrapper))

        self.assertEqual(resp.status_code, 200, json.loads(resp.data))
        self.assertIn('\nnow = "2026-11-23"\n', wrappers[0])
        metadata = s3.upload_file.call_args.kwargs['ExtraArgs']['Metadata']
        self.assertEqual(metadata['engravedOn'], '2026-11-23')

    def test_a_cached_pdf_without_the_stamp_is_drawn_again(self):
        # A HEAD hit on a PDF cached before the wrapper wrote the date (no stamp).
        mock_song_doc = {'format': 'standard', 'coreFiles': ['core/AllOfMe.ly'],
                         'availableParams': [], 'coreModified': 'abc123'}
        mock_s3 = MagicMock()
        mock_s3.head_object.return_value = {'Metadata': {'includeversion': 'v1', 'coremodified': 'abc123'}}
        mock_s3.generate_presigned_url.return_value = 'https://s3.example.com/x.pdf'
        mock_db = MagicMock()
        mock_db.get_include_version.return_value = 'v1'
        mock_db.get_song_by_title.return_value = {'whatkey_octave': 0}
        with patch.object(self.app, 'firestore_db', MagicMock()), \
             patch.object(self.app, 'get_published_song', return_value=mock_song_doc), \
             patch.object(self.app, 's3_client', mock_s3), \
             patch.object(self.app, 'db', mock_db), \
             patch.object(self.app, 'GENERATED_DIR', self.generated), \
             patch.object(self.app, 'CROP_DETECTION_AVAILABLE', False), \
             patch.object(self.app, 'subprocess', self._fake_subprocess()), \
             patch.object(self.app.pdf_concurrency, 'NATIVE_PDF_SEMAPHORE', nullcontext()), \
             patch.object(self.app, 'uuid', _fake_uuid_module('aaaaaaaa')):
            resp = self.client.post('/api/v2/generate', json=self.REQUEST_JSON, content_type='application/json')

        self.assertEqual(resp.status_code, 200)
        self.assertFalse(json.loads(resp.data)['cached'])
        self.assertIn('engravedOn', mock_s3.upload_file.call_args.kwargs['ExtraArgs']['Metadata'])


class TestStringParamsEscapedOnCompile(_CompilePathHarness):
    """A string param reaches the wrapper as one LilyPond string literal: a
    quote or backslash in the value is escaped, and a plain value is written
    as sent."""

    AVAILABLE_PARAMS = ('lyricsLanguage',)

    def _wrapper_for(self, value):
        wrappers = []

        def read_wrapper(base):
            wrappers.append((self.generated / f'{base}.ly').read_text())

        self.REQUEST_JSON = {**_CompilePathHarness.REQUEST_JSON, 'params': {'lyricsLanguage': value}}
        resp, _, _ = self._post(self._fake_subprocess(on_run=read_wrapper))
        self.assertEqual(resp.status_code, 200, json.loads(resp.data))
        return wrappers[0]

    def test_a_quote_and_a_backslash_stay_inside_the_string(self):
        wrapper = self._wrapper_for('fr"\n\\include "x.ly')
        self.assertIn('lyricsLanguage = "fr\\"\n\\\\include \\"x.ly"\n', wrapper)
        # The Core include stays the wrapper's only \include besides english.ly.
        self.assertEqual(wrapper.count('\n\\include "'), 2)

    def test_a_plain_value_is_written_as_sent(self):
        self.assertIn('\nlyricsLanguage = "french"\n', self._wrapper_for('french'))


class TestGenerateFailureLogging(_CompilePathHarness):
    """GENERATE_LOG dropped the response body, so a 500 was indistinguishable
    from a 400 or a timeout — which is why the concurrent-compile race left no
    trace at all in production logs."""

    def _generate_log_lines(self, stdout):
        lines = []
        for line in stdout.splitlines():
            if line.startswith('GENERATE_LOG '):
                lines.append(json.loads(line.split(' ', 1)[1]))
        return lines

    def test_compile_failure_logs_error_and_details(self):
        stderr = 'Generated/x.ly:3:1: error: unexpected \\score'
        resp, _, out = self._post(
            self._fake_subprocess(write_pdf=False, stderr=stderr),
            nonces=('aaaaaaaa',),
            capture_stdout=True,
        )
        self.assertEqual(resp.status_code, 500)

        logs = self._generate_log_lines(out)
        self.assertEqual(len(logs), 1)
        entry = logs[0]
        self.assertEqual(entry['status'], 500)
        self.assertEqual(entry['error'], 'LilyPond compilation failed')
        self.assertIn('unexpected', entry['details'])
        self.assertEqual(entry['title'], 'All of Me')

    def test_timeout_logs_its_reason(self):
        def blow_up(cmd, **kwargs):
            raise subprocess.TimeoutExpired(cmd, 60)

        fake = SimpleNamespace(run=blow_up, TimeoutExpired=subprocess.TimeoutExpired)
        resp, _, out = self._post(fake, nonces=('aaaaaaaa',), capture_stdout=True)
        self.assertEqual(resp.status_code, 500)

        entry = self._generate_log_lines(out)[0]
        self.assertIn('timed out', entry['error'])

    def test_log_line_stays_single_line_json(self):
        # Multi-line LilyPond stderr must not break the one-record-per-line
        # contract that `fly logs | grep GENERATE_LOG` depends on.
        stderr = 'a.ly:1:1: error: one\nb.ly:2:1: error: two\nc.ly:3:1: error: three'
        _, _, out = self._post(
            self._fake_subprocess(write_pdf=False, stderr=stderr),
            nonces=('aaaaaaaa',),
            capture_stdout=True,
        )
        raw = [l for l in out.splitlines() if l.startswith('GENERATE_LOG ')]
        self.assertEqual(len(raw), 1)
        entry = json.loads(raw[0].split(' ', 1)[1])
        self.assertIn('one', entry['details'])
        self.assertIn('three', entry['details'])

    def test_success_logs_no_error_fields(self):
        resp, _, out = self._post(
            self._fake_subprocess(), nonces=('aaaaaaaa',), capture_stdout=True)
        self.assertEqual(resp.status_code, 200)
        entry = self._generate_log_lines(out)[0]
        self.assertEqual(entry['status'], 200)
        self.assertNotIn('error', entry)
        self.assertNotIn('details', entry)


class TestCleanupArtifactMatching(unittest.TestCase):
    """_cleanup_compile_artifacts matches by EXACT suffix, never by prefix:
    file_base already ends in an 8-hex params_hash, so one request's
    compile_base can be a prefix of another's."""

    def setUp(self):
        import app as _app
        self.app = _app
        self._tmp = tempfile.TemporaryDirectory()
        self.generated = Path(self._tmp.name)

    def tearDown(self):
        self._tmp.cleanup()

    def test_prefix_sharing_bases_are_not_collateral(self):
        mine = 'all-of-me-c-C-treble-0-deadbeef'
        # Another request whose params_hash happens to equal my nonce.
        theirs = f'{mine}-12345678'
        for base in (mine, theirs):
            for suffix in ('.ly', '.pdf', '.midi'):
                (self.generated / f'{base}{suffix}').write_text('x')

        with patch.object(self.app, 'GENERATED_DIR', self.generated):
            self.app._cleanup_compile_artifacts(mine)

        left = sorted(p.name for p in self.generated.iterdir())
        self.assertEqual(left, sorted(f'{theirs}{s}' for s in ('.ly', '.pdf', '.midi')))

    def test_keep_suffixes_spares_only_that_extension(self):
        base = 'song-c-C-treble-0-abcd1234'
        for suffix in ('.ly', '.pdf', '.midi'):
            (self.generated / f'{base}{suffix}').write_text('x')

        with patch.object(self.app, 'GENERATED_DIR', self.generated):
            self.app._cleanup_compile_artifacts(base, keep_suffixes=('.pdf',))

        self.assertEqual([p.name for p in self.generated.iterdir()], [f'{base}.pdf'])

    def test_missing_files_are_not_an_error(self):
        with patch.object(self.app, 'GENERATED_DIR', self.generated):
            self.app._cleanup_compile_artifacts('never-existed-00000000')


class TestNativePdfSemaphore(unittest.TestCase):
    """gthread workers run requests concurrently; pdf_concurrency.NATIVE_PDF_SEMAPHORE
    keeps LilyPond (and PyMuPDF/WeasyPrint) at the old per-worker cap."""

    def test_two_concurrent_compiles_serialise(self):
        import threading
        import app as _app

        first_entered = threading.Event()
        release_first = threading.Event()
        lock = threading.Lock()
        entries = []  # order in which callers entered subprocess.run
        active = [0]
        max_active = [0]

        def blocking_run(cmd, **kwargs):
            with lock:
                entries.append(threading.current_thread().name)
                active[0] += 1
                max_active[0] = max(max_active[0], active[0])
            try:
                if threading.current_thread().name == 'first':
                    first_entered.set()
                    release_first.wait(5)
                return SimpleNamespace(returncode=1, stdout='', stderr='')
            finally:
                with lock:
                    active[0] -= 1

        fake_subprocess = SimpleNamespace(run=blocking_run,
                                          TimeoutExpired=subprocess.TimeoutExpired)
        results = {}

        import render_lilypond

        with tempfile.TemporaryDirectory() as tmp, \
             patch.object(_app.pdf_concurrency, 'NATIVE_PDF_SEMAPHORE', threading.BoundedSemaphore(1)), \
             patch.object(render_lilypond, 'subprocess', fake_subprocess):

            def call(name):
                results[name] = render_lilypond.render_core_to_pdf_bytes(
                    'refrainKey = c', concert_key='c', clef='treble', octave_offset=0,
                    instrument='Standard Key', params=None, lilypond_data_dir=Path(tmp),
                    generate_wrapper_content=lambda *a, **k: '% wrapper',
                    semaphore=_app.pdf_concurrency.NATIVE_PDF_SEMAPHORE)

            t1 = threading.Thread(target=call, args=('first',), name='first')
            t1.start()
            self.assertTrue(first_entered.wait(5), 'first compile never reached subprocess')

            t2 = threading.Thread(target=call, args=('second',), name='second')
            t2.start()
            # Give the second caller ample time to (wrongly) enter the subprocess.
            t2.join(0.5)
            self.assertTrue(t2.is_alive(), 'second compile should be waiting on the semaphore')
            self.assertEqual(entries, ['first'])

            release_first.set()
            t1.join(5)
            t2.join(5)

        self.assertFalse(t1.is_alive() or t2.is_alive())
        self.assertEqual(entries, ['first', 'second'])
        self.assertEqual(max_active[0], 1)
        # Both compiles "failed" (no PDF written) and returned normally.
        self.assertEqual(results['first'], (None, 'Compilation failed'))
        self.assertEqual(results['second'], (None, 'Compilation failed'))


if __name__ == '__main__':
    unittest.main()
