"""Hermetic OAuth route tests: real Flask/auth decorator, fake Firestore/Google."""
import io
from datetime import datetime, timedelta, timezone
from unittest.mock import Mock
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlsplit

import pytest
from cryptography.fernet import Fernet
from flask import Flask
import app as application
import drive_oauth as oauth
from fake_firestore import FakeFirestore, _DocRef

BASE = '/api/v2/drive/oauth'
AUTH = {'Authorization': 'Bearer firebase-test'}


@pytest.fixture
def env(monkeypatch):
    key = Fernet.generate_key()
    values = {
        'GOOGLE_DRIVE_OAUTH_CLIENT_ID': 'client-id',
        'GOOGLE_DRIVE_OAUTH_CLIENT_SECRET': 'client-secret',
        'GOOGLE_DRIVE_OAUTH_REDIRECT_URI': 'https://localhost/api/v2/drive/oauth/callback',
        'GOOGLE_DRIVE_OAUTH_FRONTEND_URL': 'https://localhost',
        'DRIVE_TOKEN_ENCRYPTION_KEY': key.decode(),
    }
    for name, value in values.items():
        monkeypatch.setenv(name, value)
    db = FakeFirestore()
    # Exercise the production transaction decorator, including its commit, with
    # a minimal in-memory transaction. No Firestore service is contacted.
    class Transaction:
        _max_attempts = 1
        _read_only = False
        _id = b'test-transaction'
        def _clean_up(self): pass
        def _begin(self, retry_id=None): pass
        def delete(self, ref): self.pending = lambda: ref.delete()
        def set(self, ref, data): self.pending = lambda: ref.set(data)
        def _commit(self):
            if hasattr(self, 'pending'): self.pending()
        def _rollback(self): pass
    db.transaction = Transaction
    original_get = _DocRef.get
    monkeypatch.setattr(_DocRef, 'get', lambda self, transaction=None, **rpc_kwargs: original_get(self))
    monkeypatch.setattr(application, 'firebase_credentials_valid', True)
    verify = Mock(return_value={'uid': 'user-a'})
    monkeypatch.setattr(application.firebase_auth, 'verify_id_token', verify)
    provider = Mock(return_value={'refresh_token': 'refresh-secret', 'access_token': 'access-secret', 'expires_in': 3600})
    monkeypatch.setattr(oauth, '_post_form', provider)
    app = Flask(__name__)
    app.testing = True
    oauth.register_drive_oauth_routes(app, application.require_firebase_auth, lambda: db)
    return app.test_client(), db, provider, Fernet(key), verify


def start(client):
    response = client.post(BASE + '/start', headers=AUTH)
    assert response.status_code == 200
    return parse_qs(urlsplit(response.json['authorizationUrl']).query)['state'][0]


def connect(env):
    client, db, provider, cipher, verify = env
    state = start(client)
    response = client.get(BASE + '/callback', query_string={'state': state, 'code': 'auth-code'})
    assert response.location == 'https://localhost/settings?drive=connected'
    return response


@pytest.mark.parametrize('method,path', [('post', '/start'), ('post', '/token'), ('delete', '')])
def test_requires_firebase_auth_even_if_require_auth_false(env, monkeypatch, method, path):
    monkeypatch.setenv('REQUIRE_AUTH', 'false')
    client, db, provider, _, verify = env
    assert getattr(client, method)(BASE + path).status_code == 401
    verify.side_effect = application.firebase_auth.InvalidIdTokenError('invalid')
    assert getattr(client, method)(BASE + path, headers=AUTH).status_code == 401
    assert not db.docs
    provider.assert_not_called()


def test_start_scope_offline_cookie_and_hashed_state(env):
    client, db, provider, _, _ = env
    response = client.post(BASE + '/start', headers=AUTH)
    params = parse_qs(urlsplit(response.json['authorizationUrl']).query)
    assert params['scope'] == [oauth.DRIVE_SCOPE]
    assert params['access_type'] == ['offline']
    assert params['prompt'] == ['consent']
    state = params['state'][0]
    record = db.docs['driveOAuthStates/' + oauth._state_id(state)]
    assert record['uid'] == 'user-a'
    assert record['expiresAt'] > datetime.now(timezone.utc)
    assert state not in repr(db.docs)
    for flag in ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=' + BASE]:
        assert flag in response.headers['Set-Cookie']
    assert response.headers['Cache-Control'] == 'no-store'
    provider.assert_not_called()


def test_callback_encrypts_and_replay_cannot_exchange_again(env):
    client, db, provider, cipher, _ = env
    state = start(client)
    url = BASE + '/callback?state=' + state + '&code=auth-code'
    response = client.get(url)
    record = db.docs['driveOAuthCredentials/user-a']
    assert cipher.decrypt(record['refreshTokenCiphertext'].encode()) == b'refresh-secret'
    assert 'refresh-secret' not in repr(db.docs)
    assert 'access-secret' not in repr(db.docs)
    assert 'secret' not in response.get_data(as_text=True)
    assert 'driveOAuthStates/' + oauth._state_id(state) not in db.docs
    client.set_cookie(oauth.STATE_COOKIE, state, path=BASE)
    assert client.get(url).location.endswith('drive=error')
    provider.assert_called_once()
    assert provider.call_args.args[1]['grant_type'] == 'authorization_code'


@pytest.mark.parametrize('failure', ['no-cookie', 'wrong-state', 'expired', 'denied', 'missing-code'])
def test_invalid_callback_cannot_store_credentials(env, failure):
    client, db, provider, _, _ = env
    state = start(client)
    query = {'state': state, 'code': 'auth-code'}
    if failure == 'no-cookie': client.delete_cookie(oauth.STATE_COOKIE, path=BASE)
    if failure == 'wrong-state': query['state'] = 'attacker'
    if failure == 'expired': db.docs['driveOAuthStates/' + oauth._state_id(state)]['expiresAt'] = datetime.now(timezone.utc) - timedelta(seconds=1)
    if failure == 'denied': query['error'] = 'access_denied'
    if failure == 'missing-code': del query['code']
    assert client.get(BASE + '/callback', query_string=query).location.endswith('drive=error')
    assert 'driveOAuthCredentials/user-a' not in db.docs
    provider.assert_not_called()


@pytest.mark.parametrize('result', [{}, {'refresh_token': ''}, oauth.GoogleOAuthError('invalid_grant', 400)])
def test_exchange_failure_is_safe(env, result):
    client, db, provider, _, _ = env
    state = start(client)
    if isinstance(result, Exception): provider.side_effect = result
    else: provider.return_value = result
    response = client.get(BASE + '/callback', query_string={'state': state, 'code': 'code'})
    assert response.location.endswith('drive=error')
    assert 'driveOAuthCredentials/user-a' not in db.docs


def test_refresh_returns_only_access_token_and_isolates_uids(env):
    client, db, provider, _, verify = env
    connect(env)
    response = client.post(BASE + '/token', headers=AUTH)
    assert response.json == {'access_token': 'access-secret', 'expires_in': 3600}
    assert response.headers['Cache-Control'] == 'no-store'
    assert provider.call_args.args[1]['refresh_token'] == 'refresh-secret'
    verify.return_value = {'uid': 'user-b'}
    assert client.post(BASE + '/token', headers=AUTH).status_code == 404
    assert client.delete(BASE, headers=AUTH).status_code == 204
    assert 'driveOAuthCredentials/user-a' in db.docs


@pytest.mark.parametrize('code,status,retained', [('invalid_grant', 401, False), ('temporarily_unavailable', 502, True)])
def test_refresh_failure(env, code, status, retained):
    client, db, provider, _, _ = env
    connect(env)
    provider.side_effect = oauth.GoogleOAuthError(code, 400)
    assert client.post(BASE + '/token', headers=AUTH).status_code == status
    assert ('driveOAuthCredentials/user-a' in db.docs) == retained


@pytest.mark.parametrize('data', [{}, {'access_token': '', 'expires_in': 3600}, {'access_token': 'a', 'expires_in': -1}, {'access_token': 'a', 'expires_in': True}])
def test_malformed_refresh_response(env, data):
    client, _, provider, _, _ = env
    connect(env)
    provider.return_value = data
    assert client.post(BASE + '/token', headers=AUTH).status_code == 502


def test_disconnect_revokes_then_deletes_and_is_idempotent(env):
    client, db, provider, _, _ = env
    connect(env)
    assert client.delete(BASE, headers=AUTH).status_code == 204
    provider.assert_called_with(oauth.GOOGLE_REVOKE_URL, {'token': 'refresh-secret'})
    assert 'driveOAuthCredentials/user-a' not in db.docs
    count = provider.call_count
    assert client.delete(BASE, headers=AUTH).status_code == 204
    assert provider.call_count == count


@pytest.mark.parametrize('code,status,expected', [('provider_error', 503, 502), ('invalid_client', 400, 502), ('invalid_token', 400, 204)])
def test_disconnect_failure_preserves_retryable_grant(env, code, status, expected):
    client, db, provider, _, _ = env
    connect(env)
    provider.side_effect = oauth.GoogleOAuthError(code, status)
    assert client.delete(BASE, headers=AUTH).status_code == expected
    assert ('driveOAuthCredentials/user-a' in db.docs) == (expected != 204)


def test_unreadable_credential_never_reaches_google(env):
    client, db, provider, _, _ = env
    db.docs['driveOAuthCredentials/user-a'] = {'refreshTokenCiphertext': 'broken'}
    assert client.post(BASE + '/token', headers=AUTH).status_code == 500
    assert client.delete(BASE, headers=AUTH).status_code == 204
    provider.assert_not_called()


@pytest.mark.parametrize('name,value', [('DRIVE_TOKEN_ENCRYPTION_KEY', ''), ('DRIVE_TOKEN_ENCRYPTION_KEY', 'broken'), ('GOOGLE_DRIVE_OAUTH_CLIENT_SECRET', ''), ('GOOGLE_DRIVE_OAUTH_REDIRECT_URI', 'https://different.example/api/v2/drive/oauth/callback')])
def test_configuration_fails_closed(env, monkeypatch, name, value):
    client, db, provider, _, _ = env
    monkeypatch.setenv(name, value)
    assert client.post(BASE + '/start', headers=AUTH).status_code == 503
    assert client.post(BASE + '/token', headers=AUTH).status_code == 503
    assert not db.docs
    provider.assert_not_called()


@pytest.mark.parametrize('failure', [URLError('offline'), HTTPError('https://google', 400, 'bad', {}, io.BytesIO(b'{"error":"invalid_grant"}'))])
def test_http_errors_are_sanitized(monkeypatch, failure):
    monkeypatch.setattr(oauth, 'urlopen', Mock(side_effect=failure))
    with pytest.raises(oauth.GoogleOAuthError):
        oauth._post_form(oauth.GOOGLE_TOKEN_URL, {'refresh_token': 'secret'})


def test_http_form_encoding_and_refresh_timeout(monkeypatch):
    response = Mock()
    response.__enter__ = Mock(return_value=response)
    response.__exit__ = Mock(return_value=False)
    response.read.return_value = b'{"access_token":"access","expires_in":3600}'
    http = Mock(return_value=response)
    monkeypatch.setattr(oauth, 'urlopen', http)
    assert oauth._post_form(oauth.GOOGLE_TOKEN_URL, {'refresh_token': 'a+b&c'})['access_token'] == 'access'
    assert http.call_args.kwargs == {'timeout': 2}
    assert http.call_args.args[0].data == b'refresh_token=a%2Bb%26c'


def test_callback_allows_longer_timeout_for_authorization_code_exchange(env):
    client, _, provider, _, _ = env
    state = start(client)
    assert client.get(BASE + '/callback', query_string={'state': state, 'code': 'code'}).location.endswith('drive=connected')
    assert provider.call_args.kwargs == {'timeout': 10}


def test_disconnect_during_exchange_cannot_reconnect(env):
    client, db, provider, _, _ = env
    state = start(client)
    def exchange(url, fields, **kwargs):
        if url == oauth.GOOGLE_TOKEN_URL:
            assert kwargs == {'timeout': 10}
            assert client.delete(BASE, headers=AUTH).status_code == 204
            return {'refresh_token': 'late-token'}
        assert url == oauth.GOOGLE_REVOKE_URL
        assert kwargs == {}
        assert fields == {'token': 'late-token'}
        return {}
    provider.side_effect = exchange
    assert client.get(BASE + '/callback', query_string={'state': state, 'code': 'code'}).location.endswith('drive=error')
    assert 'driveOAuthCredentials/user-a' not in db.docs
    provider.assert_called_with(oauth.GOOGLE_REVOKE_URL, {'token': 'late-token'})


@pytest.mark.parametrize('failure', ['encrypt', 'save-exception', 'superseded'])
@pytest.mark.parametrize('revoke_error', [None, oauth.GoogleOAuthError(), RuntimeError('transport failure')])
def test_unsaved_grant_is_revoked_and_callback_redirects(env, monkeypatch, failure, revoke_error):
    client, db, provider, cipher, _ = env
    response = client.post(BASE + '/start', headers=AUTH, json={'returnTo': '/songforge?driveCreate=1'})
    state = parse_qs(urlsplit(response.json['authorizationUrl']).query)['state'][0]
    if failure == 'encrypt':
        # A stand-in, not a patch on the Fernet object: its methods are
        # read-only in newer cryptography releases.
        failing_cipher = Mock(wraps=cipher)
        failing_cipher.encrypt.side_effect = RuntimeError('encryption failed')
        monkeypatch.setattr(oauth, '_fernet', lambda config: failing_cipher)
    elif failure == 'save-exception':
        original_set = _DocRef.set

        def fail_credential_write(ref, data, *args, **kwargs):
            if ref.path == 'driveOAuthCredentials/user-a':
                raise RuntimeError('Firestore unavailable')
            return original_set(ref, data, *args, **kwargs)

        monkeypatch.setattr(_DocRef, 'set', fail_credential_write)
    else:
        monkeypatch.setattr(oauth, '_save_current_grant', Mock(return_value=False))

    provider.side_effect = [{'refresh_token': 'new-token'}, revoke_error or {}]
    response = client.get(BASE + '/callback', query_string={'state': state, 'code': 'code'})

    # No stored credential must mean revocation is attempted for the live grant.
    assert 'driveOAuthCredentials/user-a' not in db.docs
    assert provider.call_count == 2
    provider.assert_called_with(oauth.GOOGLE_REVOKE_URL, {'token': 'new-token'})
    assert response.status_code == 302
    assert response.location == 'https://localhost/songforge?driveCreate=1&drive=error'
    assert 'Max-Age=0' in response.headers['Set-Cookie']


# Failure scenario: an earlier, superseded callback receives a new token after
# a working grant has already been stored. Google revocation is grant-wide, so
# revoking the new token would also break the working connection.
def test_superseded_callback_preserves_existing_grant(env, monkeypatch, caplog):
    client, db, provider, cipher, _ = env
    connect(env)
    provider.reset_mock()
    state = start(client)
    monkeypatch.setattr(oauth, '_save_current_grant', Mock(return_value=False))
    provider.return_value = {'refresh_token': 'new-token'}

    response = client.get(BASE + '/callback', query_string={'state': state, 'code': 'code'})

    assert response.location.endswith('drive=error')
    assert cipher.decrypt(db.docs['driveOAuthCredentials/user-a']['refreshTokenCiphertext'].encode()) == b'refresh-secret'
    provider.assert_called_once()
    assert 'preserving the existing Drive connection' in caplog.text
    assert 'new-token' not in caplog.text


# Failure scenario: Firestore cannot confirm whether another callback has
# stored a credential. Preserve the token rather than risk revoking a live
# Google authorization grant.
def test_superseded_callback_preserves_grant_when_credential_read_fails(env, monkeypatch, caplog):
    client, _, provider, _, _ = env
    state = start(client)
    credential_ref = Mock()
    credential_ref.get.side_effect = RuntimeError('Firestore unavailable')
    monkeypatch.setattr(oauth, '_save_current_grant', Mock(return_value=False))
    monkeypatch.setattr(oauth, '_credential_ref', lambda db, uid: credential_ref)
    provider.return_value = {'refresh_token': 'new-token'}

    response = client.get(BASE + '/callback', query_string={'state': state, 'code': 'code'})

    assert response.location.endswith('drive=error')
    provider.assert_called_once()
    assert 'could not confirm whether a Drive connection exists' in caplog.text
    assert 'new-token' not in caplog.text


@pytest.mark.parametrize('failure', ['encrypt', 'save-exception'])
@pytest.mark.parametrize('credential_state', ['existing', 'unavailable'])
def test_failed_callback_preserves_grant_when_credential_is_live_or_unknown(
        env, monkeypatch, caplog, failure, credential_state):
    client, db, provider, cipher, _ = env
    if credential_state == 'existing':
        connect(env)
        provider.reset_mock()
    state = start(client)

    if failure == 'encrypt':
        # A stand-in, not a patch on the Fernet object: its methods are
        # read-only in newer cryptography releases.
        failing_cipher = Mock(wraps=cipher)
        failing_cipher.encrypt.side_effect = RuntimeError('encryption failed')
        monkeypatch.setattr(oauth, '_fernet', lambda config: failing_cipher)
    else:
        monkeypatch.setattr(
            oauth, '_save_current_grant', Mock(side_effect=RuntimeError('Firestore unavailable')))

    if credential_state == 'unavailable':
        credential_ref = Mock()
        credential_ref.get.side_effect = RuntimeError('Firestore unavailable')
        monkeypatch.setattr(oauth, '_credential_ref', lambda db, uid: credential_ref)

    provider.return_value = {'refresh_token': 'new-token'}
    response = client.get(BASE + '/callback', query_string={'state': state, 'code': 'code'})

    assert response.location.endswith('drive=error')
    provider.assert_called_once()
    assert 'new-token' not in caplog.text
    if credential_state == 'existing':
        assert cipher.decrypt(db.docs['driveOAuthCredentials/user-a']['refreshTokenCiphertext'].encode()) == b'refresh-secret'
        assert 'preserving the existing Drive connection' in caplog.text
    else:
        assert 'could not confirm whether a Drive connection exists' in caplog.text


@pytest.mark.parametrize('collection', ['driveOAuthStates', 'driveOAuthAttempts'])
def test_start_storage_failure_returns_sanitized_error(env, monkeypatch, collection):
    client, db, provider, _, _ = env
    original_set = _DocRef.set

    def fail_selected_write(ref, data, *args, **kwargs):
        if ref.path.startswith(collection + '/'):
            raise RuntimeError('private Firestore failure detail')
        return original_set(ref, data, *args, **kwargs)

    monkeypatch.setattr(_DocRef, 'set', fail_selected_write)
    response = client.post(BASE + '/start', headers=AUTH)
    assert response.status_code == 503
    assert response.json == {'error': 'Could not start Google Drive connection', 'code': 'oauth_storage_error'}
    assert 'Set-Cookie' not in response.headers
    assert 'driveOAuthCredentials/user-a' not in db.docs
    provider.assert_not_called()


@pytest.mark.parametrize('method,path', [('post', '/token'), ('delete', '')])
def test_credential_read_storage_failure_returns_coded_error(env, monkeypatch, method, path):
    client, _, provider, _, _ = env
    original_get = _DocRef.get

    def fail_credential_read(ref, *args, **kwargs):
        if ref.path == 'driveOAuthCredentials/user-a':
            raise RuntimeError('private Firestore failure detail')
        return original_get(ref, *args, **kwargs)

    monkeypatch.setattr(_DocRef, 'get', fail_credential_read)
    response = getattr(client, method)(BASE + path, headers=AUTH)
    assert response.status_code == 503
    assert response.json == {'error': 'Could not access Google Drive connection', 'code': 'oauth_storage_error'}
    provider.assert_not_called()


def test_disconnect_attempt_delete_storage_failure_returns_coded_error(env, monkeypatch):
    client, _, provider, _, _ = env
    original_delete = _DocRef.delete

    def fail_attempt_delete(ref, *args, **kwargs):
        if ref.path == 'driveOAuthAttempts/user-a':
            raise RuntimeError('private Firestore failure detail')
        return original_delete(ref, *args, **kwargs)

    monkeypatch.setattr(_DocRef, 'delete', fail_attempt_delete)
    response = client.delete(BASE, headers=AUTH)
    assert response.status_code == 503
    assert response.json == {'error': 'Could not access Google Drive connection', 'code': 'oauth_storage_error'}
    provider.assert_not_called()


@pytest.mark.parametrize('method,path', [('post', '/token'), ('delete', '')])
def test_credential_delete_storage_failure_returns_coded_error(env, monkeypatch, method, path):
    client, _, provider, _, _ = env
    connect(env)
    monkeypatch.setattr(oauth, '_delete_current_grant', Mock(side_effect=RuntimeError('Firestore unavailable')))
    if method == 'post':
        provider.side_effect = oauth.GoogleOAuthError('invalid_grant', 400)

    response = getattr(client, method)(BASE + path, headers=AUTH)
    assert response.status_code == 503
    assert response.json == {'error': 'Could not access Google Drive connection', 'code': 'oauth_storage_error'}


def test_old_refresh_failure_cannot_delete_replacement(env):
    client, db, provider, cipher, _ = env
    connect(env)

    def refresh(*args):
        db.docs['driveOAuthCredentials/user-a'] = {'refreshTokenCiphertext': cipher.encrypt(b'new-token').decode()}
        raise oauth.GoogleOAuthError('invalid_grant', 400)

    provider.side_effect = refresh
    response = client.post(BASE + '/token', headers=AUTH)
    assert response.status_code == 503
    assert response.json == {'error': 'Google Drive connection changed; retry', 'code': 'credential_replaced'}
    assert 'driveOAuthCredentials/user-a' in db.docs


def test_disconnect_does_not_claim_success_when_credential_is_replaced(env):
    client, db, provider, cipher, _ = env
    connect(env)

    def revoke(url, fields):
        assert url == oauth.GOOGLE_REVOKE_URL
        assert fields == {'token': 'refresh-secret'}
        db.docs['driveOAuthCredentials/user-a'] = {'refreshTokenCiphertext': cipher.encrypt(b'new-token').decode()}
        return {}

    provider.side_effect = revoke
    response = client.delete(BASE, headers=AUTH)
    assert response.status_code == 503
    assert response.json == {'error': 'Google Drive connection changed; retry', 'code': 'credential_replaced'}
    assert 'driveOAuthCredentials/user-a' in db.docs


@pytest.mark.parametrize('path', ['/browse?view=mine#charts', '/songforge?driveCreate=1'])
def test_callback_returns_to_original_page(env, path):
    client, db, provider, _, _ = env
    response = client.post(BASE + '/start', headers=AUTH, json={'returnTo': path})
    state = parse_qs(urlsplit(response.json['authorizationUrl']).query)['state'][0]
    assert db.docs['driveOAuthStates/' + oauth._state_id(state)]['returnTo'] == path
    response = client.get(BASE + '/callback', query_string={'state': state, 'code': 'code'})
    target = urlsplit(response.location)
    assert target.netloc == 'localhost'
    assert target.path == urlsplit(path).path
    assert parse_qs(target.query)['drive'] == ['connected']
    assert target.fragment == urlsplit(path).fragment


@pytest.mark.parametrize('path', ['https://evil.example', '//evil.example', '/\\evil.example', '/\nevil.example', None])
def test_return_path_rejects_external_redirects(env, path):
    client, db, _, _, _ = env
    response = client.post(BASE + '/start', headers=AUTH, json={'returnTo': path})
    state = parse_qs(urlsplit(response.json['authorizationUrl']).query)['state'][0]
    assert db.docs['driveOAuthStates/' + oauth._state_id(state)]['returnTo'] == '/settings'


def test_disconnect_deletes_unreadable_credential_without_revoking(env):
    client, db, provider, _, _ = env
    db.collection('driveOAuthCredentials').document('user-a').set({'refreshTokenCiphertext': 'old-key-ciphertext'})
    assert client.delete(BASE, headers=AUTH).status_code == 204
    assert 'driveOAuthCredentials/user-a' not in db.docs
    provider.assert_not_called()


HEALTH_ENV_NAMES = (
    'GOOGLE_DRIVE_OAUTH_CLIENT_ID', 'GOOGLE_DRIVE_OAUTH_CLIENT_SECRET',
    'GOOGLE_DRIVE_OAUTH_REDIRECT_URI', 'GOOGLE_DRIVE_OAUTH_FRONTEND_URL',
    'DRIVE_TOKEN_ENCRYPTION_KEY',
)


def test_health_is_unauthenticated_ready_and_private(env):
    client, db, provider, _, verify = env
    response = client.get(BASE + '/health')
    assert response.status_code == 200
    assert response.json == {'ready': True}
    assert response.headers['Cache-Control'] == 'no-store'
    assert response.headers['Pragma'] == 'no-cache'
    assert not db.docs
    provider.assert_not_called()
    verify.assert_not_called()


@pytest.mark.parametrize('name', HEALTH_ENV_NAMES)
@pytest.mark.parametrize('missing', [True, False], ids=['unset', 'empty'])
def test_health_fails_for_each_missing_variable_without_disclosure(env, monkeypatch, caplog, name, missing):
    client, db, provider, _, verify = env
    values = [getattr(oauth.OAuthConfig.from_env(), field) for field in
              ('client_id', 'client_secret', 'redirect_uri', 'frontend_url', 'encryption_key')]
    if missing:
        monkeypatch.delenv(name)
    else:
        monkeypatch.setenv(name, '')
    with caplog.at_level('WARNING', logger='drive_oauth'):
        response = client.get(BASE + '/health')
    assert response.status_code == 503
    assert response.json == {'ready': False}
    assert response.headers['Cache-Control'] == 'no-store'
    assert name in caplog.text
    assert all(variable not in response.text for variable in HEALTH_ENV_NAMES)
    assert all(value not in response.text and value not in caplog.text for value in values)
    assert not db.docs
    provider.assert_not_called()
    verify.assert_not_called()


@pytest.mark.parametrize('value', ['broken-secret-key', 'non-ascii-🔑'])
def test_health_rejects_malformed_fernet_without_disclosure(env, monkeypatch, caplog, value):
    client, _, _, _, _ = env
    monkeypatch.setenv('DRIVE_TOKEN_ENCRYPTION_KEY', value)
    with caplog.at_level('WARNING', logger='drive_oauth'):
        response = client.get(BASE + '/health')
    assert response.status_code == 503
    assert response.json == {'ready': False}
    assert 'DRIVE_TOKEN_ENCRYPTION_KEY' in caplog.text
    assert 'DRIVE_TOKEN_ENCRYPTION_KEY' not in response.text
    assert value not in caplog.text and value not in response.text


def test_health_missing_frontend_cannot_hide_behind_previous_production_default(env, monkeypatch):
    client, _, _, _, _ = env
    monkeypatch.setenv('GOOGLE_DRIVE_OAUTH_REDIRECT_URI', 'https://www.musicforge.org/api/v2/drive/oauth/callback')
    monkeypatch.delenv('GOOGLE_DRIVE_OAUTH_FRONTEND_URL')
    assert client.get(BASE + '/health').status_code == 503


@pytest.mark.parametrize('value', ['https://elsewhere.example/api/v2/drive/oauth/callback', 'https://[broken'])
def test_health_invalid_url_config_fails_closed_without_disclosure(env, monkeypatch, caplog, value):
    client, _, _, _, _ = env
    monkeypatch.setenv('GOOGLE_DRIVE_OAUTH_REDIRECT_URI', value)
    with caplog.at_level('WARNING', logger='drive_oauth'):
        response = client.get(BASE + '/health')
    assert response.status_code == 503
    assert response.json == {'ready': False}
    assert 'GOOGLE_DRIVE_OAUTH_REDIRECT_URI' in caplog.text
    assert value not in caplog.text and value not in response.text


def test_health_requires_firestore_client(env, caplog):
    app = Flask(__name__)
    oauth.register_drive_oauth_routes(app, application.require_firebase_auth, lambda: None)
    with caplog.at_level('WARNING', logger='drive_oauth'):
        response = app.test_client().get(BASE + '/health')
    assert response.status_code == 503
    assert response.json == {'ready': False}
    assert response.headers['Cache-Control'] == 'no-store'
    assert 'firestore_db' in caplog.text
