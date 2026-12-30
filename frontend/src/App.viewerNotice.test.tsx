// @vitest-environment happy-dom
// Ruling 6 of the 2026-11-21 cloud brief, at App: off the render switch the
// server answers 403 for a person's own LilyPond file. App shows that as the
// neutral notice toast, never the danger toast and never the server's text.
// Two wirings are pinned here: the one App hands useSongViewer (`onOpenNotice`
// beside `onOpenError`) and Spin's own catch. Everything else App leans on is
// mocked, after App.consentGate.test.tsx.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TERMS_VERSION } from '@/utils/consentGateLogic';
import { OWN_LILYPOND_NOT_AVAILABLE_YET } from '@/services/renderChartCopy';
import type { SongViewerDeps } from './hooks/useSongViewer';
import type { SongSummary } from '@/types/catalog';

const SERVER_TEXT = 'LilyPond rendering is not enabled for this account yet.';

const h = vi.hoisted(() => ({
  profile: null as Record<string, unknown> | null,
  catalog: [] as unknown[],
  store: null as unknown,
  viewerDeps: null as unknown,
  onSpin: (() => {}) as () => void,
  renderChart: vi.fn(),
  openPdfUrl: vi.fn(),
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
  }),
}));

vi.mock('./contexts/StorageContext', () => ({
  useStorage: () => ({ store: h.store, mutate: vi.fn(), status: 'connected', reconnectNeeded: false, error: null, connect: vi.fn() }),
}));
vi.mock('./hooks/useDriveOAuthResult', () => ({ useDriveOAuthResult: () => ({ error: null, dismiss: vi.fn() }) }));
vi.mock('./contexts/GrooveSyncContext', () => ({
  useGrooveSync: () => ({
    isFollowing: false, activeSessions: [], startFollowing: vi.fn(), leadingGroupId: null,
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
  useSongViewer: (deps: SongViewerDeps) => {
    h.viewerDeps = deps;
    return {
      viewer: null, setlistNotice: null, isLoadingFromRoute: false,
      openFromCatalog: vi.fn(), openFromHistory: vi.fn(), openBrowseSong: vi.fn(), close: vi.fn(),
      openPdfUrl: h.openPdfUrl,
    };
  },
}));
vi.mock('./hooks/useViewerDelete', () => ({ useViewerDelete: () => ({}) }));
vi.mock('./hooks/useGlobalShortcuts', () => ({
  useGlobalShortcuts: (handlers: { onSpin: () => void }) => { h.onSpin = handlers.onSpin; },
}));
vi.mock('./services/renderChart', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./services/renderChart')>()),
  renderChart: (...args: unknown[]) => h.renderChart(...args),
}));
vi.mock('./components/SpinOverlay', () => ({ SpinOverlay: () => null }));
vi.mock('./hooks/useAnyDialogOpen', () => ({ useAnyDialogOpen: () => false }));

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

const driveLily = {
  title: 'Body and Soul', default_key: 'c', format: 'lilypond', ly_file_id: 'ly1', song_id: 'drv:ly1',
} as SongSummary;

/** What api.renderLilypond throws on a non-2xx answer (RenderLilypondHttpError). */
function renderRouteError(message: string, status: number): Error {
  return Object.assign(new Error(message), { name: 'RenderLilypondHttpError', status });
}

const deps = () => h.viewerDeps as SongViewerDeps;
const toastOf = (text: string) => screen.getByText(text).closest('[role="status"]') as HTMLElement;
const isDanger = (el: HTMLElement) => el.className.includes('bg-danger-strong');

beforeEach(() => {
  h.profile = { instrument: 'piano', displayName: 'Nico', createdAt: new Date(0), updatedAt: new Date(0), acceptedTermsVersion: TERMS_VERSION };
  h.catalog = [driveLily];
  h.store = { getChartText: vi.fn(async () => '\\version "2.24.0"\nrefrainKey = ef\nmelody = { c4 }\n') };
  h.viewerDeps = null;
  h.renderChart.mockReset();
  h.openPdfUrl.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  localStorage.clear();
  render(<MemoryRouter initialEntries={['/']}><App /></MemoryRouter>);
});

describe("App: a person's own LilyPond chart the server does not draw yet", () => {
  it('hands useSongViewer a notice surface that shows the neutral toast, beside the danger one', () => {
    expect(deps().onOpenNotice).toBeTypeOf('function');
    act(() => { deps().onOpenNotice!(OWN_LILYPOND_NOT_AVAILABLE_YET); });
    expect(isDanger(toastOf(OWN_LILYPOND_NOT_AVAILABLE_YET))).toBe(false);

    act(() => { deps().onOpenError!('LilyPond compilation failed'); });
    expect(isDanger(toastOf('LilyPond compilation failed'))).toBe(true);
  });

  it('Spin onto a Drive LilyPond chart refused with 403 shows the neutral notice, not the danger toast', async () => {
    h.renderChart.mockRejectedValue(renderRouteError(SERVER_TEXT, 403));
    act(() => { h.onSpin(); });
    await waitFor(() => expect(screen.getByText(OWN_LILYPOND_NOT_AVAILABLE_YET)).toBeTruthy(), { timeout: 4000 });
    expect(h.renderChart).toHaveBeenCalledTimes(1);
    expect(isDanger(toastOf(OWN_LILYPOND_NOT_AVAILABLE_YET))).toBe(false);
    expect(screen.queryByText(SERVER_TEXT)).toBeNull();
    expect(h.openPdfUrl).not.toHaveBeenCalled();
  });

  it('Spin onto a Drive LilyPond chart that fails to compile (422) keeps the danger toast', async () => {
    h.renderChart.mockRejectedValue(renderRouteError('LilyPond compilation failed', 422));
    act(() => { h.onSpin(); });
    await waitFor(() => expect(screen.getByText('LilyPond compilation failed')).toBeTruthy(), { timeout: 4000 });
    expect(isDanger(toastOf('LilyPond compilation failed'))).toBe(true);
    expect(screen.queryByText(OWN_LILYPOND_NOT_AVAILABLE_YET)).toBeNull();
  });
});
