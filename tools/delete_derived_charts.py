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

The project printed is the one the Firestore client is connected to: the tool
refuses an empty --project, builds its own named app for the project asked
for (never a default app), and stops before any read if the client reports
another project. If FIRESTORE_EMULATOR_HOST is set, a line says so: the run
then talks to the emulator, not the project.

It sees only documents directly in `derivedCharts`: a subcollection under one
of them would survive as orphans (none are expected, since the materializer
only ever set documents).

Usage:
    python3 tools/delete_derived_charts.py --project jazz-picker            # dry run
    python3 tools/delete_derived_charts.py --project jazz-picker --apply    # delete

Credentials: Application Default Credentials (gcloud auth
application-default login) or GOOGLE_APPLICATION_CREDENTIALS.
"""
import argparse
import os
import sys

COLLECTION = 'derivedCharts'
BATCH_SIZE = 400


def check_project(db, project):
    """Raise unless the client is connected to exactly `project`."""
    connected = getattr(db, 'project', None)
    if connected != project:
        raise RuntimeError(
            f'client is connected to project {connected!r}, not {project!r}; nothing read')


def get_db(project):
    """A Firestore client for `project`, from an app of its own name, so a
    default app (or one for another project) is never reused."""
    import firebase_admin
    from firebase_admin import firestore as firebase_firestore
    name = f'delete-derived-charts:{project}'
    try:
        app = firebase_admin.get_app(name)
    except ValueError:
        app = firebase_admin.initialize_app(options={'projectId': project}, name=name)
    db = firebase_firestore.client(app)
    check_project(db, project)
    return db


class DeleteFailed(Exception):
    """A batch commit raised; `deleted` docs were committed before it."""
    def __init__(self, deleted, cause):
        super().__init__(f'{cause!r}')
        self.deleted = deleted
        self.cause = cause


def count_docs(db):
    return len(list(db.collection(COLLECTION).stream()))


def delete_all(db):
    """Delete in batches of BATCH_SIZE until a page comes back empty. Returns
    the number committed. Raises DeleteFailed if a commit raises. Stops if a page repeats a doc already deleted, so a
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
        try:
            batch.commit()
        except Exception as e:
            raise DeleteFailed(deleted, e) from e
        deleted += len(page)


def main(argv=None, db=None, out=sys.stdout):
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--project', required=True,
                        help='Firestore project id (required, no default)')
    parser.add_argument('--apply', action='store_true',
                        help='delete the documents (default: dry run)')
    args = parser.parse_args(argv)
    project = args.project
    if not project.strip():
        parser.error('--project must name a project, not an empty string')

    if db is None:
        db = get_db(project)
    check_project(db, project)

    print(f'project: {db.project}', file=out, flush=True)
    emulator = os.environ.get('FIRESTORE_EMULATOR_HOST')
    if emulator:
        print(f'emulator: FIRESTORE_EMULATOR_HOST={emulator} '
              '(this run talks to the emulator, not the project)', file=out, flush=True)

    total = count_docs(db)
    print(f'{COLLECTION}: {total} documents', file=out)
    if not args.apply:
        print('DRY RUN: nothing deleted. Re-run with --apply to delete.', file=out)
        return 0

    try:
        delete_all(db)
    except DeleteFailed as e:
        print(f'FAILED: a batch commit raised {e.cause!r}', file=out)
        print(f'deleted {e.deleted} before the failure', file=out)
        return 1
    left = count_docs(db)
    if left != 0:
        print(f'INCOMPLETE: deleted {total - left}, left {left}', file=out)
        return 1
    print(f'APPLIED: deleted {total}, left 0', file=out)
    return 0


if __name__ == '__main__':
    sys.exit(main())
