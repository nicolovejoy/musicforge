// @vitest-environment happy-dom
// The viewer's Versions row at its mount site (chart import Phase 3, Task 8).
// App hands each viewer `onShowVersions` only when the open chart's song has two
// or more versions on the shelf, and not inside a setlist or while following
// (Decision 8); the chooser it mounts covers the viewer, and a version picked
// there goes to switchVersion. Mocks after App.chordsView.test.tsx.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TERMS_VERSION } from '@/utils/consentGateLogic';
import type { SongSummary } from '@/types/catalog';
import type { SongGroup } from '@/utils/songVersionsLogic';
import copy from '@/content/songVersions.json';

const h = vi.hoisted(() => ({
  profile: null as Record<string, unknown> | null,
  catalog: [] as unknown[],
  viewer: null as unknown,
  navigation: null as unknown,
  isFollowing: false,
  pdfProps: null as Record<string, unknown> | null,
  barstockProps: null as Record<string, unknown> | null,
  dialogProps: null as Record<string, unknown> | null,
  switchVersion: vi.fn(),
  swapping: false,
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
  useStorage: () => ({ store: null, mutate: vi.fn(), status: 'connected', reconnectNeeded: false, error: null, connect: vi.fn() }),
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
    viewer: h.viewer, navigation: h.navigation, setlistNotice: null, isLoadingFromRoute: false,
    openFromCatalog: vi.fn(), openFromHistory: vi.fn(), openBrowseSong: vi.fn(), close: vi.fn(),
    openPdfUrl: vi.fn(), switchToDerivedChart: vi.fn(), switchToSheet: vi.fn(), switchVersion: h.switchVersion, swapping: h.swapping,
  }),
}));
vi.mock('./hooks/useViewerDelete', () => ({ useViewerDelete: () => ({}) }));
vi.mock('./hooks/useGlobalShortcuts', () => ({ useGlobalShortcuts: () => {} }));
vi.mock('./components/SpinOverlay', () => ({ SpinOverlay: () => null }));
vi.mock('./hooks/useAnyDialogOpen', () => ({ useAnyDialogOpen: () => false }));

// The two viewers and the chooser record what App hands them and draw nothing.
vi.mock('./components/PDFViewer', () => ({
  PDFViewer: (props: Record<string, unknown>) => { h.pdfProps = props; return null; },
}));
vi.mock('./components/BarstockViewer', () => ({
  BarstockViewer: (props: Record<string, unknown>) => { h.barstockProps = props; return null; },
}));
vi.mock('./components/SongVersionsDialog', () => ({
  SongVersionsDialog: (props: Record<string, unknown>) => { h.dialogProps = props; return <div data-testid="versions-dialog" />; },
}));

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

const hostedWave = {
  title: 'Wave', song_id: 'wave-hosted', format: 'standard', default_key: 'd', chart_id: 'neonscribe/wave',
} as SongSummary;
const pdfWave = {
  title: 'Wave', song_id: 'drv:b', format: 'pdf-upload', pdf_file_id: 'b', default_key: 'd', chart_sha256: 'sha-b',
} as SongSummary;
const blueBossa = { title: 'Blue Bossa', song_id: 'bb', format: 'standard', default_key: 'c' } as SongSummary;

const rendition = { title: 'Wave', concertKey: 'd', octaveOffset: 0 };
const pdfViewer = {
  kind: 'pdf',
  pdfUrl: 'blob:x',
  metadata: { songTitle: 'Wave', songID: 'wave-hosted', key: 'd', defaultKey: 'd', clef: 'treble', cached: true, generationTimeMs: 0 },
  rendition,
};
const barstockViewer = (extra: Record<string, unknown> = {}) => ({
  kind: 'barstock', chartContent: 'Title: Wave', songTitle: 'Wave', songID: 'wave-hosted', defaultKey: 'D', viewKey: 'D',
  tempoBpm: null, tempoStyle: null, tempoSource: null, timeSignature: null, composer: null, ownerId: null, rendition,
  ...extra,
});

// The navigation useSongViewer hands a viewer, in its real shapes: a Browse or
// direct-link open gets a catalog-mode one (no setlist id), a setlist open one
// with the setlist's id (see useSongViewer.versions.test.tsx).
const browseNavigation = { currentIndex: 1, totalSongs: 2, onPrevSong: vi.fn(), onNextSong: vi.fn() };
const setlistNavigation = {
  setlistId: 'sl-1', itemId: 'i-1', currentIndex: 0, totalSongs: 2, bookBound: false, canWriteItem: true,
  onPrevSong: vi.fn(), onNextSong: vi.fn(),
};

const ui = () => <MemoryRouter initialEntries={['/']}><App /></MemoryRouter>;
const pdf = () => h.pdfProps as { onShowVersions?: () => void; covered?: boolean; isTransitioning?: boolean; transitionLabel?: string };
const barstock = () => h.barstockProps as { onShowVersions?: () => void; covered?: boolean; isTransitioning?: boolean; transitionLabel?: string };
const dialog = () => h.dialogProps as { group: SongGroup; openSongId: string | null; onOpen: (v: SongSummary) => void; onClose: () => void };

beforeEach(() => {
  h.profile = { instrument: 'piano', displayName: 'Nico', createdAt: new Date(0), updatedAt: new Date(0), acceptedTermsVersion: TERMS_VERSION };
  h.catalog = [hostedWave, blueBossa, pdfWave];
  h.viewer = pdfViewer;
  h.navigation = browseNavigation;
  h.isFollowing = false;
  h.pdfProps = null;
  h.barstockProps = null;
  h.dialogProps = null;
  h.switchVersion.mockReset();
  h.switchVersion.mockResolvedValue(true);
  h.swapping = false;
  localStorage.clear();
  consoleError = vi.spyOn(console, 'error');
});

// A render error App logs must fail the case, not pass unseen. A case that
// expects a logged error asserts on it and clears the spy.
let consoleError: ReturnType<typeof vi.spyOn>;
afterEach(() => {
  // Restore first, so a case that logs cannot leave a stale spy for the next one.
  const logged = consoleError.mock.calls.length;
  vi.restoreAllMocks();
  expect(logged).toBe(0);
});

describe('App: Versions in the viewer\'s menu', () => {
  it('opens the chooser on the open chart\'s song, covering the viewer, and swaps to the version picked', async () => {
    render(ui());
    expect(pdf().onShowVersions).toBeTypeOf('function');
    expect(pdf().covered).toBe(false);
    expect(screen.queryByTestId('versions-dialog')).toBeNull();

    act(() => { pdf().onShowVersions!(); });
    expect(screen.getByTestId('versions-dialog')).toBeTruthy();
    expect(dialog().group.versions).toEqual([hostedWave, pdfWave]);
    expect(dialog().openSongId).toBe('wave-hosted');
    expect(pdf().covered).toBe(true);

    await act(async () => { dialog().onOpen(pdfWave); });
    expect(screen.queryByTestId('versions-dialog')).toBeNull();
    expect(h.switchVersion).toHaveBeenCalledTimes(1);
    expect(h.switchVersion).toHaveBeenCalledWith(pdfWave);
    expect(pdf().covered).toBe(false);
  });

  it('Close takes the chooser down and opens nothing', () => {
    render(ui());
    act(() => { pdf().onShowVersions!(); });
    act(() => { dialog().onClose(); });
    expect(screen.queryByTestId('versions-dialog')).toBeNull();
    expect(h.switchVersion).not.toHaveBeenCalled();
  });

  it('a chart that closes takes the chooser with it', () => {
    const view = render(ui());
    act(() => { pdf().onShowVersions!(); });
    h.viewer = null;
    view.rerender(ui());
    expect(screen.queryByTestId('versions-dialog')).toBeNull();
  });

  it('offers no Versions when the song has one version here', () => {
    h.catalog = [hostedWave, blueBossa];
    render(ui());
    expect(pdf().onShowVersions).toBeUndefined();
  });

  it('offers Versions on a chart opened from Browse or a link, which has a catalog-mode navigation', () => {
    h.navigation = browseNavigation;
    const view = render(ui());
    expect(pdf().onShowVersions).toBeTypeOf('function');
    h.navigation = null;
    view.rerender(ui());
    expect(pdf().onShowVersions).toBeTypeOf('function');
  });

  it('offers no Versions on a chart opened from a setlist', () => {
    h.navigation = setlistNavigation;
    render(ui());
    expect(pdf().onShowVersions).toBeUndefined();
  });

  // The hook owns `swapping` (useSongViewer.versions.test.tsx proves when it ends); App shows it.
  it('a pick hands the version to switchVersion and nothing else', async () => {
    render(ui());
    act(() => { pdf().onShowVersions!(); });
    await act(async () => { dialog().onOpen(pdfWave); });
    expect(h.switchVersion).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('versions-dialog')).toBeNull();
  });

  it('while a swap is in flight the PDF viewer shows the transition, keeps Close live, and offers no second pick', () => {
    const view = render(ui());
    h.swapping = true;
    view.rerender(ui());
    expect(pdf().isTransitioning).toBe(true);
    expect(pdf().transitionLabel).toBe(copy.opening);
    expect(pdf().covered).toBe(false);
    expect(pdf().onShowVersions).toBeUndefined();

    h.swapping = false;
    view.rerender(ui());
    expect(pdf().isTransitioning).toBe(false);
    expect(pdf().transitionLabel).toBeUndefined();
    expect(pdf().onShowVersions).toBeTypeOf('function');
  });

  it('a swap that rejects is logged', async () => {
    consoleError.mockImplementation(() => {});
    h.switchVersion.mockRejectedValue(new Error('render failed'));
    render(ui());
    act(() => { pdf().onShowVersions!(); });
    await act(async () => { dialog().onOpen(pdfWave); });
    expect(consoleError).toHaveBeenCalledTimes(1);
    consoleError.mockClear();
  });

  it('while a swap is in flight the BarStock viewer shows the transition, keeps Close live, and offers no second pick', () => {
    h.viewer = barstockViewer();
    const view = render(ui());
    h.swapping = true;
    view.rerender(ui());
    expect(barstock().isTransitioning).toBe(true);
    expect(barstock().transitionLabel).toBe(copy.opening);
    expect(barstock().covered).toBe(false);
    expect(barstock().onShowVersions).toBeUndefined();
    h.swapping = false;
    view.rerender(ui());
    expect(barstock().isTransitioning).toBe(false);
    expect(barstock().onShowVersions).toBeTypeOf('function');
  });

  it('a chart that leaves the shelf while the chooser is up takes the chooser with it, and the viewer is live again', () => {
    const view = render(ui());
    act(() => { pdf().onShowVersions!(); });
    expect(pdf().covered).toBe(true);
    h.catalog = [blueBossa];
    view.rerender(ui());
    expect(screen.queryByTestId('versions-dialog')).toBeNull();
    expect(pdf().covered).toBe(false);
    // The row coming back does not bring the chooser back by itself.
    h.catalog = [hostedWave, blueBossa, pdfWave];
    view.rerender(ui());
    expect(screen.queryByTestId('versions-dialog')).toBeNull();
    expect(pdf().covered).toBe(false);
  });

  it('offers no Versions while following a Groove Sync session', () => {
    h.isFollowing = true;
    render(ui());
    expect(pdf().onShowVersions).toBeUndefined();
  });

  it('the BarStock viewer gets Versions too, but not on the chords view', () => {
    h.viewer = barstockViewer();
    const view = render(ui());
    expect(barstock().onShowVersions).toBeTypeOf('function');
    act(() => { barstock().onShowVersions!(); });
    expect(barstock().covered).toBe(true);

    h.viewer = barstockViewer({ derived: true });
    view.rerender(ui());
    expect(barstock().onShowVersions).toBeUndefined();
  });
});
