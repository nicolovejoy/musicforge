// @vitest-environment happy-dom
// Spin onto an uploaded PDF reads through the viewer's one reader (Decision 9):
// with Drive unreachable and a copy kept on the device, the PDF still opens.
// The harness is App.viewerNotice.test.tsx's, with the real useSongViewer.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TERMS_VERSION } from '@/utils/consentGateLogic';
import { InMemoryScoreMirror } from '@/storage/scoreMirror';
import { DriveError } from '@/storage/driveTypes';
import type { SongViewerDeps } from './hooks/useSongViewer';
import type { SongSummary } from '@/types/catalog';

const h = vi.hoisted(() => ({
  profile: null as Record<string, unknown> | null,
  catalog: [] as unknown[],
  store: null as unknown,
  mirror: null as unknown,
  onSpin: (() => {}) as () => void,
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
vi.mock('./contexts/MirrorContext', () => ({ useScoreMirror: () => h.mirror }));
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
// The real hook, so Spin reads through its one reader; only openPdfUrl is
// watched.
vi.mock('./hooks/useSongViewer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./hooks/useSongViewer')>();
  return {
    ...actual,
    useSongViewer: (deps: SongViewerDeps) => ({ ...actual.useSongViewer(deps), openPdfUrl: h.openPdfUrl }),
  };
});
vi.mock('./hooks/useViewerDelete', () => ({ useViewerDelete: () => ({}) }));
vi.mock('./hooks/useGlobalShortcuts', () => ({
  useGlobalShortcuts: (handlers: { onSpin: () => void }) => { h.onSpin = handlers.onSpin; },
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

const V = 'v'.repeat(64);
const uploaded = {
  title: 'Blue Bossa', default_key: 'c', format: 'pdf-upload', pdf_file_id: 'f1', song_id: 'drv:f1', chart_sha256: V,
} as unknown as SongSummary;

async function spinWith(store: unknown, mirror: InMemoryScoreMirror | null) {
  h.store = store;
  h.mirror = mirror;
  render(<MemoryRouter initialEntries={['/']}><App /></MemoryRouter>);
  act(() => { h.onSpin(); });
}

beforeEach(() => {
  h.profile = { instrument: 'piano', displayName: 'Nico', createdAt: new Date(0), updatedAt: new Date(0), acceptedTermsVersion: TERMS_VERSION };
  h.catalog = [uploaded];
  h.openPdfUrl.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('URL', Object.assign(Object.create(URL), { createObjectURL: vi.fn(() => 'blob:kept'), revokeObjectURL: vi.fn() }));
  localStorage.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('App: Spin onto an uploaded PDF (Decision 9)', () => {
  it('opens from the kept copy when Drive cannot be reached', async () => {
    const mirror = new InMemoryScoreMirror();
    await mirror.putPdf({ fileId: 'f1', version: V, blob: new Blob(['%PDF kept']), lastUsedAt: 1 });
    const getPdfBlob = vi.fn(async () => { throw new DriveError('network', 'offline'); });
    await spinWith({ getPdfBlob }, mirror);
    await waitFor(() => expect(h.openPdfUrl).toHaveBeenCalledTimes(1), { timeout: 4000 });
    expect(getPdfBlob).toHaveBeenCalledWith('f1');
    expect(h.openPdfUrl).toHaveBeenCalledWith(
      'blob:kept', expect.objectContaining({ uploaded: true, songTitle: 'Blue Bossa' }), undefined,
      expect.objectContaining({ from: 'spin' }),
    );
  });

  it('opens from the kept copy with storage disconnected', async () => {
    const mirror = new InMemoryScoreMirror();
    await mirror.putPdf({ fileId: 'f1', version: V, blob: new Blob(['%PDF kept']), lastUsedAt: 1 });
    await spinWith(null, mirror);
    await waitFor(() => expect(h.openPdfUrl).toHaveBeenCalledTimes(1), { timeout: 4000 });
  });

  it('with neither storage nor a mirror, exits early with today\'s console line and opens nothing', async () => {
    await spinWith(null, null);
    await waitFor(() => expect(console.error).toHaveBeenCalledWith('Spin picked an uploaded chart but storage is not connected'), { timeout: 4000 });
    expect(h.openPdfUrl).not.toHaveBeenCalled();
  });
});
