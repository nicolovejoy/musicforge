"""Ownership guards on POST /api/v2/songwriter/save.

The publish path mutates publishedSongs at two points — the old_title cleanup
delete and the existing-doc overwrite — and both must apply the same guards as
unpublish: reject catalog-synced songs (syncedFrom) and songs owned by another
user (ownerId != g.firebase_uid).
"""
import json
import os
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import MagicMock, patch

# Ensure auth is disabled and Firebase credentials absent before importing app
os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ.setdefault('GOOGLE_APPLICATION_CREDENTIALS', '')

UID_ME = 'user-me'
UID_OTHER = 'user-other'

CHART = 'Title: Morning Coffee Blues\nKey: C\n\n| C | F | G | C |'


class SongwriterSaveTestCase(unittest.TestCase):
    def setUp(self):
        import app as _app
        self.app = _app
        self.client = _app.app.test_client()

    def _post_save(self, payload, songs_by_title):
        """POST /api/v2/songwriter/save as UID_ME with mocked Firestore."""
        return self._post_save_with(MagicMock(), payload, songs_by_title)

    def _post_save_with(self, firestore, payload, songs_by_title):
        """Same POST, with the caller's Firestore mock."""
        mock_auth = MagicMock()
        mock_auth.verify_id_token.return_value = {'uid': UID_ME}

        mock_db = MagicMock()
        mock_db.song_exists.return_value = False

        self.firestore = firestore

        with patch.object(self.app, 'firebase_credentials_valid', True), \
             patch.object(self.app, 'firebase_auth', mock_auth), \
             patch.object(self.app, 'firestore_db', self.firestore), \
             patch.object(self.app, 'get_published_song',
                          side_effect=lambda t: songs_by_title.get(t)), \
             patch.object(self.app, 's3_client', None), \
             patch.object(self.app, 'RENDER_LILYPOND_UIDS', {UID_ME}), \
             patch.object(self.app, 'db', mock_db):
            return self.client.post(
                '/api/v2/songwriter/save',
                json=payload,
                content_type='application/json',
                headers={'Authorization': 'Bearer test-token'},
            )

    def test_overwrite_other_users_song_rejected(self):
        title = 'Morning Coffee Blues'
        songs = {title: {'_id': 'doc1', 'ownerId': UID_OTHER, 'syncedFrom': None}}

        resp = self._post_save(
            {'title': title, 'content': CHART, 'overwrite': True}, songs)

        self.assertEqual(resp.status_code, 403)
        data = json.loads(resp.data)
        self.assertEqual(data['error'], 'You can only overwrite your own songs')
        self.firestore.collection.assert_not_called()

    def test_old_title_owned_by_other_user_rejected(self):
        old_title = 'Someone Elses Song'
        songs = {old_title: {'_id': 'doc2', 'ownerId': UID_OTHER, 'syncedFrom': None}}

        resp = self._post_save(
            {'title': 'Morning Coffee Blues', 'content': CHART,
             'old_title': old_title}, songs)

        self.assertEqual(resp.status_code, 403)
        data = json.loads(resp.data)
        self.assertEqual(data['error'], 'You can only overwrite your own songs')
        self.firestore.collection.assert_not_called()

    def test_overwrite_catalog_synced_song_rejected(self):
        title = 'Autumn Leaves'
        songs = {title: {'_id': 'doc3', 'syncedFrom': 'catalog'}}

        resp = self._post_save(
            {'title': title, 'content': CHART, 'overwrite': True}, songs)

        self.assertEqual(resp.status_code, 403)
        data = json.loads(resp.data)
        self.assertEqual(data['error'], 'Cannot overwrite catalog songs')
        self.firestore.collection.assert_not_called()

    def test_old_title_catalog_synced_rejected(self):
        old_title = 'Autumn Leaves'
        songs = {old_title: {'_id': 'doc4', 'syncedFrom': 'catalog'}}

        resp = self._post_save(
            {'title': 'Morning Coffee Blues', 'content': CHART,
             'old_title': old_title}, songs)

        self.assertEqual(resp.status_code, 403)
        data = json.loads(resp.data)
        self.assertEqual(data['error'], 'Cannot overwrite catalog songs')
        self.firestore.collection.assert_not_called()

    def test_owner_overwrites_own_song(self):
        title = 'Morning Coffee Blues'
        songs = {title: {'_id': 'doc5', 'ownerId': UID_ME, 'syncedFrom': None}}

        resp = self._post_save(
            {'title': title, 'content': CHART, 'overwrite': True}, songs)

        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.data)
        self.assertTrue(data['success'])
        self.assertEqual(data['title'], title)
        self.firestore.collection.return_value.document.assert_called_once_with('doc5')
        self.firestore.collection.return_value.document.return_value.update.assert_called_once()

    def test_owner_renames_own_song(self):
        old_title = 'Morning Coffee Blues'
        songs = {old_title: {'_id': 'doc6', 'ownerId': UID_ME, 'syncedFrom': None}}

        resp = self._post_save(
            {'title': 'Evening Coffee Blues', 'content': CHART,
             'old_title': old_title}, songs)

        self.assertEqual(resp.status_code, 200)
        data = json.loads(resp.data)
        self.assertTrue(data['success'])
        self.firestore.collection.return_value.document.assert_any_call('doc6')
        self.firestore.collection.return_value.document.return_value.delete.assert_called_once()
        self.firestore.collection.return_value.add.assert_called_once()

    def _with_publisher(self, slug, owned_ids=()):
        """Firestore collection() side effect: publishers(uid=UID_ME) -> slug and
        publishedSongs(ownerId=UID_ME) -> owned_ids. One MagicMock per collection
        name, kept in self.cols so tests can assert on it."""
        self.cols = {}

        def collection(name):
            if name in self.cols:
                return self.cols[name]
            col = MagicMock()
            if name == 'publishers':
                d = MagicMock()
                d.id = slug
                col.where.return_value.limit.return_value.stream.return_value = [d] if slug else []
            elif name == 'publishedSongs':
                docs = []
                for cid in owned_ids:
                    d = MagicMock()
                    d.to_dict.return_value = {'chartId': cid}
                    docs.append(d)
                col.where.return_value.stream.return_value = docs
            self.cols[name] = col
            return col
        return collection

    def test_minting(self):
        title = 'Morning Coffee Blues'
        for slug, owned, expected in [
            ('nico', (), 'nico/morning-coffee-blues'),
            ('nico', ('nico/morning-coffee-blues',), 'nico/morning-coffee-blues-2'),
            (None, (), None),
        ]:
            with self.subTest(slug=slug, owned=owned):
                fs = MagicMock()
                fs.collection.side_effect = self._with_publisher(slug, owned)
                resp = self._post_save_with(fs, {'title': title, 'content': CHART}, {})
                self.assertEqual(resp.status_code, 200)
                added = self.cols['publishedSongs'].add.call_args[0][0]
                if expected is None:
                    self.assertNotIn('chartId', added)
                else:
                    self.assertEqual(added['chartId'], expected)

    def test_existing_doc_keeps_its_chart_id(self):
        title = 'Morning Coffee Blues'
        songs = {title: {'_id': 'doc1', 'ownerId': UID_ME, 'syncedFrom': None,
                         'chartId': 'nico/morning-coffee-blues'}}
        fs = MagicMock()
        fs.collection.side_effect = self._with_publisher('nico', ('nico/morning-coffee-blues',))
        resp = self._post_save_with(
            fs, {'title': title, 'content': CHART, 'overwrite': True}, songs)
        self.assertEqual(resp.status_code, 200)
        updated = self.cols['publishedSongs'].document('doc1').update.call_args[0][0]
        self.assertNotIn('chartId', updated)

    def test_existing_doc_without_id_is_minted_on_next_save(self):
        title = 'Morning Coffee Blues'
        songs = {title: {'_id': 'doc1', 'ownerId': UID_ME, 'syncedFrom': None}}
        fs = MagicMock()
        fs.collection.side_effect = self._with_publisher('nico')
        resp = self._post_save_with(
            fs, {'title': title, 'content': CHART, 'overwrite': True}, songs)
        self.assertEqual(resp.status_code, 200)
        updated = self.cols['publishedSongs'].document('doc1').update.call_args[0][0]
        self.assertEqual(updated['chartId'], 'nico/morning-coffee-blues')

    def test_rename_carries_the_old_chart_id(self):
        old_title = 'Old Title'
        new_title = 'Evening Coffee Blues'
        # The owned-id set and slug would mint something else if consulted.
        for old_chart_id, expected in [
            ('nico/old-title', 'nico/old-title'),
            (None, 'nico/evening-coffee-blues'),
        ]:
            with self.subTest(old_chart_id=old_chart_id):
                old = {'_id': 'doc6', 'ownerId': UID_ME, 'syncedFrom': None}
                if old_chart_id:
                    old['chartId'] = old_chart_id
                fs = MagicMock()
                fs.collection.side_effect = self._with_publisher('nico', ())
                resp = self._post_save_with(
                    fs, {'title': new_title, 'content': CHART, 'old_title': old_title},
                    {old_title: old})
                self.assertEqual(resp.status_code, 200)
                self.cols['publishedSongs'].document('doc6').delete.assert_called_once()
                added = self.cols['publishedSongs'].add.call_args[0][0]
                self.assertEqual(added['chartId'], expected)


class FirstPublishedAtTestCase(unittest.TestCase):
    """#882: a publish stamps firstPublishedAt once and never moves it."""

    _post_save_with = SongwriterSaveTestCase._post_save_with

    def setUp(self):
        SongwriterSaveTestCase.setUp(self)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        # The LilyPond (custom) path writes its Core under CUSTOM_CHARTS_DIR.
        patcher = patch.object(self.app, 'CUSTOM_CHARTS_DIR', Path(tmp.name))
        patcher.start()
        self.addCleanup(patcher.stop)

    def _publish(self, payload, songs=None):
        fs = MagicMock()
        resp = self._post_save_with(fs, payload, songs or {})
        self.assertEqual(resp.status_code, 200, resp.data)
        return fs.collection.return_value

    def _assert_publish_time(self, stamp, before, after):
        """The stored form (JS toISOString), inside the request's window."""
        self.assertTrue(isinstance(stamp, str) and stamp.endswith('Z') and len(stamp) == 24, stamp)
        parsed = datetime.strptime(stamp, '%Y-%m-%dT%H:%M:%S.%fZ').replace(tzinfo=timezone.utc)
        self.assertTrue(before <= parsed <= after, stamp)

    def test_a_custom_publish_stamps_firstPublishedAt(self):
        """Ruled 11-06: "recently added" means published, so a new doc takes
        the publish time, not the draft's created_at."""
        for body in ({'content': CHART}, {'ly_source': '\\relative c\' { c1 }'}):
            with self.subTest(fmt='barstock' if 'content' in body else 'custom'):
                before = datetime.now(timezone.utc).replace(microsecond=0)
                col = self._publish({'title': 'Morning Coffee Blues',
                                     'created_at': '2026-10-01T12:34:56.789Z', **body})
                after = datetime.now(timezone.utc)
                self._assert_publish_time(col.add.call_args[0][0]['firstPublishedAt'], before, after)

    def test_an_overwrite_keeps_the_stored_stamp(self):
        title = 'Morning Coffee Blues'
        songs = {title: {'_id': 'doc1', 'ownerId': UID_ME, 'syncedFrom': None,
                         'firstPublishedAt': '2025-01-02T03:04:05.000Z'}}
        col = self._publish({'title': title, 'content': CHART, 'overwrite': True,
                             'created_at': '2026-10-01T12:34:56.789Z'}, songs)
        updated = col.document.return_value.update.call_args[0][0]
        self.assertNotIn('firstPublishedAt', updated)

    def test_an_overwrite_of_an_unstamped_doc_backfills_the_publish_time(self):
        title = 'Morning Coffee Blues'
        songs = {title: {'_id': 'doc1', 'ownerId': UID_ME, 'syncedFrom': None}}
        before = datetime.now(timezone.utc).replace(microsecond=0)
        col = self._publish({'title': title, 'content': CHART, 'overwrite': True,
                             'created_at': '2026-10-01T12:34:56.789Z'}, songs)
        after = datetime.now(timezone.utc)
        updated = col.document.return_value.update.call_args[0][0]
        self._assert_publish_time(updated['firstPublishedAt'], before, after)

    def test_a_rename_carries_the_old_stamp(self):
        old = {'_id': 'doc6', 'ownerId': UID_ME, 'syncedFrom': None,
               'firstPublishedAt': '2025-01-02T03:04:05.000Z'}
        col = self._publish({'title': 'Evening Coffee Blues', 'content': CHART,
                             'old_title': 'Morning Coffee Blues',
                             'created_at': '2026-10-01T12:34:56.789Z'},
                            {'Morning Coffee Blues': old})
        self.assertEqual(col.add.call_args[0][0]['firstPublishedAt'], '2025-01-02T03:04:05.000Z')


class BarstockSongIdTests(unittest.TestCase):
    """#965: a BarStock doc gets a permanent songID at first publish, the id
    split-recording stores on every take. Overwrite keeps it; rename carries it."""

    _post_save_with = SongwriterSaveTestCase._post_save_with
    SONG_ID = r'^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$'

    def setUp(self):
        FirstPublishedAtTestCase.setUp(self)

    def _publish(self, payload, songs=None):
        return FirstPublishedAtTestCase._publish(self, payload, songs)

    def test_a_new_barstock_publish_gets_a_song_id(self):
        col = self._publish({'title': 'Morning Coffee Blues', 'content': CHART})
        self.assertRegex(col.add.call_args[0][0]['songID'], self.SONG_ID)

    def test_an_overwrite_keeps_the_stored_song_id(self):
        title = 'Morning Coffee Blues'
        songs = {title: {'_id': 'd1', 'ownerId': UID_ME, 'syncedFrom': None,
                         'songID': 'S-OLD', 'format': 'barstock'}}
        col = self._publish({'title': title, 'content': CHART, 'overwrite': True}, songs)
        self.assertNotIn('songID', col.document.return_value.update.call_args[0][0])

    def test_an_overwrite_of_a_doc_without_one_mints_it(self):
        title = 'Morning Coffee Blues'
        songs = {title: {'_id': 'd1', 'ownerId': UID_ME, 'syncedFrom': None, 'format': 'barstock'}}
        col = self._publish({'title': title, 'content': CHART, 'overwrite': True}, songs)
        self.assertRegex(col.document.return_value.update.call_args[0][0]['songID'], self.SONG_ID)

    def test_a_rename_carries_the_old_song_id(self):
        old = {'_id': 'd6', 'ownerId': UID_ME, 'syncedFrom': None,
               'songID': 'S-OLD', 'format': 'barstock'}
        col = self._publish({'title': 'Evening Coffee Blues', 'content': CHART,
                             'old_title': 'Morning Coffee Blues'},
                            {'Morning Coffee Blues': old})
        self.assertEqual(col.add.call_args[0][0]['songID'], 'S-OLD')

    def test_a_custom_publish_gets_no_song_id(self):
        col = self._publish({'title': 'Morning Coffee Blues', 'ly_source': '\\relative c\' { c1 }'})
        self.assertNotIn('songID', col.add.call_args[0][0])


class BarstockCorpusRewriteTests(unittest.TestCase):
    """#965: every BarStock publish rewrites song-corpus-barstock.json, best-effort."""

    _post_save_with = SongwriterSaveTestCase._post_save_with

    def setUp(self):
        FirstPublishedAtTestCase.setUp(self)
        # Prod's fly.toml sets the bucket; the background runner runs inline here.
        for name, value in [('BARSTOCK_CORPUS_BUCKET', 'musicforge-pdfs'),
                            ('_run_in_background', lambda fn: fn())]:
            p = patch.object(self.app, name, value)
            p.start()
            self.addCleanup(p.stop)

    def _save(self, payload, songs=None, writer=None):
        writer = writer or MagicMock(return_value=1)
        fs = MagicMock()
        with patch.object(self.app, 'write_barstock_corpus', writer):
            resp = self._post_save_with(fs, payload, songs or {})
        return resp, writer, fs.collection.return_value

    def test_no_corpus_bucket_means_no_write(self):
        """Staging shares musicforge-pdfs with prod: only a deploy that names
        the corpus bucket (prod's fly.toml) writes the file."""
        with patch.object(self.app, 'BARSTOCK_CORPUS_BUCKET', None):
            resp, writer, _ = self._save({'title': 'Morning Coffee Blues', 'content': CHART})
        self.assertEqual(resp.status_code, 200)
        writer.assert_not_called()

    def test_the_rewrite_runs_after_the_response(self):
        """A slow Firestore or S3 must not hold the publish open."""
        queued = []
        with patch.object(self.app, '_run_in_background', queued.append):
            resp, writer, _ = self._save({'title': 'Morning Coffee Blues', 'content': CHART})
        self.assertEqual(resp.status_code, 200)
        writer.assert_not_called()
        self.assertEqual(len(queued), 1)
        with patch.object(self.app, 'write_barstock_corpus', writer):
            queued[0]()
        writer.assert_called_once()

    def test_a_barstock_publish_rewrites_the_corpus(self):
        resp, writer, _ = self._save({'title': 'Morning Coffee Blues', 'content': CHART})
        self.assertEqual(resp.status_code, 200)
        writer.assert_called_once()
        self.assertEqual(writer.call_args.args[2], 'musicforge-pdfs')

    def test_a_custom_publish_does_not(self):
        resp, writer, _ = self._save({'title': 'Morning Coffee Blues',
                                      'ly_source': '\\relative c\' { c1 }'})
        self.assertEqual(resp.status_code, 200)
        writer.assert_not_called()

    def test_a_publish_survives_a_writer_that_raises(self):
        resp, _, _ = self._save({'title': 'Morning Coffee Blues', 'content': CHART},
                                writer=MagicMock(side_effect=RuntimeError('boom')))
        self.assertEqual(resp.status_code, 200)

    def test_a_rename_rewrites_the_corpus_once_after_both_writes(self):
        seen = []
        fs_col = {}

        def writer(*args, **kwargs):
            col = fs_col['col']
            seen.append((col.document.return_value.delete.called, col.add.called))
            return 1

        old = {'_id': 'd6', 'ownerId': UID_ME, 'syncedFrom': None, 'format': 'barstock'}
        fs = MagicMock()
        fs_col['col'] = fs.collection.return_value
        with patch.object(self.app, 'write_barstock_corpus', MagicMock(side_effect=writer)):
            resp = self._post_save_with(fs, {'title': 'Evening Coffee Blues', 'content': CHART,
                                             'old_title': 'Morning Coffee Blues'},
                                        {'Morning Coffee Blues': old})
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(seen, [(True, True)])


if __name__ == '__main__':
    unittest.main()
