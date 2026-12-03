/**
 * Band operations run in the backend (#427/#429/B10): create, join, leave,
 * evict, transfer, group-unshare preview, and delete. The server derives
 * identity from authentication and checks membership or ownership as
 * appropriate. Reads stay on Firestore.
 *
 * Deliberately does NOT import `./api` at module top: `api.ts` imports `auth`
 * from `../firebase`, which calls `getAuth(app)` at import time — fine at
 * runtime (real env vars present) but fatal in CI, where any test that merely
 * imports this module (directly, or transitively through
 * `groupLookupLogic.ts`) would initialize Firebase with no API key and throw
 * `auth/invalid-api-key` before a single test runs. `getAuthHeaders` is
 * loaded with a dynamic `import()` inside `call()` instead, so Firebase is
 * only touched when a request is actually made.
 */
import { API_BASE } from './apiBase';
import type { Group } from '../types/group';
import { ALREADY_MEMBER_ERROR, BandApiError } from './bandApiError';
import { fetchWithTimeout } from './fetchWithTimeout';
import { GROUP_JOIN_TIMEOUT_MS } from './groupJoinLogic';
import { BAND_MUTATION_TIMEOUT_MS } from './bandApiLogic';

export { ALREADY_MEMBER_ERROR, BandApiError };

export interface BandJson {
  id: string; name: string; code: string; ownerId: string | null;
  createdAt: string | null; updatedAt: string | null;
}

export interface BandUnsharePreviewSetlist {
  id: string;
  title: string;
  ownerId: string;
}

export interface BandUnsharePreview {
  count: number;
  setlists: BandUnsharePreviewSetlist[];
}

export function bandJsonToGroup(b: BandJson): Group {
  return {
    id: b.id, name: b.name, code: b.code,
    ...(b.ownerId ? { ownerId: b.ownerId } : {}),
    createdAt: b.createdAt ? new Date(b.createdAt) : new Date(),
    updatedAt: b.updatedAt ? new Date(b.updatedAt) : new Date(),
  };
}

// `timeoutMs` bounds the request; a miss rejects with the `mfTimeout` error from
// fetchWithTimeout. Join sets it (#339), and so do the owner's mutations —
// disband, evict, transfer (#822). The other calls keep their unbounded fetch
// until their own hang behaviour is tested.
async function call<T>(path: string, init: RequestInit & { allow404?: boolean; timeoutMs?: number } = {}): Promise<T | null> {
  const { getAuthHeaders } = await import('./api');
  const headers = await getAuthHeaders();
  const { timeoutMs, allow404, ...fetchInit } = init;
  const url = `${API_BASE}${path}`;
  const resp = timeoutMs === undefined
    ? await fetch(url, { ...fetchInit, headers })
    : await fetchWithTimeout(url, { ...fetchInit, headers }, timeoutMs);
  const body = await resp.json().catch(() => ({}));
  if (resp.status === 404 && allow404) return null;
  if (!resp.ok) {
    const message = resp.status === 409 && /already a member/i.test(body?.error ?? '') ? ALREADY_MEMBER_ERROR : (body?.error ?? `Request failed (${resp.status})`);
    throw new BandApiError(resp.status, message);
  }
  return body as T;
}

export const bandApi = {
  async create(name: string): Promise<BandJson> {
    const out = await call<{ band: BandJson }>('/v2/bands', { method: 'POST', body: JSON.stringify({ name }) });
    return out!.band;
  },
  async leave(bandId: string): Promise<void> {
    await call(`/v2/bands/${encodeURIComponent(bandId)}/leave`, { method: 'POST' });
  },
  async lookup(code: string): Promise<BandJson | null> {
    const out = await call<{ band: BandJson }>(`/v2/bands/lookup?code=${encodeURIComponent(code.trim().toLowerCase())}`, { allow404: true });
    return out?.band ?? null;
  },
  async join(code: string): Promise<BandJson> {
    const out = await call<{ band: BandJson }>('/v2/bands/join', { method: 'POST', body: JSON.stringify({ code: code.trim().toLowerCase() }), timeoutMs: GROUP_JOIN_TIMEOUT_MS });
    return out!.band;
  },
  async evict(bandId: string, uid: string): Promise<void> {
    await call(`/v2/bands/${encodeURIComponent(bandId)}/members/${encodeURIComponent(uid)}`, { method: 'DELETE', timeoutMs: BAND_MUTATION_TIMEOUT_MS });
  },
  async transfer(bandId: string, toUid: string): Promise<void> {
    await call(`/v2/bands/${encodeURIComponent(bandId)}/transfer`, { method: 'POST', body: JSON.stringify({ toUid }), timeoutMs: BAND_MUTATION_TIMEOUT_MS });
  },
  async unsharePreview(bandId: string): Promise<BandUnsharePreview> {
    const out = await call<BandUnsharePreview>(`/v2/bands/${encodeURIComponent(bandId)}/unshare-preview`);
    if (!out || !Number.isInteger(out.count) || out.count < 0 || !Array.isArray(out.setlists)) {
      throw new BandApiError(502, 'Invalid band unshare preview response');
    }
    return out;
  },
  async disband(bandId: string): Promise<{ membersRemoved: number; setlistsDeleted: number }> {
    const out = await call<{ membersRemoved: number; setlistsDeleted: number }>(`/v2/bands/${encodeURIComponent(bandId)}`, { method: 'DELETE', timeoutMs: BAND_MUTATION_TIMEOUT_MS });
    return { membersRemoved: out!.membersRemoved, setlistsDeleted: out!.setlistsDeleted };
  },
};
