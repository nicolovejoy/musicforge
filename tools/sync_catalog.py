#!/usr/bin/env python3
"""
Sync catalog.db to Firestore: the publishedSongs catalog rows and the
catalogMeta/current doc (providers, chart-options registry, catalog hash).

Dry run by default: it reads Firestore, prints what it would change and writes
nothing. --apply writes, then reads the collection back and exits 1 when the
result is not what the catalog says it should be.

Refuses (exit 2) before any Firestore call when:
  - the --db file is missing, unreadable, or holds fewer than --min-rows songs
    (a truncated download would otherwise delete every synced row);
  - --wrappers has no usable options.json and choices.json (the bundled
    fallback registry would overwrite Eric's in the meta doc);
  - catalog.db has no providers or a provider without an Include version.
Refuses (exit 2) after a read and before any write when, with --apply, the run
would remove more than --max-removed synced charts whose title left catalog.db
(a build that stopped early passes the row floor). A dry run over the cap says
--apply would be refused and still exits 0. --min-rows below 1 or
--max-removed below 0 is a usage error (exit 2).

Exit codes: 0 done (or a clean dry run); 1 another run holds the claim, or the
read-back failed; 2 refused.

Auth: Application Default Credentials for the project (no key file), or the
Firestore emulator when FIRESTORE_EMULATOR_HOST is set.

    python tools/sync_catalog.py --project jazz-picker --db catalog.db --wrappers lilypond-data/Wrappers
    python tools/sync_catalog.py --project jazz-picker --db catalog.db --wrappers lilypond-data/Wrappers --apply
"""
import argparse
import os
import sqlite3
import sys
from collections import Counter
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import db  # noqa: E402
from catalog_sync import (  # noqa: E402
    META_COLLECTION, META_DOC, catalog_db_hash, catalog_meta_content, catalog_registry,
    sync_catalog_to_firestore, write_catalog_meta,
)

SYNCED_FROM = 'catalog.db'


def parse_args(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--project', required=True, help='the Firebase project id (jazz-picker is prod)')
    ap.add_argument('--db', required=True, help='path to catalog.db')
    ap.add_argument('--wrappers', required=True, help='path to the Wrappers directory (options.json, choices.json)')
    ap.add_argument('--apply', action='store_true', help='write to Firestore (default: dry run)')
    ap.add_argument('--min-rows', type=_at_least(1), default=100,
                    help='refuse a catalog.db with fewer songs than this, before any Firestore call '
                         '(guards against an empty or truncated download; default 100, at least 1)')
    ap.add_argument('--max-removed', type=_at_least(0), default=25,
                    help='with --apply, refuse before any write when the run would remove more than this '
                         'many synced charts whose title left catalog.db (guards against a build that '
                         'stopped early; default 25, at least 0)')
    return ap.parse_args(argv)


def _at_least(floor: int):
    def parse(text):
        try:
            value = int(text)
        except ValueError:
            raise argparse.ArgumentTypeError(f'{text!r} is not a whole number')
        if value < floor:
            raise argparse.ArgumentTypeError(f'{value} is below {floor}')
        return value
    return parse


def read_back(client, *, expected_rows: int, min_rows: int, db_hash: str) -> list:
    """One message per failed check; empty when all pass. Reads Firestore only."""
    failures = []
    synced = 0
    public_titles = Counter()
    for snap in client.collection('publishedSongs').stream():
        data = snap.to_dict() or {}
        if data.get('syncedFrom') == SYNCED_FROM:
            synced += 1
        if 'public' in (data.get('audiences') or []):
            public_titles[data.get('title')] += 1
    if synced != expected_rows:
        failures.append(f'{synced} docs have syncedFrom {SYNCED_FROM!r}, catalog.db has {expected_rows} rows')
    if synced < min_rows:
        failures.append(f'{synced} synced docs, fewer than --min-rows {min_rows}')
    dupes = sorted(str(t) for t, n in public_titles.items() if n > 1)
    if dupes:
        failures.append('public titles that appear more than once: ' + ', '.join(dupes))
    snap = client.collection(META_COLLECTION).document(META_DOC).get()
    stored = (snap.to_dict() if snap.exists else None) or {}
    if stored.get('catalogDbHash') != db_hash:
        failures.append(f'{META_COLLECTION}/{META_DOC} catalogDbHash is {stored.get("catalogDbHash")!r}, '
                        f'expected {db_hash!r}')
    return failures


def run(client, *, project: str, db_path: Path, wrappers_dir: Path, apply: bool = False,
        min_rows: int = 100, max_removed: int = 25, out=sys.stdout) -> int:
    """Pre-check, sync rows, write the meta doc, read back after --apply. Returns the exit code."""
    def say(message):
        print(message, file=out)

    if min_rows < 1 or max_removed < 0:
        say(f'refused: --min-rows must be at least 1 and --max-removed at least 0 '
            f'(got {min_rows} and {max_removed})')
        return 2
    db_path = Path(db_path)
    if not db_path.exists():
        say(f'refused: {db_path} not found')
        return 2
    db_hash = catalog_db_hash(db_path)
    say(f"{'APPLY' if apply else 'DRY-RUN'}: {project}  {db_path.name} {db_hash}")

    try:
        row_count = db.init_db(db_path)
        providers = db.get_providers()
        built_at = db.get_metadata().get('built_at')
    except (sqlite3.Error, ValueError) as e:
        say(f'refused: {db_path.name} is not a readable catalog ({type(e).__name__}: {e})')
        return 2
    if row_count < min_rows:
        say(f'refused: catalog.db holds {row_count} rows, fewer than --min-rows {min_rows}')
        return 2
    registry, fallback_reason = catalog_registry(wrappers_dir)
    if fallback_reason:
        say(f'refused: no usable options.json and choices.json in {wrappers_dir} ({fallback_reason})')
        return 2
    try:
        catalog_meta_content(providers, registry, db_hash, built_at)
    except ValueError as e:
        say(f'refused: {e}')
        return 2

    if apply:
        # The removal cap: a catalog.db that passes the row floor can still be
        # short (a build that stopped early), and the sync deletes every synced
        # doc whose title is missing. Count first, write nothing, refuse over the
        # cap. A run the hash marker skips has nothing to cap.
        preview = sync_catalog_to_firestore(client, db_path, db, dry_run=True)
        if not preview.skipped and preview.removed > max_removed:
            say(f'refused: this run would remove {preview.removed} synced charts, more than '
                f'--max-removed {max_removed}. Check catalog.db; raise --max-removed only if '
                f'the removal is intended.')
            return 2

    result = sync_catalog_to_firestore(client, db_path, db, dry_run=not apply)
    if result.skipped:
        if apply:
            marker = client.collection('_metadata').document('catalogSync').get()
            if ((marker.to_dict() if marker.exists else None) or {}).get('catalogDbHash') != db_hash:
                say('rows: claimed by another run and not finished; re-run in ten minutes')
                return 1
        say('rows: already synced for this catalog.db, nothing to write')
    elif apply:
        say(f'rows: {result.created} created, {result.updated} updated, {result.unchanged} unchanged, '
            f'{result.pruned} duplicates pruned, {result.removed} removed')
    else:
        say(f'rows: {result.created} to create, {result.updated} to update, {result.unchanged} unchanged, '
            f'{result.pruned} duplicates to prune, {result.removed} to remove')
        if result.removed > max_removed:
            say(f'--apply would be refused: {result.removed} synced charts to remove, '
                f'more than --max-removed {max_removed}')

    changed = write_catalog_meta(client, providers, registry, db_hash, built_at, dry_run=not apply)
    if not changed:
        say(f'meta: {META_COLLECTION}/{META_DOC} up to date')
    else:
        say(f'meta: {META_COLLECTION}/{META_DOC} ' + ('written' if apply else 'would be written'))

    if not apply:
        say('  (re-run with --apply to write)')
        return 0

    failures = read_back(client, expected_rows=row_count, min_rows=min_rows, db_hash=db_hash)
    if not failures:
        say(f'read-back passed: {row_count} synced rows, no duplicate public titles, meta hash matches')
        return 0
    for message in failures:
        say(f'read-back FAILED: {message}')
    return 1


# --- firebase wiring (exercised only by the emulator test, Task 8)

def get_client(project: str):
    if os.environ.get('FIRESTORE_EMULATOR_HOST'):
        from google.auth.credentials import AnonymousCredentials
        from google.cloud import firestore
        return firestore.Client(project=project, credentials=AnonymousCredentials())
    import firebase_admin
    from firebase_admin import firestore
    firebase_admin.initialize_app(options={'projectId': project})
    return firestore.client()


def main(argv=None):
    args = parse_args(argv)
    emulator = os.environ.get('FIRESTORE_EMULATOR_HOST')
    print(f'target: emulator at {emulator}' if emulator else f'target: live project {args.project}')
    client = get_client(args.project)
    sys.exit(run(client, project=args.project, db_path=Path(args.db), wrappers_dir=Path(args.wrappers),
                 apply=args.apply, min_rows=args.min_rows, max_removed=args.max_removed))


if __name__ == '__main__':
    main()
