// @vitest-environment happy-dom
//
// Rendition propagation review, leak 7: docs/superpowers/specs/2026-09-25-rendition-propagation-review.md
//
// A setlist item's tempo override must survive an open that is served from the
// window-prefetch cache. The tap path builds metadata with the item's tempo;
// the prefetch path builds it with the catalog tempo only, and a later tap on
// a prefetched row replays that cached metadata.
//
// Harness cloned from SetlistViewer.offlineOpen.test.tsx (same context and
// service mocks), with the backend UP so the mount-time window prefetch fills
// the in-memory cache before the tap.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import type { Setlist } from '@/types/setlist';
import type { Instrument, SongSummary } from '@/types/catalog';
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

beforeEach(() => {
  liveSetlist.value = setlist;
  generatePDF.mockResolvedValue({ url: 'https://test.local/basin.pdf', cached: true, generation_time_ms: 1 });
  getCachedKeys.mockResolvedValue({ default_key: 'c' });
  if (!URL.createObjectURL) {
    URL.createObjectURL = () => 'blob:test';
    URL.revokeObjectURL = () => {};
  }
  vi.stubGlobal('alert', vi.fn());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('LEAK 7: prefetch cache keeps the setlist item tempo override', () => {
  it('a tap served from the window prefetch opens at the item tempo (180), not the catalog tempo (120)', async () => {
    const onOpenPdfUrl = vi.fn();
    render(
      <SetlistViewer
        setlist={setlist}
        instrument={piano}
        catalog={[song]}
        onOpenPdfUrl={onOpenPdfUrl}
        onOpenBarstock={vi.fn()}
        onSetlistNav={vi.fn()}
        onBack={vi.fn()}
        songViewerOpen={false}
      />,
    );

    // The mount-time window prefetch has finished once it writes the
    // persistent tier, which it does after filling the in-memory cache.
    await waitFor(() => expect(putCachedPdf).toHaveBeenCalled());
    expect(generatePDF).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText(song.title));
    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalled());
    // Served from the prefetch cache: no second generate.
    expect(generatePDF).toHaveBeenCalledTimes(1);

    const metadata = onOpenPdfUrl.mock.calls[0][1] as PdfMetadata;
    expect(
      metadata.tempoBpm,
      'LEAK 7: the prefetch cache replayed the catalog tempo and dropped the item tempo override',
    ).toBe(180);
  });

  it('a cache hit after the item tempo changed opens at the NEW item tempo (tempo is not in the blob signature)', async () => {
    const onOpenPdfUrl = vi.fn();
    const props = {
      instrument: piano,
      catalog: [song],
      onOpenPdfUrl,
      onOpenBarstock: vi.fn(),
      onSetlistNav: vi.fn(),
      onBack: vi.fn(),
      songViewerOpen: false,
    };
    const { rerender } = render(<SetlistViewer setlist={setlist} {...props} />);
    await waitFor(() => expect(putCachedPdf).toHaveBeenCalled());
    expect(generatePDF).toHaveBeenCalledTimes(1);

    const retimed = {
      ...setlist,
      items: [{ ...setlist.items[0], rendition: { ...setlist.items[0].rendition!, tempoBpm: 200 } }],
    } as Setlist;
    liveSetlist.value = retimed;
    rerender(<SetlistViewer setlist={retimed} {...props} />);

    fireEvent.click(screen.getByText(song.title));
    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalled());
    // Same blob (the signature ignores tempo): no second generate.
    expect(generatePDF).toHaveBeenCalledTimes(1);
    expect((onOpenPdfUrl.mock.calls[0][1] as PdfMetadata).tempoBpm).toBe(200);
  });
});
