#!/usr/bin/env python3
"""
Migrate Firestore SetlistItems to canonical ChartRendition shape (R-3c).

After this migration, every SetlistItem in the `setlists` collection has:
  - id, songTitle, position
  - notes (optional)
  - isSetBreak (optional)
  - rendition: canonical ChartRendition object

And NO LONGER has:
  - top-level concertKey, octaveOffset, params, lyricsLanguage

iOS Build 40 reads rendition first (Phase 2, 2026-05-07) so dropping the
legacy mirrors does not break Build-40-in-the-wild reads. Build 41+ inherits
the rendition-first reader unchanged.

Decoder logic is a direct port of `decodeFromSetlistItem` in
frontend/src/types/chartRendition.ts — keep them in sync if either side
changes.

Usage:
    # Dry run (default) — prints what would change, writes nothing
    python3 tools/migrate_setlist_renditions.py

    # Apply changes
    python3 tools/migrate_setlist_renditions.py --execute

    # Backup all setlists to JSON before touching anything (recommended)
    python3 tools/migrate_setlist_renditions.py --backup setlists-pre-r3c.json --execute

Requires:
    - GOOGLE_APPLICATION_CREDENTIALS env var pointing to a service account JSON
    - firebase-admin installed
"""

import argparse
import json
import os
import sys
from datetime import datetime, timezone

import firebase_admin
from firebase_admin import firestore as firebase_firestore


# Mirrors RESERVED_PARAM_KEYS in frontend/src/types/chartRendition.ts.
# These params keys are first-class rendition fields; everything else in
# params becomes a rendition.options entry. `whatClef` is intentionally
# dropped (PersonalPresentation, not rendition — see B-2, commit ffc666a).
RESERVED_PARAM_KEYS = {'whatKey', 'lyricsLanguage', 'tempoBpm', 'timeSignature', 'whatClef'}


def _non_empty_str(v):
    return v if isinstance(v, str) and v else None


def _positive_int(v):
    if isinstance(v, bool):  # bool is a subclass of int — exclude
        return None
    if isinstance(v, int) and v > 0:
        return v
    if isinstance(v, float) and v > 0 and v == int(v):
        return int(v)
    if isinstance(v, str):
        try:
            n = int(v)
            if n > 0:
                return n
        except ValueError:
            return None
    return None


def _extract_options(params):
    if not isinstance(params, dict):
        return None
    out = {}
    for k, v in params.items():
        if k in RESERVED_PARAM_KEYS:
            continue
        if isinstance(v, bool) or isinstance(v, str):
            out[k] = v
    return out or None


def decode_rendition(item):
    """Port of decodeFromSetlistItem(). Builds a canonical ChartRendition dict."""
    params = item.get('params') if isinstance(item.get('params'), dict) else None

    # Key precedence: params.whatKey → flat concertKey → empty string.
    concert_key = ''
    if params and isinstance(params.get('whatKey'), str) and params['whatKey']:
        concert_key = params['whatKey']
    elif isinstance(item.get('concertKey'), str) and item['concertKey']:
        concert_key = item['concertKey']

    rendition = {
        'title': item.get('songTitle', ''),
        'concertKey': concert_key,
        'octaveOffset': item.get('octaveOffset') if isinstance(item.get('octaveOffset'), (int, float)) and not isinstance(item.get('octaveOffset'), bool) else 0,
    }

    tempo = _positive_int(params.get('tempoBpm')) if params else None
    if tempo is not None:
        rendition['tempoBpm'] = tempo

    time_sig = _non_empty_str(params.get('timeSignature')) if params else None
    if time_sig:
        rendition['timeSignature'] = time_sig

    lang = (
        (_non_empty_str(params.get('lyricsLanguage')) if params else None)
        or _non_empty_str(item.get('lyricsLanguage'))
    )
    if lang:
        rendition['lyricsLanguage'] = lang

    opts = _extract_options(params)
    if opts:
        rendition['options'] = opts

    return rendition


def normalize_rendition(existing):
    """If the doc already has a rendition, return it as-is after a minimal sanity
    pass: ensure concertKey is a string, octaveOffset is an int. Otherwise return None."""
    if not isinstance(existing, dict):
        return None
    out = dict(existing)
    if not isinstance(out.get('concertKey'), str):
        out['concertKey'] = ''
    if not isinstance(out.get('octaveOffset'), (int, float)) or isinstance(out.get('octaveOffset'), bool):
        out['octaveOffset'] = 0
    else:
        out['octaveOffset'] = int(out['octaveOffset'])
    return out


def migrate_item(item):
    """Return (new_item, changed_bool). new_item is canonical shape."""
    rendition = normalize_rendition(item.get('rendition')) or decode_rendition(item)

    # Bug fix (2026-05-23): when a doc had a partial rendition (e.g. only
    # `options`) AND populated legacy concertKey/octaveOffset, the original
    # migration kept the empty rendition values and dropped the legacy
    # fields. Merge legacy values into the rendition whenever the rendition
    # is missing them. Resolution order matches decode_rendition: params.whatKey
    # wins over flat concertKey for the key.
    if not rendition.get('concertKey'):
        params = item.get('params') if isinstance(item.get('params'), dict) else None
        wk = params.get('whatKey') if params else None
        if isinstance(wk, str) and wk:
            rendition['concertKey'] = wk
        elif isinstance(item.get('concertKey'), str) and item['concertKey']:
            rendition['concertKey'] = item['concertKey']
    if rendition.get('octaveOffset', 0) == 0:
        legacy_oct = item.get('octaveOffset')
        if isinstance(legacy_oct, (int, float)) and not isinstance(legacy_oct, bool) and int(legacy_oct) != 0:
            rendition['octaveOffset'] = int(legacy_oct)

    new_item = {
        'id': item.get('id'),
        'songTitle': item.get('songTitle'),
        'position': item.get('position', 0),
        'notes': item.get('notes', None),
        'rendition': rendition,
    }
    if item.get('isSetBreak'):
        new_item['isSetBreak'] = True

    # Anything we did NOT carry over from the original item:
    dropped_keys = set(item.keys()) - set(new_item.keys())
    changed = bool(dropped_keys) or item.get('rendition') != rendition

    return new_item, changed, sorted(dropped_keys)


def summarize_diff(old_item, new_item, dropped_keys):
    title = old_item.get('songTitle', '<no title>')
    parts = [f'    "{title}"']
    if dropped_keys:
        parts.append(f'dropped {dropped_keys}')
    if old_item.get('rendition') != new_item['rendition']:
        if not old_item.get('rendition'):
            parts.append('rendition seeded from legacy')
        else:
            parts.append('rendition normalized')
    return '  '.join(parts)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--execute', action='store_true', help='Actually write changes. Default is dry-run.')
    parser.add_argument('--backup', metavar='PATH', help='Dump all setlists to this JSON file before any writes.')
    parser.add_argument('--limit', type=int, default=0, help='Process at most N setlists (0 = all).')
    args = parser.parse_args()

    if not os.environ.get('GOOGLE_APPLICATION_CREDENTIALS'):
        sys.exit('GOOGLE_APPLICATION_CREDENTIALS must point to a service account JSON.')

    if not firebase_admin._apps:
        firebase_admin.initialize_app()
    db = firebase_firestore.client()

    print(f"Mode: {'EXECUTE' if args.execute else 'DRY RUN'}")

    setlists_ref = db.collection('setlists')
    snapshots = list(setlists_ref.stream())
    if args.limit:
        snapshots = snapshots[: args.limit]

    print(f"Setlists in scope: {len(snapshots)}\n")

    if args.backup:
        backup_payload = {
            'exportedAt': datetime.now(timezone.utc).isoformat(),
            'setlists': [
                {'id': s.id, 'data': _jsonable(s.to_dict())} for s in snapshots
            ],
        }
        with open(args.backup, 'w') as fh:
            json.dump(backup_payload, fh, indent=2, default=str)
        print(f"Backup written: {args.backup}\n")

    total_setlists_changed = 0
    total_items_changed = 0
    total_items_seen = 0

    for snap in snapshots:
        data = snap.to_dict() or {}
        items = data.get('items') or []
        if not items:
            continue

        new_items = []
        per_setlist_changes = []
        for item in items:
            total_items_seen += 1
            new_item, changed, dropped = migrate_item(item)
            new_items.append(new_item)
            if changed:
                total_items_changed += 1
                per_setlist_changes.append(summarize_diff(item, new_item, dropped))

        if not per_setlist_changes:
            continue

        total_setlists_changed += 1
        print(f"=== {data.get('name', '<no name>')}  ({snap.id})  ({len(per_setlist_changes)} item changes) ===")
        for line in per_setlist_changes:
            print(line)
        print()

        if args.execute:
            snap.reference.update({'items': new_items})

    print('-' * 60)
    print(f"Items seen:           {total_items_seen}")
    print(f"Items changed:        {total_items_changed}")
    print(f"Setlists with edits:  {total_setlists_changed}")

    if not args.execute and total_items_changed:
        print(f"\nDry run only — re-run with --execute to apply.")


def _jsonable(value):
    """Make Firestore values JSON-serializable for the backup file."""
    if hasattr(value, 'isoformat'):
        return value.isoformat()
    if isinstance(value, dict):
        return {k: _jsonable(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_jsonable(v) for v in value]
    return value


if __name__ == '__main__':
    main()
