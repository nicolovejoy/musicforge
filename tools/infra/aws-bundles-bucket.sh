#!/usr/bin/env bash
# The public bucket that serves Eric's release zips to the app.
#
# Sets up, in the MusicForge AWS account: the bucket musicforge-bundles (release
# zips; the catalog workflow also copies the device library into it, Core files
# at neonscribe/cores/<sha256>.ly and Include zips at
# neonscribe/includes/<includeVersion>.zip), a policy that lets anyone read an object and nobody list them, CORS for
# the app's origins, the right for the bundle workflow's existing role to write
# there, and a one-time copy of the zips already in musicforge-pdfs/bundles/.
# musicforge-pdfs itself is not changed and stays private.
#
# Design: docs/superpowers/specs/2026-11-10-retire-fly-design.md, section 4.4.
#
# Usage:
#   tools/infra/aws-bundles-bucket.sh            dry run: prints what it would do
#   tools/infra/aws-bundles-bucket.sh --apply    makes the changes
#
# Safe to re-run: the bucket is created only when missing, the settings are
# written whole (writing the same value again changes nothing), and the copy
# skips zips that are already there. A dry run still reads the account (it
# needs working AWS credentials) and changes nothing.
#
# The file is public by design (docs/decisions.md 2026-11-10). CORS here is not
# access control; it only lets the app's pages read the bytes.

set -euo pipefail

ACCOUNT_ID="218141621131"
REGION="us-east-1"
BUCKET="musicforge-bundles"
SOURCE="s3://musicforge-pdfs/bundles/"
ROLE="musicforge-catalog-updater"
ROLE_POLICY_NAME="musicforge-bundles-put"
# A tag's bytes never change.
CACHE_CONTROL="public, max-age=31536000, immutable"
# s3control and the other calls need a region; a shell may have none set.
export AWS_DEFAULT_REGION="$REGION"

BUCKET_POLICY='{"Version":"2012-10-17","Statement":[{"Sid":"PublicReadObjects","Effect":"Allow","Principal":"*","Action":"s3:GetObject","Resource":"arn:aws:s3:::musicforge-bundles/*"}]}'
CORS='{"CORSRules":[{"AllowedOrigins":["https://www.musicforge.org","https://musicforge.org","https://preview.musicforge.org","http://localhost:5180"],"AllowedMethods":["GET"],"MaxAgeSeconds":3000}]}'
ROLE_POLICY='{"Version":"2012-10-17","Statement":[{"Sid":"PutReleaseZips","Effect":"Allow","Action":"s3:PutObject","Resource":"arn:aws:s3:::musicforge-bundles/*"}]}'

APPLY=0
case "${1:-}" in
  "") ;;
  --apply) APPLY=1 ;;
  *) echo "usage: $0 [--apply]" >&2; exit 2 ;;
esac
if [ "$#" -gt 1 ]; then echo "usage: $0 [--apply]" >&2; exit 2; fi

command -v aws >/dev/null || { echo "aws is not installed (brew install awscli)" >&2; exit 1; }

# Prints a changing command; runs it only with --apply.
change() {
  printf '  '; printf '%q ' "$@"; printf '\n'
  if [ "$APPLY" -eq 1 ]; then "$@"; fi
}

if [ "$APPLY" -eq 1 ]; then echo "APPLYING to AWS account ${ACCOUNT_ID}"; else echo "DRY RUN on AWS account ${ACCOUNT_ID} (nothing changes; pass --apply to make the changes)"; fi

# Checks first. Each one stops the script before anything is changed.
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
[ "$ACCOUNT" = "$ACCOUNT_ID" ] || { echo "signed in to account ${ACCOUNT}, expected ${ACCOUNT_ID}; stopping" >&2; exit 1; }

# An account-wide block would refuse the public policy or make it do nothing.
# This script does not change account-wide settings. Only aws saying that no
# setting is stored means no block; any other failure (AccessDenied, throttling)
# leaves the state unknown, and an unknown state stops the script.
if ACCOUNT_BLOCK="$(aws s3control get-public-access-block --account-id "$ACCOUNT_ID" --query 'PublicAccessBlockConfiguration.[BlockPublicPolicy,RestrictPublicBuckets]' --output text 2>&1)"; then
  case "$ACCOUNT_BLOCK" in
    *True*) echo "the account-wide S3 Block Public Access setting forbids public bucket policies (BlockPublicPolicy, RestrictPublicBuckets: ${ACCOUNT_BLOCK}); stopping. Decide that setting by hand, then re-run." >&2; exit 1 ;;
  esac
else
  case "$ACCOUNT_BLOCK" in
    *NoSuchPublicAccessBlockConfiguration*) ;;
    *) echo "cannot read the account-wide S3 Block Public Access setting; stopping: ${ACCOUNT_BLOCK}" >&2; exit 1 ;;
  esac
fi

aws iam get-role --role-name "$ROLE" >/dev/null 2>&1 || { echo "the role ${ROLE} was not found in this account; stopping" >&2; exit 1; }

if HEAD_ERR="$(aws s3api head-bucket --bucket "$BUCKET" 2>&1)"; then
  BUCKET_EXISTS=1
else
  case "$HEAD_ERR" in
    *404*|*"Not Found"*) BUCKET_EXISTS=0 ;;
    *) echo "cannot read the bucket ${BUCKET} (the name may belong to another account); stopping: ${HEAD_ERR}" >&2; exit 1 ;;
  esac
fi

echo "1. Bucket '${BUCKET}' in ${REGION}"
if [ "$BUCKET_EXISTS" -eq 1 ]; then
  echo "  exists"
else
  change aws s3api create-bucket --bucket "$BUCKET" --region "$REGION"
fi

echo "2. Allow a public bucket policy on this bucket only (ACLs stay blocked)"
change aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=false,RestrictPublicBuckets=false

echo "3. Policy: anyone may read an object; nobody may list them"
change aws s3api put-bucket-policy --bucket "$BUCKET" --policy "$BUCKET_POLICY"

echo "4. CORS: GET from the app's origins"
change aws s3api put-bucket-cors --bucket "$BUCKET" --cors-configuration "$CORS"

echo "5. The role ${ROLE} may write objects to the bucket (an inline policy of its own; its other policies are untouched)"
change aws iam put-role-policy --role-name "$ROLE" --policy-name "$ROLE_POLICY_NAME" --policy-document "$ROLE_POLICY"

echo "6. Copy the zips already in ${SOURCE} (skips any that are already across)"
echo "  in the source now:"
aws s3 ls "$SOURCE" || true
change aws s3 sync "$SOURCE" "s3://${BUCKET}/" --exclude '*' --include 'bundle-*.musicforge.zip' --content-type application/zip --cache-control "$CACHE_CONTROL" --metadata-directive REPLACE

echo
if [ "$APPLY" -eq 1 ]; then
  echo "In ${BUCKET} now:"
  # An empty bucket makes `aws s3 ls` exit 1; that must not fail a finished run.
  aws s3 ls "s3://${BUCKET}/" || true
fi
echo "A release zip is served at https://${BUCKET}.s3.amazonaws.com/bundle-N.musicforge.zip (N is the release number)."
if [ "$APPLY" -eq 0 ]; then echo; echo "Dry run: nothing was changed."; fi
