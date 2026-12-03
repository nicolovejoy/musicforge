import hashlib
import io
import json
import os
import shutil
import subprocess as sp
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'tools'))
import pytest
from publish_book_to_drive import (
    FOLDER_MIME, DriveClient, DriveError, LocalFile, RemoteFile, SyncAction,
    b64url, build_jwt_assertion, build_manifest, check_quota_and_report,
    collect_local_files, ensure_folder_path, fetch_access_token, git_commit_sha,
    main, plan_sync, request_with_backoff, run_sync, sign_rs256, utc_now_iso,
)

FIXED_NOW = "2026-09-11T12:00:00Z"


def md5(b: bytes) -> str:
    return hashlib.md5(b).hexdigest()


# -------------------------------------------------------------- local tree

def test_collect_local_files_walks_the_three_top_dirs_only(tmp_path):
    (tmp_path / 'Core').mkdir()
    (tmp_path / 'Core' / 'tune.ly').write_bytes(b'core content')
    (tmp_path / 'Include').mkdir()
    (tmp_path / 'Include' / 'defs.ly').write_bytes(b'includes')
    (tmp_path / 'Wrappers').mkdir()
    (tmp_path / 'Wrappers' / 'lead.ly').write_bytes(b'wrapper')
    (tmp_path / 'scratch.txt').write_bytes(b'ignored')

    files = collect_local_files(str(tmp_path))
    assert set(files) == {'Core/tune.ly', 'Include/defs.ly', 'Wrappers/lead.ly'}
    assert files['Core/tune.ly'].size == len(b'core content')
    assert files['Core/tune.ly'].md5 == md5(b'core content')
    assert files['Core/tune.ly'].content == b'core content'


def test_collect_local_files_missing_top_dir_is_not_an_error(tmp_path):
    (tmp_path / 'Core').mkdir()
    (tmp_path / 'Core' / 'a.ly').write_bytes(b'x')
    assert set(collect_local_files(str(tmp_path))) == {'Core/a.ly'}


def test_git_commit_sha_uses_injected_run(tmp_path):
    def fake_run(cmd, **kw):
        class R:
            returncode = 0
            stdout = 'abc123\n'
        return R()
    assert git_commit_sha(str(tmp_path), run=fake_run) == 'abc123'


def test_git_commit_sha_returns_none_on_failure(tmp_path):
    def fake_run(cmd, **kw):
        class R:
            returncode = 128
            stdout = ''
        return R()
    assert git_commit_sha(str(tmp_path), run=fake_run) is None


def test_build_manifest_content():
    local = {'Core/a.ly': LocalFile(size=3, md5='m1', content=b'abc'),
              'Include/b.ly': LocalFile(size=2, md5='m2', content=b'bc')}
    manifest = build_manifest('MusicForge Book', 'Eric', FIXED_NOW, 'sha1', local)
    assert manifest == {
        'name': 'MusicForge Book', 'author': 'Eric', 'publishedAt': FIXED_NOW,
        'sourceCommit': 'sha1',
        'files': [
            {'path': 'Core/a.ly', 'size': 3, 'md5': 'm1'},
            {'path': 'Include/b.ly', 'size': 2, 'md5': 'm2'},
        ],
    }


def test_utc_now_iso_format():
    import datetime as dt
    fixed = dt.datetime(2026, 9, 11, 12, 0, 0, tzinfo=dt.timezone.utc)
    assert utc_now_iso(fixed) == FIXED_NOW


# ------------------------------------------------------------------- planning

def test_plan_sync_create_update_delete_unchanged():
    local = {
        'Core/new.ly': LocalFile(size=1, md5='new', content=b'n'),
        'Core/same.ly': LocalFile(size=1, md5='same', content=b's'),
        'Core/changed.ly': LocalFile(size=1, md5='changed-new', content=b'c'),
    }
    remote = {
        'Core/same.ly': RemoteFile(id='id-same', md5='same'),
        'Core/changed.ly': RemoteFile(id='id-changed', md5='changed-old'),
        'Core/gone.ly': RemoteFile(id='id-gone', md5='whatever'),
    }
    actions = {a.path: a for a in plan_sync(local, remote)}
    assert actions['Core/new.ly'].kind == 'CREATE'
    assert actions['Core/same.ly'].kind == 'UNCHANGED'
    assert actions['Core/changed.ly'].kind == 'UPDATE'
    assert actions['Core/changed.ly'].file_id == 'id-changed'
    assert actions['Core/gone.ly'].kind == 'DELETE'
    assert actions['Core/gone.ly'].file_id == 'id-gone'


def test_plan_sync_empty_both_sides():
    assert plan_sync({}, {}) == []


def test_plan_sync_all_unchanged_when_md5s_match():
    local = {'Core/a.ly': LocalFile(size=1, md5='x', content=b'a')}
    remote = {'Core/a.ly': RemoteFile(id='1', md5='x')}
    actions = plan_sync(local, remote)
    assert len(actions) == 1 and actions[0].kind == 'UNCHANGED'


def test_ensure_folder_path_caches_within_a_run():
    calls = []

    class FakeClient:
        def ensure_folder(self, parent_id, name):
            calls.append((parent_id, name))
            return f'{parent_id}/{name}'

    cache = {}
    client = FakeClient()
    fid1 = ensure_folder_path(client, 'ROOT', 'Core', cache)
    fid2 = ensure_folder_path(client, 'ROOT', 'Core', cache)
    assert fid1 == fid2 == 'ROOT/Core'
    assert calls == [('ROOT', 'Core')]  # only ensured once


def test_ensure_folder_path_root_for_empty_dir():
    class FakeClient:
        def ensure_folder(self, *a):
            raise AssertionError('should not be called')

    assert ensure_folder_path(FakeClient(), 'ROOT', '', {}) == 'ROOT'
    assert ensure_folder_path(FakeClient(), 'ROOT', '.', {}) == 'ROOT'


def test_ensure_folder_path_nested():
    created = []

    class FakeClient:
        def ensure_folder(self, parent_id, name):
            created.append((parent_id, name))
            return f'{parent_id}/{name}'

    fid = ensure_folder_path(FakeClient(), 'ROOT', 'A/B', {})
    assert fid == 'ROOT/A/B'
    assert created == [('ROOT', 'A'), ('ROOT/A', 'B')]


# --------------------------------------------------------------------- jwt

def test_b64url_no_padding():
    assert b64url(b'a') == 'YQ'
    assert '=' not in b64url(b'some bytes here')


def test_build_jwt_assertion_structure():
    sa_info = {'client_email': 'sa@example.invalid', 'private_key': 'FAKE-PEM'}
    captured = {}

    def fake_sign(signing_input, pem):
        captured['signing_input'] = signing_input
        captured['pem'] = pem
        return b'sig-bytes'

    token = build_jwt_assertion(sa_info, 'scope-x', now=1000, sign=fake_sign)
    header_b64, claims_b64, sig_b64 = token.split('.')
    assert captured['pem'] == 'FAKE-PEM'
    header = json.loads(base64pad(header_b64))
    claims = json.loads(base64pad(claims_b64))
    assert header == {'alg': 'RS256', 'typ': 'JWT'}
    assert claims == {'iss': 'sa@example.invalid', 'scope': 'scope-x',
                       'aud': 'https://oauth2.googleapis.com/token', 'iat': 1000, 'exp': 4600}
    assert b64url(b'sig-bytes') == sig_b64


def base64pad(s):
    import base64
    return base64.urlsafe_b64decode(s + '=' * (-len(s) % 4))


def test_sign_rs256_with_real_openssl_round_trips(tmp_path):
    """Exercises sign_rs256 through the actual openssl subprocess (not a
    fake sign()) with a throwaway RSA key, then verifies the signature with
    openssl's own -verify, proving the real signing path produces a valid
    RS256 signature end to end."""
    if not shutil.which('openssl'):
        pytest.skip('openssl not available on this machine')
    key_path = tmp_path / 'throwaway-key.pem'
    sp.run(['openssl', 'genrsa', '-out', str(key_path), '2048'], check=True, capture_output=True)
    pub_path = tmp_path / 'throwaway-pub.pem'
    sp.run(['openssl', 'rsa', '-in', str(key_path), '-pubout', '-out', str(pub_path)], check=True, capture_output=True)

    signing_input = b'header.claims-signing-input-for-test'
    signature = sign_rs256(signing_input, key_path.read_text())
    assert isinstance(signature, bytes) and len(signature) > 0

    sig_path = tmp_path / 'sig.bin'
    sig_path.write_bytes(signature)
    verify = sp.run(['openssl', 'dgst', '-sha256', '-verify', str(pub_path), '-signature', str(sig_path)],
                     input=signing_input, capture_output=True)
    assert verify.returncode == 0, verify.stderr.decode(errors='replace')


def test_fetch_access_token_success():
    sa_info = {'client_email': 'sa@example.invalid', 'private_key': 'PEM'}

    def transport(method, url, headers, body):
        assert method == 'POST' and url.endswith('/token')
        return 200, {}, json.dumps({'access_token': 'tok-123'}).encode()

    token = fetch_access_token(sa_info, transport, now=1, sign=lambda si, pem: b'sig')
    assert token == 'tok-123'


def test_fetch_access_token_failure_raises():
    sa_info = {'client_email': 'sa@example.invalid', 'private_key': 'PEM'}

    def transport(method, url, headers, body):
        return 400, {}, json.dumps({'error': 'invalid_grant'}).encode()

    with pytest.raises(DriveError):
        fetch_access_token(sa_info, transport, now=1, sign=lambda si, pem: b'sig')


def test_fetch_access_token_retries_on_429_then_succeeds():
    """Proves fetch_access_token is routed through request_with_backoff,
    not calling transport directly."""
    sa_info = {'client_email': 'sa@example.invalid', 'private_key': 'PEM'}
    calls = []

    def transport(method, url, headers, body):
        calls.append(1)
        if len(calls) == 1:
            return 429, {}, b''
        return 200, {}, json.dumps({'access_token': 'tok-456'}).encode()

    sleeps = []
    token = fetch_access_token(sa_info, transport, now=1, sign=lambda si, pem: b'sig', sleep=sleeps.append)
    assert token == 'tok-456'
    assert sleeps == [1]


# --------------------------------------------------------------- backoff

def test_request_with_backoff_retries_429_then_succeeds():
    calls = []

    def transport(method, url, headers, body):
        calls.append(1)
        if len(calls) <= 2:
            return 429, {}, b''
        return 200, {}, b'{"ok": true}'

    sleeps = []
    status, _, body = request_with_backoff(transport, 'GET', 'http://x', {}, None, sleep=sleeps.append)
    assert status == 200 and json.loads(body) == {'ok': True}
    assert sleeps == [1, 2]


def test_request_with_backoff_honors_retry_after_header():
    calls = []

    def transport(method, url, headers, body):
        calls.append(1)
        if len(calls) == 1:
            return 429, {'Retry-After': '5'}, b''
        return 200, {}, b'{}'

    sleeps = []
    request_with_backoff(transport, 'GET', 'http://x', {}, None, sleep=sleeps.append)
    assert sleeps == [5]


def test_request_with_backoff_retries_5xx_too():
    calls = []

    def transport(method, url, headers, body):
        calls.append(1)
        if len(calls) == 1:
            return 503, {}, b''
        return 200, {}, b'{}'

    sleeps = []
    status, _, _ = request_with_backoff(transport, 'GET', 'http://x', {}, None, sleep=sleeps.append)
    assert status == 200 and sleeps == [1]


def test_request_with_backoff_exhausts_retries_then_raises():
    def transport(method, url, headers, body):
        return 429, {}, b'still busy'

    sleeps = []
    with pytest.raises(DriveError) as ei:
        request_with_backoff(transport, 'GET', 'http://x', {}, None, sleep=sleeps.append, max_retries=3)
    assert len(sleeps) == 3
    assert '429' in str(ei.value)


def test_request_with_backoff_raises_immediately_on_4xx_non_429():
    def transport(method, url, headers, body):
        return 404, {}, b'not found'

    with pytest.raises(DriveError) as ei:
        request_with_backoff(transport, 'GET', 'http://x', {}, None, sleep=lambda s: None)
    assert '404' in str(ei.value) and 'not found' in str(ei.value)


# -------------------------------------------------------------- drive client

class WireFake:
    """Minimal wire-level double for DriveClient's GET/list + folder-create
    calls (no multipart parsing -- upload/update/trash are checked below by
    inspecting the request shape, not by round-tripping content)."""

    def __init__(self):
        self.files = {}  # id -> {name, mimeType, parents, createdTime}
        self._seq = 0
        self.calls = []
        self.about = {'storageQuota': {'limit': '1000000', 'usage': '10'},
                      'user': {'emailAddress': 'sa@example.invalid'}}

    def add(self, fid, name, parent, mime_type='text/plain', md5_checksum='', created_time=''):
        self.files[fid] = {'name': name, 'mimeType': mime_type, 'parents': [parent],
                           'md5Checksum': md5_checksum, 'createdTime': created_time}

    def _new_id(self):
        self._seq += 1
        return f'fid{self._seq}'

    def __call__(self, method, url, headers, body):
        self.calls.append((method, url, headers, body))
        parsed = urllib.parse.urlparse(url)
        params = dict(urllib.parse.parse_qsl(parsed.query))
        if method == 'GET' and parsed.path.endswith('/about'):
            return 200, {}, json.dumps(self.about).encode()
        if method == 'GET' and parsed.path.endswith('/files'):
            import re
            m = re.search(r"'([^']+)' in parents", params['q'])
            parent = m.group(1)
            items = [{'id': fid, 'name': f['name'], 'mimeType': f['mimeType'],
                      'md5Checksum': f['md5Checksum'], 'createdTime': f['createdTime']}
                     for fid, f in self.files.items() if parent in f['parents']]
            page_size = int(params.get('pageSize', 1000))
            start = int(params['pageToken']) if 'pageToken' in params else 0
            page = items[start:start + page_size]
            resp = {'files': page}
            if start + page_size < len(items):
                resp['nextPageToken'] = str(start + page_size)
            return 200, {}, json.dumps(resp).encode()
        if method == 'POST' and parsed.path.endswith('/files') and 'upload' not in parsed.path:
            meta = json.loads(body)
            fid = self._new_id()
            self.add(fid, meta['name'], meta['parents'][0], mime_type=meta.get('mimeType', 'text/plain'))
            return 200, {}, json.dumps({'id': fid}).encode()
        if method == 'POST' and 'upload' in parsed.path:
            fid = self._new_id()
            self.add(fid, 'uploaded.bin', 'PARENT-FROM-BODY', md5_checksum='deadbeef')
            return 200, {}, json.dumps({'id': fid, 'md5Checksum': 'deadbeef'}).encode()
        if method == 'PATCH' and 'upload' in parsed.path:
            return 200, {}, json.dumps({'id': 'updated', 'md5Checksum': 'newmd5'}).encode()
        if method == 'PATCH':
            return 200, {}, json.dumps({'id': 'trashed'}).encode()
        raise AssertionError(f'unhandled {method} {url}')


import urllib.parse  # noqa: E402  (used by WireFake above)


def test_drive_client_list_children_paginates():
    w = WireFake()
    for i in range(5):
        w.add(f'c{i}', f'file{i}.ly', 'PARENT')
    client = DriveClient('tok', transport=w)
    got = client.list_children('PARENT')
    assert len(got) == 5


def test_drive_client_find_child_and_ensure_folder_existing():
    w = WireFake()
    w.add('folder1', 'Core', 'ROOT', mime_type='application/vnd.google-apps.folder')
    client = DriveClient('tok', transport=w)
    found = client.find_child('ROOT', 'Core')
    assert found['id'] == 'folder1'
    assert client.ensure_folder('ROOT', 'Core') == 'folder1'
    # no POST issued since it already existed
    assert not any(m == 'POST' for m, _, _, _ in w.calls)


def test_drive_client_ensure_folder_creates_when_missing():
    w = WireFake()
    client = DriveClient('tok', transport=w)
    fid = client.ensure_folder('ROOT', 'Wrappers')
    assert fid in w.files
    assert w.files[fid]['name'] == 'Wrappers'
    assert w.files[fid]['mimeType'] == 'application/vnd.google-apps.folder'


def test_drive_client_list_tree_walks_nested_folders():
    w = WireFake()
    w.add('core', 'Core', 'ROOT', mime_type='application/vnd.google-apps.folder')
    w.add('f1', 'tune.ly', 'core', md5_checksum='m1')
    client = DriveClient('tok', transport=w)
    tree = client.list_tree('ROOT')
    assert tree == {'Core/tune.ly': RemoteFile(id='f1', md5='m1')}


def test_drive_client_upload_new_sends_multipart_post():
    w = WireFake()
    client = DriveClient('tok', transport=w)
    result = client.upload_new('PARENT-FROM-BODY', 'a.ly', b'hello', 'text/plain')
    method, url, headers, body = w.calls[-1]
    assert method == 'POST' and 'uploadType=multipart' in url
    assert headers['Authorization'] == 'Bearer tok'
    assert b'hello' in body and b'a.ly' in body
    assert result['md5Checksum'] == 'deadbeef'


def test_drive_client_update_content_sends_multipart_patch():
    w = WireFake()
    client = DriveClient('tok', transport=w)
    result = client.update_content('file-id-1', b'new bytes', 'text/plain')
    method, url, headers, body = w.calls[-1]
    assert method == 'PATCH' and '/files/file-id-1' in url and 'uploadType=multipart' in url
    assert b'new bytes' in body
    assert result['id'] == 'updated'


def test_drive_client_trash_sends_trashed_true():
    w = WireFake()
    client = DriveClient('tok', transport=w)
    client.trash('file-id-2')
    method, url, headers, body = w.calls[-1]
    assert method == 'PATCH' and url.endswith('/files/file-id-2')
    assert json.loads(body) == {'trashed': True}


def test_drive_client_get_about_returns_quota_and_user():
    w = WireFake()
    w.about = {'storageQuota': {'limit': '5000', 'usage': '200'}, 'user': {'emailAddress': 'sa@x.invalid'}}
    client = DriveClient('tok', transport=w)
    about = client.get_about()
    assert about['storageQuota']['limit'] == '5000'
    assert about['user']['emailAddress'] == 'sa@x.invalid'


def test_drive_client_ensure_folder_picks_oldest_on_duplicate():
    """Guards against Drive's search-index lag creating two folders with
    the same name (the driveChartStore.folder trap on the web side)."""
    w = WireFake()
    w.add('newer', 'MusicForge Book', 'ROOT', mime_type=FOLDER_MIME, created_time='2026-09-10T00:00:00.000Z')
    w.add('older', 'MusicForge Book', 'ROOT', mime_type=FOLDER_MIME, created_time='2026-09-01T00:00:00.000Z')
    client = DriveClient('tok', transport=w)
    assert client.ensure_folder('ROOT', 'MusicForge Book') == 'older'
    assert not any(m == 'POST' for m, _, _, _ in w.calls)  # no new folder created


def test_multipart_boundaries_are_random_per_call():
    w = WireFake()
    client = DriveClient('tok', transport=w)
    client.upload_new('ROOT', 'a.ly', b'x')
    client.upload_new('ROOT', 'b.ly', b'y')
    boundaries = [headers['Content-Type'].split('boundary=')[1]
                  for method, url, headers, body in w.calls if method == 'POST' and 'upload' in url]
    assert len(boundaries) == 2
    assert boundaries[0] != boundaries[1]


# --------------------------------------------------------------------- quota

def test_check_quota_and_report_ok_within_limit():
    class Client:
        def get_about(self):
            return {'user': {'emailAddress': 'sa@x.invalid'}, 'storageQuota': {'limit': '1000', 'usage': '100'}}

    out = io.StringIO()
    assert check_quota_and_report(Client(), planned_bytes=500, out=out) is True
    text = out.getvalue()
    assert 'QUOTA' in text and 'sa@x.invalid' in text and 'FAIL' not in text


def test_check_quota_and_report_fails_when_would_exceed():
    class Client:
        def get_about(self):
            return {'user': {'emailAddress': 'sa@x.invalid'}, 'storageQuota': {'limit': '1000', 'usage': '900'}}

    out = io.StringIO()
    assert check_quota_and_report(Client(), planned_bytes=200, out=out) is False
    text = out.getvalue()
    assert 'FAIL' in text and 'exceeded' in text


def test_check_quota_and_report_unlimited_when_no_limit_field():
    class Client:
        def get_about(self):
            return {'user': {'emailAddress': 'sa@x.invalid'}, 'storageQuota': {'usage': '5'}}

    out = io.StringIO()
    assert check_quota_and_report(Client(), planned_bytes=10 ** 9, out=out) is True
    assert 'unlimited' in out.getvalue()


# ------------------------------------------------------------------- run_sync

class FakeDriveClient:
    """In-memory stand-in for DriveClient's interface used by run_sync
    orchestration tests, so create/update/delete/idempotence/failure paths
    are exercised with no network and no multipart parsing."""

    ROOT = 'ROOT'

    def __init__(self, initial=None, quota_limit=10 ** 12, quota_usage=0, sa_email='sa@example.invalid'):
        self.tree = dict(initial or {})  # relpath -> {'id', 'md5'}
        self._seq = 0
        self.fail_on = set()  # set of relpaths/ids to fail
        self.quota_limit = quota_limit
        self.quota_usage = quota_usage
        self.sa_email = sa_email

    def _new_id(self):
        self._seq += 1
        return f'fid{self._seq}'

    def _relpath(self, parent_id, name):
        prefix = parent_id[len(self.ROOT):].lstrip('/')
        return f'{prefix}/{name}' if prefix else name

    def list_tree(self, root_id):
        """Faithful to the real DriveClient.list_tree: returns EVERYTHING in
        the tree, manifest.json included -- run_sync is responsible for
        excluding it from the managed/delete plan, not this fake."""
        assert root_id == self.ROOT
        return {p: RemoteFile(id=v['id'], md5=v['md5']) for p, v in self.tree.items()}

    def get_about(self):
        return {'user': {'emailAddress': self.sa_email},
                'storageQuota': {'limit': str(self.quota_limit), 'usage': str(self.quota_usage)}}

    def find_child(self, parent_id, name):
        assert parent_id == self.ROOT
        v = self.tree.get(name)
        return {'id': v['id']} if v else None

    def ensure_folder(self, parent_id, name):
        return f'{parent_id}/{name}'

    def upload_new(self, parent_id, name, content, mime_type='application/octet-stream'):
        path = self._relpath(parent_id, name)
        if path in self.fail_on:
            raise DriveError(f'boom uploading {path}')
        fid = self._new_id()
        self.tree[path] = {'id': fid, 'md5': md5(content)}
        return {'id': fid}

    def update_content(self, file_id, content, mime_type='application/octet-stream'):
        for path, v in self.tree.items():
            if v['id'] == file_id:
                if path in self.fail_on:
                    raise DriveError(f'boom updating {path}')
                v['md5'] = md5(content)
                return {'id': file_id}
        raise AssertionError('unknown file_id')

    def trash(self, file_id):
        for path, v in list(self.tree.items()):
            if v['id'] == file_id:
                del self.tree[path]
                return
        raise AssertionError('unknown file_id')


def make_source(tmp_path, files):
    for rel, content in files.items():
        p = tmp_path / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(content)
    return str(tmp_path)


def test_run_sync_dry_run_writes_nothing():
    import tempfile
    with tempfile.TemporaryDirectory() as d:
        source = make_source(__import__('pathlib').Path(d), {'Core/a.ly': b'hello'})
        client = FakeDriveClient()
        out = io.StringIO()
        rc = run_sync(client, source, FakeDriveClient.ROOT, apply=False, out=out, git_commit='sha')
        assert rc == 0
        assert client.tree == {}  # nothing written
        text = out.getvalue()
        assert 'CREATE' in text and 'DRY-RUN: 1 files; 1 would change' in text


def test_run_sync_apply_creates_updates_and_deletes():
    import tempfile
    with tempfile.TemporaryDirectory() as d:
        source = make_source(__import__('pathlib').Path(d), {
            'Core/keep.ly': b'unchanged',
            'Core/changed.ly': b'new-content',
        })
        client = FakeDriveClient(initial={
            'Core/keep.ly': {'id': 'k1', 'md5': md5(b'unchanged')},
            'Core/changed.ly': {'id': 'c1', 'md5': md5(b'old-content')},
            'Core/removed.ly': {'id': 'r1', 'md5': 'whatever'},
        })
        out = io.StringIO()
        rc = run_sync(client, source, FakeDriveClient.ROOT, apply=True, out=out, git_commit='sha')
        assert rc == 0
        assert 'Core/removed.ly' not in client.tree
        assert client.tree['Core/changed.ly']['md5'] == md5(b'new-content')
        assert 'manifest.json' in client.tree
        assert 'APPLY: 3 files; 2 written' in out.getvalue()


def test_run_sync_is_idempotent_second_run_reports_zero_changes():
    import tempfile
    with tempfile.TemporaryDirectory() as d:
        source = make_source(__import__('pathlib').Path(d), {'Core/a.ly': b'stable'})
        client = FakeDriveClient()
        run_sync(client, source, FakeDriveClient.ROOT, apply=True, out=io.StringIO(), git_commit='sha')
        out2 = io.StringIO()
        rc = run_sync(client, source, FakeDriveClient.ROOT, apply=False, out=out2, git_commit='sha')
        assert rc == 0
        assert 'DRY-RUN: 1 files; 0 would change' in out2.getvalue()


def test_manifest_json_is_never_deleted_and_second_dry_run_is_idempotent():
    """Regression for the critical bug: run_sync used to diff local
    (Core/Include/Wrappers only) against the FULL remote tree, which
    included the manifest.json written by the previous run, so it was
    planned as a DELETE every time (never in `local`) -- idempotence was
    never reachable. With FakeDriveClient.list_tree now faithfully
    returning manifest.json like the real DriveClient does, this failed
    before the run_sync fix."""
    import tempfile
    with tempfile.TemporaryDirectory() as d:
        source = make_source(__import__('pathlib').Path(d), {'Core/a.ly': b'x'})
        client = FakeDriveClient()
        run_sync(client, source, FakeDriveClient.ROOT, apply=True, out=io.StringIO(), git_commit='sha')
        assert 'manifest.json' in client.tree

        out2 = io.StringIO()
        rc = run_sync(client, source, FakeDriveClient.ROOT, apply=False, out=out2, git_commit='sha')
        assert rc == 0
        text = out2.getvalue()
        assert 'DELETE' not in text
        assert 'DRY-RUN: 1 files; 0 would change' in text


def test_run_sync_leaves_unmanaged_files_alone_and_reports_them():
    """Deletes are scoped to Core/, Include/, Wrappers/ and manifest.json
    only -- anything else already sitting in the folder (dropped there by
    hand) is left alone, not swept up as an orphan to trash."""
    import tempfile
    with tempfile.TemporaryDirectory() as d:
        source = make_source(__import__('pathlib').Path(d), {'Core/a.ly': b'x'})
        client = FakeDriveClient(initial={
            'Core/a.ly': {'id': 'k1', 'md5': md5(b'x')},
            'notes.txt': {'id': 'n1', 'md5': 'whatever'},
            'OldStuff/thing.ly': {'id': 'o1', 'md5': 'whatever'},
        })
        out = io.StringIO()
        rc = run_sync(client, source, FakeDriveClient.ROOT, apply=True, out=out, git_commit='sha')
        assert rc == 0
        assert 'notes.txt' in client.tree
        assert 'OldStuff/thing.ly' in client.tree
        text = out.getvalue()
        assert 'notes.txt' in text and 'unmanaged, left in place' in text
        assert 'OldStuff/thing.ly' in text
        # not counted as a delete/change
        assert 'APPLY: 1 files; 0 written' in text


def test_run_sync_aborts_all_writes_when_quota_would_be_exceeded():
    import tempfile
    with tempfile.TemporaryDirectory() as d:
        source = make_source(__import__('pathlib').Path(d), {'Core/a.ly': b'x' * 100})
        client = FakeDriveClient(quota_limit=50, quota_usage=0)
        out = io.StringIO()
        rc = run_sync(client, source, FakeDriveClient.ROOT, apply=True, out=out, git_commit='sha')
        assert rc == 1
        assert client.tree == {}  # nothing written despite apply=True
        text = out.getvalue()
        assert 'FAIL' in text and 'quota' in text.lower()


def test_run_sync_reports_quota_even_in_dry_run():
    import tempfile
    with tempfile.TemporaryDirectory() as d:
        source = make_source(__import__('pathlib').Path(d), {'Core/a.ly': b'x'})
        client = FakeDriveClient()
        out = io.StringIO()
        run_sync(client, source, FakeDriveClient.ROOT, apply=False, out=out, git_commit='sha')
        assert 'QUOTA' in out.getvalue() and 'sa@example.invalid' in out.getvalue()


def test_run_sync_reports_failure_and_continues_other_actions():
    import tempfile
    with tempfile.TemporaryDirectory() as d:
        source = make_source(__import__('pathlib').Path(d), {
            'Core/bad.ly': b'x',
            'Core/good.ly': b'y',
        })
        client = FakeDriveClient()
        client.fail_on = {'Core/bad.ly'}
        out = io.StringIO()
        rc = run_sync(client, source, FakeDriveClient.ROOT, apply=True, out=out, git_commit='sha')
        assert rc == 1
        assert 'Core/good.ly' in client.tree
        assert 'Core/bad.ly' not in client.tree
        text = out.getvalue()
        assert 'FAIL' in text and 'boom uploading Core/bad.ly' in text


# --------------------------------------------------------------------- main

def test_main_renders_flag_is_not_implemented(capsys):
    rc = main(['--source', '/tmp/whatever', '--renders', '/tmp/pdfs'])
    assert rc == 1
    assert 'not implemented yet' in capsys.readouterr().err


def test_main_requires_folder_id(monkeypatch, capsys, tmp_path):
    monkeypatch.delenv('BOOK_DRIVE_FOLDER_ID', raising=False)
    rc = main(['--source', str(tmp_path)])
    assert rc == 1
    assert 'folder-id' in capsys.readouterr().err


def test_main_requires_service_account_key_file(monkeypatch, capsys, tmp_path):
    monkeypatch.setenv('BOOK_DRIVE_FOLDER_ID', 'ROOT')
    monkeypatch.delenv('GOOGLE_SERVICE_ACCOUNT_KEY_FILE', raising=False)
    rc = main(['--source', str(tmp_path)])
    assert rc == 1
    assert 'GOOGLE_SERVICE_ACCOUNT_KEY_FILE' in capsys.readouterr().err
