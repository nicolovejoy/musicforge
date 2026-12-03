import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { api, setPersonalRenderParams, API_BASE } from './api';
import { ALWAYS_ALLOWED_PARAMS } from '@/utils/paramGate';

// Bundle redesign Task 10: a Drive-held LilyPond Core file is compiled by
// POST /api/v2/render/lilypond (diskless). The server's own error text — the
// 403 allowlist message, the 422 compile failure — must reach the viewer.

vi.mock('../firebase', () => ({
  auth: { currentUser: null },
}));

function stubFetch(response: Partial<Response> & { json?: () => Promise<unknown>; blob?: () => Promise<Blob> }) {
  const fetchMock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function lastCall(fetchMock: ReturnType<typeof vi.fn>): { url: string; init: RequestInit; body: Record<string, unknown> } {
  const call = fetchMock.mock.calls.at(-1)!;
  const init = call[1] as RequestInit;
  return { url: call[0] as string, init, body: JSON.parse(init.body as string) };
}

const BASE = { lySource: '\\version "2.24"', clef: 'treble' as const, octaveOffset: 0, instrument: 'Standard Key' };

describe('api.renderLilypond', () => {
  beforeEach(() => setPersonalRenderParams({}));
  afterEach(() => {
    setPersonalRenderParams({});
    vi.unstubAllGlobals();
  });

  it('posts the Core text and rendition to the render route and returns the PDF blob', async () => {
    const pdf = new Blob(['%PDF'], { type: 'application/pdf' });
    const fetchMock = stubFetch({ ok: true, status: 200, blob: async () => pdf });
    const out = await api.renderLilypond({ ...BASE, concertKey: 'Eb', octaveOffset: -1, instrument: 'Bb' });
    expect(out).toBe(pdf);
    const { url, init, body } = lastCall(fetchMock);
    expect(url).toBe(`${API_BASE}/v2/render/lilypond`);
    expect(init.method).toBe('POST');
    expect(body).toEqual({
      ly_source: '\\version "2.24"',
      concert_key: 'ef',
      clef: 'treble',
      octave_offset: -1,
      instrument: 'Bb',
    });
  });

  it('sends a base octave as base_octave, separate from octave_offset (#684), and omits it when absent', async () => {
    const fetchMock = stubFetch({ ok: true, status: 200, blob: async () => new Blob(['%PDF']) });
    await api.renderLilypond({ ...BASE, concertKey: 'c', octaveOffset: -1, baseOctave: 1 });
    expect(lastCall(fetchMock).body).toMatchObject({ octave_offset: -1, base_octave: 1 });
    await api.renderLilypond({ ...BASE, concertKey: 'c' });
    expect(lastCall(fetchMock).body).not.toHaveProperty('base_octave');
  });

  it('two renders of the same Core at base octave 0 and +1 are different requests (#684 ruling 2)', async () => {
    // Nothing on the client caches a Drive-held LilyPond render (the route is
    // diskless and setlistPrefetch excludes the render route), so the request
    // body is the render's whole identity: it must differ.
    const fetchMock = stubFetch({ ok: true, status: 200, blob: async () => new Blob(['%PDF']) });
    await api.renderLilypond({ ...BASE, concertKey: 'c' });
    const atZero = (fetchMock.mock.calls.at(-1)![1] as RequestInit).body;
    await api.renderLilypond({ ...BASE, concertKey: 'c', baseOctave: 1 });
    const atOne = (fetchMock.mock.calls.at(-1)![1] as RequestInit).body;
    expect(atOne).not.toEqual(atZero);
  });

  it('sends a null key through as null (the Core file\'s own refrainKey)', async () => {
    const fetchMock = stubFetch({ ok: true, status: 200, blob: async () => new Blob(['%PDF']) });
    await api.renderLilypond({ ...BASE, concertKey: null });
    expect(lastCall(fetchMock).body.concert_key).toBeNull();
  });

  it('drops the mode from a minor key (the backend takes roots only, as /generate)', async () => {
    const fetchMock = stubFetch({ ok: true, status: 200, blob: async () => new Blob(['%PDF']) });
    await api.renderLilypond({ ...BASE, concertKey: 'F#m' });
    expect(lastCall(fetchMock).body.concert_key).toBe('fs');
  });

  it('merges personal render params and keeps only the always-allowed ones', async () => {
    const fetchMock = stubFetch({ ok: true, status: 200, blob: async () => new Blob(['%PDF']) });
    setPersonalRenderParams({ printNoteNames: true });
    await api.renderLilypond({ ...BASE, concertKey: 'c', params: { whatClef: 'treble_8', alternateChords: 'evans' } });
    expect(lastCall(fetchMock).body.params).toEqual({ printNoteNames: true, whatClef: 'treble_8' });
  });

  it('with no vocabulary keeps only the always-allowed floor', async () => {
    const fetchMock = stubFetch({ ok: true, status: 200, blob: async () => new Blob(['%PDF']) });
    setPersonalRenderParams({ printNoteNames: true });
    const params = { whatClef: 'treble_8', alternateChords: 'evans', lyricsLanguage: 'portuguese' };
    await api.renderLilypond({ ...BASE, concertKey: 'c', params, availableParams: null });
    expect(lastCall(fetchMock).body.params).toEqual({ printNoteNames: true, whatClef: 'treble_8' });
  });

  it("keeps the song's own options and lyricsLanguage when the input names them", async () => {
    const fetchMock = stubFetch({ ok: true, status: 200, blob: async () => new Blob(['%PDF']) });
    await api.renderLilypond({
      ...BASE,
      concertKey: 'c',
      params: { alternateChords: 'bebop', lyricsLanguage: 'portuguese', bogus: true },
      availableParams: ['alternateChords', 'lyricsLanguage', ...ALWAYS_ALLOWED_PARAMS],
    });
    const { body } = lastCall(fetchMock);
    expect(body.params).toEqual({ alternateChords: 'bebop', lyricsLanguage: 'portuguese' });
    expect(body).not.toHaveProperty('availableParams');
    expect(body).not.toHaveProperty('available_params');
  });

  it('throws the server\'s 403 message so the viewer can show it', async () => {
    stubFetch({ ok: false, status: 403, json: async () => ({ error: 'LilyPond rendering is not enabled for this account yet.' }) });
    await expect(api.renderLilypond({ ...BASE, concertKey: 'c' }))
      .rejects.toThrow('LilyPond rendering is not enabled for this account yet.');
    // renderChart reads the status: a 403 on the switch is the unavailable copy.
    await expect(api.renderLilypond({ ...BASE, concertKey: 'c' })).rejects.toMatchObject({ status: 403 });
  });

  it('throws the 422 error with its details', async () => {
    stubFetch({ ok: false, status: 422, json: async () => ({ error: 'LilyPond compilation failed', details: 'error: syntax error' }) });
    await expect(api.renderLilypond({ ...BASE, concertKey: 'c' }))
      .rejects.toThrow('LilyPond compilation failed\nerror: syntax error');
  });

  it('falls back to a status message when the error body is not JSON', async () => {
    stubFetch({ ok: false, status: 504, json: async () => { throw new Error('not json'); } });
    await expect(api.renderLilypond({ ...BASE, concertKey: 'c' })).rejects.toThrow('(504)');
  });
});
