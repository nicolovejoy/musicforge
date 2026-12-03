#!/usr/bin/env python3
"""
Purge cached PDFs for a song from S3 so the next request triggers a fresh
LilyPond compile (or fresh barstock render). Useful when:

  * A backend rendering bug shipped (e.g. flat-vs-sharp spelling — #33
    Body and Soul rendering as C#/D#m instead of Db/Ebm).
  * Eric's Core .ly file changed but the cache key (slug + concert_key +
    transposition + clef + octave + params_hash) stayed the same.
  * A barstock chartContent edit needs to invalidate the transposed PDF
    fallbacks at `generated/{slug}-barstock-{key}.pdf`.

The S3 cache key shape (per app.py):
    LilyPond:  generated/{slug}-{concert_key}-{transposition}-{clef}-{octave}.pdf
               generated/{slug}-{concert_key}-{transposition}-{clef}-{octave}-{p_hash}.pdf
    Barstock:  generated/{slug}-barstock-{concert_key}.pdf

This tool deletes every object under `generated/{slug}-*` for the given
title (resolved to a slug via app.slugify, mirroring the runtime). Dry-run
by default; pass --execute to actually delete.

Usage:
    # Preview what would be deleted (default)
    python3 tools/purge_song_cache.py "Body and Soul"

    # Multiple songs, comma-separated or repeated --title
    python3 tools/purge_song_cache.py --title "Body and Soul" --title "Lush Life"

    # Actually delete
    python3 tools/purge_song_cache.py "Body and Soul" --execute

Requires:
    - AWS credentials with s3:ListBucket + s3:DeleteObject on the cache bucket
      (musicforge-pdfs by default).
    - boto3 installed (already a backend dep).
"""

import argparse
import os
import sys

from botocore.exceptions import ClientError

# Reuse the live slugify so the slug shape matches what app.py wrote.
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from app import slugify  # noqa: E402
from outbound_timeouts import make_s3_client  # noqa: E402

DEFAULT_BUCKET = os.getenv("S3_BUCKET_NAME", "musicforge-pdfs")


def list_cached_keys(s3, bucket: str, slug: str) -> list[str]:
    """Return every cached object key under generated/{slug}-*."""
    prefix = f"generated/{slug}-"
    paginator = s3.get_paginator("list_objects_v2")
    keys: list[str] = []
    for page in paginator.paginate(Bucket=bucket, Prefix=prefix):
        for obj in page.get("Contents", []):
            keys.append(obj["Key"])
    return keys


def purge(s3, bucket: str, keys: list[str], execute: bool) -> None:
    if not keys:
        print("  (nothing cached)")
        return

    for key in keys:
        marker = "DELETE" if execute else "would delete"
        print(f"  {marker}: s3://{bucket}/{key}")

    if not execute:
        return

    # S3 batch delete handles up to 1000 keys per call.
    for i in range(0, len(keys), 1000):
        batch = keys[i : i + 1000]
        s3.delete_objects(
            Bucket=bucket,
            Delete={"Objects": [{"Key": k} for k in batch], "Quiet": True},
        )


def main() -> int:
    ap = argparse.ArgumentParser(description="Purge S3 cache for one or more songs.")
    ap.add_argument(
        "titles",
        nargs="*",
        help="Song titles to purge (positional, can pass multiple).",
    )
    ap.add_argument(
        "--title",
        action="append",
        default=[],
        help="Alternative way to pass a title (repeatable).",
    )
    ap.add_argument(
        "--bucket",
        default=DEFAULT_BUCKET,
        help=f"S3 bucket (default: {DEFAULT_BUCKET}).",
    )
    ap.add_argument(
        "--execute",
        action="store_true",
        help="Actually delete. Without this, runs in dry-run mode.",
    )
    args = ap.parse_args()

    titles = list(args.titles) + list(args.title)
    if not titles:
        ap.print_usage()
        print("error: at least one title is required", file=sys.stderr)
        return 2

    s3 = make_s3_client()

    mode = "EXECUTING" if args.execute else "DRY RUN (pass --execute to delete)"
    print(f"=== Purge song cache — {mode} ===")
    print(f"Bucket: {args.bucket}")
    print()

    total = 0
    for title in titles:
        slug = slugify(title)
        print(f"{title!r}  (slug: {slug})")
        try:
            keys = list_cached_keys(s3, args.bucket, slug)
        except ClientError as e:
            print(f"  ERROR listing: {e}", file=sys.stderr)
            return 1
        purge(s3, args.bucket, keys, args.execute)
        total += len(keys)
        print()

    summary = f"Total: {total} object(s)"
    if args.execute:
        print(f"{summary} deleted.")
    else:
        print(f"{summary} would be deleted. Re-run with --execute to apply.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
