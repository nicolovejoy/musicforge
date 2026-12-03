#!/usr/bin/env python3
"""
Backfill `firstPublishedAt` on publishedSongs docs the catalog sync does not own (#902).

#882 added `firstPublishedAt` (Browse -> Sort -> Recently added). The catalog
sync stamps every LilyPond row from the Core's first git commit, and a
SongForge or BarStock publish stamps a doc it creates. A doc that already
existed and was not written by the sync (BarStock, custom, ingested) has no
stamp until it is republished, so it sorts last. This one-off tool stamps them.

For each publishedSongs doc with no `firstPublishedAt` and a falsy `syncedFrom`
the stamp is the earliest of:
    the createdAt of its draft (songwriterDrafts/{draftId}), when it resolves
    coreModified   (a publish writes it; a republish moves it later)
    updatedAt      (any write moves it later)
A draft is created before its first publish, so when it resolves it is
normally the earliest; coreModified and updatedAt move later on a republish,
so they are upper bounds. Taking the earliest also covers a draft opened after
the doc was first published (it never stamps later than a known publish). A
doc deleted between the read and the write is reported GONE and skipped; a
publish that lands in that window may have its stamp replaced by an earlier
one, which is harmless for a sort key. A doc with none of them is reported
SKIP-no-date and left alone: the run time would sort it as the newest chart.

Only `firstPublishedAt` is written (one update per doc). Catalog-synced docs
are skipped: the sync owns their stamp. Repeatable: a stamped doc is skipped.
Dry-run by default; --apply writes. One line per candidate doc, then a summary.

Auth: a service-account JSON for the project in GOOGLE_APPLICATION_CREDENTIALS
(or --credentials). --project is required: jazz-picker (prod) or
musicforge-staging.

    python3 tools/backfill_first_published.py --project jazz-picker
    python3 tools/backfill_first_published.py --project jazz-picker --apply
"""
import argparse
import os
import sys
from collections import namedtuple
from datetime import datetime, timezone
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from utc_stamp import iso_utc_ms, parse_iso_utc  # noqa: E402

COLLECTION = 'publishedSongs'
DRAFTS = 'songwriterDrafts'
FIELD = 'firstPublishedAt'

STAMP, SKIP_NO_DATE = 'STAMP', 'SKIP-no-date'

Row = namedtuple('Row', 'doc_id title action stamp source')


def as_utc(value):
    """A Firestore timestamp (a datetime), or an ISO string, as an aware UTC
    datetime; None for anything else. A naive datetime is read as UTC."""
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    return parse_iso_utc(value)


def derive_stamp(doc, draft=None):
    """Pure: (stamp, source) for a doc with no firstPublishedAt, or (None, None).

    The earliest of the draft's createdAt, the doc's coreModified and its
    updatedAt; `source` names the field it came from."""
    candidates = []
    if draft:
        candidates.append((as_utc(draft.get('createdAt')), 'draft createdAt'))
    candidates.append((as_utc(doc.get('coreModified')), 'coreModified'))
    candidates.append((as_utc(doc.get('updatedAt')), 'updatedAt'))
    known = [(when, source) for when, source in candidates if when is not None]
    if not known:
        return None, None
    when, source = min(known, key=lambda c: c[0])
    return iso_utc_ms(when), source


def _draft(db, draft_id):
    if not isinstance(draft_id, str) or not draft_id:
        return None
    snap = db.collection(DRAFTS).document(draft_id).get()
    return snap.to_dict() if snap.exists else None


def plan(db):
    """(rows, counts). rows: one Row per unstamped, non-synced doc, sorted by id."""
    rows = []
    counts = {'stamped': 0, 'synced': 0}
    for snap in db.collection(COLLECTION).stream():
        data = snap.to_dict() or {}
        if data.get('syncedFrom'):
            counts['synced'] += 1
            continue
        if data.get(FIELD):
            counts['stamped'] += 1
            continue
        stamp, source = derive_stamp(data, _draft(db, data.get('draftId')))
        action = STAMP if stamp else SKIP_NO_DATE
        rows.append(Row(snap.id, data.get('title'), action, stamp, source))
    rows.sort(key=lambda r: r.doc_id)
    return rows, counts


def run(db, *, apply=False, out=sys.stdout):
    """Plan, print one line per candidate doc, write when apply. Returns the rows."""
    rows, counts = plan(db)
    width = max([len(r.doc_id) for r in rows] + [len('id')])
    for r in rows:
        if r.action == STAMP:
            print(f'{r.action:<12}  {r.doc_id:<{width}}  {r.stamp}  from {r.source:<15}  {r.title}', file=out)
        else:
            print(f'{r.action:<12}  {r.doc_id:<{width}}  {"-":<24}  {"":<20}  {r.title}', file=out)

    to_stamp = [r for r in rows if r.action == STAMP]
    no_date = len(rows) - len(to_stamp)
    gone = 0
    if apply:
        from google.api_core.exceptions import NotFound
        for r in to_stamp:
            try:
                db.collection(COLLECTION).document(r.doc_id).update({FIELD: r.stamp})
            except NotFound:  # deleted since the read; nothing to stamp
                gone += 1
                print(f'GONE          {r.doc_id}: deleted before the write, skipped', file=out)
    verb = 'stamped' if apply else 'to stamp'
    mode = 'APPLY' if apply else 'DRY-RUN'
    gone_note = f', {gone} gone' if gone else ''
    print(f"\n{mode}: {len(to_stamp) - gone} docs {verb}, {counts['stamped']} already stamped, "
          f"{counts['synced']} catalog-synced, {no_date} with no date{gone_note}", file=out)
    if not apply and to_stamp:
        print('  (re-run with --apply to write)', file=out)
    return rows


# --- firebase wiring (not exercised by tests)

def get_db(project, credentials_path):
    import firebase_admin
    from firebase_admin import credentials, firestore
    app = firebase_admin.initialize_app(credentials.Certificate(credentials_path), {'projectId': project})
    return firestore.client(app=app)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--project', required=True, help='jazz-picker (prod) or musicforge-staging')
    ap.add_argument('--credentials', default=os.environ.get('GOOGLE_APPLICATION_CREDENTIALS'),
                    help='service-account JSON for the project (default $GOOGLE_APPLICATION_CREDENTIALS)')
    ap.add_argument('--apply', action='store_true', help='write the stamps (default: dry-run)')
    args = ap.parse_args()
    if not args.credentials:
        sys.exit('Set GOOGLE_APPLICATION_CREDENTIALS (or --credentials) to a service-account JSON path.')

    db = get_db(args.project, args.credentials)
    print(f"{'APPLY' if args.apply else 'DRY-RUN'}: {args.project}/{COLLECTION}.{FIELD}\n")
    run(db, apply=args.apply)


if __name__ == '__main__':
    main()
