#!/usr/bin/env python3
"""
Restore concertKey + octaveOffset that the R-3c migration lost.

Bug: when a SetlistItem had a `rendition` object that existed but lacked
concertKey, AND a populated legacy top-level concertKey, the migration's
normalize_rendition() returned the rendition unchanged (with empty
concertKey) and dropped the legacy field. The legacy value was never
merged in.

Same bug pattern applies to octaveOffset: if rendition existed without
octaveOffset, the legacy value was preserved as 0.

This script reads the pre-migration backup and, for every item whose
current rendition is missing concertKey/octaveOffset but the backup had
those values either in legacy or in the rendition, patches the current
Firestore item.

Usage:
    python3 tools/restore_lost_keys.py
    python3 tools/restore_lost_keys.py --execute

Requires:
    GOOGLE_APPLICATION_CREDENTIALS, GOOGLE_CLOUD_PROJECT=jazz-picker
    setlists-pre-r3c.json in the current directory
"""

import argparse
import json
import os
import sys

import firebase_admin
from firebase_admin import firestore as firebase_firestore


def _str_or_empty(v):
    return v.strip() if isinstance(v, str) else ''


def _int_or_zero(v):
    if isinstance(v, bool):
        return 0
    if isinstance(v, (int, float)):
        return int(v)
    return 0


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--execute', action='store_true')
    parser.add_argument('--backup-file', default='setlists-pre-r3c.json')
    args = parser.parse_args()

    if not os.environ.get('GOOGLE_APPLICATION_CREDENTIALS'):
        sys.exit('GOOGLE_APPLICATION_CREDENTIALS required.')
    project = os.environ.get('GOOGLE_CLOUD_PROJECT', 'jazz-picker')
    if not firebase_admin._apps:
        firebase_admin.initialize_app(options={'projectId': project})
    db = firebase_firestore.client()

    print(f'Mode: {"EXECUTE" if args.execute else "DRY RUN"}')
    print(f'Project: {project}')
    print(f'Backup: {args.backup_file}\n')

    with open(args.backup_file) as f:
        backup = json.load(f)

    # Index pre-migration items by id.
    pre_by_id = {}
    for s in backup['setlists']:
        for item in (s['data'].get('items') or []):
            iid = item.get('id')
            if iid:
                pre_by_id[iid] = item

    fixed = 0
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
            iid = item.get('id')
            pre = pre_by_id.get(iid)
            if not pre:
                new_items.append(item)
                continue

            r = dict(item.get('rendition') or {})
            cur_key = _str_or_empty(r.get('concertKey'))
            cur_oct = _int_or_zero(r.get('octaveOffset'))

            pre_legacy_key = _str_or_empty(pre.get('concertKey'))
            pre_rend = pre.get('rendition') or {}
            pre_rend_key = _str_or_empty(pre_rend.get('concertKey'))
            pre_legacy_oct = _int_or_zero(pre.get('octaveOffset'))
            pre_rend_oct = _int_or_zero(pre_rend.get('octaveOffset'))

            best_pre_key = pre_rend_key or pre_legacy_key
            best_pre_oct = pre_rend_oct if pre_rend_oct != 0 else pre_legacy_oct

            need_patch = False
            if not cur_key and best_pre_key:
                r['concertKey'] = best_pre_key
                need_patch = True
            if cur_oct == 0 and best_pre_oct != 0:
                r['octaveOffset'] = best_pre_oct
                need_patch = True

            if need_patch:
                patched = dict(item)
                patched['rendition'] = r
                new_items.append(patched)
                changed = True
                fixed += 1
                old = f'key={cur_key!r} oct={cur_oct}'
                new = f'key={r.get("concertKey")!r} oct={r.get("octaveOffset")}'
                print(f'  FIX  {data.get("name"):20s}  "{item.get("songTitle")}"  {old} → {new}')
            else:
                new_items.append(item)

        if changed:
            setlists_touched += 1
            if args.execute:
                snap.reference.update({'items': new_items})

    print()
    print('-' * 60)
    print(f'Items restored:    {fixed}')
    print(f'Setlists touched:  {setlists_touched}')
    if not args.execute and fixed:
        print('\nDry run — re-run with --execute to apply.')


if __name__ == '__main__':
    main()
