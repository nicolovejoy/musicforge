// @vitest-environment happy-dom
//
// #1012: offline, a LilyPond chart that is not saved under the current Layout
// and Hide lyrics preference opens from the copy saved under another
// preference for the same item, key, octave and instrument, marked as such.
// Online nothing changes, and "Save N missing" still counts the chart.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import type { Setlist, SetlistItem } from '@/types/setlist';
import type { Instrument, SongSummary } from '@/types/catalog';
import type { PdfMetadata } from '@/types/app';
import { itemFetchSignature, chartVersionToken, pdfCacheRequestKey } from './setlistPrefetch';
import { personalRenderParamsFrom } from '@/utils/personalRenderParams';
import { pdfLoadError, type PdfFailureKind } from '@/utils/pdfRetryLogic';

const liveSetlist = vi.hoisted(() => ({ value: null as unknown }));
const prefs = vi.hoisted(() => ({
  chartLayout: 'spacious' as 'spacious' | 'compact' | 'extraCompact',
  hideLyricsPreference: false,
}));
const holder = vi.hoisted(() => ({ value: {} as Record<string, string | boolean> }));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlist: () => ({ setlist: liveSetlist.value, loading: false }),
  useSetlists: () => ({ removeItem: vi.fn(), reorderItems: vi.fn(), updateItem: vi.fn(), updateItemNotes: vi.fn() }),
}));
vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [] }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'nico' } }) }));
vi.mock('@/hooks/usePublisher', () => ({ usePublisher: () => ({ publisher: null, loading: false, error: null, claim: vi.fn() }) }));
vi.mock('@/services/setlistFirestoreService', () => ({ copySetlist: vi.fn(), shareSetlistWithGroup: vi.fn(), transferSetlist: vi.fn() }));
vi.mock('@/services/userProfileService', () => ({ getUserDisplayNames: vi.fn(async () => new Map()) }));
vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ profile: null, chartLayout: prefs.chartLayout, hideLyricsPreference: prefs.hideLyricsPreference }),
}));
vi.mock('@/services/chartOptionsRegistry', () => ({ useChartOptionsRegistry: () => null }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));

const generatePDF = vi.hoisted(() => vi.fn());
vi.mock('@/services/api', () => ({
  api: { generatePDF, getCachedKeys: vi.fn() },
  getPersonalRenderParams: () => holder.value,
}));
vi.mock('@/services/pdfDownload', () => ({ downloadPdfBlob: vi.fn(async () => new Blob(['fresh'])) }));

// The Cache API tier: signature in, stored chart out.
const storedPdfs = vi.hoisted(() => new Map<string, unknown>());
vi.mock('./pdfCacheStorage', () => ({
  getCachedPdf: vi.fn(async (sig: string) => storedPdfs.get(sig) ?? null),
  putCachedPdf: vi.fn().mockResolvedValue(true),
  listCachedPdfKeys: vi.fn(async () => new Set([...storedPdfs.keys()].map(pdfCacheRequestKey))),
  sweepPdfCache: vi.fn().mockResolvedValue(undefined),
  requestPersistentStorage: vi.fn().mockResolvedValue(false),
}));

import { SetlistViewer } from './SetlistViewer';
import { putCachedPdf } from './pdfCacheStorage';

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };
const song: SongSummary = {
  title: 'Basin Street Blues',
  song_id: 'song-basin',
  default_key: 'c',
  format: 'standard',
  core_modified: '2026-08-01T00:00:00Z',
  available_params: [],
} as SongSummary;
const providers = { standard: { includeVersion: 'inc-42' } };

const untouchedItem = {
  id: 'item-basin', songTitle: song.title, songID: song.song_id, position: 0, notes: null,
  rendition: { title: song.title, concertKey: 'c', octaveOffset: 0 },
} as SetlistItem;
// The item's own Layout (Compact) and Lyrics (shown) choice, as Chart Options stores it.
const explicitItem = {
  ...untouchedItem,
  rendition: {
    title: song.title, concertKey: 'c', octaveOffset: 0,
    options: { noManualBreaks: true, noManualPageBreaks: true, noSectionBreaks: false, hideLyrics: false },
  },
} as SetlistItem;

const setlistOf = (item: SetlistItem) => ({
  id: 'sl-fallback', name: 'Fallback Book', ownerId: 'nico', createdAt: new Date(), updatedAt: new Date(), items: [item],
}) as Setlist;
const OFFLINE_MARKER = 'musicforge-offline-cached:sl-fallback';

const savedMetadata: PdfMetadata = {
  songTitle: song.title, songID: song.song_id, key: 'c', defaultKey: 'c', clef: 'treble',
  cached: true, generationTimeMs: 0, songRange: null, availableParams: [], availableOptions: null, hasLyrics: true,
};

type Layout = typeof prefs.chartLayout;
function setPreference(chartLayout: Layout, hideLyrics = false) {
  prefs.chartLayout = chartLayout;
  prefs.hideLyricsPreference = hideLyrics;
  holder.value = personalRenderParamsFrom({ chartLayout, hideLyrics });
}
function signatureUnder(chartLayout: Layout, hideLyrics = false, key = 'c', instrument = piano): string {
  const item = (liveSetlist.value as Setlist).items[0];
  return itemFetchSignature(item, instrument, chartVersionToken(song, providers), key, personalRenderParamsFrom({ chartLayout, hideLyrics }));
}
function save(sig: string, text = 'saved') {
  const blob = new Blob([text]);
  storedPdfs.set(sig, { blob, metadata: savedMetadata, pinned: true, storedAt: 1 });
  return blob;
}
// What api.generatePDF throws once its retry is spent.
const loadFailure = (kind: PdfFailureKind, status?: number) =>
  pdfLoadError('x', { stage: 'generate', kind, status, elapsedMs: 1, reported: true });
function setOnline(onLine: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(onLine);
}

function renderViewer() {
  const onOpenPdfUrl = vi.fn();
  render(
    <SetlistViewer
      setlist={liveSetlist.value as Setlist}
      instrument={piano}
      catalog={[song]}
      providers={providers}
      onOpenPdfUrl={onOpenPdfUrl}
      onOpenBarstock={vi.fn()}
      onSetlistNav={vi.fn()}
      onBack={vi.fn()}
      songViewerOpen={false}
    />,
  );
  return { onOpenPdfUrl };
}

const createObjectURL = vi.fn((blob: Blob) => `blob:test-${blobs.push(blob)}`);
const blobs: Blob[] = [];
const blobBehind = (url: string) => blobs[Number(url.replace('blob:test-', '')) - 1];

beforeEach(() => {
  liveSetlist.value = setlistOf(untouchedItem);
  storedPdfs.clear();
  blobs.length = 0;
  setPreference('spacious');
  // No network: a render request rejects the way fetch does offline.
  generatePDF.mockRejectedValue(new TypeError('Failed to fetch'));
  vi.spyOn(URL, 'createObjectURL').mockImplementation(createObjectURL as unknown as typeof URL.createObjectURL);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.stubGlobal('alert', vi.fn());
  vi.spyOn(console, 'error').mockImplementation(() => {});
  try { localStorage.removeItem(OFFLINE_MARKER); } catch { /* ignore */ }
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  try { localStorage.removeItem(OFFLINE_MARKER); } catch { /* ignore */ }
});

describe('offline, a chart saved under another Layout or Hide lyrics preference (#1012)', () => {
  it('opens the copy saved under the old Layout, marked as last saved, with no alert', async () => {
    setOnline(false);
    const saved = save(signatureUnder('spacious'));
    setPreference('compact');

    const { onOpenPdfUrl } = renderViewer();
    fireEvent.click(screen.getByText(song.title));

    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalledTimes(1));
    const [url, metadata] = onOpenPdfUrl.mock.calls[0];
    expect(blobBehind(url)).toBe(saved);
    expect(metadata).toMatchObject({ songTitle: song.title, key: 'c', shownAsLastSaved: true });
    expect(alert).not.toHaveBeenCalled();
    // Nothing is stored under the current preference's signature.
    expect(putCachedPdf).not.toHaveBeenCalled();
  });

  it('opens the copy saved under the old Hide lyrics preference', async () => {
    setOnline(false);
    const saved = save(signatureUnder('spacious', false));
    setPreference('spacious', true);

    const { onOpenPdfUrl } = renderViewer();
    fireEvent.click(screen.getByText(song.title));

    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalledTimes(1));
    expect(blobBehind(onOpenPdfUrl.mock.calls[0][0])).toBe(saved);
    expect(onOpenPdfUrl.mock.calls[0][1]).toMatchObject({ shownAsLastSaved: true });
  });

  it('the copy saved under the current preference opens unmarked', async () => {
    setOnline(false);
    save(signatureUnder('spacious'), 'old');
    const current = save(signatureUnder('compact'), 'current');
    setPreference('compact');

    const { onOpenPdfUrl } = renderViewer();
    fireEvent.click(screen.getByText(song.title));

    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalledTimes(1));
    expect(blobBehind(onOpenPdfUrl.mock.calls[0][0])).toBe(current);
    expect(onOpenPdfUrl.mock.calls[0][1].shownAsLastSaved).toBeUndefined();
  });

  it('a second tap still opens the marked copy: it is never kept as the current chart', async () => {
    setOnline(false);
    save(signatureUnder('spacious'));
    setPreference('compact');

    const { onOpenPdfUrl } = renderViewer();
    fireEvent.click(screen.getByText(song.title));
    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText(song.title));
    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalledTimes(2));
    expect(onOpenPdfUrl.mock.calls[1][1]).toMatchObject({ shownAsLastSaved: true });
  });

  it('a copy saved in another key or for another instrument is not opened: the load alert stands', async () => {
    setOnline(false);
    save(signatureUnder('spacious', false, 'ef'));
    save(signatureUnder('spacious', false, 'c', { ...piano, transposition: 'Bb' }));
    setPreference('compact');

    const { onOpenPdfUrl } = renderViewer();
    fireEvent.click(screen.getByText(song.title));

    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    expect(onOpenPdfUrl).not.toHaveBeenCalled();
  });

  // #1030: one key per drawing. An explicit item saved under one preference is
  // found under its one key after the preference changes: no fallback, no mark.
  it('an item with its own Layout and Lyrics choice opens its one drawing, unmarked', async () => {
    setOnline(false);
    liveSetlist.value = setlistOf(explicitItem);
    const saved = save(signatureUnder('spacious'));
    expect(signatureUnder('compact')).toBe(signatureUnder('spacious'));
    expect(signatureUnder('extraCompact', true)).toBe(signatureUnder('spacious'));
    setPreference('extraCompact', true);

    const { onOpenPdfUrl } = renderViewer();
    fireEvent.click(screen.getByText(song.title));

    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalledTimes(1));
    expect(blobBehind(onOpenPdfUrl.mock.calls[0][0])).toBe(saved);
    expect(onOpenPdfUrl.mock.calls[0][1].shownAsLastSaved).toBeUndefined();
    expect(alert).not.toHaveBeenCalled();
  });

  it('an item with its own Layout and Lyrics choice never opens a copy drawn another way', async () => {
    setOnline(false);
    liveSetlist.value = setlistOf(untouchedItem);
    // Saved while the item was untouched, under Spacious.
    save(signatureUnder('spacious'));
    liveSetlist.value = setlistOf(explicitItem);

    const { onOpenPdfUrl } = renderViewer();
    fireEvent.click(screen.getByText(song.title));

    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    expect(onOpenPdfUrl).not.toHaveBeenCalled();
  });

  it('a chart the device can still draw offline is drawn under the current preference, unmarked', async () => {
    setOnline(false);
    save(signatureUnder('spacious'));
    setPreference('compact');
    generatePDF.mockResolvedValue({ url: 'https://test.local/chart.pdf', cached: false, generation_time_ms: 1 });

    const { onOpenPdfUrl } = renderViewer();
    fireEvent.click(screen.getByText(song.title));

    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalledTimes(1));
    expect(onOpenPdfUrl.mock.calls[0][1].shownAsLastSaved).toBeUndefined();
  });

  it('online, a server that answers with an error alerts and the old copy is not opened', async () => {
    setOnline(true);
    save(signatureUnder('spacious'));
    setPreference('compact');
    generatePDF.mockRejectedValue(loadFailure('server', 500));

    const { onOpenPdfUrl } = renderViewer();
    fireEvent.click(screen.getByText(song.title));

    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    expect(onOpenPdfUrl).not.toHaveBeenCalled();
  });

  // Wifi with no internet: the browser says online and the request gets no answer.
  it.each(['network', 'timeout'] as const)(
    'online, a request that fails as %s opens the old copy, marked, with no alert',
    async (kind) => {
      setOnline(true);
      const saved = save(signatureUnder('spacious'));
      setPreference('compact');
      generatePDF.mockRejectedValue(loadFailure(kind));

      const { onOpenPdfUrl } = renderViewer();
      fireEvent.click(screen.getByText(song.title));

      await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalledTimes(1));
      expect(blobBehind(onOpenPdfUrl.mock.calls[0][0])).toBe(saved);
      expect(onOpenPdfUrl.mock.calls[0][1]).toMatchObject({ shownAsLastSaved: true });
      expect(alert).not.toHaveBeenCalled();
      expect(putCachedPdf).not.toHaveBeenCalled();
    },
  );

  it('online, a request that gets no answer still alerts when no copy is saved', async () => {
    setOnline(true);
    setPreference('compact');
    generatePDF.mockRejectedValue(loadFailure('network'));

    const { onOpenPdfUrl } = renderViewer();
    fireEvent.click(screen.getByText(song.title));

    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
    expect(onOpenPdfUrl).not.toHaveBeenCalled();
  });

  it('"Save N missing" still counts the chart while offline', async () => {
    setOnline(false);
    localStorage.setItem(OFFLINE_MARKER, String(Date.now()));
    save(signatureUnder('spacious'));
    setPreference('compact');

    renderViewer();

    await screen.findByText('Save 1 missing');
  });

  // #1030: the saved copy of an item with its own Layout and Lyrics choice is
  // what every preference draws, so a preference change leaves it saved.
  it('an item with its own Layout and Lyrics choice still reads as saved after a preference change', async () => {
    liveSetlist.value = setlistOf(explicitItem);
    localStorage.setItem(OFFLINE_MARKER, String(Date.now()));
    save(signatureUnder('spacious'));
    setPreference('extraCompact', true);

    renderViewer();

    await screen.findByText('Saved offline (1)');
  });
});
