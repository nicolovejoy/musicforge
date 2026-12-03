"""publishedSongs doc -> /api/v2/catalog row, pinned by a fixture the web side reads too."""
import json
import os
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import MagicMock, patch

os.environ.setdefault('USE_S3', 'false')
os.environ.setdefault('REQUIRE_AUTH', 'false')
os.environ.setdefault('GOOGLE_APPLICATION_CREDENTIALS', '')

import app as _app  # noqa: E402

FIXTURE = json.loads(
    (Path(__file__).parent / 'fixtures' / 'catalog-row-contract.json').read_text(encoding='utf-8'))


def _revive(value):
    """Turn {"__timestamp__": iso} into a timezone-aware datetime, recursively."""
    if isinstance(value, dict):
        if set(value) == {'__timestamp__'}:
            return datetime.strptime(value['__timestamp__'], '%Y-%m-%dT%H:%M:%S.%fZ').replace(tzinfo=timezone.utc)
        return {k: _revive(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_revive(v) for v in value]
    return value


def _doc(data):
    d = MagicMock()
    d.to_dict.return_value = data
    d.id = data['title']
    return d


class RowMapping(unittest.TestCase):
    def test_each_doc_maps_to_its_row(self):
        for case in FIXTURE['rows']:
            with self.subTest(case['name']):
                self.assertEqual(_app.catalog_row_from_published_song(_revive(case['doc'])), case['row'])

    def test_the_route_serves_the_fixture_rows_in_title_order(self):
        fs = MagicMock()
        fs.collection.return_value.where.return_value.stream.return_value = [
            _doc(_revive(c['doc'])) for c in FIXTURE['rows']]
        with patch.object(_app, 'firestore_db', fs):
            body = json.loads(_app.app.test_client().get('/api/v2/catalog').data)
        expected = sorted((c['row'] for c in FIXTURE['rows']), key=_app._sort_key_title)
        self.assertEqual(body['songs'], expected)
        self.assertEqual(body['total'], len(expected))


class FixtureCoversTheConverter(unittest.TestCase):
    def test_the_every_field_doc_has_every_key_the_sync_writes(self):
        """A field the converter starts writing and the fixture forgot fails here.
        The sync writes firstPublishedAt itself (not the converter), so it is added."""
        import catalog_sync
        doc = next(c['doc'] for c in FIXTURE['rows'] if c['name'] == 'a standard chart, every field set')
        written = set(catalog_sync.firestore_song_from_catalog({'title': 'All of Me'})) | {'firstPublishedAt'}
        self.assertEqual(set(doc), written)


class TitleOrder(unittest.TestCase):
    def test_route_order(self):
        order = FIXTURE['titleOrder']
        got = sorted(({'title': t} for t in order['docIdOrder']), key=_app._sort_key_title)
        self.assertEqual([s['title'] for s in got], order['routeOrder'])


class UpdatedAtForm(unittest.TestCase):
    def test_the_route_sends_pythons_isoformat(self):
        for form in FIXTURE['updatedAtForms']:
            with self.subTest(form['timestamp']):
                doc = _revive({'title': 'T', 'format': 'barstock',
                               'updatedAt': {'__timestamp__': form['timestamp']}})
                self.assertEqual(_app.catalog_row_from_published_song(doc)['updated_at'], form['route'])


if __name__ == '__main__':
    unittest.main()
