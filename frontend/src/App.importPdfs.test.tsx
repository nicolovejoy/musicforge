// @vitest-environment happy-dom
// Import and the import list at their mount site (chart import Phase 2, Task 9). App opens the upload dialog
// from the menu bar's Import; two or more files picked there close it and open the import list; PDFs dropped on
// the page open one or the other, or, with Drive not connected, say to connect it first. Both dialogs are mocked to
// record what App hands them; everything else App leans on is mocked after App.chordsView.test.tsx.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, act, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TERMS_VERSION } from '@/utils/consentGateLogic';
import type { SongSummary } from '@/types/catalog';
import type { StoredCollection } from '@/storage/driveTypes';
import type { SetlistItem } from '@/types/setlist';

const h = vi.hoisted(() => ({
  profile: null as Record<string, unknown> | null,
  catalog: [] as unknown[],
  hostedRows: [] as unknown[],
  status: 'connected' as string,
  viewer: null as unknown,
  topNavProps: null as Record<string, unknown> | null,
  addProps: null as Record<string, unknown> | null,
  importProps: null as Record<string, unknown> | null,
  consentProps: null as Record<string, unknown> | null,
  shortcuts: null as { onFind: () => void } | null,
  createSetlistFromItems: null as unknown as ReturnType<typeof vi.fn>,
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
    recordConsent: vi.fn(async () => {}),
    setBarstockDefaults: vi.fn(),
  }),
}));

vi.mock('./contexts/StorageContext', () => ({
  useStorage: () => ({ store: null, mutate: vi.fn(), status: h.status, reconnectNeeded: false, error: null, connect: vi.fn() }),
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
    catalog: h.catalog, hostedRows: h.hostedRows, availableLetters: [], providers: {}, status: 'live', retry: vi.fn(),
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
vi.mock('./contexts/SetlistContext', () => ({
  useSetlists: () => ({ setlists: [], loading: false, createSetlistFromItems: h.createSetlistFromItems }),
}));
vi.mock('./contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [] }) }));
vi.mock('./hooks/useSongViewer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./hooks/useSongViewer')>()),
  useSongViewer: () => ({
    viewer: h.viewer, setlistNotice: null, isLoadingFromRoute: false,
    openFromCatalog: vi.fn(), openFromHistory: vi.fn(), openBrowseSong: vi.fn(), close: vi.fn(),
    openPdfUrl: vi.fn(), switchToDerivedChart: vi.fn(), switchToSheet: vi.fn(),
  }),
}));
vi.mock('./hooks/useViewerDelete', () => ({ useViewerDelete: () => ({}) }));
// The find shortcut is how search opens here; the overlay itself draws nothing.
vi.mock('./hooks/useGlobalShortcuts', () => ({
  useGlobalShortcuts: (x: { onFind: () => void }) => { h.shortcuts = x; },
}));
vi.mock('./components/SearchOverlay', () => ({ SearchOverlay: () => null }));
vi.mock('./components/ConsentGate', () => ({
  ConsentGate: (props: Record<string, unknown>) => { h.consentProps = props; return <h1>Consent gate</h1>; },
}));
vi.mock('./components/SpinOverlay', () => ({ SpinOverlay: () => null }));
vi.mock('./hooks/useAnyDialogOpen', () => ({ useAnyDialogOpen: () => false }));

vi.mock('./components/PDFViewer', () => ({ PDFViewer: () => null }));
vi.mock('./components/BarstockViewer', () => ({ BarstockViewer: () => null }));

// The menu bar hands over Import; both dialogs record their props.
vi.mock('./components/TopNav', () => ({
  TopNav: (props: Record<string, unknown>) => { h.topNavProps = props; return <nav data-testid="topnav">TopNav</nav>; },
}));
vi.mock('./components/AddChartDialog', () => ({
  AddChartDialog: (props: Record<string, unknown>) => { h.addProps = props; return <div data-testid="add-chart" />; },
}));
vi.mock('./components/ImportPdfsDialog', () => ({
  ImportPdfsDialog: (props: Record<string, unknown>) => { h.importProps = props; return <div data-testid="import-pdfs" />; },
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

import App from './App';

const NEEDS_DRIVE = 'Connect Google Drive first: tap Import in the menu bar.';
const HOSTED = [{ title: 'Wave', default_key: 'd', format: 'standard', song_id: 'song-wave', composer: 'Jobim' }] as SongSummary[];
const CATALOG = [...HOSTED, { title: 'Mine', default_key: 'c', format: 'pdf-upload', song_id: 'drv:abc', chart_id: 'nico/mine' }] as SongSummary[];

const f1 = new File(['%PDF'], 'One.pdf', { type: 'application/pdf' });
const f2 = new File(['%PDF'], 'Two.pdf', { type: 'application/pdf' });

const ui = () => <MemoryRouter initialEntries={['/']}><App /></MemoryRouter>;
const addDialog = () => screen.queryByTestId('add-chart');
const importDialog = () => screen.queryByTestId('import-pdfs');
const add = () => h.addProps as {
  hostedRows: unknown;
  takenChartIds: ReadonlySet<string>;
  initialFile?: File;
  onPickedMany: (files: File[]) => void;
  onClose: () => void;
};
const list = () => h.importProps as {
  files: File[];
  shelf: unknown;
  hostedRows: unknown;
  takenChartIds: ReadonlySet<string>;
  makeSetlist: (c: StoredCollection) => Promise<void>;
  onClose: () => void;
};

/** A file drop on the window, as the browser sends it. */
function drop(files: File[]): Event {
  const event = new Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: { types: ['Files'], files } });
  act(() => { window.dispatchEvent(event); });
  return event;
}

const pdfViewer = {
  kind: 'pdf',
  pdfUrl: 'blob:x',
  metadata: { songTitle: 'Wave', songID: 'song-wave', key: 'd', defaultKey: 'd', clef: 'treble', cached: true, generationTimeMs: 0, format: 'standard' },
  rendition: { concertKey: 'd', octaveOffset: 0, tempoBpm: null, timeSignature: null },
};

beforeEach(() => {
  h.profile = { instrument: 'piano', displayName: 'Nico', createdAt: new Date(0), updatedAt: new Date(0), acceptedTermsVersion: TERMS_VERSION };
  h.catalog = CATALOG;
  h.hostedRows = HOSTED;
  h.status = 'connected';
  h.viewer = null;
  h.topNavProps = null;
  h.addProps = null;
  h.importProps = null;
  h.consentProps = null;
  h.shortcuts = null;
  h.createSetlistFromItems = vi.fn(async () => 'setlist-1');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  localStorage.clear();
});

describe('App: Import takes many files and drops', () => {
  it('opens the upload dialog from the menu bar, and two files picked there open the import list', () => {
    render(ui());
    act(() => { (h.topNavProps!.onUploadPdf as () => void)(); });
    expect(addDialog()).toBeTruthy();
    expect(add().hostedRows).toBe(HOSTED);
    expect([...add().takenChartIds]).toEqual(['nico/mine']);
    expect(add().initialFile).toBeUndefined();

    act(() => { add().onPickedMany([f1, f2]); });
    expect(addDialog()).toBeNull();
    expect(importDialog()).toBeTruthy();
    expect(list().files).toEqual([f1, f2]);
    expect(list().shelf).toBe(CATALOG);
    expect(list().hostedRows).toBe(HOSTED);
    expect([...list().takenChartIds]).toEqual(['nico/mine']);

    act(() => { list().onClose(); });
    expect(importDialog()).toBeNull();
    expect(addDialog()).toBeNull();
  });

  it('a drop of two or more files opens the import list, and a later drop does nothing while it is open', () => {
    render(ui());
    const event = drop([f1, f2]);
    expect(event.defaultPrevented).toBe(true);
    expect(importDialog()).toBeTruthy();
    expect(list().files).toEqual([f1, f2]);
    expect(addDialog()).toBeNull();

    drop([f1]);
    expect(addDialog()).toBeNull();
  });

  it('a drop of one file opens the upload dialog with it, and closing it lets the file go', () => {
    render(ui());
    drop([f1]);
    expect(addDialog()).toBeTruthy();
    expect(add().initialFile).toBe(f1);
    expect(importDialog()).toBeNull();

    act(() => { add().onClose(); });
    expect(addDialog()).toBeNull();
    act(() => { (h.topNavProps!.onUploadPdf as () => void)(); });
    expect(add().initialFile).toBeUndefined();
  });

  it('a drop of one MusicXML file opens the import list with it, not the upload dialog', () => {
    render(ui());
    const score = new File(['<score-partwise/>'], 'Blue Tune.musicxml');
    drop([score]);
    expect(addDialog()).toBeNull();
    expect(importDialog()).toBeTruthy();
    expect(list().files).toEqual([score]);
    expect(list().shelf).toBe(CATALOG);
  });

  it('one MusicXML file picked in the upload dialog closes it and opens the import list with it', () => {
    render(ui());
    act(() => { (h.topNavProps!.onUploadPdf as () => void)(); });
    const score = new File(['PK'], 'Blue Tune.mxl');
    act(() => { add().onPickedMany([score]); });
    expect(addDialog()).toBeNull();
    expect(list().files).toEqual([score]);
  });

  it('with Drive not connected, a drop says to connect it first and opens nothing', () => {
    h.status = 'disconnected';
    render(ui());
    const event = drop([f1, f2]);
    expect(event.defaultPrevented).toBe(true);
    expect(screen.getByText(NEEDS_DRIVE)).toBeTruthy();
    expect(addDialog()).toBeNull();
    expect(importDialog()).toBeNull();
  });

  it('the line goes after four seconds, counted from the last drop', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      h.status = 'error';
      render(ui());
      drop([f1]);
      act(() => { vi.advanceTimersByTime(3000); });
      drop([f1]);
      act(() => { vi.advanceTimersByTime(3000); });
      expect(screen.getByText(NEEDS_DRIVE)).toBeTruthy();
      act(() => { vi.advanceTimersByTime(1000); });
      expect(screen.queryByText(NEEDS_DRIVE)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('with search open a drop opens nothing', () => {
    render(ui());
    act(() => { h.shortcuts!.onFind(); });
    const event = drop([f1, f2]);
    expect(event.defaultPrevented).toBe(true);
    expect(importDialog()).toBeNull();
    expect(addDialog()).toBeNull();
  });

  it('at the consent gate a drop sets nothing, and nothing opens by itself once it clears', () => {
    h.profile = { ...h.profile, acceptedTermsVersion: undefined };
    render(ui());
    expect(screen.getByText('Consent gate')).toBeTruthy();
    drop([f1, f2]);
    drop([f1]);
    act(() => { (h.consentProps!.onAgree as (a: unknown) => void)({ emailOptIn: false }); });
    expect(screen.queryByText('Consent gate')).toBeNull();
    expect(importDialog()).toBeNull();
    expect(addDialog()).toBeNull();
  });

  it('at the consent gate with Drive not connected, a drop shows no line', () => {
    h.status = 'disconnected';
    h.profile = { ...h.profile, acceptedTermsVersion: undefined };
    render(ui());
    drop([f1]);
    act(() => { (h.consentProps!.onAgree as (a: unknown) => void)({ emailOptIn: false }); });
    expect(screen.queryByText('Consent gate')).toBeNull();
    expect(screen.queryByText(NEEDS_DRIVE)).toBeNull();
  });

  it('the line is not drawn once a chart opens', () => {
    h.status = 'disconnected';
    const view = render(ui());
    drop([f1]);
    expect(screen.getByText(NEEDS_DRIVE)).toBeTruthy();
    h.viewer = pdfViewer;
    view.rerender(ui());
    expect(screen.queryByText(NEEDS_DRIVE)).toBeNull();
  });

  it('over an open chart a drop opens nothing and says nothing', () => {
    h.viewer = pdfViewer;
    render(ui());
    const event = drop([f1, f2]);
    expect(event.defaultPrevented).toBe(true);
    expect(addDialog()).toBeNull();
    expect(importDialog()).toBeNull();
    expect(screen.queryByText(NEEDS_DRIVE)).toBeNull();
  });
});

describe('App: the import list makes the setlist of a PDF with many songs', () => {
  const saved: StoredCollection = {
    id: 'file-1', title: 'Standards Vol 1', sha256: 'c'.repeat(64), pages: 12, contentsId: 'contents-1',
    entries: [
      { id: 'e3', title: 'Wave', first: 7, last: 12 },
      { id: 'e0', title: 'All of Me', first: 2, last: 3, key: 'c' },
      { id: 'e1', title: 'Autumn Leaves', first: 4, last: 4, key: 'gm' },
      { id: 'e2', title: 'Blue Bossa', first: 4, last: 6 },
    ],
    nextEntry: 4, createdAt: '2026-12-05T00:00:00Z', updatedAt: '2026-12-05T00:00:00Z',
  };

  it('passes makeSetlist, which makes a setlist named for the PDF with its songs in page order', async () => {
    render(ui());
    drop([f1, f2]);
    await act(async () => { await list().makeSetlist(saved); });
    expect(h.createSetlistFromItems).toHaveBeenCalledTimes(1);
    const [name, items] = h.createSetlistFromItems.mock.calls[0] as [string, SetlistItem[]];
    expect(name).toBe('Standards Vol 1');
    expect(items.map((i) => i.songTitle)).toEqual(['All of Me', 'Autumn Leaves', 'Blue Bossa', 'Wave']);
    expect(items.map((i) => i.pdfPages)).toEqual(['2-3', '4-4', '4-6', '7-12']);
    expect(items.map((i) => i.position)).toEqual([0, 1, 2, 3]);
  });

  it('a setlist that could not be made rejects, so the list can say so', async () => {
    h.createSetlistFromItems = vi.fn(async () => { throw new Error('offline'); });
    render(ui());
    drop([f1, f2]);
    await expect(list().makeSetlist(saved)).rejects.toThrow('offline');
  });
});
