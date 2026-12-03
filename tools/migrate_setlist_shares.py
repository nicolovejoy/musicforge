#!/usr/bin/env python3
"""Backfill setlist shares only after a complete, reviewed ownership audit.

Dry-run by default; --apply writes. --reviewed-owners is a JSON object mapping
each legacy setlist document ID to its reviewed owner UID. Already-migrated
rows need no review entry but still require enabled Auth ownership. It is an explicit
human decision, not generated from group membership. Existing owners cannot be
changed here; missing owners can be filled from that review. Every resulting
owner must have an enabled Firebase Auth account at run time.

Missing/invalid timestamps, empty/dangling groups, conflicting shares and
unresolved owners block the ENTIRE apply before any write. Repair these under
a separate reviewed operation. --allow-dangling has been removed: writing []
locks ordinary updates, and removing groupId changes access under old rules.

No updatedAt is changed. Run under the cutover write fence and repeat the audit
before reopening; this tool does not fence clients or provide rollback.
"""
import argparse
import json
import os
import sys
from dataclasses import dataclass, field
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools.inspect_setlists import integrity_issues, owner_status, load_bands, admin_sharing_issues  # noqa: E402

PLAN, SKIP, CONFLICT, DANGLING, BLOCKED = 'PLAN', 'SKIP', 'CONFLICT', 'DANGLING', 'BLOCKED'


def group_share(group_id):
    return {'kind': 'group', 'id': group_id}


@dataclass(frozen=True)
class SetlistPlan:
    action: str
    group_id: str | None
    shares: list
    existing_shares: object
    owner_id: str | None
    owner_reason: str
    writes_owner: bool = False
    note: str = ''
    fields: dict = field(default_factory=dict)


def plan_setlist(data, band, *, reviewed_owner=None, auth_status='UNVERIFIED_OWNER'):
    """Pure plan; callers must supply the review and independently checked Auth state."""
    group_id = data.get('groupId')
    existing = data.get('shares')
    owner = data.get('ownerId')
    candidate = owner if owner not in (None, '') else reviewed_owner
    reason = 'existing' if owner not in (None, '') else 'reviewed'
    planned = [group_share(group_id)] if group_id else []
    sharing_issues = admin_sharing_issues(data) if 'shares' in data else []
    conflict = None
    if sharing_issues:
        conflict = ('CONFLICT: ' + '; '.join(sharing_issues)
                    + '; in a separate reviewed repair, preserve intended grants, '
                    'use at most 5 valid shares and align groupId with the first group share '
                    '(or remove groupId when there are no group shares)')
    migrated = 'shares' in data and conflict is None and owner not in (None, '')
    findings = integrity_issues(data)
    warnings = [i for i in findings if i == 'NULL_UPDATED_AT']
    issues = [i for i in findings if i != 'NULL_UPDATED_AT']
    if not isinstance(candidate, str) or not candidate.strip():
        issues.append('MISSING_OR_INVALID_OWNER')
    if (not migrated and not reviewed_owner) or (reviewed_owner is not None and candidate != reviewed_owner):
        issues.append('OWNER_REVIEW_REQUIRED')
    if auth_status != 'ENABLED':
        issues.append(auth_status)
    dangling = isinstance(group_id, str) and bool(group_id) and band is None
    notes = list(dict.fromkeys(issues))
    if dangling:
        notes.append(f'DANGLING: groupId {group_id} names no group; restore the intended '
                     'group or separately review detachment and its access change')
    if conflict:
        notes.append(conflict)
    if issues or dangling or conflict:
        action = BLOCKED if issues else DANGLING if dangling else CONFLICT
        return SetlistPlan(action, group_id, planned, existing, candidate, reason,
                           note='; '.join(notes + warnings))
    writes_owner = owner in (None, '')
    if migrated:
        return SetlistPlan(SKIP, group_id, existing, existing, candidate, reason, note=', '.join(['already migrated'] + warnings))
    if 'shares' in data:
        planned = existing
    fields = {'shares': planned}
    if writes_owner:
        fields['ownerId'] = candidate
    return SetlistPlan(PLAN, group_id, planned, existing, candidate, reason,
                       writes_owner=writes_owner, fields=fields, note=', '.join(warnings))


def format_shares(shares):
    if shares is None:
        return '(none)'
    if not isinstance(shares, list):
        return '(invalid shares)'
    return '[' + ', '.join(f"{s.get('kind')}:{s.get('id')}" if isinstance(s, dict)
                           else '(invalid share)' for s in shares) + ']'


def format_line(setlist_id, name, plan, apply_mode):
    action = 'APPLY' if apply_mode and plan.action == PLAN else plan.action
    line = (f"{action:<8} {setlist_id} {name!r} group={plan.group_id!r} "
            f"shares={format_shares(plan.shares)} owner={plan.owner_id!r} ({plan.owner_reason})")
    if plan.note:
        line += f" — {plan.note}"
    if 'CONFLICT:' in plan.note:
        line += f" was={format_shares(plan.existing_shares)}"
    return line


def get_db(project):
    import firebase_admin
    from firebase_admin import firestore
    if not firebase_admin._apps:
        firebase_admin.initialize_app(options={'projectId': project})
    return firestore.client()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--project', default=os.environ.get('GOOGLE_CLOUD_PROJECT', 'jazz-picker'))
    ap.add_argument('--apply', action='store_true', help='write after every row passes preflight')
    ap.add_argument('--reviewed-owners', type=Path, help='reviewed JSON object: setlist ID -> enabled owner UID')
    args = ap.parse_args()
    reviewed = json.loads(args.reviewed_owners.read_text()) if args.reviewed_owners else {}
    if not isinstance(reviewed, dict) or any(
        not isinstance(k, str) or not k or not isinstance(v, str) or not v.strip()
        for k, v in reviewed.items()
    ):
        sys.exit('Invalid reviewed owners: expected an object mapping setlist IDs to nonempty UIDs.')
    if not os.environ.get('GOOGLE_APPLICATION_CREDENTIALS'):
        sys.exit('Set GOOGLE_APPLICATION_CREDENTIALS to a service-account JSON path.')
    db = get_db(args.project)
    bands = load_bands(db)
    plans = []
    states = {}
    for snap in db.collection('setlists').stream():
        data = snap.to_dict() or {}
        uid = data.get('ownerId')
        if uid in (None, ''):
            uid = reviewed.get(snap.id)
        # Invalid values are classified without sending them to the Auth SDK.
        if not isinstance(uid, str) or not uid.strip():
            status = 'MISSING_OR_INVALID_OWNER'
        else:
            if uid not in states:
                states[uid] = owner_status(uid)
            status = states[uid]
        gid = data.get('groupId')
        plan = plan_setlist(data, bands.get(gid) if isinstance(gid, str) else None,
                            reviewed_owner=reviewed.get(snap.id), auth_status=status)
        plans.append((snap, data, plan))
        print(format_line(snap.id, data.get('name') or '<unnamed>', plan, False))
    blocked = sum(p.action not in (PLAN, SKIP) for _, _, p in plans)
    if blocked:
        sys.exit(f'CUTOVER BLOCKED: {blocked} unresolved setlists; nothing written.')
    for snap, data, plan in plans:
        if args.apply and plan.fields:
            snap.reference.update(plan.fields)
            print(format_line(snap.id, data.get('name') or '<unnamed>', plan, True))
    count = sum(p.action == PLAN for _, _, p in plans)
    mode = 'APPLY' if args.apply else 'DRY-RUN'
    print(f"{mode}: {count} setlists {'updated' if args.apply else 'to update'}, "
          f"{len(plans) - count} already migrated; all owners enabled, legacy changes reviewed.")


if __name__ == '__main__':
    main()
