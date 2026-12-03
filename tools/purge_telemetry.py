#!/usr/bin/env python3
"""
Purge telemetry docs received before a cutoff (default: now). One-shot
cleanup for pre-camp smoke/CI pollution — the collection only ever holds
beacon events, so purging up to a moment loses nothing durable.

Usage:
    GOOGLE_APPLICATION_CREDENTIALS=~/.secrets/<sa>.json \
    python3 tools/purge_telemetry.py            # dry-run: count + sample
    python3 tools/purge_telemetry.py --apply    # delete them
"""
import argparse
import datetime
import os
import sys

import firebase_admin
from firebase_admin import firestore as firebase_firestore


def get_db(project: str):
    if not firebase_admin._apps:
        firebase_admin.initialize_app(options={'projectId': project})
    return firebase_firestore.client()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--project', default=os.environ.get('GOOGLE_CLOUD_PROJECT', 'jazz-picker'))
    parser.add_argument('--before', help='ISO UTC cutoff (default: now)')
    parser.add_argument('--apply', action='store_true', help='Delete (default: dry-run)')
    args = parser.parse_args()

    if not os.environ.get('GOOGLE_APPLICATION_CREDENTIALS'):
        sys.exit('GOOGLE_APPLICATION_CREDENTIALS must point to a service account JSON.')

    cutoff = (datetime.datetime.fromisoformat(args.before)
              if args.before else datetime.datetime.now(datetime.timezone.utc))
    if cutoff.tzinfo is None:
        cutoff = cutoff.replace(tzinfo=datetime.timezone.utc)

    db = get_db(args.project)
    docs = list(db.collection('telemetry').where('receivedAt', '<', cutoff).stream())
    print(f'{len(docs)} telemetry docs before {cutoff.isoformat()}')
    by_event = {}
    for d in docs:
        by_event[d.to_dict().get('event')] = by_event.get(d.to_dict().get('event'), 0) + 1
    for ev, n in sorted(by_event.items()):
        print(f'  {ev}: {n}')

    if not args.apply:
        print('Dry-run only. Re-run with --apply to delete.')
        return

    batch = db.batch()
    n = 0
    for d in docs:
        batch.delete(d.reference)
        n += 1
        if n % 400 == 0:
            batch.commit()
            batch = db.batch()
    batch.commit()
    print(f'APPLIED: deleted {n} docs')


if __name__ == '__main__':
    main()
