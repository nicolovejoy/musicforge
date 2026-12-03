#!/usr/bin/env python3
"""
Audit the Firestore publishedSongs collection for duplicate titles.

Unlike dedupe_published_songs.py (which works off a hardcoded title list from a
specific historical rebuild), this DISCOVERS every title that currently has more
than one document — so it catches new dupes like "Tumbling Tumbleweeds" (#57)
without anyone updating a list.

Read-only. Exits non-zero when any dupes are found, so it can run as a post-sync
assertion in CI or after sync_catalog_to_firestore.

Usage:
    GOOGLE_APPLICATION_CREDENTIALS=$HOME/.secrets/<sa>.json \
        ./venv/bin/python tools/audit_published_dupes.py

Requires:
    - GOOGLE_APPLICATION_CREDENTIALS pointing to a service account JSON
    - firebase-admin installed
"""

import os
import sys
from collections import defaultdict

import firebase_admin
from firebase_admin import firestore as firebase_firestore


def _fields(doc_id, d):
    opts = d.get('availableOptions')
    return (
        f"    id={doc_id}  "
        f"format={d.get('format') or '-'}  "
        f"opts={'populated' if opts else 'null'}  "
        f"syncedFrom={d.get('syncedFrom') or '-'}  "
        f"ownerId={d.get('ownerId') or '-'}  "
        f"defaultKey={d.get('defaultKey') or '-'}  "
        f"updatedAt={d.get('updatedAt') or '-'}"
    )


def main():
    if not os.environ.get('GOOGLE_APPLICATION_CREDENTIALS'):
        sys.exit('GOOGLE_APPLICATION_CREDENTIALS must point to a service account JSON.')

    if not firebase_admin._apps:
        firebase_admin.initialize_app()
    db = firebase_firestore.client()

    by_title = defaultdict(list)
    total = 0
    for doc in db.collection('publishedSongs').stream():
        total += 1
        d = doc.to_dict() or {}
        by_title[d.get('title')].append((doc.id, d))

    dupes = {t: docs for t, docs in by_title.items() if len(docs) > 1}

    print(f"Scanned {total} publishedSongs docs across {len(by_title)} distinct titles.\n")

    if not dupes:
        print("No duplicate titles found. ✓")
        return 0

    print(f"DUPLICATE TITLES: {len(dupes)}\n")
    for title in sorted(dupes, key=lambda t: (t or '')):
        docs = dupes[title]
        print(f"  {title!r}  ({len(docs)} docs)")
        for doc_id, d in docs:
            print(_fields(doc_id, d))
        print()

    return 1


if __name__ == '__main__':
    sys.exit(main())
