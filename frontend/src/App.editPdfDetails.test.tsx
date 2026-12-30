// @vitest-environment happy-dom
// Edit details at its mount site (chart import Phase 1, Task 5). App hands
// PDFViewer the Edit details row only for an open uploaded PDF it can write
// (a store, not following), covers the viewer while the dialog is up, and
// moves the open viewer to the saved title and key through applyPdfDetails.
// The viewer is mocked; the dialog is real; everything else App leans on is
// mocked after App.chordsView.test.tsx.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useLayoutEffect } from 'react';
import { render, act, waitFor, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate, useNavigationType, type Location, type NavigateFunction } from 'react-router-dom';
import { TERMS_VERSION } from '@/utils/consentGateLogic';
import type { SongSummary } from '@/types/catalog';

const h = vi.hoisted(() => ({
  profile: null as Record<string, unknown> | null,
  catalog: [] as unknown[],
  store: null as { updatePdfDetails: ReturnType<typeof vi.fn>; updateCollectionEntry?: ReturnType<typeof vi.fn> } | null,
  mutate: vi.fn(async (fn: (s: unknown) => Promise<unknown>) => fn(h.store)),
  isFollowing: false,
  viewer: null as unknown,
  pdfProps: null as Record<string, unknown> | null,
  applyPdfDetails: vi.fn(),
  openFromRoute: vi.fn(),
  addHistoryEntry: vi.fn(),
  deleteArgs: null as Record<string, unknown> | null,
}));

vi.mock('@/firebase', () => ({ auth: {}, db: {} }));

vi.mock('./contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { uid: 'u1', displayName: 'Nico', email: 'n@example.com' },
    loading: false,
    signOut: vi.fn(),
  }),
}));

vi.mock('./contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    profile: h.profile,
    loading: false,
    updateProfile: vi.fn(),
    getPreferredKey: (_ref: unknown, k: string) => k,
    setPreferredKey: vi.fn(),
    createProfile: vi.fn(),
    recordConsent: vi.fn(),
    setBarstockDefaults: vi.fn(),
  }),
}));

vi.mock('./contexts/StorageContext', () => ({
  useStorage: () => ({ store: h.store, mutate: h.mutate, status: 'connected', reconnectNeeded: false, error: null, connect: vi.fn() }),
}));
vi.mock('./hooks/useDriveOAuthResult', () => ({ useDriveOAuthResult: () => ({ error: null, dismiss: vi.fn() }) }));
vi.mock('./contexts/GrooveSyncContext', () => ({
  useGrooveSync: () => ({
    isFollowing: h.isFollowing, activeSessions: [], startFollowing: vi.fn(), leadingGroupId: null,
    showFollowerView: false, returnToFollowerView: vi.fn(), followingSession: null,
    songChangeBanner: null, dismissSongChangeBanner: vi.fn(), setSessionRowsOpen: vi.fn(), sessionEndNotice: null,
  }),
}));
vi.mock('./hooks/useHistory', () => ({
  useHistory: () => ({ history: [], addEntry: h.addHistoryEntry, clearHistory: vi.fn() }),
}));
vi.mock('./hooks/useIncludeFill', () => ({ useReleaseSeed: () => ({}), useIncludeStamp: () => {} }));
vi.mock('./hooks/useCatalog', () => ({
  useCatalog: () => ({
    catalog: h.catalog, hostedRows: [], availableLetters: [], providers: {}, status: 'live', retry: vi.fn(),
    retrying: false, driveListError: null, retryDrive: vi.fn(), driveListed: false, mirrorSyncs: {},
  }),
}));
vi.mock('./hooks/useDeviceLibrary', () => ({ useDeviceLibrary: () => ({ lastFetch: null }) }));
vi.mock('./contexts/RenderSwitchContext', () => ({
  useRenderSwitch: () => false,
  useRenderSwitchKnown: () => true,
  useSwitchesConfirmed: () => true,
  useDeviceLibrarySwitch: () => false,
  useHeldCopyRefreshSwitch: () => false,
}));
vi.mock('./contexts/MirrorContext', () => ({ useScoreMirror: () => null }));
vi.mock('./hooks/useWhatsNew', () => ({
  useWhatsNew: () => ({ changes: { newSongs: [], updatedSongs: [] }, hasUpdates: false, markAsSeen: vi.fn() }),
}));
vi.mock('./hooks/useSongBrowser', () => ({
  useSongBrowser: () => ({
    searchQuery: '', setSearchQuery: vi.fn(), publicDomainAvailable: false, publicDomainOnly: false,
    setPublicDomainOnly: vi.fn(), sortMode: 'title', setSortMode: vi.fn(), allSongs: [], hasMore: false,
    isError: false, isFetching: false, observerTarget: { current: null },
  }),
}));
vi.mock('./contexts/SongwriterContext', () => ({ useSongwriter: () => ({ drafts: [] }) }));
vi.mock('./contexts/SetlistContext', () => ({ useSetlists: () => ({ setlists: [], loading: false }) }));
vi.mock('./contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [] }) }));
vi.mock('./hooks/useSongViewer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./hooks/useSongViewer')>()),
  useSongViewer: () => ({
    viewer: h.viewer, setlistNotice: null, isLoadingFromRoute: false,
    openFromCatalog: vi.fn(), openFromHistory: vi.fn(), openBrowseSong: vi.fn(), close: vi.fn(),
    openPdfUrl: vi.fn(), switchToDerivedChart: vi.fn(), switchToSheet: vi.fn(),
    applyPdfDetails: h.applyPdfDetails,
    openFromRoute: h.openFromRoute, setLoadingFromRoute: vi.fn(),
  }),
}));
// Records what App hands the delete hook: the plan it built and the notice it shows after.
vi.mock('./hooks/useViewerDelete', () => ({
  useViewerDelete: (args: Record<string, unknown>) => { h.deleteArgs = args; return {}; },
}));
vi.mock('./hooks/useGlobalShortcuts', () => ({ useGlobalShortcuts: () => {} }));
vi.mock('./services/deviceLibraryFetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./services/deviceLibraryFetch')>()),
  fetchForm: vi.fn(async () => null),
}));
vi.mock('./components/SpinOverlay', () => ({ SpinOverlay: () => null }));
vi.mock('./hooks/useAnyDialogOpen', () => ({ useAnyDialogOpen: () => false }));

// The two viewers record what App hands them and draw nothing.
vi.mock('./components/PDFViewer', () => ({
  PDFViewer: (props: Record<string, unknown>) => { h.pdfProps = props; return null; },
}));
vi.mock('./components/BarstockViewer', () => ({ BarstockViewer: () => null }));

// Chrome and pages the cases look for, as stubs.
vi.mock('./components/TopNav', () => ({ TopNav: () => <nav data-testid="topnav">TopNav</nav> }));
vi.mock('./components/HomePage', () => ({ HomePage: () => <div data-testid="home-page" /> }));
vi.mock('./components/AppOpenBeacon', () => ({ AppOpenBeacon: () => null }));
vi.mock('./components/MacDataAccessNotice', () => ({ MacDataAccessNotice: () => null }));
vi.mock('./components/CatalogStatusNotice', () => ({
  CatalogOutageBanner: () => null,
  CatalogUnavailable: () => null,
  DriveListFailedBanner: () => null,
  DriveReconnectBanner: () => null,
}));
vi.mock('./components/FeedbackLauncher', () => ({ FeedbackLauncher: () => null }));
vi.mock('./components/TermsPage', () => ({
  TermsPage: () => <h1>Terms and privacy</h1>,
}));
vi.mock('./components/OnboardingModal', () => ({
  OnboardingModal: () => <h1>Welcome to MusicForge</h1>,
}));

import App from './App';

const ROW = {
  title: 'Wave', default_key: 'f', format: 'pdf-upload', song_id: 'drv:f1', pdf_file_id: 'f1', chart_id: 'nico/wave',
} as SongSummary;

const uploadedViewer = (metadata: Record<string, unknown> = {}) => ({
  kind: 'pdf',
  pdfUrl: 'blob:wave',
  metadata: { songTitle: 'Wave', songID: 'drv:f1', key: 'f', defaultKey: 'f', clef: 'treble', cached: true, generationTimeMs: 0, uploaded: true, ...metadata },
  rendition: { title: 'Wave', concertKey: 'f', octaveOffset: 0 },
});

const ui = () => <MemoryRouter initialEntries={['/']}><App /></MemoryRouter>;
const pdf = () => h.pdfProps as { onEditDetails?: () => void; covered?: boolean };

beforeEach(() => {
  h.profile = { instrument: 'piano', displayName: 'Nico', createdAt: new Date(0), updatedAt: new Date(0), acceptedTermsVersion: TERMS_VERSION };
  h.catalog = [ROW];
  h.store = { updatePdfDetails: vi.fn(async () => ({ id: 'f1', title: 'Wave', format: 'pdf-upload' })) };
  h.mutate.mockClear();
  h.isFollowing = false;
  h.viewer = uploadedViewer();
  h.pdfProps = null;
  h.applyPdfDetails.mockReset();
  h.openFromRoute.mockReset();
  h.addHistoryEntry.mockReset();
  h.deleteArgs = null;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('App: Edit details on an uploaded PDF', () => {
  it('hands the viewer the row, opens the dialog over a covered viewer, and applies the saved details', async () => {
    render(ui());
    expect(pdf().onEditDetails).toBeTypeOf('function');
    expect(pdf().covered).toBe(false);

    act(() => { pdf().onEditDetails!(); });
    expect(screen.getByRole('heading', { name: 'Edit details' })).toBeTruthy();
    expect(pdf().covered).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.applyPdfDetails).toHaveBeenCalledWith('drv:f1', 'Wave', 'f'));
    expect(h.store!.updatePdfDetails).toHaveBeenCalledWith('f1', { title: 'Wave', key: 'f', writtenFor: 'C' });
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit details' })).toBeNull());
    expect(pdf().covered).toBe(false);
  });

  it('reopened before the shelf re-lists, seeds from what was last saved; once the row moves, from the row', async () => {
    const { rerender } = render(ui());
    act(() => { pdf().onEditDetails!(); });
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Wave 2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit details' })).toBeNull());

    // The catalog row is still the pre-save one: the dialog shows the saved title.
    act(() => { pdf().onEditDetails!(); });
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Wave 2');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    // The re-list lands with the saved title, and later the row changes again: the row wins.
    h.catalog = [{ ...ROW, title: 'Wave 2' }];
    rerender(ui());
    act(() => { pdf().onEditDetails!(); });
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Wave 2');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    h.catalog = [{ ...ROW, title: 'Wave 3' }];
    rerender(ui());
    act(() => { pdf().onEditDetails!(); });
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Wave 3');
  });

  it('offers no row with no store', () => {
    h.store = null;
    render(ui());
    expect(pdf().onEditDetails).toBeUndefined();
  });

  it('offers no row while following', () => {
    h.isFollowing = true;
    render(ui());
    expect(pdf().onEditDetails).toBeUndefined();
  });

  it('offers no row for a viewer without uploaded', () => {
    h.viewer = uploadedViewer({ uploaded: undefined });
    render(ui());
    expect(pdf().onEditDetails).toBeUndefined();
  });
});

// Chart import books, Task 13: one song of a PDF with many songs.
const ENTRY_ROW = {
  title: 'Wave', default_key: 'f', format: 'pdf-upload', song_id: 'drv:abc#p7-12', pdf_file_id: 'abc',
  pdf_pages: { first: 7, last: 12 }, collection_id: 'abc', collection_title: 'Standards Vol 1', collection_entry_id: 'e2',
} as SongSummary;
const OTHER_ENTRY = { ...ENTRY_ROW, title: 'Insensatez', song_id: 'drv:abc#p13-14', pdf_pages: { first: 13, last: 14 }, collection_entry_id: 'e3' } as SongSummary;
const entryViewer = () => uploadedViewer({ songID: 'drv:abc#p7-12' });

describe('App: Edit details and Delete on a song of a PDF with many songs', () => {
  beforeEach(() => {
    h.catalog = [ENTRY_ROW, OTHER_ENTRY];
    h.store = {
      updatePdfDetails: vi.fn(async () => ({ id: 'abc', title: 'Wave', format: 'pdf-upload' })),
      updateCollectionEntry: vi.fn(async () => ({ id: 'abc', title: 'Standards Vol 1', entries: [] })),
    };
    h.viewer = entryViewer();
  });

  it('Edit details saves the song in the contents file, never the PDF, and applies it under the song\'s id', async () => {
    render(ui());
    act(() => { pdf().onEditDetails!(); });
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Wave 2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.applyPdfDetails).toHaveBeenCalledWith('drv:abc#p7-12', 'Wave 2', 'f'));
    expect(h.store!.updateCollectionEntry).toHaveBeenCalledWith('abc', 'e2', { title: 'Wave 2', key: 'f', writtenFor: 'C' });
    expect(h.store!.updatePdfDetails).not.toHaveBeenCalled();
  });

  it('hands the delete hook a plan that removes the song and keeps the PDF', () => {
    render(ui());
    expect(h.deleteArgs!.plan).toEqual({
      kind: 'collectionEntry', collectionId: 'abc', entryId: 'e2', title: 'Wave', collectionTitle: 'Standards Vol 1',
      confirmText: 'Remove "Wave" from Standards Vol 1? The PDF stays in your Drive.',
    });
  });

  it('on the last song of the PDF, the confirm says the PDF moves to Drive Trash', () => {
    h.catalog = [ENTRY_ROW];
    render(ui());
    expect((h.deleteArgs!.plan as { confirmText: string }).confirmText)
      .toBe('Remove "Wave"? It is the last song of Standards Vol 1, so the PDF moves to Drive Trash.');
  });

  it('after the remove, shows that the song left the PDF; after the last one, the Drive Trash notice', async () => {
    render(ui());
    const onDeleted = h.deleteArgs!.onDeleted as (plan: unknown, outcome?: { pdfTrashed: boolean }) => void;
    act(() => { onDeleted(h.deleteArgs!.plan, { pdfTrashed: false }); });
    expect(await screen.findByText('Removed "Wave" from Standards Vol 1.')).toBeTruthy();
    act(() => { onDeleted(h.deleteArgs!.plan, { pdfTrashed: true }); });
    expect(await screen.findByText('Moved to your Google Drive Trash. Restorable there for 30 days.')).toBeTruthy();
  });
});

// Two songs on one page: one song id, told apart by title (review fix, Task 13).
describe('App: two songs of a PDF on one page', () => {
  const FIRST = { ...ENTRY_ROW, title: 'First', song_id: 'drv:abc#p5-5', pdf_pages: { first: 5, last: 5 }, collection_entry_id: 'e1' } as SongSummary;
  const SECOND = { ...FIRST, title: 'Second', collection_entry_id: 'e2' } as SongSummary;
  const onPage5 = (title: string) => ({
    ...uploadedViewer({ songID: 'drv:abc#p5-5', songTitle: title }),
    rendition: { title, concertKey: 'f', octaveOffset: 0 },
  });
  beforeEach(() => {
    h.catalog = [FIRST, SECOND];
    h.store = {
      updatePdfDetails: vi.fn(async () => ({ id: 'abc', title: 'x', format: 'pdf-upload' })),
      updateCollectionEntry: vi.fn(async () => ({ id: 'abc', title: 'Standards Vol 1', entries: [] })),
    };
  });

  it('Delete on the second song removes the second song\'s entry, and is not the last', () => {
    h.viewer = onPage5('Second');
    render(ui());
    expect(h.deleteArgs!.plan).toEqual({
      kind: 'collectionEntry', collectionId: 'abc', entryId: 'e2', title: 'Second', collectionTitle: 'Standards Vol 1',
      confirmText: 'Remove "Second" from Standards Vol 1? The PDF stays in your Drive.',
    });
  });

  it('Edit details on the second song seeds and saves the second song\'s entry', async () => {
    h.viewer = onPage5('Second');
    render(ui());
    act(() => { pdf().onEditDetails!(); });
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Second');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.store!.updateCollectionEntry).toHaveBeenCalled());
    expect(h.store!.updateCollectionEntry).toHaveBeenCalledWith('abc', 'e2', { title: 'Second', key: 'f', writtenFor: 'C' });
  });

  it('two songs of one title on one page: neither Delete nor Edit details is offered', () => {
    h.catalog = [FIRST, { ...SECOND, title: 'First' }];
    h.viewer = onPage5('First');
    render(ui());
    expect(h.deleteArgs!.plan).toBeNull();
    expect(pdf().onEditDetails).toBeUndefined();
  });

  it('a saved Edit details on one song does not seed the other song on the same page', async () => {
    h.viewer = onPage5('First');
    const { rerender } = render(ui());
    act(() => { pdf().onEditDetails!(); });
    fireEvent.change(screen.getByLabelText('Composer'), { target: { value: 'Jobim' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit details' })).toBeNull());
    h.viewer = onPage5('Second');
    rerender(ui());
    act(() => { pdf().onEditDetails!(); });
    expect((screen.getByLabelText('Composer') as HTMLInputElement).value).toBe('');
  });
});

// Review fix F3/F4: the open song is found by its PDF and entry id (carried in its PdfMetadata), never by song id alone.
describe('App: the open song of a PDF with many songs is found by its entry id', () => {
  const FIRST = { ...ENTRY_ROW, title: 'First', song_id: 'drv:abc#p5-5', pdf_pages: { first: 5, last: 5 }, collection_entry_id: 'e1', chart_id: 'nico/first' } as SongSummary;
  const SECOND = { ...FIRST, title: 'Second', collection_entry_id: 'e2', chart_id: 'nico/second' } as SongSummary;
  const onEntry = (title: string, entryId?: string) => ({
    ...uploadedViewer({ songID: 'drv:abc#p5-5', songTitle: title, ...(entryId ? { collectionId: 'abc', collectionEntryId: entryId } : {}) }),
    rendition: { title, concertKey: 'f', octaveOffset: 0 },
  });
  const pdfChartId = () => (h.pdfProps as { chartId?: string }).chartId;
  beforeEach(() => {
    h.catalog = [FIRST, SECOND];
    h.store = {
      updatePdfDetails: vi.fn(async () => ({ id: 'abc', title: 'x', format: 'pdf-upload' })),
      updateCollectionEntry: vi.fn(async () => ({ id: 'abc', title: 'Standards Vol 1', entries: [] })),
    };
  });

  it('open on the first song, removed on another device: the second song alone on the page is never offered for Delete or Edit details', () => {
    h.catalog = [SECOND];
    h.viewer = onEntry('First', 'e1');
    render(ui());
    expect(h.deleteArgs!.plan).toBeNull();
    expect(pdf().onEditDetails).toBeUndefined();
    expect(pdfChartId()).toBeUndefined();
  });

  it('the same with no entry id in the metadata: the title does not match, so nothing is offered', () => {
    h.catalog = [SECOND];
    h.viewer = onEntry('First');
    render(ui());
    expect(h.deleteArgs!.plan).toBeNull();
    expect(pdf().onEditDetails).toBeUndefined();
  });

  it('the second song\'s Add to setlist and Groove Sync share carry the second song\'s chart id, by entry id or by title', () => {
    h.viewer = onEntry('Second', 'e2');
    const { unmount } = render(ui());
    expect(pdfChartId()).toBe('nico/second');
    unmount();
    h.viewer = onEntry('Second');
    render(ui());
    expect(pdfChartId()).toBe('nico/second');
  });

  it('after a retitle, before the Drive re-list: Delete and Edit details still act on the song\'s entry', () => {
    h.viewer = onEntry('Second (live)', 'e2');
    render(ui());
    expect(h.deleteArgs!.plan).toMatchObject({ kind: 'collectionEntry', collectionId: 'abc', entryId: 'e2' });
    expect(pdf().onEditDetails).toBeDefined();
  });
});

// The address after a rename (renameAddressLogic.ts). App owns the navigation: the song route, the viewer's title and
// the address meet here. The viewer hook is mocked, so its applyPdfDetails is given the one thing the real one does
// that matters to the route: the open viewer takes the new title.
//
// What these cases cannot show: useSongViewer is mocked, so its applyPdfDetails draws nothing and writes no history, and
// the order of the two calls in App (the viewer takes the title, then the address moves) would pass here either way.
// The guard for that order, for "the chart is not opened again" and for "no play-history row" against the real viewer
// is frontend/e2e/rename-moves-address.spec.ts (the same canvas stays, the play history keeps its row count, no
// "Song not found"); the hook's own half is in hooks/useSongViewer.uploaded.test.ts.
describe('App: the address after Edit details renames the open chart', () => {
  const probe = { location: null as Location | null, navigate: null as NavigateFunction | null, type: '' };
  function Probe() {
    const location = useLocation();
    const navigate = useNavigate();
    const type = useNavigationType();
    useLayoutEffect(() => { Object.assign(probe, { location, navigate, type }); });
    return null;
  }
  const address = () => probe.location!.pathname + probe.location!.search;
  const at = (...entries: string[]) => (
    <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}><App /><Probe /></MemoryRouter>
  );
  const renamedViewer = (title: string) => ({
    ...uploadedViewer({ songTitle: title }),
    rendition: { title, concertKey: 'f', octaveOffset: 0 },
  });
  const rename = async (title: string) => {
    act(() => { pdf().onEditDetails!(); });
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: title } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit details' })).toBeNull());
  };

  beforeEach(() => {
    probe.location = null;
    h.applyPdfDetails.mockImplementation((_songID: string, title: string) => { h.viewer = renamedViewer(title); });
  });

  it("replaces the address with the new title's, query string kept", async () => {
    render(at('/', '/song/wave?key=f&tempo=120'));
    await rename('Wave 2');
    await waitFor(() => expect(address()).toBe('/song/wave-2?key=f&tempo=120'));
    expect(probe.type).toBe('REPLACE');
    expect(h.applyPdfDetails).toHaveBeenCalledWith('drv:f1', 'Wave 2', 'f');
  });

  it('renamed onto a title the catalog has, the address names the renamed chart (v), other parameters kept', async () => {
    h.catalog = [ROW, { title: 'Lush Life', default_key: 'af', format: 'standard', song_id: 'lush-life-catalog' } as SongSummary];
    render(at('/', '/song/wave?key=f'));
    await rename('Lush Life');
    await waitFor(() => expect(address()).toBe('/song/lush-life?key=f&v=drv%3Af1'));
    expect(probe.type).toBe('REPLACE');
  });

  it('renamed away from a song with two versions, the address stops naming a version', async () => {
    h.catalog = [ROW, { title: 'Wave', default_key: 'f', format: 'standard', song_id: 'wave-catalog' } as SongSummary];
    render(at('/', '/song/wave?key=f&v=drv%3Af1'));
    await rename('Wave 2');
    await waitFor(() => expect(address()).toBe('/song/wave-2?key=f'));
  });

  it('adds no history row: Back leaves for the page before the chart, never the old address', async () => {
    render(at('/', '/song/wave'));
    await rename('Wave 2');
    await waitFor(() => expect(address()).toBe('/song/wave-2'));
    act(() => { probe.navigate!(-1); });
    await waitFor(() => expect(address()).toBe('/'));
  });

  it('does not open the chart again, at the rename or when the shelf re-lists under the new title', async () => {
    const { rerender } = render(at('/', '/song/wave'));
    await rename('Wave 2');
    await waitFor(() => expect(address()).toBe('/song/wave-2'));
    expect(h.openFromRoute).not.toHaveBeenCalled();
    expect(screen.queryByTestId('song-not-found')).toBeNull();

    h.catalog = [{ ...ROW, title: 'Wave 2' }];
    rerender(at('/', '/song/wave'));
    expect(address()).toBe('/song/wave-2');
    expect(h.openFromRoute).not.toHaveBeenCalled();
    expect(screen.queryByTestId('song-not-found')).toBeNull();
    expect(console.error).not.toHaveBeenCalledWith('Song not found:', expect.anything());
  });

  it('adds no row to the play history', async () => {
    render(at('/', '/song/wave'));
    await rename('Wave 2');
    await waitFor(() => expect(address()).toBe('/song/wave-2'));
    expect(h.addHistoryEntry).not.toHaveBeenCalled();
    // A second open is what would add one (useSongViewer.uploaded.test.ts holds the hook's half).
    expect(h.openFromRoute).not.toHaveBeenCalled();
  });

  it('one song of a PDF with many songs moves its address the same way', async () => {
    h.catalog = [ENTRY_ROW, OTHER_ENTRY];
    h.store = {
      updatePdfDetails: vi.fn(async () => ({ id: 'abc', title: 'Wave', format: 'pdf-upload' })),
      updateCollectionEntry: vi.fn(async () => ({ id: 'abc', title: 'Standards Vol 1', entries: [] })),
    };
    h.viewer = entryViewer();
    h.applyPdfDetails.mockImplementation((_songID: string, title: string) => {
      h.viewer = { ...renamedViewer(title), metadata: { ...renamedViewer(title).metadata, songID: 'drv:abc#p7-12' } };
    });
    render(at('/', '/song/wave'));
    await rename('Wave 2');
    await waitFor(() => expect(address()).toBe('/song/wave-2'));
    expect(probe.type).toBe('REPLACE');
    expect(h.openFromRoute).not.toHaveBeenCalled();
  });

  it('leaves the address alone when the chart is open over another page', async () => {
    render(at('/'));
    await rename('Wave 2');
    expect(h.applyPdfDetails).toHaveBeenCalledWith('drv:f1', 'Wave 2', 'f');
    expect(address()).toBe('/');
  });

  it('leaves the address alone when the title stays', async () => {
    render(at('/', '/song/wave?key=f'));
    await rename('Wave');
    expect(h.applyPdfDetails).toHaveBeenCalledWith('drv:f1', 'Wave', 'f');
    expect(address()).toBe('/song/wave?key=f');
    expect(probe.type).toBe('POP');
  });

  it('a save that lands after the person left the chart moves nothing', async () => {
    let land!: (chart: unknown) => void;
    h.store = { updatePdfDetails: vi.fn(() => new Promise((resolve) => { land = resolve; })) };
    const { rerender } = render(at('/', '/song/wave'));
    act(() => { pdf().onEditDetails!(); });
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Wave 2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.store!.updatePdfDetails).toHaveBeenCalled());

    // Back, while the write is in flight: the viewer is gone and the address is Home's.
    h.viewer = null;
    act(() => { probe.navigate!(-1); });
    await waitFor(() => expect(address()).toBe('/'));
    rerender(at('/', '/song/wave'));

    await act(async () => { land({ id: 'f1', title: 'Wave 2', format: 'pdf-upload' }); });
    await waitFor(() => expect(h.applyPdfDetails).toHaveBeenCalled());
    expect(address()).toBe('/');
    expect(h.openFromRoute).not.toHaveBeenCalled();
  });
});
