#!/usr/bin/env python3
"""
Clear octave overrides from BarStock setlist items (#73).

A BarStock chord chart renders as text at a fixed pitch: there is no staff to
move, so an octave offset on one is meaningless data. #73's repro is "Monday
Comes too Early" showing "+1 oct" in the Singing setlist -- a value stored back
when the save paths had no format gate (both platforms now refuse the write, and
both now hide the badge, but the stored rows stay until something clears them).

Two storage shapes, and BOTH are cleared on an item that has both:

    item['rendition']['octaveOffset']   canonical, post-R-3c
    item['octaveOffset']                legacy top-level mirror

Clearing only the shape the readers happen to prefer would leave the other one
live: iOS's SetlistItem decoder synthesizes `rendition.octaveOffset ??
legacyOctave` (Setlist.swift), so a cleared rendition with a surviving legacy
mirror resurrects as soon as the rendition key is absent rather than zero.
Values are set to 0 rather than deleted -- 0 is the documented "no override,
concert pitch" value (tools/book_projection.py writes it, both decoders default
to it), and deleting a key would re-open the fallback path.

Barstock detection mirrors the clients exactly: format == 'barstock' AND
non-empty chart_content (web's `isBarstockSong`, iOS's `Song.isBarstock`). A
barstock-format row with no chart text is a drifted catalog that still renders
as a PDF, so its octave is left alone.

Item -> song resolution is songID-first (#88), then exact title, then a
case/diacritic-folded title match. An item that resolves to nothing is REPORTED
and never cleared: an unresolved song is not evidence of barstock. Same
fail-open choice the display/save gates make.

Dry-run by default (report only, no writes). --apply to write.

Usage:
    python3 tools/strip_barstock_octave_offsets.py            # dry-run
    python3 tools/strip_barstock_octave_offsets.py --apply    # write
    python3 tools/strip_barstock_octave_offsets.py --setlist-id ID

Requires (for the live run; the pure functions below need nothing):
    GOOGLE_APPLICATION_CREDENTIALS, GOOGLE_CLOUD_PROJECT=jazz-picker
"""

import argparse
import os
import sys
import unicodedata

DEFAULT_CATALOG_URL = "https://www.musicforge.org/api/v2/catalog"

# Quote look-alikes folded to a plain apostrophe before title comparison (#251).
_QUOTE_FOLD = {
    "‘": "'", "’": "'", "‛": "'", "`": "'",
    "′": "'", "ʼ": "'", "´": "'",
}


def normalize_title(title):
    """Pure. Case- and diacritic-insensitive title key, quote look-alikes
    folded. Mirrors iOS SortKeyUtils.normalizedTitle."""
    if not title:
        return ""
    folded = "".join(_QUOTE_FOLD.get(ch, ch) for ch in title)
    decomposed = unicodedata.normalize("NFD", folded)
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return stripped.lower()


def is_barstock(entry):
    """Pure. True when a catalog entry renders as a native BarStock chart.

    Mirrors web `isBarstockSong` / iOS `Song.isBarstock`: the format alone is
    not enough -- a barstock row with no chart text is a drifted catalog and
    still renders through the PDF pipeline, where octave is meaningful.
    """
    if not isinstance(entry, dict):
        return False
    if entry.get("format") != "barstock":
        return False
    content = entry.get("chart_content")
    return isinstance(content, str) and len(content) > 0


def build_catalog_index(songs):
    """Pure. songs (the catalog API's list) -> lookup index.

    Returns {'by_id', 'by_title', 'by_norm'}. `by_norm` maps a normalized title
    to a LIST, so an ambiguous fold (two songs differing only by case or
    accent) can be refused rather than guessed at.
    """
    by_id, by_title, by_norm = {}, {}, {}
    for s in songs:
        if not isinstance(s, dict):
            continue
        sid = s.get("song_id")
        if sid:
            by_id.setdefault(sid, s)
        title = s.get("title")
        if title:
            by_title.setdefault(title, s)
            by_norm.setdefault(normalize_title(title), []).append(s)
    return {"by_id": by_id, "by_title": by_title, "by_norm": by_norm}


def resolve_entry(item, index):
    """Pure. Resolve a setlist item to its catalog entry, songID-first (#88).

    Returns (entry_or_None, how) where `how` is 'songID' | 'title' | 'normalized'
    | 'unresolved' | 'ambiguous'. Ambiguous never resolves -- guessing between
    two songs is exactly how a wrong row gets written.
    """
    song_id = item.get("songID")
    if song_id and song_id in index["by_id"]:
        return index["by_id"][song_id], "songID"
    title = item.get("songTitle") or ""
    if title in index["by_title"]:
        return index["by_title"][title], "title"
    matches = index["by_norm"].get(normalize_title(title), [])
    if len(matches) == 1:
        return matches[0], "normalized"
    if len(matches) > 1:
        return None, "ambiguous"
    return None, "unresolved"


def octave_shapes(item):
    """Pure. Which storage shapes carry a NONZERO octave on this item.

    Returns a dict {'rendition': num|None, 'legacy': num|None} -- a value is
    present only when the key exists AND is a nonzero number. Floats count: a
    client that wrote the offset as a double stores 1.0, which is the same
    override as 1 and must not slip through an int-only check. Booleans are
    rejected (Python's bool is an int).
    """
    def _num(container, key):
        if not isinstance(container, dict):
            return None
        val = container.get(key)
        if isinstance(val, bool) or not isinstance(val, (int, float)):
            return None
        return val if val != 0 else None

    return {
        "rendition": _num(item.get("rendition"), "octaveOffset"),
        "legacy": _num(item, "octaveOffset"),
    }


def plan_item(item, index):
    """Pure. Plan for one setlist item. None when there is nothing to say.

    A report is produced whenever the item carries a nonzero octave in either
    shape; `clear` is True only when the item's song resolved AND is barstock.
    """
    if not isinstance(item, dict) or item.get("isSetBreak"):
        return None
    shapes = octave_shapes(item)
    if shapes["rendition"] is None and shapes["legacy"] is None:
        return None
    entry, how = resolve_entry(item, index)
    barstock = is_barstock(entry)
    return {
        "title": item.get("songTitle", ""),
        "songID": item.get("songID"),
        "rendition_octave": shapes["rendition"],
        "legacy_octave": shapes["legacy"],
        "resolved_by": how,
        "barstock": barstock,
        "clear": barstock,
    }


def apply_item(item, plan):
    """Pure. A new item dict with every nonzero octave shape zeroed.

    Never mutates the input; every other field, including the rest of the
    rendition, is carried through untouched.
    """
    new_item = dict(item)
    if plan["rendition_octave"] is not None:
        new_item["rendition"] = {**item["rendition"], "octaveOffset": 0}
    if plan["legacy_octave"] is not None:
        new_item["octaveOffset"] = 0
    return new_item


def plan_setlist(items, index):
    """Pure. items -> (new_items, item_plans).

    item_plans is [(index, plan)] for every item carrying a nonzero octave,
    cleared or not -- the not-cleared rows are the report that says WHY (song
    unresolved, or resolved and not barstock).
    """
    new_items, item_plans = [], []
    for idx, item in enumerate(items):
        plan = plan_item(item, index) if isinstance(item, dict) else None
        if plan is not None:
            item_plans.append((idx, plan))
        if plan is not None and plan["clear"]:
            new_items.append(apply_item(item, plan))
        else:
            new_items.append(item)
    return new_items, item_plans


def fetch_catalog(url):
    """Live catalog songs. HTTPS GET, read-only."""
    import json
    import urllib.request
    with urllib.request.urlopen(url, timeout=60) as resp:
        data = json.load(resp)
    return data.get("songs", [])


def _fmt_plan_line(idx, plan):
    octaves = []
    if plan["rendition_octave"] is not None:
        octaves.append(f"rendition={plan['rendition_octave']:+g}")
    if plan["legacy_octave"] is not None:
        octaves.append(f"legacy={plan['legacy_octave']:+g}")
    bits = [f"[{idx:>2}] {plan['title']!r}", " ".join(octaves)]
    if plan["clear"]:
        bits.append(f"BARSTOCK (resolved by {plan['resolved_by']}) -> CLEAR to 0")
    elif plan["resolved_by"] in ("unresolved", "ambiguous"):
        bits.append(f"song {plan['resolved_by']} -- left alone")
    else:
        bits.append(f"not barstock (resolved by {plan['resolved_by']}) -- left alone")
    return "  " + "  |  ".join(bits)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    ap.add_argument("--apply", action="store_true",
                    help="write the clears (default: dry-run)")
    ap.add_argument("--setlist-id", help="limit to a single setlist doc id")
    ap.add_argument("--catalog-url", default=DEFAULT_CATALOG_URL)
    args = ap.parse_args(argv)

    import firebase_admin
    from firebase_admin import firestore as firebase_firestore

    if not os.environ.get("GOOGLE_APPLICATION_CREDENTIALS"):
        sys.exit("GOOGLE_APPLICATION_CREDENTIALS required.")
    if not firebase_admin._apps:
        firebase_admin.initialize_app(
            options={"projectId": os.environ.get("GOOGLE_CLOUD_PROJECT", "jazz-picker")})
    db = firebase_firestore.client()

    songs = fetch_catalog(args.catalog_url)
    index = build_catalog_index(songs)
    barstock_total = sum(1 for s in songs if is_barstock(s))
    print(f"catalog: {len(songs)} songs, {barstock_total} barstock\n")

    if args.setlist_id:
        snap = db.collection("setlists").document(args.setlist_id).get()
        if not snap.exists:
            sys.exit(f"setlist not found: {args.setlist_id}")
        docs = [snap]
    else:
        docs = list(db.collection("setlists").stream())

    lists = items_scanned = 0
    with_octave = to_clear = not_barstock = unresolved = 0
    docs_flagged = docs_updated = items_cleared = 0

    for snap in docs:
        data = snap.to_dict() or {}
        items = data.get("items") or []
        lists += 1
        items_scanned += len(items)

        new_items, item_plans = plan_setlist(items, index)
        if not item_plans:
            continue

        print(f"'{data.get('name')}' ({snap.id})  {len(items)} items, "
              f"{len(item_plans)} with an octave override")
        for idx, plan in item_plans:
            print(_fmt_plan_line(idx, plan))
            with_octave += 1
            if plan["clear"]:
                to_clear += 1
            elif plan["resolved_by"] in ("unresolved", "ambiguous"):
                unresolved += 1
            else:
                not_barstock += 1

        clears_here = sum(1 for _, p in item_plans if p["clear"])
        if clears_here == 0:
            print("  -> nothing to clear on this doc\n")
            continue

        docs_flagged += 1
        items_cleared += clears_here
        if args.apply:
            ref = snap.reference

            @firebase_firestore.firestore.transactional
            def _commit(txn, ref=ref):
                # Re-read inside the transaction: the plan's indices are only
                # valid against the array they were computed from, so a
                # concurrent edit re-plans rather than writing stale positions.
                cur = (ref.get(transaction=txn).to_dict() or {}).get("items") or []
                fresh_items, fresh_plans = plan_setlist(cur, index)
                n = sum(1 for _, p in fresh_plans if p["clear"])
                if n == 0:
                    return 0
                txn.update(ref, {
                    "items": fresh_items,
                    "updatedAt": firebase_firestore.SERVER_TIMESTAMP,
                })
                return n

            written = _commit(db.transaction())
            docs_updated += 1 if written else 0
            print(f"  -> applied: {written} item(s) cleared\n")
        else:
            print(f"  -> dry-run: {clears_here} item(s) would be cleared\n")

    mode = "APPLY" if args.apply else "DRY-RUN"
    print("=" * 72)
    print(f"[{mode}] {lists} setlist(s), {items_scanned} item(s) scanned")
    print(f"  items carrying a nonzero octave: {with_octave}")
    print(f"    barstock ({'cleared' if args.apply else 'would clear'}): {to_clear}")
    print(f"    not barstock (left alone): {not_barstock}")
    print(f"    song unresolved/ambiguous (left alone): {unresolved}")
    print(f"  setlist docs {'updated' if args.apply else 'that would be updated'}: "
          f"{docs_updated if args.apply else docs_flagged}")


if __name__ == "__main__":
    main()
