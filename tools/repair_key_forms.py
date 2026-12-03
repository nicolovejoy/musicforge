#!/usr/bin/env python3
"""
Repair non-canonical key forms in prod Firestore (#240 phase 3).

A musical key has two spellings and both were written to the SAME fields: API
form ('ef', 'efm') and chart form ('Eb', 'Ebm'), plus barstock word forms
('F min'). Canonical storage form is API form. Reads have been tolerant since
phase 1 and every write site has normalized since phase 2 — this sweeps up
what is already stored.

Repaired:
    users/{uid}.preferredKeys.{songID}   and  .{title}   — BOTH dual-write
                                          halves, or the songID-first read
                                          fallback resurrects the stale one
                                          (#223).
    setlists/{id}.items[i].rendition.concertKey
    setlists/{id}.items[i].params.whatKey
    setlists/{id}.items[i].concertKey     (legacy flat field)
    setlists/{id}.items[i].edition.concertKey
                                          (the book-projected Edition. Ruled
                                          2026-09-04: canonical storage form
                                          applies to EVERY stored key field.
                                          Repairing it only respells the key —
                                          the Edition's pitch is unchanged, so
                                          the Overlay staleness rule in
                                          docs/edition-overlay-model.md is
                                          unaffected.)
    publishedSongs/{id}.defaultKey        where format == 'barstock'
    derivedCharts/{id}.defaultKey

NEVER touched:
    Any history collection — history is a log (feedback_history_is_a_log.md).
    A barstock doc's chartContent `Key:` header — authored chart form, by
    ruling. Only defaultKey is repaired.

Dry-run by default. --apply requires --backup and is run by Nico, never by an
agent.

A failed --apply is safe to re-run: the repair is idempotent
(normalize_lily_key is idempotent, so a value this tool has already repaired
plans no further change), so re-running after a mid-loop failure only
re-writes documents that still have non-canonical fields.

Run --apply when nobody is editing setlists. Firestore cannot patch one
element of an array, so a setlist repair replaces the WHOLE items array in a
single update, built from a snapshot read taken at the start of the run — a
setlist edited concurrently during the run can have its edit clobbered by
that replacement. This is a known lost-update window, accepted for a one-off
tool; it is not guarded by a transaction or a re-read-and-compare.

Usage:
    python3 tools/repair_key_forms.py
    python3 tools/repair_key_forms.py --collection prefs
    python3 tools/repair_key_forms.py --backup tools/snapshots/keyforms-pre-repair-2026-09-04.json --apply

Requires:
    GOOGLE_APPLICATION_CREDENTIALS, GOOGLE_CLOUD_PROJECT=jazz-picker
"""

import argparse
import copy
import json
import os
import sys
from collections import namedtuple
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from transpose_chart import normalize_lily_key  # noqa: E402

COLLECTIONS = ('prefs', 'setlists', 'published', 'derived')

# `raw_key` carries the untouched Firestore map key for preferredKeys entries
# (a song title may contain dots and must never be interpolated into a dotted
# field path), and is None for every other path. All four fields are always
# passed explicitly — no defaults, so a miswired construction fails loudly.
Change = namedtuple('Change', 'path raw_key old new')


def is_api_form(value):
    """True when a value is already in canonical API form.

    Used by the dry-run verification: every right-hand side in the log must
    satisfy this. Defined above repair_value because repair_value's own
    output guard depends on it.
    """
    return isinstance(value, str) and value != '' and normalize_lily_key(value) == value


def repair_value(value):
    """Canonical form of one stored key, or None when nothing should change.

    None for non-strings, blanks, values that are already canonical, and any
    input whose normalized form is_api_form would itself reject (e.g. 'm' and
    'maj' both normalize to '' — a bare mode marker with no root). This
    function never returns a value is_api_form would reject: the two
    predicates always agree, so nothing repair_value proposes can fail the
    write-time verify. normalize_lily_key is mode-preserving and idempotent,
    so a second run over a repaired database returns None for everything.
    """
    if not isinstance(value, str) or not value.strip():
        return None
    canonical = normalize_lily_key(value)
    if not canonical or not is_api_form(canonical):
        return None          # never write a value the verifier would reject
    return None if canonical == value else canonical


def plan_prefs(uid, pref_map):
    """Changes for one user's preferredKeys map. Both dual-write halves."""
    if not isinstance(pref_map, dict):
        return []
    changes = []
    for raw_key, value in pref_map.items():
        new = repair_value(value)
        if new is None:
            continue
        changes.append(Change(
            path=f'users/{uid}.preferredKeys[{raw_key}]',
            raw_key=raw_key, old=value, new=new))
    return changes


def plan_setlist(setlist_id, items):
    """(new_items, changes) for one setlist's items array.

    All four key fields (rendition.concertKey, params.whatKey, the legacy flat
    concertKey, and the book-projected edition.concertKey) are rewritten by
    replacing the WHOLE items array in a single update, as
    tools/migrate_setlist_renditions.py:258 does — Firestore cannot patch an
    array element in place.
    """
    if not isinstance(items, list):
        return items, []
    new_items = copy.deepcopy(items)
    changes = []
    for i, item in enumerate(new_items):
        if not isinstance(item, dict):
            continue
        rendition = item.get('rendition')
        if isinstance(rendition, dict):
            new = repair_value(rendition.get('concertKey'))
            if new is not None:
                changes.append(Change(
                    path=f'setlists/{setlist_id}.items[{i}].rendition.concertKey',
                    raw_key=None, old=rendition['concertKey'], new=new))
                rendition['concertKey'] = new
        params = item.get('params')
        if isinstance(params, dict):
            new = repair_value(params.get('whatKey'))
            if new is not None:
                changes.append(Change(
                    path=f'setlists/{setlist_id}.items[{i}].params.whatKey',
                    raw_key=None, old=params['whatKey'], new=new))
                params['whatKey'] = new
        edition = item.get('edition')
        if isinstance(edition, dict):
            new = repair_value(edition.get('concertKey'))
            if new is not None:
                changes.append(Change(
                    path=f'setlists/{setlist_id}.items[{i}].edition.concertKey',
                    raw_key=None, old=edition['concertKey'], new=new))
                edition['concertKey'] = new
        new = repair_value(item.get('concertKey'))
        if new is not None:
            changes.append(Change(
                path=f'setlists/{setlist_id}.items[{i}].concertKey',
                raw_key=None, old=item['concertKey'], new=new))
            item['concertKey'] = new
    return (new_items if changes else items), changes


def plan_scalar_field(collection, doc_id, doc, field):
    """Changes for one top-level string field on one document."""
    if not isinstance(doc, dict):
        return []
    new = repair_value(doc.get(field))
    if new is None:
        return []
    return [Change(path=f'{collection}/{doc_id}.{field}',
                   raw_key=None, old=doc[field], new=new)]


def format_change(change):
    """One log line, printed in dry-run and apply alike.

    The path is left-padded to 52 chars, then always one literal space, then
    'old' -> 'new'. Not shown as a literal example here — the exact gap
    depends on the path's length relative to the 52-char pad, and a real uid
    can push a path past it — but the space before the arrow is always
    present, so paths of any length stay visually separated from the values.
    """
    return f'{change.path:<52} {change.old!r} -> {change.new!r}'


def _jsonable(value):
    """Make Firestore values JSON-serializable for the snapshot file."""
    if hasattr(value, 'isoformat'):
        return value.isoformat()
    if isinstance(value, dict):
        return {k: _jsonable(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_jsonable(v) for v in value]
    return value


def _read_back(fresh, change):
    """The value now stored at `change.path`, or None if it cannot be found.

    Runs only under --apply, against prod, after the write has already
    landed — so a structural surprise here (a setlist edited concurrently,
    shortening its items array; an intermediate node that turned out not to
    be a dict) must yield None, which the caller already turns into a clean
    MISMATCH line, rather than raise and abort mid-verify with writes already
    committed.
    """
    if change.raw_key is not None:
        try:
            return (fresh.get('preferredKeys') or {}).get(change.raw_key)
        except (AttributeError, TypeError):
            return None
    if '.items[' in change.path:
        try:
            index = int(change.path.split('.items[')[1].split(']')[0])
            tail = change.path.split(']', 1)[1].lstrip('.')   # e.g. 'params.whatKey'
            node = (fresh.get('items') or [])[index]
            for part in tail.split('.')[:-1]:
                node = node.get(part) or {}
            return node.get(tail.split('.')[-1])
        except (IndexError, AttributeError, TypeError):
            return None
    try:
        return fresh.get(change.path.rsplit('.', 1)[-1])
    except (AttributeError, TypeError):
        return None


def _write_snapshot(path, collected):
    payload = {
        'exportedAt': datetime.now(timezone.utc).isoformat(),
        'collections': {
            name: [{'id': doc_id, 'data': _jsonable(data)} for doc_id, data in docs]
            for name, docs in collected.items()
        },
    }
    os.makedirs(os.path.dirname(os.path.abspath(path)) or '.', exist_ok=True)
    with open(path, 'w') as fh:
        json.dump(payload, fh, indent=2, default=str)
    return payload['exportedAt']


def main():
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--collection', default='all',
                        choices=('all',) + COLLECTIONS,
                        help='limit the sweep to one collection (default: all)')
    parser.add_argument('--backup', metavar='PATH',
                        help='write a JSON snapshot of every scanned document '
                             'before any write. Required by --apply.')
    parser.add_argument('--apply', action='store_true',
                        help='write the repairs (default: dry-run)')
    args = parser.parse_args()

    if args.apply and not args.backup:
        sys.exit('--apply requires --backup PATH (snapshot first, always).')

    if not os.environ.get('GOOGLE_APPLICATION_CREDENTIALS'):
        sys.exit('GOOGLE_APPLICATION_CREDENTIALS must point to a service account JSON.')

    import firebase_admin
    from firebase_admin import firestore as firebase_firestore
    from google.cloud.firestore_v1.field_path import FieldPath

    project = os.environ.get('GOOGLE_CLOUD_PROJECT', 'jazz-picker')
    if not firebase_admin._apps:
        firebase_admin.initialize_app(options={'projectId': project})
    db = firebase_firestore.client()

    wanted = COLLECTIONS if args.collection == 'all' else (args.collection,)
    mode = 'APPLY' if args.apply else 'DRY RUN'
    print(f'Mode: {mode}   project: {project}   collections: {", ".join(wanted)}\n')

    # --- read everything first, so the snapshot precedes every write ---------
    collected = {}
    if 'prefs' in wanted:
        collected['users'] = [(d.id, d.to_dict() or {})
                              for d in db.collection('users').stream()]
    if 'setlists' in wanted:
        collected['setlists'] = [(d.id, d.to_dict() or {})
                                 for d in db.collection('setlists').stream()]
    if 'published' in wanted:
        collected['publishedSongs'] = [
            (d.id, d.to_dict() or {})
            for d in db.collection('publishedSongs').where('format', '==', 'barstock').stream()]
    if 'derived' in wanted:
        collected['derivedCharts'] = [(d.id, d.to_dict() or {})
                                      for d in db.collection('derivedCharts').stream()]

    if args.backup:
        exported_at = _write_snapshot(args.backup, collected)
        print(f'Snapshot written: {args.backup}  (exportedAt {exported_at})\n')
    elif args.apply:
        sys.exit('internal: --apply reached without a snapshot')

    # --- plan ---------------------------------------------------------------
    per_collection = {}       # name -> [Change]
    doc_writes = []           # (doc_ref, update_dict, [Change])
    docs_scanned = 0

    for uid, data in collected.get('users', []):
        docs_scanned += 1
        changes = plan_prefs(uid, data.get('preferredKeys'))
        if not changes:
            continue
        update = {FieldPath('preferredKeys', c.raw_key).to_api_repr(): c.new for c in changes}
        doc_writes.append((db.collection('users').document(uid), update, changes))
        per_collection.setdefault('users', []).extend(changes)

    for setlist_id, data in collected.get('setlists', []):
        docs_scanned += 1
        new_items, changes = plan_setlist(setlist_id, data.get('items') or [])
        if not changes:
            continue
        doc_writes.append((db.collection('setlists').document(setlist_id),
                           {'items': new_items}, changes))
        per_collection.setdefault('setlists', []).extend(changes)

    for name, collection, field in (('publishedSongs', 'publishedSongs', 'defaultKey'),
                                    ('derivedCharts', 'derivedCharts', 'defaultKey')):
        for doc_id, data in collected.get(name, []):
            docs_scanned += 1
            changes = plan_scalar_field(name, doc_id, data, field)
            if not changes:
                continue
            doc_writes.append((db.collection(collection).document(doc_id),
                               {field: changes[0].new}, changes))
            per_collection.setdefault(name, []).extend(changes)

    # --- log ----------------------------------------------------------------
    for _, _, changes in doc_writes:
        for change in changes:
            print(format_change(change))

    total_fields = sum(len(v) for v in per_collection.values())
    print()
    for name in ('users', 'setlists', 'publishedSongs', 'derivedCharts'):
        if name in collected:
            print(f'  {name:<16}{len(collected[name]):>5} docs   '
                  f'{len(per_collection.get(name, [])):>4} fields')
    verb = 'fields changed' if args.apply else 'fields would change'
    print(f'\n{mode}: {len(collected)} collections scanned, {docs_scanned} docs, '
          f'{total_fields} {verb}')

    if not args.apply:
        print('\nDry run only — re-run with --backup PATH --apply to write.')
        return

    # --- write --------------------------------------------------------------
    for n, (doc_ref, update, _) in enumerate(doc_writes, 1):
        doc_ref.update(update)
        print(f'  wrote {n}/{len(doc_writes)}  {doc_ref.path}', flush=True)
    print(f'\nWrote {len(doc_writes)} documents.')

    # --- verify: re-read every document written and re-run the comparison ----
    verified = 0
    mismatches = []
    for doc_ref, _, changes in doc_writes:
        fresh = doc_ref.get().to_dict() or {}
        for change in changes:
            got = _read_back(fresh, change)
            if got == change.new and is_api_form(got):
                verified += 1
            else:
                mismatches.append(f'{change.path}: read back {got!r}, wanted {change.new!r}')

    print(f'verify: {verified}/{total_fields} fields read back canonical')
    if mismatches:
        for line in mismatches:
            print(f'  MISMATCH {line}')
        sys.exit(1)


if __name__ == '__main__':
    main()
