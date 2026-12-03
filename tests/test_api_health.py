"""Tests for GET /api/health (prompt-lab ecosystem health convention).

The two traps the convention names, both paid for elsewhere:
  1. An auth-gated health check is useless to a monitor (recountly 401'd inside
     middleware). Asserted here with no credentials in the request.
  2. A catch-all that 200s an unknown path flips a monitor to a permanent false
     UP (prompt-lab #40). Asserted via a nonexistent sibling under /api.
"""
import os
import unittest
from unittest.mock import patch

os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ.setdefault('GOOGLE_APPLICATION_CREDENTIALS', '')


class TestApiHealth(unittest.TestCase):
    def setUp(self):
        import app as _app
        self.app = _app
        self.client = _app.app.test_client()

    def test_shallow_is_200_ok_true(self):
        resp = self.client.get('/api/health')
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.get_json(), {'ok': True})

    def test_shallow_does_no_db_work(self):
        with patch.object(self.app.db, 'get_total_songs') as mock_count:
            resp = self.client.get('/api/health')
        self.assertEqual(resp.status_code, 200)
        mock_count.assert_not_called()

    def test_unauthenticated_even_when_auth_required(self):
        # No Authorization header, REQUIRE_AUTH forced on.
        with patch.object(self.app, 'REQUIRE_AUTH', True):
            resp = self.client.get('/api/health')
        self.assertEqual(resp.status_code, 200)

    def test_deep_healthy(self):
        with patch.object(self.app.db, 'get_total_songs', return_value=823):
            resp = self.client.get('/api/health?db=1')
        self.assertEqual(resp.status_code, 200)
        body = resp.get_json()
        self.assertTrue(body['ok'])
        self.assertTrue(body['db'])
        self.assertEqual(body['totalSongs'], 823)

    def test_deep_503_when_catalog_unreadable(self):
        with patch.object(self.app.db, 'get_total_songs', side_effect=RuntimeError('no such table: songs')):
            resp = self.client.get('/api/health?db=1')
        self.assertEqual(resp.status_code, 503)
        self.assertFalse(resp.get_json()['ok'])

    def test_deep_503_when_catalog_empty(self):
        with patch.object(self.app.db, 'get_total_songs', return_value=0):
            resp = self.client.get('/api/health?db=1')
        self.assertEqual(resp.status_code, 503)
        self.assertFalse(resp.get_json()['ok'])

    def test_nonexistent_api_sibling_still_404s(self):
        # Trap 2: a permanent false UP comes from a catch-all serving 200 here.
        resp = self.client.get('/api/health-not-a-real-route')
        self.assertEqual(resp.status_code, 404)

    def test_platform_health_route_untouched(self):
        # /health is not Fly's check (fly.toml's http_service check hits
        # /api/health), but the route stays for other callers.
        with patch.object(self.app.db, 'get_total_songs', return_value=823), \
             patch.object(self.app.db, 'get_metadata', return_value={}):
            resp = self.client.get('/health')
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.get_json()['status'], 'healthy')


if __name__ == '__main__':
    unittest.main()
