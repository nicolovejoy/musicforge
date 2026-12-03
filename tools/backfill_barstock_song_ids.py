#!/usr/bin/env python3
"""
Give each BarStock song published before #965 its permanent `songID`, then
write s3://musicforge-pdfs/song-corpus-barstock.json.

split-recording names takes from the song corpus and stores the songID on each
take, so the id must never change. A BarStock publish now mints one (ISO 8601
UTC microseconds, Eric's Core stamp form) and keeps it through overwrite and
rename; the docs published before that have none, and a doc with no songID is
left out of the corpus. This tool mints one per such doc, one update each.
Repeatable: a doc that has one is never touched. Non-BarStock docs are never
read past the format filter.

Dry run by default; --apply writes the ids and, for jazz-picker only, the corpus file (S3 with
the default AWS credentials; a failed S3 write is printed and the next BarStock
publish writes the file anyway).

Auth: a service-account JSON for the project in GOOGLE_APPLICATION_CREDENTIALS
(or --credentials); with neither, Application Default Credentials, which read
prod but cannot write it. --project is required: jazz-picker (prod) or
musicforge-staging.

    python3 tools/backfill_barstock_song_ids.py --project jazz-picker
    python3 tools/backfill_barstock_song_ids.py --project jazz-picker --apply
"""
import argparse
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from barstock_corpus import mint_song_id, write_barstock_corpus  # noqa: E402

COLLECTION = 'publishedSongs'
PROD_PROJECT = 'jazz-picker'


def corpus_bucket_for(project):
    """Only prod writes the corpus: staging shares musicforge-pdfs with prod,
    and a staging songID in split-recording's file would never resolve."""
    return 'musicforge-pdfs' if project == PROD_PROJECT else None


def backfill(db, *, apply, now=lambda: datetime.now(timezone.utc), out=sys.stdout):
    """[(title, songID)] for each BarStock doc that lacked a songID, in title
    order; writes each with update() only when apply."""
    todo = []
    for snap in db.collection(COLLECTION).where('format', '==', 'barstock').stream():
        data = snap.to_dict() or {}
        if not data.get('songID'):
            todo.append((data.get('title') or '', snap.id))
    todo.sort(key=lambda t: t[0].lower())

    pairs = []
    for title, doc_id in todo:
        song_id = mint_song_id(now())
        if apply:
            db.collection(COLLECTION).document(doc_id).update({'songID': song_id})
        print(f"{title} -> {song_id}{'' if apply else ' (dry run)'}", file=out)
        pairs.append((title, song_id))

    if apply:
        print(f"\nAPPLY: {len(pairs)} songIDs written.", file=out)
    else:
        print(f"\n{len(pairs)} docs need a songID.", file=out)
        print('Dry run: nothing written. Pass --apply to write.', file=out)
    return pairs


# --- wiring (not exercised by tests)

def get_db(project, credentials_path):
    import firebase_admin
    from firebase_admin import credentials, firestore
    cred = credentials.Certificate(credentials_path) if credentials_path \
        else credentials.ApplicationDefault()
    app = firebase_admin.initialize_app(cred, {'projectId': project})
    return firestore.client(app=app)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--project', required=True, help='jazz-picker (prod) or musicforge-staging')
    ap.add_argument('--credentials', default=os.environ.get('GOOGLE_APPLICATION_CREDENTIALS') or None,
                    help='service-account JSON (default $GOOGLE_APPLICATION_CREDENTIALS, else ADC)')
    ap.add_argument('--apply', action='store_true', help='write the ids and the corpus (default: dry run)')
    args = ap.parse_args()

    db = get_db(args.project, args.credentials)
    print(f"{'APPLY' if args.apply else 'DRY RUN'}: {args.project}/{COLLECTION} BarStock songID\n")
    backfill(db, apply=args.apply)
    bucket = corpus_bucket_for(args.project)
    if args.apply and not bucket:
        print(f"Corpus file not written: only {PROD_PROJECT} writes it.")
    elif args.apply:
        from outbound_timeouts import make_s3_client
        count = write_barstock_corpus(db, make_s3_client(), bucket)
        if count is not None:
            print(f"Wrote s3://{bucket}/song-corpus-barstock.json with {count} songs.")


if __name__ == '__main__':
    main()
