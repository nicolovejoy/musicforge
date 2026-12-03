import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('./api', () => ({
  getAuthHeaders: vi.fn(async () => ({ 'Content-Type': 'application/json', Authorization: 'Bearer t' })),
}));
vi.mock('./apiBase', () => ({ API_BASE: '/api' }));
// A pass-through spy, so a test can see which calls are bounded and by what.
vi.mock('./fetchWithTimeout', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./fetchWithTimeout')>();
  return { ...actual, fetchWithTimeout: vi.fn(actual.fetchWithTimeout) };
});
import { bandApi, BandApiError, bandJsonToGroup } from './bandApi';
import { ALREADY_MEMBER_ERROR } from './bandApiError';
import { GROUP_JOIN_TIMEOUT_MS } from './groupJoinLogic';
import { fetchWithTimeout, isTimeout } from './fetchWithTimeout';
import { BAND_MUTATION_TIMEOUT_MS } from './bandApiLogic';
import { parseJoinCodeFromPath } from '../utils/pendingJoinLogic';

const json = (status: number, body: unknown) =>
  ({ ok: status < 400, status, json: async () => body }) as Response;

describe('bandApi', () => {
  beforeEach(() => { vi.restoreAllMocks(); });

  it('create posts only the name with auth and returns the server band', async () => {
    const band = { id: 'new', name: 'New', code: 'smoky-monk-vamp', ownerId: 'o', createdAt: null, updatedAt: null };
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(200, { band }));
    expect(await bandApi.create('New')).toEqual(band);
    expect(fetchMock).toHaveBeenCalledWith('/api/v2/bands', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ name: 'New' }),
      headers: expect.objectContaining({ Authorization: 'Bearer t' }),
    }));
  });

  it('leave posts without a body and escapes the band id', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(200, { removed: 'u' }));
    await expect(bandApi.leave('band / one')).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith('/api/v2/bands/band%20%2F%20one/leave', expect.objectContaining({
      method: 'POST', headers: expect.objectContaining({ Authorization: 'Bearer t' }),
    }));
    expect(fetchMock.mock.calls[0][1]?.body).toBeUndefined();
  });

  it.each([
    'Transfer ownership to another member before leaving.',
    'Delete the band instead — you are its only member.',
  ])('preserves the server leave refusal: %s', async (message) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(400, { error: message }));
    await expect(bandApi.leave('b1')).rejects.toMatchObject({ status: 400, message });
  });

  it('surfaces create validation and collision exhaustion', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json(400, { error: 'name is required' }))
      .mockResolvedValueOnce(json(503, { error: 'Failed to generate unique band code' }));
    await expect(bandApi.create('')).rejects.toMatchObject({ status: 400, message: 'name is required' });
    await expect(bandApi.create('New')).rejects.toMatchObject({ status: 503, message: 'Failed to generate unique band code' });
  });

  it('lookup returns the band, null on 404, and lower-cases the code in the URL', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json(200, { band: { id: 'b1', name: 'B', code: 'x', ownerId: null, createdAt: null, updatedAt: null } }))
      .mockResolvedValueOnce(json(404, { error: 'Band not found' }));
    expect((await bandApi.lookup('X'))?.id).toBe('b1');
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v2/bands/lookup?code=x');
    expect(await bandApi.lookup('nope')).toBeNull();
  });

  // #420: the code is displayed uppercase, so a link may arrive as
  // /join/SWING. It must reach the server as the same lowercase code
  // /join/swing does, for both the lookup and the join.
  it('resolves /join/SWING exactly as /join/swing', async () => {
    const band = { id: 'b1', name: 'Smoke Swing', code: 'swing', ownerId: null, createdAt: null, updatedAt: null };
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json(200, { band }));
    for (const path of ['/join/SWING', '/join/swing']) {
      const code = parseJoinCodeFromPath(path)!;
      expect((await bandApi.lookup(code))?.id).toBe('b1');
      await bandApi.join(code);
    }
    const [upperLookup, upperJoin, lowerLookup, lowerJoin] = fetchMock.mock.calls;
    expect(upperLookup[0]).toBe('/api/v2/bands/lookup?code=swing');
    expect(upperLookup[0]).toBe(lowerLookup[0]);
    expect(JSON.parse(upperJoin[1]?.body as string)).toEqual({ code: 'swing' });
    expect(upperJoin[1]?.body).toBe(lowerJoin[1]?.body);
  });

  it('join posts the code with auth headers and maps 409 to the already-member error', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json(200, { band: { id: 'b1', name: 'B', code: 'x', ownerId: 'o', createdAt: '2026-01-01T00:00:00Z', updatedAt: null }, alreadyMember: false }))
      .mockResolvedValueOnce(json(409, { error: 'Already a member of this band' }));
    const band = await bandApi.join('x');
    expect(band.ownerId).toBe('o');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/v2/bands/join');
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer t');
    expect(JSON.parse(init?.body as string)).toEqual({ code: 'x' });
    await expect(bandApi.join('x')).rejects.toMatchObject({ status: 409, message: ALREADY_MEMBER_ERROR });
  });

  describe('a stalled join (#339)', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    // A fetch that never answers but honours abort, as the real one does.
    const stallUntilAborted = () =>
      vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }));

    it('rejects with the timeout error once the limit passes, and not before', async () => {
      stallUntilAborted();
      let outcome: unknown = 'pending';
      bandApi.join('x').then(() => { outcome = 'resolved'; }, (e) => { outcome = e; });
      await vi.advanceTimersByTimeAsync(GROUP_JOIN_TIMEOUT_MS - 1);
      expect(outcome).toBe('pending');
      await vi.advanceTimersByTimeAsync(1);
      expect(isTimeout(outcome)).toBe(true);
    });

    it('leaves the other calls unbounded', async () => {
      const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(200, { removed: 'u' }));
      await bandApi.leave('b1');
      expect(fetchMock.mock.calls[0][1]?.signal).toBeUndefined();
    });
  });

  // #822: the owner's mutations are bounded like join, never a plain fetch.
  describe('band mutations are bounded (#822)', () => {
    beforeEach(() => { vi.mocked(fetchWithTimeout).mockClear(); });

    it.each([
      ['disband', () => bandApi.disband('b1'), '/api/v2/bands/b1', { bandId: 'b1', membersRemoved: 1, setlistsDeleted: 0, resumed: false }],
      ['evict', () => bandApi.evict('b1', 'u'), '/api/v2/bands/b1/members/u', { removed: 'u' }],
      ['transfer', () => bandApi.transfer('b1', 'u'), '/api/v2/bands/b1/transfer', { ownerId: 'u' }],
    ] as const)('%s goes through fetchWithTimeout with BAND_MUTATION_TIMEOUT_MS', async (_name, run, url, body) => {
      const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(200, body));
      await run();
      expect(fetchWithTimeout).toHaveBeenCalledTimes(1);
      expect(vi.mocked(fetchWithTimeout).mock.calls[0][0]).toBe(url);
      expect(vi.mocked(fetchWithTimeout).mock.calls[0][2]).toBe(BAND_MUTATION_TIMEOUT_MS);
      // The bounded path hands fetch an abort signal; the plain path does not.
      expect(fetchMock.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
    });

    describe('a stalled mutation', () => {
      beforeEach(() => { vi.useFakeTimers(); });
      afterEach(() => { vi.useRealTimers(); });

      it.each([
        ['disband', () => bandApi.disband('b1')],
        ['evict', () => bandApi.evict('b1', 'u')],
        ['transfer', () => bandApi.transfer('b1', 'u')],
      ] as const)('%s rejects with the timeout error once the limit passes, and not before', async (_name, run) => {
        // A fetch that never answers but honours abort, as the real one does.
        vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
          }));
        let outcome: unknown = 'pending';
        run().then(() => { outcome = 'resolved'; }, (e) => { outcome = e; });
        await vi.advanceTimersByTimeAsync(BAND_MUTATION_TIMEOUT_MS - 1);
        expect(outcome).toBe('pending');
        await vi.advanceTimersByTimeAsync(1);
        expect(isTimeout(outcome)).toBe(true);
      });
    });
  });

  it('evict / transfer / unshare preview / disband hit the right URLs and surface server errors', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json(200, { removed: 'u' }))
      .mockResolvedValueOnce(json(200, { ownerId: 'u' }))
      .mockResolvedValueOnce(json(200, {
        count: 2,
        setlists: [
          { id: 's1', title: 'Autumn Leaves', ownerId: 'u1' },
          { id: 's2', title: 'Blue Bossa', ownerId: 'u2' },
        ],
      }))
      .mockResolvedValueOnce(json(200, { bandId: 'b1', membersRemoved: 2, setlistsDeleted: 0, resumed: false }))
      .mockResolvedValueOnce(json(403, { error: "Only the band's owner can do that" }));
    await bandApi.evict('b1', 'u');
    await bandApi.transfer('b1', 'u');
    expect(await bandApi.unsharePreview('b1')).toEqual({
      count: 2,
      setlists: [
        { id: 's1', title: 'Autumn Leaves', ownerId: 'u1' },
        { id: 's2', title: 'Blue Bossa', ownerId: 'u2' },
      ],
    });
    expect(await bandApi.disband('b1')).toEqual({ membersRemoved: 2, setlistsDeleted: 0 });
    expect(fetchMock.mock.calls.map(c => [c[0], c[1]?.method])).toEqual([
      ['/api/v2/bands/b1/members/u', 'DELETE'],
      ['/api/v2/bands/b1/transfer', 'POST'],
      ['/api/v2/bands/b1/unshare-preview', undefined],
      ['/api/v2/bands/b1', 'DELETE'],
    ]);
    await expect(bandApi.evict('b1', 'u')).rejects.toBeInstanceOf(BandApiError);
  });

  it.each([null, {}, { count: 0 }, { count: 0, setlists: null }])(
    'rejects an empty or malformed successful preview as BandApiError: %j', async (body) => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(200, body));
      await expect(bandApi.unsharePreview('b1')).rejects.toBeInstanceOf(BandApiError);
    },
  );

  it('rejects a successful preview with an empty HTTP body as BandApiError', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 200 }));
    await expect(bandApi.unsharePreview('b1')).rejects.toBeInstanceOf(BandApiError);
  });

  it('bandJsonToGroup parses dates and drops a null ownerId', () => {
    const g = bandJsonToGroup({ id: 'b1', name: 'B', code: 'x', ownerId: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: null });
    expect(g.createdAt.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(g.ownerId).toBeUndefined();
  });
});
