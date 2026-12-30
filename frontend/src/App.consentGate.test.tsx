// @vitest-environment happy-dom
// #580: the consent gate stands in front of the app (a full-screen return in
// App, never a layer over it). Everything App leans on is mocked; the gate,
// the onboarding modal and the route table are what these cases exercise.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TERMS_VERSION } from '@/utils/consentGateLogic';

const h = vi.hoisted(() => ({
  profile: null as Record<string, unknown> | null,
  recordConsent: (() => Promise.resolve()) as () => Promise<void>,
  uid: 'u1',
  email: 'n@example.com',
  signOut: vi.fn(() => Promise.resolve()),
  recordConsentCalls: vi.fn(),
  // #1097: left undefined, the mock is the `{ user }`-only shape most App
  // tests use; the email-confirmation cases set both.
  providerData: undefined as { providerId: string }[] | undefined,
  emailVerified: undefined as boolean | undefined,
  confirmationSentThisLoad: undefined as boolean | undefined,
  resendVerification: vi.fn(() => Promise.resolve()),
}));

vi.mock('@/firebase', () => ({ auth: {}, db: {} }));

vi.mock('./contexts/AuthContext', async () => {
  // The real context answers `needsEmailConfirmation` this way; with both
  // fields undefined it is the `{ user }`-only shape, and answers nothing.
  const { accountNeedsEmailConfirm } = await import('./components/emailConfirmLogic');
  return {
    useAuth: () => {
      const user = { uid: h.uid, displayName: 'Nico', email: h.email, providerData: h.providerData };
      return {
        user,
        loading: false,
        signOut: h.signOut,
        emailVerified: h.emailVerified,
        needsEmailConfirmation:
          h.emailVerified === undefined ? undefined : accountNeedsEmailConfirm({ user, emailVerified: h.emailVerified }),
        confirmationSentThisLoad: h.confirmationSentThisLoad,
        resendVerification: h.resendVerification,
      };
    },
  };
});

vi.mock('./contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    profile: h.profile,
    loading: false,
    updateProfile: vi.fn(),
    getPreferredKey: (_ref: unknown, k: string) => k,
    setPreferredKey: vi.fn(),
    createProfile: vi.fn(),
    recordConsent: (...args: unknown[]) => {
      h.recordConsentCalls(...args);
      return (h.recordConsent as (...a: unknown[]) => Promise<void>)(...args);
    },
  }),
}));

vi.mock('./contexts/StorageContext', () => ({
  useStorage: () => ({ store: null, mutate: vi.fn(), status: 'idle', reconnectNeeded: false, error: null, connect: vi.fn() }),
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
    catalog: [], hostedRows: [], availableLetters: [], providers: {}, status: 'live', retry: vi.fn(),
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
    viewer: null, setlistNotice: null, isLoadingFromRoute: false,
    openFromCatalog: vi.fn(), openFromHistory: vi.fn(), openBrowseSong: vi.fn(), close: vi.fn(),
  }),
}));
vi.mock('./hooks/useViewerDelete', () => ({ useViewerDelete: () => ({}) }));
vi.mock('./hooks/useGlobalShortcuts', () => ({ useGlobalShortcuts: () => {} }));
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
vi.mock('./components/JoinBandModal', () => ({
  JoinBandModal: ({ code }: { code: string }) => <div data-testid="join-band">{code}</div>,
}));

import App from './App';
import { loadPendingJoinCode, savePendingJoinCode } from './utils/pendingJoinLogic';

const GATE_TITLE = 'Before you play';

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

function profileWith(extra: Record<string, unknown>) {
  return { instrument: 'piano', displayName: 'Nico', createdAt: new Date(0), updatedAt: new Date(0), ...extra };
}

beforeEach(() => {
  h.profile = profileWith({});
  h.recordConsent = () => Promise.resolve();
  h.uid = 'u1';
  h.email = 'n@example.com';
  h.signOut.mockClear();
  h.signOut.mockImplementation(() => Promise.resolve());
  h.recordConsentCalls.mockClear();
  h.providerData = undefined;
  h.emailVerified = undefined;
  h.confirmationSentThisLoad = undefined;
  h.resendVerification.mockClear();
  localStorage.clear();
});

describe('App: the consent gate (#580)', () => {
  it('stands in front of the app for a profile with no accepted version', () => {
    renderAt('/');
    expect(screen.getByRole('heading', { name: GATE_TITLE })).toBeTruthy();
    expect(screen.queryByTestId('topnav')).toBeNull();
  });

  it('lets /terms render while gated, in the public shell, without the gate or the app', () => {
    renderAt('/terms');
    expect(screen.getByRole('heading', { level: 1, name: 'Terms and privacy' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: GATE_TITLE })).toBeNull();
    expect(screen.queryByTestId('topnav')).toBeNull();
  });

  it('draws /terms inside the app for a person who has agreed', () => {
    h.profile = profileWith({ acceptedTermsVersion: TERMS_VERSION });
    renderAt('/terms');
    expect(screen.getByRole('heading', { level: 1, name: 'Terms and privacy' })).toBeTruthy();
    expect(screen.getByTestId('topnav')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: GATE_TITLE })).toBeNull();
  });

  it('never puts the gate over a running session when the profile changes under it', () => {
    h.profile = profileWith({ acceptedTermsVersion: TERMS_VERSION });
    const view = renderAt('/');
    expect(screen.getByTestId('topnav')).toBeTruthy();

    // Same uid, same mounted App: a snapshot that drops the accepted version
    // (a second tab's refused write reverting, or a version bump).
    h.profile = profileWith({});
    view.rerender(tree('/'));

    expect(screen.getByTestId('topnav')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: GATE_TITLE })).toBeNull();
  });

  it('does not stand in front of a profile at the current version', () => {
    h.profile = profileWith({ acceptedTermsVersion: TERMS_VERSION });
    renderAt('/');
    expect(screen.getByTestId('topnav')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: GATE_TITLE })).toBeNull();
  });

  it('leaves a person with no profile to onboarding, not the gate', () => {
    h.profile = null;
    renderAt('/');
    expect(screen.getByRole('heading', { name: 'Welcome to MusicForge' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: GATE_TITLE })).toBeNull();
  });

  it('closes before the write settles', async () => {
    h.recordConsent = () => new Promise<void>(() => {}); // never resolves
    renderAt('/');
    fireEvent.click(screen.getByLabelText('A web search'));
    fireEvent.click(screen.getByRole('button', { name: 'Agree and continue' }));
    await waitFor(() => expect(screen.getByTestId('topnav')).toBeTruthy());
    expect(screen.queryByRole('heading', { name: GATE_TITLE })).toBeNull();
  });

  it('asks the next person on the same device, in the same mounted App', async () => {
    const view = renderAt('/');
    fireEvent.click(screen.getByLabelText('A web search'));
    fireEvent.click(screen.getByRole('button', { name: 'Agree and continue' }));
    await waitFor(() => expect(screen.getByTestId('topnav')).toBeTruthy());

    // Account A signs out and never-asked account B signs in; no reload.
    h.uid = 'u2';
    h.profile = profileWith({});
    view.rerender(tree('/'));

    expect(screen.getByRole('heading', { name: GATE_TITLE })).toBeTruthy();
    expect(screen.queryByTestId('topnav')).toBeNull();
  });

  it('signs out from the gate without recording consent, and shows who is signed in', () => {
    renderAt('/');
    expect(screen.getByText('Signed in as n@example.com.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(h.signOut).toHaveBeenCalledTimes(1);
    expect(h.recordConsentCalls).not.toHaveBeenCalled();
    expect(screen.queryByTestId('topnav')).toBeNull();
  });

  it('never shows an Apple relay address as who is signed in, but keeps the button', () => {
    h.email = 'abc123@privaterelay.appleid.com';
    renderAt('/');
    expect(screen.queryByText(/Signed in as/)).toBeNull();
    expect(screen.queryByText(/privaterelay/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
  });

  it('logs a failed sign-out instead of throwing', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      h.signOut.mockImplementation(() => Promise.reject(new Error('network')));
      renderAt('/');
      fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
      await waitFor(() =>
        expect(err).toHaveBeenCalledWith('Failed to sign out:', expect.any(Error)),
      );
      expect(h.recordConsentCalls).not.toHaveBeenCalled();
    } finally {
      err.mockRestore();
    }
  });

  it('keeps the app open when the write is rejected', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    h.recordConsent = () => Promise.reject(new Error('permission-denied'));
    renderAt('/');
    fireEvent.click(screen.getByLabelText('A web search'));
    fireEvent.click(screen.getByRole('button', { name: 'Agree and continue' }));
    await waitFor(() => expect(screen.getByTestId('topnav')).toBeTruthy());
    await waitFor(() => expect(err).toHaveBeenCalled());
    expect(screen.getByTestId('topnav')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: GATE_TITLE })).toBeNull();
    err.mockRestore();
  });
});

// #1097: a new email-and-password account meets "Confirm your email" before
// onboarding, and can continue for now. Same mocks as above, with the
// account's provider and confirmation state set.
describe('App: the email confirmation screen (#1097)', () => {
  const CONFIRM_TITLE = 'Confirm your email';
  const ONBOARDING_TITLE = 'Welcome to MusicForge';

  beforeEach(() => {
    h.profile = null;
    h.email = 'new@example.com';
    h.providerData = [{ providerId: 'password' }];
    h.emailVerified = false;
    // Right after sign-up: the sign-up's own send went out in this page load.
    h.confirmationSentThisLoad = true;
    vi.useRealTimers();
  });

  it('stands before onboarding for a new unconfirmed email-and-password account', () => {
    renderAt('/');
    expect(screen.getByRole('heading', { name: CONFIRM_TITLE })).toBeTruthy();
    expect(screen.getByText(/We sent a link to new@example\.com\./)).toBeTruthy();
    expect(screen.queryByRole('heading', { name: ONBOARDING_TITLE })).toBeNull();
    expect(screen.queryByTestId('topnav')).toBeNull();
  });

  it('an account never sent a link (no send this load, no recent sign-up) is not told one was sent', async () => {
    h.confirmationSentThisLoad = false;
    renderAt('/');
    expect(screen.getByRole('heading', { name: CONFIRM_TITLE })).toBeTruthy();
    expect(screen.getByText("Confirm new@example.com is your address: we'll send you a link.")).toBeTruthy();
    expect(screen.queryByText(/We sent a link/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Send the link' }));
    expect(h.resendVerification).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByText('Sent. Check Spam too.')).toBeTruthy());
  });

  it('"Continue for now" goes on to onboarding, and stays gone on the next load', () => {
    renderAt('/');
    fireEvent.click(screen.getByRole('button', { name: 'Continue for now' }));
    expect(screen.getByRole('heading', { name: ONBOARDING_TITLE })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: CONFIRM_TITLE })).toBeNull();

    cleanup();
    renderAt('/');
    expect(screen.getByRole('heading', { name: ONBOARDING_TITLE })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: CONFIRM_TITLE })).toBeNull();
  });

  it('"Continue for now" goes on even when storage is blocked', () => {
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    try {
      renderAt('/');
      fireEvent.click(screen.getByRole('button', { name: 'Continue for now' }));
      expect(screen.getByRole('heading', { name: ONBOARDING_TITLE })).toBeTruthy();
    } finally {
      set.mockRestore();
    }
  });

  it('asks the next account on the same device, in the same mounted App', () => {
    const view = renderAt('/');
    fireEvent.click(screen.getByRole('button', { name: 'Continue for now' }));
    expect(screen.getByRole('heading', { name: ONBOARDING_TITLE })).toBeTruthy();

    h.uid = 'u2';
    view.rerender(tree('/'));
    expect(screen.getByRole('heading', { name: CONFIRM_TITLE })).toBeTruthy();
  });

  it('goes away by itself when the address is confirmed while it is up', () => {
    const view = renderAt('/');
    expect(screen.getByRole('heading', { name: CONFIRM_TITLE })).toBeTruthy();
    h.emailVerified = true;
    view.rerender(tree('/'));
    expect(screen.queryByRole('heading', { name: CONFIRM_TITLE })).toBeNull();
    expect(screen.getByRole('heading', { name: ONBOARDING_TITLE })).toBeTruthy();
  });

  it('resends through the auth context', async () => {
    renderAt('/');
    fireEvent.click(screen.getByRole('button', { name: 'Resend the link' }));
    expect(h.resendVerification).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByText('Sent again. Check Spam too.')).toBeTruthy());
  });

  it('signs out from the screen', () => {
    renderAt('/');
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(h.signOut).toHaveBeenCalledTimes(1);
  });

  it('logs a failed sign-out instead of throwing', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      h.signOut.mockImplementation(() => Promise.reject(new Error('network')));
      renderAt('/');
      fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
      await waitFor(() => expect(err).toHaveBeenCalledWith('Failed to sign out:', expect.any(Error)));
    } finally {
      err.mockRestore();
    }
  });

  it('leaves /terms readable in the public shell while it is due', () => {
    renderAt('/terms');
    expect(screen.getByRole('heading', { level: 1, name: 'Terms and privacy' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: CONFIRM_TITLE })).toBeNull();
  });

  it('never stands before a Google account, even unconfirmed', () => {
    h.providerData = [{ providerId: 'google.com' }];
    renderAt('/');
    expect(screen.getByRole('heading', { name: ONBOARDING_TITLE })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: CONFIRM_TITLE })).toBeNull();
  });

  it('never stands before a confirmed account', () => {
    h.emailVerified = true;
    renderAt('/');
    expect(screen.getByRole('heading', { name: ONBOARDING_TITLE })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: CONFIRM_TITLE })).toBeNull();
  });

  it('reads a context with no confirmation state as confirmed', () => {
    h.emailVerified = undefined;
    renderAt('/');
    expect(screen.getByRole('heading', { name: ONBOARDING_TITLE })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: CONFIRM_TITLE })).toBeNull();
  });

  it('never stands before an account that is past onboarding (it meets the line instead)', () => {
    h.profile = profileWith({ acceptedTermsVersion: TERMS_VERSION });
    renderAt('/');
    expect(screen.getByTestId('topnav')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: CONFIRM_TITLE })).toBeNull();
  });

  it('says "Email confirmed" once when the address is confirmed in this session', () => {
    h.profile = profileWith({ acceptedTermsVersion: TERMS_VERSION });
    const view = renderAt('/');
    expect(screen.getByTestId('topnav')).toBeTruthy();
    expect(screen.queryByText('Email confirmed')).toBeNull();

    h.emailVerified = true;
    view.rerender(tree('/'));
    expect(screen.getByText('Email confirmed')).toBeTruthy();

    // A later render of the same confirmed account does not say it again.
    view.rerender(tree('/'));
    expect(screen.getAllByText('Email confirmed').length).toBe(1);
  });

  it('confirmed on the screen, "Email confirmed" waits through onboarding and the gate, then shows once in the app', async () => {
    // Only the timers are the test's: onboarding takes longer than a toast lasts.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const view = renderAt('/');
    expect(screen.getByRole('heading', { name: CONFIRM_TITLE })).toBeTruthy();

    // Confirmed in another tab: the screen goes by itself, into onboarding.
    h.emailVerified = true;
    view.rerender(tree('/'));
    expect(screen.queryByRole('heading', { name: CONFIRM_TITLE })).toBeNull();
    expect(screen.getByRole('heading', { name: ONBOARDING_TITLE })).toBeTruthy();
    expect(screen.queryByText('Email confirmed')).toBeNull();
    act(() => { vi.advanceTimersByTime(60_000); });

    // Onboarding done: the consent gate.
    h.profile = profileWith({});
    view.rerender(tree('/'));
    expect(screen.getByRole('heading', { name: 'Before you play' })).toBeTruthy();
    expect(screen.queryByText('Email confirmed')).toBeNull();
    act(() => { vi.advanceTimersByTime(60_000); });
    vi.useRealTimers();

    // Through the gate: the app, and the toast once.
    fireEvent.click(screen.getByLabelText('A web search'));
    fireEvent.click(screen.getByRole('button', { name: 'Agree and continue' }));
    await waitFor(() => expect(screen.getByTestId('topnav')).toBeTruthy());
    expect(screen.getAllByText('Email confirmed').length).toBe(1);

    view.rerender(tree('/'));
    expect(screen.getAllByText('Email confirmed').length).toBe(1);
  });

  it('a toast held on the screen is dropped when another account signs in', () => {
    const view = renderAt('/');
    h.emailVerified = true;
    view.rerender(tree('/'));
    expect(screen.getByRole('heading', { name: ONBOARDING_TITLE })).toBeTruthy();

    // A sign-out, then an onboarded account u2 in the same mounted App.
    h.uid = 'u2';
    h.profile = profileWith({ acceptedTermsVersion: TERMS_VERSION });
    view.rerender(tree('/'));
    expect(screen.getByTestId('topnav')).toBeTruthy();
    expect(screen.queryByText('Email confirmed')).toBeNull();
  });

  it('never says "Email confirmed" to an account that was confirmed all along, or on an account switch', () => {
    h.profile = profileWith({ acceptedTermsVersion: TERMS_VERSION });
    h.emailVerified = true;
    renderAt('/');
    expect(screen.queryByText('Email confirmed')).toBeNull();

    // An unconfirmed account u1 signs out; a confirmed u2 signs in.
    cleanup();
    h.emailVerified = false;
    const view = renderAt('/');
    h.uid = 'u2';
    h.emailVerified = true;
    view.rerender(tree('/'));
    expect(screen.queryByText('Email confirmed')).toBeNull();
  });

  it('keeps a pending band join through the screen, and the join follows onboarding', () => {
    savePendingJoinCode('BAND1', true);
    const view = renderAt('/');
    expect(screen.getByRole('heading', { name: CONFIRM_TITLE })).toBeTruthy();
    expect(loadPendingJoinCode()).toBe('BAND1');

    fireEvent.click(screen.getByRole('button', { name: 'Continue for now' }));
    expect(screen.getByRole('heading', { name: ONBOARDING_TITLE })).toBeTruthy();
    expect(loadPendingJoinCode()).toBe('BAND1');

    // Onboarding and the consent gate are done: the profile snapshot arrives.
    h.profile = profileWith({ acceptedTermsVersion: TERMS_VERSION });
    view.rerender(tree('/'));
    expect(screen.getByTestId('join-band').textContent).toBe('BAND1');
  });
});
