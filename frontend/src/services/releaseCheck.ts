// Asks GitHub's public API (no token, CORS open) for the latest release of
// Eric's chart library. Called only when a person presses "Check now" in
// Settings → Library updates: nothing asks on load, and no result is stored.
// Every decision lives in utils/releaseCheckLogic.ts.

import { parseLatestRelease, type LatestRelease } from '@/utils/releaseCheckLogic';

export const LATEST_RELEASE_URL = 'https://api.github.com/repos/neonscribe/lilypond-lead-sheets/releases/latest';

/** Fetch and parse the latest release. null = no usable release (404 included). Throws on network failure or another HTTP error. */
export async function checkLatestRelease(): Promise<LatestRelease | null> {
  const res = await fetch(LATEST_RELEASE_URL, { headers: { Accept: 'application/vnd.github+json' } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  return parseLatestRelease(await res.json());
}
