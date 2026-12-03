/**
 * Timeout + retry policy for looking a band up by its join code.
 *
 * A bare Firestore `getDocs` on a device that loses the network mid-request
 * never settles — the promise stays pending for the life of the tab. Scanning
 * a band join QR on flaky wifi therefore parked the join flow on its "Looking
 * up band..." spinner indefinitely (iPad join-QR hang, 2026-08-24 incident
 * handoff), with no error, no retry and no way out but closing the tab.
 *
 * This is the web sibling of the #171 treatment for stuck PDF loads: bound
 * each attempt at 20s, spend two attempts, then fail loudly so the caller can
 * render an explicit failure state with a Retry.
 *
 * Two outcomes must stay distinguishable downstream, because they read
 * completely differently to a person holding a phone at a gig:
 * - the lookup ANSWERED and there is no such band → resolves `null`, no retry
 * - the lookup never answered → rejects `GroupLookupFailedError`, retryable
 *
 * Firestore calls live in groupService.ts; this module stays free of Firebase
 * so it can be tested with fake timers alone.
 */

import { BandApiError } from './bandApiError';

/** One attempt's budget. Matches #171's PDF-load timeout. */
export const GROUP_LOOKUP_TIMEOUT_MS = 20_000;

/** Total attempts, not extra attempts: one try plus one retry. */
export const GROUP_LOOKUP_MAX_ATTEMPTS = 2;

/** Shown wherever a lookup failure surfaces — join landing, Join Band modal,
 *  the code-collision check behind band creation. */
export const GROUP_LOOKUP_FAILED_MESSAGE =
  "Couldn't reach the server. Check your connection and try again.";

export type GroupLookupFailureKind = 'timeout' | 'error';

/** Raised only when every attempt is spent. Never raised for a code that
 *  simply does not exist — that resolves `null`. */
export class GroupLookupFailedError extends Error {
  readonly kind: GroupLookupFailureKind;
  readonly attempts: number;
  readonly reason: unknown;

  constructor(kind: GroupLookupFailureKind, attempts: number, reason: unknown) {
    super(GROUP_LOOKUP_FAILED_MESSAGE);
    this.name = 'GroupLookupFailedError';
    this.kind = kind;
    this.attempts = attempts;
    this.reason = reason;
  }
}

export function isGroupLookupFailure(err: unknown): err is GroupLookupFailedError {
  return err instanceof GroupLookupFailedError;
}

/** `attemptsMade` is 1-based: the count of attempts already spent, including
 *  the one that just failed. `err` lets a 4xx `BandApiError` short-circuit
 *  the retry: the server already answered definitively (bad request, not a
 *  member, forbidden, ...), so spending a second attempt on it would only
 *  delay a failure that a network retry can never fix. A 5xx is still worth
 *  a second try — that's the server having a bad moment, not the request
 *  being wrong. */
export function shouldRetryLookup(
  attemptsMade: number,
  maxAttempts: number = GROUP_LOOKUP_MAX_ATTEMPTS,
  err?: unknown,
): boolean {
  if (err instanceof BandApiError && err.status < 500) return false;
  return attemptsMade < maxAttempts;
}

class LookupTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Band lookup timed out after ${timeoutMs}ms`);
    this.name = 'LookupTimeoutError';
  }
}

/**
 * Bound one attempt. The underlying request is not cancellable — a late
 * answer is simply ignored — but the caller stops waiting on it, which is the
 * whole point.
 */
export function withLookupTimeout<T>(
  op: () => Promise<T>,
  timeoutMs: number = GROUP_LOOKUP_TIMEOUT_MS,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new LookupTimeoutError(timeoutMs)), timeoutMs);
    const finish = <A>(settle: (arg: A) => void) => (arg: A) => {
      clearTimeout(timer);
      settle(arg);
    };
    try {
      op().then(finish(resolve), finish(reject));
    } catch (err) {
      clearTimeout(timer);
      reject(err);
    }
  });
}

export interface LookupRetryOptions {
  timeoutMs?: number;
  maxAttempts?: number;
}

/**
 * Run `op` under the timeout, retrying up to the attempt budget. Deliberately
 * no backoff between attempts: the 20s timeout already is the wait, and a
 * person staring at a spinner has spent long enough.
 */
export async function runWithLookupRetry<T>(
  op: () => Promise<T>,
  options: LookupRetryOptions = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? GROUP_LOOKUP_TIMEOUT_MS;
  const maxAttempts = options.maxAttempts ?? GROUP_LOOKUP_MAX_ATTEMPTS;

  let attempts = 0;
  for (;;) {
    try {
      return await withLookupTimeout(op, timeoutMs);
    } catch (err) {
      attempts += 1;
      if (!shouldRetryLookup(attempts, maxAttempts, err)) {
        const kind: GroupLookupFailureKind =
          err instanceof LookupTimeoutError ? 'timeout' : 'error';
        throw new GroupLookupFailedError(kind, attempts, err);
      }
    }
  }
}
