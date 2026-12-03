#!/usr/bin/env python3
"""
Backfill groups/{id}.ownerId for bands created before 2026-09-06 (#427 step 3).

Owner = the uid whose auditLog 'member_joined' entry carries metadata.isCreator,
if they are still a member; else the earliest-joined admin; else the earliest-
joined member. Bands with no members are reported and skipped.

Dry-run by default. --apply to write. Nico runs --apply.

    GOOGLE_APPLICATION_CREDENTIALS=~/.secrets/<sa>.json python3 tools/backfill_band_owner.py
    ... --apply
"""
import argparse
import os
import sys
from datetime import datetime, timezone

FAR_FUTURE = datetime(9999, 1, 1, tzinfo=timezone.utc)


def _joined(m):
    j = m.get('joinedAt')
    return j if isinstance(j, datetime) else FAR_FUTURE


def choose_owner(members, audit_entries):
    uids = {m['uid'] for m in members}
    if not uids:
        return None, 'no-members'
    for e in audit_entries:
        if e.get('action') == 'member_joined' and (e.get('metadata') or {}).get('isCreator'):
            if e.get('actorId') in uids:
                return e['actorId'], 'creator-audit'
    admins = sorted((m for m in members if m.get('role') == 'admin'), key=_joined)
    if admins:
        return admins[0]['uid'], 'earliest-admin'
    everyone = sorted(members, key=_joined)
    return everyone[0]['uid'], 'earliest-member'


def get_db(project):
    import firebase_admin
    from firebase_admin import firestore
    if not firebase_admin._apps:
        firebase_admin.initialize_app(options={'projectId': project})
    return firestore.client()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--project', default=os.environ.get('GOOGLE_CLOUD_PROJECT', 'jazz-picker'))
    ap.add_argument('--apply', action='store_true', help='write ownerId (default: dry-run)')
    args = ap.parse_args()
    if not os.environ.get('GOOGLE_APPLICATION_CREDENTIALS'):
        sys.exit('Set GOOGLE_APPLICATION_CREDENTIALS to a service-account JSON path.')

    from firebase_admin import firestore
    db = get_db(args.project)
    planned, skipped, already = 0, 0, 0
    for band in db.collection('groups').stream():
        data = band.to_dict() or {}
        if data.get('ownerId'):
            already += 1
            continue
        members = [{'uid': m.id, 'role': (m.to_dict() or {}).get('role'), 'joinedAt': (m.to_dict() or {}).get('joinedAt')}
                   for m in band.reference.collection('members').stream()]
        audit = [e.to_dict() for e in db.collection('auditLog').where('groupId', '==', band.id).stream()]
        uid, reason = choose_owner(members, audit)
        if uid is None:
            skipped += 1
            print(f"SKIP  {band.id}  {data.get('name')!r}: {reason}")
            continue
        planned += 1
        print(f"{'APPLY' if args.apply else 'PLAN '} {band.id}  {data.get('name')!r}: ownerId={uid} ({reason}, {len(members)} members)")
        if args.apply:
            band.reference.update({'ownerId': uid, 'updatedAt': firestore.SERVER_TIMESTAMP})
    mode = 'APPLY' if args.apply else 'DRY-RUN'
    print(f"\n{mode}: {planned} bands {'updated' if args.apply else 'to update'}, {already} already had ownerId, {skipped} skipped")


if __name__ == '__main__':
    main()
