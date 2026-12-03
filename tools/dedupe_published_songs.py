#!/usr/bin/env python3
"""
Dedupe Firestore publishedSongs documents that share a title.

Duplicate-title docs arise when sync_catalog_to_firestore races across the two
gunicorn workers on a hash-changed deploy (#57). This script DISCOVERS every
duplicated title by scanning the collection (an earlier version used a hardcoded
list, which is exactly why new dupes like "Tumbling Tumbleweeds" slipped past it).

This script:
  1. Scans publishedSongs and groups docs by title.
  2. For each duplicated title, picks a canonical doc using a priority rubric:
       (a) availableOptions non-null > null
       (b) syncedFrom == 'catalog.db' > anything else
       (c) coreModified more recent > less recent
       (d) updatedAt more recent > less recent
  3. Prints which doc would be kept and which deleted (dry-run by default).
  4. With --execute, deletes the extras — but ONLY catalog.db-synced docs, so a
     native/songwriter doc that happens to share a title is never removed.

Note: the deployed sync is now self-healing (it prunes dupes on every run), so
this script is a manual fallback / one-off cleanup rather than routine
maintenance. See tools/audit_published_dupes.py for the read-only check.

Usage:
    # Preview (default)
    python3 tools/dedupe_published_songs.py

    # Actually delete the orphans
    python3 tools/dedupe_published_songs.py --execute

Requires:
    - GOOGLE_APPLICATION_CREDENTIALS env var pointing to service account JSON
    - firebase-admin installed
"""

import argparse
import os
import sys
from collections import defaultdict

import firebase_admin
from firebase_admin import firestore as firebase_firestore


def _ts(value):
    """Return a sortable representation for a Firestore timestamp/string/None."""
    if value is None:
        return ''
    # google.api_core.datetime_helpers.DatetimeWithNanoseconds, str, etc.
    return str(value)


def score(doc_dict):
    """Compute a sort key — higher tuples win, get kept."""
    has_options = doc_dict.get('availableOptions') is not None
    is_catalog_synced = doc_dict.get('syncedFrom') == 'catalog.db'
    return (
        1 if has_options else 0,
        1 if is_catalog_synced else 0,
        _ts(doc_dict.get('coreModified')),
        _ts(doc_dict.get('updatedAt')),
    )


def summarize(doc_id, doc_dict):
    opts = doc_dict.get('availableOptions')
    opts_str = 'populated' if opts else 'null'
    return (
        f"  id={doc_id}  "
        f"opts={opts_str}  "
        f"syncedFrom={doc_dict.get('syncedFrom') or '-'}  "
        f"coreModified={doc_dict.get('coreModified') or '-'}  "
        f"updatedAt={doc_dict.get('updatedAt') or '-'}  "
        f"ownerId={doc_dict.get('ownerId') or '-'}"
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        '--execute', action='store_true',
        help='Actually delete the orphan docs. Default is dry-run.',
    )
    args = parser.parse_args()

    if not os.environ.get('GOOGLE_APPLICATION_CREDENTIALS'):
        sys.exit('GOOGLE_APPLICATION_CREDENTIALS must point to a service account JSON.')

    if not firebase_admin._apps:
        firebase_admin.initialize_app()
    db = firebase_firestore.client()

    print(f"Mode: {'EXECUTE' if args.execute else 'DRY RUN'}")

    # Discover dupes: group every doc by title.
    by_title = defaultdict(list)
    for doc in db.collection('publishedSongs').stream():
        by_title[doc.to_dict().get('title')].append((doc.id, doc.to_dict()))
    dupes = {t: v for t, v in by_title.items() if len(v) > 1}
    print(f"Scanned {sum(len(v) for v in by_title.values())} docs; "
          f"{len(dupes)} duplicated titles\n")

    to_delete = []
    skipped_native = []

    for title in sorted(dupes, key=lambda t: t or ''):
        # Sort: highest score first → that one stays. The rest are orphans.
        ranked = sorted(dupes[title], key=lambda pair: score(pair[1]), reverse=True)
        keeper_id, keeper = ranked[0]
        orphans = ranked[1:]

        print(f"\n=== {title}  ({len(ranked)} docs) ===")
        print(f"  KEEP:")
        print(f"  {summarize(keeper_id, keeper)}")
        for oid, odoc in orphans:
            # Safety: only ever delete catalog-synced docs. A native/songwriter
            # doc sharing a title is left alone (and flagged) — never deleted.
            if odoc.get('syncedFrom') != 'catalog.db':
                print(f"  SKIP (native, not deleting):")
                print(f"  {summarize(oid, odoc)}")
                skipped_native.append((title, oid))
                continue
            print(f"  DELETE:")
            print(f"  {summarize(oid, odoc)}")
            to_delete.append((title, oid))

    print()
    print('-' * 60)
    print(f"Duplicated titles:      {len(dupes)}")
    print(f"Orphan deletions:       {len(to_delete)}")
    if skipped_native:
        print(f"Skipped (native docs):  {len(skipped_native)} -> {skipped_native}")

    if not to_delete:
        print('\nNothing to do.')
        return

    if not args.execute:
        print(f"\nDry run only — re-run with --execute to delete {len(to_delete)} orphan(s).")
        return

    print(f"\nExecuting deletes...")
    for title, doc_id in to_delete:
        db.collection('publishedSongs').document(doc_id).delete()
        print(f"  ✗ deleted {doc_id} ({title})")
    print(f"\nDone. Deleted {len(to_delete)} orphan(s).")


if __name__ == '__main__':
    main()
