"""#882: every publishedSongs doc carries a stable `firstPublishedAt`.

The catalog sync rewrites the LilyPond rows from catalog.db on every changed
catalog. A new or unstamped doc takes the row's `first_committed_at` (the
Core's first git commit, built by build_catalog.py) or, when the row has none,
the sync time. A stamped doc moves earlier to `first_committed_at` and never
later, so the order of deploy and catalog rebuild does not matter: a sync-time
stamp written before the column existed is corrected when it arrives.
/api/v2/catalog serves the stamp as `first_published_at`.
"""
import json
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

os.environ.setdefault('USE_S3', 'false')
os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ.setdefault('GOOGLE_APPLICATION_CREDENTIALS', '')

import app as _app  # noqa: E402
import build_catalog  # noqa: E402
import db as _db  # noqa: E402


class CatalogDbColumn(unittest.TestCase):
    def _read(self, path):
        saved = {n: getattr(_db, n) for n in dir(_db) if n.startswith('_has_') or n == '_db_path'}
        try:
            _db.init_db(path)
            return {s['title']: s for s in _db.get_all_songs()}
        finally:
            for n, v in saved.items():
                setattr(_db, n, v)

    def test_insert_song_stores_first_committed_at_and_db_reads_it(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, 'catalog.db')
            conn = build_catalog.create_database(Path(path))
            build_catalog.insert_song(conn, {'title': 'Dated', 'default_key': 'c',
                                             'first_committed_at': '2019-05-05T10:00:00.000Z'})
            build_catalog.insert_song(conn, {'title': 'Undated', 'default_key': 'c'})
            conn.execute("INSERT INTO metadata (key, value) VALUES ('providers', '{}')")
            conn.commit(); conn.close()
            by_title = self._read(path)
        self.assertEqual(by_title['Dated']['first_committed_at'], '2019-05-05T10:00:00.000Z')
        self.assertIsNone(by_title['Undated']['first_committed_at'])

    def test_older_catalog_db_without_the_column_reads_none(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, 'catalog.db')
            conn = sqlite3.connect(path)
            conn.executescript("""
                CREATE TABLE songs (id INTEGER PRIMARY KEY, title TEXT UNIQUE NOT NULL, default_key TEXT,
                  composer TEXT, core_files TEXT, low_note_midi INTEGER, high_note_midi INTEGER, source TEXT,
                  core_modified TEXT, score_id TEXT, part_name TEXT, tempo_style TEXT, tempo_source TEXT,
                  tempo_bpm INTEGER, tempo_note_value INTEGER, time_signature TEXT, available_params TEXT);
                CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT);
                INSERT INTO songs (title, default_key, source, available_params) VALUES ('Old', 'c', 'standard', '[]');
            """)
            conn.commit(); conn.close()
            by_title = self._read(path)
        self.assertIsNone(by_title['Old']['first_committed_at'])


def _doc(data):
    d = MagicMock()
    d.to_dict.return_value = data
    d.id = data['title']
    return d


class CatalogListing(unittest.TestCase):
    def test_catalog_serves_first_published_at(self):
        fs = MagicMock()
        fs.collection.return_value.where.return_value.stream.return_value = [_doc(d) for d in [
            {'title': 'Stamped', 'format': 'standard', 'defaultKey': 'c', 'audiences': ['public'],
             'firstPublishedAt': '2026-11-06T17:00:00.000Z'},
            {'title': 'Written', 'format': 'barstock', 'defaultKey': 'c', 'audiences': ['public'],
             'chartContent': '| C |', 'firstPublishedAt': '2026-10-01T12:00:00.000Z'},
            {'title': 'Unstamped', 'format': 'standard', 'defaultKey': 'c', 'audiences': ['public']},
        ]]
        with patch.object(_app, 'firestore_db', fs):
            resp = _app.app.test_client().get('/api/v2/catalog')
        self.assertEqual(resp.status_code, 200)
        by_title = {s['title']: s for s in json.loads(resp.data)['songs']}
        self.assertEqual(by_title['Stamped']['first_published_at'], '2026-11-06T17:00:00.000Z')
        self.assertEqual(by_title['Written']['first_published_at'], '2026-10-01T12:00:00.000Z')
        self.assertNotIn('first_published_at', by_title['Unstamped'])

    def test_catalog_db_fallback_serves_first_published_at(self):
        """Firestore unavailable: the catalog.db row's first_committed_at is
        served as first_published_at, and the raw column is not."""
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'catalog.db'
            conn = build_catalog.create_database(path)
            build_catalog.insert_song(conn, {'title': 'Dated', 'default_key': 'c',
                                             'first_committed_at': '2019-05-05T10:00:00.000Z'})
            build_catalog.insert_song(conn, {'title': 'Undated', 'default_key': 'c'})
            conn.execute("INSERT INTO metadata (key, value) VALUES ('providers', '{}')")
            conn.commit(); conn.close()
            saved = {n: getattr(_db, n) for n in dir(_db) if n.startswith('_has_') or n == '_db_path'}
            try:
                _db.init_db(path)
                with patch.object(_app, 'firestore_db', None):
                    resp = _app.app.test_client().get('/api/v2/catalog')
            finally:
                for n, v in saved.items():
                    setattr(_db, n, v)
        self.assertEqual(resp.status_code, 200)
        by_title = {s['title']: s for s in json.loads(resp.data)['songs']}
        self.assertEqual(by_title['Dated']['first_published_at'], '2019-05-05T10:00:00.000Z')
        self.assertNotIn('first_published_at', by_title['Undated'])
        for song in by_title.values():
            self.assertNotIn('first_committed_at', song)


if __name__ == '__main__':
    unittest.main()
