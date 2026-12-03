#!/usr/bin/env python3
"""
Repair dotted-title preference fragments in users/* profile docs (#240 Phase 0).

Before Phase 0, web wrote per-song prefs with string field paths built by
interpolating the raw song title (`preferredKeys.${title}`). Firestore treats
'.' in a string field path as a segment separator, so titles containing
periods fragmented into nested maps: setting a preferred key for "St. Thomas"
produced

    preferredKeys: { "St": { " Thomas": "ef" } }

instead of a flat entry. (Titles with a trailing period, e.g. "E.S.P.",
produced an empty trailing segment that made updateDoc throw client-side, so
those never reached Firestore at all.)

This script walks every user doc, finds nested fragments inside the
title-keyed pref maps, and:

  - RECOVERS unambiguous fragments by re-joining the nested segments with '.'
    ("St" + "." + " Thomas" -> "St. Thomas") when the leaf value has the right
    shape for the map and no flat entry already exists for that title;
  - DELETES unrecoverable fragments (no valid leaf shape anywhere under the
    fragment) and fragments whose recovered title already has a flat entry
    (the flat entry wins — it is newer or equally valid).

preferredOctaveOffsets is intentionally NOT touched: it has used per-entry
FieldPath writes since #219/#220 and cannot contain fragments.

Dry-run by default (prints what it would fix per user). --apply to write.

Usage:
    python3 tools/repair_pref_fragments.py            # dry-run
    python3 tools/repair_pref_fragments.py --apply    # write

Requires:
    GOOGLE_APPLICATION_CREDENTIALS, GOOGLE_CLOUD_PROJECT=jazz-picker
"""

import argparse
import os
import sys

import firebase_admin
from firebase_admin import firestore as firebase_firestore
from google.cloud.firestore_v1 import DELETE_FIELD
from google.cloud.firestore_v1.field_path import FieldPath


METRONOME_FIELDS = {'bpm', 'timeSignature', 'subdivisionFeel', 'beatLevels'}
BARSTOCK_FIELDS = {'textScale', 'spacing', 'vSpacing', 'showBarlines'}


def _is_string_leaf(value):
    return isinstance(value, str)


def _is_metronome_leaf(value):
    return isinstance(value, dict) and any(k in METRONOME_FIELDS for k in value)


def _is_barstock_leaf(value):
    return isinstance(value, dict) and any(k in BARSTOCK_FIELDS for k in value)


# Map name -> predicate for a well-formed flat entry value.
PREF_MAPS = {
    'preferredKeys': _is_string_leaf,
    'preferredLyricsLanguages': _is_string_leaf,
    'metronomeSettings': _is_metronome_leaf,
    'barstockSongPrefs': _is_barstock_leaf,
}


def find_recoverable_leaves(root_key, value, is_leaf):
    """Walk a fragment subtree, yielding (recovered_title, leaf_value) for every
    valid leaf. Titles are reconstructed by re-joining nested keys with '.',
    which is exactly how the dotted write split them apart."""
    recovered = []

    def walk(prefix, node):
        if is_leaf(node):
            recovered.append((prefix, node))
        elif isinstance(node, dict):
            for key, child in node.items():
                walk(prefix + '.' + key, child)
        # Anything else (number, list, ...) is unrecoverable and gets dropped
        # with the fragment root.

    # The root itself already failed is_leaf (that is why it is a fragment),
    # so start the walk at its children.
    if isinstance(value, dict):
        for key, child in value.items():
            walk(root_key + '.' + key, child)
    return recovered


def plan_repairs(pref_map, is_leaf):
    """Return (updates, report_lines) for one map. `updates` maps FieldPath
    api-repr strings to values (or DELETE_FIELD)."""
    updates = {}
    report = []

    for key, value in pref_map.items():
        if is_leaf(value):
            continue  # well-formed flat entry
        # Fragment or corrupt entry: it goes away either way.
        recovered = find_recoverable_leaves(key, value, is_leaf)
        for title, leaf in recovered:
            if title in pref_map and is_leaf(pref_map[title]):
                report.append(f"    drop fragment leaf {title!r}: flat entry already exists")
            else:
                report.append(f"    recover {title!r} <- fragment under {key!r}: {leaf!r}")
                updates[title] = leaf
        if not recovered:
            report.append(f"    delete unrecoverable entry {key!r}: {value!r}")
        else:
            report.append(f"    delete fragment root {key!r}")
        updates[key] = DELETE_FIELD

    return updates, report


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    parser.add_argument('--apply', action='store_true',
                        help='write the repairs (default: dry-run)')
    args = parser.parse_args()

    if not os.environ.get('GOOGLE_APPLICATION_CREDENTIALS'):
        sys.exit('GOOGLE_APPLICATION_CREDENTIALS required.')
    project = os.environ.get('GOOGLE_CLOUD_PROJECT', 'jazz-picker')
    if not firebase_admin._apps:
        firebase_admin.initialize_app(options={'projectId': project})
    db = firebase_firestore.client()

    users_scanned = 0
    users_affected = 0
    writes = 0

    for doc in db.collection('users').stream():
        users_scanned += 1
        data = doc.to_dict() or {}
        doc_updates = {}
        doc_report = []

        for map_name, is_leaf in PREF_MAPS.items():
            pref_map = data.get(map_name)
            if not isinstance(pref_map, dict):
                continue
            updates, report = plan_repairs(pref_map, is_leaf)
            if not updates:
                continue
            doc_report.append(f"  {map_name}:")
            doc_report.extend(report)
            for title, value in updates.items():
                # FieldPath quotes segments containing '.' etc., so the dotted
                # recovered title stays ONE map key — the entire point.
                doc_updates[FieldPath(map_name, title).to_api_repr()] = value

        if not doc_updates:
            continue

        users_affected += 1
        print(f"user {doc.id}:")
        print('\n'.join(doc_report))

        if args.apply:
            doc.reference.update(doc_updates)
            writes += 1
            print("  -> applied")
        else:
            print("  -> dry-run, not applied")

    mode = 'APPLY' if args.apply else 'DRY-RUN'
    print(f"\n[{mode}] scanned {users_scanned} users, "
          f"{users_affected} with fragments, {writes} docs updated")


if __name__ == '__main__':
    main()
