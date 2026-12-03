#!/usr/bin/env python3
"""Read-only digest of the Firestore `clientErrors` collection (#289).

Web clients POST uncaught errors to /api/client-errors, which writes them to
`clientErrors` via the Admin SDK (firestore.rules deliberately has no match for
the collection). This is the reader half: group the last N days by normalized
message and show count, first/last seen, distinct users affected, and one
sample stack per group.

Usage (same admin-key pattern as tools/audit_orphaned_params.py):

    GOOGLE_APPLICATION_CREDENTIALS=~/.secrets/jazz-picker-firebase-adminsdk-*.json \
        python tools/client_errors_report.py --days 7

Read-only: performs no writes of any kind.
"""

import argparse
import os
import re
import sys
from datetime import datetime, timedelta, timezone

import firebase_admin
from firebase_admin import firestore as firebase_firestore


# Volatile fragments that would split one root cause into many groups.
_NORMALIZERS = [
    (re.compile(r'https?://\S+'), '<url>'),
    (re.compile(r'\b[0-9a-fA-F]{8,}\b'), '<hex>'),
    (re.compile(r'\b\d+\b'), '<n>'),
]


def normalize_message(message):
    """Collapse URLs, hex ids, and numbers so identical failures group."""
    out = message.strip()
    for pattern, repl in _NORMALIZERS:
        out = pattern.sub(repl, out)
    return out


def group_errors(docs):
    """Group decoded error dicts by normalized message. Pure; returns a list
    sorted by descending count. Each doc needs message; receivedAt/uid/stack/
    source/url optional."""
    groups = {}
    for doc in docs:
        message = doc.get('message')
        if not isinstance(message, str):
            continue
        key = normalize_message(message)
        g = groups.setdefault(key, {
            'normalized': key,
            'sample_message': message,
            'count': 0,
            'uids': set(),
            'sources': set(),
            'first_seen': None,
            'last_seen': None,
            'sample_stack': None,
        })
        g['count'] += 1
        uid = doc.get('uid') or doc.get('claimedUid')
        if uid:
            g['uids'].add(uid)
        if doc.get('source'):
            g['sources'].add(doc['source'])
        ts = doc.get('receivedAt')
        if ts is not None:
            if g['first_seen'] is None or ts < g['first_seen']:
                g['first_seen'] = ts
            if g['last_seen'] is None or ts > g['last_seen']:
                g['last_seen'] = ts
        if g['sample_stack'] is None and doc.get('stack'):
            g['sample_stack'] = doc['stack']
    return sorted(groups.values(), key=lambda g: -g['count'])


def fmt_ts(ts):
    if ts is None:
        return '(unknown)'
    return ts.astimezone(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')


def print_report(groups, days, total):
    print(f'clientErrors — last {days} day(s): {total} report(s), {len(groups)} distinct error(s)\n')
    if not groups:
        print('No client errors. Good.')
        return
    for g in groups:
        uids = sorted(g['uids'])
        print('=' * 78)
        print(f"{g['count']}x  {g['sample_message'][:200]}")
        print(f"    sources: {', '.join(sorted(g['sources'])) or '(none)'}")
        print(f"    first seen: {fmt_ts(g['first_seen'])}   last seen: {fmt_ts(g['last_seen'])}")
        print(f"    users affected: {len(uids)}"
              + (f" ({', '.join(uids[:5])}{'…' if len(uids) > 5 else ''})" if uids else ' (all anonymous)'))
        if g['sample_stack']:
            lines = g['sample_stack'].splitlines()[:8]
            print('    sample stack:')
            for line in lines:
                print(f'        {line[:120]}')
    print('=' * 78)


def main():
    parser = argparse.ArgumentParser(description='Digest of Firestore clientErrors (read-only).')
    parser.add_argument('--days', type=int, default=7, help='Look-back window (default 7)')
    args = parser.parse_args()

    if not os.environ.get('GOOGLE_APPLICATION_CREDENTIALS'):
        sys.exit('GOOGLE_APPLICATION_CREDENTIALS required.')
    project = os.environ.get('GOOGLE_CLOUD_PROJECT', 'jazz-picker')
    if not firebase_admin._apps:
        firebase_admin.initialize_app(options={'projectId': project})
    db = firebase_firestore.client()

    cutoff = datetime.now(timezone.utc) - timedelta(days=args.days)
    docs = [
        snap.to_dict()
        for snap in db.collection('clientErrors').where('receivedAt', '>=', cutoff).stream()
    ]
    print_report(group_errors(docs), args.days, len(docs))


if __name__ == '__main__':
    main()
