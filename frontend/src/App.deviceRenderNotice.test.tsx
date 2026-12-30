// @vitest-environment happy-dom
// Device library, Phase 3: the one-time notice "Charts now draw on your
// device", at its one mount site, and the device library's fetch waiting for
// the consent gate. Everything else App leans on is mocked, after
// App.consentGate.test.tsx.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TERMS_VERSION } from '@/utils/consentGateLogic';
import { __resetDialogStack, pushDialog } from '@/utils/dialogStack';

const h = vi.hoisted(() => ({
  profile: null as Record<string, unknown> | null,
  uid: 'u1',
  switchOn: true,
  switchesConfirmed: true,
  libraryOn: true,
  viewer: null as unknown,
  loadingFromRoute: false,
  following: false,
  profileLoading: false,
  setSeen: (() => Promise.resolve()) as () => Promise<void>,
  setSeenCalls: vi.fn(),
  libraryEnabled: [] as boolean[],
  followerProps: null as Record<string, unknown> | null,
}));

vi.mock('@/firebase', () => ({ auth: {}, db: {} }));

vi.mock('./contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { uid: h.uid, displayName: 'Nico', email: 'n@example.com' },
    loading: false,
    signOut: vi.fn(() => Promise.resolve()),
  }),
}));

vi.mock('./contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    profile: h.profileLoading ? null : h.profile,
    loading: h.profileLoading,
    updateProfile: vi.fn(),
    getPreferredKey: (_ref: unknown, k: string) => k,
    setPreferredKey: vi.fn(),
    createProfile: vi.fn(),
    recordConsent: () => Promise.resolve(),
    setDeviceRenderNoticeSeen: () => {
      h.setSeenCalls();
      return h.setSeen();
    },
  }),
}));

vi.mock('./contexts/StorageContext', () => ({
  useStorage: () => ({ store: null, mutate: vi.fn(), status: 'idle', reconnectNeeded: false, error: null, connect: vi.fn() }),
}));
vi.mock('./hooks/useDriveOAuthResult', () => ({ useDriveOAuthResult: () => ({ error: null, dismiss: vi.fn() }) }));
vi.mock('./contexts/GrooveSyncContext', () => ({
  useGrooveSync: () => ({
    isFollowing: h.following, activeSessions: [], startFollowing: vi.fn(), leadingGroupId: null,
    showFollowerView: h.following, returnToFollowerView: vi.fn(), followingSession: null,
    songChangeBanner: null, dismissSongChangeBanner: vi.fn(), setSessionRowsOpen: vi.fn(), sessionEndNotice: null,
  }),
}));
vi.mock('./hooks/useHistory', () => ({
  useHistory: () => ({ history: [], addEntry: vi.fn(), clearHistory: vi.fn() }),
}));
vi.mock('./hooks/useIncludeFill', () => ({ useReleaseSeed: () => ({}), useIncludeStamp: () => {} }));
vi.mock('./hooks/useCatalog', () => ({
  useCatalog: () => ({
    catalog: [], hostedRows: [], availableLetters: [], providers: {}, status: 'live', retry: vi.fn(),
    retrying: false, driveListError: null, retryDrive: vi.fn(), driveListed: false, mirrorSyncs: {},
  }),
}));
vi.mock('./hooks/useDeviceLibrary', () => ({
  useDeviceLibrary: (input: { enabled: boolean }) => {
    h.libraryEnabled.push(input.enabled);
    return { lastFetch: null };
  },
}));
vi.mock('./contexts/RenderSwitchContext', () => ({
  useRenderSwitch: () => h.switchOn,
  useRenderSwitchKnown: () => true,
  useSwitchesConfirmed: () => h.switchesConfirmed,
  useDeviceLibrarySwitch: () => h.libraryOn,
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
    viewer: h.viewer, setlistNotice: null, isLoadingFromRoute: h.loadingFromRoute,
    openFromCatalog: vi.fn(), openFromHistory: vi.fn(), openBrowseSong: vi.fn(), close: vi.fn(),
  }),
}));
vi.mock('./hooks/useViewerDelete', () => ({ useViewerDelete: () => ({}) }));
vi.mock('./hooks/useGlobalShortcuts', () => ({ useGlobalShortcuts: () => {} }));
vi.mock('./hooks/useAnyDialogOpen', () => ({ useAnyDialogOpen: () => false }));
// `./hooks/useOtherDialogOpen` is NOT mocked: the notice reads the real modal stack.

// Chrome and pages the cases look for, as stubs.
vi.mock('./components/TopNav', () => ({ TopNav: () => <nav data-testid="topnav">TopNav</nav> }));
vi.mock('./components/HomePage', () => ({
  HomePage: ({ onShowWhatsNew }: { onShowWhatsNew: () => void }) => (
    <div data-testid="home-page">
      <button onClick={onShowWhatsNew}>open updated charts</button>
    </div>
  ),
}));
// Stubs that are NOT on the modal stack, so each case proves its own term of
// the held-back rule and not the stack's.
vi.mock('./components/WhatsNewModal', () => ({
  WhatsNewModal: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="whats-new">
      <button onClick={onClose}>close updated charts</button>
    </div>
  ),
}));
vi.mock('./components/GrooveSyncFollower', () => ({
  GrooveSyncFollower: (props: Record<string, unknown>) => {
    h.followerProps = props;
    return <div data-testid="follower-view" />;
  },
}));
vi.mock('./components/settings/SettingsPage', () => ({ SettingsPage: () => <div data-testid="settings-page" /> }));
vi.mock('./components/PDFViewer',() => ({ PDFViewer: () => <div data-testid="pdf-viewer" /> }));
vi.mock('./components/FeedbackModal', () => ({
  FeedbackModal: () => <div role="dialog" aria-label="Feedback stub" />,
}));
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

const NOTICE = 'Charts now draw on your device';
const GATE_TITLE = 'Before you play';
const STAMP = '2026-11-21T18:00:00.000Z';
const PDF_VIEWER = { kind: 'pdf', pdfUrl: 'blob:chart', metadata: { title: 'All of Me' }, rendition: {} };

function tree(path: string) {
  return (
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>
  );
}

function renderAt(path: string) {
  return render(tree(path));
}

/** A profile past the consent gate; `extra` adds or removes fields. */
function profileWith(extra: Record<string, unknown>) {
  return {
    instrument: 'piano', displayName: 'Nico', createdAt: new Date(0), updatedAt: new Date(0),
    acceptedTermsVersion: TERMS_VERSION, ...extra,
  };
}

const notice = () => screen.queryByRole('dialog', { name: NOTICE });

beforeEach(() => {
  h.profile = profileWith({});
  h.uid = 'u1';
  h.switchOn = true;
  h.switchesConfirmed = true;
  h.libraryOn = true;
  h.viewer = null;
  h.loadingFromRoute = false;
  h.following = false;
  h.profileLoading = false;
  __resetDialogStack();
  h.setSeen = () => Promise.resolve();
  h.setSeenCalls.mockClear();
  h.libraryEnabled.length = 0;
  h.followerProps = null;
  localStorage.clear();
});

describe('App: the device-render notice', () => {
  it('shows on / to an account on the switch with no seen stamp', () => {
    renderAt('/');
    expect(notice()).toBeTruthy();
    expect(screen.getByTestId('topnav')).toBeTruthy();
  });

  it('"Got it" removes it at once and writes the stamp once', () => {
    h.setSeen = () => new Promise<void>(() => {}); // never settles
    renderAt('/');
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(notice()).toBeNull();
    expect(h.setSeenCalls).toHaveBeenCalledTimes(1);
  });

  it('stays closed when the write is rejected', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      h.setSeen = () => Promise.reject(new Error('permission-denied'));
      const view = renderAt('/');
      fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
      await waitFor(() => expect(err).toHaveBeenCalled());
      view.rerender(tree('/'));
      expect(notice()).toBeNull();
      expect(h.setSeenCalls).toHaveBeenCalledTimes(1);
    } finally {
      err.mockRestore();
    }
  });

  it('"Send feedback" closes it, writes the stamp once and opens feedback', () => {
    renderAt('/');
    fireEvent.click(screen.getByRole('button', { name: 'Send feedback' }));
    expect(notice()).toBeNull();
    expect(h.setSeenCalls).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog', { name: 'Feedback stub' })).toBeTruthy();
  });

  it('is absent over an open viewer, and returns when the viewer closes', () => {
    h.viewer = PDF_VIEWER;
    const view = renderAt('/');
    expect(screen.getByTestId('pdf-viewer')).toBeTruthy();
    expect(notice()).toBeNull();

    h.viewer = null;
    view.rerender(tree('/'));
    expect(notice()).toBeTruthy();
    // Held back is not seen: nothing was written while it waited.
    expect(h.setSeenCalls).not.toHaveBeenCalled();
  });

  it('hides when a chart opens while it is up, and returns when the chart closes', () => {
    const view = renderAt('/');
    expect(notice()).toBeTruthy();

    h.viewer = PDF_VIEWER;
    view.rerender(tree('/'));
    expect(notice()).toBeNull();

    h.viewer = null;
    view.rerender(tree('/'));
    expect(notice()).toBeTruthy();
    expect(h.setSeenCalls).not.toHaveBeenCalled();
  });

  it('is absent off the switch', () => {
    h.switchOn = false;
    renderAt('/');
    expect(screen.getByTestId('topnav')).toBeTruthy();
    expect(notice()).toBeNull();
  });

  // #1051: the switches read on from the cache or a give-up; the server has not answered.
  it('is absent and unstamped until the server has answered for the switches, then shows with no reload', () => {
    h.switchesConfirmed = false;
    const view = renderAt('/');
    expect(screen.getByTestId('topnav')).toBeTruthy();
    expect(notice()).toBeNull();

    h.switchesConfirmed = true;
    view.rerender(tree('/'));
    expect(notice()).toBeTruthy();
    expect(h.setSeenCalls).not.toHaveBeenCalled();
  });

  it('never shows when the server then says the device library is off', () => {
    h.switchesConfirmed = false;
    const view = renderAt('/');
    expect(notice()).toBeNull();

    h.switchesConfirmed = true;
    h.libraryOn = false;
    view.rerender(tree('/'));
    expect(screen.getByTestId('topnav')).toBeTruthy();
    expect(notice()).toBeNull();
    expect(h.setSeenCalls).not.toHaveBeenCalled();
  });

  it('never shows when the server then says this account is off', () => {
    h.switchesConfirmed = false;
    const view = renderAt('/');
    expect(notice()).toBeNull();

    h.switchesConfirmed = true;
    h.switchOn = false;
    view.rerender(tree('/'));
    expect(notice()).toBeNull();
    expect(h.setSeenCalls).not.toHaveBeenCalled();
  });

  it('is absent for a profile that holds the stamp', () => {
    h.profile = profileWith({ deviceRenderNoticeSeenAt: STAMP });
    renderAt('/');
    expect(screen.getByTestId('topnav')).toBeTruthy();
    expect(notice()).toBeNull();
  });

  it('is absent on /settings', () => {
    renderAt('/settings');
    expect(screen.getByTestId('topnav')).toBeTruthy();
    expect(notice()).toBeNull();
  });

  it('is met by a second account in the same mounted App', () => {
    const view = renderAt('/');
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(notice()).toBeNull();

    // Account A signs out and account B, never shown the notice, signs in; no reload.
    h.uid = 'u2';
    h.profile = profileWith({});
    view.rerender(tree('/'));
    expect(notice()).toBeTruthy();
  });

  it('does not hold itself back by being on the modal stack', () => {
    const view = renderAt('/');
    expect(notice()).toBeTruthy();
    view.rerender(tree('/'));
    expect(notice()).toBeTruthy();
  });

  it('Escape counts as "Got it": it closes and the stamp is written once', () => {
    renderAt('/');
    expect(notice()).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(notice()).toBeNull();
    expect(h.setSeenCalls).toHaveBeenCalledTimes(1);
  });

  // Ruled 2026-11-21: the notice is owed only when what it says is true.
  it('is absent and unstamped while the device library is off, and shows when it comes back on', () => {
    h.libraryOn = false;
    const view = renderAt('/');
    expect(screen.getByTestId('topnav')).toBeTruthy();
    expect(notice()).toBeNull();
    expect(h.setSeenCalls).not.toHaveBeenCalled();

    h.libraryOn = true;
    view.rerender(tree('/'));
    expect(notice()).toBeTruthy();
  });

  it('is held back while Updated Charts is open, and shows when it closes', () => {
    // The switches are confirmed after Updated Charts was opened by hand.
    h.switchesConfirmed = false;
    const view = renderAt('/');
    fireEvent.click(screen.getByRole('button', { name: 'open updated charts' }));
    expect(screen.getByTestId('whats-new')).toBeTruthy();

    h.switchesConfirmed = true;
    view.rerender(tree('/'));
    expect(notice()).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'close updated charts' }));
    expect(notice()).toBeTruthy();
    expect(h.setSeenCalls).not.toHaveBeenCalled();
  });

  it('is held back under the Groove Sync follower view, and shows when it is left', () => {
    h.following = true;
    const view = renderAt('/');
    expect(screen.getByTestId('follower-view')).toBeTruthy();
    expect(notice()).toBeNull();

    h.following = false;
    view.rerender(tree('/'));
    expect(notice()).toBeTruthy();
  });

  it('is held back while a chart is loading, before its viewer exists', () => {
    h.loadingFromRoute = true;
    const view = renderAt('/');
    expect(notice()).toBeNull();

    // The chart draws: still no notice. It closes: the notice shows.
    h.loadingFromRoute = false;
    h.viewer = PDF_VIEWER;
    view.rerender(tree('/'));
    expect(notice()).toBeNull();

    h.viewer = null;
    view.rerender(tree('/'));
    expect(notice()).toBeTruthy();
  });

  // Ruled 2026-11-21: any modal dialog holds it back, not only the ones App owns.
  it('is held back while a dialog a page owns is open, and shows when it closes with no reload', () => {
    let pop = () => {};
    act(() => { pop = pushDialog({ onClose: () => {} }); });
    renderAt('/');
    expect(screen.getByTestId('topnav')).toBeTruthy();
    expect(notice()).toBeNull();

    act(() => pop());
    expect(notice()).toBeTruthy();
    expect(h.setSeenCalls).not.toHaveBeenCalled();
  });

  it('hides when a dialog opens beside it, and Escape then closes that dialog, not the notice', () => {
    renderAt('/');
    expect(notice()).toBeTruthy();
    const closed = vi.fn();
    let pop = () => {};
    act(() => { pop = pushDialog({ onClose: closed }); });
    expect(notice()).toBeNull();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(closed).toHaveBeenCalledTimes(1);
    expect(h.setSeenCalls).not.toHaveBeenCalled();

    act(() => pop());
    expect(notice()).toBeTruthy();
  });

  it('never sits on the consent gate', () => {
    h.profile = profileWith({ acceptedTermsVersion: undefined });
    renderAt('/');
    expect(screen.getByRole('heading', { name: GATE_TITLE })).toBeTruthy();
    expect(notice()).toBeNull();
  });
});

describe("App: the fetch of Eric's charts waits for the consent gate", () => {
  it('keeps the device library off at the gate, and turns it on after Agree', async () => {
    h.profile = profileWith({ acceptedTermsVersion: undefined, deviceRenderNoticeSeenAt: STAMP });
    renderAt('/');
    expect(screen.getByRole('heading', { name: GATE_TITLE })).toBeTruthy();
    expect(h.libraryEnabled.length).toBeGreaterThan(0);
    expect(h.libraryEnabled.every((enabled) => enabled === false)).toBe(true);

    fireEvent.click(screen.getByLabelText('A web search'));
    fireEvent.click(screen.getByRole('button', { name: 'Agree and continue' }));
    await waitFor(() => expect(screen.getByTestId('topnav')).toBeTruthy());
    expect(h.libraryEnabled.at(-1)).toBe(true);
  });

  it('keeps the device library off while the profile is loading, when the gate is not yet known', () => {
    // A null profile reads as "no gate needed" (onboarding's case), so the
    // loop must not take that for "past the gate".
    h.profileLoading = true;
    h.profile = profileWith({ acceptedTermsVersion: undefined, deviceRenderNoticeSeenAt: STAMP });
    const view = renderAt('/');
    expect(h.libraryEnabled.length).toBeGreaterThan(0);
    expect(h.libraryEnabled.every((enabled) => enabled === false)).toBe(true);

    // The profile lands and it needs the gate: still off.
    h.profileLoading = false;
    view.rerender(tree('/'));
    expect(screen.getByRole('heading', { name: GATE_TITLE })).toBeTruthy();
    expect(h.libraryEnabled.every((enabled) => enabled === false)).toBe(true);
  });

  it('keeps the device library off through onboarding, before a profile exists', () => {
    h.profile = null;
    renderAt('/');
    expect(screen.getByRole('heading', { name: 'Welcome to MusicForge' })).toBeTruthy();
    expect(h.libraryEnabled.every((enabled) => enabled === false)).toBe(true);
  });

  it('is on from the first render for an account past the gate', () => {
    h.profile = profileWith({ deviceRenderNoticeSeenAt: STAMP });
    renderAt('/');
    expect(h.libraryEnabled.length).toBeGreaterThan(0);
    expect(h.libraryEnabled.every((enabled) => enabled === true)).toBe(true);
  });

  it("does not wait for the server's answer on the switches: only the notice does", () => {
    h.switchesConfirmed = false;
    h.profile = profileWith({ deviceRenderNoticeSeenAt: STAMP });
    renderAt('/');
    expect(h.libraryEnabled.length).toBeGreaterThan(0);
    expect(h.libraryEnabled.every((enabled) => enabled === true)).toBe(true);
  });

  it('stays off with the global device library switch off, gate or no gate', () => {
    h.libraryOn = false;
    h.profile = profileWith({ deviceRenderNoticeSeenAt: STAMP });
    renderAt('/');
    expect(h.libraryEnabled.every((enabled) => enabled === false)).toBe(true);
  });
});

describe('App: the Groove Sync follower is told when the on-device renderer is ready (#44)', () => {
  it('on the switch with no renderer installed (no mirror here), renderReady is false', () => {
    h.following = true;
    renderAt('/');
    expect(screen.getByTestId('follower-view')).toBeTruthy();
    expect(h.followerProps?.renderReady).toBe(false);
  });

  it('off the switch there is no renderer to wait for: renderReady is true', () => {
    h.following = true;
    h.switchOn = false;
    renderAt('/');
    expect(h.followerProps?.renderReady).toBe(true);
  });
});
