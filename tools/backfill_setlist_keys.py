#!/usr/bin/env python3
"""
Backfill setlist items that never had a concert key recorded.

Joins setlist items against publishedSongs by title (using a normalized,
diacritic-tolerant compare matching SortKeyUtils.normalizedTitle and the
backend's _sort_key_title) and writes `rendition.concertKey` = song's
defaultKey for any item where rendition.concertKey is empty AND the
top-level legacy concertKey is empty.

This is one-time corrective data work surfaced by the R-3c migration:
items without keys used to silently render with backend auto-resolved
key (via concert_key=""? actually backend 400s), and now that legacy
mirrors are gone the iOS resolve chain returns nil and the chart fails
to open.

Usage:
    python3 tools/backfill_setlist_keys.py
    python3 tools/backfill_setlist_keys.py --execute

Requires:
    GOOGLE_APPLICATION_CREDENTIALS, GOOGLE_CLOUD_PROJECT=jazz-picker
"""

import argparse
import os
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

    # Build catalog title → defaultKey map from publishedSongs.
    catalog = {}
    for s in db.collection('publishedSongs').stream():
        d = s.to_dict() or {}
        title = d.get('title') or ''
        default_key = (d.get('defaultKey') or '').strip()
        if title and default_key:
            catalog[normalize_title(title)] = default_key
    print(f'Catalog songs with defaultKey: {len(catalog)}\n')

    total_fixed = 0
    total_unmatched = 0
    setlists_touched = 0

    for snap in db.collection('setlists').stream():
        data = snap.to_dict() or {}
        items = data.get('items') or []
        if not items:
            continue

        changed = False
        new_items = []
        for item in items:
            if item.get('isSetBreak'):
                new_items.append(item)
                continue

            r = item.get('rendition') or {}
            rk = (r.get('concertKey') or '').strip()
            lk = (item.get('concertKey') or '').strip()

            if rk or lk:
                new_items.append(item)
                continue

            # Missing key — try to fill from catalog.
            norm = normalize_title(item.get('songTitle') or '')
            backfill_key = catalog.get(norm)
            if not backfill_key:
                print(f'  UNMATCHED  "{item.get("songTitle")}" in {data.get("name")}')
                total_unmatched += 1
                new_items.append(item)
                continue

            patched = dict(item)
            new_rendition = dict(r)
            new_rendition['concertKey'] = backfill_key
            patched['rendition'] = new_rendition
            new_items.append(patched)
            changed = True
            total_fixed += 1
            print(f'  FIX   {data.get("name"):30s}  "{item.get("songTitle")}"  → {backfill_key}')

        if changed:
            setlists_touched += 1
            if args.execute:
                snap.reference.update({'items': new_items})

    print()
    print('-' * 60)
    print(f'Items fixed:          {total_fixed}')
    print(f'Items unmatched:      {total_unmatched}')
    print(f'Setlists touched:     {setlists_touched}')
    if not args.execute and total_fixed:
        print('\nDry run — re-run with --execute to apply.')


if __name__ == '__main__':
    main()
