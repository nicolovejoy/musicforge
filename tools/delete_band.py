#!/usr/bin/env python3
"""
Delete a band outright: the groups/{id} doc, its members subcollection, and
each member's users/{uid}.groups array entry. Refuses if the band still has
setlists (delete or re-home those first — they'd be orphaned otherwise).

The in-app delete only works for a sole-member band; this tool exists for
the admin case where a defunct band still has stale memberships.

Usage:
    GOOGLE_APPLICATION_CREDENTIALS=~/.secrets/<sa>.json \
    python3 tools/delete_band.py --name "Esalen"
    # add --apply to write; dry-run (prints members + setlist count) by default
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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--name', required=True)
    parser.add_argument('--project', default=os.environ.get('GOOGLE_CLOUD_PROJECT', 'jazz-picker'))
    parser.add_argument('--apply', action='store_true', help='Write the deletion (default: dry-run)')
    args = parser.parse_args()

    if not os.environ.get('GOOGLE_APPLICATION_CREDENTIALS'):
        sys.exit('GOOGLE_APPLICATION_CREDENTIALS must point to a service account JSON.')

    db = get_db(args.project)

    matches = list(db.collection(GROUPS_COLLECTION).where('name', '==', args.name).limit(2).stream())
    if not matches:
        sys.exit(f'No band named {args.name!r} found.')
    if len(matches) > 1:
        sys.exit(f'Multiple bands named {args.name!r}; refusing. Delete by doc id instead.')

    doc = matches[0]
    data = doc.to_dict()
    group_ref = db.collection(GROUPS_COLLECTION).document(doc.id)
    members = list(group_ref.collection('members').stream())
    setlists = list(db.collection('setlists').where('groupId', '==', doc.id).stream())

    print(f'Band {doc.id}: name={data.get("name")!r} code={data.get("code")!r}')
    print(f'  members ({len(members)}):')
    for m in members:
        md = m.to_dict()
        print(f'    - uid={m.id} displayName={md.get("displayName")!r} role={md.get("role")!r}')
    print(f'  setlists: {len(setlists)}')

    if setlists:
        for s in setlists:
            print(f'    - {s.id}: {s.to_dict().get("name")!r}')
        sys.exit('Band still has setlists; refusing. Delete or re-home them first.')

    if not args.apply:
        print('Dry-run only. Re-run with --apply to delete the band, its member docs,')
        print('and remove the group from each member\'s users/{uid}.groups array.')
        return

    for m in members:
        db.collection('users').document(m.id).update({
            'groups': firebase_firestore.ArrayRemove([doc.id]),
            'updatedAt': firebase_firestore.SERVER_TIMESTAMP,
        })
        m.reference.delete()
        print(f'  removed membership: {m.id}')
    group_ref.delete()
    print(f'APPLIED: deleted band {args.name!r} ({doc.id})')


if __name__ == '__main__':
    main()
