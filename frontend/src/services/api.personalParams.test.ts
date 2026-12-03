import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { api, setPersonalRenderParams } from './api';
import { layoutToOptions } from '@/utils/chartLayout';

// Personal render params (#140 Part C, #524) are merged into
// every generatePDF call from a module-level holder set by UserProfileContext,
// without threading a new arg through call sites. Explicit rendition params win
// on collision; clearing the holder drops them from the payload.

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

describe('api personal render params (#140 Part C)', () => {
  beforeEach(() => {
    setPersonalRenderParams({});
  });
  afterEach(() => {
    setPersonalRenderParams({});
    vi.unstubAllGlobals();
  });

  it('omits params entirely when no personal params and none passed', async () => {
    const fetchMock = stubFetchCapture();
    await api.generatePDF('Song', 'c', 'C', 'treble');
    expect(lastBody(fetchMock).params).toBeUndefined();
  });

  it('injects printNoteNames into every render once set', async () => {
    const fetchMock = stubFetchCapture();
    setPersonalRenderParams({ printNoteNames: true });
    await api.generatePDF('Song', 'c', 'C', 'treble');
    expect(lastBody(fetchMock).params).toEqual({ printNoteNames: true });
  });

  it('injects multiMeasureChords into every render once set', async () => {
    const fetchMock = stubFetchCapture();
    setPersonalRenderParams({ multiMeasureChords: true });
    await api.generatePDF('Song', 'c', 'C', 'treble');
    expect(lastBody(fetchMock).params).toEqual({ multiMeasureChords: true });
  });

  it('merges both personal preferences into the same render', async () => {
    const fetchMock = stubFetchCapture();
    setPersonalRenderParams({ printNoteNames: true, multiMeasureChords: true });
    await api.generatePDF('Song', 'c', 'C', 'treble');
    expect(lastBody(fetchMock).params).toEqual({
      printNoteNames: true,
      multiMeasureChords: true,
    });
  });

  it('merges personal params with explicit rendition params', async () => {
    const fetchMock = stubFetchCapture();
    setPersonalRenderParams({ printNoteNames: true });
    await api.generatePDF('Song', 'c', 'C', 'treble', undefined, 0, {
      hideLyrics: true,
    });
    expect(lastBody(fetchMock).params).toEqual({
      printNoteNames: true,
      hideLyrics: true,
    });
  });

  it('lets explicit rendition params win on collision', async () => {
    const fetchMock = stubFetchCapture();
    setPersonalRenderParams({ printNoteNames: true });
    await api.generatePDF('Song', 'c', 'C', 'treble', undefined, 0, {
      printNoteNames: false,
    });
    expect(lastBody(fetchMock).params).toEqual({ printNoteNames: false });
  });

  it("sends no layout key when a chart's explicit Spacious meets a Compact preference", async () => {
    const fetchMock = stubFetchCapture();
    setPersonalRenderParams({ noManualBreaks: true, noManualPageBreaks: true });
    await api.generatePDF('Song', 'c', 'C', 'treble', undefined, 0, layoutToOptions('spacious'));
    expect(lastBody(fetchMock).params).toBeUndefined();
  });

  it('drops personal params after the holder is cleared', async () => {
    const fetchMock = stubFetchCapture();
    setPersonalRenderParams({ printNoteNames: true });
    setPersonalRenderParams({});
    await api.generatePDF('Song', 'c', 'C', 'treble');
    expect(lastBody(fetchMock).params).toBeUndefined();
  });
});
