"""admin_unpublish contracts (#912): the dry run asks the server (dryRun: true)
and prints the chart's title, owner and format; --apply sends dryRun: false;
no token means no request; the token never reaches stdout or stderr."""
import io
import json
import sys
import urllib.error
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools import admin_unpublish as mod  # noqa: E402

TOKEN = 'secret-id-token'
SONG_ID = 'kIbbHGjlwXTGDyCzYLB1'
DRY = {'dryRun': True, 'songId': SONG_ID, 'title': 'bogus', 'ownerId': 'owner-uid', 'format': 'barstock',
       's3SourceKey': 'sources/owner-uid/bogus.chart', 'titleKeyedCleanup': 'would run'}
SOURCE_KEY = 'sources/owner-uid/bogus.chart'
APPLIED = {'dryRun': False, 'songId': SONG_ID, 'title': 'bogus', 'ownerId': 'owner-uid', 'format': 'barstock',
           's3SourceKey': SOURCE_KEY, 'titleKeyedCleanup': 'ran'}


class FakeResponse:
    def __init__(self, status, body):
        self.status = status; self._body = body
    def read(self): return json.dumps(self._body).encode()
    def __enter__(self): return self
    def __exit__(self, *a): return False


def run(argv, env=None, opener=None):
    out, err = io.StringIO(), io.StringIO()
    calls = []

    def default_opener(req, timeout=None):
        calls.append((req, timeout))
        return FakeResponse(200, DRY if json.loads(req.data)['dryRun'] else APPLIED)

    code = mod.main(argv, env={'MF_ID_TOKEN': TOKEN} if env is None else env,
                    opener=opener or default_opener, out=out, err=err)
    return code, out.getvalue(), err.getvalue(), calls


def test_dry_run_asks_the_server_and_prints_title_owner_and_format():
    code, text, errtext, calls = run(['--song-id', SONG_ID])
    assert code == 0
    (req, timeout), = calls
    assert req.get_method() == 'POST'
    assert req.full_url == 'https://musicforge.fly.dev/api/v2/admin/unpublish'
    assert req.get_header('Authorization') == f'Bearer {TOKEN}'
    assert req.get_header('Content-type') == 'application/json'
    assert json.loads(req.data) == {'songId': SONG_ID, 'dryRun': True}
    assert timeout and timeout > 0
    assert 'bogus' in text and 'owner-uid' in text and 'barstock' in text
    assert 'would run' in text
    assert 'nothing was changed' in text.lower() and '--apply' in text
    assert TOKEN not in text + errtext


def test_apply_sends_dry_run_false_and_prints_what_was_removed():
    code, text, errtext, calls = run(['--song-id', SONG_ID, '--apply', '--base', 'https://staging.example/'])
    assert code == 0
    (req, _), = calls
    assert req.full_url == 'https://staging.example/api/v2/admin/unpublish'
    assert json.loads(req.data) == {'songId': SONG_ID, 'dryRun': False}
    assert 'removed' in text.lower() and 'bogus' in text and 'owner-uid' in text
    assert f'Removed the S3 source {SOURCE_KEY}.' in text
    assert 'Removed the generated PDF and the catalog.db row.' in text
    assert TOKEN not in text + errtext


def _apply_with(body):
    def opener(req, timeout=None):
        return FakeResponse(200, body)
    return run(['--song-id', SONG_ID, '--apply'], opener=opener)


def test_apply_with_no_source_key_does_not_claim_a_source_was_removed():
    code, text, _, _ = _apply_with({**APPLIED, 's3SourceKey': None})
    assert code == 0
    assert 'The chart had no stored source.' in text
    assert 'S3 source' not in text


def test_apply_with_title_keyed_cleanup_skipped_does_not_claim_pdf_or_catalog_removed():
    code, text, _, _ = _apply_with({**APPLIED, 'titleKeyedCleanup': 'skipped: another chart has this title'})
    assert code == 0
    assert f'Removed the S3 source {SOURCE_KEY}.' in text
    assert 'Removed the generated PDF' not in text and 'Removed the catalog.db' not in text
    assert 'Left the generated PDF and the catalog.db row: skipped: another chart has this title.' in text


@pytest.mark.parametrize('argv', [['--song-id', SONG_ID], ['--song-id', SONG_ID, '--apply']])
def test_missing_token_exits_nonzero_without_a_request(argv):
    code, text, errtext, calls = run(argv, env={})
    assert code != 0 and calls == []
    assert 'MF_ID_TOKEN' in errtext and 'read -s MF_ID_TOKEN' in errtext and 'export' in errtext


def test_a_403_exits_nonzero_and_prints_the_server_message():
    def refusing(req, timeout=None):
        raise urllib.error.HTTPError(req.full_url, 403, 'Forbidden', {}, io.BytesIO(b'{"error": "Forbidden"}'))

    code, text, errtext, _ = run(['--song-id', SONG_ID, '--apply'], opener=refusing)
    assert code != 0
    assert '403' in errtext and 'Forbidden' in errtext
    assert TOKEN not in text + errtext


def test_a_network_failure_exits_nonzero_without_the_token():
    def failing(req, timeout=None):
        raise urllib.error.URLError('connection refused')

    code, text, errtext, _ = run(['--song-id', SONG_ID], opener=failing)
    assert code != 0 and 'Request failed' in errtext
    assert TOKEN not in text + errtext


def test_song_id_is_required():
    with pytest.raises(SystemExit):
        run([])
