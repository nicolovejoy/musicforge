import { isTimeout } from './fetchWithTimeout';

/**
 * Time limit for the owner's band mutations (#822): delete, remove a member,
 * make a member owner. Pure, so it can be tested with fake timers alone.
 *
 * On 10-27 a band DELETE that the backend had finished never answered, and
 * the confirmation dialog stayed busy for good. A bound turns that into an
 * `mfTimeout` rejection (fetchWithTimeout). The backend's disband is
 * idempotent (it resumes from `disbandedAt`), so a repeat after a timeout is
 * safe.
 */

/** A band mutation waits at most this long. Same number as the join POST
 *  (`GROUP_JOIN_TIMEOUT_MS`): one rule for every band call that writes. */
export const BAND_MUTATION_TIMEOUT_MS = 20_000;

/** Runs a band mutation. A timeout does not say whether the server finished,
 *  so it starts `refetch` (not awaited: the caller's dialog shows the
 *  rejection at once, over the list as it refreshes) and re-throws; any other
 *  rejection re-throws alone, since nothing changed. */
export async function withTimeoutRefetch<T>(op: () => Promise<T>, refetch: () => Promise<void>): Promise<T> {
  try {
    return await op();
  } catch (err) {
    if (isTimeout(err)) void refetch();
    throw err;
  }
}
