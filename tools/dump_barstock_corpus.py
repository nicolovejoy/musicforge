#!/usr/bin/env python3
"""
Dump every barstock chart's raw chartContent from Firestore to local text files,
for the barstock-core parity harness (M2 of #30).

Read-only. Output goes to barstock-core/fixtures/corpus/ — the git submodule's
fixtures directory (#273). That directory is COMMITTED AND PUBLIC in the
barstock-core repo (https://github.com/nicolovejoy/barstock-core), so anything
this script writes there is local-only working-tree state until someone commits
it inside the submodule. barstock-core's CONTRIBUTING.md has a binding rule:
fixtures must be synthetic charts or original compositions used with the
author's consent, never a real song or jazz standard. This script dumps
whatever is in Firestore's `publishedSongs` (format == "barstock") indiscrimin-
ately, so review every file before committing any of it into the submodule —
do not commit real standards' chord changes into the public fixture corpus.

Usage:
    GOOGLE_APPLICATION_CREDENTIALS=$HOME/.secrets/<sa>.json \
        ./venv/bin/python tools/dump_barstock_corpus.py

Requires:
    - GOOGLE_APPLICATION_CREDENTIALS pointing to a service account JSON
    - firebase-admin installed
"""

import os
import re
import sys

import firebase_admin
from firebase_admin import firestore as firebase_firestore

OUT_DIR = os.path.join(os.path.dirname(__file__), "..", "barstock-core", "fixtures", "corpus")


def slugify(title: str) -> str:
    s = re.sub(r"[^a-zA-Z0-9]+", "-", (title or "untitled").strip().lower())
    return s.strip("-") or "untitled"


def main() -> int:
    if not os.environ.get("GOOGLE_APPLICATION_CREDENTIALS"):
        print("Set GOOGLE_APPLICATION_CREDENTIALS to a service account JSON.", file=sys.stderr)
        return 2

    if not firebase_admin._apps:
        firebase_admin.initialize_app()
    db = firebase_firestore.client()

    os.makedirs(OUT_DIR, exist_ok=True)

    n = 0
    skipped = 0
    seen = set()
    for doc in db.collection("publishedSongs").where("format", "==", "barstock").stream():
        d = doc.to_dict() or {}
        content = d.get("chartContent")
        if not content or not content.strip():
            skipped += 1
            continue
        base = slugify(d.get("title") or doc.id)
        name = base
        i = 2
        while name in seen:  # disambiguate same-title charts
            name = f"{base}-{i}"
            i += 1
        seen.add(name)
        with open(os.path.join(OUT_DIR, f"{name}.txt"), "w") as f:
            f.write(content)
        n += 1

    print(f"Wrote {n} barstock charts to {os.path.relpath(OUT_DIR)} ({skipped} empty, skipped)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
