// @vitest-environment happy-dom
//
// A setlist item can point at an uploaded PDF (#drv): the chart lives only in
// its holder's own Drive (slice 1 of docs/user-held-data.md), so the API has
// never heard of it. #708: the holder opens it from the row, read from their
// Drive through `onOpenUploadedPdf`. What the #475 review pinned still holds
// on every path: `loadSong` and the background prefetch never call
// api.getCachedKeys/generatePDF for one, and a row whose file is not on this
// device (or a caller with no opener) fails the way a missing chart would.
// Harness follows SetlistViewer.offlineOpen.test.tsx.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import type { Setlist } from '@/types/setlist';
import { formatKey, type Instrument, type SongSummary } from '@/types/catalog';
import type { PdfMetadata } from '@/types/app';

const liveSetlist = vi.hoisted(() => ({ value: null as unknown }));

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
  listCachedPdfKeys: vi.fn().mockResolvedValue([]),
  sweepPdfCache: vi.fn().mockResolvedValue(undefined),
  requestPersistentStorage: vi.fn().mockResolvedValue(false),
}));

import { SetlistViewer } from './SetlistViewer';

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };

const SONG_ID = 'drv:file123';

// A Drive-held chart as it appears in the merged catalog (mergeCatalog /
// isUploadedPdfSong): format 'pdf-upload' with a pdf_file_id.
const uploadedSong: SongSummary = {
  title: 'My Uploaded Chart',
  song_id: SONG_ID,
  default_key: 'c',
  format: 'pdf-upload',
  pdf_file_id: 'file123',
  core_modified: '2026-09-01T00:00:00Z',
  available_params: [],
} as SongSummary;

const setlist = {
  id: 'sl-1',
  name: 'Friday Gig',
  ownerId: 'nico',
  createdAt: new Date(),
  updatedAt: new Date(),
  items: [
    {
      id: 'item-1',
      songTitle: uploadedSong.title,
      songID: SONG_ID,
      position: 0,
      notes: null,
      rendition: { title: uploadedSong.title, concertKey: 'c', octaveOffset: 0 },
    },
  ],
} as Setlist;

// What `readUploadedPdf` (useSongViewer) hands back: openUploadedPdfAction's
// metadata, key and all — 'c' is the summary's placeholder, not a key.
const uploadedMetadata: PdfMetadata = {
  songTitle: uploadedSong.title,
  songID: SONG_ID,
  key: 'c',
  defaultKey: 'c',
  clef: 'treble',
  cached: true,
  generationTimeMs: 0,
  uploaded: true,
};

function renderViewer(catalog: SongSummary[], opts: { opener?: boolean } = {}) {
  const onOpenPdfUrl = vi.fn();
  const onSetlistNav = vi.fn();
  const onOpenUploadedPdf = vi.fn<(song: SongSummary) => Promise<{ pdfUrl: string; metadata: PdfMetadata }>>(
    async () => ({ pdfUrl: 'blob:uploaded', metadata: uploadedMetadata }),
  );
  render(
    <SetlistViewer
      setlist={liveSetlist.value as Setlist}
      instrument={piano}
      catalog={catalog}
      providers={undefined}
      onOpenPdfUrl={onOpenPdfUrl}
      onOpenBarstock={vi.fn()}
      onSetlistNav={onSetlistNav}
      onOpenUploadedPdf={opts.opener === false ? undefined : onOpenUploadedPdf}
      onBack={vi.fn()}
      songViewerOpen={false}
    />
  );
  return { onOpenPdfUrl, onSetlistNav, onOpenUploadedPdf };
}

beforeEach(() => {
  liveSetlist.value = setlist;
  vi.stubGlobal('alert', vi.fn());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('a setlist opens an uploaded PDF row from the holder\'s own Drive (#708)', () => {
  it('a tapped row opens through onOpenUploadedPdf, never through api.getCachedKeys or api.generatePDF', async () => {
    const { onOpenPdfUrl, onOpenUploadedPdf } = renderViewer([uploadedSong]);
    fireEvent.click(screen.getByText(uploadedSong.title));

    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalled());
    expect(onOpenUploadedPdf).toHaveBeenCalledWith(uploadedSong);
    expect(onOpenPdfUrl).toHaveBeenCalledWith('blob:uploaded', expect.objectContaining({ uploaded: true, songTitle: uploadedSong.title }), 0, {});
    expect(getCachedKeys).not.toHaveBeenCalled();
    expect(generatePDF).not.toHaveBeenCalled();
    expect(window.alert).not.toHaveBeenCalled();
  });

  it('an uploaded PDF item passes its (empty) params (#964)', async () => {
    const { onOpenPdfUrl } = renderViewer([uploadedSong]);
    fireEvent.click(screen.getByText(uploadedSong.title));

    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalled());
    // No options and no language: declared as {}, never left undefined.
    expect(onOpenPdfUrl.mock.calls[0][3]).toEqual({});
  });

  it('the setlist commits the row as its selection immediately before the open', async () => {
    const { onOpenPdfUrl, onSetlistNav } = renderViewer([uploadedSong]);
    fireEvent.click(screen.getByText(uploadedSong.title));

    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalled());
    const selected = onSetlistNav.mock.calls.findIndex(([nav]) => nav?.itemId === 'item-1');
    expect(selected).toBeGreaterThanOrEqual(0);
    expect(onSetlistNav.mock.invocationCallOrder[selected]).toBeLessThan(onOpenPdfUrl.mock.invocationCallOrder[0]);
  });

  it('the row\'s setlist tempo reaches the viewer, as it does for any other row', async () => {
    liveSetlist.value = {
      ...setlist,
      items: [{ ...setlist.items[0], rendition: { title: uploadedSong.title, concertKey: '', octaveOffset: 0, tempoBpm: 132 } }],
    } as Setlist;
    const { onOpenPdfUrl } = renderViewer([uploadedSong]);
    fireEvent.click(screen.getByText(uploadedSong.title));

    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalled());
    expect(onOpenPdfUrl.mock.calls[0][1]).toMatchObject({ tempoBpm: 132 });
  });

  it('opening it puts no key on the row: an uploaded PDF has none, and its metadata\'s c is a placeholder', async () => {
    liveSetlist.value = {
      ...setlist,
      items: [{ ...setlist.items[0], rendition: { title: uploadedSong.title, concertKey: '', octaveOffset: 0 } }],
    } as Setlist;
    const { onOpenPdfUrl } = renderViewer([uploadedSong]);
    fireEvent.click(screen.getByText(uploadedSong.title));

    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText(formatKey('c'))).toBeNull();
  });

  it('a failed read opens nothing, commits no selection and raises no "missing chart" alert (the reason is shown upstream)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { onOpenPdfUrl, onSetlistNav, onOpenUploadedPdf } = renderViewer([uploadedSong]);
    onOpenUploadedPdf.mockRejectedValueOnce(new Error('Connect your storage to open this chart.'));
    fireEvent.click(screen.getByText(uploadedSong.title));

    await waitFor(() => expect(onOpenUploadedPdf).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(onOpenPdfUrl).not.toHaveBeenCalled();
    expect(onSetlistNav).not.toHaveBeenCalledWith(expect.objectContaining({ itemId: 'item-1' }));
    expect(window.alert).not.toHaveBeenCalled();
    expect(getCachedKeys).not.toHaveBeenCalled();
    expect(generatePDF).not.toHaveBeenCalled();
  });
});

describe('loadSong guards a setlist item pointing at an uploaded PDF it cannot open (#475 review)', () => {
  it('with no opener it fails like a missing chart, and never calls api.getCachedKeys or api.generatePDF', async () => {
    const { onOpenPdfUrl } = renderViewer([uploadedSong], { opener: false });
    fireEvent.click(screen.getByText(uploadedSong.title));

    await waitFor(() => expect(window.alert).toHaveBeenCalled());
    expect(getCachedKeys).not.toHaveBeenCalled();
    expect(generatePDF).not.toHaveBeenCalled();
    expect(onOpenPdfUrl).not.toHaveBeenCalled();
  });

  // Tail fix from the re-review: on ANOTHER device the Drive chart isn't in
  // that device's merged catalog at all — resolveCatalogEntry finds nothing,
  // so a guard keyed only on `catalogEntry && isUploadedPdfSong(catalogEntry)`
  // never fires. The item's own `songID` (setlist items carry it regardless
  // of catalog resolution) is the only signal left, and both loadSong and
  // the background runPrefetch (which fires unprompted on mount) must key
  // off it directly.
  it('an item with a drv: songID but NO matching catalog entry never reaches the API, on mount or on click, and never throws', async () => {
    const crossDeviceSetlist = {
      ...setlist,
      items: [{ ...setlist.items[0], songID: 'drv:abc' }],
    } as Setlist;
    liveSetlist.value = crossDeviceSetlist;

    // Empty catalog: this device's merged catalog has no entry for the
    // Drive chart at all (the cross-device case).
    const { onOpenPdfUrl } = renderViewer([]);

    // Let the background window-prefetch effect (runPrefetch) run on mount.
    await new Promise((r) => setTimeout(r, 10));
    expect(getCachedKeys).not.toHaveBeenCalled();
    expect(generatePDF).not.toHaveBeenCalled();

    // Never turns "ready" (full-strength ink) — runPrefetch's guard sets
    // prefetchStatus to 'error' rather than leaving it to run the real fetch.
    const numberBadge = screen.getByText('1');
    expect(numberBadge.className).not.toContain('text-ink-strong');
    expect(numberBadge.className).toContain('text-ink-muted');

    // The row says so, and clicking it (loadSong) is a no-op like a missing
    // chart's: no throw, no alert, no API call.
    expect(screen.getByText('Not in your library')).toBeTruthy();
    fireEvent.click(screen.getByText(uploadedSong.title));
    await new Promise((r) => setTimeout(r, 10));
    expect(window.alert).not.toHaveBeenCalled();
    expect(getCachedKeys).not.toHaveBeenCalled();
    expect(generatePDF).not.toHaveBeenCalled();
    expect(onOpenPdfUrl).not.toHaveBeenCalled();
  });
});
