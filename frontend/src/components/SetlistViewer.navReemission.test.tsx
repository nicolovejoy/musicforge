// @vitest-environment happy-dom
//
// #290 follow-up — the intermittent band-note badge in the viewers.
//
// The viewers resolve which setlist item's band note to show through
// `useGigNote(setlistNav?.setlistId, setlistNav?.itemId)`, and that nav is
// state owned by useSongViewer (`state.setlistInfo`), populated ONLY by
// SetlistViewer calling `onSetlistNav`. SetlistViewer used to emit it from an
// effect keyed on `[currentIndex, items, ...]` — so it fired on the FIRST tap
// of a row, but never again for a RE-tap of the same row: `setCurrentIndex`
// with an unchanged value is a React bailout, no render, no effect.
//
// That was invisible until the viewer's CLOSE started resetting the whole
// songViewer state (including `setlistInfo`) while SetlistViewer stayed
// mounted with its `currentIndex` intact. Sequence:
//
//   tap song  -> effect fires -> setlistInfo set  -> band note shows
//   Esc       -> CLOSE resets setlistInfo to null (SetlistViewer not told)
//   tap SAME song -> currentIndex unchanged -> effect never re-fires
//             -> setlistInfo stays null -> no band note, no "Song N of M",
//                and a key change persists NOWHERE near the setlist item.
//
// Tap a DIFFERENT song and everything works — which is exactly the
// "sometimes I see it and sometimes I don't" Nico reported.
//
// The contract these tests pin: EVERY call to loadSong emits `onSetlistNav`
// for the tapped item, synchronously, BEFORE the open callback. That is the
// ordering useSongViewer's `setlistInfoRef` was built for ("openPdfUrl may be
// called immediately after setSetlistNav, before React flushes").
//
// The second describe below reuses the same harness for the OTHER thing this
// tap path emits — the `PdfMetadata` handed to the open callback.

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Setlist } from '@/types/setlist';
import type { Instrument, SongSummary } from '@/types/catalog';
import type { PdfMetadata } from '@/types/app';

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

vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({ groups: [] }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'nico' } }) }));
vi.mock('@/hooks/usePublisher', () => ({ usePublisher: () => ({ publisher: null, loading: false, error: null, claim: vi.fn() }) }));
vi.mock('@/services/setlistFirestoreService', () => ({ copySetlist: vi.fn(), shareSetlistWithGroup: vi.fn(), transferSetlist: vi.fn() }));
vi.mock('@/services/userProfileService', () => ({ getUserDisplayNames: vi.fn(async () => new Map()) }));

// ChartOptionsModal (rendered directly in the second describe) reads the same
// context, so the mock carries its three fields too.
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

// Keep the real registry helpers (getOptionDef/optionLabel/describeChoice) —
// only the hook is stubbed, so the modal renders against real option metadata.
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
    getCachedKeys: vi.fn().mockResolvedValue({ default_key: 'ef' }),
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
import { ChartOptionsModal } from './ChartOptionsModal';
import { FALLBACK } from '@/services/chartOptionsRegistry';
import { downloadPdfBlob } from '@/services/pdfDownload';
import { getUserDisplayNames } from '@/services/userProfileService';

// --- Fixtures ---

const piano: Instrument = { id: 'concert', label: 'Piano', transposition: 'C', clef: 'treble' };

const song: SongSummary = {
  title: 'Just One of Those Things',
  default_key: 'ef',
  format: 'standard',
  available_params: [],
  has_lyrics: true,
};

function makeSetlist(): Setlist {
  return {
    id: 'sl-singing',
    name: 'Singing',
    ownerId: 'nico',
    shares: [],
    groupId: 'band-1',
    createdAt: new Date(),
    updatedAt: new Date(),
    items: [
      {
        id: 'item-jooth',
        songTitle: song.title,
        position: 0,
        notes: 'We play the head twice',
        rendition: { title: song.title, concertKey: 'ef', octaveOffset: 0 },
      },
    ],
  };
}

beforeEach(() => {
  liveSetlist.value = makeSetlist();
  // happy-dom lacks createObjectURL in some versions; loadSong needs it.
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

function viewerElement(
  routeSetlist: Setlist,
  onSetlistNav: (nav: import('@/types/app').SetlistNavigation | null) => void,
  onOpenPdfUrl: (url: string, metadata?: import('@/types/app').PdfMetadata, octaveOffset?: number) => void,
) {
  return (
    <SetlistViewer
      setlist={routeSetlist}
      instrument={piano}
      catalog={[song]}
      onOpenPdfUrl={onOpenPdfUrl}
      onOpenBarstock={vi.fn()}
      onSetlistNav={onSetlistNav}
      onBack={vi.fn()}
      songViewerOpen={false}
    />
  );
}

function renderViewer() {
  const onSetlistNav = vi.fn();
  const onOpenPdfUrl = vi.fn();
  const routeSetlist = liveSetlist.value as Setlist;
  const rendered = render(viewerElement(routeSetlist, onSetlistNav, onOpenPdfUrl));
  return {
    onSetlistNav,
    onOpenPdfUrl,
    rerender: () => rendered.rerender(viewerElement(routeSetlist, onSetlistNav, onOpenPdfUrl)),
  };
}

async function tapSong(onOpenPdfUrl: ReturnType<typeof vi.fn>) {
  const before = onOpenPdfUrl.mock.calls.length;
  fireEvent.click(screen.getByText(song.title));
  await waitFor(() => expect(onOpenPdfUrl.mock.calls.length).toBe(before + 1));
}

describe('SetlistViewer nav (re-)emission (#290 intermittent band note)', () => {
  it('emits onSetlistNav with the tapped item before opening, on the FIRST tap', async () => {
    const { onSetlistNav, onOpenPdfUrl } = renderViewer();

    await tapSong(onOpenPdfUrl);

    const navCalls = onSetlistNav.mock.calls.filter(([nav]) => nav !== null);
    expect(navCalls.length).toBeGreaterThan(0);
    expect(navCalls[0][0]).toMatchObject({
      setlistId: 'sl-singing',
      itemId: 'item-jooth',
    });
    // Ordering: the nav must be registered before the viewer opens, or the
    // open lands with no setlist identity (useSongViewer reads its ref at
    // openPdfUrl call time).
    const firstNavOrder = onSetlistNav.mock.invocationCallOrder[0];
    const openOrder = onOpenPdfUrl.mock.invocationCallOrder[0];
    expect(firstNavOrder).toBeLessThan(openOrder);
  });

  it('RE-emits onSetlistNav when the SAME song is tapped again (close-then-reopen)', async () => {
    const { onSetlistNav, onOpenPdfUrl } = renderViewer();

    // First open — works today (effect fires on currentIndex change).
    await tapSong(onOpenPdfUrl);

    // The viewer closes: useSongViewer's CLOSE resets setlistInfo to null.
    // SetlistViewer is not told and keeps currentIndex. The only way the
    // viewer's nav can be repopulated is a fresh onSetlistNav on the re-tap.
    onSetlistNav.mockClear();
    onOpenPdfUrl.mockClear();

    // Re-tap the SAME row.
    await tapSong(onOpenPdfUrl);

    const navCalls = onSetlistNav.mock.calls.filter(([nav]) => nav !== null);
    expect(navCalls.length).toBeGreaterThan(0);
    expect(navCalls[0][0]).toMatchObject({
      setlistId: 'sl-singing',
      itemId: 'item-jooth',
    });
    // And it must precede the open, so a cache-hit open (synchronous) still
    // carries the setlist identity.
    expect(onSetlistNav.mock.invocationCallOrder[0]).toBeLessThan(
      onOpenPdfUrl.mock.invocationCallOrder[0]
    );
  });

  it('passes the setlist name and the owner name on the nav', async () => {
    vi.mocked(getUserDisplayNames).mockResolvedValue(new Map([['eric', 'Eric']]));
    liveSetlist.value = { ...(liveSetlist.value as Setlist), name: 'Smoke 2', ownerId: 'eric' };
    const { onSetlistNav, onOpenPdfUrl } = renderViewer();
    // Let the owner-name lookup resolve before the tap.
    await waitFor(() => expect(getUserDisplayNames).toHaveBeenCalled());
    await screen.findByText(/Shared by Eric/);

    await tapSong(onOpenPdfUrl);

    expect(onSetlistNav.mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({ setlistName: 'Smoke 2', ownerName: 'Eric' }),
    );
  });

  it('keeps a pending PDF load read-only after ownership transfers away', async () => {
    let finishDownload!: (blob: Blob) => void;
    const download = new Promise<Blob>(resolve => { finishDownload = resolve; });
    vi.mocked(downloadPdfBlob).mockImplementation(() => download);
    const { onSetlistNav, onOpenPdfUrl, rerender } = renderViewer();
    fireEvent.click(screen.getByText(song.title));
    await waitFor(() => expect(downloadPdfBlob).toHaveBeenCalledWith(
      expect.any(String), expect.objectContaining({ source: 'tap' }),
    ));
    expect(onOpenPdfUrl).not.toHaveBeenCalled();

    liveSetlist.value = { ...(liveSetlist.value as Setlist), ownerId: 'receiver' };
    rerender();
    onSetlistNav.mockClear();

    finishDownload(new Blob(['pdf']));
    await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalledTimes(1));
    expect(onSetlistNav.mock.calls.every(([nav]) => nav?.canWriteItem === false)).toBe(true);
    expect(onSetlistNav.mock.calls.at(-1)?.[0]).toMatchObject({
      setlistId: 'sl-singing',
      itemId: 'item-jooth',
      canWriteItem: false,
    });
  });

  it('re-emits a read-only nav when live ownership transfers away', async () => {
    const { onSetlistNav, onOpenPdfUrl, rerender } = renderViewer();
    await tapSong(onOpenPdfUrl);
    expect(onSetlistNav.mock.calls.at(-1)?.[0]).toMatchObject({ canWriteItem: true });

    onSetlistNav.mockClear();
    liveSetlist.value = { ...(liveSetlist.value as Setlist), ownerId: 'receiver' };
    rerender();

    await waitFor(() => {
      expect(onSetlistNav.mock.calls.at(-1)?.[0]).toMatchObject({
        setlistId: 'sl-singing',
        itemId: 'item-jooth',
        canWriteItem: false,
      });
    });
  });
});

// ---------------------------------------------------------------------------
// Chart Options crash on a song opened FROM A SETLIST.
//
// `TypeError: Cannot read properties of undefined (reading 'filter')` at
// ChartOptionsModal's `availableOptions.toggles.filter(...)`.
//
// The backend emits a PARTIAL Customizer block — a song with only choices
// carries no `toggles` key at all, and vice versa. In the live catalog that is
// 84 of 838 songs with no `toggles` (All of Me, Água de Beber, Autumn Leaves…)
// and 13 more with no `choices` (A Child Is Born, Love for Sale…).
//
// `normalizeAvailableOptions` exists precisely to fill those gaps, and the
// Browse path calls it — but SetlistViewer's tap path assigned the RAW wire
// value straight onto PdfMetadata. `{choices:{…}}` is a non-null object, so
// PDFViewer's `?? { toggles: [], choices: {} }` fallback never fires and the
// half-shape reaches the modal intact.
//
// These tests pin the integration end of that: what a tap emits must be a
// COMPLETE AvailableOptions, and the real modal must render from it.
// ---------------------------------------------------------------------------

/** All of Me's actual live shape: choices, and no `toggles` key. */
const choicesOnlySong: SongSummary = {
  title: 'All of Me',
  default_key: 'c',
  format: 'standard',
  available_params: [],
  has_lyrics: true,
  available_options: { choices: { alternateChords: ['hlrb', 'oldreal'] } },
};

/** The mirror shape — Love for Sale carries toggles and no `choices` key. */
const togglesOnlySong: SongSummary = {
  title: 'Love for Sale',
  default_key: 'f',
  format: 'standard',
  available_params: [],
  has_lyrics: true,
  available_options: { toggles: ['noIntro'] },
};

function makePartialOptionsSetlist(): Setlist {
  return {
    id: 'sl-partial',
    name: 'Country Book preview',
    ownerId: 'nico',
    shares: [],
    groupId: 'band-1',
    createdAt: new Date(),
    updatedAt: new Date(),
    items: [choicesOnlySong, togglesOnlySong].map((s, i) => ({
      id: `item-${i}`,
      songTitle: s.title,
      position: i,
      notes: null,
      rendition: { title: s.title, concertKey: s.default_key, octaveOffset: 0 },
    })),
  };
}

/** Tap a row and return the PdfMetadata SetlistViewer handed to the viewer. */
async function metadataFromTap(title: string): Promise<PdfMetadata> {
  const onOpenPdfUrl = vi.fn();
  render(
    <SetlistViewer
      setlist={liveSetlist.value as Setlist}
      instrument={piano}
      catalog={[choicesOnlySong, togglesOnlySong]}
      onOpenPdfUrl={onOpenPdfUrl}
      onOpenBarstock={vi.fn()}
      onSetlistNav={vi.fn()}
      onBack={vi.fn()}
      songViewerOpen={false}
    />
  );
  fireEvent.click(screen.getByText(title));
  await waitFor(() => expect(onOpenPdfUrl).toHaveBeenCalled());
  return onOpenPdfUrl.mock.calls[0][1] as PdfMetadata;
}

/**
 * Render the real modal exactly the way PDFViewer.tsx does — including its
 * `?? { toggles: [], choices: {} }` fallback, which only fires on a null.
 */
function renderModalFrom(metadata: PdfMetadata) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ChartOptionsModal
        songTitle={metadata.songTitle}
        songID={metadata.songID}
        defaultConcertKey={metadata.defaultKey}
        instrument={piano}
        availableOptions={metadata.availableOptions ?? { toggles: [], choices: {} }}
        hasLyrics={metadata.hasLyrics}
        registryOverride={FALLBACK}
        onClose={vi.fn()}
        onUpdateRendition={vi.fn().mockResolvedValue(undefined)}
      />
    </QueryClientProvider>
  );
}

describe('SetlistViewer chart-options metadata (partial available_options)', () => {
  beforeEach(() => {
    liveSetlist.value = makePartialOptionsSetlist();
  });

  it('emits a complete AvailableOptions for a choices-only catalog entry', async () => {
    const metadata = await metadataFromTap(choicesOnlySong.title);

    expect(metadata.availableOptions).toEqual({
      toggles: [],
      choices: { alternateChords: ['hlrb', 'oldreal'] },
    });
  });

  it('emits a complete AvailableOptions for a toggles-only catalog entry', async () => {
    const metadata = await metadataFromTap(togglesOnlySong.title);

    expect(metadata.availableOptions).toEqual({ toggles: ['noIntro'], choices: {} });
  });

  it('opens Chart Options on a choices-only song without crashing', async () => {
    const metadata = await metadataFromTap(choicesOnlySong.title);
    cleanup();

    renderModalFrom(metadata);

    expect(screen.getByText('Chart Options')).toBeTruthy();
    // The song's choice group still renders — the fix must not flatten it away.
    expect(screen.getByText('Chords')).toBeTruthy();
  });

  it('opens Chart Options on a toggles-only song without crashing', async () => {
    const metadata = await metadataFromTap(togglesOnlySong.title);
    cleanup();

    renderModalFrom(metadata);

    expect(screen.getByText('Chart Options')).toBeTruthy();
    expect(screen.getByText('Skip intro')).toBeTruthy();
  });
});
