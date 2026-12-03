"""Tests for init_catalog_db's S3 download decision (#630).

The old check compared the S3 ETag against md5(str(local_mtime)), which can
never match, so every gunicorn worker boot re-downloaded catalog.db. The fix
records the ETag of the last download in a sidecar marker and compares to that.
"""
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ.setdefault('GOOGLE_APPLICATION_CREDENTIALS', '')
os.environ.setdefault('USE_S3', 'false')

S3_ETAG = 'abc123'


class FakeS3:
    def __init__(self, etag=S3_ETAG, fail_download=False):
        self.etag = etag
        self.fail_download = fail_download
        self.downloads = 0

    def head_object(self, Bucket, Key):
        return {'ETag': f'"{self.etag}"'}

    def download_file(self, Bucket, Key, Filename):
        if self.fail_download:
            raise RuntimeError('network down')
        self.downloads += 1
        Path(Filename).write_bytes(b'downloaded catalog')


class TestInitCatalogDbDownload(unittest.TestCase):
    def setUp(self):
        import app as _app
        self.app = _app
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp.name) / 'catalog.db'
        self.marker = Path(self.tmp.name) / 'catalog.db.etag'

    def tearDown(self):
        self.tmp.cleanup()

    def run_init(self, s3):
        with patch.object(self.app, 'USE_S3', True), \
             patch.object(self.app, 's3_client', s3), \
             patch.object(self.app, 'DB_FILE', str(self.db_path)), \
             patch.object(self.app.db, 'init_db', return_value=1):
            self.app.init_catalog_db()

    def test_no_local_file_downloads_and_writes_marker(self):
        s3 = FakeS3()
        self.run_init(s3)
        self.assertEqual(s3.downloads, 1)
        self.assertEqual(self.marker.read_text().strip(), S3_ETAG)

    def test_local_file_without_marker_downloads_once(self):
        # A fresh machine: the image ships a catalog.db but no marker.
        self.db_path.write_bytes(b'baked into the image')
        s3 = FakeS3()
        self.run_init(s3)
        self.assertEqual(s3.downloads, 1)
        self.assertEqual(self.marker.read_text().strip(), S3_ETAG)

    def test_matching_marker_skips_download(self):
        # A worker respawn after the first boot already downloaded.
        self.db_path.write_bytes(b'already here')
        self.marker.write_text(S3_ETAG)
        s3 = FakeS3()
        self.run_init(s3)
        self.assertEqual(s3.downloads, 0)
        self.assertEqual(self.db_path.read_bytes(), b'already here')

    def test_second_boot_skips_download(self):
        s3 = FakeS3()
        self.run_init(s3)
        self.run_init(s3)
        self.assertEqual(s3.downloads, 1)

    def test_stale_marker_downloads(self):
        self.db_path.write_bytes(b'old catalog')
        self.marker.write_text('old-etag')
        s3 = FakeS3()
        self.run_init(s3)
        self.assertEqual(s3.downloads, 1)
        self.assertEqual(self.marker.read_text().strip(), S3_ETAG)

    def test_marker_without_db_downloads(self):
        self.marker.write_text(S3_ETAG)
        s3 = FakeS3()
        self.run_init(s3)
        self.assertEqual(s3.downloads, 1)

    def test_failed_download_writes_no_marker(self):
        self.db_path.write_bytes(b'old catalog')
        s3 = FakeS3(fail_download=True)
        with self.assertRaises(RuntimeError):
            self.run_init(s3)
        self.assertFalse(self.marker.exists())


if __name__ == '__main__':
    unittest.main()
