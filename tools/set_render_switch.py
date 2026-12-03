#!/usr/bin/env python3
"""Turn render on device on or off for one user (Task 2.8).

Calls POST /api/v2/admin/render-on-device, which only a dashboard uid may
call; the backend writes renderFlags/<uid> and an auditLog row. The client
reads that doc and switches over live. Dry run by default: prints the request
and makes no network call. --apply sends it.

The admin's Firebase ID token comes from the MF_ID_TOKEN environment
variable (it lasts an hour). To get one: open https://musicforge.org signed
in as the admin, DevTools, Network, click any /api/ request, and copy the
Authorization header's value after "Bearer ". The token is never printed.
Read it with `read -s` (paste, then Return) so it never lands in shell history:

    python3 tools/set_render_switch.py --uid UID --on
    read -s MF_ID_TOKEN; export MF_ID_TOKEN
    python3 tools/set_render_switch.py --uid UID --on --apply

An unknown uid is refused with 404 before anything is written.

--base points at another backend (staging: https://musicforge-staging-api.fly.dev).
"""
import argparse
import json
import os
import sys
import urllib.error
import urllib.request

DEFAULT_BASE = 'https://musicforge.fly.dev'
ROUTE = '/api/v2/admin/render-on-device'
TOKEN_ENV = 'MF_ID_TOKEN'
TIMEOUT_S = 30


def main(argv=None, *, env=None, opener=None, out=None) -> int:
    env = os.environ if env is None else env
    opener = opener or urllib.request.urlopen
    out = out or sys.stdout

    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--uid', required=True, help='the Firebase uid to switch')
    which = ap.add_mutually_exclusive_group(required=True)
    which.add_argument('--on', dest='on', action='store_true', help='engrave on this device')
    which.add_argument('--off', dest='on', action='store_false', help='back to the server render')
    ap.add_argument('--apply', action='store_true', help='send the request (default: dry run)')
    ap.add_argument('--base', default=DEFAULT_BASE, help=f'backend origin (default {DEFAULT_BASE})')
    args = ap.parse_args(argv)

    url = args.base.rstrip('/') + ROUTE
    body = json.dumps({'uid': args.uid, 'on': args.on})
    token = env.get(TOKEN_ENV) or ''
    print(f'POST {url}', file=out)
    print(f'body: {body}', file=out)
    print(f'token: {TOKEN_ENV} ({"set" if token else "not set"})', file=out)

    if not args.apply:
        print('Dry run: nothing sent. Add --apply to send it.', file=out)
        return 0
    if not token:
        print(f'Refused: --apply needs the admin ID token in {TOKEN_ENV}.', file=out)
        return 2

    req = urllib.request.Request(url, data=body.encode(), method='POST', headers={
        'Authorization': f'Bearer {token}', 'Content-Type': 'application/json',
    })
    try:
        with opener(req, timeout=TIMEOUT_S) as resp:
            print(f'{resp.status} {resp.read().decode()}', file=out)
        return 0
    except urllib.error.HTTPError as error:
        print(f'{error.code} {error.read().decode(errors="replace")}', file=out)
        return 1
    except urllib.error.URLError as error:
        print(f'Request failed: {error.reason}', file=out)
        return 1


if __name__ == '__main__':
    sys.exit(main())
