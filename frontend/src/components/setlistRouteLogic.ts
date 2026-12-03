/**
 * What /setlist/:id does when the read behind it fails.
 *
 * With no route state (a reload of a direct link, a link from Browse, the page
 * after a Copy) `SetlistDetail` reads the setlist with Firestore's `getDoc`.
 * Offline, `getDoc` answers from the device's cache; when the cache does not
 * hold the document it rejects with `unavailable` ("Failed to get document
 * because the client is offline"). That says nothing about whether the setlist
 * exists, so the route stays and says the device is offline ('offline').
 * A refusal or any other failure while online leaves for /setlists ('leave'),
 * as a setlist that does not exist does.
 *
 * @param err - The rejection of the read.
 * @param navigatorOnLine - `navigator.onLine`; only the literal `false` counts
 *   as offline.
 */
export function setlistReadFailureOutcome(err: unknown, navigatorOnLine: boolean | undefined): 'offline' | 'leave' {
  if (navigatorOnLine === false) return 'offline';
  const code = (err as { code?: unknown } | null)?.code;
  return code === 'unavailable' ? 'offline' : 'leave';
}
