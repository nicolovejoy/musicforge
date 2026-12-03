"""#591: the public-domain flag travels Core -> catalog.db -> publishedSongs -> /api/v2/catalog.

Rules (docs/decisions.md 2026-09-19, 2026-09-20, 2026-09-23): a chart is public
domain when every year in its headerCopyright is more than 95 years before the
current year; a yearless notice is not a signal; Eric's named exceptions are
public regardless; one flag per song, inherited by every key variant.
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
from tools.select_public_domain_songs import classify_copyright, public_domain_cutoff_year  # noqa: E402


def _core(title, copyright=None):
    text = f'headerTitle = "{title}"\nheaderComposer = "Someone"\n'
    return text if copyright is None else text + f'headerCopyright = "{copyright}"\n'


def _write_cores(dir_: Path, files: dict) -> Path:
    dir_.mkdir(parents=True, exist_ok=True)
    for name, text in files.items():
        (dir_ / name).write_text(text, encoding='utf-8')
    return dir_


class Cutoff(unittest.TestCase):
    def test_cutoff_is_more_than_95_years_before_the_current_year(self):
        self.assertEqual(public_domain_cutoff_year(2026), 1930)
        self.assertEqual(public_domain_cutoff_year(2027), 1931)

    def test_boundary_years_in_2026(self):
        cutoff = public_domain_cutoff_year(2026)
        self.assertTrue(classify_copyright('© 1930', current_year=2026, cutoff=cutoff).candidate)
        self.assertFalse(classify_copyright('© 1931', current_year=2026, cutoff=cutoff).candidate)

    def test_the_cutoff_moves_with_the_year(self):
        cutoff = public_domain_cutoff_year(2027)
        self.assertTrue(classify_copyright('© 1931', current_year=2027, cutoff=cutoff).candidate)
        self.assertFalse(classify_copyright('© 1932', current_year=2027, cutoff=cutoff).candidate)


class PublicDomainTitles(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.core = _write_cores(Path(self.tmp.name) / 'Core', {
            'Old - Ly Core - C.ly': _core('Old Song', '© 1930 Someone Music'),
            'Old - Ly Core - G.ly': _core('Old Song', '© 1930 Someone Music'),
            'Newer - Ly Core - C.ly': _core('Newer Song', '© 1931 Someone Music'),
            'Mixed - Ly Core - C.ly': _core('Mixed Song', '© 1928, 1952 Someone Music'),
            'Yearless - Ly Core - C.ly': _core('Yearless Song', 'Traditional'),
            'Missing - Ly Core - C.ly': _core('Missing Song'),
            'Kings Waltz - Ly Core - Em.ly': _core('We Three Kings of Orient Are'),
            'Kings Five - Ly Core - Em.ly': _core('We Three Kings of Orient Are'),
        })

    def tearDown(self):
        self.tmp.cleanup()

    def test_2026_set(self):
        titles = build_catalog.public_domain_titles(self.core, current_year=2026)
        self.assertEqual(titles, {'Old Song', 'We Three Kings of Orient Are'})

    def test_2027_set_gains_the_1931_song(self):
        titles = build_catalog.public_domain_titles(self.core, current_year=2027)
        self.assertEqual(titles, {'Old Song', 'Newer Song', 'We Three Kings of Orient Are'})

    def test_we_three_kings_is_a_named_exception(self):
        self.assertIn('We Three Kings of Orient Are', build_catalog.PUBLIC_DOMAIN_EXCEPTIONS)

    def test_every_key_variant_of_a_song_gets_the_flag(self):
        titles = build_catalog.public_domain_titles(self.core, current_year=2026)
        for core_file in ('Old - Ly Core - C.ly', 'Old - Ly Core - G.ly'):
            song = {'title': 'Old Song', 'core_files': [core_file]}
            self.assertTrue(build_catalog.is_public_domain(song, self.core, titles))

    def test_row_flag_reads_the_core_header_title_not_the_catalog_title(self):
        """A disambiguated catalog title still resolves through its Core's headerTitle."""
        titles = build_catalog.public_domain_titles(self.core, current_year=2026)
        song = {'title': 'We Three Kings of Orient Are (Waltz)', 'core_files': ['Kings Waltz - Ly Core - Em.ly']}
        self.assertTrue(build_catalog.is_public_domain(song, self.core, titles))
        self.assertFalse(build_catalog.is_public_domain(
            {'title': 'Newer Song', 'core_files': ['Newer - Ly Core - C.ly']}, self.core, titles))

    def test_row_without_a_core_file_is_not_public(self):
        titles = build_catalog.public_domain_titles(self.core, current_year=2026)
        self.assertFalse(build_catalog.is_public_domain({'title': 'X', 'core_files': []}, self.core, titles))
        self.assertFalse(build_catalog.is_public_domain({'title': 'X', 'core_files': ['Gone.ly']}, self.core, titles))


class MultiCoreRows(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.core = _write_cores(Path(self.tmp.name) / 'Core', {
            'Old - Ly Core - C.ly': _core('Old Song', '© 1925'),
            'Old Part 2 - Ly Core - C.ly': _core('Old Song Part 2', '© 1925'),
            'Newer - Ly Core - C.ly': _core('Newer Song', '© 1950'),
            'Old - Ly Core - both.ly': 'refrainLyrics = {}\n',
            'Split - Ly Core - C.ly': _core('Split Song', '© 1931'),
            'Split - Ly Core - G.ly': _core('Split Song', '© 1925'),
        })
        self.titles = build_catalog.public_domain_titles(self.core, current_year=2026)

    def tearDown(self):
        self.tmp.cleanup()

    def _row(self, *cores):
        return {'title': 'Row', 'core_files': list(cores)}

    def test_every_core_in_the_wrapper_must_be_public(self):
        self.assertTrue(build_catalog.is_public_domain(
            self._row('Old - Ly Core - C.ly', 'Old Part 2 - Ly Core - C.ly'), self.core, self.titles))
        self.assertFalse(build_catalog.is_public_domain(
            self._row('Old - Ly Core - C.ly', 'Newer - Ly Core - C.ly'), self.core, self.titles))
        self.assertFalse(build_catalog.is_public_domain(
            self._row('Newer - Ly Core - C.ly', 'Old - Ly Core - C.ly'), self.core, self.titles))

    def test_a_titleless_delegate_core_does_not_vote(self):
        self.assertTrue(build_catalog.is_public_domain(
            self._row('Old - Ly Core - C.ly', 'Old - Ly Core - both.ly'), self.core, self.titles))
        self.assertFalse(build_catalog.is_public_domain(
            self._row('Old - Ly Core - both.ly'), self.core, self.titles))

    def test_a_missing_core_makes_the_row_not_public(self):
        self.assertFalse(build_catalog.is_public_domain(
            self._row('Old - Ly Core - C.ly', 'Gone - Ly Core - C.ly'), self.core, self.titles))

    def test_disagreeing_key_variants_exclude_the_song_until_the_cutoff_clears_both(self):
        self.assertNotIn('Split Song', build_catalog.public_domain_titles(self.core, current_year=2026))
        self.assertIn('Split Song', build_catalog.public_domain_titles(self.core, current_year=2027))


class BuildMain(unittest.TestCase):
    """main() wiring: a standard public song is flagged; a custom chart never is,
    even when its title is on the exception list and its notice is old."""

    def test_custom_chart_is_never_public(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            std = root / 'std'
            _write_cores(std / 'Core', {'Avalon - Ly Core - C.ly': _core('Avalon', '© 1920')})
            (std / 'Wrappers').mkdir()
            (std / 'Wrappers' / 'Avalon - Ly - C Standard.ly').write_text(
                'whatKey = c\n\\include "../Core/Avalon - Ly Core - C.ly"\n')
            custom = root / 'custom'
            _write_cores(custom / 'Core', {
                'Kings - Ly Core - Em.ly': _core('We Three Kings of Orient Are', '© 1857')})
            (custom / 'Wrappers').mkdir()
            (custom / 'Wrappers' / 'Kings - Ly - Em Standard.ly').write_text(
                'whatKey = e\n\\include "../Core/Kings - Ly Core - Em.ly"\n')
            output = root / 'out.db'
            argv = ['build_catalog.py', '--skip-ranges', '--output', str(output), '--custom-dir', str(custom)]
            with patch.object(build_catalog, 'LILYPOND_DATA', std), \
                    patch.object(build_catalog, 'WRAPPERS_DIR', std / 'Wrappers'), \
                    patch.object(build_catalog, 'get_standard_wrappers',
                                 lambda directory=None: sorted((directory or std / 'Wrappers').glob('*.ly'))), \
                    patch('sys.argv', argv):
                build_catalog.main()
            with sqlite3.connect(output) as conn:
                rows = dict(conn.execute('SELECT title, public FROM songs').fetchall())
        self.assertEqual(rows, {'Avalon': 1, 'We Three Kings of Orient Are': 0})


class CatalogRow(unittest.TestCase):
    def test_insert_song_stores_the_flag_and_db_reads_it(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'catalog.db'
            conn = build_catalog.create_database(path)
            build_catalog.insert_song(conn, {'title': 'Old Song', 'default_key': 'c', 'public': True})
            build_catalog.insert_song(conn, {'title': 'Newer Song', 'default_key': 'c', 'public': False})
            build_catalog.insert_song(conn, {'title': 'Unset Song', 'default_key': 'c'})
            conn.execute("INSERT INTO metadata (key, value) VALUES ('providers', '{}')")
            conn.commit(); conn.close()
            saved = {n: getattr(_db, n) for n in dir(_db) if n.startswith('_has_') or n == '_db_path'}
            try:
                _db.init_db(path)
                by_title = {s['title']: s for s in _db.get_all_songs()}
            finally:
                for n, v in saved.items():
                    setattr(_db, n, v)
        self.assertIs(by_title['Old Song']['public'], True)
        self.assertIs(by_title['Newer Song']['public'], False)
        self.assertIs(by_title['Unset Song']['public'], False)


class FirestoreDoc(unittest.TestCase):
    def test_doc_carries_public(self):
        doc = _app.firestore_song_from_catalog({'title': 'Old', 'source': 'standard', 'default_key': 'c', 'public': True})
        self.assertIs(doc['public'], True)

    def test_doc_defaults_to_not_public(self):
        doc = _app.firestore_song_from_catalog({'title': 'X', 'source': 'standard', 'default_key': 'c'})
        self.assertIs(doc['public'], False)


def _doc(data):
    d = MagicMock()
    d.to_dict.return_value = data
    d.id = data['title']
    return d


class CatalogRoute(unittest.TestCase):
    def setUp(self):
        self.client = _app.app.test_client()

    def test_route_serves_public_from_firestore(self):
        fs = MagicMock()
        fs.collection.return_value.where.return_value.stream.return_value = [_doc(d) for d in [
            {'title': 'Old', 'format': 'standard', 'defaultKey': 'c', 'public': True, 'audiences': ['public']},
            {'title': 'Newer', 'format': 'standard', 'defaultKey': 'c', 'public': False, 'audiences': ['public']},
            {'title': 'Written', 'format': 'barstock', 'defaultKey': 'c', 'audiences': ['public']},
        ]]
        with patch.object(_app, 'firestore_db', fs):
            resp = self.client.get('/api/v2/catalog')
        self.assertEqual(resp.status_code, 200)
        by_title = {s['title']: s for s in json.loads(resp.data)['songs']}
        self.assertIs(by_title['Old']['public'], True)
        self.assertIs(by_title['Newer']['public'], False)
        self.assertIs(by_title['Written']['public'], False)

    def test_catalog_db_fallback_serves_public(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'catalog.db'
            conn = build_catalog.create_database(path)
            build_catalog.insert_song(conn, {'title': 'Old', 'default_key': 'c', 'public': True})
            build_catalog.insert_song(conn, {'title': 'Newer', 'default_key': 'c', 'public': False})
            conn.execute("INSERT INTO metadata (key, value) VALUES ('providers', '{}')")
            conn.commit(); conn.close()
            saved = {n: getattr(_db, n) for n in dir(_db) if n.startswith('_has_') or n == '_db_path'}
            try:
                _db.init_db(path)
                with patch.object(_app, 'firestore_db', None):
                    resp = self.client.get('/api/v2/catalog')
            finally:
                for n, v in saved.items():
                    setattr(_db, n, v)
        by_title = {s['title']: s for s in json.loads(resp.data)['songs']}
        self.assertIs(by_title['Old']['public'], True)
        self.assertIs(by_title['Newer']['public'], False)

    def test_older_catalog_db_without_the_column_reads_not_public(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'catalog.db'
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
            saved = {n: getattr(_db, n) for n in dir(_db) if n.startswith('_has_') or n == '_db_path'}
            try:
                _db.init_db(path)
                songs = _db.get_all_songs()
            finally:
                for n, v in saved.items():
                    setattr(_db, n, v)
        self.assertIs(songs[0]['public'], False)


if __name__ == '__main__':
    unittest.main()
