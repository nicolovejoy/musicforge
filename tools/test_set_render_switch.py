"""set_render_switch contracts (render on device, Task 2.8): the dry run prints
the request and touches no network, --apply sends exactly that request with
the admin's ID token, and the token never reaches the output."""
import io
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools import set_render_switch as mod  # noqa: E402

TOKEN = 'secret-id-token'


class FakeResponse:
    def __init__(self, status, body):
        self.status = status; self._body = body
    def read(self): return json.dumps(self._body).encode()
    def __enter__(self): return self
    def __exit__(self, *a): return False


def run(argv, env=None, opener=None):
    out = io.StringIO()
    calls = []

    def default_opener(req, timeout=None):
        calls.append((req, timeout))
        return FakeResponse(200, {'uid': 'reader', 'renderOnDevice': True})

    code = mod.main(argv, env=env or {}, opener=opener or default_opener, out=out)
    return code, out.getvalue(), calls


def test_dry_run_prints_the_request_and_makes_no_call():
    code, text, calls = run(['--uid', 'reader', '--on'], env={'MF_ID_TOKEN': TOKEN})
    assert code == 0
    assert calls == []
    assert 'POST https://musicforge.fly.dev/api/v2/admin/render-on-device' in text
    assert '{"uid": "reader", "on": true}' in text
    assert 'MF_ID_TOKEN (set)' in text
    assert 'dry run' in text.lower()
    assert TOKEN not in text


def test_dry_run_without_a_token_still_exits_zero_and_says_so():
    code, text, calls = run(['--uid', 'reader', '--off'])
    assert code == 0 and calls == []
    assert '{"uid": "reader", "on": false}' in text
    assert 'MF_ID_TOKEN (not set)' in text


def test_apply_without_a_token_refuses_before_any_call():
    code, text, calls = run(['--uid', 'reader', '--on', '--apply'])
    assert code == 2 and calls == []
    assert 'MF_ID_TOKEN' in text


def test_apply_sends_the_request_with_the_token():
    code, text, calls = run(['--uid', 'reader', '--on', '--apply', '--base', 'https://staging.example'],
                            env={'MF_ID_TOKEN': TOKEN})
    assert code == 0
    (req, timeout), = calls
    assert req.get_method() == 'POST'
    assert req.full_url == 'https://staging.example/api/v2/admin/render-on-device'
    assert req.get_header('Authorization') == f'Bearer {TOKEN}'
    assert req.get_header('Content-type') == 'application/json'
    assert json.loads(req.data) == {'uid': 'reader', 'on': True}
    assert timeout and timeout > 0
    assert '200' in text and TOKEN not in text


def test_apply_reports_a_refusal_with_a_nonzero_exit():
    import urllib.error

    def refusing(req, timeout=None):
        raise urllib.error.HTTPError(req.full_url, 403, 'Forbidden', {}, io.BytesIO(b'{"error": "Forbidden"}'))

    code, text, _ = run(['--uid', 'reader', '--off', '--apply'], env={'MF_ID_TOKEN': TOKEN}, opener=refusing)
    assert code == 1
    assert '403' in text and TOKEN not in text


@pytest.mark.parametrize('argv', [['--uid', 'reader'], ['--uid', 'reader', '--on', '--off'], ['--on']])
def test_on_or_off_and_a_uid_are_required(argv):
    with pytest.raises(SystemExit):
        run(argv)
