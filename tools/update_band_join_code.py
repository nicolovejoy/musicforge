#!/usr/bin/env python3
"""
Rename a band's join code (the `code` field on a `groups/{id}` doc).

Renaming in place -- not creating a second group -- means every existing
member keeps their membership automatically; there is nothing to merge.
Example: swap Friday Band's auto-generated jazz-slug code
("blue-tale-voicing") for something a person can actually read off a card
("friday-band-2026").

Usage:
    python3 tools/update_band_join_code.py --old-code blue-tale-voicing --new-code friday-band-2026
    python3 tools/update_band_join_code.py --old-code blue-tale-voicing --new-code friday-band-2026 --apply
"""
import argparse
import os
import sys

import firebase_admin
from firebase_admin import firestore as firebase_firestore

GROUPS_COLLECTION = 'groups'


def get_db(project: str):
    if not firebase_admin._apps:
        firebase_admin.initialize_app(options={'projectId': project})
    return firebase_firestore.client()


def find_group_by_code(db, code: str):
    docs = list(db.collection(GROUPS_COLLECTION).where('code', '==', code).limit(2).stream())
    return docs


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--old-code', required=True)
    parser.add_argument('--new-code', required=True)
    parser.add_argument('--project', default=os.environ.get('GOOGLE_CLOUD_PROJECT', 'jazz-picker'))
    parser.add_argument('--apply', action='store_true', help='Write the change. Default is dry-run.')
    args = parser.parse_args()

    db = get_db(args.project)

    old_matches = find_group_by_code(db, args.old_code)
    if not old_matches:
        print(f'No group found with code={args.old_code!r}. Nothing to do.')
        sys.exit(1)
    if len(old_matches) > 1:
        print(f'ERROR: {len(old_matches)} groups share code={args.old_code!r} -- refusing to guess.')
        sys.exit(1)
    old_doc = old_matches[0]
    old_data = old_doc.to_dict()
    print(f'Found: groups/{old_doc.id}  name={old_data.get("name")!r}  code={old_data.get("code")!r}')

    new_matches = find_group_by_code(db, args.new_code)
    if new_matches:
        print(f'ERROR: code={args.new_code!r} is already taken by groups/{new_matches[0].id} '
              f'({new_matches[0].to_dict().get("name")!r}). Choose a different code.')
        sys.exit(1)
    print(f'{args.new_code!r} is free.')

    member_count = len(list(db.collection(GROUPS_COLLECTION).document(old_doc.id)
                             .collection('members').stream()))
    print(f'Members staying put (same group doc, no merge needed): {member_count}')

    if not args.apply:
        print(f'\nDRY RUN -- would set groups/{old_doc.id}.code = {args.new_code!r}')
        print('Re-run with --apply to write.')
        return

    db.collection(GROUPS_COLLECTION).document(old_doc.id).update({
        'code': args.new_code,
        'updatedAt': firebase_firestore.SERVER_TIMESTAMP,
    })
    print(f'\nAPPLIED: groups/{old_doc.id}.code = {args.new_code!r}')
    print(f'Old code {args.old_code!r} no longer resolves. Existing {member_count} members unaffected.')


if __name__ == '__main__':
    main()
