import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { api, setPersonalRenderParams } from './api';

// #277 param-gating fix: api.generatePDF's optional availableParams arg
// gates the outgoing params so a stored-but-orphaned choice can't 400 the
// whole request. See docs/archive.md and frontend/src/utils/paramGate.ts
// for the pure logic; this pins the wiring at the actual send chokepoint.

vi.mock('../firebase', () => ({
  auth: { currentUser: null },
}));

function stubFetchCapture() {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ url: 'x', cached: false, generation_time_ms: 1 }),
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function lastBody(fetchMock: ReturnType<typeof vi.fn>): Record<string, unknown> {
  const call = fetchMock.mock.calls.at(-1)!;
  return JSON.parse((call[1] as RequestInit).body as string);
}

describe('api.generatePDF param gating (#277)', () => {
  beforeEach(() => {
    setPersonalRenderParams({});
  });
  afterEach(() => {
    setPersonalRenderParams({});
    vi.unstubAllGlobals();
  });

  it('Água de Beber shape: a stored alternateChords is stripped when the song only declares lyricsLanguage', async () => {
    const fetchMock = stubFetchCapture();
    await api.generatePDF(
      'Água de Beber (Water to Drink)', 'a', 'C', 'treble', undefined, 0,
      { alternateChords: 'billevans', lyricsLanguage: 'portuguese' },
      ['lyricsLanguage'],
    );
    expect(lastBody(fetchMock).params).toEqual({ lyricsLanguage: 'portuguese' });
  });

  it('sends params unfiltered when availableParams is not supplied (fail open)', async () => {
    const fetchMock = stubFetchCapture();
    await api.generatePDF('Song', 'c', 'C', 'treble', undefined, 0, {
      alternateChords: 'billevans',
    });
    expect(lastBody(fetchMock).params).toEqual({ alternateChords: 'billevans' });
  });

  it('drops the whole params key when everything gets filtered out', async () => {
    const fetchMock = stubFetchCapture();
    await api.generatePDF(
      'Song', 'c', 'C', 'treble', undefined, 0,
      { alternateChords: 'billevans' },
      [],
    );
    expect(lastBody(fetchMock).params).toBeUndefined();
  });

  it('keeps personal params even when availableParams is empty', async () => {
    const fetchMock = stubFetchCapture();
    setPersonalRenderParams({ printNoteNames: true, multiMeasureChords: true });
    await api.generatePDF('Song', 'c', 'C', 'treble', undefined, 0, undefined, []);
    expect(lastBody(fetchMock).params).toEqual({
      printNoteNames: true,
      multiMeasureChords: true,
    });
  });
});
