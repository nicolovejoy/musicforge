#!/usr/bin/env python3
"""
One-time migration: create Firestore publishedSongs docs for existing
barstock (.chart) and custom LilyPond (.ly) songs stored in S3.

These songs were previously restored into catalog.db on every startup.
After this migration, they exist natively in Firestore with syncedFrom=null,
so they survive catalog rebuilds without any restore logic.

Usage:
    python3 tools/migrate_to_firestore.py --owner-uid <firebase_uid>

Requires:
    - GOOGLE_APPLICATION_CREDENTIALS env var pointing to service account JSON
    - AWS credentials configured (for S3 access)
    - firebase-admin and boto3 installed
"""

import argparse
import json
import os
import sys
from datetime import datetime, timezone

import firebase_admin
from firebase_admin import firestore as firebase_firestore

# Add parent dir to path for chart parser
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from chart_to_lilypond import parse_chart
from outbound_timeouts import make_s3_client

S3_CUSTOM_BUCKET = os.getenv('S3_CUSTOM_BUCKET_NAME', 'musicforge-custom-pdfs')
S3_CUSTOM_SOURCES_PREFIX = 'custom-sources/'
FIREBASE_PROJECT_ID = os.getenv('FIREBASE_PROJECT_ID', 'jazz-picker')


def migrate(owner_uid: str, dry_run: bool = False, skip_ly: bool = False):
    # Init Firebase
    app = firebase_admin.initialize_app(options={'projectId': FIREBASE_PROJECT_ID})
    db = firebase_firestore.client()

    # Init S3
    s3 = make_s3_client(region_name=os.getenv('S3_REGION', 'us-east-1'))

    # Check what already exists in Firestore
    existing_titles = set()
    for doc in db.collection('publishedSongs').stream():
        data = doc.to_dict()
        existing_titles.add(data.get('title'))

    # List all files in custom-sources/
    paginator = s3.get_paginator('list_objects_v2')
    pages = paginator.paginate(Bucket=S3_CUSTOM_BUCKET, Prefix=S3_CUSTOM_SOURCES_PREFIX)

    barstock_count = 0
    custom_count = 0
    skipped = 0
    batch = db.batch()
    batch_count = 0

    for page in pages:
        for obj in page.get('Contents', []):
            s3_key = obj['Key']
            filename = s3_key[len(S3_CUSTOM_SOURCES_PREFIX):]
            if not filename:
                continue

            if filename.endswith('.chart'):
                # Barstock song
                try:
                    response = s3.get_object(Bucket=S3_CUSTOM_BUCKET, Key=s3_key)
                    content = response['Body'].read().decode('utf-8')
                    parsed = parse_chart(content)

                    title = parsed.get('title') or filename.replace('.chart', '')
                    if title in existing_titles:
                        skipped += 1
                        continue

                    doc_data = {
                        'title': title,
                        'format': 'barstock',
                        'ownerId': owner_uid,
                        'defaultKey': parsed.get('key', 'c'),
                        'composer': parsed.get('author') or None,
                        'tempoBpm': parsed.get('tempo'),
                        'tempoStyle': None,
                        'tempoSource': None,
                        'tempoNoteValue': None,
                        'timeSignature': parsed.get('timeSignature', '4/4'),
                        'lowNoteMidi': None,
                        'highNoteMidi': None,
                        'availableParams': [],
                        'coreFiles': [f'{title}.chart'],
                        'coreModified': obj['LastModified'].isoformat(),
                        'scoreId': None,
                        'partName': None,
                        's3SourceKey': s3_key,
                        'draftId': None,
                        'audiences': ['public'],
                        'syncedFrom': None,
                        'updatedAt': datetime.now(timezone.utc),
                    }

                    if dry_run:
                        print(f"  [dry-run] barstock: {title}")
                    else:
                        ref = db.collection('publishedSongs').document()
                        batch.set(ref, doc_data)
                        batch_count += 1
                    barstock_count += 1

                except Exception as e:
                    print(f"  Warning: Failed to process {filename}: {e}")

            elif filename.endswith('.ly') and not skip_ly:
                # Custom LilyPond song — extract title from filename
                # Format: "Title - Ly Core - KEY.ly"
                title = filename.split(' - Ly Core')[0] if ' - Ly Core' in filename else filename.replace('.ly', '')
                if title in existing_titles:
                    skipped += 1
                    continue

                doc_data = {
                    'title': title,
                    'format': 'custom',
                    'ownerId': owner_uid,
                    'defaultKey': 'c',
                    'composer': None,
                    'tempoBpm': None,
                    'tempoStyle': None,
                    'tempoSource': None,
                    'tempoNoteValue': None,
                    'timeSignature': None,
                    'lowNoteMidi': None,
                    'highNoteMidi': None,
                    'availableParams': [],
                    'coreFiles': [filename],
                    'coreModified': obj['LastModified'].isoformat(),
                    'scoreId': None,
                    'partName': None,
                    's3SourceKey': s3_key,
                    'draftId': None,
                    'audiences': ['public'],
                    'syncedFrom': None,
                    'updatedAt': datetime.now(timezone.utc),
                }

                if dry_run:
                    print(f"  [dry-run] custom: {title}")
                else:
                    ref = db.collection('publishedSongs').document()
                    batch.set(ref, doc_data)
                    batch_count += 1
                custom_count += 1

            if batch_count >= 500:
                batch.commit()
                batch = db.batch()
                batch_count = 0

    if batch_count > 0 and not dry_run:
        batch.commit()

    print(f"\nMigration {'(dry run) ' if dry_run else ''}complete:")
    print(f"  Barstock songs: {barstock_count}")
    print(f"  Custom LilyPond songs: {custom_count}")
    print(f"  Skipped (already in Firestore): {skipped}")


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Migrate existing songs to Firestore')
    parser.add_argument('--owner-uid', required=True, help='Firebase UID for song ownership')
    parser.add_argument('--dry-run', action='store_true', help='Print what would be migrated without writing')
    parser.add_argument('--skip-ly', action='store_true', help='Skip .ly files (only migrate .chart/barstock songs)')
    args = parser.parse_args()

    migrate(args.owner_uid, args.dry_run, args.skip_ly)
