// @vitest-environment happy-dom
//
// Book-style page back, at SetlistViewer: the options useSongViewer hands to
// the setlist's onPrevSong (a page-back's ticket) come back as the second
// argument of the onSetlistNav call that commits that load, before its open.
// Every other commit passes undefined, and the keep-fresh re-send passes one
// argument only.

import { describe, it, expect, vi, afterEach, beforeEach, type Mock } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import type { Setlist } from '@/types/setlist';
import type { Instrument, SongSummary } from '@/types/catalog';
import type { PdfMetadata, SetlistNavigation, SongNavOptions } from '@/types/app';

type NavMock = Mock<(nav: SetlistNavigation | null, opts?: SongNavOptions) => void>;
type OpenMock = Mock<(url: string, metadata?: PdfMetadata, octaveOffset?: number, params?: Record<string, string | boolean>) => void>;

// --- Mocks, as in SetlistViewer.navReemission.test.tsx ---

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
vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({ groups: [] }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'nico' } }) }));
vi.mock('@/hooks/usePublisher', () => ({ usePublisher: () => ({ publisher: null, loading: false, error: null, claim: vi.fn() }) }));
vi.mock('@/services/setlistFirestoreService', () => ({ copySetlist: vi.fn(), shareSetlistWithGroup: vi.fn(), transferSetlist: vi.fn() }));
vi.mock('@/services/userProfileService', () => ({ getUserDisplayNames: vi.fn(async () => new Map()) }));
vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    profile: null,
    getPreferredKey: (_song: unknown, defaultKey: string) => defaultKey,
    printNoteNames: false,
    setPrintNoteNames: vi.fn(async () => {}),
    multiMeasureChords: false,
    setMultiMeasureChords: vi.fn(async () => {}),
  }),
}));
vi.mock('@/services/chartOptionsRegistry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/chartOptionsRegistry')>()),
  useChartOptionsRegistry: () => null,
}));
vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
}));
vi.mock('@/services/api', () => ({ getPersonalRenderParams: (() => { const held = {}; return () => held; })(),
  api: {
    generatePDF: vi.fn().mockResolvedValue({
      url: 'https://test.local/chart.pdf',
      cached: false,
      generation_time_ms: 1,
    }),
    getCachedKeys: vi.fn().mockResolvedValue({ default_key: 'c' }),
  },
  setPersonalRenderParams: vi.fn(),
}));
vi.mock('@/services/pdfDownload', () => ({
  downloadPdfBlob: vi.fn().mockResolvedValue(new Blob(['pdf'])),
}));
vi.mock('./pdfCacheStorage', () => ({
  getCachedPdf: vi.fn().mockResolvedValue(null),
  putCachedPdf: vi.fn().mockResolvedValue(undefined),
  listCachedPdfKeys: vi.fn().mockResolvedValue([]),
  sweepPdfCache: vi.fn().mockResolvedValue(undefined),
  requestPersistentStorage: vi.fn().mockResolvedValue(false),
}));

import { SetlistViewer } from './SetlistViewer';
import { downloadPdfBlob } from '@/services/pdfDownload';

// --- Fixtures: a setlist of three songs that open ---

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };

const songs: SongSummary[] = ['Alpha Song', 'Bravo Song', 'Charlie Song'].map(title => ({
  title,
  default_key: 'c',
  format: 'standard',
  available_params: [],
  has_lyrics: false,
}));

function makeSetlist(): Setlist {
  return {
    id: 'sl-three',
    name: 'Three',
    ownerId: 'nico',
    shares: [],
    groupId: 'band-1',
    createdAt: new Date(),
    updatedAt: new Date(),
    items: songs.map((s, i) => ({
      id: `item-${i + 1}`,
      songTitle: s.title,
      position: i,
      notes: null,
      rendition: { title: s.title, concertKey: 'c', octaveOffset: 0 },
    })),
  };
}

beforeEach(() => {
  liveSetlist.value = makeSetlist();
  if (!URL.createObjectURL) {
    URL.createObjectURL = () => 'blob:test';
    URL.revokeObjectURL = () => {};
  }
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.mocked(downloadPdfBlob).mockResolvedValue(new Blob(['pdf']));
});

function viewerElement(routeSetlist: Setlist, onSetlistNav: NavMock, onOpenPdfUrl: OpenMock) {
  return (
    <SetlistViewer
      setlist={routeSetlist}
      instrument={piano}
      catalog={songs}
      onOpenPdfUrl={onOpenPdfUrl}
      onOpenBarstock={vi.fn()}
      onSetlistNav={onSetlistNav}
      onBack={vi.fn()}
      songViewerOpen={false}
    />
  );
}

function renderViewer() {
  const onSetlistNav: NavMock = vi.fn();
  const onOpenPdfUrl: OpenMock = vi.fn();
  const routeSetlist = liveSetlist.value as Setlist;
  const rendered = render(viewerElement(routeSetlist, onSetlistNav, onOpenPdfUrl));
  return {
    onSetlistNav,
    onOpenPdfUrl,
    rerender: () => rendered.rerender(viewerElement(liveSetlist.value as Setlist, onSetlistNav, onOpenPdfUrl)),
  };
}

async function tapRow(title: string, onOpenPdfUrl: OpenMock) {
  const before = onOpenPdfUrl.mock.calls.length;
  fireEvent.click(screen.getByText(title));
  await waitFor(() => expect(onOpenPdfUrl.mock.calls.length).toBe(before + 1));
}

/** The nav of the last non-null onSetlistNav call. */
function lastNav(onSetlistNav: NavMock): SetlistNavigation {
  const calls = onSetlistNav.mock.calls.filter(([nav]) => nav !== null);
  return calls[calls.length - 1][0] as SetlistNavigation;
}

/** The index (into mock.calls) of the first committing call (two arguments) for `itemId` at or after `from`. */
function commitCallIndex(onSetlistNav: NavMock, itemId: string, from: number): number {
  return onSetlistNav.mock.calls.findIndex(
    (call, i) => i >= from && call.length === 2 && (call[0] as SetlistNavigation | null)?.itemId === itemId,
  );
}

async function moveWith(
  move: () => void,
  onSetlistNav: NavMock,
  onOpenPdfUrl: OpenMock,
): Promise<number> {
  const from = onSetlistNav.mock.calls.length;
  const opens = onOpenPdfUrl.mock.calls.length;
  await act(async () => { move(); });
  await waitFor(() => expect(onOpenPdfUrl.mock.calls.length).toBe(opens + 1));
  return from;
}

describe('SetlistViewer hands a page-back\'s options back on the commit', () => {
  it('previous song with a ticket: the commit for the first item carries it, before the open', async () => {
    const { onSetlistNav, onOpenPdfUrl } = renderViewer();
    await tapRow('Bravo Song', onOpenPdfUrl);

    const nav = lastNav(onSetlistNav);
    const from = await moveWith(() => nav.onPrevSong({ arriveAtEnd: true, arrivalTicket: 7 }), onSetlistNav, onOpenPdfUrl);

    const i = commitCallIndex(onSetlistNav, 'item-1', from);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(onSetlistNav.mock.calls[i][1]).toEqual({ arriveAtEnd: true, arrivalTicket: 7 });
    const openOrder = onOpenPdfUrl.mock.invocationCallOrder[onOpenPdfUrl.mock.calls.length - 1];
    expect(onSetlistNav.mock.invocationCallOrder[i]).toBeLessThan(openOrder);
  });

  it('previous song with nothing: the commit carries undefined', async () => {
    const { onSetlistNav, onOpenPdfUrl } = renderViewer();
    await tapRow('Bravo Song', onOpenPdfUrl);

    const nav = lastNav(onSetlistNav);
    const from = await moveWith(() => nav.onPrevSong(), onSetlistNav, onOpenPdfUrl);

    const i = commitCallIndex(onSetlistNav, 'item-1', from);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(onSetlistNav.mock.calls[i][1]).toBeUndefined();
  });

  it('next song: the commit carries undefined', async () => {
    const { onSetlistNav, onOpenPdfUrl } = renderViewer();
    await tapRow('Bravo Song', onOpenPdfUrl);

    const nav = lastNav(onSetlistNav);
    const from = await moveWith(() => nav.onNextSong(), onSetlistNav, onOpenPdfUrl);

    const i = commitCallIndex(onSetlistNav, 'item-3', from);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(onSetlistNav.mock.calls[i][1]).toBeUndefined();
  });

  it('a row tap: the commit carries undefined', async () => {
    const { onSetlistNav, onOpenPdfUrl } = renderViewer();
    await tapRow('Charlie Song', onOpenPdfUrl);

    const i = commitCallIndex(onSetlistNav, 'item-3', 0);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(onSetlistNav.mock.calls[i][1]).toBeUndefined();
  });

  it('a later re-render\'s keep-fresh call has one argument', async () => {
    const { onSetlistNav, onOpenPdfUrl, rerender } = renderViewer();
    await tapRow('Bravo Song', onOpenPdfUrl);

    onSetlistNav.mockClear();
    liveSetlist.value = { ...(liveSetlist.value as Setlist), ownerId: 'receiver' };
    rerender();

    await waitFor(() => {
      expect(onSetlistNav.mock.calls.at(-1)?.[0]).toMatchObject({ itemId: 'item-2', canWriteItem: false });
    });
    expect(onSetlistNav.mock.calls.at(-1)).toHaveLength(1);
  });
});
