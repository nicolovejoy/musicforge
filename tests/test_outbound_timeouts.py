"""Every outbound Firestore / S3 call in the request path carries a deadline (#632).

Under gunicorn's gthread worker a request thread blocked on a socket is never
killed, so the deadline has to come from the call itself. These tests pin the
shared values, the one S3 client factory, and what a request sees when a
deadline fires: a 504 JSON error, not a hung connection or a bare 500.
"""
import ast
import json
import os
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

os.environ.setdefault('USE_S3', 'false')
os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ.setdefault('GOOGLE_APPLICATION_CREDENTIALS', '')

from botocore.exceptions import ConnectTimeoutError, ReadTimeoutError  # noqa: E402
from google.api_core.exceptions import DeadlineExceeded, RetryError  # noqa: E402

import outbound_timeouts as ot  # noqa: E402
import app as _app  # noqa: E402

REPO = Path(__file__).resolve().parent.parent


class Constants(unittest.TestCase):
    def test_firestore_values(self):
        self.assertEqual(ot.FIRESTORE_READ_TIMEOUT_S, 10)
        self.assertEqual(ot.FIRESTORE_WRITE_TIMEOUT_S, 10)
        self.assertEqual(ot.FIRESTORE_STREAM_TIMEOUT_S, 30)

    def test_s3_values(self):
        self.assertEqual(ot.S3_CONNECT_TIMEOUT_S, 5)
        self.assertEqual(ot.S3_READ_TIMEOUT_S, 30)
        self.assertEqual(ot.S3_MAX_ATTEMPTS, 2)

    def test_firestore_kwargs_bound_the_retry_too(self):
        # The library's default retry runs on for 60 s (300 s on queries) and
        # retries DeadlineExceeded itself, so a timeout alone would not bound
        # the call: each kwargs set carries a retry with the same deadline.
        for kwargs, seconds in ((ot.FIRESTORE_READ, 10), (ot.FIRESTORE_WRITE, 10),
                                (ot.FIRESTORE_STREAM, 30)):
            with self.subTest(seconds=seconds):
                self.assertEqual(kwargs['timeout'], seconds)
                self.assertEqual(kwargs['retry'].timeout, seconds)

    def test_writes_do_not_retry_a_deadline(self):
        # A write that timed out may have landed; the library's own commit
        # retry never retries DeadlineExceeded, and neither does ours.
        retry = ot.FIRESTORE_WRITE['retry']
        self.assertFalse(retry._predicate(DeadlineExceeded('x')))
        self.assertTrue(ot.FIRESTORE_READ['retry']._predicate(DeadlineExceeded('x')))

    def test_kwargs_sets_are_read_only(self):
        with self.assertRaises(TypeError):
            ot.FIRESTORE_READ['timeout'] = 60


class StreamDeadlineIsPerCall(unittest.TestCase):
    """Query.stream reopens the query after a mid-stream error its retry
    predicate accepts, with a fresh deadline each time. A stream that stalls
    after its first documents must end in DeadlineExceeded, not restart."""

    def test_mid_stream_deadline_is_not_restarted(self):
        from google.auth.credentials import AnonymousCredentials
        from google.cloud import firestore_v1
        from google.cloud.firestore_v1.base_query import FieldFilter
        from google.cloud.firestore_v1.types import Document, RunQueryResponse

        client = firestore_v1.Client(project='p', credentials=AnonymousCredentials())
        calls = []

        def run_query(request=None, metadata=None, **kwargs):
            calls.append(kwargs.get('timeout'))
            if len(calls) > 3:
                raise AssertionError('stream restarted after a deadline')

            def responses():
                yield RunQueryResponse(document=Document(
                    name=f'projects/p/databases/(default)/documents/songs/d{len(calls)}'))
                raise DeadlineExceeded('stream stalled')
            return responses()

        api = MagicMock()
        api.run_query.side_effect = run_query
        with patch.object(type(client), '_firestore_api', new_callable=lambda: property(lambda self: api)):
            query = client.collection('songs').where(filter=FieldFilter('audiences', 'array_contains', 'public'))
            with self.assertRaises(DeadlineExceeded):
                list(query.stream(**ot.FIRESTORE_STREAM))
        self.assertEqual(calls, [30])


class S3Factory(unittest.TestCase):
    def test_client_carries_the_shared_config(self):
        client = ot.make_s3_client(region_name='us-east-1')
        config = client.meta.config
        self.assertEqual(config.connect_timeout, 5)
        self.assertEqual(config.read_timeout, 30)
        # botocore reads max_attempts as retries after the first try and
        # normalises it to total_max_attempts: 2 retries = 3 tries in all.
        self.assertEqual(config.retries['total_max_attempts'], 3)
        self.assertEqual(client.meta.region_name, 'us-east-1')

    def test_shared_config_object(self):
        self.assertEqual(ot.S3_CONFIG.connect_timeout, 5)
        self.assertEqual(ot.S3_CONFIG.read_timeout, 30)
        self.assertEqual(ot.S3_CONFIG.retries['total_max_attempts'], 3)

    def test_firestore_modules_import_without_the_aws_sdk(self):
        """The CI emulator job installs firebase-admin only; band_ops and
        drive_oauth must import there."""
        code = ("import sys; sys.modules['boto3'] = None; sys.modules['botocore'] = None; "
                "import band_ops, drive_oauth, outbound_timeouts as ot; "
                "assert ot.FIRESTORE_STREAM['timeout'] == 30")
        result = subprocess.run([sys.executable, '-c', code], cwd=REPO, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr[-2000:])

    def test_no_boto3_client_built_anywhere_else(self):
        """Every boto3 client or resource goes through make_s3_client."""
        offenders = []
        skip = {'attic', 'lilypond-data', 'barstock-core', 'frontend',
                'node_modules', '.venv', 'venv'}
        for path in REPO.rglob('*.py'):
            rel = path.relative_to(REPO)
            if skip & set(rel.parts) or rel.name.startswith('test_') or rel.name == 'outbound_timeouts.py':
                continue
            for node in ast.walk(ast.parse(path.read_text(), str(rel))):
                if (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
                        and node.func.attr in ('client', 'resource')
                        and isinstance(node.func.value, ast.Name) and node.func.value.id == 'boto3'):
                    offenders.append(f'{rel}:{node.lineno}')
        self.assertEqual(offenders, [])


class RequestPathStreamsCarryADeadline(unittest.TestCase):
    """A Firestore stream / get_all / batch commit with no timeout is the hang #632 is about."""

    MODULES = ('app.py', 'band_ops.py', 'drive_oauth.py')
    # sync_catalog_to_firestore and restore_custom_sources run once at import,
    # before the worker serves anything; they are outside the request path.
    STARTUP_ONLY = {'sync_catalog_to_firestore', 'restore_custom_sources'}

    def _calls(self, tree):
        startup = {id(node) for fn in ast.walk(tree)
                   if isinstance(fn, ast.FunctionDef) and fn.name in self.STARTUP_ONLY
                   for node in ast.walk(fn)}
        for fn in ast.walk(tree):
            if not isinstance(fn, ast.FunctionDef) or id(fn) in startup:
                continue
            for node in ast.walk(fn):
                if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
                    yield fn.name, node

    def test_every_stream_has_a_timeout(self):
        missing = []
        for name in self.MODULES:
            tree = ast.parse((REPO / name).read_text())
            for fn, node in self._calls(tree):
                receiver = ast.unparse(node.func.value)
                is_batch_commit = node.func.attr == 'commit' and 'batch' in receiver
                if node.func.attr in ('stream', 'get_all') or is_batch_commit:
                    if not any(k.arg in ('timeout', None) for k in node.keywords):
                        missing.append(f'{name}:{node.lineno} {fn}: {ast.unparse(node)[:80]}')
        self.assertEqual(missing, [])


def _catalog_firestore(raise_exc):
    # The real SDK raises on the first next(), inside the view's loop.
    def stream(**kwargs):
        raise raise_exc
        yield
    fs = MagicMock()
    fs.collection.return_value.where.return_value.stream.side_effect = stream
    return fs


class TimeoutBecomesA504(unittest.TestCase):
    def setUp(self):
        self.client = _app.app.test_client()

    def _get_catalog(self, exc):
        with patch.object(_app, 'firestore_db', _catalog_firestore(exc)):
            return self.client.get('/api/v2/catalog')

    def test_firestore_deadline_on_catalog_is_504_json(self):
        resp = self._get_catalog(DeadlineExceeded('read timed out'))
        self.assertEqual(resp.status_code, 504)
        body = json.loads(resp.data)
        self.assertEqual(body['status'], 504)
        self.assertEqual(body['error'], 'Upstream timeout')

    def test_catalog_stream_is_called_with_the_stream_deadline(self):
        fs = MagicMock()
        fs.collection.return_value.where.return_value.stream.return_value = []
        with patch.object(_app, 'firestore_db', fs):
            resp = self.client.get('/api/v2/catalog')
        self.assertEqual(resp.status_code, 200)
        kwargs = fs.collection.return_value.where.return_value.stream.call_args.kwargs
        self.assertEqual(kwargs['timeout'], 30)

    def test_exhausted_retry_is_504(self):
        resp = self._get_catalog(RetryError('Timeout of 30.0s exceeded', DeadlineExceeded('x')))
        self.assertEqual(resp.status_code, 504)

    def test_s3_timeouts_are_504(self):
        for exc in (ReadTimeoutError(endpoint_url='https://s3'), ConnectTimeoutError(endpoint_url='https://s3')):
            with self.subTest(exc=type(exc).__name__):
                resp = self._get_catalog(exc)
                self.assertEqual(resp.status_code, 504)
                self.assertEqual(json.loads(resp.data)['error'], 'Upstream timeout')


class TransactionTimeoutIsA504(unittest.TestCase):
    """@transactional cannot take a timeout: its begin keeps the library's
    60 s default, and when that runs out the decorator's rollback of a
    transaction that never began raises ValueError over the RetryError."""

    def test_band_op_whose_transaction_begin_timed_out_is_504(self):
        def leave_band(db, band_id, uid):
            try:
                raise RetryError('Timeout of 60.0s exceeded', DeadlineExceeded('begin'))
            except RetryError:
                raise ValueError('Transaction has no transaction ID, so it cannot be rolled back.')

        client = _app.app.test_client()
        with patch.object(_app, 'firebase_credentials_valid', True), \
                patch.object(_app, 'firebase_auth', MagicMock(**{'verify_id_token.return_value': {'uid': 'u1'}})), \
                patch.object(_app, 'firestore_db', MagicMock()), \
                patch.object(_app, 'leave_band', leave_band):
            resp = client.post('/api/v2/bands/b1/leave', headers={'Authorization': 'Bearer t'})
        self.assertEqual(resp.status_code, 504)
        self.assertEqual(json.loads(resp.data)['error'], 'Upstream timeout')

    def test_unrelated_value_error_is_not_a_timeout(self):
        self.assertIsNone(ot.outbound_timeout_cause(ValueError('bad input')))


class SongwriterSaveTimeout(unittest.TestCase):
    """The save route's catch-all must not turn a deadline into a 500."""

    def test_firestore_write_deadline_on_save_is_504(self):
        from test_songwriter_save import CHART, SongwriterSaveTestCase
        helper = SongwriterSaveTestCase()
        helper.setUp()
        fs = MagicMock()
        fs.collection.return_value.where.return_value.limit.return_value.stream.return_value = []
        fs.collection.return_value.where.return_value.stream.return_value = []
        fs.collection.return_value.add.side_effect = DeadlineExceeded('write timed out')
        resp = helper._post_save_with(fs, {'title': 'Morning Coffee Blues', 'content': CHART}, {})
        self.assertEqual(resp.status_code, 504)
        self.assertEqual(json.loads(resp.data)['error'], 'Upstream timeout')


if __name__ == '__main__':
    unittest.main()
