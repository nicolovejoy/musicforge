#!/usr/bin/env python3
"""
Rename a band (the `name` field on a `groups/{id}` doc).

Renaming in place keeps every membership, setlist, and join code intact —
only the display name changes. Same pattern as update_band_join_code.py.

Usage:
    GOOGLE_APPLICATION_CREDENTIALS=~/.secrets/<sa>.json \
    python3 tools/update_band_name.py --old-name "Testing time" --new-name "Test Band"
    # add --apply to write; dry-run by default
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


def find_group_by_name(db, name: str):
    docs = list(db.collection(GROUPS_COLLECTION).where('name', '==', name).limit(2).stream())
    return docs


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--old-name', required=True)
    parser.add_argument('--new-name', required=True)
    parser.add_argument('--project', default=os.environ.get('GOOGLE_CLOUD_PROJECT', 'jazz-picker'))
    parser.add_argument('--apply', action='store_true', help='Write the change (default: dry-run)')
    args = parser.parse_args()

    if not os.environ.get('GOOGLE_APPLICATION_CREDENTIALS'):
        sys.exit('GOOGLE_APPLICATION_CREDENTIALS must point to a service account JSON.')

    db = get_db(args.project)

    matches = find_group_by_name(db, args.old_name)
    if not matches:
        sys.exit(f'No band named {args.old_name!r} found.')
    if len(matches) > 1:
        sys.exit(f'Multiple bands named {args.old_name!r}; refusing. Rename by doc id instead.')

    collision = find_group_by_name(db, args.new_name)
    if collision:
        sys.exit(f'A band named {args.new_name!r} already exists ({collision[0].id}); refusing.')

    doc = matches[0]
    data = doc.to_dict()
    members = list(db.collection(GROUPS_COLLECTION).document(doc.id).collection('members').stream())
    print(f'Band {doc.id}: name={data.get("name")!r} code={data.get("code")!r} '
          f'members={len(members)}')
    print(f'Would rename -> {args.new_name!r}')

    if not args.apply:
        print('Dry-run only. Re-run with --apply to write.')
        return

    db.collection(GROUPS_COLLECTION).document(doc.id).update({'name': args.new_name})
    print(f'APPLIED: {args.old_name!r} -> {args.new_name!r} ({doc.id})')


if __name__ == '__main__':
    main()
