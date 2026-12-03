#!/usr/bin/env python3
"""
Restore one or more setlists in Firestore from the pre-R-3c backup snapshot.

Why this exists
---------------
Between 2026-05-21 and 2026-05-23, post-R-3c iOS Builds 40-44 wrote
rendition-only setlist items back via the legacy-shape encoder, which derived
the rendition from the (empty) legacy in-memory fields and wiped every
chart-key in the same setlist on every save.

The Singing setlist (and at least one other) ended up with every item's
`rendition.concertKey` and legacy `concertKey` empty. This script reads
`setlists-pre-r3c.json` (the migration backup) and rebuilds the rendition for
matching items, patching only the `rendition` field on the current Firestore
document (preserving any post-backup edits to songTitle, position, notes).

Decoder logic is reused from migrate_setlist_renditions.py:decode_rendition()
so the restored rendition matches the canonical shape post-R-3c.

Usage
-----
    # Dry run (default) — prints every item it would touch, writes nothing.
    GOOGLE_APPLICATION_CREDENTIALS=$HOME/.secrets/jazz-picker-sa.json \\
        venv/bin/python tools/restore_setlists_from_backup.py \\
            --backup setlists-pre-r3c.json \\
            --setlist "Singing" --setlist "Nico tunes"

    # Actually write
    GOOGLE_APPLICATION_CREDENTIALS=$HOME/.secrets/jazz-picker-sa.json \\
        venv/bin/python tools/restore_setlists_from_backup.py \\
            --backup setlists-pre-r3c.json \\
            --setlist "Singing" --execute

Match policy
------------
Items match by `id` (UUIDs are stable across the R-3c migration). When a
current item has no backup match, it's left alone (likely added post-migration).
When a backup item has no current match, it's reported but not re-inserted —
restoring a deleted item is out of scope.

Replacement policy
------------------
Only the `rendition` field is replaced (along with `concertKey` and
`octaveOffset` legacy mirrors — kept in sync so reads from any older client
match). All other top-level fields on the current Firestore item are preserved.
"""

import argparse
import json
import os
import sys

import firebase_admin
from firebase_admin import firestore as firebase_firestore

from migrate_setlist_renditions import decode_rendition, normalize_rendition


def load_backup(path):
    with open(path, "r") as fh:
        payload = json.load(fh)
    out = {}
    for entry in payload.get("setlists", []):
        data = entry.get("data") or {}
        name = data.get("name")
        if name:
            out[name] = {
                "id": entry.get("id"),
                "name": name,
                "items": data.get("items", []),
            }
    return out


def rebuild_rendition_from_backup(backup_item):
    """Build the canonical ChartRendition dict from a backup item.

    Prefer an existing well-formed rendition; otherwise derive from the legacy
    shape. Mirrors the safe order in migrate_item() so partial renditions
    inherit missing values from legacy mirrors.
    """
    existing = normalize_rendition(backup_item.get("rendition"))
    if existing and existing.get("concertKey"):
        # Backup rendition is complete enough — trust it.
        return existing
    # Fall back to deriving from legacy. decode_rendition handles
    # params.whatKey > flat concertKey precedence.
    derived = decode_rendition(backup_item)
    if existing:
        # Merge: keep options + lang + tempo etc from the existing partial
        # rendition, fill missing concertKey/octaveOffset from the derived one.
        merged = dict(existing)
        if not merged.get("concertKey"):
            merged["concertKey"] = derived.get("concertKey", "")
        if not merged.get("octaveOffset"):
            merged["octaveOffset"] = derived.get("octaveOffset", 0)
        for key in ("tempoBpm", "timeSignature", "lyricsLanguage", "options"):
            if key in derived and key not in merged:
                merged[key] = derived[key]
        return merged
    return derived


def diff_summary(current_item, new_rendition):
    """Return a short human-readable diff line for the dry-run output."""
    title = current_item.get("songTitle", "<no title>")
    item_id = current_item.get("id", "?")
    cur_rendition = current_item.get("rendition") or {}
    cur_key = cur_rendition.get("concertKey") or current_item.get("concertKey") or ""
    new_key = new_rendition.get("concertKey", "")
    cur_oct = cur_rendition.get("octaveOffset") or current_item.get("octaveOffset") or 0
    new_oct = new_rendition.get("octaveOffset", 0)
    parts = [f'    "{title}" ({item_id[:8]})']
    if cur_key != new_key:
        parts.append(f"key {cur_key!r} -> {new_key!r}")
    if cur_oct != new_oct:
        parts.append(f"octave {cur_oct} -> {new_oct}")
    cur_opts = cur_rendition.get("options") or {}
    new_opts = new_rendition.get("options") or {}
    if cur_opts != new_opts:
        parts.append(f"options {sorted(cur_opts.keys())} -> {sorted(new_opts.keys())}")
    return "  ".join(parts)


def needs_restore(current_item, new_rendition):
    """Return True when the current item differs from what we'd write."""
    cur_rendition = current_item.get("rendition") or {}
    return cur_rendition != new_rendition


def main():
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--backup", required=True, help="Path to setlists-pre-r3c.json")
    parser.add_argument(
        "--setlist",
        action="append",
        required=True,
        help="Setlist name to restore. Repeat for multiple.",
    )
    parser.add_argument(
        "--execute",
        action="store_true",
        help="Actually write the patch. Default is dry-run.",
    )
    args = parser.parse_args()

    if not os.environ.get("GOOGLE_APPLICATION_CREDENTIALS"):
        sys.exit("GOOGLE_APPLICATION_CREDENTIALS must point to a service account JSON.")

    if not firebase_admin._apps:
        firebase_admin.initialize_app()
    db = firebase_firestore.client()

    print(f"Mode: {'EXECUTE' if args.execute else 'DRY RUN'}\n")
    backup_by_name = load_backup(args.backup)

    total_items_patched = 0

    for name in args.setlist:
        if name not in backup_by_name:
            print(f"=== {name!r} — NOT IN BACKUP (skipping) ===\n")
            continue

        backup = backup_by_name[name]
        backup_items_by_id = {
            item.get("id"): item for item in backup["items"] if item.get("id")
        }

        # Look up the current Firestore doc by name. The backup id may not match
        # the current doc id if the setlist was recreated — name match is the
        # contract here.
        query = db.collection("setlists").where("name", "==", name).stream()
        current_docs = list(query)
        if not current_docs:
            print(f"=== {name!r} — NOT IN FIRESTORE (skipping) ===\n")
            continue
        if len(current_docs) > 1:
            print(
                f"=== {name!r} — MULTIPLE matches in Firestore ({len(current_docs)}); "
                "name lookup ambiguous. Skipping. ===\n"
            )
            continue

        snap = current_docs[0]
        current_data = snap.to_dict() or {}
        current_items = list(current_data.get("items") or [])

        print(f"=== {name!r} ({snap.id}) — {len(current_items)} current, {len(backup_items_by_id)} in backup ===")

        items_to_write = []
        change_lines = []
        for item in current_items:
            item_id = item.get("id")
            backup_item = backup_items_by_id.get(item_id) if item_id else None
            if backup_item is None:
                # Not in backup — preserve as-is.
                items_to_write.append(item)
                continue
            new_rendition = rebuild_rendition_from_backup(backup_item)
            if not needs_restore(item, new_rendition):
                items_to_write.append(item)
                continue
            patched = dict(item)
            patched["rendition"] = new_rendition
            # Keep legacy mirrors in sync for any older reader. Build 45 writes
            # rendition-only, but a Build 40-44 client could still read this
            # doc and we'd rather it see the right key than an empty one.
            patched["concertKey"] = new_rendition.get("concertKey", "")
            patched["octaveOffset"] = new_rendition.get("octaveOffset", 0)
            items_to_write.append(patched)
            change_lines.append(diff_summary(item, new_rendition))
            total_items_patched += 1

        if not change_lines:
            print("  (no items need restoring)\n")
            continue

        for line in change_lines:
            print(line)
        print(f"  -> {len(change_lines)} item(s) to restore\n")

        if args.execute:
            snap.reference.update({"items": items_to_write})

    print("-" * 60)
    print(f"Items patched: {total_items_patched}")
    if not args.execute and total_items_patched:
        print("Dry run only — re-run with --execute to apply.")


if __name__ == "__main__":
    main()
