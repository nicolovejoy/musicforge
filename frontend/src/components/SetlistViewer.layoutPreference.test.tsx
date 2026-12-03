// @vitest-environment happy-dom
//
// #987, Review Focus 2: the setlist's PDF cache follows the player's Layout and
// Hide lyrics preferences. A chart cached under the old preference reads as not
// ready after the preference changes, and the window prefetch fetches it again
// by the same path an item's key change takes (a new fetch signature).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent, act } from '@testing-library/react';
import type { Setlist } from '@/types/setlist';
import type { Instrument, SongSummary } from '@/types/catalog';
import { itemFetchSignature, chartVersionToken, pdfCacheRequestKey } from './setlistPrefetch';
import { personalRenderParamsFrom } from '@/utils/personalRenderParams';

const liveSetlist = vi.hoisted(() => ({ value: null as unknown }));
const prefs = vi.hoisted(() => ({
  chartLayout: 'spacious' as 'spacious' | 'compact' | 'extraCompact',
  hideLyricsPreference: false,
}));
// The render holder, as services/api keeps it: the provider replaces the object
// on every change (see setPreference), and every render request reads it when
// it is sent. `drawnUnder` remembers which holder object each PDF was requested
// under, by its URL and then by its blob, so a test can check what a stored
// PDF was drawn with against the signature it was stored under.
const holder = vi.hoisted(() => ({ value: {} as Record<string, string | boolean> }));
const drawnUnder = vi.hoisted(() => ({
  byUrl: new Map<string, Record<string, string | boolean>>(),
  byBlob: new WeakMap<Blob, Record<string, string | boolean>>(),
  requests: 0,
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlist: () => ({ setlist: liveSetlist.value, loading: false }),
  useSetlists: () => ({
    removeItem: vi.fn(),
    reorderItems: vi.fn(),
    updateItem: vi.fn(),
    updateItemNotes: vi.fn(),
  }),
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
vi.mock('@/services/pdfDownload', () => ({
  downloadPdfBlob: vi.fn(async (url: string) => {
    const blob = new Blob(['pdf']);
    const under = drawnUnder.byUrl.get(url);
    if (under) drawnUnder.byBlob.set(blob, under);
    return blob;
  }),
}));

const presentKeys = vi.hoisted(() => ({ value: new Set<string>() }));
const putCachedPdf = vi.hoisted(() => vi.fn().mockResolvedValue(true));
vi.mock('./pdfCacheStorage', () => ({
  getCachedPdf: vi.fn(async () => null),
  putCachedPdf,
  listCachedPdfKeys: vi.fn(async () => presentKeys.value),
  sweepPdfCache: vi.fn().mockResolvedValue(undefined),
  requestPersistentStorage: vi.fn().mockResolvedValue(false),
}));

import { SetlistViewer } from './SetlistViewer';
import { sweepPdfCache } from './pdfCacheStorage';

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
const setlist = {
  id: 'sl-layout',
  name: 'Layout Book',
  ownerId: 'nico',
  createdAt: new Date(),
  updatedAt: new Date(),
  items: [{
    id: 'item-basin',
    songTitle: song.title,
    songID: song.song_id,
    position: 0,
    notes: null,
    rendition: { title: song.title, concertKey: 'c', octaveOffset: 0 },
  }],
} as Setlist;

const song2: SongSummary = { ...song, title: 'Autumn Leaves', song_id: 'song-autumn' } as SongSummary;
const twoRowSetlist = {
  ...setlist,
  id: 'sl-layout-two',
  items: [
    setlist.items[0],
    {
      id: 'item-autumn', songTitle: song2.title, songID: song2.song_id, position: 1, notes: null,
      rendition: { title: song2.title, concertKey: 'c', octaveOffset: 0 },
    },
  ],
} as Setlist;

// Six rows: the window prefetch covers the first four, so the last two are
// requested only by a Save offline run's second batch.
const sixSongs: SongSummary[] = Array.from({ length: 6 }, (_, i) => (
  { ...song, title: `Song ${i}`, song_id: `song-${i}` } as SongSummary
));
const sixRowSetlist = {
  ...setlist,
  id: 'sl-layout-six',
  items: sixSongs.map((s, i) => ({
    id: `item-${i}`, songTitle: s.title, songID: s.song_id, position: i, notes: null,
    rendition: { title: s.title, concertKey: 'c', octaveOffset: 0 },
  })),
} as Setlist;

const OFFLINE_MARKER = `musicforge-offline-cached:${setlist.id}`;

/**
 * The player changes a preference: the context's fields and, as the provider
 * does in its layout effect, a new holder object (identity changes on every
 * change, even back to an earlier value).
 */
function setPreference(change: { chartLayout?: typeof prefs.chartLayout; hideLyrics?: boolean }) {
  if (change.chartLayout !== undefined) prefs.chartLayout = change.chartLayout;
  if (change.hideLyrics !== undefined) prefs.hideLyricsPreference = change.hideLyrics;
  holder.value = personalRenderParamsFrom({ chartLayout: prefs.chartLayout, hideLyrics: prefs.hideLyricsPreference });
}

/** One render request, recorded under the holder as it is when the request is sent. */
function requestPdf() {
  drawnUnder.requests += 1;
  const url = `https://test.local/chart-${drawnUnder.requests}.pdf`;
  drawnUnder.byUrl.set(url, holder.value);
  return { url, cached: false, generation_time_ms: 1 };
}

/** The signature the viewer builds for the one row under a preference. */
function signatureUnder(chartLayout: typeof prefs.chartLayout, hideLyrics = false, row = 0): string {
  return signatureWith(personalRenderParamsFrom({ chartLayout, hideLyrics }), row);
}

function signatureWith(personal: Record<string, string | boolean>, row: number): string {
  const rows = (liveSetlist.value as Setlist).items;
  // Every song here shares one format and core date, so one version token.
  return itemFetchSignature(rows[row], piano, chartVersionToken(song, providers), 'c', personal);
}

/** Every stored PDF, with the holder its drawing was requested under. */
function storedPdfs() {
  return putCachedPdf.mock.calls.map((call) => ({
    sig: call[0] as string,
    drawnWith: drawnUnder.byBlob.get(call[1] as Blob),
    pinned: (call[3] as { pinned?: boolean } | undefined)?.pinned === true,
  }));
}

/** No PDF is stored under a signature other than the one its drawing names. */
function expectEveryStoreSignedAsDrawn() {
  const rowCount = (liveSetlist.value as Setlist).items.length;
  for (const { sig, drawnWith } of storedPdfs()) {
    expect(drawnWith).toBeDefined();
    const signedAsDrawn = Array.from({ length: rowCount }, (_, row) => signatureWith(drawnWith!, row));
    expect(signedAsDrawn).toContain(sig);
  }
}

function element(catalog: SongSummary[] = [song], onOpenPdfUrl: () => void = vi.fn()) {
  return (
    <SetlistViewer
      setlist={liveSetlist.value as Setlist}
      instrument={piano}
      catalog={catalog}
      providers={providers}
      onOpenPdfUrl={onOpenPdfUrl}
      onOpenBarstock={vi.fn()}
      onSetlistNav={vi.fn()}
      onBack={vi.fn()}
      songViewerOpen={false}
    />
  );
}

beforeEach(() => {
  liveSetlist.value = setlist;
  setPreference({ chartLayout: 'spacious', hideLyrics: false });
  drawnUnder.byUrl.clear();
  presentKeys.value = new Set();
  vi.mocked(sweepPdfCache).mockResolvedValue(undefined);
  // A stored PDF is present under the key it was stored under, as in the Cache API.
  putCachedPdf.mockImplementation(async (sig: string) => {
    presentKeys.value.add(pdfCacheRequestKey(sig));
    return true;
  });
  generatePDF.mockImplementation(async () => requestPdf());
  if (!URL.createObjectURL) {
    URL.createObjectURL = () => 'blob:test';
    URL.revokeObjectURL = () => {};
  }
  vi.stubGlobal('alert', vi.fn());
  try { localStorage.removeItem(OFFLINE_MARKER); } catch { /* ignore */ }
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  try { localStorage.removeItem(OFFLINE_MARKER); } catch { /* ignore */ }
});

describe('the setlist PDF cache follows Layout and Hide lyrics (#987)', () => {
  it('a Layout change fetches the row again and stores it under the new signature', async () => {
    const { rerender } = render(element());
    await waitFor(() => expect(putCachedPdf).toHaveBeenCalledTimes(1));
    expect(putCachedPdf.mock.calls[0][0]).toBe(signatureUnder('spacious'));
    expect(generatePDF).toHaveBeenCalledTimes(1);

    setPreference({ chartLayout: 'compact' });
    rerender(element());

    await waitFor(() => expect(generatePDF).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(putCachedPdf).toHaveBeenCalledTimes(2));
    expect(putCachedPdf.mock.calls[1][0]).toBe(signatureUnder('compact'));
    expect(signatureUnder('compact')).not.toBe(signatureUnder('spacious'));
    expectEveryStoreSignedAsDrawn();
  });

  it('a Hide lyrics change fetches the row again and stores it under the new signature', async () => {
    const { rerender } = render(element());
    await waitFor(() => expect(putCachedPdf).toHaveBeenCalledTimes(1));

    setPreference({ hideLyrics: true });
    rerender(element());

    await waitFor(() => expect(putCachedPdf).toHaveBeenCalledTimes(2));
    expect(putCachedPdf.mock.calls[1][0]).toBe(signatureUnder('spacious', true));
    expect(signatureUnder('spacious', true)).not.toBe(signatureUnder('spacious'));
    expectEveryStoreSignedAsDrawn();
  });

  it('a row saved offline under the old preference reads as missing after the preference changes', async () => {
    localStorage.setItem(OFFLINE_MARKER, String(Date.now()));
    presentKeys.value = new Set([pdfCacheRequestKey(signatureUnder('spacious'))]);

    const { rerender } = render(element());
    await screen.findByText('Saved offline (1)');

    setPreference({ chartLayout: 'compact' });
    rerender(element());

    await screen.findByText('Save 1 missing');
    expect(screen.queryByText('Saved offline (1)')).toBeNull();
  });
});

// The preference changes while a fetch is in flight: the PDF was asked for under
// one preference, so nothing may be stored (in the Cache API or in memory) under
// that preference's signature if it may have been drawn under the other.
describe('a preference changed mid-fetch never stores a setlist chart under the old key (#987)', () => {
  /** generatePDF calls stay pending until `release()`; calls after it answer at once. */
  function holdGeneratePDF() {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    generatePDF.mockImplementation(async () => {
      // Drawn with the holder as it is when the request is sent, as api.generatePDF does.
      const response = requestPdf();
      await gate;
      return response;
    });
    return release;
  }
  const storedKeys = () => putCachedPdf.mock.calls.map((call) => call[0] as string);

  it('a window prefetch answered after the change is not stored under the old signature, and the row is fetched again under the new one', async () => {
    const release = holdGeneratePDF();
    const { rerender } = render(element());
    await waitFor(() => expect(generatePDF).toHaveBeenCalledTimes(1));

    setPreference({ chartLayout: 'compact' });
    rerender(element());
    release();

    await waitFor(() => expect(storedKeys()).toContain(signatureUnder('compact')));
    expect(storedKeys()).not.toContain(signatureUnder('spacious'));
    expect(generatePDF).toHaveBeenCalledTimes(2);
    expectEveryStoreSignedAsDrawn();
  });

  it('a tapped chart answered after the change is not stored under the old signature, and opens drawn under the new one', async () => {
    const release = holdGeneratePDF();
    const onOpenPdfUrl = vi.fn();
    const { rerender } = render(element([song], onOpenPdfUrl));
    await waitFor(() => expect(generatePDF).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText(song.title));
    await waitFor(() => expect(generatePDF).toHaveBeenCalledTimes(2));

    setPreference({ hideLyrics: true });
    rerender(element([song], onOpenPdfUrl));
    release();

    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(storedKeys()).toContain(signatureUnder('spacious', true)));
    expect(storedKeys()).not.toContain(signatureUnder('spacious', false));
    expectEveryStoreSignedAsDrawn();
  });

  it('a Save offline run over two rows whose preference changes mid-run stores and counts under the current signature only', async () => {
    liveSetlist.value = twoRowSetlist;
    const release = holdGeneratePDF();
    const { rerender } = render(element([song, song2]));
    fireEvent.click(screen.getByLabelText('Save this setlist for offline use'));
    await waitFor(() => expect(generatePDF).toHaveBeenCalled());

    setPreference({ chartLayout: 'extraCompact' });
    rerender(element([song, song2]));
    release();

    await screen.findByText('Saved offline (2)', {}, { timeout: 3000 });
    const present = presentKeys.value;
    expect(present.has(pdfCacheRequestKey(signatureUnder('extraCompact', false, 0)))).toBe(true);
    expect(present.has(pdfCacheRequestKey(signatureUnder('extraCompact', false, 1)))).toBe(true);
    expect(storedKeys()).not.toContain(signatureUnder('spacious', false, 0));
    expect(storedKeys()).not.toContain(signatureUnder('spacious', false, 1));
    expectEveryStoreSignedAsDrawn();
  });

  it('a Save offline run that outlives the setlist page stores each row under the preference it was drawn with', async () => {
    // The review's scenario (I-1): Save offline at Spacious, the page unmounts
    // (Settings is its own route), the preference goes to Compact, and the run
    // goes on. Rows 4 and 5 are first requested after the change.
    liveSetlist.value = sixRowSetlist;
    const release = holdGeneratePDF();
    const { unmount } = render(element(sixSongs));
    fireEvent.click(screen.getByLabelText('Save this setlist for offline use'));
    await waitFor(() => expect(generatePDF).toHaveBeenCalledTimes(4));

    unmount();
    setPreference({ chartLayout: 'compact' });
    release();

    await waitFor(() => expect(sweepPdfCache).toHaveBeenCalled(), { timeout: 3000 });
    expectEveryStoreSignedAsDrawn();
    const pinned = storedPdfs().filter((s) => s.pinned);
    for (let row = 0; row < 6; row++) {
      expect(pinned.map((s) => s.sig)).toContain(signatureUnder('compact', false, row));
      expect(pinned.map((s) => s.sig)).not.toContain(signatureUnder('spacious', false, row));
    }
  });

  it('a row whose preference keeps moving while it is drawn is retried a bounded number of times and stored nowhere', async () => {
    // Every request is answered after the holder has been replaced again (a new
    // object, as the provider writes it; the context is left alone, so the
    // window prefetch does not re-run and only the retries are counted).
    generatePDF.mockImplementation(async () => {
      const response = requestPdf();
      holder.value = { ...holder.value };
      return response;
    });
    render(element());

    await waitFor(() => expect(generatePDF).toHaveBeenCalledTimes(3));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(generatePDF).toHaveBeenCalledTimes(3);
    expect(putCachedPdf).not.toHaveBeenCalled();
  });

  it('the count a finished Save offline run reports is judged against the preference as it is then, not as the run began', async () => {
    liveSetlist.value = twoRowSetlist;
    const { rerender } = render(element([song, song2]));
    // The preference changes after every row is stored and before the run's
    // closing check (the sweep is the last step of the run).
    vi.mocked(sweepPdfCache).mockImplementation(async () => {
      setPreference({ chartLayout: 'compact' });
      act(() => rerender(element([song, song2])));
    });

    fireEvent.click(screen.getByLabelText('Save this setlist for offline use'));

    await screen.findByText('Save 2 missing', {}, { timeout: 3000 });
    expect(screen.queryByText('Saved offline (2)')).toBeNull();
    expect(presentKeys.value.has(pdfCacheRequestKey(signatureUnder('spacious', false, 0)))).toBe(true);
  });
});
