// @vitest-environment happy-dom
// #999: onboarding also shows for a profile that exists but whose instrument
// is not one the app knows. Finishing it must keep the rest of the profile, so
// a person who already agreed to the terms does not meet the consent gate
// again. The real OnboardingModal and the real profile write run here, against
// a users/{uid} document held in memory; everything else App leans on is
// mocked the way App.consentGate.test.tsx mocks it.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TERMS_VERSION } from '@/utils/consentGateLogic';

const h = vi.hoisted(() => ({
  /** The stored documents, by path. */
  docs: new Map<string, Record<string, unknown>>(),
  uid: 'u1',
  createProfileCalls: [] as { uid: string; data: unknown }[],
}));

vi.mock('@/firebase', () => ({ auth: {}, db: {} }));

// A one-collection Firestore: set replaces unless merged, update needs the
// document, a transaction reads and writes the same map.
vi.mock('firebase/firestore', async (importOriginal) => {
  type Ref = { path: string };
  const set = (ref: Ref, data: Record<string, unknown>, options?: { merge?: boolean }) => {
    h.docs.set(ref.path, options?.merge ? { ...h.docs.get(ref.path), ...data } : { ...data });
  };
  const update = (ref: Ref, data: Record<string, unknown>) => {
    const held = h.docs.get(ref.path);
    if (!held) throw new Error('not-found');
    h.docs.set(ref.path, { ...held, ...data });
  };
  const get = (ref: Ref) => {
    const held = h.docs.get(ref.path);
    return { exists: () => held !== undefined, data: () => held };
  };
  return {
    ...(await importOriginal<typeof import('firebase/firestore')>()),
    doc: (_db: unknown, ...path: string[]) => ({ path: path.join('/') }),
    serverTimestamp: () => new Date(1000),
    getDoc: async (ref: Ref) => get(ref),
    setDoc: async (ref: Ref, data: Record<string, unknown>, options?: { merge?: boolean }) => set(ref, data, options),
    updateDoc: async (ref: Ref, data: Record<string, unknown>) => update(ref, data),
    runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<unknown>) =>
      fn({ get: async (ref: Ref) => get(ref), set, update }),
  };
});

vi.mock('./contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { uid: h.uid, displayName: 'Nico', email: 'n@example.com' },
    loading: false,
    signOut: vi.fn(() => Promise.resolve()),
  }),
}));

vi.mock('./contexts/UserProfileContext', async () => {
  const service = await import('./services/userProfileService');
  return {
    useUserProfile: () => ({
      // The stored document as the app would read it.
      profile: h.docs.get(`users/${h.uid}`) ?? null,
      loading: false,
      updateProfile: vi.fn(),
      getPreferredKey: (_ref: unknown, k: string) => k,
      setPreferredKey: vi.fn(),
      // As the provider does: the signed-in uid and the real write.
      createProfile: (data: { instrument: string; displayName: string }) => {
        h.createProfileCalls.push({ uid: h.uid, data });
        return service.createProfile(h.uid, data);
      },
      recordConsent: vi.fn(() => Promise.resolve()),
    }),
  };
});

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

import App from './App';

const GATE_TITLE = 'Before you play';
const ONBOARDING_TITLE = 'Welcome to MusicForge';
const PROFILE_PATH = 'users/u1';

function tree() {
  return (
    <MemoryRouter initialEntries={['/']}>
      <App />
    </MemoryRouter>
  );
}

/** Pick Trumpet, press Continue, and let the write land. */
async function finishOnboarding() {
  fireEvent.click(screen.getByRole('button', { name: 'Trumpet' }));
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await waitFor(() => expect(h.createProfileCalls).toHaveLength(1));
  await waitFor(() => expect(h.docs.get(PROFILE_PATH)?.instrument).toBe('trumpet'));
}

beforeEach(() => {
  h.docs.clear();
  h.uid = 'u1';
  h.createProfileCalls.length = 0;
  localStorage.clear();
});
afterEach(cleanup);

describe('App: onboarding over a profile that exists (#999)', () => {
  it('shows onboarding, not the gate, for a profile with an unknown instrument', () => {
    h.docs.set(PROFILE_PATH, { instrument: 'kazoo', displayName: 'Stage Name', createdAt: new Date(0), updatedAt: new Date(0) });
    render(tree());
    expect(screen.getByRole('heading', { name: ONBOARDING_TITLE })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: GATE_TITLE })).toBeNull();
    expect(screen.queryByTestId('topnav')).toBeNull();
  });

  it('finishing it writes the chosen instrument for that uid', async () => {
    h.docs.set(PROFILE_PATH, { instrument: 'kazoo', displayName: 'Stage Name', createdAt: new Date(0), updatedAt: new Date(0) });
    render(tree());
    await finishOnboarding();
    expect(h.createProfileCalls).toEqual([
      { uid: 'u1', data: { instrument: 'trumpet', displayName: 'Stage Name' } },
    ]);
  });

  it('a person who had agreed does not meet the consent gate after onboarding', async () => {
    h.docs.set(PROFILE_PATH, {
      instrument: 'kazoo',
      displayName: 'Stage Name',
      createdAt: new Date(0),
      updatedAt: new Date(0),
      acceptedTermsVersion: TERMS_VERSION,
      mailingLists: { productUpdates: true },
      groups: ['g1'],
      preferredKeys: { 'All of Me': 'f' },
    });
    const view = render(tree());
    await finishOnboarding();
    view.rerender(tree()); // the profile snapshot arrives

    expect(screen.getByTestId('topnav')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: GATE_TITLE })).toBeNull();
    expect(screen.queryByRole('heading', { name: ONBOARDING_TITLE })).toBeNull();
    // Everything the form does not ask for is still there.
    expect(h.docs.get(PROFILE_PATH)).toEqual({
      instrument: 'trumpet',
      displayName: 'Stage Name',
      createdAt: new Date(0),
      updatedAt: new Date(1000),
      acceptedTermsVersion: TERMS_VERSION,
      mailingLists: { productUpdates: true },
      groups: ['g1'],
      preferredKeys: { 'All of Me': 'f' },
    });
  });

  it('a profile with no instrument and no accepted version meets the gate once, after onboarding', async () => {
    // The document a band join repair leaves behind.
    h.docs.set(PROFILE_PATH, { groups: ['g1'] });
    const view = render(tree());
    expect(screen.getByRole('heading', { name: ONBOARDING_TITLE })).toBeTruthy();
    await finishOnboarding();
    view.rerender(tree());

    expect(screen.getByRole('heading', { name: GATE_TITLE })).toBeTruthy();
    expect(h.docs.get(PROFILE_PATH)?.groups).toEqual(['g1']);
    expect(h.docs.get(PROFILE_PATH)?.createdAt).toEqual(new Date(1000));
  });

  it('with no profile at all, onboarding writes the four fields and the seen stamp of the device-render notice', async () => {
    render(tree());
    expect(screen.getByRole('heading', { name: ONBOARDING_TITLE })).toBeTruthy();
    await finishOnboarding();
    expect(h.docs.get(PROFILE_PATH)).toEqual({
      instrument: 'trumpet',
      displayName: 'Nico',
      createdAt: new Date(1000),
      updatedAt: new Date(1000),
      // A new account never sees "Charts now draw on your device" (ruled 2026-11-21).
      deviceRenderNoticeSeenAt: expect.any(String),
    });
  });
});
