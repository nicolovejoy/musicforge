import json, os, unittest
from unittest.mock import MagicMock, patch
os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ['GOOGLE_APPLICATION_CREDENTIALS'] = ''
import app as _app
from fake_firestore import FakeFirestore
from test_band_ops import seed, OWNER, MEMBER, OTHER


class BandEndpointTests(unittest.TestCase):
    def setUp(self):
        self.client = _app.app.test_client()
        self.db = FakeFirestore(); seed(self.db)

    def _call(self, method, path, uid=OWNER, body=None, token=True):
        mock_auth = MagicMock(); mock_auth.verify_id_token.return_value = {'uid': uid}
        headers = {'Authorization': 'Bearer t'} if token else {}
        with patch.object(_app, 'firebase_credentials_valid', True), \
             patch.object(_app, 'firebase_auth', mock_auth), \
             patch.object(_app, 'firestore_db', self.db):
            return self.client.open(path, method=method, json=body, headers=headers)

    def test_evict_requires_auth(self):
        self.assertEqual(self._call('DELETE', f'/api/v2/bands/b1/members/{MEMBER}', token=False).status_code, 401)

    def test_leave_requires_auth(self):
        self.assertEqual(self._call('POST', '/api/v2/bands/b1/leave', token=False).status_code, 401)

    def test_create_requires_auth(self):
        self.assertEqual(self._call('POST', '/api/v2/bands', body={'name': 'Test'}, token=False).status_code, 401)

    def test_create_uses_authenticated_owner_and_server_code(self):
        resp = self._call('POST', '/api/v2/bands', uid=OTHER, body={'name': '  Test  ', 'ownerId': OWNER, 'code': 'forged'})
        self.assertEqual(resp.status_code, 200)
        band = resp.get_json()['band']
        self.assertEqual((band['name'], band['ownerId']), ('Test', OTHER))
        self.assertNotEqual(band['code'], 'forged')
        self.assertEqual(band['code'], 'test')  # #420: derived from the name, not the body
        self.assertTrue(self.db.collection('groups').document(band['id']).collection('members').document(OTHER).get().exists)

    def test_create_rejects_invalid_names_and_json_shapes(self):
        for body in [None, {}, {'name': ''}, {'name': '  '}, {'name': 42}, {'name': []}, ['name'], 'name', 5]:
            with self.subTest(body=body):
                self.assertEqual(self._call('POST', '/api/v2/bands', body=body).status_code, 400)

    def test_create_rejects_overlong_name_without_writes(self):
        before = dict(self.db.docs)
        response = self._call('POST', '/api/v2/bands', body={'name': 'x' * 101})
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.get_json(), {'error': 'name must be 100 characters or fewer'})
        self.assertEqual(self.db.docs, before)

    def test_leave_uses_authenticated_actor_not_body(self):
        resp = self._call('POST', '/api/v2/bands/b1/leave', uid=MEMBER, body={'uid': OWNER})
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.get_json(), {'removed': MEMBER})

    def test_leave_owner_refusals(self):
        resp = self._call('POST', '/api/v2/bands/b1/leave')
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.get_json()['error'], 'Transfer ownership to another member before leaving.')
        self.db.collection('groups').document('b1').collection('members').document(MEMBER).delete()
        resp = self._call('POST', '/api/v2/bands/b1/leave')
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.get_json()['error'], 'Delete the band instead — you are its only member.')

    def test_owner_evicts(self):
        resp = self._call('DELETE', f'/api/v2/bands/b1/members/{MEMBER}')
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(json.loads(resp.data), {'removed': MEMBER})

    def test_member_cannot_evict(self):
        resp = self._call('DELETE', f'/api/v2/bands/b1/members/{OWNER}', uid=MEMBER)
        self.assertEqual(resp.status_code, 403)
        self.assertIn('owner', json.loads(resp.data)['error'])

    def test_transfer(self):
        resp = self._call('POST', '/api/v2/bands/b1/transfer', body={'toUid': MEMBER})
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(json.loads(resp.data), {'ownerId': MEMBER})

    def test_transfer_missing_body_is_400(self):
        self.assertEqual(self._call('POST', '/api/v2/bands/b1/transfer', body={}).status_code, 400)

    def test_transfer_malformed_to_uid_is_400(self):
        resp = self._call('POST', '/api/v2/bands/b1/transfer', body={'toUid': 'a/b'})
        self.assertEqual(resp.status_code, 400)
        self.assertIn('toUid', json.loads(resp.data)['error'])

    def test_disband(self):
        resp = self._call('DELETE', '/api/v2/bands/b1')
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(json.loads(resp.data)['setlistsDeleted'], 0)

    def test_unshare_preview_owner_gets_sorted_setlists(self):
        resp = self._call('GET', '/api/v2/bands/b1/unshare-preview')
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(json.loads(resp.data), {'count': 2, 'setlists': [
            {'id': 's0', 'title': 'Set 0', 'ownerId': MEMBER},
            {'id': 's1', 'title': 'Set 1', 'ownerId': MEMBER},
        ]})

    def test_unshare_preview_non_owner_is_403(self):
        self.assertEqual(self._call('GET', '/api/v2/bands/b1/unshare-preview', uid=MEMBER).status_code, 403)

    def test_unshare_preview_requires_auth(self):
        self.assertEqual(self._call('GET', '/api/v2/bands/b1/unshare-preview', token=False).status_code, 401)

    def test_unshare_preview_unknown_band_is_404(self):
        self.assertEqual(self._call('GET', '/api/v2/bands/missing/unshare-preview').status_code, 404)

    def test_firestore_unavailable_is_503(self):
        mock_auth = MagicMock(); mock_auth.verify_id_token.return_value = {'uid': OWNER}
        with patch.object(_app, 'firebase_credentials_valid', True), \
             patch.object(_app, 'firebase_auth', mock_auth), \
             patch.object(_app, 'firestore_db', None):
            resp = self.client.delete('/api/v2/bands/b1', headers={'Authorization': 'Bearer t'})
        self.assertEqual(resp.status_code, 503)

    def test_lookup(self):
        resp = self._call('GET', '/api/v2/bands/lookup?code=blue-note', token=False)
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(json.loads(resp.data)['band']['id'], 'b1')
        self.assertEqual(self._call('GET', '/api/v2/bands/lookup?code=nope', token=False).status_code, 404)
        self.assertEqual(self._call('GET', '/api/v2/bands/lookup', token=False).status_code, 400)

    def test_lookup_anonymous_omits_owner_id(self):
        resp = self._call('GET', '/api/v2/bands/lookup?code=blue-note', token=False)
        self.assertEqual(resp.status_code, 200)
        self.assertIsNone(json.loads(resp.data)['band']['ownerId'])

    def test_lookup_authenticated_returns_owner_id(self):
        resp = self._call('GET', '/api/v2/bands/lookup?code=blue-note', uid=OTHER, token=True)
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(json.loads(resp.data)['band']['ownerId'], OWNER)

    def test_lookup_under_limit_still_returns_200(self):
        # A fresh limiter per test (see brief: a module-level limiter leaks
        # state across tests) with the default per_ip=60 headroom.
        with patch.object(_app, 'band_lookup_rate_limiter', _app.ClientErrorRateLimiter(per_ip=60, global_cap=2000)):
            resp = self._call('GET', '/api/v2/bands/lookup?code=blue-note', token=False)
        self.assertEqual(resp.status_code, 200)

    def test_lookup_past_per_ip_limit_is_429(self):
        limiter = _app.ClientErrorRateLimiter(per_ip=2, global_cap=2000)
        with patch.object(_app, 'band_lookup_rate_limiter', limiter):
            self.assertEqual(self._call('GET', '/api/v2/bands/lookup?code=blue-note', token=False).status_code, 200)
            self.assertEqual(self._call('GET', '/api/v2/bands/lookup?code=blue-note', token=False).status_code, 200)
            resp = self._call('GET', '/api/v2/bands/lookup?code=blue-note', token=False)
        self.assertEqual(resp.status_code, 429)
        self.assertEqual(json.loads(resp.data), {'error': 'Too many requests'})

    def test_lookup_refused_call_skips_firestore_query(self):
        limiter = _app.ClientErrorRateLimiter(per_ip=1, global_cap=2000)
        with patch.object(_app, 'band_lookup_rate_limiter', limiter):
            self.assertEqual(self._call('GET', '/api/v2/bands/lookup?code=blue-note', token=False).status_code, 200)
            with patch.object(self.db, 'collection', wraps=self.db.collection) as spy_collection:
                resp = self._call('GET', '/api/v2/bands/lookup?code=blue-note', token=False)
        self.assertEqual(resp.status_code, 429)
        spy_collection.assert_not_called()

    def test_join(self):
        resp = self._call('POST', '/api/v2/bands/join', uid=OTHER, body={'code': 'blue-note'})
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(json.loads(resp.data)['band']['code'], 'blue-note')
        self.assertEqual(self._call('POST', '/api/v2/bands/join', uid=OTHER, body={'code': 'blue-note'}).status_code, 409)
        self.assertEqual(self._call('POST', '/api/v2/bands/join', uid=OTHER, body={}).status_code, 400)
        self.assertEqual(self._call('POST', '/api/v2/bands/join', uid=OTHER, body={'code': 'x'}, token=False).status_code, 401)


class CutoverFenceTests(unittest.TestCase):
    """Merge-day cutover write fence, backend half (B12/D1).

    The rules half cannot fence group deletion — the backend uses the Admin
    SDK, which bypasses rules entirely — so the HTTP route carries the gate.
    """

    def setUp(self):
        self.client = _app.app.test_client()
        self.db = FakeFirestore(); seed(self.db)

    def _delete_band(self, fence_value, uid=OWNER):
        mock_auth = MagicMock(); mock_auth.verify_id_token.return_value = {'uid': uid}
        env = {} if fence_value is None else {'BANDS_CUTOVER_FENCE': fence_value}
        with patch.dict(os.environ, env, clear=False), \
             patch.object(_app, 'firebase_credentials_valid', True), \
             patch.object(_app, 'firebase_auth', mock_auth), \
             patch.object(_app, 'firestore_db', self.db), \
             patch.object(_app, 'disband_band') as spy_disband:
            spy_disband.return_value = {'bandId': 'b1', 'membersRemoved': 2,
                                        'setlistsDeleted': 2, 'resumed': False}
            if fence_value is None:
                os.environ.pop('BANDS_CUTOVER_FENCE', None)
            resp = self.client.delete('/api/v2/bands/b1', headers={'Authorization': 'Bearer t'})
        return resp, spy_disband

    def test_fence_on_refuses_with_503_and_never_calls_disband(self):
        resp, spy_disband = self._delete_band('1')
        self.assertEqual(resp.status_code, 503)
        # The status code alone would also pass if disband ran and then failed.
        spy_disband.assert_not_called()

    def test_fence_on_sets_retry_after_and_says_reads_still_work(self):
        resp, _ = self._delete_band('1')
        self.assertEqual(resp.headers.get('Retry-After'), '2700')
        body = json.loads(resp.data)
        self.assertTrue(body['fenced'])
        self.assertIn('read-only', body['error'])
        self.assertIn('Groove Sync', body['error'])

    def test_fence_accepts_the_documented_truthy_spellings(self):
        for value in ('1', 'true', 'TRUE', 'yes', 'Yes', ' true ', ' 1 '):
            with self.subTest(value=value):
                resp, spy_disband = self._delete_band(value)
                self.assertEqual(resp.status_code, 503)
                spy_disband.assert_not_called()

    def test_any_other_non_empty_value_fences(self):
        """The operator believing the fence is up is the whole point. An
        unrecognised spelling reads as ON, never as OFF: 'on' and 'enabled'
        used to read as OFF silently, with prod wide open behind a green
        checklist."""
        for value in ('on', 'ON', 'enabled', 'Enabled', 'up', 'y'):
            with self.subTest(value=value):
                resp, spy_disband = self._delete_band(value)
                self.assertEqual(resp.status_code, 503)
                spy_disband.assert_not_called()

    def test_an_unrecognised_value_warns_and_names_itself(self):
        with patch.dict(os.environ, {'BANDS_CUTOVER_FENCE': 'enabled'}, clear=False):
            with self.assertLogs(_app.app.logger, level='WARNING') as logs:
                self.assertTrue(_app.cutover_fence_active())
        self.assertTrue(any('enabled' in line for line in logs.output),
                        'the warning must name the value: %s' % logs.output)

    def test_a_recognised_spelling_does_not_warn(self):
        for value in ('1', 'true', 'yes', '0', 'false', 'no', 'off', ''):
            with self.subTest(value=value):
                with patch.dict(os.environ, {'BANDS_CUTOVER_FENCE': value}, clear=False):
                    with self.assertNoLogs(_app.app.logger, level='WARNING'):
                        _app.cutover_fence_active()

    def test_fence_unset_behaves_exactly_as_today(self):
        resp, spy_disband = self._delete_band(None)
        self.assertEqual(resp.status_code, 200)
        spy_disband.assert_called_once()

    def test_fence_off_values_do_not_fence_production(self):
        """An unset or falsy variable must never fence prod by accident."""
        for value in ('', ' ', '0', 'false', 'FALSE', ' false ', 'no', 'NO',
                      'off', 'Off'):
            with self.subTest(value=value):
                resp, spy_disband = self._delete_band(value)
                self.assertEqual(resp.status_code, 200)
                spy_disband.assert_called_once()

    def test_gate_is_read_per_request_not_captured_at_import(self):
        """The operator flips this by redeploying. A module-level constant
        would make the behaviour depend on import order, and a test that
        passes only because of import order is a test that lies."""
        first, _ = self._delete_band(None)
        self.assertEqual(first.status_code, 200)
        second, spy_disband = self._delete_band('1')
        self.assertEqual(second.status_code, 503)
        spy_disband.assert_not_called()
        third, _ = self._delete_band(None)
        self.assertEqual(third.status_code, 200)

    def test_fence_does_not_reach_the_operator_migration_path(self):
        """Step 6's migration apply runs UNDER the fence, from the operator's
        laptop with the Admin SDK. It imports band_ops directly and never calls
        this backend, so the env gate must not be able to block it."""
        import band_ops
        self.assertFalse(hasattr(band_ops, 'cutover_fence_active'))
        with patch.dict(os.environ, {'BANDS_CUTOVER_FENCE': '1'}, clear=False):
            result = band_ops.disband_band(self.db, 'b1', OWNER)
        self.assertEqual(result['bandId'], 'b1')

    def test_unauthenticated_delete_is_401_not_503_under_the_fence(self):
        """require_firebase_auth wraps the route, so it runs BEFORE the fence
        check. An unauthenticated curl therefore proves nothing about whether
        the fence is up — the merge-day done-test has to use a real token."""
        with patch.dict(os.environ, {'BANDS_CUTOVER_FENCE': '1'}, clear=False), \
             patch.object(_app, 'firebase_credentials_valid', True), \
             patch.object(_app, 'firestore_db', self.db), \
             patch.object(_app, 'disband_band') as spy_disband:
            resp = self.client.delete('/api/v2/bands/b1')
        self.assertEqual(resp.status_code, 401)
        spy_disband.assert_not_called()

    def test_fence_refuses_before_any_firestore_access(self):
        """503 before Firestore is touched, so a probe with a band id that does
        not exist still answers 503 while the fence is up."""
        mock_auth = MagicMock(); mock_auth.verify_id_token.return_value = {'uid': OWNER}
        with patch.dict(os.environ, {'BANDS_CUTOVER_FENCE': '1'}, clear=False), \
             patch.object(_app, 'firebase_credentials_valid', True), \
             patch.object(_app, 'firebase_auth', mock_auth), \
             patch.object(_app, 'firestore_db', self.db), \
             patch.object(self.db, 'collection', wraps=self.db.collection) as spy_collection:
            resp = self.client.delete('/api/v2/bands/no-such-band',
                                      headers={'Authorization': 'Bearer t'})
        self.assertEqual(resp.status_code, 503)
        spy_collection.assert_not_called()

    def test_other_band_routes_stay_open_under_the_fence(self):
        """Create, Leave, join, evict, transfer and unshare-preview write no
        setlist document. Deliberately not fenced — see the brief's 'what is
        NOT fenced' section.

        unshare-preview matters most here: it is read-only, and it is what the
        delete dialog calls to name the affected setlists. Fencing it would
        leave the owner unable to see what a delete would change while the
        fence is up, for no gain — it writes nothing."""
        mock_auth = MagicMock(); mock_auth.verify_id_token.return_value = {'uid': OWNER}

        def call(path, method, body=None, uid=OWNER):
            db = FakeFirestore(); seed(db)
            mock_auth.verify_id_token.return_value = {'uid': uid}
            with patch.dict(os.environ, {'BANDS_CUTOVER_FENCE': '1'}, clear=False), \
                 patch.object(_app, 'firebase_credentials_valid', True), \
                 patch.object(_app, 'firebase_auth', mock_auth), \
                 patch.object(_app, 'firestore_db', db):
                return self.client.open(path, method=method, json=body,
                                        headers={'Authorization': 'Bearer t'})

        self.assertEqual(call(f'/api/v2/bands/b1/members/{MEMBER}', 'DELETE').status_code, 200)
        self.assertEqual(call('/api/v2/bands/b1/transfer', 'POST', {'toUid': MEMBER}).status_code, 200)
        self.assertEqual(call('/api/v2/bands/join', 'POST', {'code': 'blue-note'}).status_code, 409)
        self.assertEqual(call('/api/v2/bands', 'POST', {'name': 'Under the fence'}).status_code, 200)
        self.assertEqual(call('/api/v2/bands/b1/leave', 'POST', uid=MEMBER).status_code, 200)
        self.assertEqual(call('/api/v2/bands/b1/unshare-preview', 'GET').status_code, 200)

    def test_the_fence_wraps_delete_and_only_delete(self):
        """The two post-merge invariants, asserted together so neither can be
        lost quietly: BANDS_CUTOVER_FENCE closes DELETE /api/v2/bands/<id>,
        and leaves GET /api/v2/bands/<id>/unshare-preview open."""
        mock_auth = MagicMock(); mock_auth.verify_id_token.return_value = {'uid': OWNER}
        with patch.dict(os.environ, {'BANDS_CUTOVER_FENCE': '1'}, clear=False), \
             patch.object(_app, 'firebase_credentials_valid', True), \
             patch.object(_app, 'firebase_auth', mock_auth), \
             patch.object(_app, 'firestore_db', self.db):
            fenced = self.client.delete('/api/v2/bands/b1',
                                        headers={'Authorization': 'Bearer t'})
            preview = self.client.get('/api/v2/bands/b1/unshare-preview',
                                      headers={'Authorization': 'Bearer t'})
        self.assertEqual(fenced.status_code, 503)
        self.assertTrue(json.loads(fenced.data)['fenced'])
        self.assertEqual(preview.status_code, 200)
        self.assertNotIn('fenced', json.loads(preview.data))
