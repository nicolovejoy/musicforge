// @vitest-environment happy-dom
// Edit songs in this PDF at its mount site (chart import's contents editor). App hands PDFViewer `onEditSongs` only for
// an open uploaded PDF on a connected store, not while following, whose shelf row can be edited (a one-chart PDF, or a
// song of a PDF with many songs that has its entry id); the dialog (a stub here) gets the viewer's own blob URL and the
// row; its onSaved closes the viewer and says where the songs went. The viewer is mocked; everything else App leans on
// is mocked after App.editPdfDetails.test.tsx.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TERMS_VERSION } from '@/utils/consentGateLogic';
import type { SongSummary } from '@/types/catalog';

const h = vi.hoisted(() => ({
  profile: null as Record<string, unknown> | null,
  catalog: [] as unknown[],
  store: null as { updatePdfDetails: ReturnType<typeof vi.fn> } | null,
  mutate: vi.fn(async (fn: (s: unknown) => Promise<unknown>) => fn(h.store)),
  isFollowing: false,
  viewer: null as unknown,
  pdfProps: null as Record<string, unknown> | null,
  close: vi.fn(),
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
vi.mock('./contexts/SetlistContext', () => ({ useSetlists: () => ({ setlists: [], loading: false }) }));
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

// The dialog, as App sees it: what it was given, and buttons for its two exits.
vi.mock('./components/EditSongsDialog', () => ({
  EditSongsDialog: (props: { chart: { title: string }; pdfUrl: string; onClose: () => void; onSaved: () => void }) => (
    <div role="dialog" aria-label="Edit songs stub">
      <p>{`chart: ${props.chart.title}`}</p>
      <p>{`pdf url: ${props.pdfUrl}`}</p>
      <button type="button" onClick={props.onClose}>Stub close</button>
      <button type="button" onClick={props.onSaved}>Stub saved</button>
    </div>
  ),
}));

import App from './App';

const ROW = {
  title: 'Wave', default_key: 'f', format: 'pdf-upload', song_id: 'drv:f1', pdf_file_id: 'f1', chart_id: 'nico/wave',
} as SongSummary;
const ENTRY_ROW = {
  title: 'Wave', default_key: 'f', format: 'pdf-upload', song_id: 'drv:abc#p7-12.e2', pdf_file_id: 'abc',
  pdf_pages: { first: 7, last: 12 }, collection_id: 'abc', collection_title: 'Standards Vol 1', collection_entry_id: 'e2',
} as SongSummary;

const uploadedViewer = (metadata: Record<string, unknown> = {}) => ({
  kind: 'pdf',
  pdfUrl: 'blob:wave',
  metadata: { songTitle: 'Wave', songID: 'drv:f1', key: 'f', defaultKey: 'f', clef: 'treble', cached: true, generationTimeMs: 0, uploaded: true, ...metadata },
  rendition: { title: 'Wave', concertKey: 'f', octaveOffset: 0 },
});

const ui = () => <MemoryRouter initialEntries={['/']}><App /></MemoryRouter>;
const pdf = () => h.pdfProps as { onEditSongs?: () => void; covered?: boolean };

beforeEach(() => {
  h.profile = { instrument: 'piano', displayName: 'Nico', createdAt: new Date(0), updatedAt: new Date(0), acceptedTermsVersion: TERMS_VERSION };
  h.catalog = [ROW];
  h.store = { updatePdfDetails: vi.fn() };
  h.mutate.mockClear();
  h.isFollowing = false;
  h.viewer = uploadedViewer();
  h.pdfProps = null;
  h.close.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('App: Edit songs in this PDF', () => {
  it('hands the viewer the row, opens the dialog on the viewer\'s own blob URL over a covered viewer, and Cancel leaves the viewer open', () => {
    render(ui());
    expect(pdf().onEditSongs).toBeTypeOf('function');
    expect(pdf().covered).toBe(false);

    act(() => { pdf().onEditSongs!(); });
    expect(screen.getByText('chart: Wave')).toBeTruthy();
    expect(screen.getByText('pdf url: blob:wave')).toBeTruthy();
    expect(pdf().covered).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Stub close' }));
    expect(screen.queryByRole('dialog', { name: 'Edit songs stub' })).toBeNull();
    expect(pdf().covered).toBe(false);
    expect(h.close).not.toHaveBeenCalled();
  });

  it('after a save the viewer closes and the toast says where the songs are', () => {
    render(ui());
    act(() => { pdf().onEditSongs!(); });
    fireEvent.click(screen.getByRole('button', { name: 'Stub saved' }));
    expect(screen.queryByRole('dialog', { name: 'Edit songs stub' })).toBeNull();
    expect(h.close).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Songs saved. Find them in Browse.')).toBeTruthy();
  });

  it('is offered for a song of a PDF with many songs, on its row', () => {
    h.catalog = [ENTRY_ROW];
    h.viewer = uploadedViewer({ songID: 'drv:abc#p7-12.e2' });
    render(ui());
    act(() => { pdf().onEditSongs!(); });
    expect(screen.getByText('chart: Wave')).toBeTruthy();
  });

  it('is not offered for a song of a PDF with many songs whose row has no entry id', () => {
    h.catalog = [{ ...ENTRY_ROW, collection_entry_id: undefined } as SongSummary];
    h.viewer = uploadedViewer({ songID: 'drv:abc#p7-12.e2' });
    render(ui());
    expect(pdf().onEditSongs).toBeUndefined();
  });

  it('is not offered with no store', () => {
    h.store = null;
    render(ui());
    expect(pdf().onEditSongs).toBeUndefined();
  });

  it('is not offered while following', () => {
    h.isFollowing = true;
    render(ui());
    expect(pdf().onEditSongs).toBeUndefined();
  });

  it('is not offered for a viewer without uploaded', () => {
    h.viewer = uploadedViewer({ uploaded: undefined });
    render(ui());
    expect(pdf().onEditSongs).toBeUndefined();
  });
});
