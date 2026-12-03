// @vitest-environment happy-dom
//
// Render on device: a PDF engraved here comes back as a blob: URL that nobody
// owns. SetlistViewer copies it into a blob of its own (prefetch and tap), so
// it must release the engraved URL once read; a server URL is never revoked.
//
// Harness cloned from SetlistViewer.prefetchTempo.test.tsx.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import type { Setlist } from '@/types/setlist';
import type { Instrument, SongSummary } from '@/types/catalog';
import { installChartRenderer, type RenderChartResult } from '@/services/renderChart';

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
  downloadPdfBlob: vi.fn().mockResolvedValue(new Blob(['pdf'])),
}));

const putCachedPdf = vi.hoisted(() => vi.fn().mockResolvedValue(true));
vi.mock('./pdfCacheStorage', () => ({
  getCachedPdf: vi.fn(async () => null),
  putCachedPdf,
  listCachedPdfKeys: vi.fn().mockResolvedValue([]),
  sweepPdfCache: vi.fn().mockResolvedValue(undefined),
  requestPersistentStorage: vi.fn().mockResolvedValue(false),
}));

import { SetlistViewer } from './SetlistViewer';

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };

const song: SongSummary = {
  title: 'Basin Street Blues',
  song_id: 'song-basin',
  default_key: 'c',
  format: 'standard',
  core_modified: '2026-08-01T00:00:00Z',
  available_params: [],
  tempo_bpm: 120,
} as SongSummary;

const setlist = {
  id: 'sl-camp',
  name: 'Friday Gig',
  ownerId: 'nico',
  createdAt: new Date(),
  updatedAt: new Date(),
  items: [
    {
      id: 'item-basin',
      songTitle: song.title,
      songID: song.song_id,
      position: 0,
      notes: null,
      rendition: { title: song.title, concertKey: 'c', octaveOffset: 0, tempoBpm: 180 },
    },
  ],
} as Setlist;

const engraved = (url: string): RenderChartResult => ({ url, cached: false, generation_time_ms: 1, engravedHere: true, ownsObjectUrl: true });

const props = {
  instrument: piano,
  catalog: [song],
  onOpenBarstock: vi.fn(),
  onSetlistNav: vi.fn(),
  onBack: vi.fn(),
  songViewerOpen: false,
};

beforeEach(() => {
  liveSetlist.value = setlist;
  generatePDF.mockResolvedValue({ url: 'https://test.local/basin.pdf', cached: true, generation_time_ms: 1 });
  getCachedKeys.mockResolvedValue({ default_key: 'c' });
  URL.createObjectURL = vi.fn(() => 'blob:setlist-copy');
  URL.revokeObjectURL = vi.fn();
  vi.stubGlobal('alert', vi.fn());
});

afterEach(() => {
  installChartRenderer(null);
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('SetlistViewer releases a PDF engraved on this device', () => {
  it('the window prefetch revokes the engraved URL after copying it', async () => {
    installChartRenderer({ renderChart: vi.fn(async () => engraved('blob:engraved-prefetch')) });
    render(<SetlistViewer setlist={setlist} {...props} onOpenPdfUrl={vi.fn()} />);
    await waitFor(() => expect(putCachedPdf).toHaveBeenCalled());
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:engraved-prefetch');
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith('blob:setlist-copy');
  });

  it('a tap revokes the engraved URL and opens its own copy', async () => {
    const renderer = vi.fn()
      .mockRejectedValueOnce(new Error('prefetch failed'))
      .mockImplementation(async () => engraved('blob:engraved-tap'));
    installChartRenderer({ renderChart: renderer });
    const onOpenPdfUrl = vi.fn();
    render(<SetlistViewer setlist={setlist} {...props} onOpenPdfUrl={onOpenPdfUrl} />);
    await waitFor(() => expect(renderer).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText(song.title));
    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalled());
    expect(onOpenPdfUrl.mock.calls[0][0]).toBe('blob:setlist-copy');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:engraved-tap');
  });

  it('revokes the ly_source route\'s blob URL too: the render owns it though nothing was engraved here (Task 2.10)', async () => {
    installChartRenderer({
      renderChart: vi.fn(async () => ({ url: 'blob:ly-source', cached: false, generation_time_ms: 1, engravedHere: false, ownsObjectUrl: true })),
    });
    render(<SetlistViewer setlist={setlist} {...props} onOpenPdfUrl={vi.fn()} />);
    await waitFor(() => expect(putCachedPdf).toHaveBeenCalled());
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:ly-source');
  });

  it('never revokes a server URL', async () => {
    render(<SetlistViewer setlist={setlist} {...props} onOpenPdfUrl={vi.fn()} />);
    await waitFor(() => expect(putCachedPdf).toHaveBeenCalled());
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith('https://test.local/basin.pdf');
  });
});
