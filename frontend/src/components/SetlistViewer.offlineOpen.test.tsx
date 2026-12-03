// @vitest-environment happy-dom
//
// #291 point 3 / #252 — does a chart already saved on this device still open
// while /api is unreachable?
//
// The issue suspected "the offline path has a hidden live-backend dependency".
// It does, but it is not in the open path — it is in the CATALOG, and this file
// pins both halves:
//
//   with a catalog (fetched OR restored from the cached snapshot)
//       the saved blob opens, and `api.generatePDF` is never called.
//   with NO catalog (the empty-cache outage — #291 point 2)
//       the very same saved blob is missed, because the cache key folds in
//       `chartVersionToken(catalogEntry, providers)` and a missing entry makes
//       that token `'|'`. The open then falls through to the dead backend.
//
// That second case is why an empty catalog had to become its own visible state
// rather than an eternal spinner: without the song list, nothing offline works
// either, and the app has to say so instead of pretending to load.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { resolveItemPdfConfig, type Setlist } from '@/types/setlist';
import type { Instrument, SongSummary } from '@/types/catalog';
import type { PdfMetadata } from '@/types/app';
import { itemFetchSignature, chartVersionToken } from './setlistPrefetch';

// --- Mocks: keep Firebase out of the module graph (CI has no .env) ---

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
vi.mock('@/services/pdfDownload', () => ({
  downloadPdfBlob: vi.fn().mockRejectedValue(new Error('Failed to fetch')),
}));

// A stand-in for the browser Cache API tier: signature in, stored blob out.
const storedPdfs = vi.hoisted(() => new Map<string, unknown>());
vi.mock('./pdfCacheStorage', () => ({
  getCachedPdf: vi.fn(async (sig: string) => storedPdfs.get(sig) ?? null),
  putCachedPdf: vi.fn().mockResolvedValue(true),
  listCachedPdfKeys: vi.fn().mockResolvedValue([]),
  sweepPdfCache: vi.fn().mockResolvedValue(undefined),
  requestPersistentStorage: vi.fn().mockResolvedValue(false),
}));

import { SetlistViewer } from './SetlistViewer';
import { downloadPdfBlob } from '@/services/pdfDownload';

// --- Fixtures ---

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };

const SONG_ID = 'song-basin';

const song: SongSummary = {
  title: 'Basin Street Blues',
  song_id: SONG_ID,
  default_key: 'c',
  format: 'standard',
  core_modified: '2026-08-01T00:00:00Z',
  available_params: [],
} as SongSummary;

const providers = { standard: { includeVersion: 'inc-42' } };

const setlist = {
  id: 'sl-camp',
  name: 'Happy Campers Book',
  ownerId: 'nico',
  groupId: 'band-1',
  createdAt: new Date(),
  updatedAt: new Date(),
  items: [
    {
      id: 'item-basin',
      songTitle: song.title,
      songID: SONG_ID,
      position: 0,
      notes: null,
      rendition: { title: song.title, concertKey: 'c', octaveOffset: 0 },
    },
  ],
} as Setlist;

const savedMetadata: PdfMetadata = {
  songTitle: song.title,
  songID: SONG_ID,
  key: 'c',
  defaultKey: 'c',
  clef: 'treble',
  cached: true,
  generationTimeMs: 0,
  songRange: null,
  availableParams: [],
  availableOptions: null,
  hasLyrics: true,
};

/** The signature a healthy session (or a cached-snapshot session) produces. */
function signatureWithCatalog(): string {
  return itemFetchSignature(setlist.items[0], piano, chartVersionToken(song, providers), 'c');
}

/** The signature a session with NO catalog produces — the empty-cache outage. */
function signatureWithoutCatalog(): string {
  return itemFetchSignature(setlist.items[0], piano, chartVersionToken(undefined, undefined), 'c');
}

function renderViewer(catalog: SongSummary[], chartProviders?: typeof providers) {
  const onOpenPdfUrl = vi.fn();
  render(
    <SetlistViewer
      setlist={liveSetlist.value as Setlist}
      instrument={piano}
      catalog={catalog}
      providers={chartProviders}
      onOpenPdfUrl={onOpenPdfUrl}
      onOpenBarstock={vi.fn()}
      onSetlistNav={vi.fn()}
      onBack={vi.fn()}
      songViewerOpen={false}
    />
  );
  return { onOpenPdfUrl };
}

beforeEach(() => {
  liveSetlist.value = setlist;
  storedPdfs.clear();
  // /api is DOWN for the whole file: every backend call rejects the way a
  // crash-looping gunicorn does.
  generatePDF.mockRejectedValue(new Error('Failed to generate PDF (503)'));
  getCachedKeys.mockRejectedValue(new Error('Failed to fetch'));
  if (!URL.createObjectURL) {
    URL.createObjectURL = () => 'blob:test';
    URL.revokeObjectURL = () => {};
  }
  // The failure path alerts; happy-dom has no implementation.
  vi.stubGlobal('alert', vi.fn());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('opening a saved chart with /api unreachable (#291, #252)', () => {
  it('serves the saved blob and never touches the backend', async () => {
    storedPdfs.set(signatureWithCatalog(), {
      blob: new Blob(['pdf']),
      metadata: savedMetadata,
      pinned: true,
    });

    const { onOpenPdfUrl } = renderViewer([song], providers);
    fireEvent.click(screen.getByText(song.title));

    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalled());
    expect(generatePDF).not.toHaveBeenCalled();
    expect(getCachedKeys).not.toHaveBeenCalled();
    expect(onOpenPdfUrl.mock.calls[0][1]).toMatchObject({ songTitle: song.title, key: 'c' });
  });

  // The catalog restored from `getCachedCatalog` is byte-identical to the one
  // the network returned, so the key it produces is too — this is what makes
  // the #291 fallback enough to keep the offline promise.
  it('produces the same cache key from a cached catalog snapshot as from a live fetch', () => {
    const fromNetwork = itemFetchSignature(setlist.items[0], piano, chartVersionToken(song, providers), 'c');
    const restored: SongSummary = JSON.parse(JSON.stringify(song));
    const fromSnapshot = itemFetchSignature(
      setlist.items[0], piano, chartVersionToken(restored, JSON.parse(JSON.stringify(providers))), 'c'
    );
    expect(fromSnapshot).toBe(fromNetwork);
  });

  // The dependency the issue asked about, stated precisely.
  it('misses the same saved blob when the catalog is absent, and falls through to the dead backend', async () => {
    storedPdfs.set(signatureWithCatalog(), {
      blob: new Blob(['pdf']),
      metadata: savedMetadata,
      pinned: true,
    });
    expect(signatureWithoutCatalog()).not.toBe(signatureWithCatalog());

    const { onOpenPdfUrl } = renderViewer([], undefined);
    fireEvent.click(screen.getByText(song.title));

    await waitFor(() => expect(generatePDF).toHaveBeenCalled());
    expect(onOpenPdfUrl).not.toHaveBeenCalled();
  });
});

// #964: a setlist open hands the item's own params (chart options and lyrics
// language) to the viewer on every route, so the viewer's rendition, Chart
// Options and a Groove Sync share all read what the item saved.
describe('a setlist open passes the item\'s params to the viewer (#964)', () => {
  const richItem = {
    ...setlist.items[0],
    rendition: {
      title: song.title,
      concertKey: 'c',
      octaveOffset: 0,
      options: { alternateChords: 'bebop' },
      lyricsLanguage: 'portuguese',
    },
  };
  const richSetlist = { ...setlist, items: [richItem] } as Setlist;
  const richSignature = () => itemFetchSignature(richItem, piano, chartVersionToken(song, providers), 'c');

  function expectItemParams(params: unknown) {
    expect(params).toEqual(resolveItemPdfConfig(richItem).params ?? {});
    expect(params).toMatchObject({ alternateChords: 'bebop', lyricsLanguage: 'portuguese' });
  }

  beforeEach(() => {
    liveSetlist.value = richSetlist;
  });

  it('an open from the persistent cache passes its params', async () => {
    storedPdfs.set(richSignature(), { blob: new Blob(['pdf']), metadata: savedMetadata, pinned: true });

    const { onOpenPdfUrl } = renderViewer([song], providers);
    fireEvent.click(screen.getByText(song.title));

    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalled());
    expect(generatePDF).not.toHaveBeenCalled();
    expectItemParams(onOpenPdfUrl.mock.calls[0][3]);
  });

  describe('with the backend answering', () => {
    beforeEach(() => {
      generatePDF.mockResolvedValue({ url: 'https://test.local/chart.pdf', cached: false, generation_time_ms: 1 });
      vi.mocked(downloadPdfBlob).mockResolvedValue(new Blob(['pdf']));
    });
    afterEach(() => {
      vi.mocked(downloadPdfBlob).mockRejectedValue(new Error('Failed to fetch'));
    });

    it('a generated item opens with its params', async () => {
      const { onOpenPdfUrl } = renderViewer([song], providers);
      fireEvent.click(screen.getByText(song.title));

      await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalled());
      expect(generatePDF).toHaveBeenCalled();
      expectItemParams(onOpenPdfUrl.mock.calls[0][3]);
    });

    it('a re-open from the memory cache passes its params', async () => {
      const { onOpenPdfUrl } = renderViewer([song], providers);
      fireEvent.click(screen.getByText(song.title));
      await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalledTimes(1));
      const generated = generatePDF.mock.calls.length;

      fireEvent.click(screen.getByText(song.title));
      await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalledTimes(2));
      expect(generatePDF).toHaveBeenCalledTimes(generated);
      expectItemParams(onOpenPdfUrl.mock.calls[1][3]);
    });
  });
});
