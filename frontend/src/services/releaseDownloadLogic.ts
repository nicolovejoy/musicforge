// Where the library release zip is fetched from, and what a tag must look like.
// The zip lives at the root of the public bucket `musicforge-bundles`, named
// `<tag>.musicforge.zip`. The bucket is public by design (spec section 4.4,
// `docs/decisions.md` 2026-11-10): the zip is Eric's published release, no
// token is needed to read it. The tag pattern is the signed route's
// (`app.py:1255`), so a tag refused here would get a 400 there. The tag comes
// from GitHub's JSON and from the user's profile doc and is put into a URL,
// so it is checked first. Pure: no imports.

export const RELEASE_BUCKET_ORIGIN = 'https://musicforge-bundles.s3.amazonaws.com';

const RELEASE_TAG = /^bundle-[1-9][0-9]{0,5}$/;

export function isReleaseTag(tag: string): boolean {
  return RELEASE_TAG.test(tag);
}

export function publicReleaseZipUrl(tag: string): string {
  if (!isReleaseTag(tag)) throw new Error('Not a library release tag');
  return `${RELEASE_BUCKET_ORIGIN}/${tag}.musicforge.zip`;
}

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// A console line for the developer, not reader-facing copy: it keeps a broken
// bucket visible while the signed route still hides it.
export function bucketFailedWarning(bucketErr: unknown): string {
  return `Release zip: public bucket failed, trying the signed route: ${reason(bucketErr)}`;
}

export function bothSourcesFailedMessage(bucketErr: unknown, routeErr: unknown): string {
  return `Release zip download failed: bucket: ${reason(bucketErr)}; signed route: ${reason(routeErr)}`;
}
