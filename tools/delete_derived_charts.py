#!/usr/bin/env python3
"""
Delete every document in the retired top-level Firestore collection
`derivedCharts` (retired 2026-12-05: the chords view reads a form file, and
the rule that let clients read the collection is gone).

With no flag it is a dry run: it prints the project id and the number of
documents, and deletes nothing. --apply deletes them in batches of 400 and
prints the count deleted and the count left. --project is required, with no
default, so a run never lands on a project by accident. Only the top-level
collection `derivedCharts` is touched.

Usage:
    python3 tools/delete_derived_charts.py --project jazz-picker            # dry run
    python3 tools/delete_derived_charts.py --project jazz-picker --apply    # delete

Credentials: Application Default Credentials (gcloud auth
application-default login) or GOOGLE_APPLICATION_CREDENTIALS.
"""
import argparse
import sys

COLLECTION = 'derivedCharts'
BATCH_SIZE = 400


def get_db(project):
    import firebase_admin
    from firebase_admin import firestore as firebase_firestore
    if not firebase_admin._apps:
        firebase_admin.initialize_app(options={'projectId': project})
    return firebase_firestore.client()


def count_docs(db):
    return len(list(db.collection(COLLECTION).stream()))


def delete_all(db):
    """Delete in batches of BATCH_SIZE until a page comes back empty. Returns
    the number deleted. Stops if a page repeats a doc already deleted, so a
    commit that silently did nothing cannot loop forever."""
    deleted = 0
    seen = set()
    while True:
        page = list(db.collection(COLLECTION).limit(BATCH_SIZE).stream())
        if not page:
            return deleted
        if any(snap.reference.path in seen for snap in page):
            return deleted
        batch = db.batch()
        for snap in page:
            batch.delete(snap.reference)
            seen.add(snap.reference.path)
        batch.commit()
        deleted += len(page)


def main(argv=None, db=None, out=sys.stdout):
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--project', required=True,
                        help='Firestore project id (required, no default)')
    parser.add_argument('--apply', action='store_true',
                        help='delete the documents (default: dry run)')
    args = parser.parse_args(argv)

    print(f'project: {args.project}', file=out, flush=True)
    if db is None:
        db = get_db(args.project)

    total = count_docs(db)
    print(f'{COLLECTION}: {total} documents', file=out)
    if not args.apply:
        print('DRY RUN: nothing deleted. Re-run with --apply to delete.', file=out)
        return 0

    deleted = delete_all(db)
    left = count_docs(db)
    print(f'APPLIED: deleted {deleted}, left {left}', file=out)
    return 0 if left == 0 else 1


if __name__ == '__main__':
    sys.exit(main())
