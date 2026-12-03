#!/usr/bin/env python3
"""Unpublish any published chart by its publishedSongs doc id (#912).

Calls POST /api/v2/admin/unpublish, which only a dashboard uid may call. The
backend removes the Firestore doc, the BarStock PDF and the source in S3 and
the catalog.db row (the same cleanup as the owner's unpublish), and writes an
auditLog row naming the admin, the doc and its owner. Catalog-synced and
derived charts are refused.

Dry run by default: the server is asked with dryRun: true and answers with the
chart's title, owner and format, and nothing changes. --apply removes it.
Unlike set_render_switch.py, the dry run makes a request, so it needs the token
too.

The admin's Firebase ID token comes from the MF_ID_TOKEN environment
variable (it lasts an hour). To get one: open https://musicforge.org signed
in as the admin, DevTools, Network, click any /api/ request, and copy the
Authorization header's value after "Bearer ". The token is never printed.
Read it with `read -s` (paste, then Return) so it never lands in shell history:

    read -s MF_ID_TOKEN; export MF_ID_TOKEN
    python3 tools/admin_unpublish.py --song-id DOC_ID
    python3 tools/admin_unpublish.py --song-id DOC_ID --apply

The generated PDF and the catalog.db row are keyed by title; when another
published chart has the same title they are left alone and the output says so.

--base points at another backend (staging: https://musicforge-staging-api.fly.dev).
"""
import argparse
import json
import os
import sys
import urllib.error
import urllib.request

DEFAULT_BASE = 'https://musicforge.fly.dev'
ROUTE = '/api/v2/admin/unpublish'
TOKEN_ENV = 'MF_ID_TOKEN'
TIMEOUT_S = 30


def _server_message(raw):
    try:
        body = json.loads(raw)
    except ValueError:
        return raw
    return body.get('error', raw) if isinstance(body, dict) else raw


def main(argv=None, *, env=None, opener=None, out=None, err=None) -> int:
    env = os.environ if env is None else env
    opener = opener or urllib.request.urlopen
    out = out or sys.stdout
    err = err or sys.stderr

    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--song-id', required=True, help='the publishedSongs document id to remove')
    ap.add_argument('--apply', action='store_true', help='remove the chart (default: dry run)')
    ap.add_argument('--base', default=DEFAULT_BASE, help=f'backend origin (default {DEFAULT_BASE})')
    args = ap.parse_args(argv)

    url = args.base.rstrip('/') + ROUTE
    token = env.get(TOKEN_ENV) or ''
    if not token:
        print(f'Refused: this needs the admin ID token in {TOKEN_ENV}. '
              f'Set it with `read -s {TOKEN_ENV}; export {TOKEN_ENV}` and run again.', file=err)
        return 2

    body = json.dumps({'songId': args.song_id, 'dryRun': not args.apply})
    print(f'POST {url}', file=out)
    print(f'body: {body}', file=out)
    req = urllib.request.Request(url, data=body.encode(), method='POST', headers={
        'Authorization': f'Bearer {token}', 'Content-Type': 'application/json',
    })
    try:
        with opener(req, timeout=TIMEOUT_S) as resp:
            raw = resp.read().decode()
    except urllib.error.HTTPError as error:
        print(f'{error.code} {_server_message(error.read().decode(errors="replace"))}', file=err)
        return 1
    except urllib.error.URLError as error:
        print(f'Request failed: {error.reason}', file=err)
        return 1

    try:
        result = json.loads(raw)
    except ValueError:
        print(f'Unexpected response: {raw}', file=err)
        return 1
    print(f'title: {result.get("title")}', file=out)
    print(f'owner uid: {result.get("ownerId")}', file=out)
    print(f'format: {result.get("format")}', file=out)
    print(f'title-keyed cleanup (generated PDF, catalog.db): {result.get("titleKeyedCleanup")}', file=out)
    if args.apply:
        # Say only what the route attempted (S3 deletes are best-effort).
        print(f'Removed publishedSongs/{result.get("songId")}; an auditLog row records it.', file=out)
        source = result.get('s3SourceKey')
        if source:
            print(f'Removed the S3 source {source}.', file=out)
        else:
            print('The chart had no stored source.', file=out)
        if result.get('titleKeyedCleanup') == 'ran':
            if result.get('format') == 'barstock':
                print('Removed the generated PDF and the catalog.db row.', file=out)
            else:
                print('Removed the catalog.db row (no generated PDF for this format).', file=out)
        else:
            print(f'Left the generated PDF and the catalog.db row: {result.get("titleKeyedCleanup")}.', file=out)
    else:
        print(f's3 source: {result.get("s3SourceKey")}', file=out)
        print('Dry run: nothing was changed. Add --apply to remove it.', file=out)
    return 0


if __name__ == '__main__':
    sys.exit(main())
