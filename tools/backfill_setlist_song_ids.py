#!/usr/bin/env python3
"""
Backfill `songID` onto existing setlist items (#88).

Eric stamped a stable songID (27-char ISO 8601 UTC microsecond timestamp) onto
every Core/*.ly file. The catalog now publishes that to Firestore as
publishedSongs.songID. New setlist writes (#88 plumbing) include songID at
add-time, but existing items only carry songTitle — this script walks every
setlist and fills in songID for any item we can confidently resolve by title.

Title resolution mirrors backfill_setlist_keys.py: diacritic-tolerant
normalized compare against publishedSongs. Items whose title we cannot
match (renamed, ambiguous, songwriter compositions, etc.) are left alone
and continue to resolve through the title-based fallback in the app.

Usage:
    python3 tools/backfill_setlist_song_ids.py            # dry-run
    python3 tools/backfill_setlist_song_ids.py --execute  # write

Requires:
    GOOGLE_APPLICATION_CREDENTIALS, GOOGLE_CLOUD_PROJECT=jazz-picker
"""

import argparse
import os
import re
import sys
import unicodedata

import firebase_admin
from firebase_admin import firestore as firebase_firestore


def normalize_title(s):
    if not s:
        return ''
    s = unicodedata.normalize('NFKD', s)
    s = ''.join(c for c in s if not unicodedata.combining(c))
    s = s.lower().strip()
    for article in ('the ', 'an ', 'a '):
        if s.startswith(article):
            s = s[len(article):]
            break
    return s


def core_title(s):
    """A looser key than normalize_title: also drop parentheticals and commas.

    Eric's catalog titles often carry a parenthetical subtitle or internal
    commas ("Corcovado (Quiet Nights...)", "Gee Baby, Ain't I Good to You")
    that a setlist stored without ("Corcovado", "Gee Baby Ain't I Good to
    You"). Stripping both lets a drifted stored title resolve to its catalog
    song. Looser ⇒ used only as a conservative second pass, and only when the
    core maps to exactly one stamped song (see build_core_map).
    """
    s = normalize_title(s)
    s = re.sub(r'\([^)]*\)', ' ', s)   # drop parentheticals
    s = s.replace(',', ' ')
    return ' '.join(s.split())


def build_catalog_map(docs):
    """Pure: build a normalized-title -> songID map from publishedSongs dicts.

    Skips songs without a title or songID (one un-stamped Core file plus any
    owner-authored compositions that won't carry Eric's timestamps). On a
    normalized-title collision the last writer wins — acceptable since the
    only callers (this backfill) treat an ambiguous title as best-effort.

    Returns (catalog, total, with_id).
    """
    catalog = {}
    total = 0
    with_id = 0
    for d in docs:
        title = (d.get('title') or '').strip()
        song_id = (d.get('songID') or '').strip()
        total += 1
        if not title or not song_id:
            continue
        with_id += 1
        catalog[normalize_title(title)] = song_id
    return catalog, total, with_id


def build_core_map(docs):
    """Pure: build a core-title -> songID map for the conservative second pass.

    Only cores that map to exactly ONE stamped song are kept — an ambiguous
    core (two different songs sharing a parenthetical-stripped title) is
    dropped rather than risk a wrong link. This is what makes the looser match
    safe: it never guesses between candidates.
    """
    buckets = {}
    for d in docs:
        title = (d.get('title') or '').strip()
        song_id = (d.get('songID') or '').strip()
        if not title or not song_id:
            continue
        buckets.setdefault(core_title(title), set()).add(song_id)
    return {core: next(iter(ids)) for core, ids in buckets.items() if len(ids) == 1}


def fill_setlist_items(items, catalog, core_catalog=None):
    """Pure: return (new_items, changed, stats) for one setlist's items.

    Resolution order per item: exact normalized title (`catalog`), then — only
    if `core_catalog` is given — a looser paren/comma-insensitive core match.
    Core matches are recorded separately (`core_fills`) so they can be logged
    for review, since the looser pass is the one worth eyeballing.

    Idempotent — items already carrying a songID are left untouched, so
    re-running only fills newly-resolvable gaps. Set breaks pass through.
    Unmatched items are left alone (title fallback still resolves them).
    """
    core_catalog = core_catalog or {}
    new_items = []
    filled = already = unmatched = 0
    fills = []
    core_fills = []
    unmatched_titles = []
    for item in items:
        if item.get('isSetBreak'):
            new_items.append(item)
            continue
        if (item.get('songID') or '').strip():
            already += 1
            new_items.append(item)
            continue
        title = item.get('songTitle') or ''
        song_id = catalog.get(normalize_title(title))
        via_core = False
        if not song_id:
            song_id = core_catalog.get(core_title(title))
            via_core = song_id is not None
        if not song_id:
            unmatched += 1
            unmatched_titles.append(title)
            new_items.append(item)
            continue
        patched = dict(item)
        patched['songID'] = song_id
        new_items.append(patched)
        filled += 1
        (core_fills if via_core else fills).append((title, song_id))
    stats = {
        'filled': filled,
        'already': already,
        'unmatched': unmatched,
        'fills': fills,
        'core_fills': core_fills,
        'unmatched_titles': unmatched_titles,
    }
    return new_items, filled > 0, stats


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--execute', action='store_true')
    args = parser.parse_args()

    if not os.environ.get('GOOGLE_APPLICATION_CREDENTIALS'):
        sys.exit('GOOGLE_APPLICATION_CREDENTIALS must point to credentials JSON.')

    project = os.environ.get('GOOGLE_CLOUD_PROJECT', 'jazz-picker')
    if not firebase_admin._apps:
        firebase_admin.initialize_app(options={'projectId': project})
    db = firebase_firestore.client()

    print(f'Mode: {"EXECUTE" if args.execute else "DRY RUN"}')
    print(f'Project: {project}\n')

    # Materialize publishedSongs once, then build both maps from it: the exact
    # normalized-title map and the looser core-title map (second pass).
    pub_docs = [snap.to_dict() or {} for snap in db.collection('publishedSongs').stream()]
    catalog, catalog_total, catalog_with_id = build_catalog_map(pub_docs)
    core_catalog = build_core_map(pub_docs)

    print(f'publishedSongs total:      {catalog_total}')
    print(f'  with songID:             {catalog_with_id}')
    print(f'  resolvable by title:     {len(catalog)}')
    print(f'  resolvable by core:      {len(core_catalog)}\n')

    total_filled = 0
    total_core_filled = 0
    total_already = 0
    total_unmatched = 0
    setlists_touched = 0
    unmatched_titles = set()

    for snap in db.collection('setlists').stream():
        data = snap.to_dict() or {}
        items = data.get('items') or []
        if not items:
            continue

        new_items, changed, stats = fill_setlist_items(items, catalog, core_catalog)
        total_already += stats['already']
        total_unmatched += stats['unmatched']
        unmatched_titles.update(stats['unmatched_titles'])
        for title, song_id in stats['fills']:
            total_filled += 1
            print(f'  FILL  {data.get("name", "?"):30s}  "{title}"  → {song_id}')
        for title, song_id in stats['core_fills']:
            total_core_filled += 1
            print(f'  CORE  {data.get("name", "?"):30s}  "{title}"  → {song_id}  (review)')

        if changed:
            setlists_touched += 1
            if args.execute:
                snap.reference.update({'items': new_items})

    if unmatched_titles:
        # Distinct titles we could not resolve — songwriter compositions, custom
        # charts, and any genuine title-drift. Title fallback still resolves them;
        # listed here so drift cases can be spotted and fixed (re-run picks them up).
        print('\nUnmatched titles (distinct):')
        for title in sorted(unmatched_titles, key=str.casefold):
            print(f'  - {title}')

    print()
    print('-' * 60)
    print(f'Items filled (exact): {total_filled}')
    print(f'Items filled (core):  {total_core_filled}  (review the CORE lines above)')
    print(f'Items already tagged: {total_already}')
    print(f'Items unmatched:      {total_unmatched}  (title-fallback still works)')
    print(f'Setlists touched:     {setlists_touched}')
    if not args.execute and (total_filled or total_core_filled):
        print('\nDry run — re-run with --execute to apply.')


if __name__ == '__main__':
    main()
