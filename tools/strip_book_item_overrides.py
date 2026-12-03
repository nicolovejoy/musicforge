#!/usr/bin/env python3
"""
Strip shared key overrides from book-bound setlist items (#300).

Book-bound setlists (`sourceBook` set — #207) project membership, order, and
keys straight from the book; each item carries an `edition` basis snapshot
({concertKey, options}) written by tools/book_projection.py so the next
projection can tell a user override from a stale edition value (see
docs/edition-overlay-model.md).

Per #300, key overrides on book-bound items are moving off the shared item
(`rendition.concertKey`) onto per-user preferences. Some book-bound items
already carry a shared override written before that decision (e.g. smoke
tests on "Happy Campers Book") — this tool finds them and, on --apply, resets
`rendition.concertKey` back to `edition.concertKey` so every user starts from
the clean book key again.

Scope, deliberately narrow:
  - Only `rendition.concertKey` is ever written. Octave (`rendition.
    octaveOffset`) and tempo (`rendition.tempoBpm`) overrides are REPORTED
    only — #300's octave handling is still an open question for Eric, and
    tempo was never in scope.
  - Key comparison is form-tolerant (API form vs chart form; see
    transpose_chart.normalize_lily_key, #240's canonical primitive) — a key
    that differs only in spelling is a "matches edition" case, not an
    override to clear.
  - Items with no `edition` snapshot at all can't be told apart from a
    pre-#207 item that was never projected — reported as a distinct
    NO_EDITION category and never planned for a clear.

Storage shape: setlist items are one array field on the setlist doc (see
tools/book_to_setlist.py's project_to_firestore and
frontend/src/services/setlistFirestoreService.ts) — there is no per-item
document or FieldPath-addressable array slot in Firestore, so a clear is a
read-modify-write of the WHOLE `items` array, same pattern book_to_setlist.py
uses. Only setlist docs with at least one item actually changing are written.

Dry-run by default (report only, no writes). --apply to write.

Usage:
    python3 tools/strip_book_item_overrides.py            # dry-run
    python3 tools/strip_book_item_overrides.py --apply    # write
    python3 tools/strip_book_item_overrides.py --setlist-id ID  # limit to one

Requires:
    GOOGLE_APPLICATION_CREDENTIALS, GOOGLE_CLOUD_PROJECT=jazz-picker
"""

import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from transpose_chart import normalize_lily_key  # noqa: E402


def _form(key):
    """Form-tolerant normalization for comparison. '' for empty/missing."""
    if not key:
        return ''
    return normalize_lily_key(key)


def classify_key(rendition_key, edition):
    """Pure. Classify one item's rendition.concertKey against its edition
    basis. Returns one of:

      'no_override'       rendition_key empty/missing -- nothing to report
      'no_edition'         rendition_key set, but the item carries no `edition`
                           snapshot at all -- can't tell override from a
                           pre-projection value, so never planned for a clear
      'matches_edition'   rendition_key set, edition present, same key
                           form-tolerantly -- harmless, reported not cleared
      'differs'            rendition_key set, edition present, different key
                           -- the real override; --apply clears this
    """
    if not rendition_key:
        return 'no_override'
    if not isinstance(edition, dict):
        return 'no_edition'
    if _form(rendition_key) == _form(edition.get('concertKey')):
        return 'matches_edition'
    return 'differs'


def octave_override(rendition):
    """Pure. Non-zero rendition.octaveOffset, or None. 0 is the book default
    (book_projection's _fresh_rendition always writes 0), not an override."""
    val = rendition.get('octaveOffset') if isinstance(rendition, dict) else None
    if isinstance(val, (int, float)) and not isinstance(val, bool) and val != 0:
        return val
    return None


def tempo_override(rendition):
    """Pure. Positive rendition.tempoBpm, or None. Book projection never
    writes tempoBpm, so any positive value here is a user override."""
    val = rendition.get('tempoBpm') if isinstance(rendition, dict) else None
    if isinstance(val, (int, float)) and not isinstance(val, bool) and val > 0:
        return val
    return None


def plan_item(item):
    """Pure. Plan for one setlist item dict. Returns None when there is
    nothing to report (no rendition, or a rendition with no key/octave/tempo
    override at all). Otherwise a dict:

        {title, key_category, rendition_key, edition_key,
         octave_override, tempo_override, clear}

    `clear` is True iff key_category == 'differs' -- the only case --apply
    acts on.
    """
    rendition = item.get('rendition') if isinstance(item.get('rendition'), dict) else None
    if rendition is None:
        return None
    edition = item.get('edition') if isinstance(item.get('edition'), dict) else None
    rendition_key = rendition.get('concertKey')
    key_category = classify_key(rendition_key, edition)
    oct_ov = octave_override(rendition)
    tempo_ov = tempo_override(rendition)

    if key_category == 'no_override' and oct_ov is None and tempo_ov is None:
        return None

    return {
        'title': item.get('songTitle', ''),
        'key_category': key_category,
        'rendition_key': rendition_key,
        'edition_key': edition.get('concertKey') if isinstance(edition, dict) else None,
        'octave_override': oct_ov,
        'tempo_override': tempo_ov,
        'clear': key_category == 'differs',
    }


def plan_setlist(items):
    """Pure. items -> (new_items, item_plans).

    item_plans is a list of (index, plan) for every item plan_item() flagged
    (report-worthy, whether or not it's cleared). new_items mirrors items,
    except a 'differs' item's rendition.concertKey is reset to its edition's
    concertKey (the book's key -- the "clean" value #300 wants every item to
    start from); everything else about the item, including any octave/tempo
    override, is left byte-for-byte alone.
    """
    new_items = []
    item_plans = []
    for idx, item in enumerate(items):
        plan = plan_item(item) if isinstance(item, dict) else None
        if plan is not None:
            item_plans.append((idx, plan))
        if plan is not None and plan['clear']:
            new_item = dict(item)
            new_rendition = dict(item['rendition'])
            new_rendition['concertKey'] = plan['edition_key'] or ''
            new_item['rendition'] = new_rendition
            new_items.append(new_item)
        else:
            new_items.append(item)
    return new_items, item_plans


def _fmt_plan_line(idx, plan):
    bits = [f"[{idx:>2}] {plan['title']!r}"]
    cat = plan['key_category']
    if cat == 'differs':
        bits.append(f"KEY OVERRIDE {plan['rendition_key']!r} != edition "
                    f"{plan['edition_key']!r}  -> CLEAR to {plan['edition_key']!r}")
    elif cat == 'matches_edition':
        bits.append(f"key matches edition ({plan['rendition_key']!r}) -- left alone")
    elif cat == 'no_edition':
        bits.append(f"key {plan['rendition_key']!r} set but NO edition snapshot "
                    f"-- can't tell override from stale value, left alone")
    if plan['octave_override'] is not None:
        bits.append(f"octave override={plan['octave_override']!r} (report only, #300 pending)")
    if plan['tempo_override'] is not None:
        bits.append(f"tempo override={plan['tempo_override']!r} bpm (report only)")
    return '  ' + '  |  '.join(bits)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    parser.add_argument('--apply', action='store_true',
                        help='write the clears (default: dry-run)')
    parser.add_argument('--setlist-id', help='limit to a single setlist doc id')
    args = parser.parse_args()

    import firebase_admin
    from firebase_admin import firestore as firebase_firestore

    if not os.environ.get('GOOGLE_APPLICATION_CREDENTIALS'):
        sys.exit('GOOGLE_APPLICATION_CREDENTIALS required.')
    project = os.environ.get('GOOGLE_CLOUD_PROJECT', 'jazz-picker')
    if not firebase_admin._apps:
        firebase_admin.initialize_app(options={'projectId': project})
    db = firebase_firestore.client()

    if args.setlist_id:
        snap = db.collection('setlists').document(args.setlist_id).get()
        if not snap.exists:
            sys.exit(f'setlist not found: {args.setlist_id}')
        docs = [snap]
    else:
        docs = list(db.collection('setlists').stream())

    book_bound_docs = 0
    items_scanned = 0
    differs = matches_edition = no_edition = 0
    octave_overrides = tempo_overrides = 0
    docs_flagged = docs_updated = items_cleared = 0

    for doc in docs:
        data = doc.to_dict() or {}
        source_book = data.get('sourceBook')
        if not source_book:
            continue
        book_bound_docs += 1
        items = data.get('items') or []
        items_scanned += len(items)

        new_items, item_plans = plan_setlist(items)
        if not item_plans:
            continue

        print(f"'{data.get('name')}' ({doc.id})  sourceBook={source_book!r}  "
              f"{len(items)} items, {len(item_plans)} flagged")
        for idx, plan in item_plans:
            print(_fmt_plan_line(idx, plan))
            cat = plan['key_category']
            if cat == 'differs':
                differs += 1
            elif cat == 'matches_edition':
                matches_edition += 1
            elif cat == 'no_edition':
                no_edition += 1
            if plan['octave_override'] is not None:
                octave_overrides += 1
            if plan['tempo_override'] is not None:
                tempo_overrides += 1

        clears_here = sum(1 for _, p in item_plans if p['clear'])
        if clears_here == 0:
            print('  -> nothing to clear on this doc\n')
            continue

        docs_flagged += 1
        items_cleared += clears_here
        if args.apply:
            doc.reference.update({
                'items': new_items,
                'updatedAt': firebase_firestore.SERVER_TIMESTAMP,
            })
            docs_updated += 1
            print(f'  -> applied: {clears_here} item(s) cleared\n')
        else:
            print(f'  -> dry-run: {clears_here} item(s) would be cleared\n')

    mode = 'APPLY' if args.apply else 'DRY-RUN'
    print('=' * 72)
    print(f'[{mode}] {book_bound_docs} book-bound setlist(s) scanned, '
          f'{items_scanned} items scanned')
    print(f'  key overrides differing from edition: {differs} '
          f'({"cleared" if args.apply else "would clear"})')
    print(f'  key overrides matching edition (left alone): {matches_edition}')
    print(f'  key overrides with no edition snapshot (left alone): {no_edition}')
    print(f'  octave overrides seen (report only, never touched): {octave_overrides}')
    print(f'  tempo overrides seen (report only, never touched): {tempo_overrides}')
    print(f'  items cleared: {items_cleared}')
    print(f'  setlist docs {"updated" if args.apply else "that would be updated"}: '
          f'{docs_updated if args.apply else docs_flagged}')


if __name__ == '__main__':
    main()
