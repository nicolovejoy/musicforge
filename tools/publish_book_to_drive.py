#!/usr/bin/env python3
"""
Publish Eric's LilyPond book (Core/ Include/ Wrappers/) to a Google Drive
folder he owns, from his own workflow (#473 part 2).

Mirrors a local checkout of the lilypond-lead-sheets repo into a target
Drive folder: creates missing files, updates changed ones (by md5), trashes
files that no longer exist in the source, and writes a manifest.json
alongside them. Dry-run by default; --apply to write.

    GOOGLE_SERVICE_ACCOUNT_KEY_FILE=/path/to/key.json \\
    BOOK_DRIVE_FOLDER_ID=<folder id> \\
    python3 tools/publish_book_to_drive.py --source /path/to/lilypond-data
    python3 tools/publish_book_to_drive.py --source /path/to/lilypond-data --apply

Auth: this tool is stdlib-only (no google client libraries, no `requests`,
no `cryptography` -- none of those are project dependencies; see
requirements.txt). A Google service account key is a JSON file holding an
RS256 private key. Signing an RS256 JWT in pure stdlib Python has no clean
answer (the `hashlib`/`hmac` modules do HMAC, not RSA signing), so this tool
shells out to `openssl dgst -sha256 -sign <keyfile>` -- available on every
GitHub Actions ubuntu-latest runner and on the laptop -- rather than adding
a new pip dependency for one signing call. The key is written to a 0600
temp file for the duration of that one subprocess call and removed
immediately after (openssl's `-sign` flag takes a file path, not stdin).
The resulting JWT is exchanged for an OAuth access token at Google's token
endpoint (the standard service-account / JWT-bearer flow), scope
https://www.googleapis.com/auth/drive.

Spec: docs/archive.md
Issue: #473
"""
import argparse
import base64
import datetime as dt
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from dataclasses import dataclass, field
from typing import Callable, Dict, List, Optional, Tuple

TOP_DIRS = ('Core', 'Include', 'Wrappers')
MANAGED_PREFIXES = tuple(f'{d}/' for d in TOP_DIRS)
MANIFEST_PATH = 'manifest.json'
DRIVE_API = 'https://www.googleapis.com/drive/v3'
DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3'
TOKEN_URL = 'https://oauth2.googleapis.com/token'
FOLDER_MIME = 'application/vnd.google-apps.folder'
DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive'
USER_AGENT = 'musicforge-publish-book-to-drive/1.0'


def _is_managed(path: str) -> bool:
    """True for anything under Core/, Include/ or Wrappers/. manifest.json
    is handled separately (see run_sync) -- it is neither 'managed' by this
    check nor left alone as unmanaged; it always exists exactly once,
    generated fresh each run."""
    return any(path.startswith(p) for p in MANAGED_PREFIXES)


class DriveError(Exception):
    pass


# --------------------------------------------------------------- local tree

@dataclass
class LocalFile:
    size: int
    md5: str
    content: bytes = field(repr=False)


def collect_local_files(source_dir: str, top_dirs=TOP_DIRS) -> Dict[str, LocalFile]:
    """relpath (posix-style, e.g. 'Core/tune.ly') -> LocalFile, for the
    given top-level directories under source_dir. Missing top dirs are
    skipped, not an error (a fresh checkout may not have all three yet)."""
    out: Dict[str, LocalFile] = {}
    for top in top_dirs:
        base = os.path.join(source_dir, top)
        if not os.path.isdir(base):
            continue
        for root, _dirs, files in os.walk(base):
            for fn in sorted(files):
                full = os.path.join(root, fn)
                rel = os.path.relpath(full, source_dir).replace(os.sep, '/')
                with open(full, 'rb') as f:
                    content = f.read()
                out[rel] = LocalFile(size=len(content), md5=hashlib.md5(content).hexdigest(), content=content)
    return out


def git_commit_sha(source_dir: str, run: Callable = subprocess.run) -> Optional[str]:
    try:
        proc = run(['git', '-C', source_dir, 'rev-parse', 'HEAD'],
                   capture_output=True, text=True, timeout=10)
        return proc.stdout.strip() if proc.returncode == 0 and proc.stdout.strip() else None
    except (OSError, subprocess.SubprocessError):
        return None


def utc_now_iso(now: Optional[dt.datetime] = None) -> str:
    now = now or dt.datetime.now(dt.timezone.utc)
    return now.strftime('%Y-%m-%dT%H:%M:%SZ')


def build_manifest(name: str, author: str, published_at: str, commit_sha: Optional[str],
                    local_files: Dict[str, LocalFile]) -> dict:
    return {
        'name': name,
        'author': author,
        'publishedAt': published_at,
        'sourceCommit': commit_sha,
        'files': [{'path': p, 'size': f.size, 'md5': f.md5} for p, f in sorted(local_files.items())],
    }


# ------------------------------------------------------------------ planning

@dataclass
class RemoteFile:
    id: str
    md5: str


@dataclass
class SyncAction:
    kind: str  # CREATE | UPDATE | DELETE | UNCHANGED | FAIL
    path: str
    file_id: Optional[str] = None
    reason: str = ''

    @property
    def is_write(self) -> bool:
        return self.kind in ('CREATE', 'UPDATE', 'DELETE')


def plan_sync(local: Dict[str, LocalFile], remote: Dict[str, RemoteFile]) -> List[SyncAction]:
    """Pure diff: local is the source of truth. manifest.json is never part
    of `local`/`remote` here -- it is generated and written unconditionally,
    separate from this plan (see run_sync)."""
    actions: List[SyncAction] = []
    for path, lf in sorted(local.items()):
        rf = remote.get(path)
        if rf is None:
            actions.append(SyncAction('CREATE', path, reason='new file'))
        elif rf.md5 != lf.md5:
            actions.append(SyncAction('UPDATE', path, file_id=rf.id, reason='content changed'))
        else:
            actions.append(SyncAction('UNCHANGED', path, file_id=rf.id, reason='md5 matches'))
    for path, rf in sorted(remote.items()):
        if path not in local:
            actions.append(SyncAction('DELETE', path, file_id=rf.id, reason='removed from source'))
    return actions


def ensure_folder_path(client, root_id: str, rel_dir: str, cache: Dict[str, str]) -> str:
    """mkdir -p equivalent for a Drive folder tree, e.g. rel_dir='Core' or
    '' (root). Caches within a run so a subfolder is only ensured once even
    if many files land in it."""
    if not rel_dir or rel_dir == '.':
        return root_id
    if rel_dir in cache:
        return cache[rel_dir]
    parent = root_id
    accum = ''
    for part in rel_dir.split('/'):
        accum = f'{accum}/{part}' if accum else part
        if accum in cache:
            parent = cache[accum]
            continue
        folder_id = client.ensure_folder(parent, part)
        cache[accum] = folder_id
        parent = folder_id
    return parent


# --------------------------------------------------------------------- http

def default_transport(method: str, url: str, headers: Optional[dict],
                       body: Optional[bytes]) -> Tuple[int, dict, bytes]:
    req = urllib.request.Request(url, method=method, data=body, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, dict(r.headers.items()), r.read()
    except urllib.error.HTTPError as e:
        return e.code, dict((e.headers or {}).items()), e.read()
    except urllib.error.URLError as e:
        raise DriveError(f'{method} {url} -> {e.reason}') from None


def request_with_backoff(transport: Callable, method: str, url: str, headers: Optional[dict],
                          body: Optional[bytes], sleep: Callable[[float], None] = time.sleep,
                          max_retries: int = 5) -> Tuple[int, dict, bytes]:
    """Retries 429 and 5xx honoring a Retry-After header (falls back to
    exponential backoff), then raises DriveError on any remaining error."""
    attempt = 0
    while True:
        status, resp_headers, resp_body = transport(method, url, headers, body)
        if status in (429, 500, 502, 503, 504) and attempt < max_retries:
            retry_after = (resp_headers or {}).get('Retry-After')
            try:
                delay = float(retry_after) if retry_after else 2 ** attempt
            except ValueError:
                delay = 2 ** attempt
            sleep(delay)
            attempt += 1
            continue
        if status >= 400:
            detail = resp_body.decode(errors='replace')[:300] if isinstance(resp_body, bytes) else str(resp_body)
            raise DriveError(f'{method} {url} -> {status}: {detail}')
        return status, resp_headers, resp_body


# ---------------------------------------------------------------------- jwt

def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b'=').decode()


def sign_rs256(signing_input: bytes, private_key_pem: str, run: Callable = subprocess.run) -> bytes:
    """RS256-sign via openssl (see module docstring for why: no `cryptography`
    dependency in this project). The key touches disk only as a 0600 temp
    file for the duration of this call."""
    fd, key_path = tempfile.mkstemp(suffix='.pem')
    try:
        os.chmod(key_path, 0o600)
        with os.fdopen(fd, 'w') as f:
            f.write(private_key_pem)
        proc = run(['openssl', 'dgst', '-sha256', '-sign', key_path],
                   input=signing_input, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if proc.returncode != 0:
            raise DriveError(f'openssl RS256 signing failed: {proc.stderr.decode(errors="replace")}')
        return proc.stdout
    finally:
        try:
            os.unlink(key_path)
        except OSError:
            pass


def build_jwt_assertion(sa_info: dict, scope: str, now: int, sign: Callable = sign_rs256) -> str:
    header = {'alg': 'RS256', 'typ': 'JWT'}
    claims = {
        'iss': sa_info['client_email'],
        'scope': scope,
        'aud': TOKEN_URL,
        'iat': now,
        'exp': now + 3600,
    }
    signing_input = b64url(json.dumps(header, separators=(',', ':')).encode()) + '.' + \
        b64url(json.dumps(claims, separators=(',', ':')).encode())
    signature = sign(signing_input.encode(), sa_info['private_key'])
    return signing_input + '.' + b64url(signature)


def fetch_access_token(sa_info: dict, transport: Callable, scope: str = DRIVE_SCOPE,
                        now: Optional[int] = None, sign: Callable = sign_rs256,
                        sleep: Callable[[float], None] = time.sleep) -> str:
    assertion = build_jwt_assertion(sa_info, scope, now if now is not None else int(time.time()), sign=sign)
    body = urllib.parse.urlencode({
        'grant_type': 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        'assertion': assertion,
    }).encode()
    headers = {'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': USER_AGENT}
    # Routed through the same 429/5xx backoff as every other call -- the
    # token endpoint is Google infrastructure too and can be rate-limited.
    _, _, resp = request_with_backoff(transport, 'POST', TOKEN_URL, headers, body, sleep=sleep)
    data = json.loads(resp) if resp else {}
    if 'access_token' not in data:
        raise DriveError(f'token exchange succeeded but no access_token in response: {data}')
    return data['access_token']


# --------------------------------------------------------------- drive client

def _new_boundary() -> str:
    """A fresh random boundary per multipart request, so no request's body
    can ever collide with a fixed marker string that happens to appear in
    someone's chart content."""
    return f'musicforge-book-{uuid.uuid4().hex}'


def build_multipart_body(boundary: str, metadata_json: str, content: bytes, mime_type: str) -> bytes:
    parts = [
        f'--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{metadata_json}\r\n'.encode(),
        f'--{boundary}\r\nContent-Type: {mime_type}\r\n\r\n'.encode(),
        content,
        f'\r\n--{boundary}--'.encode(),
    ]
    return b''.join(parts)


class DriveClient:
    """Just enough of the Drive v3 API. `transport` is injectable for tests;
    all writes go through request_with_backoff so 429/5xx retry uniformly."""

    def __init__(self, access_token: str, transport: Callable = default_transport,
                 sleep: Callable[[float], None] = time.sleep):
        self.access_token = access_token
        self.transport = transport
        self.sleep = sleep

    def _headers(self, content_type: Optional[str] = None) -> dict:
        h = {'Authorization': f'Bearer {self.access_token}', 'User-Agent': USER_AGENT}
        if content_type:
            h['Content-Type'] = content_type
        return h

    def _json(self, method: str, url: str, headers: Optional[dict] = None, body: Optional[bytes] = None) -> dict:
        _, _, resp = request_with_backoff(self.transport, method, url, headers or self._headers(), body, sleep=self.sleep)
        return json.loads(resp) if resp else {}

    def list_children(self, parent_id: str) -> List[dict]:
        items: List[dict] = []
        token = None
        while True:
            params = {'q': f"'{parent_id}' in parents and trashed = false",
                      'fields': 'nextPageToken, files(id,name,mimeType,md5Checksum,createdTime)', 'pageSize': 1000}
            if token:
                params['pageToken'] = token
            url = f'{DRIVE_API}/files?' + urllib.parse.urlencode(params)
            data = self._json('GET', url)
            items.extend(data.get('files', []))
            token = data.get('nextPageToken')
            if not token:
                return items

    def find_child(self, parent_id: str, name: str) -> Optional[dict]:
        for f in self.list_children(parent_id):
            if f['name'] == name:
                return f
        return None

    def ensure_folder(self, parent_id: str, name: str) -> str:
        """Find-or-create, oldest wins on a duplicate (Drive's search-index
        lag can race a near-simultaneous lookup into creating two folders
        with the same name; see driveChartStore.folder on the web side for
        the same guard)."""
        candidates = [f for f in self.list_children(parent_id)
                      if f['name'] == name and f.get('mimeType') == FOLDER_MIME]
        if candidates:
            candidates.sort(key=lambda f: f.get('createdTime') or '')
            return candidates[0]['id']
        body = json.dumps({'name': name, 'mimeType': FOLDER_MIME, 'parents': [parent_id]}).encode()
        created = self._json('POST', f'{DRIVE_API}/files', headers=self._headers('application/json'), body=body)
        return created['id']

    def get_about(self) -> dict:
        """storageQuota (limit/usage, bytes as strings) + the calling
        account's identity -- used as a pre-flight quota check before any
        upload (see check_quota_and_report)."""
        url = f'{DRIVE_API}/about?' + urllib.parse.urlencode({'fields': 'storageQuota,user'})
        return self._json('GET', url)

    def list_tree(self, root_id: str) -> Dict[str, RemoteFile]:
        """relpath -> RemoteFile, walking folders recursively."""
        out: Dict[str, RemoteFile] = {}

        def walk(folder_id: str, prefix: str) -> None:
            for f in self.list_children(folder_id):
                path = f'{prefix}{f["name"]}'
                if f.get('mimeType') == FOLDER_MIME:
                    walk(f['id'], path + '/')
                else:
                    out[path] = RemoteFile(id=f['id'], md5=f.get('md5Checksum', ''))

        walk(root_id, '')
        return out

    def upload_new(self, parent_id: str, name: str, content: bytes,
                    mime_type: str = 'application/octet-stream') -> dict:
        boundary = _new_boundary()
        metadata = json.dumps({'name': name, 'parents': [parent_id]})
        body = build_multipart_body(boundary, metadata, content, mime_type)
        headers = self._headers(f'multipart/related; boundary={boundary}')
        url = f'{DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id,md5Checksum'
        return self._json('POST', url, headers=headers, body=body)

    def update_content(self, file_id: str, content: bytes,
                        mime_type: str = 'application/octet-stream') -> dict:
        boundary = _new_boundary()
        metadata = json.dumps({})
        body = build_multipart_body(boundary, metadata, content, mime_type)
        headers = self._headers(f'multipart/related; boundary={boundary}')
        url = f'{DRIVE_UPLOAD_API}/files/{file_id}?uploadType=multipart&fields=id,md5Checksum'
        return self._json('PATCH', url, headers=headers, body=body)

    def trash(self, file_id: str) -> None:
        body = json.dumps({'trashed': True}).encode()
        self._json('PATCH', f'{DRIVE_API}/files/{file_id}', headers=self._headers('application/json'), body=body)


# -------------------------------------------------------------------- quota

def check_quota_and_report(client, planned_bytes: int, out=sys.stdout) -> bool:
    """Prints the service account's identity and Drive storage usage on
    every run (dry-run included) and returns False -- with a FAIL line --
    if usage plus this run's planned upload bytes would exceed the SA's
    quota. See the spec's "Service-account storage trap" section: files a
    service account creates in someone else's shared folder still count
    against the SA's own (usually free-tier, 15 GB) quota, not the folder
    owner's -- ownership never transfers. This is a pre-flight check, not a
    guarantee (Drive doesn't expose a dry-run cost estimate), so it compares
    against total planned bytes for CREATE + UPDATE actions plus the
    manifest, which over-counts UPDATE (it replaces rather than adds) and
    is deliberately conservative."""
    about = client.get_about()
    quota = about.get('storageQuota') or {}
    user = about.get('user') or {}
    email = user.get('emailAddress', 'unknown service account')
    usage = int(quota.get('usage') or 0)
    limit = quota.get('limit')
    if limit is None:
        print(f'QUOTA     {email}: usage {usage} bytes, limit unlimited, this run +{planned_bytes} bytes', file=out)
        return True
    limit = int(limit)
    print(f'QUOTA     {email}: usage {usage} bytes, limit {limit} bytes, this run +{planned_bytes} bytes', file=out)
    if usage + planned_bytes > limit:
        print(f'FAIL      {email} storage quota would be exceeded: '
              f'{usage} (used) + {planned_bytes} (this run) > {limit} (limit) bytes. '
              f'See docs/archive.md '
              f'"Service-account storage trap" for the fallbacks.', file=out)
        return False
    return True


# ------------------------------------------------------------------------ run

def run_sync(client, source_dir: str, folder_id: str, apply: bool, out=sys.stdout,
             top_dirs=TOP_DIRS, name: str = 'MusicForge Book', author: str = 'Eric',
             git_commit: Optional[str] = None, now: Optional[dt.datetime] = None) -> int:
    """Returns the process exit code: 0 clean, 1 if any write failed (or the
    quota pre-flight failed). `client` needs list_tree / find_child /
    ensure_folder / upload_new / update_content / trash / get_about --
    DriveClient's interface (a fake stand-in is used in tests to keep the
    plumbing/orchestration tests network-free)."""
    local = collect_local_files(source_dir, top_dirs)
    full_remote = client.list_tree(folder_id)
    # Only Core/Include/Wrappers are the managed set this tool diffs and
    # deletes from. manifest.json is excluded here (it is handled below,
    # unconditionally, never diffed as a create/update/delete). Anything
    # else already in the folder (a file Eric or a subscriber dropped in by
    # hand) is left alone and just reported.
    remote = {p: rf for p, rf in full_remote.items() if p != MANIFEST_PATH and _is_managed(p)}
    unmanaged = sorted(p for p in full_remote if p != MANIFEST_PATH and not _is_managed(p))
    actions = plan_sync(local, remote)

    commit_sha = git_commit if git_commit is not None else git_commit_sha(source_dir)
    manifest = build_manifest(name, author, utc_now_iso(now), commit_sha, local)
    manifest_bytes = (json.dumps(manifest, indent=2) + '\n').encode()

    planned_bytes = sum(local[a.path].size for a in actions if a.kind in ('CREATE', 'UPDATE')) + len(manifest_bytes)
    quota_ok = check_quota_and_report(client, planned_bytes, out)
    failures = 0 if quota_ok else 1
    allow_writes = apply and quota_ok

    folder_cache: Dict[str, str] = {}
    changed = 0
    for a in actions:
        label = a.kind
        if a.kind != 'UNCHANGED':
            changed += 1
        if allow_writes and a.is_write:
            try:
                if a.kind == 'CREATE':
                    parent_id = ensure_folder_path(client, folder_id, os.path.dirname(a.path), folder_cache)
                    client.upload_new(parent_id, os.path.basename(a.path), local[a.path].content)
                elif a.kind == 'UPDATE':
                    client.update_content(a.file_id, local[a.path].content)
                elif a.kind == 'DELETE':
                    client.trash(a.file_id)
            except DriveError as e:
                failures += 1
                label = 'FAIL'
                a = SyncAction('FAIL', a.path, reason=f'{a.kind}: {e}')
        print(f'{label:<9} {a.path:<55} {a.reason}', file=out)

    for p in unmanaged:
        print(f'{"SKIP":<9} {p:<55} unmanaged, left in place', file=out)

    # manifest.json is regenerated every run (publishedAt always changes)
    # and is written unconditionally on --apply; it is deliberately NOT
    # counted in the "would change" / "written" total below, so idempotence
    # of the managed source tree is what that number reports.
    if allow_writes:
        try:
            existing = client.find_child(folder_id, MANIFEST_PATH)
            if existing:
                client.update_content(existing['id'], manifest_bytes, 'application/json')
            else:
                client.upload_new(folder_id, MANIFEST_PATH, manifest_bytes, 'application/json')
            print('MANIFEST  manifest.json written', file=out)
        except DriveError as e:
            failures += 1
            print(f'FAIL      manifest.json {e}', file=out)
    elif not quota_ok:
        print('MANIFEST  manifest.json (skipped: quota pre-flight failed)', file=out)
    else:
        print('MANIFEST  manifest.json (regenerated every run; not counted below)', file=out)

    mode = 'APPLY' if apply else 'DRY-RUN'
    verb = 'written' if apply else 'would change'
    print(f'\n{mode}: {len(actions)} files; {changed} {verb}', file=out)
    return 1 if failures else 0


def main(argv: Optional[List[str]] = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--source', required=True, help='lilypond-data checkout containing Core/ Include/ Wrappers/')
    ap.add_argument('--folder-id', help='target Drive folder id (default: $BOOK_DRIVE_FOLDER_ID)')
    ap.add_argument('--apply', action='store_true', help='write to Drive (default: dry-run)')
    ap.add_argument('--renders', metavar='DIR',
                    help='NOT IMPLEMENTED YET: pre-rendered PDF publishing is unscoped (#473 question 3 is unanswered)')
    ap.add_argument('--name', default='MusicForge Book', help='manifest.json "name" field')
    ap.add_argument('--author', default='Eric', help='manifest.json "author" field')
    args = ap.parse_args(argv)

    if args.renders:
        print('FAIL --renders is not implemented yet (pre-rendered PDF publishing is out of scope '
              'for this PR; #473 question 3 is still open)', file=sys.stderr)
        return 1

    folder_id = args.folder_id or os.environ.get('BOOK_DRIVE_FOLDER_ID')
    if not folder_id:
        print('FAIL no --folder-id given and BOOK_DRIVE_FOLDER_ID is not set', file=sys.stderr)
        return 1

    key_file = os.environ.get('GOOGLE_SERVICE_ACCOUNT_KEY_FILE')
    if not key_file:
        print('FAIL set GOOGLE_SERVICE_ACCOUNT_KEY_FILE to a service-account JSON key path', file=sys.stderr)
        return 1
    with open(key_file) as f:
        sa_info = json.load(f)

    token = fetch_access_token(sa_info, default_transport)
    client = DriveClient(token)
    return run_sync(client, args.source, folder_id, args.apply, name=args.name, author=args.author)


if __name__ == '__main__':
    sys.exit(main())
