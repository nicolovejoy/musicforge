// @vitest-environment happy-dom
// Remove this PDF and its songs at its mount site. App hands PDFViewer `onRemoveBook` and its question only for an open
// song of a PDF with many songs on a connected store, not while following; the handler removes the whole PDF through
// storage.mutate (deleteCollection), closes the viewer and says what went; a failed remove leaves the viewer open with
// the reason. The device's kept copy is services/removeBook.test.ts's. The viewer is mocked; everything else App leans on is mocked after App.editSongs.test.tsx.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TERMS_VERSION } from '@/utils/consentGateLogic';
import type { SongSummary } from '@/types/catalog';
import { DRIVE_TRASH_LINK_LABEL, DRIVE_TRASH_URL } from '@/components/draftDeleteCopyLogic';
import type { HeldBook } from '@/utils/removeBookLogic';
import { followBookLines } from '@/utils/bookLinesFollowLogic';
import type { StoredCollection } from '@/storage/driveTypes';
import type { SetlistItem } from '@/types/setlist';

const h = vi.hoisted(() => ({
  profile: null as Record<string, unknown> | null,
  catalog: [] as unknown[],
  store: null as { deleteCollection: ReturnType<typeof vi.fn> } | null,
  setlists: [] as unknown[],
  mutate: vi.fn(async (fn: (s: unknown) => Promise<unknown>) => fn(h.store)),
  isFollowing: false,
  viewer: null as unknown,
  pdfProps: null as Record<string, unknown> | null,
  close: vi.fn(),
  removeCollectionLines: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  followCollectionLines: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  topNavProps: null as Record<string, unknown> | null,
  addChartProps: null as Record<string, unknown> | null,
  realAddChart: false,
  readAndGuess: vi.fn(),
  importProps: null as Record<string, unknown> | null,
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
  useHistory: () => ({ history: [], addEntry: vi.fn(), clearHistory: vi.fn() }),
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
vi.mock('./contexts/SetlistContext', () => ({ useSetlists: () => ({ setlists: h.setlists, loading: false }) }));
vi.mock('./contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [] }) }));
vi.mock('./hooks/useSongViewer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./hooks/useSongViewer')>()),
  useSongViewer: () => ({
    viewer: h.viewer, setlistNotice: null, isLoadingFromRoute: false,
    openFromCatalog: vi.fn(), openFromHistory: vi.fn(), openBrowseSong: vi.fn(), close: h.close,
    openPdfUrl: vi.fn(), switchToDerivedChart: vi.fn(), switchToSheet: vi.fn(),
    applyPdfDetails: vi.fn(),
  }),
}));
vi.mock('./hooks/useViewerDelete', () => ({ useViewerDelete: () => ({}) }));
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
vi.mock('./components/TopNav', () => ({
  TopNav: (props: Record<string, unknown>) => { h.topNavProps = props; return <nav data-testid="topnav">TopNav</nav>; },
}));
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

vi.mock('./components/EditSongsDialog', () => ({ EditSongsDialog: () => null }));
// The one line write, recorded; the transaction itself is setlistFirestoreService's.
vi.mock('./services/setlistFirestoreService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./services/setlistFirestoreService')>()),
  removeCollectionLines: h.removeCollectionLines,
  followCollectionLines: h.followCollectionLines,
}));
// The import list's way in: Add a chart hands App the picked files, and the list is handed `onRemoveBook`.
// A case may switch on the real dialog (`h.realAddChart`) to run a dropped file through it.
vi.mock('./components/AddChartDialog', async (importOriginal) => {
  const real = await importOriginal<typeof import('./components/AddChartDialog')>();
  return {
    AddChartDialog: (props: React.ComponentProps<typeof real.AddChartDialog>) => {
      h.addChartProps = props as unknown as Record<string, unknown>;
      return h.realAddChart ? <real.AddChartDialog {...props} /> : null;
    },
  };
});
vi.mock('./hooks/usePublisher', () => ({ usePublisher: () => ({ publisher: null, loading: false, error: null }) }));
vi.mock('./services/importGuess', () => ({ readAndGuess: (...args: unknown[]) => h.readAndGuess(...args) }));
vi.mock('./components/ImportPdfsDialog', () => ({
  ImportPdfsDialog: (props: Record<string, unknown>) => { h.importProps = props; return null; },
}));

import App from './App';

const entry = (id: string, title: string, first: number, last: number) => ({
  title, default_key: 'f', format: 'pdf-upload', song_id: `drv:abc#p${first}-${last}.${id}`, pdf_file_id: 'abc',
  pdf_pages: { first, last }, collection_id: 'abc', collection_title: 'Standards Vol 1', collection_entry_id: id,
}) as SongSummary;
const BOOK_ROWS = [entry('e1', 'Corcovado', 1, 6), entry('e2', 'Wave', 7, 12)];
const ONE_CHART = {
  title: 'Solo', default_key: 'f', format: 'pdf-upload', song_id: 'drv:f1', pdf_file_id: 'f1',
} as SongSummary;

const viewerOn = (metadata: Record<string, unknown> = {}) => ({
  kind: 'pdf',
  pdfUrl: 'blob:wave',
  metadata: {
    songTitle: 'Wave', songID: 'drv:abc#p7-12.e2', key: 'f', defaultKey: 'f', clef: 'treble', cached: true,
    generationTimeMs: 0, uploaded: true, collectionId: 'abc', collectionEntryId: 'e2', ...metadata,
  },
  rendition: { title: 'Wave', concertKey: 'f', octaveOffset: 0 },
});

const BOOK_ENTRIES = [{ id: 'e1', title: 'Corcovado', first: 1, last: 6 }, { id: 'e2', title: 'Wave', first: 7, last: 12 }];
const item = (id: string, songID: string) => ({ id, songTitle: 'x', songID, position: 0, notes: null });
// Two of the person's setlists with lines on the PDF's songs, one of theirs with none, and another owner's with one.
const MIXED_SETLISTS = [
  { id: 's1', name: 'Mine', ownerId: 'u1', items: [item('i1', 'drv:abc#p7-12.e2'), item('i2', 'drv:abc#p1-6.e1'), item('i3', 'all-of-me')] },
  { id: 's2', name: 'Theirs', ownerId: 'u2', items: [item('i4', 'drv:abc#p7-12.e2')] },
  { id: 's3', name: 'Mine too', ownerId: 'u1', items: [item('i5', 'drv:abc#p7-12')] },
  { id: 's4', name: 'Mine, other songs', ownerId: 'u1', items: [item('i6', 'all-of-me')] },
];

/** Opens the import list as Add a chart does when several PDFs are picked. */
function openImportList() {
  act(() => { (h.topNavProps as { onUploadPdf: () => void }).onUploadPdf(); });
  const picked = [new File(['%PDF'], 'Standards Vol 1.pdf', { type: 'application/pdf' })];
  act(() => { (h.addChartProps as { onPickedMany: (files: File[]) => void }).onPickedMany(picked); });
}

const ui = () => <MemoryRouter initialEntries={['/']}><App /></MemoryRouter>;
const pdf = () => h.pdfProps as { onRemoveBook?: () => Promise<void>; removeBookConfirmText?: string };

beforeEach(() => {
  h.profile = { instrument: 'piano', displayName: 'Nico', createdAt: new Date(0), updatedAt: new Date(0), acceptedTermsVersion: TERMS_VERSION };
  h.catalog = BOOK_ROWS;
  h.store = { deleteCollection: vi.fn(async () => {}) };
  h.setlists = [];
  h.mutate.mockClear();
  h.isFollowing = false;
  h.viewer = viewerOn();
  h.pdfProps = null;
  h.close.mockReset();
  h.removeCollectionLines.mockReset();
  h.removeCollectionLines.mockImplementation(async () => {});
  h.followCollectionLines.mockReset();
  h.followCollectionLines.mockImplementation(async () => {});
  h.topNavProps = null;
  h.addChartProps = null;
  h.importProps = null;
  h.realAddChart = false;
  h.readAndGuess.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('App: Remove this PDF and its songs', () => {
  it('hands the viewer the handler and the question, counting the songs and the person\'s own setlist lines', () => {
    const item = (id: string, songID: string) => ({ id, songTitle: 'x', songID, position: 0, notes: null });
    h.setlists = [
      { id: 's1', name: 'Mine', ownerId: 'u1', items: [item('i1', 'drv:abc#p7-12.e2'), item('i2', 'drv:abc#p1-6.e1'), item('i3', 'all-of-me')] },
      { id: 's2', name: 'Theirs', ownerId: 'u2', items: [item('i4', 'drv:abc#p7-12.e2')] },
    ];
    render(ui());
    expect(pdf().onRemoveBook).toBeTypeOf('function');
    expect(pdf().removeBookConfirmText).toBe(
      'Remove Standards Vol 1 and its 2 songs? The PDF moves to Drive Trash. 2 setlist lines that open its songs will be removed.',
    );
  });

  it('removes the whole PDF through mutate, closes the viewer and says what went', async () => {
    render(ui());
    expect(pdf().removeBookConfirmText).toBe('Remove Standards Vol 1 and its 2 songs? The PDF moves to Drive Trash.');
    await act(async () => { await pdf().onRemoveBook!(); });
    expect(h.mutate).toHaveBeenCalledTimes(1);
    expect(h.store!.deleteCollection).toHaveBeenCalledWith('abc');
    expect(h.close).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Removed Standards Vol 1 and its 2 songs\./)).toBeTruthy();
    expect(h.removeCollectionLines).not.toHaveBeenCalled();
  });

  it('the removed notice links to Drive Trash, as a single chart\'s delete does', async () => {
    render(ui());
    await act(async () => { await pdf().onRemoveBook!(); });
    const link = screen.getByRole('link', { name: DRIVE_TRASH_LINK_LABEL });
    expect(link.getAttribute('href')).toBe(DRIVE_TRASH_URL);
    expect(link.closest('div')?.textContent).toContain('Removed Standards Vol 1 and its 2 songs.');
  });

  it('removes the person\'s own setlist lines on its songs after the PDF, and never another owner\'s', async () => {
    h.setlists = MIXED_SETLISTS;
    const order: string[] = [];
    h.store = { deleteCollection: vi.fn(async () => { order.push('pdf'); }) };
    h.removeCollectionLines.mockImplementation(async (id) => { order.push(`lines:${String(id)}`); });
    render(ui());
    await act(async () => { await pdf().onRemoveBook!(); });
    expect(order).toEqual(['pdf', 'lines:s1', 'lines:s3']);
    expect(h.removeCollectionLines.mock.calls).toEqual([['s1', 'abc', BOOK_ENTRIES], ['s3', 'abc', BOOK_ENTRIES]]);
  });

  it('a failed PDF remove touches no setlist line', async () => {
    h.setlists = MIXED_SETLISTS;
    h.store = { deleteCollection: vi.fn(async () => { throw new Error('boom'); }) };
    render(ui());
    await act(async () => { await pdf().onRemoveBook!(); });
    expect(h.removeCollectionLines).not.toHaveBeenCalled();
    expect(h.close).not.toHaveBeenCalled();
  });

  it('a failed line remove is still a done remove: the viewer closes, the notice shows, and the failure is logged', async () => {
    h.setlists = MIXED_SETLISTS;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.removeCollectionLines.mockImplementation(async () => { throw new Error('denied'); });
    render(ui());
    await act(async () => { await pdf().onRemoveBook!(); });
    expect(h.close).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Removed Standards Vol 1 and its 2 songs\./)).toBeTruthy();
    expect(screen.queryByText(/^Couldn't/)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('the import list\'s "Remove the older one" removes the PDF and leaves every setlist line', async () => {
    h.setlists = MIXED_SETLISTS;
    h.viewer = null;
    render(ui());
    openImportList();
    const list = h.importProps as { heldBooks: HeldBook[]; onRemoveBook: (book: HeldBook) => Promise<void> };
    expect(list.heldBooks).toEqual([{ id: 'abc', title: 'Standards Vol 1', songCount: 2, lineCount: 3, songTitleKeys: ['corcovado', 'wave'] }]);
    await act(async () => { await list.onRemoveBook(list.heldBooks[0]); });
    expect(h.store!.deleteCollection).toHaveBeenCalledWith('abc');
    expect(h.removeCollectionLines).not.toHaveBeenCalled();
  });

  it('hands the Upload dialog the shelf and the held PDFs, the ones the import list gets', () => {
    h.setlists = MIXED_SETLISTS;
    h.viewer = null;
    render(ui());
    act(() => { (h.topNavProps as { onUploadPdf: () => void }).onUploadPdf(); });
    const props = h.addChartProps as { shelf: unknown; heldBooks: HeldBook[] };
    expect(props.shelf).toBe(h.catalog);
    expect(props.heldBooks).toEqual([{ id: 'abc', title: 'Standards Vol 1', songCount: 2, lineCount: 3, songTitleKeys: ['corcovado', 'wave'] }]);
    act(() => { (h.addChartProps as { onPickedMany: (files: File[]) => void }).onPickedMany([new File(['%PDF'], 'x.pdf', { type: 'application/pdf' })]); });
    expect((h.importProps as { heldBooks: HeldBook[] }).heldBooks).toEqual(props.heldBooks);
  });

  it('a file titled like a held PDF, picked in Upload, lands in the import list with the way to remove the older one', async () => {
    h.viewer = null;
    h.realAddChart = true;
    h.readAndGuess.mockResolvedValue({ pages: 2, hasText: true, sha256: 'e'.repeat(64), guess: { title: { value: 'Standards Vol 1', source: 'properties' } } });
    render(ui());
    const dropped = new File(['%PDF'], 'Standards Vol 1 (new).pdf', { type: 'application/pdf' });
    act(() => { (h.topNavProps as { onUploadPdf: () => void }).onUploadPdf(); });
    // The dialog is open with no file; the person picks one (a drop is AddChartDialog.test's initialFile).
    const input = screen.getByLabelText('PDF file');
    Object.defineProperty(input, 'files', { value: [dropped], configurable: true });
    await act(async () => { fireEvent.change(input); });
    await waitFor(() => expect(h.importProps).not.toBeNull());
    const list = h.importProps as { files: File[]; heldBooks: HeldBook[]; onRemoveBook: (book: HeldBook) => Promise<void> };
    expect(list.files).toEqual([dropped]);
    expect(screen.queryByLabelText('PDF file')).toBeNull();
    expect(list.heldBooks.map((b) => b.title)).toEqual(['Standards Vol 1']);
    expect(list.onRemoveBook).toBeTypeOf('function');
    expect(h.store!.deleteCollection).not.toHaveBeenCalled();
  });

  it('a failed remove leaves the viewer open and says why', async () => {
    h.store = { deleteCollection: vi.fn(async () => { throw new Error('boom'); }) };
    render(ui());
    await act(async () => { await pdf().onRemoveBook!(); });
    expect(h.close).not.toHaveBeenCalled();
    expect(screen.getByText("Couldn't remove the PDF: try again.")).toBeTruthy();
    expect(screen.queryByText(/^Removed /)).toBeNull();
  });

  it('is not offered for a one-chart PDF', () => {
    h.catalog = [ONE_CHART];
    h.viewer = viewerOn({ songTitle: 'Solo', songID: 'drv:f1', collectionId: undefined, collectionEntryId: undefined });
    render(ui());
    expect(pdf().onRemoveBook).toBeUndefined();
    expect(pdf().removeBookConfirmText).toBeUndefined();
  });

  it('is not offered with no store', () => {
    h.store = null;
    render(ui());
    expect(pdf().onRemoveBook).toBeUndefined();
  });

  it('is not offered while following', () => {
    h.isFollowing = true;
    render(ui());
    expect(pdf().onRemoveBook).toBeUndefined();
  });

  it('is not offered for a viewer without uploaded', () => {
    h.viewer = viewerOn({ uploaded: undefined });
    render(ui());
    expect(pdf().onRemoveBook).toBeUndefined();
  });
});

describe('App: the kept setlist lines follow the new PDF the import list saved', () => {
  const NEW_SHA = 'b'.repeat(64);
  // The newer file: Wave on other pages, Corcovado gone, a song the older one never had.
  const NEW_ENTRIES = [{ id: 'e1', title: 'Triste', first: 1, last: 4 }, { id: 'e2', title: 'Wave', first: 5, last: 9 }];
  const saved = (sha256?: string): StoredCollection => ({
    id: 'new', title: 'Standards Vol 1', ...(sha256 ? { sha256 } : {}), pages: 9, contentsId: 'new-contents',
    entries: NEW_ENTRIES, nextEntry: 3, updatedAt: '2026-12-22T00:00:00Z', createdAt: '2026-12-22T00:00:00Z',
  });
  type Follow = (follow: { oldCollectionId: string; oldEntries: typeof BOOK_ENTRIES; saved: StoredCollection }) => void;
  const follow = () => (h.importProps as { onFollowBook: Follow }).onFollowBook;

  function openListWith(setlists: unknown[]) {
    h.setlists = setlists;
    h.viewer = null;
    render(ui());
    openImportList();
  }

  it('writes the person\'s own setlists that have a line to follow, and never another owner\'s', async () => {
    openListWith(MIXED_SETLISTS);
    await act(async () => { follow()({ oldCollectionId: 'abc', oldEntries: BOOK_ENTRIES, saved: saved(NEW_SHA) }); });
    expect(h.followCollectionLines.mock.calls).toEqual([
      ['s1', 'abc', BOOK_ENTRIES, 'new', NEW_ENTRIES, NEW_SHA],
      ['s3', 'abc', BOOK_ENTRIES, 'new', NEW_ENTRIES, NEW_SHA],
    ]);
    // What that write does to the person's setlist: the Wave line opens the new PDF's Wave; Corcovado has no song to follow.
    const [, ...args] = h.followCollectionLines.mock.calls[0] as [string, string, typeof BOOK_ENTRIES, string, typeof NEW_ENTRIES, string];
    const mine = MIXED_SETLISTS[0].items as SetlistItem[];
    expect(followBookLines(...args)(mine)).toEqual([
      { ...mine[0], songID: 'drv:new#p5-9.e2', pdfPages: '5-9', songTitle: 'Wave', pdfSha256: NEW_SHA },
      mine[1],
      mine[2],
    ]);
    expect(h.removeCollectionLines).not.toHaveBeenCalled();
  });

  it('passes no hash for a new PDF that has none', async () => {
    openListWith(MIXED_SETLISTS);
    await act(async () => { follow()({ oldCollectionId: 'abc', oldEntries: BOOK_ENTRIES, saved: saved() }); });
    expect(h.followCollectionLines.mock.calls[0]).toEqual(['s1', 'abc', BOOK_ENTRIES, 'new', NEW_ENTRIES, undefined]);
  });

  it('writes nothing when no line of the person\'s has a song to follow', async () => {
    openListWith([MIXED_SETLISTS[1], MIXED_SETLISTS[3]]);
    await act(async () => { follow()({ oldCollectionId: 'abc', oldEntries: BOOK_ENTRIES, saved: saved(NEW_SHA) }); });
    expect(h.followCollectionLines).not.toHaveBeenCalled();
  });

  it('a failed write shows nothing and is logged', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.followCollectionLines.mockImplementation(async () => { throw new Error('denied'); });
    openListWith(MIXED_SETLISTS);
    await act(async () => { follow()({ oldCollectionId: 'abc', oldEntries: BOOK_ENTRIES, saved: saved(NEW_SHA) }); });
    expect(warn).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/^Couldn't/)).toBeNull();
  });
});
