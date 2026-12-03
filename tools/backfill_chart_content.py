#!/usr/bin/env python3
"""
Backfill chartContent for existing barstock songs in Firestore.

Reads raw .chart text from S3 (via s3SourceKey) and writes it to the
chartContent field on each publishedSongs doc. Optionally deletes old
generated PDFs from S3 since barstock now renders client-side.

Usage:
    # Preview what would happen
    python3 tools/backfill_chart_content.py

    # Actually write chartContent to Firestore
    python3 tools/backfill_chart_content.py --write

    # Also delete old generated PDFs from S3
    python3 tools/backfill_chart_content.py --write --clean-pdfs

Requires:
    - GOOGLE_APPLICATION_CREDENTIALS env var pointing to service account JSON
    - AWS credentials configured (for S3 access)
    - firebase-admin and boto3 installed
"""

import argparse
import os
import re
import sys

from botocore.exceptions import ClientError
import firebase_admin
from firebase_admin import firestore as firebase_firestore

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from outbound_timeouts import make_s3_client  # noqa: E402

S3_CUSTOM_BUCKET = os.getenv('S3_CUSTOM_BUCKET_NAME', 'musicforge-custom-pdfs')
S3_CUSTOM_SOURCES_PREFIX = 'custom-sources/'
FIREBASE_PROJECT_ID = os.getenv('FIREBASE_PROJECT_ID', 'jazz-picker')


def slugify(text):
    return re.sub(r'[^\w\s\-]', '', text).strip().lower().replace(' ', '-')


def backfill(write: bool = False, clean_pdfs: bool = False):
    app = firebase_admin.initialize_app(options={'projectId': FIREBASE_PROJECT_ID})
    db = firebase_firestore.client()
    s3 = make_s3_client(region_name=os.getenv('S3_REGION', 'us-east-1'))

    # Find all barstock songs
    docs = db.collection('publishedSongs').where('format', '==', 'barstock').stream()

    backfilled = 0
    already_has = 0
    failed = 0
    pdfs_deleted = 0

    for doc in docs:
        data = doc.to_dict()
        title = data.get('title', '(untitled)')

        # Check if chartContent already present
        if data.get('chartContent'):
            print(f"  [skip] {title} — already has chartContent")
            already_has += 1
            continue

        # Read from S3
        s3_key = data.get('s3SourceKey')
        if not s3_key:
            s3_key = f'{S3_CUSTOM_SOURCES_PREFIX}{title}.chart'

        try:
            obj = s3.get_object(Bucket=S3_CUSTOM_BUCKET, Key=s3_key)
            chart_content = obj['Body'].read().decode('utf-8')
        except ClientError as e:
            print(f"  [FAIL] {title} — S3 read failed ({s3_key}): {e}")
            failed += 1
            continue

        if not chart_content.strip():
            print(f"  [FAIL] {title} — empty chart content from S3")
            failed += 1
            continue

        if write:
            doc.reference.update({'chartContent': chart_content})
            print(f"  [wrote] {title} ({len(chart_content)} chars)")
        else:
            print(f"  [dry-run] {title} ({len(chart_content)} chars)")
        backfilled += 1

        # Clean up old generated PDFs
        if clean_pdfs:
            safe_title = re.sub(r'[^\w\s\-]', '', title).strip() or 'chart'
            slug = slugify(title)

            # Default-key PDF
            pdf_keys = [f'generated/{safe_title}.pdf']

            # Find transposed variants: generated/{slug}-barstock-*.pdf
            try:
                resp = s3.list_objects_v2(
                    Bucket=S3_CUSTOM_BUCKET,
                    Prefix=f'generated/{slug}-barstock-',
                )
                for obj_meta in resp.get('Contents', []):
                    pdf_keys.append(obj_meta['Key'])
            except ClientError:
                pass

            for pdf_key in pdf_keys:
                try:
                    s3.head_object(Bucket=S3_CUSTOM_BUCKET, Key=pdf_key)
                    if write:
                        s3.delete_object(Bucket=S3_CUSTOM_BUCKET, Key=pdf_key)
                        print(f"    [deleted] s3://{S3_CUSTOM_BUCKET}/{pdf_key}")
                    else:
                        print(f"    [dry-run delete] s3://{S3_CUSTOM_BUCKET}/{pdf_key}")
                    pdfs_deleted += 1
                except ClientError:
                    pass  # PDF doesn't exist, nothing to clean

    mode = 'WRITE' if write else 'DRY RUN'
    print(f"\nBackfill ({mode}) complete:")
    print(f"  Backfilled: {backfilled}")
    print(f"  Already had chartContent: {already_has}")
    print(f"  Failed: {failed}")
    if clean_pdfs:
        print(f"  PDFs {'deleted' if write else 'to delete'}: {pdfs_deleted}")


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Backfill chartContent for barstock songs')
    parser.add_argument('--write', action='store_true', help='Actually write to Firestore and S3 (default is dry-run)')
    parser.add_argument('--clean-pdfs', action='store_true', help='Delete old generated PDFs from S3')
    args = parser.parse_args()

    backfill(args.write, args.clean_pdfs)
