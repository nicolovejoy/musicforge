"""LilyPond source can run Scheme, so the server compiles or stores it only for
allowlisted accounts, and nothing on the songwriter routes answers a caller who
is not signed in."""
import os, unittest
from unittest.mock import MagicMock, patch
os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ['GOOGLE_APPLICATION_CREDENTIALS'] = ''
import app as _app
from fake_firestore import FakeFirestore

ALLOWED = 'allowed-uid'
OTHER = 'other-uid'
ADMIN = sorted(_app.DASHBOARD_UIDS)[0]
LY = "\\relative c' { c1 }"
CHART = 'Title: A Tune\nKey: C\n\n| C | F | G | C |\n'


class LySourceGateTests(unittest.TestCase):
    def setUp(self):
        self.client = _app.app.test_client()
        self.db = FakeFirestore()

    def _post(self, route, body, uid=OTHER):
        mock_auth = MagicMock(); mock_auth.verify_id_token.return_value = {'uid': uid}
        headers = {'Authorization': 'Bearer t'} if uid else {}
        with patch.object(_app, 'firebase_credentials_valid', True), \
             patch.object(_app, 'firebase_auth', mock_auth), \
             patch.object(_app, 'firestore_db', self.db), \
             patch.object(_app, 's3_client', MagicMock()), \
             patch.object(_app, 'RENDER_LILYPOND_UIDS', {ALLOWED}), \
             patch.object(_app.db, 'delete_song', MagicMock()):
            return self.client.post(route, json=body, headers=headers)

    def test_the_preview_route_is_gone(self):
        for uid in (None, OTHER, ALLOWED, ADMIN):
            for body in ({'ly_source': LY}, {'content': CHART}):
                with self.subTest(uid=uid, body=list(body)):
                    resp = self._post('/api/v2/songwriter/preview', body, uid=uid)
                    self.assertEqual(resp.status_code, 404)
        self.assertFalse(hasattr(_app, 'compile_ly_to_pdf'))

    def test_save_refuses_ly_source_from_an_account_off_the_allowlist(self):
        resp = self._post('/api/v2/songwriter/save', {'title': 'A Tune', 'ly_source': LY})
        self.assertEqual(resp.status_code, 403)
        self.assertEqual([p for p in self.db.docs if p.startswith('publishedSongs/')], [])

    def test_save_refuses_path_characters_in_a_ly_source_title_or_key(self):
        for body in ({'title': '../../etc/x', 'ly_source': LY},
                     {'title': 'a/b', 'ly_source': LY},
                     {'title': 'a\\b', 'ly_source': LY},
                     {'title': 'A Tune', 'key': '../c', 'ly_source': LY}):
            with self.subTest(body=body):
                resp = self._post('/api/v2/songwriter/save', body, uid=ALLOWED)
                self.assertEqual(resp.status_code, 400)

    def test_unpublish_refuses_a_caller_who_is_not_signed_in(self):
        self.db.docs['publishedSongs/d1'] = {'title': 'Loose', 'format': 'barstock'}
        resp = self._post('/api/v2/songwriter/unpublish', {'title': 'Loose'}, uid=None)
        self.assertEqual(resp.status_code, 401)
        self.assertIn('publishedSongs/d1', self.db.docs)

    def test_a_doc_with_no_owner_is_unpublished_by_an_admin_only(self):
        self.db.docs['publishedSongs/d1'] = {'title': 'Loose', 'format': 'barstock'}
        resp = self._post('/api/v2/songwriter/unpublish', {'title': 'Loose'})
        self.assertEqual(resp.status_code, 403)
        self.assertIn('publishedSongs/d1', self.db.docs)
        resp = self._post('/api/v2/songwriter/unpublish', {'title': 'Loose'}, uid=ADMIN)
        self.assertEqual(resp.status_code, 200)
        self.assertNotIn('publishedSongs/d1', self.db.docs)


if __name__ == '__main__':
    unittest.main()
