// @vitest-environment happy-dom
//
// Bundle redesign Task 10, review round 1: a setlist from an imported Eric
// zip is all Drive-held LilyPond charts. Each item opens from the setlist
// through the render route with the item's overlay (key, octave, params),
// and prev/next moves across them. Harness follows
// SetlistViewer.uploadedPdfGuard.test.tsx.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { resolveItemPdfConfig, type Setlist } from '@/types/setlist';
import type { Instrument, SongSummary } from '@/types/catalog';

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
import type { PdfMetadata, SetlistNavigation } from '@/types/app';

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };

const lily = (title: string, id: string) => ({
  title, song_id: `drv:${id}`, default_key: 'c', format: 'lilypond', ly_file_id: id,
}) as SongSummary;
const bodyAndSoul = lily('Body and Soul', 'ly1');
const cherokee = lily('Cherokee', 'ly2');

const setlist = {
  id: 'sl-1',
  name: 'Eric Book',
  ownerId: 'nico',
  createdAt: new Date(),
  updatedAt: new Date(),
  items: [
    {
      id: 'item-1', songTitle: bodyAndSoul.title, songID: bodyAndSoul.song_id, position: 0, notes: null,
      rendition: { title: bodyAndSoul.title, concertKey: 'g', octaveOffset: 1 },
    },
    { id: 'item-2', songTitle: cherokee.title, songID: cherokee.song_id, position: 1, notes: null },
  ],
} as Setlist;

function meta(title: string, key: string): PdfMetadata {
  return { songTitle: title, key, defaultKey: 'ef', clef: 'treble', cached: false, generationTimeMs: 0, driveLilypond: true, format: 'lilypond' };
}

function renderViewer() {
  const onOpenPdfUrl = vi.fn();
  const onSetlistNav = vi.fn();
  const onRenderLilypond = vi.fn(async (song: SongSummary, r: { concertKey: string | null }) => ({
    pdfUrl: `blob:${song.title}`, metadata: meta(song.title, r.concertKey ?? 'ef'),
  }));
  render(
    <SetlistViewer
      setlist={liveSetlist.value as Setlist}
      instrument={piano}
      catalog={[bodyAndSoul, cherokee]}
      providers={undefined}
      onOpenPdfUrl={onOpenPdfUrl}
      onOpenBarstock={vi.fn()}
      onSetlistNav={onSetlistNav}
      onRenderLilypond={onRenderLilypond}
      onBack={vi.fn()}
      songViewerOpen={false}
    />
  );
  return { onOpenPdfUrl, onSetlistNav, onRenderLilypond };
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

describe('a setlist opens Drive-held LilyPond items (bundle redesign Task 10)', () => {
  it('a tapped item renders with the item\'s key and octave and opens, never through generatePDF', async () => {
    const { onOpenPdfUrl, onRenderLilypond } = renderViewer();
    fireEvent.click(screen.getByText('Body and Soul'));

    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalled());
    expect(onRenderLilypond).toHaveBeenCalledWith(bodyAndSoul, { concertKey: 'g', octaveOffset: 1, params: undefined });
    expect(onOpenPdfUrl).toHaveBeenCalledWith('blob:Body and Soul', expect.objectContaining({ key: 'g', driveLilypond: true }), 1, {});
    expect(generatePDF).not.toHaveBeenCalled();
    expect(getCachedKeys).not.toHaveBeenCalled();
    expect(window.alert).not.toHaveBeenCalled();
  });

  it('next moves on to the following LilyPond item, at the Core\'s own key when the item names none', async () => {
    const { onOpenPdfUrl, onSetlistNav, onRenderLilypond } = renderViewer();
    fireEvent.click(screen.getByText('Body and Soul'));
    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalledTimes(1));

    const nav = onSetlistNav.mock.calls.at(-1)![0] as SetlistNavigation;
    await act(async () => { nav.onNextSong(); });

    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalledTimes(2));
    // The placeholder default_key 'c' is never sent: null = the Core's own key.
    expect(onRenderLilypond).toHaveBeenLastCalledWith(cherokee, { concertKey: null, octaveOffset: 0, params: undefined });
    expect(onOpenPdfUrl).toHaveBeenLastCalledWith('blob:Cherokee', expect.objectContaining({ songTitle: 'Cherokee' }), 0, {});
  });

  it('a render failure opens nothing and raises no "missing chart" alert (the route message is shown upstream)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { onOpenPdfUrl, onRenderLilypond } = renderViewer();
    onRenderLilypond.mockRejectedValueOnce(new Error('LilyPond rendering is not enabled for this account yet.'));
    fireEvent.click(screen.getByText('Body and Soul'));
    await waitFor(() => expect(onRenderLilypond).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(onOpenPdfUrl).not.toHaveBeenCalled();
    expect(window.alert).not.toHaveBeenCalled();
  });
});

describe('a Drive-held item opens with its own chart options and language (#964)', () => {
  it('a Drive-held item opens with its own options and language (#964)', async () => {
    const richItem = {
      ...setlist.items[0],
      rendition: {
        title: bodyAndSoul.title,
        concertKey: 'g',
        octaveOffset: 1,
        options: { alternateChords: 'bebop' },
        lyricsLanguage: 'portuguese',
      },
    };
    liveSetlist.value = { ...setlist, items: [richItem, setlist.items[1]] } as Setlist;
    const { onOpenPdfUrl, onRenderLilypond } = renderViewer();
    fireEvent.click(screen.getByText('Body and Soul'));

    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalled());
    const params = onOpenPdfUrl.mock.calls[0][3];
    expect(params).toEqual(resolveItemPdfConfig(richItem).params ?? {});
    expect(params).toMatchObject({ alternateChords: 'bebop', lyricsLanguage: 'portuguese' });
    // The render call gets the same params, options and language included.
    expect(onRenderLilypond).toHaveBeenCalledWith(bodyAndSoul, expect.objectContaining({ params }));
  });
});
