#!/usr/bin/env python3
"""
Count setlist items that point at catalog titles the one-row-per-Core build
drops. The catalog build makes one row per Core file (ruled 2026-11-11): a
second Standard wrapper name on a Core adds no row and becomes a preset on the
Core's row, so "Bernie's Tune (Lyrics)", "Spring Is Here (Bill Evans)" and
"Well You Needn't (Lyrics)" left the catalog. Read-only: it streams the
`setlists` and `publishedSongs` collections and writes nothing, in any mode.

Per title it prints how many items point at it, by pointer shape:
  chart     the item has a chartId: opens the surviving row
  catalog   a hosted songID the catalog still holds, no chartId: opens the surviving row
  stale id  a hosted songID no catalog row holds: the app falls back to the title, so it shows as missing
  drive     a drv: songID, no chartId: opens the surviving row for whoever holds the file
  title     title only: shows as a missing chart after the change
An item also counts when its drv:<file>#<title> songID names a dropped title.
Then one line per item (setlist id, name, owner uid, sourceBook, index), then
what was scanned, then the final "would show as missing" line. It exits 2
("refused:") when it read no setlists or no catalog ids, never a false 0.
History (device-local) and Groove Sync sessions (ephemeral) are not counted.

Auth: Application Default Credentials (no key file), or the Firestore
emulator when FIRESTORE_EMULATOR_HOST is set.

    python3 tools/count_dropped_title_refs.py --project jazz-picker
"""
import argparse
import os
import sys
from collections import Counter

SHAPES = ('chart', 'catalog', 'stale-id', 'drive', 'title')
DEFAULT_TITLES = ("Bernie's Tune (Lyrics)", 'Spring Is Here (Bill Evans)', "Well You Needn't (Lyrics)")

# Quote look-alikes the app folds to a straight apostrophe (#251; db.QUOTE_FOLD_MAP).
_QUOTES = dict.fromkeys(map(ord, '‘’‛`′ʼ´'), "'")


def _fold(title):
    return (title or '').translate(_QUOTES).strip()


def pointer_shape(item):
    if item.get('chartId'):
        return 'chart'
    song_id = item.get('songID') or ''
    if song_id.startswith('drv:'):
        return 'drive'
    return 'catalog' if song_id else 'title'


def _drive_suffix_title(item):
    """The title after `#` in a `drv:<file>#<title>` songID, else None."""
    song_id = item.get('songID') or ''
    if song_id.startswith('drv:') and '#' in song_id:
        return song_id.split('#', 1)[1]
    return None


def catalog_ids_of(published_songs, titles):
    """The songIDs the catalog will hold once the dropped rows are gone.

    The id the frontend calls songID is the publishedSongs field `songID`
    (written at catalog_sync.py:215, read back as `song_id` by
    app.py:1191 catalog_row_from_published_song). A doc titled as a dropped row
    is left out: the build change removes it, and a survivor of the same Core
    carries the same id, so the id stays in the set through the survivor.

    Only docs on the app's shelf count: app.py:1222-1223 (get_catalog) streams
    publishedSongs `.where('audiences', 'array_contains', 'public')`, so a doc
    whose `audiences` list lacks 'public', or has no such field, is not in the
    catalog and an item pointing at its songID falls back to the title.
    """
    dropped = {_fold(t) for t in titles}
    return {d['songID'] for d in published_songs
            if 'public' in (d.get('audiences') or [])
            and d.get('songID') and _fold(d.get('title')) not in dropped}


def count_refs(setlists, titles, catalog_ids):
    wanted = {_fold(t): t for t in titles}
    by_title = {t: Counter() for t in titles}
    items = []
    scanned_setlists = scanned_items = 0
    for setlist_id, data in setlists:
        scanned_setlists += 1
        for index, item in enumerate(data.get('items') or []):
            if item.get('isSetBreak'):
                continue
            scanned_items += 1
            title = wanted.get(_fold(item.get('songTitle')))
            if title is None:
                suffix = _drive_suffix_title(item)
                title = wanted.get(_fold(suffix)) if suffix is not None else None
            if title is None:
                continue
            shape = pointer_shape(item)
            if shape == 'catalog' and item['songID'] not in catalog_ids:
                # The app falls back to the exact title when the songID matches
                # no row (chartHolding.ts, case 'catalog'): a dropped title is gone.
                shape = 'stale-id'
            by_title[title][shape] += 1
            items.append(dict(setlist_id=setlist_id, name=data.get('name'), owner=data.get('ownerId'),
                              source_book=data.get('sourceBook'), index=index, title=title, shape=shape))
    return {'by_title': by_title, 'items': items, 'setlists': scanned_setlists, 'items_scanned': scanned_items}


def parse_args(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--project', required=True, help='the Firebase project id (jazz-picker is prod)')
    ap.add_argument('--title', action='append', help='a dropped title (repeatable; default: the three)')
    return ap.parse_args(argv)


def get_client(project):
    if os.environ.get('FIRESTORE_EMULATOR_HOST'):
        from google.auth.credentials import AnonymousCredentials
        from google.cloud import firestore
        return firestore.Client(project=project, credentials=AnonymousCredentials())
    import firebase_admin
    from firebase_admin import firestore
    firebase_admin.initialize_app(options={'projectId': project})
    return firestore.client()


def run(client, titles, target, out=sys.stdout):
    """Read, count, print. Returns the exit code: 0 a real scan, 2 an empty read."""
    def say(message):
        print(message, file=out)

    say(f'target: {target}')
    catalog_ids = catalog_ids_of((snap.to_dict() or {} for snap in client.collection('publishedSongs').stream()), titles)
    setlists = ((snap.id, snap.to_dict() or {}) for snap in client.collection('setlists').stream())
    report = count_refs(setlists, titles, catalog_ids)
    if report['setlists'] == 0:
        say('refused: no setlists read, so nothing was scanned (wrong project or no access?); this is not a pass')
        return 2
    if not catalog_ids:
        say('refused: no catalog ids read from publishedSongs, so stale ids cannot be told apart; this is not a pass')
        return 2
    for title in titles:
        shapes = report['by_title'][title]
        parts = ', '.join(f'{s} {shapes[s]}' for s in SHAPES)
        say(f'{title!r}: {sum(shapes.values())} item(s) ({parts})')
    for i in report['items']:
        book = f", book {i['source_book']!r}" if i['source_book'] else ''
        shape = i['shape'].replace('-', ' ')
        say(f"  setlists/{i['setlist_id']} {i['name']!r} owner {i['owner']}{book}: "
            f"item {i['index']} {i['title']!r} [{shape}]")
    titled = sum(r['title'] for r in report['by_title'].values())
    stale = sum(r['stale-id'] for r in report['by_title'].values())
    say(f"\nscanned {report['setlists']} setlist(s), {report['items_scanned']} item(s); "
        f"read {len(catalog_ids)} catalog id(s)")
    say(f"{len(report['items'])} item(s) in all; {titled + stale} would show as missing "
        f"({titled} title-only, {stale} stale id)")
    return 0


def main(argv=None):
    args = parse_args(argv)
    titles = tuple(args.title or DEFAULT_TITLES)
    emulator = os.environ.get('FIRESTORE_EMULATOR_HOST')
    target = f'EMULATOR at {emulator}' if emulator else f'live project {args.project}'
    client = get_client(args.project)
    return run(client, titles, target)


if __name__ == '__main__':
    sys.exit(main())
