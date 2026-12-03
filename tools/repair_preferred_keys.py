#!/usr/bin/env python3
"""
Repair mode-stripped preferredKeys entries in users/* profile docs (#240/#275).

Before the #275 picker fix (2026-08-04), every key picker emitted a mode-less
key, so a preference set on a MINOR song was stored in major form: Sunny is
A minor, tapping F stored 'f' where the song's own vocabulary is 'fm'. Reads
are tolerant since #240 phase 1, but the stored value still names the wrong
mode, so this backfills it.

The repair rule, deliberately narrow:

  - The MODE comes from the song (catalog defaultKey), the TONIC from the
    stored value. A minor song holding 'f'/'F'/'Bb' becomes 'fm'/'fm'/'bfm'.
  - Only entries whose song is minor-mode AND whose stored value carries no
    mode are rewritten. Major-mode songs are left completely alone; a stored
    value that already carries 'm' is left alone.
  - Value form is normalized through the backend's own normalize_lily_key()
    (#240's canonical primitive) — no key spelling is invented here.

Dual-write (#223): every pref is keyed BOTH by songID and by title. Both
halves of a pair must be repaired together or the songID-first read fallback
resurrects the stale one. This script groups entries by resolved song and
repairs the pair in ONE update; a pair whose halves hold different tonics is
reported and SKIPPED (ambiguous — a human picks).

Dry-run by default. --apply to write.

Usage:
    python3 tools/repair_preferred_keys.py            # dry-run
    python3 tools/repair_preferred_keys.py --apply    # write
    python3 tools/repair_preferred_keys.py --uid UID  # limit to one user

Requires:
    GOOGLE_APPLICATION_CREDENTIALS, GOOGLE_CLOUD_PROJECT=jazz-picker
"""

import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from transpose_chart import normalize_lily_key  # noqa: E402


def is_minor(key):
    """True when a stored/catalog key names a minor mode, in any spelling."""
    if not key:
        return False
    return normalize_lily_key(key).endswith('m')


def repaired_value(stored, song_default_key):
    """Pure transform. Return the repaired stored value, or None for no change.

    Mode from the song, tonic from the stored value. Only a mode-less value on
    a minor-mode song changes; everything else is left exactly as stored.
    """
    if not isinstance(stored, str) or not stored.strip():
        return None
    if not is_minor(song_default_key):
        return None
    if is_minor(stored):
        return None
    canonical = normalize_lily_key(stored) + 'm'
    return None if canonical == stored else canonical


def build_song_index(published_docs):
    """Pure: (by_songid, by_title) from publishedSongs dicts.

    Values are (songID, title, defaultKey). Duplicate titles keep the first
    doc seen with a defaultKey — a title colliding across two docs with
    DIFFERENT modes is reported by the caller, not silently picked.
    """
    by_songid, by_title = {}, {}
    for d in published_docs:
        title = d.get('title')
        song_id = d.get('songID')
        default_key = d.get('defaultKey') or ''
        entry = (song_id, title, default_key)
        if song_id and song_id not in by_songid:
            by_songid[song_id] = entry
        if title and title not in by_title:
            by_title[title] = entry
    return by_songid, by_title


def plan_user(pref_map, by_songid, by_title):
    """Pure: plan repairs for one user's preferredKeys map.

    Returns (pairs, unresolved) where pairs is a list of dicts:
        {song, halves: [(raw_key, kind, old, new_or_None)], ambiguous: bool}
    Only pairs with at least one changing half are returned.
    """
    resolved = []      # (raw_key, kind, entry, value)
    unresolved = []    # (raw_key, value)
    for raw_key, value in pref_map.items():
        if not isinstance(value, str):
            continue
        if raw_key in by_songid:
            resolved.append((raw_key, 'songID', by_songid[raw_key], value))
        elif raw_key in by_title:
            resolved.append((raw_key, 'title', by_title[raw_key], value))
        else:
            unresolved.append((raw_key, value))

    grouped = {}
    for raw_key, kind, entry, value in resolved:
        song_id, title, default_key = entry
        ident = song_id or ('title:' + (title or raw_key))
        g = grouped.setdefault(ident, {'song': entry, 'halves': []})
        g['halves'].append((raw_key, kind, value, repaired_value(value, default_key)))

    pairs = []
    for g in grouped.values():
        if not any(new for _, _, _, new in g['halves']):
            continue
        tonics = {normalize_lily_key(old).rstrip('m') for _, _, old, _ in g['halves']}
        g['ambiguous'] = len(tonics) > 1
        pairs.append(g)
    return pairs, unresolved


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    parser.add_argument('--apply', action='store_true',
                        help='write the repairs (default: dry-run)')
    parser.add_argument('--uid', help='limit to a single user id')
    args = parser.parse_args()

    import firebase_admin
    from firebase_admin import firestore as firebase_firestore
    from google.cloud.firestore_v1.field_path import FieldPath

    if not os.environ.get('GOOGLE_APPLICATION_CREDENTIALS'):
        sys.exit('GOOGLE_APPLICATION_CREDENTIALS required.')
    project = os.environ.get('GOOGLE_CLOUD_PROJECT', 'jazz-picker')
    if not firebase_admin._apps:
        firebase_admin.initialize_app(options={'projectId': project})
    db = firebase_firestore.client()

    published = [s.to_dict() or {} for s in db.collection('publishedSongs').stream()]
    by_songid, by_title = build_song_index(published)
    print(f'catalog: {len(published)} publishedSongs, '
          f'{len(by_songid)} songIDs, {len(by_title)} titles\n')

    if args.uid:
        snap = db.collection('users').document(args.uid).get()
        user_docs = [snap] if snap.exists else []
    else:
        user_docs = list(db.collection('users').stream())

    users_scanned = users_affected = entries_changed = pairs_changed = 0
    skipped_ambiguous = 0
    writes = 0

    for doc in user_docs:
        users_scanned += 1
        data = doc.to_dict() or {}
        pref_map = data.get('preferredKeys')
        if not isinstance(pref_map, dict):
            continue
        pairs, unresolved = plan_user(pref_map, by_songid, by_title)
        if not pairs:
            continue

        users_affected += 1
        print(f'user {doc.id}: {len(pref_map)} preferredKeys entries, '
              f'{len(pairs)} song(s) to repair, {len(unresolved)} unresolved key(s)')

        updates = {}
        for g in pairs:
            song_id, title, default_key = g['song']
            tag = 'AMBIGUOUS (halves disagree) — SKIPPED' if g['ambiguous'] else ''
            print(f'  song {title!r} [songID {song_id}] default {default_key!r} '
                  f'(minor) {tag}')
            for raw_key, kind, old, new in g['halves']:
                arrow = f'{old!r} -> {new!r}' if new else f'{old!r} (unchanged)'
                print(f'    {kind:6s} {raw_key!r}: {arrow}')
                if new and not g['ambiguous']:
                    updates[FieldPath('preferredKeys', raw_key).to_api_repr()] = new
                    entries_changed += 1
            if g['ambiguous']:
                skipped_ambiguous += 1
            else:
                pairs_changed += 1

        for raw_key, value in unresolved:
            print(f'  unresolved (no catalog match, left alone): {raw_key!r} = {value!r}')

        if not updates:
            continue
        if args.apply:
            doc.reference.update(updates)
            writes += 1
            print('  -> applied')
        else:
            print('  -> dry-run, not applied')

    mode = 'APPLY' if args.apply else 'DRY-RUN'
    print(f'\n[{mode}] scanned {users_scanned} users, {users_affected} affected, '
          f'{pairs_changed} song pairs repaired, {entries_changed} entries '
          f'{"written" if args.apply else "would change"}, '
          f'{skipped_ambiguous} ambiguous pairs skipped, {writes} user docs updated')


if __name__ == '__main__':
    main()
