"""GET /api/v2/library/releases/<tag>/zip: presigned GET for Eric's release zip."""
import os, unittest
from unittest.mock import MagicMock, patch
from botocore.exceptions import ClientError
os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ['GOOGLE_APPLICATION_CREDENTIALS'] = ''
import app as _app


def _route(tag):
    return f'/api/v2/library/releases/{tag}/zip'


class LibraryReleaseZipTests(unittest.TestCase):
    def setUp(self):
        self.client = _app.app.test_client()
        self.s3 = MagicMock()
        self.s3.generate_presigned_url.return_value = 'https://s3.example/signed'

    def _get(self, tag, token=True):
        auth = MagicMock(); auth.verify_id_token.return_value = {'uid': 'u1'}
        headers = {'Authorization': 'Bearer t'} if token else {}
        with patch.object(_app, 'firebase_credentials_valid', True), \
             patch.object(_app, 'firebase_auth', auth), \
             patch.object(_app, 's3_client', self.s3):
            return self.client.get(_route(tag), headers=headers)

    def test_good_tag_returns_url(self):
        resp = self._get('bundle-2')
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.get_json(), {'url': 'https://s3.example/signed', 'expiresIn': 600})
        self.s3.head_object.assert_called_once_with(Bucket=_app.S3_BUCKET, Key='bundles/bundle-2.musicforge.zip')
        kwargs = self.s3.generate_presigned_url.call_args.kwargs
        self.assertEqual(kwargs['ExpiresIn'], 600)
        self.assertEqual(kwargs['Params']['Key'], 'bundles/bundle-2.musicforge.zip')

    def test_bad_tags_are_400(self):
        for tag in ['bundle-0', 'bundle-x', '..', 'bundle-..', 'bundle-01', 'bundle-1234567', 'Bundle-2', 'bundle-2%0A']:
            with self.subTest(tag=tag):
                resp = self._get(tag)
                self.assertEqual(resp.status_code, 400)
                self.assertEqual(resp.get_json(), {'code': 'bad-tag'})
        self.s3.head_object.assert_not_called()

    def test_empty_tag_does_not_reach_the_handler(self):
        self.assertIn(self.client.get('/api/v2/library/releases//zip').status_code, (404, 308, 301))
        self.s3.head_object.assert_not_called()

    def test_missing_object_is_404(self):
        for code in ('404', 'NoSuchKey'):
            with self.subTest(code=code):
                self.s3.head_object.side_effect = ClientError({'Error': {'Code': code}}, 'HeadObject')
                resp = self._get('bundle-2')
                self.assertEqual(resp.status_code, 404)
                self.assertEqual(resp.get_json(), {'code': 'not-found'})

    def test_other_s3_error_is_502(self):
        self.s3.head_object.side_effect = ClientError({'Error': {'Code': 'AccessDenied'}}, 'HeadObject')
        resp = self._get('bundle-2')
        self.assertEqual(resp.status_code, 502)
        self.assertEqual(resp.get_json(), {'code': 's3'})

    def test_no_token_is_401(self):
        self.assertEqual(self._get('bundle-2', token=False).status_code, 401)
        self.s3.head_object.assert_not_called()


if __name__ == '__main__':
    unittest.main()
