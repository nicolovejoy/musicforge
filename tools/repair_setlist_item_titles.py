#!/usr/bin/env python3
"""Repair setlist items whose title no longer resolves against the catalog.

Song identity IS the title string (CLAUDE.md), so an item whose `songTitle`
differs from the catalog by so much as a pair of parentheses is unresolvable
and renders as `(missing)` in both apps. Found live 2026-08-13: the "Eric and
Nico" setlist carried "Well You Needn't Lyrics" where the catalog has
"Well You Needn't (Lyrics)" -- a survivor of the 2026-07-29 restore, whose
songID backfill matched 26 items exactly and 2 by Core, leaving this one
title-keyed and wrong.

Only proposes a fix when normalization lands on EXACTLY ONE catalog title.
Zero candidates or an ambiguous two-plus is left for a human -- silently
picking one would be a rename, not a repair.

Deliberately does NOT backfill songID. Wrapper variants share a song_id (both
"Well You Needn't" and "Well You Needn't (Lyrics)" carry
2026-06-01T22:16:58.206672Z), so a songID cannot say which variant was meant;
the title is genuinely load-bearing here. See #306.

Dry-run by default; --apply writes each setlist doc in a transaction.

Usage:
    python3 tools/repair_setlist_item_titles.py            # dry-run
    python3 tools/repair_setlist_item_titles.py --apply    # write

Requires:
    GOOGLE_APPLICATION_CREDENTIALS, GOOGLE_CLOUD_PROJECT=jazz-picker
"""

import argparse
import os
import re
import sys
import unicodedata

DEFAULT_CATALOG_URL = "https://www.musicforge.org/api/v2/catalog"

# Quote folding mirrors the app's own normalizers (#251): a smart apostrophe
# and a straight one are the same character for identity purposes.
_QUOTES = dict.fromkeys(map(ord, "‘’‛ʼ´`′"), "'")


def normalize_title(title):
    """Pure: fold a title to its punctuation-insensitive comparison form.

    Drops parentheses/brackets and their spacing, folds quote variants, strips
    accents, collapses whitespace, lowercases. Deliberately keeps the WORDS --
    "Well You Needn't Lyrics" and "Well You Needn't (Lyrics)" fold together,
    but "Well You Needn't" does not fold into either.
    """
    if not title:
        return ""
    t = unicodedata.normalize("NFKD", str(title))
    t = "".join(c for c in t if not unicodedata.combining(c))
    t = t.translate(_QUOTES)
    t = re.sub(r"[()\[\]]", " ", t)
    t = re.sub(r"\s+", " ", t)
    return t.strip().lower()


def propose_title_fix(item_title, catalog_titles):
    """Pure: the corrected title for one item, or None to leave it alone.

    None covers all three no-op cases and they are deliberately not
    distinguished here -- the caller reports counts, this decides.
      - the title already resolves exactly
      - nothing in the catalog folds to it
      - two or more catalog titles fold to it (ambiguous; a human decides)
    """
    if not item_title or item_title in catalog_titles:
        return None
    key = normalize_title(item_title)
    if not key:
        return None
    matches = sorted({c for c in catalog_titles if normalize_title(c) == key})
    if len(matches) != 1:
        return None
    return matches[0]


def plan_setlist(items, catalog_titles):
    """Pure: [(index, old_title, new_title)] for one setlist's items array.

    Set breaks carry no song and are skipped. An item resolvable by songID is
    still repaired if its title is wrong -- the title is what the UI shows and
    what interchange carries, so leaving it stale would leave a live wrong
    label behind a working link.
    """
    out = []
    for i, item in enumerate(items or []):
        if item.get("isSetBreak"):
            continue
        fix = propose_title_fix(item.get("songTitle"), catalog_titles)
        if fix is not None:
            out.append((i, item.get("songTitle"), fix))
    return out


def apply_plan(items, plan):
    """Pure: a new items array with the planned titles corrected.

    `rendition.title` is corrected alongside `songTitle` -- both carry the
    title and a half-repair would leave the render path pointing at the old
    one. Returns a new list; never mutates the input.
    """
    fixed = [dict(it) for it in items]
    for idx, _old, new in plan:
        item = fixed[idx]
        item["songTitle"] = new
        rend = item.get("rendition")
        if isinstance(rend, dict) and "title" in rend:
            item["rendition"] = {**rend, "title": new}
    return fixed


def fetch_catalog_titles(url):
    """Live catalog titles. HTTPS GET, read-only."""
    import json
    import urllib.request
    with urllib.request.urlopen(url, timeout=40) as resp:
        data = json.load(resp)
    return {s["title"] for s in data.get("songs", []) if s.get("title")}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--apply", action="store_true",
                    help="write the repairs (default: dry-run)")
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

    catalog_titles = fetch_catalog_titles(args.catalog_url)
    print(f"catalog titles: {len(catalog_titles)}\n")

    lists = scanned = planned = written = 0
    unresolved = []

    for snap in db.collection("setlists").stream():
        data = snap.to_dict() or {}
        items = data.get("items") or []
        lists += 1
        scanned += sum(1 for i in items if not i.get("isSetBreak"))

        plan = plan_setlist(items, catalog_titles)
        for item in items:
            if item.get("isSetBreak"):
                continue
            t = item.get("songTitle")
            if t and t not in catalog_titles and propose_title_fix(t, catalog_titles) is None:
                unresolved.append((data.get("name"), t))

        if not plan:
            continue
        planned += len(plan)
        print(f"  setlists/{snap.id} {data.get('name')!r}")
        for _idx, old, new in plan:
            print(f"      {old!r} -> {new!r}")

        if args.apply:
            ref = snap.reference

            @firebase_firestore.firestore.transactional
            def _commit(txn, ref=ref, plan=plan):
                # Re-read inside the transaction: the plan's indices are only
                # valid against the array they were computed from, so a
                # concurrent edit must abort rather than write stale positions.
                cur = (ref.get(transaction=txn).to_dict() or {}).get("items") or []
                fresh = plan_setlist(cur, catalog_titles)
                if not fresh:
                    return 0
                txn.update(ref, {"items": apply_plan(cur, fresh)})
                return len(fresh)

            written += _commit(db.transaction())

    mode = "APPLY" if args.apply else "DRY-RUN"
    print(f"\n[{mode}] {lists} setlist(s), {scanned} song item(s) scanned")
    print(f"  repairable title mismatches: {planned}")
    print(f"  written: {written}")
    print(f"  unresolvable, left for a human: {len(unresolved)}")
    for name, t in unresolved:
        print(f"      [{name}] {t!r}")


if __name__ == "__main__":
    main()
