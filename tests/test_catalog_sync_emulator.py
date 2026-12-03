"""The catalog sync against the real Python Firestore SDK; run under firebase
emulators:exec (demo project only).

The in-memory fake stores Python objects as they are, so it cannot show that a
row compares equal to itself after Firestore has serialised and returned it.
That is the whole claim behind "a second run writes nothing", so it is proved
here: rows with the nested values real rows carry, written and read back by the
real SDK, are compared by the sync's own row_changed and write_catalog_meta.

Needs only the standard library, firebase-admin and the repo's own modules; it
does not import `app` and does not depend on the working directory.
"""
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

from google.auth.credentials import AnonymousCredentials
from google.cloud import firestore

REPO = Path(__file__).resolve().parent.parent
if str(REPO) not in sys.path:
    sys.path.insert(0, str(REPO))

import build_catalog  # noqa: E402
import catalog_sync  # noqa: E402
import db  # noqa: E402
from tools import sync_catalog as sync_tool  # noqa: E402

PROJECT = 'demo-musicforge'
TITLES = ['All of Me', 'Body and Soul', 'Cherokee']
DB_STATE = ['_db_path'] + [n for n in dir(db) if n.startswith('_has_')]


def song_rows(composer_of=None):
    """Three rows. All of Me carries every nested value a real row can; Body and
    Soul is a public row with a chart identity; Cherokee is bare, so most of its
    fields are None."""
    composer_of = composer_of or {}
    rows = [
        {'title': 'All of Me', 'default_key': 'c', 'composer': 'Gerald Marks', 'whatkey_octave': -1,
         'core_files': ['All of Me.ly'], 'core_modified': '2026-01-02T03:04:05Z',
         'tempo_style': 'swing', 'tempo_source': 'core', 'tempo_bpm': 132, 'tempo_note_value': 4,
         'time_signature': '4/4', 'low_note_midi': 55, 'high_note_midi': 79,
         'has_lyrics': False,
         'available_params': ['key', 'octave', 'noIntro'],
         'available_options': {'toggles': ['noIntro', 'noOutro'],
                               'choices': {'singerGender': ['male', 'female'], 'clef': ['treble', 'bass']}},
         'presets': [{'name': 'Ballad', 'params': {'tempo': 66, 'noIntro': True}},
                     {'name': 'Up', 'params': {'tempo': 200, 'noIntro': False}}]},
        {'title': 'Body and Soul', 'default_key': 'df', 'composer': 'Johnny Green', 'public': True,
         'core_files': ['Body and Soul.ly', 'Body and Soul 2.ly'], 'whatkey_octave': 1,
         'song_id': 'song-123', 'chart_id': 'chart-456', 'chart_sha256': 'ab' * 32,
         'first_committed_at': '2025-03-04T05:06:07.123Z', 'available_params': ['key']},
        {'title': 'Cherokee', 'default_key': 'bf'},
    ]
    for row in rows:
        if row['title'] in composer_of:
            row['composer'] = composer_of[row['title']]
    return rows


class CatalogSyncEmulatorTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        host = os.environ.get('FIRESTORE_EMULATOR_HOST', '')
        if host not in ('127.0.0.1:8181', 'localhost:8181'):
            raise RuntimeError('Run with the Firestore emulator on loopback:8181')
        cls.db = firestore.Client(project=PROJECT, credentials=AnonymousCredentials())

    @classmethod
    def tearDownClass(cls):
        cls.db.close()

    def setUp(self):
        saved = {n: getattr(db, n) for n in DB_STATE}
        self.addCleanup(lambda: [setattr(db, n, v) for n, v in saved.items()])

        for snap in self.db.collection('publishedSongs').stream():
            snap.reference.delete()
        self.db.collection('_metadata').document('catalogSync').delete()
        self.db.collection('catalogMeta').document('current').delete()

        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.db_path = root / 'catalog.db'
        self._rebuild()
        self.wrappers = root / 'Wrappers'
        self.wrappers.mkdir()
        (self.wrappers / 'options.json').write_text(
            '[{"name": "noIntro", "type": "toggle", "description": "Skip the intro"}]')
        (self.wrappers / 'choices.json').write_text('[]')

    def _rebuild(self, composer_of=None, built_at='2026-11-09T16:51:00'):
        """(Re)build catalog.db with the three rows and point `db` at it."""
        conn = build_catalog.create_database(self.db_path)
        for row in song_rows(composer_of):
            build_catalog.insert_song(conn, row)
        conn.execute("INSERT INTO metadata (key, value) VALUES ('providers', ?)", (json.dumps({
            'standard': {'id': 'standard', 'name': 'Eric Royer', 'includeVersion': 'abc123'},
            'custom': {'id': 'custom', 'name': 'Custom Charts', 'includeVersion': 'abc123'},
        }),))
        if built_at is not None:
            conn.execute("INSERT INTO metadata (key, value) VALUES ('built_at', ?)", (built_at,))
        conn.commit()
        conn.close()
        db.init_db(self.db_path)

    def _apply(self):
        out = io.StringIO()
        code = sync_tool.run(self.db, project=PROJECT, db_path=self.db_path,
                             wrappers_dir=self.wrappers, apply=True, min_rows=3, out=out)
        self.assertEqual(code, 0, out.getvalue())
        return out.getvalue()

    def _update_times(self):
        """Firestore's own record of each doc's last write, by title: equal
        before and after means no write happened."""
        return {s.get('title'): s.update_time for s in self.db.collection('publishedSongs').stream()}

    def _cli(self, *extra):
        return subprocess.run(
            [sys.executable, str(REPO / 'tools' / 'sync_catalog.py'), '--project', PROJECT,
             '--db', str(self.db_path), '--wrappers', str(self.wrappers), '--min-rows', '3', *extra],
            capture_output=True, text=True, env=os.environ)

    def test_apply_writes_three_rows_and_the_meta_doc(self):
        out = io.StringIO()
        code = sync_tool.run(self.db, project='demo-musicforge', db_path=self.db_path,
                             wrappers_dir=self.wrappers, apply=True, min_rows=3, out=out)
        self.assertEqual(code, 0, out.getvalue())
        titles = sorted(s.get('title') for s in self.db.collection('publishedSongs').stream())
        self.assertEqual(titles, ['All of Me', 'Body and Soul', 'Cherokee'])
        meta = self.db.collection('catalogMeta').document('current').get().to_dict()
        self.assertEqual(meta['providers']['standard']['includeVersion'], 'abc123')
        self.assertEqual(meta['chartOptionsRegistry']['options'][0]['label'], 'Skip intro')
        self.assertIsInstance(meta['syncedAt'], datetime)

    def test_the_nested_fields_survive_the_round_trip(self):
        # Guards the next test against passing for the wrong reason: the nested
        # values really are in Firestore, not dropped on the way in.
        self._apply()
        by_title = {s.get('title'): s.to_dict() for s in self.db.collection('publishedSongs').stream()}
        all_of_me = by_title['All of Me']
        self.assertEqual(all_of_me['presets'][0], {'name': 'Ballad', 'params': {'tempo': 66, 'noIntro': True}})
        self.assertEqual(all_of_me['availableOptions']['choices']['singerGender'], ['male', 'female'])
        self.assertEqual(all_of_me['availableParams'], ['key', 'octave', 'noIntro'])
        self.assertEqual(all_of_me['coreFiles'], ['All of Me.ly'])
        self.assertEqual(all_of_me['whatkeyOctave'], -1)
        self.assertIs(all_of_me['hasLyrics'], False)
        self.assertEqual(by_title['Body and Soul']['public'], True)
        self.assertEqual(by_title['Body and Soul']['coreFiles'], ['Body and Soul.ly', 'Body and Soul 2.ly'])
        cherokee = by_title['Cherokee']
        self.assertIsNone(cherokee['composer'])
        self.assertIn('availableOptions', cherokee)
        self.assertIsNone(cherokee['availableOptions'])
        self.assertEqual(cherokee['presets'], [])

    def test_a_second_run_writes_no_row_after_a_real_round_trip(self):
        self._apply()
        times = self._update_times()
        self.db.collection('_metadata').document('catalogSync').delete()
        result = catalog_sync.sync_catalog_to_firestore(self.db, self.db_path, db)
        self.assertEqual((result.created, result.updated, result.unchanged), (0, 0, 3))
        self.assertEqual(self._update_times(), times)

    def test_the_meta_doc_compares_equal_after_a_real_round_trip(self):
        self._apply()
        registry, _ = catalog_sync.catalog_registry(self.wrappers)
        wrote = catalog_sync.write_catalog_meta(self.db, db.get_providers(), registry,
                                                catalog_sync.catalog_db_hash(self.db_path),
                                                db.get_metadata().get('built_at'))
        self.assertFalse(wrote)

    def test_the_meta_doc_compares_equal_when_built_at_is_none(self):
        self._rebuild(built_at=None)
        self.assertIsNone(db.get_metadata().get('built_at'))
        self._apply()
        stored = self.db.collection('catalogMeta').document('current').get().to_dict()
        self.assertIn('builtAt', stored)
        self.assertIsNone(stored['builtAt'])
        registry, _ = catalog_sync.catalog_registry(self.wrappers)
        wrote = catalog_sync.write_catalog_meta(self.db, db.get_providers(), registry,
                                                catalog_sync.catalog_db_hash(self.db_path), None)
        self.assertFalse(wrote)

    def test_a_changed_meta_doc_is_written_again(self):
        # The other half of the equality proof: it is not "always False".
        self._apply()
        registry, _ = catalog_sync.catalog_registry(self.wrappers)
        providers = db.get_providers()
        providers['standard']['includeVersion'] = 'def456'
        wrote = catalog_sync.write_catalog_meta(self.db, providers, registry,
                                                catalog_sync.catalog_db_hash(self.db_path),
                                                db.get_metadata().get('built_at'))
        self.assertTrue(wrote)
        stored = self.db.collection('catalogMeta').document('current').get().to_dict()
        self.assertEqual(stored['providers']['standard']['includeVersion'], 'def456')

    def test_a_one_row_change_writes_one_doc(self):
        self._apply()
        times = self._update_times()
        self._rebuild(composer_of={'Cherokee': 'Ray Noble'})
        result = catalog_sync.sync_catalog_to_firestore(self.db, self.db_path, db)
        self.assertEqual((result.created, result.updated, result.unchanged), (0, 1, 2))
        after = self._update_times()
        self.assertEqual([t for t in times if after[t] != times[t]], ['Cherokee'])

    def test_the_cli_reaches_the_emulator_and_defaults_to_a_dry_run(self):
        result = subprocess.run(
            [sys.executable, str(REPO / 'tools' / 'sync_catalog.py'), '--project', 'demo-musicforge',
             '--db', str(self.db_path), '--wrappers', str(self.wrappers), '--min-rows', '3'],
            capture_output=True, text=True, env=os.environ)
        self.assertEqual(result.returncode, 0, result.stderr[-2000:])
        self.assertIn('target: emulator at', result.stdout)
        self.assertIn('rows: 3 to create', result.stdout)
        self.assertEqual(list(self.db.collection('publishedSongs').stream()), [])

    def test_the_cli_applies_and_a_second_cli_run_writes_nothing(self):
        first = self._cli('--apply')
        self.assertEqual(first.returncode, 0, first.stdout[-2000:] + first.stderr[-2000:])
        self.assertIn('rows: 3 created', first.stdout)
        self.assertIn('read-back passed: 3 synced rows', first.stdout)
        times = self._update_times()
        meta_before = self.db.collection('catalogMeta').document('current').get().to_dict()
        # Clear the completion marker so the second process cannot hash-skip: it
        # must compare every row and the meta doc against what Firestore holds.
        self.db.collection('_metadata').document('catalogSync').delete()
        second = self._cli('--apply')
        self.assertEqual(second.returncode, 0, second.stdout[-2000:] + second.stderr[-2000:])
        self.assertIn('rows: 0 created, 0 updated, 3 unchanged', second.stdout)
        self.assertIn('meta: catalogMeta/current up to date', second.stdout)
        self.assertEqual(self._update_times(), times)
        self.assertEqual(self.db.collection('catalogMeta').document('current').get().to_dict(), meta_before)


if __name__ == '__main__':
    unittest.main()
