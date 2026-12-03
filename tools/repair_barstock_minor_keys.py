#!/usr/bin/env python3
"""
Repair minor-stripped defaultKey on barstock publishedSongs docs (#264).

The barstock publish path stored defaultKey through display_to_lily(), which
strips the minor 'm' suffix — an Am chart stored 'a'. The write path now uses
normalize_lily_key(); this backfills existing docs by re-deriving defaultKey
from the chart's authoritative Key: header.

Dry-run by default (prints each doc it would fix). --apply to write.

Usage:
    python3 tools/repair_barstock_minor_keys.py            # dry-run
    python3 tools/repair_barstock_minor_keys.py --apply    # write

Requires:
    GOOGLE_APPLICATION_CREDENTIALS, GOOGLE_CLOUD_PROJECT=jazz-picker
"""

import argparse
import os
import sys

import firebase_admin
from firebase_admin import firestore as firebase_firestore

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from chart_to_lilypond import parse_chart
from transpose_chart import normalize_lily_key


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    parser.add_argument('--apply', action='store_true',
                        help='write the repairs (default: dry-run)')
    args = parser.parse_args()

    project = os.environ.get('GOOGLE_CLOUD_PROJECT')
    if not project:
        sys.exit('Set GOOGLE_CLOUD_PROJECT (and GOOGLE_APPLICATION_CREDENTIALS)')
    firebase_admin.initialize_app(options={'projectId': project})
    db = firebase_firestore.client()

    docs = db.collection('publishedSongs').where('format', '==', 'barstock').stream()
    scanned = fixed = skipped_no_header = 0
    for doc in docs:
        scanned += 1
        d = doc.to_dict()
        content = d.get('chartContent') or ''
        header_key = (parse_chart(content) or {}).get('key', '') if content else ''
        if not header_key:
            skipped_no_header += 1
            print(f"skip (no Key header): {d.get('title')!r}")
            continue
        computed = normalize_lily_key(header_key)
        stored = d.get('defaultKey')
        if computed == stored:
            continue
        fixed += 1
        print(f"fix: {d.get('title')!r}  Key header {header_key!r}: defaultKey {stored!r} -> {computed!r}")
        if args.apply:
            doc.reference.update({'defaultKey': computed})

    mode = 'applied' if args.apply else 'dry-run'
    print(f"\n{mode}: {scanned} barstock docs scanned, {fixed} "
          f"{'fixed' if args.apply else 'would fix'}, {skipped_no_header} without a Key header")


if __name__ == '__main__':
    main()
