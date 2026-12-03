// Server-backed Google Drive OAuth. Refresh tokens never enter this module:
// the browser keeps only one short-lived access token in memory.
import type { TokenGetter } from './driveClient';
import { DriveError } from './driveTypes';
import {
  clearLegacyDriveAuth, initialStatus, isTokenUsable, readHasConnectedHint,
  tokenFromResponse, writeHasConnectedHint,
  type ConnectionStatus, type TokenRecord,
} from './driveConnectionLogic';

interface TokenResponse { access_token: string; expires_in: number }

export interface DriveOAuthApi {
  start(returnTo?: string): Promise<{ authorizationUrl: string }>;
  token(): Promise<TokenResponse>;
  disconnect(returnTo?: string): Promise<void>;
}

export class DriveOAuthApiError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(status: number, code?: string) {
    super(code ?? `Drive OAuth request failed (${status})`);
    this.status = status;
    this.code = code;
  }
}

async function backendCall<T>(uid: string, path: string, init: RequestInit): Promise<T> {
  // Same-origin proxy keeps the OAuth state cookie first-party on Safari.
  const { auth } = await import('@/firebase');
  const user = auth.currentUser;
  if (!user || user.uid !== uid) throw new DriveError('unauthorized', 'disconnected');
  const idToken = await user.getIdToken();
  if (auth.currentUser?.uid !== uid) throw new DriveError('unauthorized', 'disconnected');
  const response = await fetch(`/api${path}`, {
    ...init, credentials: 'same-origin',
    headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new DriveOAuthApiError(response.status, body?.code);
  return body as T;
}

export function createDriveOAuthApi(uid: string): DriveOAuthApi {
  return {
    start: (returnTo) => backendCall(uid, '/v2/drive/oauth/start', { method: 'POST', body: JSON.stringify({ returnTo }) }),
    token: () => backendCall(uid, '/v2/drive/oauth/token', { method: 'POST' }),
    disconnect: () => backendCall(uid, '/v2/drive/oauth', { method: 'DELETE' }),
  };
}

export interface DriveConnection {
  status(): ConnectionStatus;
  connect(returnTo?: string): Promise<void>;
  /** Probe the server for this signed-in user's persisted grant. */
  restore(): Promise<boolean>;
  /** null until the server determines whether a grant exists. */
  remembered(): boolean | null;
  /** Best-effort local evidence, consulted only while server authority is unknown. */
  hasConnectedBefore(): boolean;
  disconnect(returnTo?: string): Promise<void>;
  /** Clear this user's in-memory state on Firebase sign-out; do not revoke. */
  reset(): void;
  getToken: TokenGetter;
  subscribe(listener: (s: ConnectionStatus) => void): () => void;
}

export interface DriveConnectionOptions {
  /** Required in production so the persisted connection hint cannot cross accounts. */
  uid: string;
}

function disconnectedError(error: unknown): boolean {
  return error instanceof DriveOAuthApiError &&
    error.code === 'drive_not_connected';
}

function unconfiguredError(error: unknown): boolean {
  return error instanceof DriveOAuthApiError && error.code === 'oauth_not_configured';
}

export function createDriveConnection(
  api: DriveOAuthApi,
  navigate: (url: string) => void = (url) => window.location.assign(url),
  legacyStorage?: { local: Storage; session: Storage },
  options?: DriveConnectionOptions,
): DriveConnection {
  clearLegacyDriveAuth(legacyStorage);
  let status: ConnectionStatus = initialStatus();
  let remembered: boolean | null = null;
  let hasConnectedBefore = readHasConnectedHint(options?.uid, legacyStorage);
  let token: TokenRecord | null = null;
  let inFlight: Promise<TokenRecord> | null = null;
  let generation = 0;
  let active = true;
  let disconnectingGeneration: number | null = null;
  const listeners = new Set<(s: ConnectionStatus) => void>();

  function setStatus(next: ConnectionStatus) {
    status = next;
    listeners.forEach((listener) => listener(next));
  }

  function clearDisconnected() {
    remembered = false;
    hasConnectedBefore = false;
    writeHasConnectedHint(options?.uid, false, legacyStorage);
    token = null;
    setStatus('disconnected');
  }

  function confirmConnected() {
    remembered = true;
    hasConnectedBefore = true;
    writeHasConnectedHint(options?.uid, true, legacyStorage);
  }

  function staleRequest(requestGeneration: number): DriveError | null {
    return requestGeneration === generation ? null : new DriveError('unauthorized', 'disconnected');
  }

  function retryableTokenError(error: unknown): boolean {
    return !disconnectedError(error) && !unconfiguredError(error) &&
      !(error instanceof DriveError && error.message === 'disconnected');
  }

  function requestToken(): Promise<TokenRecord> {
    if (!active) return Promise.reject(new DriveError('unauthorized', 'disconnected'));
    if (inFlight) return inFlight;
    const requestGeneration = generation;
    const promise = (async () => {
      // A single retry is shared by getToken() and restore(), so a caller
      // cannot turn one transient backend failure into multiple probes.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const response = await api.token();
          const stale = staleRequest(requestGeneration);
          if (stale) throw stale;
          const record = tokenFromResponse(response, Date.now());
          token = record;
          confirmConnected();
          setStatus('connected');
          return record;
        } catch (error) {
          const stale = staleRequest(requestGeneration);
          if (stale) throw stale;
          if (attempt === 1 || !retryableTokenError(error)) throw error;
          await new Promise((resolve) => setTimeout(resolve, 250));
          const afterBackoff = staleRequest(requestGeneration);
          if (afterBackoff) throw afterBackoff;
        }
      }
      throw new Error('unreachable');
    })().finally(() => {
      if (inFlight === promise) inFlight = null;
    });
    inFlight = promise;
    return promise;
  }

  function handleTokenFailure(error: unknown): void {
    if (disconnectedError(error)) clearDisconnected();
    else if (unconfiguredError(error)) setStatus('unconfigured');
    else if (error instanceof DriveError && error.message === 'disconnected') {
      // Disconnect deliberately disables token use before its revoke call
      // settles, while the UI still shows the existing connected store.
      if (disconnectingGeneration === null) setStatus('disconnected');
    }
    else {
      // A failed request says nothing about the grant. Preserve both the
      // positive server result and the local has-ever-connected hint.
      if (remembered !== true) remembered = null;
      setStatus('error');
    }
  }

  const getToken: TokenGetter = async (options) => {
    if (!options?.forceRefresh && isTokenUsable(token, Date.now())) return token!.accessToken;
    const requestGeneration = generation;
    try {
      return (await requestToken()).accessToken;
    } catch (error) {
      // A completion from a prior Firebase account or a superseded disconnect
      // must not overwrite the state established by the current generation.
      if (requestGeneration === generation) handleTokenFailure(error);
      throw error;
    }
  };

  return {
    status: () => status,
    remembered: () => remembered,
    hasConnectedBefore: () => hasConnectedBefore,
    async connect(returnTo = window.location.pathname + window.location.search + window.location.hash) {
      const requestGeneration = ++generation;
      inFlight = null;
      token = null;
      setStatus('connecting');
      try {
        const { authorizationUrl } = await api.start(returnTo);
        if (requestGeneration !== generation) return;
        navigate(authorizationUrl);
      } catch (error) {
        if (requestGeneration === generation) setStatus(unconfiguredError(error) ? 'unconfigured' : 'error');
        throw error;
      }
    },
    async restore() {
      // Do not let a Settings re-probe resurrect access while the server is
      // revoking it. The disconnect's generation remains authoritative.
      if (disconnectingGeneration !== null) return false;
      const requestGeneration = generation;
      active = true;
      // Settings may call restore again. A still-usable in-memory token is
      // already proof of a live connection, so do not churn status or probe.
      if (isTokenUsable(token, Date.now())) return true;
      setStatus('connecting');
      try {
        await requestToken();
        return requestGeneration === generation;
      } catch (error) {
        if (requestGeneration !== generation) return false;
        handleTokenFailure(error);
        return false;
      }
    },
    async disconnect() {
      const previous = { active, status, remembered, token };
      active = false;
      const requestGeneration = ++generation;
      disconnectingGeneration = requestGeneration;
      token = null;
      inFlight = null;
      // Keep the connected store visible until revocation settles.
      try {
        await api.disconnect();
        if (requestGeneration === generation) clearDisconnected();
      } catch (error) {
        if (requestGeneration !== generation) throw error;
        active = previous.active;
        remembered = previous.remembered;
        token = previous.token;
        setStatus(previous.status);
        throw error;
      } finally {
        if (disconnectingGeneration === requestGeneration) disconnectingGeneration = null;
      }
    },
    reset() {
      active = false;
      generation += 1;
      inFlight = null;
      token = null;
      remembered = null;
      setStatus('disconnected');
    },
    getToken,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}
