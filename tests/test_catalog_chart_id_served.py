"""chart_id / chart_sha256 travel catalog.db -> publishedSongs -> /api/v2/catalog (stage 2)."""
import json
import os
import sqlite3
import tempfile
import unittest
from unittest.mock import MagicMock, patch

os.environ.setdefault('USE_S3', 'false')
os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ.setdefault('GOOGLE_APPLICATION_CREDENTIALS', '')

import app as _app  # noqa: E402
import db as _db  # noqa: E402


class FirestoreDocToCatalog(unittest.TestCase):
    def test_firestore_song_from_catalog_carries_identity(self):
        doc = _app.firestore_song_from_catalog({
            'title': 'All of Me', 'source': 'standard', 'default_key': 'c',
            'song_id': 's1', 'chart_id': 'neonscribe/all-of-me', 'chart_sha256': 'ab' * 32,
        })
        self.assertEqual(doc['chartId'], 'neonscribe/all-of-me')
        self.assertEqual(doc['chartSha256'], 'ab' * 32)

    def test_unminted_row_carries_none(self):
        doc = _app.firestore_song_from_catalog({'title': 'X', 'source': 'standard', 'default_key': 'c'})
        self.assertIsNone(doc['chartId'])
        self.assertIsNone(doc['chartSha256'])


def _doc(data):
    d = MagicMock()
    d.to_dict.return_value = data
    d.id = data['title']
    return d


class CatalogRoute(unittest.TestCase):
    def setUp(self):
        self.client = _app.app.test_client()

    def _songs_from_firestore(self, docs):
        fs = MagicMock()
        fs.collection.return_value.where.return_value.stream.return_value = [_doc(d) for d in docs]
        with patch.object(_app, 'firestore_db', fs):
            resp = self.client.get('/api/v2/catalog')
        self.assertEqual(resp.status_code, 200)
        return json.loads(resp.data)['songs']

    def test_catalog_serves_chart_id_from_firestore(self):
        songs = self._songs_from_firestore([
            {'title': 'All of Me', 'format': 'standard', 'defaultKey': 'c', 'songID': 's1',
             'chartId': 'neonscribe/all-of-me', 'chartSha256': 'ab' * 32, 'audiences': ['public']},
            {'title': 'Unminted', 'format': 'standard', 'defaultKey': 'c', 'songID': 's2', 'audiences': ['public']},
        ])
        by_title = {s['title']: s for s in songs}
        self.assertEqual(by_title['All of Me']['chart_id'], 'neonscribe/all-of-me')
        self.assertEqual(by_title['All of Me']['chart_sha256'], 'ab' * 32)
        self.assertNotIn('chart_id', by_title['Unminted'])
        self.assertNotIn('chart_sha256', by_title['Unminted'])

    def test_catalog_db_fallback_serves_chart_id(self):
        with tempfile.NamedTemporaryFile(suffix='.db', delete=False) as f:
            path = f.name
        try:
            conn = sqlite3.connect(path)
            conn.executescript("""
                CREATE TABLE songs (id INTEGER PRIMARY KEY, title TEXT UNIQUE NOT NULL, default_key TEXT,
                  composer TEXT, core_files TEXT, low_note_midi INTEGER, high_note_midi INTEGER, source TEXT,
                  core_modified TEXT, score_id TEXT, part_name TEXT, tempo_style TEXT, tempo_source TEXT,
                  tempo_bpm INTEGER, tempo_note_value INTEGER, time_signature TEXT, available_params TEXT,
                  song_id TEXT, chart_id TEXT, chart_sha256 TEXT);
                CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT);
                INSERT INTO songs (title, default_key, source, available_params, song_id, chart_id, chart_sha256)
                  VALUES ('All of Me', 'c', 'standard', '[]', 's1', 'neonscribe/all-of-me', 'abab');
                INSERT INTO metadata VALUES ('providers', '{}');
            """)
            conn.commit(); conn.close()
            saved = {n: getattr(_db, n) for n in dir(_db) if n.startswith('_has_') or n == '_db_path'}
            try:
                _db.init_db(path)
                with patch.object(_app, 'firestore_db', None):
                    resp = self.client.get('/api/v2/catalog')
            finally:
                for n, v in saved.items():
                    setattr(_db, n, v)
            song = json.loads(resp.data)['songs'][0]
            self.assertEqual(song['chart_id'], 'neonscribe/all-of-me')
            self.assertEqual(song['chart_sha256'], 'abab')
        finally:
            os.unlink(path)


if __name__ == '__main__':
    unittest.main()
