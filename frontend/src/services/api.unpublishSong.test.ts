import { describe, it, expect, vi, afterEach } from 'vitest';
import { api, API_BASE } from './api';

// #947: a failed unpublish carries the HTTP status, so the caller can tell
// "already gone from the catalog" (404) from a real failure.

vi.mock('../firebase', () => ({
  auth: { currentUser: null },
}));

afterEach(() => { vi.unstubAllGlobals(); });

describe('api.unpublishSong', () => {
  it('posts the title to the unpublish route', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ success: true, title: 'Tune' }) });
    vi.stubGlobal('fetch', fetchMock);
    await expect(api.unpublishSong('Tune')).resolves.toEqual({ success: true, title: 'Tune' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${API_BASE}/v2/songwriter/unpublish`);
    expect(JSON.parse(init.body)).toEqual({ title: 'Tune' });
  });

  it('a 404 rejects with the server text and status 404', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => ({ error: 'Song not found: Tune' }) }));
    await expect(api.unpublishSong('Tune')).rejects.toMatchObject({ message: 'Song not found: Tune', status: 404 });
  });

  it('a body that is not JSON rejects with the fallback text and the status', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 502, json: async () => { throw new Error('not json'); } }));
    await expect(api.unpublishSong('Tune')).rejects.toMatchObject({ message: 'Unpublish failed', status: 502 });
  });
});
