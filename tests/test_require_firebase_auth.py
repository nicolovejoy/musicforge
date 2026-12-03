import json
import os
import unittest
from unittest.mock import MagicMock, patch

os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ['GOOGLE_APPLICATION_CREDENTIALS'] = ''

import app as _app
from flask import jsonify, g

# Registered at import time (not in setUpClass): once any test module in the
# same pytest run has made a request through _app.app, Flask refuses further
# app.route() calls ("already handled its first request"). Collection
# imports every test module before any test executes, so this is safe.
@_app.app.route('/__test/whoami')
@_app.require_firebase_auth
def _whoami():
    return jsonify({'uid': g.firebase_uid})


class RequireFirebaseAuthTests(unittest.TestCase):
    def setUp(self):
        self.client = _app.app.test_client()

    def _get(self, headers=None, uid='u1'):
        mock_auth = MagicMock()
        mock_auth.verify_id_token.return_value = {'uid': uid}
        with patch.object(_app, 'firebase_credentials_valid', True), \
             patch.object(_app, 'firebase_auth', mock_auth):
            return self.client.get('/__test/whoami', headers=headers or {})

    def test_missing_header_is_401(self):
        resp = self._get()
        self.assertEqual(resp.status_code, 401)
        self.assertEqual(json.loads(resp.data), {'error': 'Authentication required'})

    def test_invalid_token_is_401(self):
        mock_auth = MagicMock()
        mock_auth.verify_id_token.side_effect = _app.firebase_auth.InvalidIdTokenError('bad')
        with patch.object(_app, 'firebase_credentials_valid', True), \
             patch.object(_app, 'firebase_auth', mock_auth):
            resp = self.client.get('/__test/whoami', headers={'Authorization': 'Bearer nope'})
        self.assertEqual(resp.status_code, 401)

    def test_valid_token_passes_uid(self):
        resp = self._get(headers={'Authorization': 'Bearer ok'}, uid='u42')
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(json.loads(resp.data), {'uid': 'u42'})

    def test_credentials_not_configured_is_401_not_500(self):
        with patch.object(_app, 'firebase_credentials_valid', False):
            resp = self.client.get('/__test/whoami', headers={'Authorization': 'Bearer ok'})
        self.assertEqual(resp.status_code, 401)
