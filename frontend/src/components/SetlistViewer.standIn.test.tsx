// @vitest-environment happy-dom
//
// Chart import Phase 3, Part B: a reader of a shared setlist whose row names a
// chart they do not hold (the owner's Drive PDF) opens their own chart of the
// song, and the row says so. A row carrying its file's hash opens the reader's
// copy of the same bytes as an exact match, with no line. With no chart of the
// song on the shelf the row still says "Not in your library".
// Harness follows SetlistViewer.uploadedPdfGuard.test.tsx.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import type { Setlist, SetlistItem } from '@/types/setlist';
import type { Instrument, SongSummary } from '@/types/catalog';
import type { PdfMetadata } from '@/types/app';

const liveSetlist = vi.hoisted(() => ({ value: null as unknown }));
const presentKeys = vi.hoisted(() => ({ value: new Set<string>() }));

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
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'reader' } }) }));
vi.mock('@/hooks/usePublisher', () => ({ usePublisher: () => ({ publisher: null, loading: false, error: null, claim: vi.fn() }) }));
vi.mock('@/services/setlistFirestoreService', () => ({ copySetlist: vi.fn(), shareSetlistWithGroup: vi.fn(), transferSetlist: vi.fn() }));
vi.mock('@/services/userProfileService', () => ({ getUserDisplayNames: vi.fn(async () => new Map()) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ profile: null }) }));
vi.mock('@/services/chartOptionsRegistry', () => ({ useChartOptionsRegistry: () => null }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));

const generatePDF = vi.hoisted(() => vi.fn());
const getCachedKeys = vi.hoisted(() => vi.fn());

vi.mock('@/services/api', () => ({ getPersonalRenderParams: (() => { const held = {}; return () => held; })(), api: { generatePDF, getCachedKeys } }));
vi.mock('@/services/pdfDownload', () => ({ downloadPdfBlob: vi.fn() }));

vi.mock('./pdfCacheStorage', () => ({
  getCachedPdf: vi.fn().mockResolvedValue(null),
  putCachedPdf: vi.fn().mockResolvedValue(true),
  listCachedPdfKeys: vi.fn(async () => presentKeys.value),
  sweepPdfCache: vi.fn().mockResolvedValue(undefined),
  requestPersistentStorage: vi.fn().mockResolvedValue(false),
}));

import { SetlistViewer } from './SetlistViewer';
import { chartVersionToken, itemFetchSignature, pdfCacheRequestKey, rowChartVersion } from './setlistPrefetch';

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };

// The reader's own uploaded PDF of the song, with no key of its own.
const readersWave = {
  title: 'Wave',
  song_id: 'drv:readers-file',
  default_key: '',
  format: 'pdf-upload',
  pdf_file_id: 'readers-file',
  owner_id: 'reader',
  chart_sha256: 'sha-readers',
  available_params: [],
} as unknown as SongSummary;

// The reader's copy of the owner's exact file, under another title.
const readersCopy = {
  ...readersWave,
  title: 'Wave (Bb)',
  song_id: 'drv:readers-copy',
  pdf_file_id: 'readers-copy',
  chart_sha256: 'sha-owners',
} as unknown as SongSummary;

const ownersRow = (extra: Partial<SetlistItem> = {}): SetlistItem => ({
  id: 'item-1',
  songTitle: 'Wave',
  songID: 'drv:owners-file',
  position: 0,
  notes: null,
  rendition: { title: 'Wave', concertKey: '', octaveOffset: 0 },
  ...extra,
});

const sharedSetlist = (item: SetlistItem): Setlist => ({
  id: 'sl-1',
  name: 'Friday Gig',
  ownerId: 'owner',
  shares: [{ kind: 'group', id: 'band' }],
  createdAt: new Date(),
  updatedAt: new Date(),
  items: [item],
});

const metadataFor = (song: SongSummary): PdfMetadata => ({
  songTitle: song.title,
  songID: song.song_id,
  key: 'c',
  defaultKey: 'c',
  clef: 'treble',
  cached: true,
  generationTimeMs: 0,
  uploaded: true,
});

function renderViewer(catalog: SongSummary[], opts: { pdfOpener?: boolean; standInReady?: boolean } = {}) {
  const onOpenPdfUrl = vi.fn();
  const onOpenUploadedPdf = vi.fn<(song: SongSummary) => Promise<{ pdfUrl: string; metadata: PdfMetadata }>>(
    async (song) => ({ pdfUrl: 'blob:uploaded', metadata: metadataFor(song) }),
  );
  render(
    <SetlistViewer
      setlist={liveSetlist.value as Setlist}
      instrument={piano}
      catalog={catalog}
      providers={undefined}
      onOpenPdfUrl={onOpenPdfUrl}
      onOpenBarstock={vi.fn()}
      onSetlistNav={vi.fn()}
      onOpenUploadedPdf={opts.pdfOpener === false ? undefined : onOpenUploadedPdf}
      onBack={vi.fn()}
      songViewerOpen={false}
      {...(opts.standInReady === undefined ? {} : { standInReady: opts.standInReady })}
    />
  );
  return { onOpenPdfUrl, onOpenUploadedPdf };
}

const OFFLINE_MARKER = 'musicforge-offline-cached:sl-1';

beforeEach(() => {
  presentKeys.value = new Set();
  vi.stubGlobal('alert', vi.fn());
});

afterEach(() => {
  try { localStorage.removeItem(OFFLINE_MARKER); } catch { /* ignore */ }
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('a shared setlist row naming the owner\'s PDF opens the reader\'s own chart of the song', () => {
  it('says "Your own chart" in place of "Not in your library", and a tap opens the reader\'s PDF', async () => {
    liveSetlist.value = sharedSetlist(ownersRow());
    const { onOpenPdfUrl, onOpenUploadedPdf } = renderViewer([readersWave]);

    expect(screen.getByText('Your own chart')).toBeTruthy();
    expect(screen.queryByText('Not in your library')).toBeNull();

    fireEvent.click(screen.getByText('Wave'));
    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalled());
    expect(onOpenUploadedPdf).toHaveBeenCalledWith(readersWave);
    expect(onOpenPdfUrl).toHaveBeenCalledWith('blob:uploaded', expect.objectContaining({ songID: 'drv:readers-file' }), 0, {});
    expect(getCachedKeys).not.toHaveBeenCalled();
    expect(generatePDF).not.toHaveBeenCalled();
    expect(window.alert).not.toHaveBeenCalled();
  });

  it('with no PDF opener the row names no stand-in a tap would not open: it still says "Not in your library"', () => {
    liveSetlist.value = sharedSetlist(ownersRow());
    renderViewer([readersWave], { pdfOpener: false });

    expect(screen.getByText('Not in your library')).toBeTruthy();
    expect(screen.queryByText(/Your own chart/)).toBeNull();
  });

  it('the row takes its stand-in\'s tempo badge and time signature', () => {
    liveSetlist.value = sharedSetlist(ownersRow({ rendition: { title: 'Wave', concertKey: '', octaveOffset: 0, timeSignature: '3/4' } }));
    renderViewer([{ ...readersWave, tempo_bpm: 132, time_signature: '3/4' } as SongSummary]);

    expect(screen.getByText('Your own chart')).toBeTruthy();
    expect(screen.getByText(/132 bpm/)).toBeTruthy();
    // The row's 3/4 is the stand-in's own, so it is no override chip.
    expect(screen.queryByText('3/4')).toBeNull();
  });

  it('names both keys when the reader\'s PDF is in another key than the setlist\'s', () => {
    liveSetlist.value = sharedSetlist(ownersRow({ rendition: { title: 'Wave', concertKey: 'gm', octaveOffset: 0 } }));
    renderViewer([{ ...readersWave, default_key: 'am' } as SongSummary]);

    expect(screen.getByText('Your own chart, in Am; the setlist has Gm')).toBeTruthy();
  });

  it('a row carrying the file\'s hash opens the reader\'s copy of the same bytes, with no line', async () => {
    liveSetlist.value = sharedSetlist(ownersRow({ pdfSha256: 'sha-owners' }));
    const { onOpenPdfUrl, onOpenUploadedPdf } = renderViewer([readersWave, readersCopy]);

    expect(screen.queryByText(/Your own chart/)).toBeNull();
    expect(screen.queryByText('Not in your library')).toBeNull();

    fireEvent.click(screen.getByText('Wave'));
    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalled());
    expect(onOpenUploadedPdf).toHaveBeenCalledWith(readersCopy);
  });

  it('with no chart of the song on the shelf the row still says "Not in your library", and a tap does nothing', async () => {
    liveSetlist.value = sharedSetlist(ownersRow());
    const other = { ...readersWave, title: 'Blue Bossa', song_id: 'drv:bb', pdf_file_id: 'bb' } as SongSummary;
    const { onOpenPdfUrl, onOpenUploadedPdf } = renderViewer([other]);

    expect(screen.getByText('Not in your library')).toBeTruthy();
    fireEvent.click(screen.getByText('Wave'));
    await new Promise((r) => setTimeout(r, 10));
    expect(onOpenUploadedPdf).not.toHaveBeenCalled();
    expect(onOpenPdfUrl).not.toHaveBeenCalled();
  });

  it('a chart id nobody here holds, with the catalog\'s score of the song, says "The catalog\'s chart" and prefetches that score', async () => {
    // The mocked API answers nothing, so the window prefetch of the score fails; that is not under test.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    liveSetlist.value = sharedSetlist({ ...ownersRow(), songID: undefined, chartId: 'eric/ghost' });
    const hosted = { title: 'Wave', song_id: 'cat-wave', default_key: 'd', available_params: [] } as unknown as SongSummary;
    renderViewer([hosted]);

    expect(screen.getByText('The catalog\'s chart')).toBeTruthy();
    expect(screen.queryByText(/Get this chart from/)).toBeNull();
    await waitFor(() => expect(getCachedKeys).toHaveBeenCalledWith('Wave', 'C', 'treble'));
  });

  it('before the library is ready (standInReady false) a row that would stand in keeps its old state: no line, no prefetch of the stand-in', async () => {
    liveSetlist.value = sharedSetlist({ ...ownersRow(), songID: undefined, chartId: 'eric/ghost' });
    const hosted = { title: 'Wave', song_id: 'cat-wave', default_key: 'd', available_params: [] } as unknown as SongSummary;
    renderViewer([hosted], { standInReady: false });

    expect(screen.getByText('Get this chart from eric')).toBeTruthy();
    expect(screen.queryByText('The catalog\'s chart')).toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect(getCachedKeys).not.toHaveBeenCalled();
  });

  it('once the library is ready (standInReady true) the same row says "The catalog\'s chart"', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    liveSetlist.value = sharedSetlist({ ...ownersRow(), songID: undefined, chartId: 'eric/ghost' });
    const hosted = { title: 'Wave', song_id: 'cat-wave', default_key: 'd', available_params: [] } as unknown as SongSummary;
    renderViewer([hosted], { standInReady: true });

    expect(screen.getByText('The catalog\'s chart')).toBeTruthy();
    expect(screen.queryByText(/Get this chart from/)).toBeNull();
  });

  it('Save offline counts the catalog\'s score standing in under the signature its prefetch and open use', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const item: SetlistItem = { ...ownersRow({ rendition: { title: 'Wave', concertKey: 'd', octaveOffset: 0 } }), songID: undefined, chartId: 'eric/ghost' };
    liveSetlist.value = sharedSetlist(item);
    const hosted = { title: 'Wave', song_id: 'cat-wave', default_key: 'd', format: 'standard', core_modified: '2026-08-01T00:00:00Z', available_params: [] } as unknown as SongSummary;
    // A stand-in signs with its song id after the version token (rowChartVersion), as its prefetch and open do.
    const version = rowChartVersion(hosted, undefined, { entry: hosted });
    expect(version).toBe(`${chartVersionToken(hosted, undefined)}|cat-wave`);
    presentKeys.value = new Set([pdfCacheRequestKey(itemFetchSignature(item, piano, version, 'd', {}))]);
    localStorage.setItem(OFFLINE_MARKER, String(Date.now()));
    renderViewer([hosted]);

    await screen.findByText('Saved offline (1)');
  });

  it('a PDF row with no key of its own names both keys from the PDF key it stored', () => {
    liveSetlist.value = sharedSetlist(ownersRow({ pdfKey: 'gm' }));
    renderViewer([{ ...readersWave, default_key: 'am' } as SongSummary]);

    expect(screen.getByText('Your own chart, in Am; the setlist has Gm')).toBeTruthy();
  });

  it('the catalog\'s score standing in for a PDF row opens in the PDF\'s key, labelled with it, without asking for the score\'s default', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    liveSetlist.value = sharedSetlist(ownersRow({ pdfKey: 'gm' }));
    const hosted = { title: 'Wave', song_id: 'cat-wave', default_key: 'd', format: 'standard', available_params: [] } as unknown as SongSummary;
    renderViewer([hosted]);

    expect(screen.getByText('The catalog\'s chart')).toBeTruthy();
    expect(screen.getByText('Gm')).toBeTruthy();
    await waitFor(() => expect(generatePDF).toHaveBeenCalled());
    expect(generatePDF.mock.calls[0].slice(0, 2)).toEqual(['Wave', 'gm']);
    expect(getCachedKeys).not.toHaveBeenCalled();
  });

  it('control: the same row with no PDF key asks for the score\'s default, as before', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    liveSetlist.value = sharedSetlist(ownersRow());
    const hosted = { title: 'Wave', song_id: 'cat-wave', default_key: 'd', format: 'standard', available_params: [] } as unknown as SongSummary;
    renderViewer([hosted]);

    await waitFor(() => expect(getCachedKeys).toHaveBeenCalledWith('Wave', 'C', 'treble'));
  });

  it('the reader\'s own BarStock chart standing in for a PDF row opens in the PDF\'s key', async () => {
    liveSetlist.value = sharedSetlist(ownersRow({ pdfKey: 'gm' }));
    const barstock = { title: 'Wave', song_id: 'drv:bs', format: 'barstock', chart_content: 'Title: Wave\n| C |', default_key: 'c', owner_id: 'reader', available_params: [] } as unknown as SongSummary;
    const onOpenBarstock = vi.fn();
    render(
      <SetlistViewer
        setlist={liveSetlist.value as Setlist}
        instrument={piano}
        catalog={[barstock]}
        providers={undefined}
        onOpenPdfUrl={vi.fn()}
        onOpenBarstock={onOpenBarstock}
        onSetlistNav={vi.fn()}
        onBack={vi.fn()}
        songViewerOpen={false}
      />
    );
    expect(screen.getByText('Your own chart')).toBeTruthy();
    fireEvent.click(screen.getByText('Wave'));
    await waitFor(() => expect(onOpenBarstock).toHaveBeenCalled());
    expect(onOpenBarstock.mock.calls[0][0]).toBe(barstock);
    expect(onOpenBarstock.mock.calls[0][1]).toBe('gm');
  });

  it('Save offline counts the score standing in for a PDF row under the PDF\'s key', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const item = ownersRow({ pdfKey: 'gm' });
    liveSetlist.value = sharedSetlist(item);
    const hosted = { title: 'Wave', song_id: 'cat-wave', default_key: 'd', format: 'standard', core_modified: '2026-08-01T00:00:00Z', available_params: [] } as unknown as SongSummary;
    const version = rowChartVersion(hosted, undefined, { entry: hosted });
    presentKeys.value = new Set([pdfCacheRequestKey(itemFetchSignature(item, piano, version, 'gm', {}))]);
    localStorage.setItem(OFFLINE_MARKER, String(Date.now()));
    renderViewer([hosted]);

    await screen.findByText('Saved offline (1)');
  });

  it('Save offline does not count a copy saved under the bare version token for a stand-in row', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const item: SetlistItem = { ...ownersRow({ rendition: { title: 'Wave', concertKey: 'd', octaveOffset: 0 } }), songID: undefined, chartId: 'eric/ghost' };
    liveSetlist.value = sharedSetlist(item);
    const hosted = { title: 'Wave', song_id: 'cat-wave', default_key: 'd', format: 'standard', core_modified: '2026-08-01T00:00:00Z', available_params: [] } as unknown as SongSummary;
    presentKeys.value = new Set([pdfCacheRequestKey(itemFetchSignature(item, piano, chartVersionToken(hosted, undefined), 'd', {}))]);
    localStorage.setItem(OFFLINE_MARKER, String(Date.now()));
    renderViewer([hosted]);

    await screen.findByText('Save 1 missing');
    expect(screen.queryByText('Saved offline (1)')).toBeNull();
  });
});
