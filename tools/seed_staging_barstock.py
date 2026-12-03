#!/usr/bin/env python3
"""
Seed the staging `publishedSongs` collection with BarStock charts (#671).

Staging (Firebase project `musicforge-staging`) is filled by the backend's
catalog sync, which only knows LilyPond songs, so it holds zero `barstock`
docs and BarStock viewer PRs cannot be smoked on https://preview.musicforge.org.
This tool copies every `format == 'barstock'` document from the prod
`publishedSongs` collection (project `jazz-picker`, READ-ONLY) into staging,
preserving document ids and fields. Dry-run by default; --apply writes.
Repeatable: a doc already present in staging is SKIPped unless --overwrite.

    --fixtures      publish a small built-in fixture set instead of reading
                    prod (the three charts from frontend/e2e/barstock-paged-
                    viewer.spec.ts), so staging can be seeded with no prod access
    --limit N       copy at most N barstock docs (sorted by id, so repeatable)
    --song-id ID    copy only this doc id (repeatable)
    --overwrite     replace docs already present in staging
    --apply         perform the writes (default: print the plan only)

Auth: one service-account JSON per project. GOOGLE_APPLICATION_CREDENTIALS is
the default for both; override either side with --source-credentials /
--target-credentials. The two projects are opened as two named firebase-admin
apps in one process.

Fields rewritten on the way in (prod-only pointers, see docs/architecture.md
and format_registry.py; BarStock charts are self-contained because the web
viewer renders `chartContent` from the catalog response):
    ownerId      -> None   prod Firebase uid; staging accounts are separate
                           users, so the uid would dangle (read-only either way)
    s3SourceKey  -> None   object key in the prod custom-sources bucket; staging
                           uses a separate bucket (fly.staging.toml)
    draftId      -> None   id of a prod `drafts` doc that does not exist in staging
    firstPublishedAt       kept when prod has one; else the earlier of the
                           doc's coreModified and updatedAt (#902; the same
                           rule as tools/backfill_first_published.py, minus the
                           prod draft read). Fixtures take the run time.
Everything else (title, format, defaultKey, chartContent, composer, tempo*,
timeSignature, audiences, coreFiles, coreModified, updatedAt, songID, ...) is
copied verbatim. A doc whose title already exists in staging under a different
id is SKIP-title (song identity = title string). A doc with an empty
chartContent is SKIP-no-content: the frontend treats empty chart_content as a
non-barstock ghost (frontend/src/types/catalog.ts) and with s3SourceKey nulled
there is no fallback.

Seeded docs appear on https://preview.musicforge.org at once: /api/v2/catalog
streams publishedSongs from Firestore on every request and the catalog sync
never reads barstock docs, so no redeploy is needed for them. Refreshing the
stale staging backend (`fly deploy -c fly.staging.toml`) is a separate step.

    GOOGLE_APPLICATION_CREDENTIALS=~/.secrets/<sa>.json python3 tools/seed_staging_barstock.py
    ... --apply
    ... --fixtures --apply
"""
import argparse
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

for _p in (Path(__file__).resolve().parent.parent, Path(__file__).resolve().parent):
    if str(_p) not in sys.path:
        sys.path.insert(0, str(_p))

from backfill_first_published import derive_stamp  # noqa: E402
from utc_stamp import iso_utc_ms  # noqa: E402

SOURCE_PROJECT = 'jazz-picker'
TARGET_PROJECT = 'musicforge-staging'
COLLECTION = 'publishedSongs'
FORMAT = 'barstock'

# Prod-only pointers, nulled on the way in. Documented in the module docstring.
STRIPPED_FIELDS = ('ownerId', 's3SourceKey', 'draftId')

COPY, OVERWRITE = 'COPY', 'OVERWRITE'
SKIP_EXISTS, SKIP_TITLE, SKIP_NO_CONTENT = 'SKIP-exists', 'SKIP-title', 'SKIP-no-content'
SKIPS = (SKIP_EXISTS, SKIP_TITLE, SKIP_NO_CONTENT)


def seed_body(doc):
    """Pure: the staging body for one prod barstock doc. Copies every field and
    nulls the prod-only pointers (present or not, so the shape is uniform).

    #902: a copy keeps prod's firstPublishedAt; an unstamped one takes the
    earlier of its coreModified and updatedAt (the prod draft is not read), and
    stays unstamped when it has neither."""
    out = dict(doc)
    for field in STRIPPED_FIELDS:
        out[field] = None
    if not out.get('firstPublishedAt'):
        stamp, _source = derive_stamp(doc)
        if stamp:
            out['firstPublishedAt'] = stamp
    return out


# --- fixtures: the three e2e charts from frontend/e2e/barstock-paged-viewer.spec.ts

def _header(title):
    return f'Title: {title}\nKey: C\nTempo: 120\nTime: 4/4\n'


SHORT_TITLE = 'Paged Short Song'
SHORT_CHART = _header(SHORT_TITLE) + """
[A]
| C | Am7 | Dm7 | G7 |
Walking down the road on a morning bright
| Em7 | A7 | Dm7 | G7 |
Singing out a song for the coming light
| C | Am7 | Dm7 | G7 |
Every step I take brings me closer home
| Fmaj7 | G7 | C | C |
Never again will I roam
"""

LONG_TITLE = 'Paged Long Song'
LONG_CHART = _header(LONG_TITLE) + '\n' + '\n\n'.join(
    f'[{s}]\n' + '\n'.join(
        f'| C | Am7 | Dm7 | G7 |\nSection {s} line {si * 24 + i + 1} the words go here for a full row'
        for i in range(24)
    )
    for si, s in enumerate('ABCDEF')
) + '\n'

LYRICS_TITLE = 'Paged Lyrics Song'
LYRICS_CHART = _header(LYRICS_TITLE) + """
[Verse 1]
Woke up this morning with a cup of something strong
Thought about the road ahead and how it goes along
Nothing on my mind but a simple little song

[Chorus]
Sing it out loud for everyone to hear
Sing it out loud and hold the ones you hold dear

[Verse 2]
Evening settles in with a quiet kind of grace
Lantern light is flickering on a friendly face
"""


def fixture_docs(now=None):
    """Pure: {doc_id: body} for the fixture set, shaped like a songwriter publish
    (app.py publish path) with the prod-only pointers already null."""
    now = now or datetime.now(timezone.utc)
    out = {}
    for doc_id, title, chart in (
        ('fixture-paged-short-song', SHORT_TITLE, SHORT_CHART),
        ('fixture-paged-long-song', LONG_TITLE, LONG_CHART),
        ('fixture-paged-lyrics-song', LYRICS_TITLE, LYRICS_CHART),
    ):
        out[doc_id] = {
            'title': title,
            'format': FORMAT,
            'ownerId': None,
            'defaultKey': 'c',
            'composer': 'E2E Fixture',
            'tempoBpm': 120,
            'tempoStyle': None,
            'tempoSource': None,
            'tempoNoteValue': None,
            'timeSignature': '4/4',
            'lowNoteMidi': None,
            'highNoteMidi': None,
            'availableParams': [],
            'hasLyrics': True,
            'coreFiles': [f'{title}.chart'],
            'coreModified': now.isoformat(),
            'scoreId': None,
            'partName': None,
            's3SourceKey': None,
            'chartContent': chart,
            'draftId': None,
            'audiences': ['public'],
            'syncedFrom': None,
            'updatedAt': now,
            'firstPublishedAt': iso_utc_ms(now),  # #902: created by this run
        }
    return out


# --- selection and planning

def select_source(source_db, song_ids=None, limit=None, out=sys.stdout):
    """{doc_id: body} of prod barstock docs, sorted by id. --song-id fetches by
    id and reports a non-barstock or missing doc instead of copying it."""
    found = {}
    if song_ids:
        for sid in song_ids:
            snap = source_db.collection(COLLECTION).document(sid).get()
            if not snap.exists:
                print(f'SKIP  {sid}: no such {COLLECTION} doc in source', file=out)
                continue
            data = snap.to_dict() or {}
            if data.get('format') != FORMAT:
                print(f"SKIP  {sid}: format is {data.get('format')!r}, not {FORMAT!r}", file=out)
                continue
            found[sid] = data
    else:
        for snap in source_db.collection(COLLECTION).where('format', '==', FORMAT).stream():
            found[snap.id] = snap.to_dict() or {}
    ordered = sorted(found)
    if limit is not None:
        ordered = ordered[:limit]
    return {sid: found[sid] for sid in ordered}


def plan_rows(candidates, target_db, overwrite=False):
    """Pure given the target snapshot: [(doc_id, title, action, body)]. Reads
    the whole target collection once for the title check."""
    target_ids, target_titles = set(), {}
    for snap in target_db.collection(COLLECTION).stream():
        target_ids.add(snap.id)
        title = (snap.to_dict() or {}).get('title')
        if title is not None:
            target_titles.setdefault(title, snap.id)
    rows = []
    for doc_id, doc in candidates.items():
        body = seed_body(doc)
        title = body.get('title')
        if not body.get('chartContent'):
            action = SKIP_NO_CONTENT
        elif doc_id in target_ids:
            action = OVERWRITE if overwrite else SKIP_EXISTS
        elif title in target_titles:
            action = SKIP_TITLE
        else:
            action = COPY
            target_titles.setdefault(title, doc_id)  # a second prod doc with this title is SKIP-title
        rows.append((doc_id, title, action, body))
    return rows


def execute(target_db, rows):
    written = 0
    for doc_id, _title, action, body in rows:
        if action in (COPY, OVERWRITE):
            target_db.collection(COLLECTION).document(doc_id).set(body)
            written += 1
    return written


def run(source_db, target_db, *, fixtures=False, song_ids=None, limit=None,
        overwrite=False, apply=False, out=sys.stdout):
    """Plan, print the table, and write when apply. Returns the rows."""
    if fixtures:
        candidates = fixture_docs()
        if song_ids:
            candidates = {k: v for k, v in candidates.items() if k in song_ids}
        if limit is not None:
            candidates = {k: candidates[k] for k in sorted(candidates)[:limit]}
    else:
        candidates = select_source(source_db, song_ids, limit, out=out)
    rows = plan_rows(candidates, target_db, overwrite)

    width = max([len(r[0]) for r in rows] + [len('id')])
    print(f"{'id':<{width}}  {'action':<15}  title", file=out)
    for doc_id, title, action, _body in rows:
        print(f'{doc_id:<{width}}  {action:<15}  {title}', file=out)

    counts = {}
    for _id, _t, action, _b in rows:
        counts[action] = counts.get(action, 0) + 1
    to_write = counts.get(COPY, 0) + counts.get(OVERWRITE, 0)
    skipped = sum(counts.get(s, 0) for s in SKIPS)
    if apply:
        written = execute(target_db, rows)
        print(f'\nAPPLY: {written} docs written to {COLLECTION}, {skipped} skipped', file=out)
    else:
        print(f'\nDRY-RUN: {to_write} docs to write to {COLLECTION}, {skipped} skipped '
              f'(re-run with --apply)', file=out)
    if skipped and not overwrite and counts.get(SKIP_EXISTS):
        print('  (--overwrite replaces the SKIP-exists rows)', file=out)
    return rows


# --- firebase wiring (not exercised by tests)

def get_db(project, credentials_path, name):
    import firebase_admin
    from firebase_admin import credentials, firestore
    try:
        app = firebase_admin.get_app(name)
    except ValueError:
        app = firebase_admin.initialize_app(credentials.Certificate(credentials_path),
                                            {'projectId': project}, name=name)
    return firestore.client(app=app)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--source-project', default=SOURCE_PROJECT, help=f'read-only prod (default {SOURCE_PROJECT})')
    ap.add_argument('--target-project', default=TARGET_PROJECT, help=f'staging (default {TARGET_PROJECT})')
    ap.add_argument('--source-credentials', default=os.environ.get('GOOGLE_APPLICATION_CREDENTIALS'),
                    help='service-account JSON for the source project (default $GOOGLE_APPLICATION_CREDENTIALS)')
    ap.add_argument('--target-credentials', default=os.environ.get('GOOGLE_APPLICATION_CREDENTIALS'),
                    help='service-account JSON for the target project (default $GOOGLE_APPLICATION_CREDENTIALS)')
    ap.add_argument('--fixtures', action='store_true', help='publish the built-in fixture set instead of prod docs')
    ap.add_argument('--limit', type=int, help='copy at most N docs (sorted by id)')
    ap.add_argument('--song-id', dest='song_ids', action='append', help='copy only this doc id (repeatable)')
    ap.add_argument('--overwrite', action='store_true', help='replace docs already present in the target')
    ap.add_argument('--apply', action='store_true', help='perform the writes (default: dry-run)')
    args = ap.parse_args()

    if args.source_project == args.target_project:
        sys.exit('Source and target are the same project; refusing.')
    if args.target_project == SOURCE_PROJECT:
        sys.exit(f'Target is {SOURCE_PROJECT} (prod); this tool never writes into prod. Refusing.')
    if not args.target_credentials:
        sys.exit('Set GOOGLE_APPLICATION_CREDENTIALS (or --target-credentials) to a service-account JSON path.')
    if not args.fixtures and not args.source_credentials:
        sys.exit('Set GOOGLE_APPLICATION_CREDENTIALS (or --source-credentials), or use --fixtures.')

    target_db = get_db(args.target_project, args.target_credentials, 'target')
    source_db = None if args.fixtures else get_db(args.source_project, args.source_credentials, 'source')
    mode = 'APPLY' if args.apply else 'DRY-RUN'
    origin = 'built-in fixtures' if args.fixtures else f'{args.source_project}/{COLLECTION}'
    print(f'{mode}: {origin} -> {args.target_project}/{COLLECTION}\n')
    run(source_db, target_db, fixtures=args.fixtures, song_ids=args.song_ids, limit=args.limit,
        overwrite=args.overwrite, apply=args.apply)
    if args.apply:
        print('\nSeeded docs are live on preview now (the catalog route reads Firestore per request). '
              'Refreshing the stale staging backend is a separate step: fly deploy -c fly.staging.toml')


if __name__ == '__main__':
    main()
