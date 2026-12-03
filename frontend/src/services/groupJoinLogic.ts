/**
 * Time limits and outcome shape for joining a band by code (#339).
 *
 * The join POST can stall on a flaky connection and leave the button on
 * "Joining..." for the life of the tab. Bounding it creates a new problem: a
 * timed-out request tells us nothing about whether the server finished, so
 * the client has to ask. That question has three answers, and only one of
 * them may ever read as success:
 * - joined      the member doc exists
 * - not-joined  the read answered and the doc is absent
 * - unknown     the read itself failed or timed out
 *
 * Firestore and network calls live in groupService.ts; this module stays free
 * of Firebase so it can be tested with fake timers alone.
 */

import { withLookupTimeout } from './groupLookupLogic';

/** The join POST's budget. Matches the lookup (20s) and #171's PDF load. */
export const GROUP_JOIN_TIMEOUT_MS = 20_000;

/** Budget for each read in the post-timeout membership check (the code lookup
 *  that finds the group id, and the member doc read). Short on purpose: the
 *  person has already waited the full join budget. Matches the 8s instrument
 *  save limit. */
export const GROUP_JOIN_CONFIRM_TIMEOUT_MS = 8_000;

export const GROUP_JOIN_UNCONFIRMED_MESSAGE =
  "Couldn't confirm that you joined. Check your connection and try again.";

export type JoinState = 'joined' | 'not-joined' | 'unknown';

/** Raised when a join timed out and we could not establish that it landed.
 *  Retrying is safe: a repeat join answers 409 already-member. */
export class JoinUnconfirmedError extends Error {
  readonly state: Exclude<JoinState, 'joined'>;

  constructor(state: Exclude<JoinState, 'joined'>) {
    super(GROUP_JOIN_UNCONFIRMED_MESSAGE);
    this.name = 'JoinUnconfirmedError';
    this.state = state;
  }
}

/**
 * Ask whether the caller is a member. `check` resolves true when the member
 * doc exists, false when it is absent; a rejection or a missed deadline is
 * `unknown`, never `not-joined` — an unanswered question is not an answer.
 */
export async function confirmMembership(
  check: () => Promise<boolean>,
  timeoutMs: number = GROUP_JOIN_CONFIRM_TIMEOUT_MS,
): Promise<JoinState> {
  try {
    return (await withLookupTimeout(check, timeoutMs)) ? 'joined' : 'not-joined';
  } catch {
    return 'unknown';
  }
}
