/** Pending band-join survival through sign-in + onboarding (#252).
 *
 * `/join/<code>` visited while signed out (or before a profile exists) must
 * not lose the code — the sign-in wall and onboarding modal fully replace
 * the routed app, so `location.pathname` alone can't carry the code across
 * those screens. This module is the pure state machine: parse the code out
 * of a path, and serialize/deserialize a timestamped record so a stale
 * record (browser left open for hours, or a different join link visited
 * later) doesn't resurrect and silently join the wrong band.
 *
 * The localStorage wrapper functions are thin IO shells over the pure
 * functions below — the pure functions carry the unit tests.
 */

export const PENDING_JOIN_STORAGE_KEY = 'musicforge_pending_join';

/** How long a captured join code stays valid. Generous enough to cover a
 *  full sign-in + onboarding flow (including switching to a phone for Face
 *  ID), short enough that a browser left open overnight won't replay a join
 *  from a link the user has forgotten about. */
export const PENDING_JOIN_MAX_AGE_MS = 30 * 60 * 1000; // 30 minutes

export interface PendingJoinRecord {
  code: string;
  savedAt: number;
  /** The person met the signed-out landing for this code, which promises
   *  "you'll join the band automatically": the join then needs no confirm.
   *  Absent on records written before this field and on a signed-in open. */
  sawLanding?: boolean;
}

/** A pending join as the app reads it back. */
export interface PendingJoin {
  code: string;
  sawLanding: boolean;
}

/** Extracts the band code from a `/join/:code` pathname. Returns null for
 *  any other path, or for an empty/whitespace-only code. */
export function parseJoinCodeFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/join\/([^/]+)\/?$/);
  if (!match) return null;
  const code = decodeURIComponent(match[1]).trim();
  return code.length > 0 ? code : null;
}

/** Serializes a code + capture time into the storage format. */
export function serializePendingJoin(code: string, savedAt: number, sawLanding = false): string {
  return JSON.stringify({ code, savedAt, sawLanding } satisfies PendingJoinRecord);
}

/** The record to store for a visit to `/join/:code`. The landing's promise is
 *  never downgraded for the same code: after sign-in the path is still
 *  `/join/:code`, and that signed-in save must not erase what the signed-out
 *  one recorded. A different code, or an expired record, starts over. */
export function nextPendingJoin(
  existingRaw: string | null,
  code: string,
  sawLanding: boolean,
  now: number,
  maxAgeMs: number = PENDING_JOIN_MAX_AGE_MS,
): string {
  const existing = deserializePendingJoinRecord(existingRaw, now, maxAgeMs);
  const keep = existing !== null && existing.code === code && existing.sawLanding;
  return serializePendingJoin(code, now, sawLanding || keep);
}

/** Parses a stored record, discarding anything malformed, empty, or older
 *  than `maxAgeMs`. `now` and `maxAgeMs` are passed in (not read from
 *  Date.now()/the constant above) so this stays a pure function to test. */
export function deserializePendingJoin(
  raw: string | null,
  now: number,
  maxAgeMs: number = PENDING_JOIN_MAX_AGE_MS,
): string | null {
  return deserializePendingJoinRecord(raw, now, maxAgeMs)?.code ?? null;
}

/** As `deserializePendingJoin`, with whether the landing was met. Only the
 *  literal `true` counts: anything else in the field is a plain join. */
export function deserializePendingJoinRecord(
  raw: string | null,
  now: number,
  maxAgeMs: number = PENDING_JOIN_MAX_AGE_MS,
): PendingJoin | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    typeof (parsed as PendingJoinRecord).code !== 'string' ||
    typeof (parsed as PendingJoinRecord).savedAt !== 'number'
  ) {
    return null;
  }
  const record = parsed as PendingJoinRecord;
  if (record.code.trim().length === 0) return null;
  if (now - record.savedAt > maxAgeMs || now < record.savedAt) return null;
  return { code: record.code, sawLanding: record.sawLanding === true };
}

// --- localStorage wrappers (thin IO shells) ---

/** Persists a just-visited join code. Call on every render/navigation where
 *  the current path is `/join/:code` — cheap and idempotent. */
export function savePendingJoinCode(code: string, sawLanding = false): void {
  try {
    localStorage.setItem(
      PENDING_JOIN_STORAGE_KEY,
      nextPendingJoin(localStorage.getItem(PENDING_JOIN_STORAGE_KEY), code, sawLanding, Date.now()),
    );
  } catch {
    /* localStorage may be disabled */
  }
}

/** Reads back a non-expired pending join code, or null. */
export function loadPendingJoinCode(): string | null {
  try {
    return deserializePendingJoin(localStorage.getItem(PENDING_JOIN_STORAGE_KEY), Date.now());
  } catch {
    return null;
  }
}

/** Reads back a non-expired pending join with its landing flag, or null. */
export function loadPendingJoin(): PendingJoin | null {
  try {
    return deserializePendingJoinRecord(localStorage.getItem(PENDING_JOIN_STORAGE_KEY), Date.now());
  } catch {
    return null;
  }
}

/** Clears the pending join. Call once it's been handed off to the join UI
 *  (or discarded) so it can't replay on a later, unrelated visit. */
export function clearPendingJoinCode(): void {
  try {
    localStorage.removeItem(PENDING_JOIN_STORAGE_KEY);
  } catch {
    /* localStorage may be disabled */
  }
}
