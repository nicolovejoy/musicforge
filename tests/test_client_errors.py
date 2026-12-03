"""Tests for POST /api/client-errors (#289) + the clientErrors reader tool.

The endpoint's contract: never a problem itself. Always 204 (even on garbage,
oversized bodies, rate-limit rejection, or internal failure), auth optional
with server-verified uid attachment, every field truncated, and an in-process
rate limit so a looping client can't amplify into Firestore writes.
"""
import os
import unittest
from unittest.mock import patch, MagicMock

os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ.setdefault('GOOGLE_APPLICATION_CREDENTIALS', '')


def fresh_limiter(app_module):
    """Replace the module-level limiter so tests don't share windows."""
    return patch.object(app_module, 'client_error_rate_limiter',
                        app_module.ClientErrorRateLimiter())


class ClientErrorTestBase(unittest.TestCase):
    def setUp(self):
        import app as _app
        self.app = _app
        self.client = _app.app.test_client()
        self._limiter_patch = fresh_limiter(_app)
        self._limiter_patch.start()
        self.addCleanup(self._limiter_patch.stop)

    def post(self, payload=None, **kwargs):
        return self.client.post('/api/client-errors', json=payload, **kwargs)

    def mock_firestore(self):
        """Patch firestore_db with a mock exposing collection().add()."""
        db = MagicMock()
        return patch.object(self.app, 'firestore_db', db), db


class TestSanitize(unittest.TestCase):
    def setUp(self):
        import app as _app
        self.app = _app

    def test_rejects_non_dict_and_missing_message(self):
        s = self.app.sanitize_client_error
        self.assertIsNone(s(None))
        self.assertIsNone(s('a string'))
        self.assertIsNone(s([]))
        self.assertIsNone(s({}))
        self.assertIsNone(s({'stack': 'no message'}))
        self.assertIsNone(s({'message': ''}))
        self.assertIsNone(s({'message': '   '}))
        self.assertIsNone(s({'message': 42}))

    def test_truncates_every_field(self):
        s = self.app.sanitize_client_error
        out = s({
            'message': 'm' * 10000,
            'stack': 's' * 10000,
            'url': 'u' * 10000,
            'userAgent': 'a' * 10000,
            'source': 'x' * 10000,
            'appVersion': 'v' * 10000,
            'build': 'b' * 10000,
            'clientTimestamp': 't' * 10000,
        })
        limits = self.app.CLIENT_ERROR_FIELD_LIMITS
        self.assertEqual(len(out['message']), limits['message'])
        self.assertEqual(len(out['stack']), limits['stack'])
        self.assertEqual(len(out['url']), limits['url'])
        self.assertEqual(len(out['userAgent']), limits['userAgent'])
        self.assertEqual(len(out['source']), limits['source'])
        self.assertEqual(len(out['appVersion']), limits['appVersion'])
        self.assertEqual(len(out['build']), limits['build'])
        self.assertEqual(len(out['clientTimestamp']), limits['clientTimestamp'])

    def test_build_round_trips(self):
        # #547: the web build id rides through the same whitelist as appVersion.
        out = self.app.sanitize_client_error({'message': 'boom', 'build': 'abc1234@2026-09-16T00:00'})
        self.assertEqual(out['build'], 'abc1234@2026-09-16T00:00')

    def test_drops_unknown_and_non_string_fields(self):
        out = self.app.sanitize_client_error({
            'message': 'boom',
            'stack': 12345,           # wrong type — dropped
            'evil': 'x' * 100,        # unknown — dropped
            'nested': {'a': 1},       # unknown — dropped
        })
        self.assertEqual(set(out), {'message'})

    def test_client_uid_becomes_claimed_uid(self):
        out = self.app.sanitize_client_error({'message': 'boom', 'uid': 'user-claimed'})
        self.assertEqual(out.get('claimedUid'), 'user-claimed')
        self.assertNotIn('uid', out)


class TestRateLimiter(unittest.TestCase):
    def setUp(self):
        import app as _app
        self.app = _app

    def test_per_ip_cap(self):
        rl = self.app.ClientErrorRateLimiter(per_ip=3, global_cap=100)
        self.assertTrue(all(rl.allow('1.1.1.1', t) for t in (0, 1, 2)))
        self.assertFalse(rl.allow('1.1.1.1', 3))
        self.assertTrue(rl.allow('2.2.2.2', 3))  # other IPs unaffected

    def test_window_slides(self):
        rl = self.app.ClientErrorRateLimiter(per_ip=2, global_cap=100, window_seconds=100)
        self.assertTrue(rl.allow('ip', 0))
        self.assertTrue(rl.allow('ip', 1))
        self.assertFalse(rl.allow('ip', 50))
        self.assertTrue(rl.allow('ip', 101))  # first hit aged out

    def test_global_cap(self):
        rl = self.app.ClientErrorRateLimiter(per_ip=100, global_cap=5)
        for i in range(5):
            self.assertTrue(rl.allow(f'ip{i}', i))
        self.assertFalse(rl.allow('fresh-ip', 6))

    def test_prunes_stale_ips(self):
        rl = self.app.ClientErrorRateLimiter(per_ip=2, global_cap=100, window_seconds=10)
        for i in range(50):
            rl.allow(f'ip{i}', 0)
        rl.allow('late-ip', 100)
        self.assertEqual(set(rl._hits), {'late-ip'})  # dict can't grow unbounded


class TestRateLimiterThreadSafety(unittest.TestCase):
    """gunicorn runs gthread workers, so allow() is entered concurrently."""

    THREADS = 16
    CALLS = 400

    def setUp(self):
        import app as _app
        import sys
        self.app = _app
        # Switch threads as often as possible so an unlocked allow() interleaves.
        self._old_interval = sys.getswitchinterval()
        sys.setswitchinterval(1e-6)

    def tearDown(self):
        import sys
        sys.setswitchinterval(self._old_interval)

    def _hammer(self, target):
        import threading
        errors = []
        barrier = threading.Barrier(self.THREADS)

        def run(i):
            try:
                barrier.wait()
                target(i)
            except Exception as e:  # KeyError / RuntimeError from a racy prune
                errors.append(e)

        threads = [threading.Thread(target=run, args=(i,)) for i in range(self.THREADS)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        return errors

    def test_shared_and_distinct_keys_counts_exact(self):
        rl = self.app.ClientErrorRateLimiter(per_ip=5, global_cap=10_000, window_seconds=10)
        # Stale entries so the first concurrent calls all prune the same keys.
        for i in range(500):
            rl._hits[f'stale{i}'] = [0]
        allowed = {}
        lock = __import__('threading').Lock()

        def target(i):
            for _ in range(self.CALLS):
                for key in ('shared', f'own{i}'):
                    if rl.allow(key, 1000):
                        with lock:
                            allowed[key] = allowed.get(key, 0) + 1

        errors = self._hammer(target)
        self.assertEqual(errors, [])
        self.assertEqual(allowed['shared'], 5)
        for i in range(self.THREADS):
            self.assertEqual(allowed[f'own{i}'], 5)
        self.assertFalse(any(k.startswith('stale') for k in rl._hits))

    def test_concurrent_pruning_past_window(self):
        rl = self.app.ClientErrorRateLimiter(per_ip=3, global_cap=10_000, window_seconds=10)

        def target(i):
            # Every call is past the window of the previous ones, so each prune
            # deletes keys other threads just wrote.
            for j in range(self.CALLS):
                rl.allow(f'k{i}-{j % 7}', j * 20)
                rl.allow('shared', j * 20)

        errors = self._hammer(target)
        self.assertEqual(errors, [])
        for key, hits in rl._hits.items():
            self.assertLessEqual(len(hits), 3, key)


class TestEndpoint(ClientErrorTestBase):
    def test_valid_report_writes_and_204s(self):
        fs_patch, db = self.mock_firestore()
        with fs_patch:
            resp = self.post({'message': 'TypeError: x is undefined',
                              'stack': 'at foo.js:1', 'source': 'window.onerror'})
        self.assertEqual(resp.status_code, 204)
        db.collection.assert_called_once_with('clientErrors')
        doc = db.collection.return_value.add.call_args[0][0]
        self.assertEqual(doc['message'], 'TypeError: x is undefined')
        self.assertEqual(doc['platform'], 'web')
        self.assertIn('receivedAt', doc)
        self.assertNotIn('uid', doc)  # unauthenticated → no server uid

    def test_verified_token_attaches_uid(self):
        fs_patch, db = self.mock_firestore()
        with fs_patch, \
             patch.object(self.app, 'firebase_credentials_valid', True), \
             patch.object(self.app.firebase_auth, 'verify_id_token',
                          return_value={'uid': 'real-user'}):
            resp = self.post({'message': 'boom', 'uid': 'spoofed'},
                             headers={'Authorization': 'Bearer tok'})
        self.assertEqual(resp.status_code, 204)
        doc = db.collection.return_value.add.call_args[0][0]
        self.assertEqual(doc['uid'], 'real-user')
        self.assertEqual(doc['claimedUid'], 'spoofed')  # claim kept, but distinct

    def test_invalid_token_still_204s_without_uid(self):
        fs_patch, db = self.mock_firestore()
        with fs_patch, \
             patch.object(self.app, 'firebase_credentials_valid', True), \
             patch.object(self.app.firebase_auth, 'verify_id_token',
                          side_effect=Exception('bad token')):
            resp = self.post({'message': 'boom'}, headers={'Authorization': 'Bearer junk'})
        self.assertEqual(resp.status_code, 204)
        doc = db.collection.return_value.add.call_args[0][0]
        self.assertNotIn('uid', doc)

    def test_garbage_body_204s_without_write(self):
        fs_patch, db = self.mock_firestore()
        with fs_patch:
            resp = self.client.post('/api/client-errors', data='not json',
                                    content_type='application/json')
        self.assertEqual(resp.status_code, 204)
        db.collection.assert_not_called()

    def test_missing_message_204s_without_write(self):
        fs_patch, db = self.mock_firestore()
        with fs_patch:
            resp = self.post({'stack': 'no message here'})
        self.assertEqual(resp.status_code, 204)
        db.collection.assert_not_called()

    def test_oversized_body_204s_without_write(self):
        fs_patch, db = self.mock_firestore()
        big = 'x' * (self.app.CLIENT_ERROR_MAX_BODY_BYTES + 100)
        with fs_patch:
            resp = self.post({'message': big})
        self.assertEqual(resp.status_code, 204)
        db.collection.assert_not_called()

    def test_rate_limit_stops_writes_but_still_204s(self):
        fs_patch, db = self.mock_firestore()
        with fs_patch, patch.object(self.app, 'client_error_rate_limiter',
                                    self.app.ClientErrorRateLimiter(per_ip=2, global_cap=100)):
            for _ in range(5):
                resp = self.post({'message': 'looping error'})
                self.assertEqual(resp.status_code, 204)
        self.assertEqual(db.collection.return_value.add.call_count, 2)

    def test_firestore_failure_still_204s(self):
        db = MagicMock()
        db.collection.return_value.add.side_effect = RuntimeError('firestore down')
        with patch.object(self.app, 'firestore_db', db):
            resp = self.post({'message': 'boom'})
        self.assertEqual(resp.status_code, 204)

    def test_no_firestore_client_still_204s(self):
        with patch.object(self.app, 'firestore_db', None):
            resp = self.post({'message': 'boom'})
        self.assertEqual(resp.status_code, 204)

    def test_fields_truncated_at_endpoint(self):
        fs_patch, db = self.mock_firestore()
        # Sized to exceed the per-field limits while staying under the 16KB
        # whole-body cap (which would drop the request before sanitize runs).
        with fs_patch:
            self.post({'message': 'm' * 600, 'stack': 's' * 5000})
        doc = db.collection.return_value.add.call_args[0][0]
        self.assertEqual(len(doc['message']), 500)
        self.assertEqual(len(doc['stack']), 4000)

    def test_unauthenticated_even_when_basic_auth_required(self):
        # Same trap as /api/health: a REQUIRE_AUTH deploy must not 401 error
        # reports — errors happen signed-out.
        fs_patch, _db = self.mock_firestore()
        with fs_patch, patch.object(self.app, 'REQUIRE_AUTH', True):
            resp = self.post({'message': 'boom'})
        self.assertEqual(resp.status_code, 204)


class TestReaderTool(unittest.TestCase):
    """Pure grouping logic in tools/client_errors_report.py."""

    def setUp(self):
        import sys
        from pathlib import Path
        sys.path.insert(0, str(Path(__file__).parent.parent / 'tools'))
        import client_errors_report
        self.tool = client_errors_report
        self.addCleanup(sys.path.pop, 0)

    def test_normalize_collapses_volatile_fragments(self):
        n = self.tool.normalize_message
        self.assertEqual(n('Failed to fetch https://x.test/a?id=12'),
                         n('Failed to fetch https://y.test/b?id=99'))
        self.assertEqual(n('Timeout after 5000 ms'), n('Timeout after 20000 ms'))
        self.assertNotEqual(n('TypeError: a is undefined'), n('RangeError: bad length'))

    def test_groups_count_uids_and_seen_range(self):
        from datetime import datetime, timezone
        t1 = datetime(2026, 8, 1, tzinfo=timezone.utc)
        t2 = datetime(2026, 8, 5, tzinfo=timezone.utc)
        groups = self.tool.group_errors([
            {'message': 'boom 1', 'uid': 'u1', 'receivedAt': t2, 'stack': 'at a.js'},
            {'message': 'boom 2', 'uid': 'u2', 'receivedAt': t1},
            {'message': 'boom 3', 'claimedUid': 'u1', 'receivedAt': t1},
            {'message': 'different entirely'},
        ])
        self.assertEqual(len(groups), 2)
        top = groups[0]
        self.assertEqual(top['count'], 3)
        self.assertEqual(top['uids'], {'u1', 'u2'})
        self.assertEqual(top['first_seen'], t1)
        self.assertEqual(top['last_seen'], t2)
        self.assertEqual(top['sample_stack'], 'at a.js')

    def test_skips_docs_without_message(self):
        groups = self.tool.group_errors([{'stack': 'orphan'}, {'message': 'ok'}])
        self.assertEqual(len(groups), 1)
        self.assertEqual(groups[0]['count'], 1)


if __name__ == '__main__':
    unittest.main()
