#!/usr/bin/env python3
"""
Read-only Firestore inspection for setlist data integrity.

Dumps every SetlistItem in the jazz-picker `setlists` collection and reports:
  - Whether `rendition` exists at all
  - rendition.concertKey vs legacy concertKey
  - rendition.octaveOffset vs legacy octaveOffset
  - rendition.options keys vs legacy params keys
  - rendition.lyricsLanguage vs legacy lyricsLanguage

Writes nothing — pure read.

Output modes:
  --summary   (default) one-line-per-setlist count of suspicious items
  --detail    every item dumped, anomalies flagged with ⚠
  --json PATH  also write full structured report to PATH
  --ownership  setlist ownership tally for the bands/setlists rethink
               migration (#560). Reports setlists missing `ownerId`, setlists
               per `groupId`, setlists whose `ownerId` is no longer a member
               of their band, and setlists whose `groupId` points at no band.
               Missing owners require an explicit human review, never a guess
               from membership. Auth is checked for every existing owner;
               deleted/disabled accounts are flagged. An owner outside the
               group is legal. Also reports missing/invalid updatedAt and
               empty/invalid groupId before a migration can hide or lock rows.
               Reads setlists, groups, memberships and Firebase Auth only.

Usage:
    GOOGLE_APPLICATION_CREDENTIALS=path/to/jazz-picker-sa.json \\
        python3 tools/inspect_setlists.py --detail

    # Limit to one setlist by name (case-insensitive substring match):
    python3 tools/inspect_setlists.py --detail --filter Singing

    # Ownership tally (rethink 2a, read-only):
    GOOGLE_APPLICATION_CREDENTIALS=path/to/jazz-picker-sa.json \\
        python3 tools/inspect_setlists.py --ownership

Anomaly definitions (per item):
  - NO_KEY_ANYWHERE: both rendition.concertKey and legacy concertKey are empty/missing
  - MISSING_RENDITION: no rendition field at all (pre-Phase-2 doc)
  - PARTIAL_RENDITION_NO_KEY: rendition exists but its concertKey is empty AND legacy has a value (script-bug shape)
  - LEGACY_PARAMS_NOT_IN_RENDITION: legacy params has keys that aren't represented in rendition.options
"""

import argparse
import json
import os
import sys
from collections import Counter
from datetime import datetime


def init_firestore():
    import firebase_admin
    from firebase_admin import firestore as firebase_firestore
    if not firebase_admin._apps:
        creds_path = os.environ.get('GOOGLE_APPLICATION_CREDENTIALS')
        if not creds_path or not os.path.exists(creds_path):
            print('ERROR: set GOOGLE_APPLICATION_CREDENTIALS to a service-account JSON path', file=sys.stderr)
            sys.exit(2)
        firebase_admin.initialize_app()
    return firebase_firestore.client()


def analyze(item):
    """Return (anomalies: [str], snapshot: dict) for one SetlistItem dict."""
    anomalies = []

    rendition = item.get('rendition') if isinstance(item.get('rendition'), dict) else None
    legacy_key = item.get('concertKey') if isinstance(item.get('concertKey'), str) else ''
    legacy_octave = item.get('octaveOffset')
    legacy_params = item.get('params') if isinstance(item.get('params'), dict) else {}
    legacy_lang = item.get('lyricsLanguage') if isinstance(item.get('lyricsLanguage'), str) else ''

    rend_key = (rendition or {}).get('concertKey', '') if rendition else ''
    rend_octave = (rendition or {}).get('octaveOffset') if rendition else None
    rend_opts = (rendition or {}).get('options') if rendition else None
    rend_lang = (rendition or {}).get('lyricsLanguage') if rendition else ''

    if not rendition:
        anomalies.append('MISSING_RENDITION')
    elif not rend_key and legacy_key:
        anomalies.append('PARTIAL_RENDITION_NO_KEY')

    has_any_key = bool(rend_key) or bool(legacy_key)
    has_params_key = isinstance(legacy_params.get('whatKey'), str) and legacy_params['whatKey']
    if not has_any_key and not has_params_key:
        anomalies.append('NO_KEY_ANYWHERE')

    # Did the migration drop legacy params options that aren't carried in rendition.options?
    RESERVED = {'whatKey', 'lyricsLanguage', 'tempoBpm', 'timeSignature', 'whatClef'}
    legacy_opt_keys = {k for k in legacy_params.keys() if k not in RESERVED}
    rend_opt_keys = set((rend_opts or {}).keys())
    dropped = legacy_opt_keys - rend_opt_keys
    if dropped:
        anomalies.append(f'LEGACY_PARAMS_NOT_IN_RENDITION:{sorted(dropped)}')

    snapshot = {
        'songTitle': item.get('songTitle', ''),
        'position': item.get('position'),
        'rendition.concertKey': rend_key,
        'legacy.concertKey': legacy_key,
        'rendition.octaveOffset': rend_octave,
        'legacy.octaveOffset': legacy_octave,
        'rendition.options.keys': sorted(rend_opt_keys),
        'legacy.params.keys': sorted(legacy_params.keys()),
        'rendition.lyricsLanguage': rend_lang,
        'legacy.lyricsLanguage': legacy_lang,
    }
    return anomalies, snapshot


def owner_status(uid):
    """Auth is authoritative; missing/disabled fail closed, other SDK errors propagate."""
    from firebase_admin import auth
    if not isinstance(uid, str) or not uid.strip():
        return 'MISSING_OR_INVALID_OWNER'
    try:
        user = auth.get_user(uid)
    except auth.UserNotFoundError:
        return 'DELETED_OWNER'
    return 'DISABLED_OWNER' if user.disabled else 'ENABLED'


def require_live_owner(uid):
    status = owner_status(uid)
    if status != 'ENABLED':
        sys.exit(f'REFUSE: owner {uid!r}: {status}; reviewed enabled Auth owner required')


def admin_sharing_issues(data):
    """Collect sharing defects without hiding later defects behind the first one.

    Legacy rows may omit shares; writers introducing them must persist the
    synthesized mirror. This checks shape, not group existence or provenance.
    """
    issues = []
    gid = data.get('groupId')
    if gid is not None and (not isinstance(gid, str) or not gid.strip()):
        issues.append('invalid groupId; reviewed repair required')
    shares = data.get('shares', [{'kind': 'group', 'id': gid}] if gid else [])
    if not isinstance(shares, list):
        return issues + ['shares must be a list']
    if len(shares) > 5:
        issues.append('firestore.rules allows at most 5 shares')
    if any(not isinstance(s, dict) or s.get('kind') not in ('group', 'user', 'link')
           or not isinstance(s.get('id'), str) or not s['id'].strip() for s in shares):
        issues.append('invalid share entry; reviewed repair required')
    if gid is None:
        mirror_ok = not any(isinstance(s, dict) and s.get('kind') == 'group' for s in shares)
    else:
        mirror_ok = (bool(shares) and isinstance(shares[0], dict)
                     and shares[0].get('kind') == 'group' and shares[0].get('id') == gid)
    if not mirror_ok:
        issues.append('groupId must mirror the first group share')
    return issues


def validate_admin_setlist(data):
    """Refuse invalid complete Admin writes, even when sharing is unchanged."""
    issues = admin_sharing_issues(data)
    if issues:
        sys.exit('REFUSE: ' + '; '.join(issues))


def predicted_owner(band):
    """Membership is not ownership authority. Kept for report compatibility."""
    return None, 'review-required' if band.get('members') else 'no-members'


def integrity_issues(data):
    """Integrity findings; NULL_UPDATED_AT is a visible-row warning, not a blocker."""
    issues = []
    if 'updatedAt' not in data:
        issues.append('MISSING_UPDATED_AT')
    elif data['updatedAt'] is None:
        issues.append('NULL_UPDATED_AT')
    elif not isinstance(data['updatedAt'], datetime):
        issues.append('WRONG_UPDATED_AT_TYPE')
    if data.get('groupId') == '':
        issues.append('EMPTY_GROUP_ID')
    elif data.get('groupId') is not None and not isinstance(data['groupId'], str):
        issues.append('INVALID_GROUP_ID')
    return issues


def ownership_tally(setlists, bands, check_owner=None):
    """Pure tally over plain dicts. Nothing here touches Firestore.

    setlists: [{'id', 'name', 'ownerId', 'groupId'}]
    bands:    {groupId: {'name', 'ownerId', 'members': [{'uid', 'joinedAt'}]}}
    """
    missing_owner, owner_not_member, dangling_group = [], [], []
    per_group = Counter()
    fallback_counts = Counter()
    for s in setlists:
        owner = s.get('ownerId') or None
        raw_group = s.get('groupId')
        group = raw_group if isinstance(raw_group, str) and raw_group else None
        per_group[group] += 1
        band = bands.get(group) if group else None
        # `or` rather than dict.get's default: a Firestore doc can carry the
        # `name` key with a None value (not merely a missing key), and the
        # print's `:<40` format blows up on None (review item 9).
        row = {'id': s['id'], 'name': s.get('name') or '<unnamed>', 'ownerId': owner, 'groupId': group}
        if group and band is None:
            dangling_group.append(row)
        if owner is None:
            if group is None:
                uid, reason = None, 'no-group'
            elif band is None:
                uid, reason = None, 'dangling-group'
            else:
                uid, reason = predicted_owner(band)
            fallback_counts[reason] += 1
            missing_owner.append({**row, 'predicted_owner': uid, 'reason': reason})
        elif band is not None and owner not in {m['uid'] for m in band.get('members') or []}:
            owner_not_member.append(row)
    return {
        'total': len(setlists),
        'missing_owner': missing_owner,
        'owner_not_member': owner_not_member,
        'dangling_group': dangling_group,
        'per_group': dict(per_group),
        'fallback_counts': dict(fallback_counts),
        'owner_auth': [{'id': s['id'], 'status': check_owner(s.get('ownerId')) if check_owner else 'UNVERIFIED_OWNER'}
                       for s in setlists],
        'integrity': [{'id': s['id'], 'issues': integrity_issues(s)}
                      for s in setlists if integrity_issues(s)],
    }


def load_bands(db):
    bands = {}
    for doc in db.collection('groups').stream():
        data = doc.to_dict() or {}
        members = [{'uid': m.id, 'joinedAt': (m.to_dict() or {}).get('joinedAt')}
                   for m in doc.reference.collection('members').stream()]
        bands[doc.id] = {'name': data.get('name', '<unnamed>'), 'ownerId': data.get('ownerId'), 'members': members}
    return bands


def print_ownership(tally, bands):
    def band_name(gid):
        if gid is None:
            return '(no group)'
        return bands[gid]['name'] if gid in bands else '(dangling)'

    print()
    for row in tally['owner_auth']:
        print(f"  AUTH {row['id']}: {row['status']}")
    for row in tally['integrity']:
        level = 'BLOCKED' if any(i != 'NULL_UPDATED_AT' for i in row['issues']) else 'WARNING'
        print(f"  {level} {row['id']}: {', '.join(row['issues'])}")
    print('=' * 72)
    print(f"OWNERSHIP ({tally['total']} setlists, {len(bands)} bands)")
    print('=' * 72)
    print()
    print('Setlists per groupId:')
    for gid, n in sorted(tally['per_group'].items(), key=lambda kv: (-kv[1], str(kv[0]))):
        print(f"  {n:>4}  {gid or '-':<22} {band_name(gid)}")
    print()
    print(f"Missing ownerId: {len(tally['missing_owner'])}")
    for s in tally['missing_owner']:
        print(f"  {s['id']:<22} {s['name']:<40} group={s['groupId'] or '-':<22} -> {s['predicted_owner'] or '-'} ({s['reason']})")
    if tally['fallback_counts']:
        print('  by rule: ' + ' '.join(f'{k}={v}' for k, v in sorted(tally['fallback_counts'].items())))
    print()
    print(f"ownerId no longer a member of its band: {len(tally['owner_not_member'])}")
    for s in tally['owner_not_member']:
        print(f"  {s['id']:<22} {s['name']:<40} owner={s['ownerId']} group={s['groupId']} ({band_name(s['groupId'])})")
    print()
    print(f"groupId points at no band: {len(tally['dangling_group'])}")
    for s in tally['dangling_group']:
        print(f"  {s['id']:<22} {s['name']:<40} group={s['groupId']}")
    print()


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--detail', action='store_true', help='dump every item')
    p.add_argument('--filter', help='case-insensitive substring match on setlist name')
    p.add_argument('--json', help='write full report to this path')
    p.add_argument('--ownership', action='store_true', help='ownership tally for the rethink migration (#560)')
    args = p.parse_args()

    db = init_firestore()

    if args.ownership:
        rows = [{**(d.to_dict() or {}), 'id': d.id}
                for d in db.collection('setlists').stream()]
        bands = load_bands(db)
        tally = ownership_tally(rows, bands, check_owner=owner_status)
        # Write --json before the console print (review item 9): a print
        # failure on an anomalous row must not lose the report that was
        # already computed.
        if args.json:
            with open(args.json, 'w') as f:
                json.dump({'ownership': tally, 'bands': {k: v['name'] for k, v in bands.items()}}, f, indent=2, default=str)
            print(f'Wrote ownership report to {args.json}', file=sys.stderr)
        print_ownership(tally, bands)
        return

    snapshots = list(db.collection('setlists').stream())
    print(f'Fetched {len(snapshots)} setlists from Firestore', file=sys.stderr)

    overall_counter = Counter()
    report = []

    for doc in snapshots:
        data = doc.to_dict() or {}
        name = data.get('name', '<unnamed>')
        if args.filter and args.filter.lower() not in name.lower():
            continue
        items = data.get('items') or []
        per_setlist_counter = Counter()
        item_reports = []
        for idx, item in enumerate(items):
            if not isinstance(item, dict):
                continue
            anomalies, snap = analyze(item)
            for tag in anomalies:
                short = tag.split(':')[0]
                per_setlist_counter[short] += 1
                overall_counter[short] += 1
            item_reports.append({'idx': idx, 'anomalies': anomalies, **snap})
        report.append({
            'id': doc.id,
            'name': name,
            'item_count': len(items),
            'anomaly_counts': dict(per_setlist_counter),
            'items': item_reports,
        })

    # Console output
    print()
    print('=' * 72)
    print(f'SUMMARY ({len(report)} setlists)')
    print('=' * 72)
    for s in sorted(report, key=lambda x: x['name'].lower()):
        flags = s['anomaly_counts']
        flag_str = ' '.join(f'{k}={v}' for k, v in sorted(flags.items())) or 'clean'
        print(f"  {s['name']:<40} items={s['item_count']:>3}  {flag_str}")

    print()
    print('OVERALL:', dict(overall_counter) or 'clean')
    print()

    if args.detail:
        print('=' * 72)
        print('DETAIL')
        print('=' * 72)
        for s in sorted(report, key=lambda x: x['name'].lower()):
            print()
            print(f"### {s['name']} ({s['id']})")
            for it in s['items']:
                marker = '  ⚠ ' if it['anomalies'] else '    '
                tags = ' '.join(it['anomalies'])
                print(f"{marker}[{it['idx']:>2}] {it['songTitle']:<40} key='{it['rendition.concertKey']}'/'{it['legacy.concertKey']}' oct={it['rendition.octaveOffset']}/{it['legacy.octaveOffset']} opts={it['rendition.options.keys']}/{it['legacy.params.keys']} {tags}")

    if args.json:
        with open(args.json, 'w') as f:
            json.dump({'summary': dict(overall_counter), 'setlists': report}, f, indent=2, default=str)
        print(f'Wrote full report to {args.json}', file=sys.stderr)


if __name__ == '__main__':
    main()
