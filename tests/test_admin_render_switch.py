"""POST /api/v2/admin/render-on-device (render on device, Task 2.8): the
per-user switch. Admin-only (DASHBOARD_UIDS); writes renderFlags/<uid> and an
auditLog row in one batch."""
import os, unittest
from unittest.mock import MagicMock, patch
os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ['GOOGLE_APPLICATION_CREDENTIALS'] = ''
import app as _app
from fake_firestore import FakeFirestore

ADMIN = 'KzlTHsP7Q9YPiRPv7QkgT30S03X2'
NOT_ADMIN = 'someone-else'
TARGET = 'target-uid'
ROUTE = '/api/v2/admin/render-on-device'


class AdminRenderSwitchTests(unittest.TestCase):
    def setUp(self):
        self.client = _app.app.test_client()
        self.db = FakeFirestore()

    def _post(self, body, uid=ADMIN, token=True, known=True):
        mock_auth = MagicMock(); mock_auth.verify_id_token.return_value = {'uid': uid}
        if not known:
            mock_auth.get_user.side_effect = _app._FirebaseUserNotFoundError('No user record found for the given identifier.')
        self.mock_auth = mock_auth
        headers = {'Authorization': 'Bearer t'} if token else {}
        with patch.object(_app, 'firebase_credentials_valid', True), \
             patch.object(_app, 'firebase_auth', mock_auth), \
             patch.object(_app, 'firestore_db', self.db):
            return self.client.post(ROUTE, json=body, headers=headers)

    def _audit_rows(self):
        return [d for p, d in self.db.docs.items() if p.startswith('auditLog/')]

    def test_admin_uid_is_a_dashboard_uid(self):
        self.assertIn(ADMIN, _app.DASHBOARD_UIDS)

    def test_requires_auth(self):
        self.assertEqual(self._post({'uid': TARGET, 'on': True}, token=False).status_code, 401)
        self.assertEqual(self.db.docs, {})

    def test_403_for_a_non_dashboard_uid(self):
        resp = self._post({'uid': TARGET, 'on': True}, uid=NOT_ADMIN)
        self.assertEqual(resp.status_code, 403)
        self.assertEqual(self.db.docs, {})

    def test_400_on_a_bad_body(self):
        bad = [None, {}, [], 'x', {'uid': TARGET}, {'on': True}, {'uid': '', 'on': True},
               {'uid': 42, 'on': True}, {'uid': 'a/b', 'on': True}, {'uid': 'x' * 129, 'on': True},
               {'uid': TARGET, 'on': 'true'}, {'uid': TARGET, 'on': 1}, {'uid': TARGET, 'on': None}]
        for body in bad:
            with self.subTest(body=body):
                self.assertEqual(self._post(body).status_code, 400)
        self.assertEqual(self.db.docs, {})

    def test_400_on_a_uid_firestore_or_auth_cannot_hold(self):
        for uid in ['.', '..', '__x__', '____', ' target-uid', 'target-uid ', '\ttarget-uid', 'target-uid\n']:
            with self.subTest(uid=uid):
                self.assertEqual(self._post({'uid': uid, 'on': True}).status_code, 400)
        self.assertEqual(self.db.docs, {})

    def test_a_uid_that_only_looks_reserved_is_accepted(self):
        for uid in ['_x_', '__x', 'x__', 'a.b', '...x']:
            with self.subTest(uid=uid):
                self.assertEqual(self._post({'uid': uid, 'on': True}).status_code, 200)

    def test_404_for_an_unknown_uid(self):
        resp = self._post({'uid': 'nobody-uid', 'on': True}, known=False)
        self.assertEqual(resp.status_code, 404)
        self.mock_auth.get_user.assert_called_once_with('nobody-uid')
        self.assertEqual(self.db.docs, {})

    def test_the_target_is_looked_up_in_auth(self):
        self._post({'uid': TARGET, 'on': True})
        self.mock_auth.get_user.assert_called_once_with(TARGET)

    def test_writes_the_flag_doc_and_an_audit_row(self):
        resp = self._post({'uid': TARGET, 'on': True})
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.get_json(), {'uid': TARGET, 'renderOnDevice': True})
        flag = self.db.docs[f'renderFlags/{TARGET}']
        self.assertEqual(flag['renderOnDevice'], True)
        self.assertEqual(flag['setBy'], ADMIN)
        self.assertIsNotNone(flag['setAt'])
        rows = self._audit_rows()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]['action'], 'render-on-device')
        self.assertEqual((rows[0]['actorId'], rows[0]['targetId']), (ADMIN, TARGET))
        self.assertEqual(rows[0]['metadata'], {'on': True})
        self.assertIsNotNone(rows[0]['timestamp'])

    def test_off_overwrites_on_and_logs_again(self):
        self._post({'uid': TARGET, 'on': True})
        resp = self._post({'uid': TARGET, 'on': False})
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(self.db.docs[f'renderFlags/{TARGET}']['renderOnDevice'], False)
        self.assertEqual([r['metadata'] for r in self._audit_rows()], [{'on': True}, {'on': False}])

    def test_503_without_firestore(self):
        mock_auth = MagicMock(); mock_auth.verify_id_token.return_value = {'uid': ADMIN}
        with patch.object(_app, 'firebase_credentials_valid', True), \
             patch.object(_app, 'firebase_auth', mock_auth), \
             patch.object(_app, 'firestore_db', None):
            resp = self.client.post(ROUTE, json={'uid': TARGET, 'on': True}, headers={'Authorization': 'Bearer t'})
        self.assertEqual(resp.status_code, 503)


if __name__ == '__main__':
    unittest.main()
