"""Tests for readable PDF filenames on download/save.

Web already ships readable export filenames (pdfFilenameLogic.ts, commit
523c2ea). This is the backend half: /api/v2/generate's presigned S3 URLs and
the local-fallback /generated/<file> route should carry a Content-Disposition
naming the file after the song title, so a browser's "Save As" / print-to-PDF
flow doesn't hand the user a hash or slug.

Two layers:
  TestContentDispositionHelper - pure unit tests on pdf_filename.py, including
    every title in tests/fixtures/tricky-titles.json (shared with the two web
    suites — see test_tricky_titles.py for the fixture's own rationale).
  TestGenerate*Disposition - the presigned-URL and local-fallback endpoints
    actually pass a title-derived disposition through, via a mocked S3
    client's generate_presigned_url call args.

Hermetic: no network, no S3, no catalog.db.
"""
import json
import os
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ.setdefault('GOOGLE_APPLICATION_CREDENTIALS', '')

from signed_in import signed_in_client  # noqa: E402

FIXTURE = Path(__file__).parent / 'fixtures' / 'tricky-titles.json'


def load_titles():
    with open(FIXTURE, encoding='utf-8') as f:
        return [row['title'] for row in json.load(f)['titles']]


def _make_presigned_url(song, key):
    return f'https://s3.example.com/{song}-{key}.pdf'


class TestContentDispositionHelper(unittest.TestCase):
    """pdf_filename.content_disposition and sanitize_filename_part."""

    def setUp(self):
        from pdf_filename import content_disposition, sanitize_filename_part
        self.content_disposition = content_disposition
        self.sanitize = sanitize_filename_part
        self.titles = load_titles()

    def test_fixture_is_not_empty(self):
        self.assertGreater(len(self.titles), 0)

    def test_reserved_chars_become_dash(self):
        self.assertEqual(self.sanitize('Always (3/4)'), 'Always (3-4)')
        # A trailing '?' becomes a trailing '-', which the edge-dash trim then
        # drops entirely — mirrors sanitizeFilenamePart.ts exactly.
        self.assertEqual(self.sanitize('How Long?'), 'How Long')
        self.assertEqual(self.sanitize('A:B*C?D<E>F|G"H\\I'), 'A-B-C-D-E-F-G-H-I')

    def test_apostrophes_spaces_accents_survive(self):
        # Song identity is the title string (CLAUDE.md) - none of these are
        # filesystem-reserved, so they must pass through untouched.
        self.assertEqual(self.sanitize("'Deed I Do"), "'Deed I Do")
        self.assertEqual(self.sanitize('Água de Beber'), 'Água de Beber')

    def test_collapses_adjacent_reserved_runs(self):
        self.assertEqual(self.sanitize('A???B'), 'A-B')

    def test_empty_or_pure_punctuation_falls_back(self):
        self.assertEqual(self.sanitize(''), 'Chart')
        self.assertEqual(self.sanitize('???'), 'Chart')
        self.assertEqual(self.sanitize(None), 'Chart')
        self.assertEqual(self.sanitize('???', fallback='preview'), 'preview')

    def test_dangling_edge_dashes_trimmed(self):
        self.assertEqual(self.sanitize('/leading'), 'leading')
        self.assertEqual(self.sanitize('trailing/'), 'trailing')

    def test_content_disposition_shape(self):
        header = self.content_disposition('All of Me')
        self.assertTrue(header.startswith('inline; filename="All of Me.pdf"; '))
        self.assertIn("filename*=UTF-8''All%20of%20Me.pdf", header)

    def test_content_disposition_custom_type_and_ext(self):
        header = self.content_disposition('Setlist', ext='pdf', disposition='attachment')
        self.assertTrue(header.startswith('attachment; filename='))

    def test_agua_de_beber_encoding(self):
        # The canonical accented-title regression case (#282-adjacent report,
        # tests/fixtures/tricky-titles.json). Á is U+00C1 -> UTF-8 C3 81.
        header = self.content_disposition('Água de Beber (Water to Drink)')
        # ASCII fallback: diacritics stripped via NFD, parens/space kept
        # (parens are not filesystem-reserved).
        self.assertIn('filename="Agua de Beber (Water to Drink).pdf"', header)
        # RFC 5987 extended form: exact title, percent-encoded UTF-8 bytes.
        self.assertIn(
            "filename*=UTF-8''%C3%81gua%20de%20Beber%20%28Water%20to%20Drink%29.pdf",
            header,
        )

    def test_every_tricky_title_produces_a_well_formed_header(self):
        for title in self.titles:
            with self.subTest(title=title):
                header = self.content_disposition(title)
                # No raw CR/LF/quote-breaking content — a real HTTP header value.
                self.assertNotIn('\n', header)
                self.assertNotIn('\r', header)
                self.assertTrue(header.startswith(('inline; filename="', 'attachment; filename="')))
                self.assertIn("filename*=UTF-8''", header)
                # ASCII fallback filename must actually be ASCII (Latin-1-safe
                # is necessary but ASCII is what we produce and is a superset
                # test we can make without pulling in Latin-1 edge cases).
                fallback_start = header.index('filename="') + len('filename="')
                fallback_end = header.index('"', fallback_start)
                fallback_name = header[fallback_start:fallback_end]
                fallback_name.encode('ascii')  # raises if non-ASCII slipped through

    def test_non_ascii_title_never_collapses_to_pure_fallback(self):
        # Every tricky-title fixture entry has real characters beyond the
        # ones sanitize_filename_part touches, so none should hit the
        # "sanitized away to nothing" fallback path.
        for title in self.titles:
            with self.subTest(title=title):
                self.assertNotEqual(self.sanitize(title), 'Chart')


class TestGenerateLilypondDispositionHeader(unittest.TestCase):
    """/api/v2/generate (LilyPond cache-hit path) presigns with a readable
    ResponseContentDisposition."""

    def setUp(self):
        import app as _app
        self.app = _app
        self.client = signed_in_client(self, _app)

    def test_cache_hit_presign_carries_title_disposition(self):
        song = 'Água de Beber'
        key = 'c'

        mock_song_doc = {
            'format': 'standard',
            'coreFiles': ['core/AguaDeBeber.ly'],
            'availableParams': [],
            'coreModified': 'abc123',
        }
        presigned = _make_presigned_url(song, key)

        mock_s3 = MagicMock()
        mock_s3.head_object.return_value = {
            'Metadata': {'includeversion': 'v1', 'coremodified': 'abc123', 'engravedon': '2026-11-23'}
        }
        mock_s3.generate_presigned_url.return_value = presigned

        mock_db = MagicMock()
        mock_db.get_include_version.return_value = 'v1'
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
        _, kwargs = mock_s3.generate_presigned_url.call_args
        params = kwargs['Params']
        self.assertIn('ResponseContentDisposition', params)
        disposition = params['ResponseContentDisposition']
        # ASCII fallback (accents transliterated) + RFC 5987 extended form
        # (exact title, percent-encoded UTF-8) — see test_agua_de_beber_encoding
        # for the byte-level pin.
        self.assertIn('filename="Agua de Beber.pdf"', disposition)
        self.assertIn("filename*=UTF-8''%C3%81gua%20de%20Beber.pdf", disposition)

        # Cache identity untouched: only the Bucket/Key the head_object HEAD
        # already validated are used to look the object up; the disposition
        # is a presign-time addition, not part of what got HEAD'd.
        head_kwargs = mock_s3.head_object.call_args.kwargs
        self.assertEqual(head_kwargs.get('Key') or mock_s3.head_object.call_args.args[1],
                          params['Key'])

    def test_local_fallback_url_carries_title_query_param(self):
        song = "'Deed I Do"
        key = 'c'

        mock_song_doc = {
            'format': 'standard',
            'coreFiles': ['core/DeedIDo.ly'],
            'availableParams': [],
            'coreModified': None,
        }
        mock_db = MagicMock()
        mock_db.get_include_version.return_value = None
        mock_db.get_song_by_title.return_value = {'whatkey_octave': 0}

        with patch.object(self.app, 'firestore_db', MagicMock()), \
             patch.object(self.app, 'get_published_song', return_value=mock_song_doc), \
             patch.object(self.app, 's3_client', None), \
             patch.object(self.app, 'db', mock_db), \
             patch.object(self.app, 'subprocess') as mock_subprocess, \
             patch.object(self.app, 'CROP_DETECTION_AVAILABLE', False):

            def fake_run(*args, **kwargs):
                # Simulate lilypond writing the expected output PDF.
                out_flag_index = args[0].index('-o')
                out_prefix = args[0][out_flag_index + 1]
                pdf_path = self.app.LILYPOND_DATA_DIR / f'{out_prefix}.pdf'
                pdf_path.parent.mkdir(parents=True, exist_ok=True)
                pdf_path.write_bytes(b'%PDF-1.4 fake')
                return MagicMock(stderr='', returncode=0)

            mock_subprocess.run.side_effect = fake_run
            mock_subprocess.TimeoutExpired = Exception

            resp = self.client.post(
                '/api/v2/generate',
                json={'song': song, 'concert_key': key, 'transposition': 'C', 'clef': 'treble'},
                content_type='application/json',
            )

        try:
            self.assertEqual(resp.status_code, 200)
            data = json.loads(resp.data)
            self.assertIn('/generated/', data['url'])
            self.assertIn('title=', data['url'])
            self.assertIn("%27Deed%20I%20Do", data['url'])
        finally:
            # Clean up whatever the local-fallback branch wrote to disk.
            for p in self.app.GENERATED_DIR.glob("*Deed*"):
                p.unlink(missing_ok=True)


class TestServeGeneratedDisposition(unittest.TestCase):
    """GET /generated/<file>?title=... (local dev fallback route)."""

    def setUp(self):
        import app as _app
        self.app = _app
        self.client = signed_in_client(self, _app)
        self.app.GENERATED_DIR.mkdir(parents=True, exist_ok=True)
        self.pdf_path = self.app.GENERATED_DIR / '_test_serve_generated.pdf'
        self.pdf_path.write_bytes(b'%PDF-1.4 fake')

    def tearDown(self):
        self.pdf_path.unlink(missing_ok=True)

    def test_title_query_param_sets_content_disposition(self):
        resp = self.client.get('/generated/_test_serve_generated.pdf?title=Água de Beber')
        self.assertEqual(resp.status_code, 200)
        disposition = resp.headers['Content-Disposition']
        self.assertIn('filename="Agua de Beber.pdf"', disposition)
        self.assertIn("filename*=UTF-8''%C3%81gua%20de%20Beber.pdf", disposition)

    def test_no_title_param_leaves_flask_default_disposition(self):
        # send_from_directory sets its own Content-Disposition from the raw
        # on-disk filename by default; without ?title= we must not clobber it
        # with a made-up name.
        resp = self.client.get('/generated/_test_serve_generated.pdf')
        self.assertEqual(resp.status_code, 200)
        self.assertIn('_test_serve_generated.pdf', resp.headers.get('Content-Disposition', ''))
        self.assertNotIn('filename*=', resp.headers.get('Content-Disposition', ''))


class TestGenerateBarstockDispositionHeader(unittest.TestCase):
    """Barstock default-key and transposed presigns also carry the title."""

    def setUp(self):
        import app as _app
        self.app = _app
        self.client = signed_in_client(self, _app)

    def test_default_key_presign_carries_title_disposition(self):
        song = 'Sway (¿Quién será?)'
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
        _, kwargs = mock_s3.generate_presigned_url.call_args
        params = kwargs['Params']
        self.assertIn('ResponseContentDisposition', params)
        self.assertIn('.pdf"', params['ResponseContentDisposition'])
        self.assertIn("filename*=UTF-8''", params['ResponseContentDisposition'])


if __name__ == '__main__':
    unittest.main()
