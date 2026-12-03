#!/usr/bin/env python3
"""Repair ingested publishedSongs rows that carry syncedFrom.

syncedFrom='chord-docx-ingest' catalog-locks the row in app.py (edit :2686,
unpublish :2599, overwrite :2472) -- the opposite of #304's Eric-edits
decision. Replaces it with ingestSource='chord-docx'. Only touches docs
whose syncedFrom is exactly 'chord-docx-ingest'; catalog.db rows (real
syncedFrom values, e.g. 'catalog.db') are untouched by construction.

Selector is the field value itself -- no tag filter is needed. pilotBatch is
printed per row for the human, not used to select.

Dry-run by default; --apply writes (field delete + set, per doc).

Usage:
    python3 tools/repair_ingest_provenance.py            # dry-run
    python3 tools/repair_ingest_provenance.py --apply     # write

Requires:
    GOOGLE_APPLICATION_CREDENTIALS, GOOGLE_CLOUD_PROJECT=jazz-picker
"""

import argparse
import os
import sys

INGEST_SYNCED_FROM = "chord-docx-ingest"


def plan_repair(doc):
    """Pure: field-level patch for one publishedSongs doc, or None for no-op.

    Only fires when syncedFrom is exactly 'chord-docx-ingest' -- a real
    catalog.db-synced row (or an already-repaired ingestSource row) is
    returned untouched (None). The patch's None value for 'syncedFrom' means
    DELETE_FIELD at apply time, not "set to null".
    """
    if doc.get("syncedFrom") != INGEST_SYNCED_FROM:
        return None
    return {"syncedFrom": None, "ingestSource": "chord-docx"}


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    parser.add_argument('--apply', action='store_true',
                        help='write the repairs (default: dry-run)')
    args = parser.parse_args()

    import firebase_admin
    from firebase_admin import firestore as firebase_firestore
    from google.cloud.firestore_v1 import DELETE_FIELD

    if not os.environ.get('GOOGLE_APPLICATION_CREDENTIALS'):
        sys.exit('GOOGLE_APPLICATION_CREDENTIALS required.')
    project = os.environ.get('GOOGLE_CLOUD_PROJECT', 'jazz-picker')
    if not firebase_admin._apps:
        firebase_admin.initialize_app(options={'projectId': project})
    db = firebase_firestore.client()

    query = db.collection('publishedSongs').where(
        'syncedFrom', '==', INGEST_SYNCED_FROM)
    docs = list(query.stream())

    print(f'found {len(docs)} publishedSongs doc(s) with '
          f'syncedFrom={INGEST_SYNCED_FROM!r}\n')

    planned = skipped = written = 0
    for snap in docs:
        data = snap.to_dict() or {}
        patch = plan_repair(data)
        title = data.get('title')
        batch = data.get('pilotBatch')
        if patch is None:
            skipped += 1
            print(f'  {snap.id} {title!r} pilotBatch={batch!r}: SKIP (no-op)')
            continue

        # Both the preview and the write are derived from the SAME patch dict,
        # so a change to plan_repair (a third field, a different value) cannot
        # show up in one and not the other. None means DELETE_FIELD.
        planned += 1
        preview = ', '.join(
            f'{k} -> DELETE' if v is None else f'{k} -> {v!r}'
            for k, v in patch.items()
        )
        print(f'  {snap.id} {title!r} pilotBatch={batch!r}: {preview}')

        if args.apply:
            snap.reference.update({
                k: DELETE_FIELD if v is None else v
                for k, v in patch.items()
            })
            written += 1

    mode = 'APPLY' if args.apply else 'DRY-RUN'
    print(f'\n[{mode}] {len(docs)} scanned, {planned} planned, '
          f'{skipped} skipped, {written} written')


if __name__ == '__main__':
    main()
