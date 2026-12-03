// @vitest-environment happy-dom
// Edit details at its mount site (chart import Phase 1, Task 5). App hands
// PDFViewer the Edit details row only for an open uploaded PDF it can write
// (a store, not following), covers the viewer while the dialog is up, and
// moves the open viewer to the saved title and key through applyPdfDetails.
// The viewer is mocked; the dialog is real; everything else App leans on is
// mocked after App.chordsView.test.tsx.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, waitFor, screen, fireEvent } from '@testing-library/react';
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
  applyPdfDetails: vi.fn(),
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
    songChangeBanner: null, dismissSongChangeBanner: vi.fn(), sessionEndNotice: null,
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
