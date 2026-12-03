#!/usr/bin/env python3
"""
Restore setlists deleted by a band disband (#427 step 4) from their
deletedSetlists snapshot back to setlists/{id}.
This tool serves historical snapshots only; group deletion no longer deletes setlists.

Select docs with --setlist <id> (repeatable) or --band <bandId> (matches
deletedFrom.bandId). Dry-run by default. --apply to write. Refuses to
overwrite an existing setlists/{id} — prints SKIP and leaves both docs alone.
Every selected restore requires --reviewed-owners owners.json, a reviewed JSON
object mapping document IDs to their snapshot owner UIDs, e.g. {"s0": "uid"}.
Missing, deleted and disabled owners are refused, even with --into-band.
Auth errors abort, and all selected rows are validated before any write.

Historical disbands deleted the band as well as its setlists, so restoring a snapshot
with its original groupId puts the setlist in a band that no longer exists,
where nothing can reach it. --into-band <bandId> repoints groupId at a live
band on the way back in; the tool refuses a band id that does not exist.

Bands/setlists rethink (#560): a group is attached by a
{'kind':'group','id':<bandId>} entry in `shares`, with `groupId` kept this
wave as a mirror of the first group share. --into-band therefore writes both:
the target's group share replaces any group share the snapshot carried (they
point at the disbanded band), while user/link shares survive untouched.

    GOOGLE_APPLICATION_CREDENTIALS=~/.secrets/<sa>.json python3 tools/restore_deleted_setlists.py --band b1
    ... --setlist s0 --setlist s1 --reviewed-owners owners.json --apply
    ... --band b1 --into-band b2 --reviewed-owners owners.json --apply
"""
import argparse
import json
import os
import sys
from pathlib import Path
from google.api_core.exceptions import AlreadyExists

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools.inspect_setlists import require_live_owner, validate_admin_setlist  # noqa: E402


def restorable_body(doc, into_band=None):
    """Strip the two fields disband_band adds before writing the snapshot
    back to setlists/{id}. With into_band, repoint the setlist at a live band —
    a disband takes the band with it, so the recorded groupId is usually
    dangling: `groupId` becomes the target and `shares` gets its group share
    first (the mirror is the first group share, #560). Only the disbanded
    band's group share is dropped (the snapshot's `deletedFrom.bandId` and its
    recorded `groupId`) — the same entry disband strips from setlists it does
    not delete (#566 review 4) — so shares with other live groups and
    user/link shares survive. Pure — no Firestore, no SERVER_TIMESTAMP."""
    out = dict(doc)
    validate_admin_setlist(doc)
    out.pop('deletedFrom', None)
    out.pop('deletedAt', None)
    if 'shares' not in out:
        out['shares'] = [{'kind': 'group', 'id': out['groupId']}] if out.get('groupId') else []
    if into_band:
        dead = {doc.get('groupId'), (doc.get('deletedFrom') or {}).get('bandId')} - {None}
        dead.add(into_band)  # re-added first below; never duplicated
        out['groupId'] = into_band
        existing = doc.get('shares') if isinstance(doc.get('shares'), list) else []
        others = [s for s in existing
                  if not (isinstance(s, dict) and s.get('kind') == 'group' and s.get('id') in dead)]
        out['shares'] = [{'kind': 'group', 'id': into_band}] + others
    validate_admin_setlist(out)
    return out


def get_db(project):
    import firebase_admin
    from firebase_admin import firestore
    if not firebase_admin._apps:
        firebase_admin.initialize_app(options={'projectId': project})
    return firestore.client()


def _select(db, args):
    if args.setlist:
        for sid in args.setlist:
            snap = db.collection('deletedSetlists').document(sid).get()
            if snap.exists:
                yield snap
            else:
                print(f"SKIP  {sid}: no deletedSetlists snapshot")
    elif args.band:
        for snap in db.collection('deletedSetlists').where('deletedFrom.bandId', '==', args.band).stream():
            yield snap
    else:
        sys.exit('Pass --setlist <id> (repeatable) or --band <bandId>.')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--project', default=os.environ.get('GOOGLE_CLOUD_PROJECT', 'jazz-picker'))
    ap.add_argument('--setlist', action='append', help='setlist id to restore (repeatable)')
    ap.add_argument('--band', help='restore every deletedSetlists doc for this bandId')
    ap.add_argument('--into-band', dest='into_band',
                    help='repoint groupId at this (live) band instead of the recorded one')
    ap.add_argument('--apply', action='store_true', help='write the restore (default: dry-run)')
    ap.add_argument('--reviewed-owners', type=Path,
                    help='reviewed JSON object mapping each restore ID to its snapshot owner UID')
    args = ap.parse_args()
    reviewed = json.loads(args.reviewed_owners.read_text()) if args.reviewed_owners else {}
    if not isinstance(reviewed, dict) or any(
        not isinstance(k, str) or not k or not isinstance(v, str) or not v.strip()
        for k, v in reviewed.items()
    ):
        sys.exit('Invalid reviewed owners: expected setlist IDs mapped to nonempty UIDs.')
    if not os.environ.get('GOOGLE_APPLICATION_CREDENTIALS'):
        sys.exit('Set GOOGLE_APPLICATION_CREDENTIALS to a service-account JSON path.')

    from firebase_admin import firestore
    db = get_db(args.project)
    if args.into_band and not db.collection('groups').document(args.into_band).get().exists:
        sys.exit(f'--into-band {args.into_band}: no such band. Restoring into a band that '
                 'does not exist is what this flag is meant to prevent.')
    restored, skipped = 0, 0
    pending = []
    for snap in _select(db, args):
        setlist_id = snap.id
        if db.collection('setlists').document(setlist_id).get().exists:
            skipped += 1
            print(f"SKIP  {setlist_id}: setlists/{setlist_id} already exists")
            continue
        body = restorable_body(snap.to_dict() or {}, args.into_band)
        require_live_owner(body.get('ownerId'))
        if reviewed.get(setlist_id) != body.get('ownerId'):
            sys.exit(f'REFUSE: {setlist_id} owner review required; nothing written')
        body['updatedAt'] = firestore.SERVER_TIMESTAMP
        restored += 1
        name = (snap.to_dict() or {}).get('name')
        into = f" into {args.into_band}" if args.into_band else ''
        print(f"PLAN restore {setlist_id} {name!r}{into}")
        pending.append((setlist_id, body))
    # Validate all selected restores before the first write, including dry run.
    if args.apply:
        for setlist_id, body in pending:
            try:
                db.collection('setlists').document(setlist_id).create(body)
            except AlreadyExists:
                restored -= 1
                skipped += 1
                print(f'SKIP  {setlist_id}: created since preflight; snapshot retained')
                continue
            db.collection('deletedSetlists').document(setlist_id).delete()
            print(f'APPLY restored {setlist_id}')
    mode = 'APPLY' if args.apply else 'DRY-RUN'
    print(f"\n{mode}: {restored} setlists {'restored' if args.apply else 'to restore'}, {skipped} skipped")


if __name__ == '__main__':
    main()
