"""catalog_sync: the registry reader, the catalog row sync and the catalogMeta doc."""
import hashlib
import inspect
import os
import subprocess
import sys
import tempfile
import unittest
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import MagicMock, patch

os.environ.setdefault('USE_S3', 'false')
os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ.setdefault('GOOGLE_APPLICATION_CREDENTIALS', '')

import app as _app  # noqa: E402
import catalog_sync  # noqa: E402
from fake_firestore import FakeFirestore  # noqa: E402

REPO = Path(__file__).resolve().parent.parent
ISO_Z = '%Y-%m-%dT%H:%M:%S.%fZ'


def _parse(stamp):
    """A stamp is JS toISOString form: millisecond precision, trailing Z."""
    assert isinstance(stamp, str) and stamp.endswith('Z') and len(stamp) == 24, stamp
    return datetime.strptime(stamp, ISO_Z).replace(tzinfo=timezone.utc)


def _row(title, first_committed_at=None):
    row = {'title': title, 'source': 'standard', 'default_key': 'c'}
    if first_committed_at:
        row['first_committed_at'] = first_committed_at
    return row


class ModuleSurface(unittest.TestCase):
    def test_app_reexports_the_registry_objects_themselves(self):
        for name in ('load_chart_options_registry', 'registry_toggle_params', '_enrich_registry',
                     '_FALLBACK_CHART_OPTIONS_REGISTRY', 'WRAPPERS_PATH'):
            self.assertIs(getattr(_app, name), getattr(catalog_sync, name), name)

    def test_wrappers_path_is_beside_the_module(self):
        self.assertEqual(catalog_sync.WRAPPERS_PATH, REPO / 'lilypond-data' / 'Wrappers')

    def test_imports_without_flask_or_the_aws_sdk(self):
        """The catalog workflow and the CI emulator job install firebase-admin only."""
        code = ("import sys; sys.modules['boto3'] = None; sys.modules['botocore'] = None; "
                "sys.modules['flask'] = None; import catalog_sync")
        result = subprocess.run([sys.executable, '-c', code], cwd=REPO, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr[-2000:])

    def test_dockerfile_ships_the_module(self):
        self.assertIn('COPY catalog_sync.py .', (REPO / 'Dockerfile').read_text())


class RowSyncFirstPublishedAt(unittest.TestCase):
    def setUp(self):
        self.fs = FakeFirestore()
        self.tmp = tempfile.TemporaryDirectory()
        self.syncs = 0

    def tearDown(self):
        self.tmp.cleanup()

    def _sync(self, rows, dry_run=False):
        """One sync over `rows`. Each call writes a different catalog.db so its
        hash changes and the sync is not skipped as already done."""
        self.syncs += 1
        path = Path(self.tmp.name) / 'catalog.db'
        path.write_text(f'catalog version {self.syncs}')
        catalog = MagicMock()
        catalog.get_all_songs.return_value = [dict(r) for r in rows]
        return catalog_sync.sync_catalog_to_firestore(self.fs, path, catalog, dry_run=dry_run)

    def _songs(self):
        return {d['title']: d for p, d in self.fs.docs.items() if p.startswith('publishedSongs/')}

    def _by_title(self):
        return {d['title']: d for p, d in self.fs.docs.items() if p.startswith('publishedSongs/')}

    def test_sync_writes_firstPublishedAt_on_a_new_doc_and_keeps_it_on_an_existing_one(self):
        self.fs.docs['publishedSongs/old'] = {
            'title': 'Old Song', 'syncedFrom': 'catalog.db', 'audiences': ['public'],
            'firstPublishedAt': '2025-01-02T03:04:05.000Z',
        }
        before = datetime.now(timezone.utc).replace(microsecond=0)
        self._sync([_row('Old Song'), _row('New Song')])
        after = datetime.now(timezone.utc)

        docs = self._by_title()
        self.assertEqual(docs['Old Song']['firstPublishedAt'], '2025-01-02T03:04:05.000Z')
        stamped = docs['New Song']['firstPublishedAt']
        self.assertTrue(before <= _parse(stamped) <= after, stamped)

        # A later sync rewrites both docs and changes neither stamp.
        self._sync([_row('Old Song'), _row('New Song')])
        docs = self._by_title()
        self.assertEqual(docs['Old Song']['firstPublishedAt'], '2025-01-02T03:04:05.000Z')
        self.assertEqual(docs['New Song']['firstPublishedAt'], stamped)

    def test_a_new_synced_doc_takes_the_cores_first_commit_date(self):
        self._sync([_row('New Song', '2019-05-05T10:00:00.000Z')])
        self.assertEqual(self._by_title()['New Song']['firstPublishedAt'], '2019-05-05T10:00:00.000Z')

    def test_an_unstamped_doc_takes_the_cores_first_commit_date(self):
        self.fs.docs['publishedSongs/legacy'] = {
            'title': 'Legacy Song', 'syncedFrom': 'catalog.db', 'audiences': ['public'],
        }
        self._sync([_row('Legacy Song', '2019-05-05T10:00:00.000Z')])
        self.assertEqual(self._by_title()['Legacy Song']['firstPublishedAt'], '2019-05-05T10:00:00.000Z')

    def test_a_stamped_doc_moves_earlier_to_the_cores_first_commit_date_and_never_later(self):
        self.fs.docs['publishedSongs/a'] = {
            'title': 'Sync Stamped', 'syncedFrom': 'catalog.db', 'audiences': ['public'],
            'firstPublishedAt': '2026-11-06T17:00:00.000Z',  # a sync time from before the column
        }
        self.fs.docs['publishedSongs/b'] = {
            'title': 'Already Early', 'syncedFrom': 'catalog.db', 'audiences': ['public'],
            'firstPublishedAt': '2018-01-01T00:00:00.000Z',
        }
        self._sync([_row('Sync Stamped', '2019-05-05T10:00:00.000Z'),
                    _row('Already Early', '2019-05-05T10:00:00.000Z')])
        docs = self._by_title()
        self.assertEqual(docs['Sync Stamped']['firstPublishedAt'], '2019-05-05T10:00:00.000Z')
        self.assertEqual(docs['Already Early']['firstPublishedAt'], '2018-01-01T00:00:00.000Z')

    def test_the_comparison_is_by_time_not_by_string(self):
        """A stored stamp in another ISO form still compares as a time, and is
        rewritten in the stored form."""
        self.fs.docs['publishedSongs/a'] = {
            'title': 'Offset Stamp', 'syncedFrom': 'catalog.db', 'audiences': ['public'],
            'firstPublishedAt': '2019-05-05T02:00:00-08:00',  # 10:00Z, equal to the git date
        }
        self._sync([_row('Offset Stamp', '2019-05-05T10:30:00.000Z')])
        self.assertEqual(self._by_title()['Offset Stamp']['firstPublishedAt'], '2019-05-05T10:00:00.000Z')

    def test_the_survivor_of_duplicate_docs_keeps_the_earliest_stamp(self):
        self.fs.docs['publishedSongs/survivor'] = {
            'title': 'Twice', 'syncedFrom': 'catalog.db', 'audiences': ['public'],
        }
        self.fs.docs['publishedSongs/dupe1'] = {
            'title': 'Twice', 'syncedFrom': 'catalog.db', 'audiences': ['public'],
            'firstPublishedAt': '2023-03-03T00:00:00.000Z',
        }
        self.fs.docs['publishedSongs/dupe2'] = {
            'title': 'Twice', 'syncedFrom': 'catalog.db', 'audiences': ['public'],
            'firstPublishedAt': '2021-02-02T00:00:00.000Z',
        }
        self._sync([_row('Twice')])
        self.assertNotIn('publishedSongs/dupe1', self.fs.docs)
        self.assertNotIn('publishedSongs/dupe2', self.fs.docs)
        self.assertEqual(self.fs.docs['publishedSongs/survivor']['firstPublishedAt'], '2021-02-02T00:00:00.000Z')

    def test_a_row_without_first_committed_at_falls_back_to_the_sync_time(self):
        self.fs.docs['publishedSongs/legacy'] = {
            'title': 'Legacy Song', 'syncedFrom': 'catalog.db', 'audiences': ['public'],
        }
        before = datetime.now(timezone.utc).replace(microsecond=0)
        self._sync([_row('Legacy Song')])
        after = datetime.now(timezone.utc)
        stamped = self._by_title()['Legacy Song']['firstPublishedAt']
        self.assertTrue(before <= _parse(stamped) <= after, stamped)

        self._sync([_row('Legacy Song')])
        self.assertEqual(self._by_title()['Legacy Song']['firstPublishedAt'], stamped)

    def test_the_catalog_row_converter_never_carries_the_stamp(self):
        """If it did, every sync's update would overwrite the stored value."""
        doc = catalog_sync.firestore_song_from_catalog(_row('X', '2019-05-05T10:00:00.000Z'))
        self.assertNotIn('firstPublishedAt', doc)
        self.assertNotIn('firstCommittedAt', doc)


class ChangedOnlyWrites(RowSyncFirstPublishedAt):
    ROWS = [{'title': 'A', 'source': 'standard', 'default_key': 'c', 'composer': 'X',
             'available_params': ['noIntro'], 'presets': [{'name': 'p', 'params': {'k': 'v'}}]},
            {'title': 'B', 'source': 'standard', 'default_key': 'f', 'composer': 'Y'}]

    def test_first_run_creates_every_row(self):
        r = self._sync(self.ROWS)
        self.assertEqual((r.skipped, r.rows, r.created, r.updated, r.unchanged, r.pruned, r.removed),
                         (False, 2, 2, 0, 0, 0, 0))

    def test_a_second_run_over_the_same_rows_writes_no_row(self):
        self._sync(self.ROWS)
        before = deepcopy(self._songs())
        r = self._sync(self.ROWS)
        self.assertEqual((r.created, r.updated, r.unchanged), (0, 0, 2))
        self.assertEqual(self._songs(), before)  # updatedAt included

    def test_a_one_row_change_writes_one_row_and_moves_only_its_updatedAt(self):
        self._sync(self.ROWS)
        before = deepcopy(self._songs())
        changed = [dict(self.ROWS[0], composer='Z'), self.ROWS[1]]
        r = self._sync(changed)
        after = self._songs()
        self.assertEqual((r.created, r.updated, r.unchanged), (0, 1, 1))
        self.assertEqual(after['A']['composer'], 'Z')
        self.assertGreater(after['A']['updatedAt'], before['A']['updatedAt'])
        self.assertEqual(after['B'], before['B'])

    def test_a_stored_doc_missing_a_field_is_written_once_then_left_alone(self):
        self.fs.docs['publishedSongs/legacy'] = {'title': 'A', 'syncedFrom': 'catalog.db', 'audiences': ['public']}
        self.assertEqual(self._sync(self.ROWS[:1]).updated, 1)
        self.assertEqual(self._sync(self.ROWS[:1]).unchanged, 1)

    def test_an_earlier_first_commit_date_alone_is_a_change(self):
        self._sync([dict(self.ROWS[0], first_committed_at='2020-01-01T00:00:00.000Z')])
        r = self._sync([dict(self.ROWS[0], first_committed_at='2019-01-01T00:00:00.000Z')])
        self.assertEqual(r.updated, 1)
        self.assertEqual(self._songs()['A']['firstPublishedAt'], '2019-01-01T00:00:00.000Z')

    def test_duplicates_are_pruned_and_departed_titles_removed_when_nothing_else_changed(self):
        self._sync(self.ROWS)
        self.fs.docs['publishedSongs/dupe'] = dict(self._songs()['A'])
        r = self._sync(self.ROWS[:1])
        self.assertEqual((r.updated, r.unchanged, r.pruned, r.removed), (0, 1, 1, 1))
        self.assertEqual(sorted(self._songs()), ['A'])

    def test_the_same_file_twice_is_skipped(self):
        path = Path(self.tmp.name) / 'same.db'
        path.write_text('one version')
        catalog = MagicMock()
        catalog.get_all_songs.return_value = [dict(r) for r in self.ROWS]
        self.assertFalse(catalog_sync.sync_catalog_to_firestore(self.fs, path, catalog).skipped)
        again = catalog_sync.sync_catalog_to_firestore(self.fs, path, catalog)
        self.assertEqual(again, catalog_sync.RowSyncResult(True, 0, 0, 0, 0, 0, 0))

    def test_a_dry_run_counts_and_writes_nothing(self):
        self._sync(self.ROWS)
        before = deepcopy(self.fs.docs)
        r = self._sync([dict(self.ROWS[0], composer='Z'), {'title': 'C', 'source': 'standard', 'default_key': 'g'}],
                       dry_run=True)
        self.assertEqual((r.created, r.updated, r.unchanged, r.removed), (1, 1, 0, 1))
        self.assertEqual(self.fs.docs, before)

    def test_a_dry_run_on_an_empty_project_leaves_no_claim(self):
        self._sync(self.ROWS, dry_run=True)
        self.assertEqual(self.fs.docs, {})


class RowChanged(unittest.TestCase):
    def test_updatedAt_is_ignored_and_a_missing_field_is_not_none(self):
        doc = {'title': 'A', 'composer': None, 'updatedAt': 2}
        self.assertFalse(catalog_sync.row_changed({'title': 'A', 'composer': None, 'updatedAt': 1, 'extra': 9}, doc))
        self.assertTrue(catalog_sync.row_changed({'title': 'A', 'updatedAt': 1}, doc))
        self.assertTrue(catalog_sync.row_changed({'title': 'A', 'composer': 'X'}, doc))


class BootWrapper(unittest.TestCase):
    def test_app_wrapper_passes_its_globals_to_the_module(self):
        fs, catalog = FakeFirestore(), MagicMock()
        catalog.get_all_songs.return_value = [{'title': 'One', 'source': 'standard', 'default_key': 'c'}]
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, 'catalog.db')
            Path(path).write_text('v1')
            with patch.object(_app, 'firestore_db', fs), patch.object(_app, 'DB_FILE', path), \
                    patch.object(_app, 'db', catalog):
                _app.sync_catalog_to_firestore()
        titles = [d['title'] for p, d in fs.docs.items() if p.startswith('publishedSongs/')]
        self.assertEqual(titles, ['One'])
        self.assertEqual(fs.docs['_metadata/catalogSync']['catalogDbHash'], hashlib.md5(b'v1').hexdigest())

    def test_no_firestore_is_a_quiet_skip(self):
        with patch.object(_app, 'firestore_db', None):
            self.assertIsNone(_app.sync_catalog_to_firestore())

    def test_catalog_db_hash_is_the_md5_of_the_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'catalog.db'
            path.write_bytes(b'v1')
            self.assertEqual(catalog_sync.catalog_db_hash(path), hashlib.md5(b'v1').hexdigest())


PROVIDERS = {'standard': {'id': 'standard', 'name': 'Eric Royer', 'includeVersion': 'abc123'}}
REGISTRY = {'options': [{'name': 'noIntro', 'type': 'toggle', 'label': 'Skip intro'}], 'choices': []}


class CatalogMeta(unittest.TestCase):
    def setUp(self):
        self.fs = FakeFirestore()

    def _write(self, **over):
        args = dict(providers=PROVIDERS, registry=REGISTRY, db_hash='h1', built_at='2026-11-09T16:51:00')
        args.update(over)
        dry = args.pop('dry_run', False)
        return catalog_sync.write_catalog_meta(self.fs, args['providers'], args['registry'],
                                               args['db_hash'], args['built_at'], dry_run=dry)

    def test_written_when_missing(self):
        self.assertTrue(self._write())
        doc = self.fs.docs['catalogMeta/current']
        self.assertEqual({k: doc[k] for k in ('providers', 'chartOptionsRegistry', 'catalogDbHash', 'builtAt')},
                         {'providers': PROVIDERS, 'chartOptionsRegistry': REGISTRY,
                          'catalogDbHash': 'h1', 'builtAt': '2026-11-09T16:51:00'})
        self.assertIsInstance(doc['syncedAt'], datetime)
        self.assertEqual(set(doc), {'providers', 'chartOptionsRegistry', 'catalogDbHash', 'builtAt', 'syncedAt'})

    def test_untouched_when_equal(self):
        self._write()
        before = deepcopy(self.fs.docs)
        self.assertFalse(self._write())
        self.assertEqual(self.fs.docs, before)

    def test_written_when_the_registry_changes_and_the_rows_do_not(self):
        self._write()
        changed = {'options': REGISTRY['options'] + [{'name': 'isMinor', 'type': 'toggle', 'label': 'Minor'}],
                   'choices': []}
        self.assertTrue(self._write(registry=changed))
        self.assertEqual(len(self.fs.docs['catalogMeta/current']['chartOptionsRegistry']['options']), 2)

    def test_a_dry_run_reports_and_writes_nothing(self):
        self.assertTrue(self._write(dry_run=True))
        self.assertEqual(self.fs.docs, {})

    def test_empty_or_versionless_providers_are_refused(self):
        for bad in ({}, {'standard': {'id': 'standard'}}, {'standard': {'includeVersion': ''}}):
            with self.subTest(bad), self.assertRaises(ValueError):
                self._write(providers=bad)
        self.assertEqual(self.fs.docs, {})

    def test_an_empty_registry_is_refused(self):
        with self.assertRaises(ValueError):
            self._write(registry={'options': [], 'choices': []})

    def test_the_get_and_set_carry_the_firestore_deadlines(self):
        from outbound_timeouts import FIRESTORE_READ_TIMEOUT_S, FIRESTORE_WRITE_TIMEOUT_S
        client = MagicMock()
        ref = client.collection.return_value.document.return_value
        ref.get.return_value.exists = False
        catalog_sync.write_catalog_meta(client, PROVIDERS, REGISTRY, 'h1', None)
        self.assertEqual(ref.get.call_args.kwargs['timeout'], FIRESTORE_READ_TIMEOUT_S)
        self.assertEqual(ref.set.call_args.kwargs['timeout'], FIRESTORE_WRITE_TIMEOUT_S)
        self.assertIn('retry', ref.get.call_args.kwargs)
        self.assertIn('retry', ref.set.call_args.kwargs)

    def test_catalog_registry_is_the_enriched_payload(self):
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / 'options.json').write_text('[{"name": "noIntro", "type": "toggle", "description": "x"}]')
            (Path(d) / 'choices.json').write_text('[]')
            registry, reason = catalog_sync.catalog_registry(Path(d))
            missing, missing_reason = catalog_sync.catalog_registry(Path(d) / 'nope')
        self.assertIsNone(reason)
        self.assertEqual(registry['options'][0]['label'], 'Skip intro')
        self.assertEqual(missing_reason, 'missing_files')


class BootMeta(unittest.TestCase):
    def _boot(self, fs, fallback_reason=None, row_sync=True):
        catalog = MagicMock()
        catalog.get_all_songs.return_value = [{'title': 'One', 'source': 'standard', 'default_key': 'c'}]
        catalog.get_providers.return_value = PROVIDERS
        catalog.get_metadata.return_value = {'built_at': '2026-11-09T16:51:00'}
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, 'catalog.db')
            Path(path).write_text('v1')
            with patch.object(_app, 'firestore_db', fs), patch.object(_app, 'DB_FILE', path), \
                    patch.object(_app, 'db', catalog), \
                    patch.object(_app, '_REGISTRY_FALLBACK_REASON', fallback_reason), \
                    patch.object(_app, '_REGISTRY_PAYLOAD', {'options': [{'name': 'noIntro', 'type': 'toggle'}], 'choices': []}):
                if row_sync:
                    _app.sync_catalog_to_firestore()
                _app.write_catalog_meta_at_boot()

    def test_boot_writes_the_doc_with_the_files_hash(self):
        fs = FakeFirestore()
        self._boot(fs)
        doc = fs.docs['catalogMeta/current']
        self.assertEqual(doc['catalogDbHash'], hashlib.md5(b'v1').hexdigest())
        self.assertEqual(doc['providers'], PROVIDERS)
        self.assertEqual(doc['chartOptionsRegistry']['options'][0]['label'], 'Skip intro')

    def test_the_doc_is_written_when_the_rows_are_already_synced(self):
        """The first deploy of this module: the rows are synced, the doc does not exist yet."""
        fs = FakeFirestore()
        fs.docs['_metadata/catalogSync'] = {'catalogDbHash': hashlib.md5(b'v1').hexdigest()}
        self._boot(fs)
        self.assertIn('catalogMeta/current', fs.docs)
        self.assertEqual([p for p in fs.docs if p.startswith('publishedSongs/')], [])

    def test_the_bundled_fallback_never_reaches_the_doc(self):
        fs = FakeFirestore()
        self._boot(fs, fallback_reason='missing_files', row_sync=False)
        self.assertNotIn('catalogMeta/current', fs.docs)

    def test_no_firestore_is_a_quiet_skip(self):
        self._boot(None, row_sync=False)

    def test_validate_startup_calls_it_after_the_row_sync(self):
        src = inspect.getsource(_app.validate_startup)
        self.assertLess(src.index('sync_catalog_to_firestore()'), src.index('write_catalog_meta_at_boot()'))

    # --- M3: a worker writes the doc only once the rows for this catalog.db are in

    def test_not_written_when_the_rows_marker_is_absent(self):
        fs = FakeFirestore()
        with patch.object(_app, 'log_event') as log:
            self._boot(fs, row_sync=False)
        self.assertNotIn('catalogMeta/current', fs.docs)
        self.assertEqual(log.call_args.args[0], 'catalog_meta_skipped')
        self.assertIn('rows not synced for this catalog', log.call_args.kwargs['reason'])

    def test_not_written_when_the_rows_marker_is_for_another_catalog(self):
        """The worker that lost the claim on a changed-hash boot: the marker still
        holds the previous catalog's hash while the winner writes the rows."""
        fs = FakeFirestore()
        fs.docs['_metadata/catalogSync'] = {'catalogDbHash': 'previous', 'syncingHash': hashlib.md5(b'v1').hexdigest(),
                                            'claimedAt': datetime.now(timezone.utc)}
        with patch.object(_app, 'log_event') as log:
            self._boot(fs)  # the row sync skips: another worker holds a fresh claim
        self.assertNotIn('catalogMeta/current', fs.docs)
        self.assertEqual(log.call_args.args[0], 'catalog_meta_skipped')

    def test_written_when_the_rows_marker_matches(self):
        fs = FakeFirestore()
        fs.docs['_metadata/catalogSync'] = {'catalogDbHash': hashlib.md5(b'v1').hexdigest()}
        self._boot(fs, row_sync=False)
        self.assertEqual(fs.docs['catalogMeta/current']['catalogDbHash'], hashlib.md5(b'v1').hexdigest())


class ValidateStartupMeta(unittest.TestCase):
    """M2: the meta write has its own try, reports its own event, and does not
    run when the row sync raised."""

    def _validate(self, row_sync, meta):
        with patch.object(_app, 'init_sources_root'), patch.object(_app, 'init_lilypond_sources'), \
                patch.object(_app, 'init_catalog_db'), patch.object(_app, 'restore_custom_sources'), \
                patch.object(_app, 'USE_S3', False), patch.dict(os.environ, {}, clear=False), \
                patch.object(_app, 'sync_catalog_to_firestore', row_sync), \
                patch.object(_app, 'write_catalog_meta_at_boot', meta), \
                patch.object(_app, 'log_event') as log:
            os.environ.pop('PORT', None)
            _app.validate_startup()
        return log

    def test_a_row_sync_failure_skips_the_meta_write(self):
        meta = MagicMock()
        self._validate(MagicMock(side_effect=RuntimeError('rows down')), meta)
        meta.assert_not_called()

    def test_a_meta_failure_is_non_fatal_and_its_own_event(self):
        log = self._validate(MagicMock(), MagicMock(side_effect=RuntimeError('meta down')))
        events = [c for c in log.call_args_list if c.args and c.args[0] == 'catalog_meta_failed']
        self.assertEqual(len(events), 1)
        self.assertIn('meta down', events[0].kwargs['error'])

    def test_both_run_when_nothing_fails(self):
        row_sync, meta = MagicMock(), MagicMock()
        self._validate(row_sync, meta)
        row_sync.assert_called_once_with()
        meta.assert_called_once_with()
