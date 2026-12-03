"""A signed-in test client for routes behind app.require_firebase_auth.

`signed_in_client(self, app_module)` returns a Flask test client whose every
request carries a bearer token, and makes app.py verify that token to `uid`
for the rest of the test (the two patches are undone by addCleanup).
"""
from unittest.mock import MagicMock, patch

TEST_UID = 'test-uid'


def signed_in_client(testcase, app_module, uid=TEST_UID):
    mock_auth = MagicMock()
    mock_auth.verify_id_token.return_value = {'uid': uid}
    for patcher in (patch.object(app_module, 'firebase_credentials_valid', True),
                    patch.object(app_module, 'firebase_auth', mock_auth)):
        patcher.start()
        testcase.addCleanup(patcher.stop)
    client = app_module.app.test_client()
    client.environ_base['HTTP_AUTHORIZATION'] = 'Bearer test-token'
    return client
