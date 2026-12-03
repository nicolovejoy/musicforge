export type ConnectionStatus = 'unconfigured' | 'disconnected' | 'connecting' | 'connected' | 'error';

export interface TokenRecord { accessToken: string; expiresAt: number }

export const LEGACY_CONNECTED_FLAG_KEY = 'mf.drive.connected';
export const LEGACY_TOKEN_SESSION_KEY = 'mf.drive.token';
export const HAS_CONNECTED_HINT_PREFIX = 'mf.drive.has-ever-connected.';
export const TOKEN_SKEW_MS = 60_000;

export function initialStatus(): ConnectionStatus {
  return 'disconnected';
}

/** Remove credentials/flags left by the retired GIS client-token flow. */
export function clearLegacyDriveAuth(storage?: { local: Storage; session: Storage }): void {
  if (!storage && typeof window === 'undefined') return;
  try { (storage?.local ?? window.localStorage).removeItem(LEGACY_CONNECTED_FLAG_KEY); } catch { /* private mode */ }
  try { (storage?.session ?? window.sessionStorage).removeItem(LEGACY_TOKEN_SESSION_KEY); } catch { /* private mode */ }
}

/**
 * A UID-scoped, best-effort hint for the narrow case where the OAuth server
 * cannot say whether a grant exists. It is never server authority.
 */
export function readHasConnectedHint(uid: string | undefined, storage?: { local: Storage; session: Storage }): boolean {
  if (!uid) return false;
  if (!storage && typeof window === 'undefined') return false;
  try { return (storage?.local ?? window.localStorage).getItem(`${HAS_CONNECTED_HINT_PREFIX}${uid}`) === '1'; }
  catch { return false; }
}

export function writeHasConnectedHint(
  uid: string | undefined,
  connected: boolean,
  storage?: { local: Storage; session: Storage },
): void {
  if (!uid) return;
  if (!storage && typeof window === 'undefined') return;
  try {
    const local = storage?.local ?? window.localStorage;
    const key = `${HAS_CONNECTED_HINT_PREFIX}${uid}`;
    if (connected) local.setItem(key, '1');
    else local.removeItem(key);
  } catch { /* private mode */ }
}

export function isTokenUsable(token: TokenRecord | null, now: number, skewMs: number = TOKEN_SKEW_MS): boolean {
  return !!token && token.expiresAt - skewMs > now;
}

export function tokenFromResponse(resp: { access_token: string; expires_in: number }, now: number): TokenRecord {
  return { accessToken: resp.access_token, expiresAt: now + resp.expires_in * 1000 };
}
