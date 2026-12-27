/**
 * Lives apart from `api.ts` because that module imports `auth` from
 * `../firebase`, which initializes Firebase at import time — fatal under
 * vitest on CI (`auth/invalid-api-key`). `bandApi.ts` needs the deadline
 * without that import.
 */

/**
 * fetch with a hard deadline. Without one a wedged generate hangs the viewer
 * forever — the failure mode the retired iOS app already guarded against (#171, 20s).
 * A deadline abort is reported as a timeout, distinct from a network error,
 * because the two say different things about where the request died.
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  if (typeof AbortController === 'undefined') return fetch(url, init);
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (timedOut) throw Object.assign(new Error('Request timed out'), { mfTimeout: true });
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export function isTimeout(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { mfTimeout?: boolean }).mfTimeout === true;
}
