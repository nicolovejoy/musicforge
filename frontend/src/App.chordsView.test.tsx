// @vitest-environment happy-dom
// The chords view at its mount site (#1087, Phase 2 Task 5). App calls
// useChordsView (not mocked) with the open chart's id and version, hands
// PDFViewer the Chord chart row only when the chart has a form file, opens the
// projected chart through switchToDerivedChart, and hands the derived
// BarStock viewer the projected text and the Lyrics switch. The fetch and both
// viewers are mocked; everything else App leans on is mocked after
// App.viewerNotice.test.tsx.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useEffect } from 'react';
import { render, act, waitFor, screen } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { toSongSlug } from '@/utils/songSlug';
import { TERMS_VERSION } from '@/utils/consentGateLogic';
import { parseCoreForm, type CoreForm } from '@/lib/coreForm';
import canthelp from '@/lib/__fixtures__/coreForms/canthelp.json';
import copy from '@/content/chordsView.json';
import type { DerivedChart } from '@/utils/derivedChart';
import type { SongSummary } from '@/types/catalog';
import { InMemoryScoreMirror } from '@/storage/scoreMirror';

const h = vi.hoisted(() => ({
  profile: null as Record<string, unknown> | null,
  catalog: [] as unknown[],
  store: null as unknown,
  viewer: null as unknown,
  pdfProps: null as Record<string, unknown> | null,
  barstockProps: null as Record<string, unknown> | null,
  switchToDerivedChart: vi.fn(),
  fetchForm: vi.fn(),
  setBarstockDefaults: vi.fn(),
  mirror: null as InMemoryScoreMirror | null,
  following: false,
  location: '',
  navType: '',
  navigate: null as null | ((to: string | number) => void),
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
    setBarstockDefaults: h.setBarstockDefaults,
  }),
}));

vi.mock('./contexts/StorageContext', () => ({
  useStorage: () => ({ store: h.store, mutate: vi.fn(), status: 'connected', reconnectNeeded: false, error: null, connect: vi.fn() }),
}));
vi.mock('./hooks/useDriveOAuthResult', () => ({ useDriveOAuthResult: () => ({ error: null, dismiss: vi.fn() }) }));
vi.mock('./contexts/GrooveSyncContext', () => ({
  useGrooveSync: () => ({
    isFollowing: h.following, activeSessions: [], startFollowing: vi.fn(), leadingGroupId: null,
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
vi.mock('./hooks/useSongViewer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./hooks/useSongViewer')>()),
  useSongViewer: () => ({
    viewer: h.viewer, setlistNotice: null, isLoadingFromRoute: false,
    openFromCatalog: vi.fn(), openFromHistory: vi.fn(), openBrowseSong: vi.fn(), close: vi.fn(),
    openPdfUrl: vi.fn(), switchToDerivedChart: h.switchToDerivedChart, switchToSheet: vi.fn(),
    openFromRoute: vi.fn(), setLoadingFromRoute: vi.fn(),
  }),
}));
vi.mock('./hooks/useViewerDelete', () => ({ useViewerDelete: () => ({}) }));
vi.mock('./hooks/useGlobalShortcuts', () => ({ useGlobalShortcuts: () => {} }));
vi.mock('./services/deviceLibraryFetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./services/deviceLibraryFetch')>()),
  fetchForm: (...args: unknown[]) => h.fetchForm(...args),
}));
vi.mock('./components/SpinOverlay', () => ({ SpinOverlay: () => null }));
// Case (g) mounts /setlist/abc: its read never settles, so the route stays put.
vi.mock('./services/setlistFirestoreService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./services/setlistFirestoreService')>()),
  getSetlist: () => new Promise(() => {}),
}));
vi.mock('./hooks/useAnyDialogOpen', () => ({ useAnyDialogOpen: () => false }));

// The two viewers record what App hands them and draw nothing.
vi.mock('./components/PDFViewer', () => ({
  PDFViewer: (props: Record<string, unknown>) => { h.pdfProps = props; return null; },
}));
vi.mock('./components/BarstockViewer', () => ({
  BarstockViewer: (props: Record<string, unknown>) => { h.barstockProps = props; return null; },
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

const SHA = 'a'.repeat(64);
const SONG_ID = 'song-canthelp';
const TITLE = "Can't Help Lovin' Dat Man";
const form = { ...(parseCoreForm(canthelp) as CoreForm), coreSha256: SHA };

const row = (extra: Partial<SongSummary> = {}) => ({
  title: TITLE, default_key: 'ef', format: 'standard', song_id: SONG_ID, chart_id: 'neonscribe/x', chart_sha256: SHA, ...extra,
}) as SongSummary;

const rendition = { concertKey: 'ef', octaveOffset: 0, tempoBpm: null, timeSignature: null };
const pdfViewer = {
  kind: 'pdf',
  pdfUrl: 'blob:x',
  metadata: { songTitle: TITLE, songID: SONG_ID, key: 'ef', defaultKey: 'ef', clef: 'treble', cached: true, generationTimeMs: 0, format: 'standard' },
  rendition,
};
const barstockViewer = (extra: Record<string, unknown>) => ({
  kind: 'barstock',
  chartContent: 'Title: Own text',
  songTitle: TITLE,
  songID: SONG_ID,
  defaultKey: 'Eb',
  viewKey: 'Eb',
  tempoBpm: null,
  tempoStyle: null,
  tempoSource: null,
  timeSignature: null,
  composer: null,
  ownerId: null,
  rendition,
  ...extra,
});

const SLUG = toSongSlug(TITLE); // 'cant-help-lovin-dat-man'
/** Records the address and how it was last reached, after each commit. */
function LocationProbe() {
  const loc = useLocation();
  const navType = useNavigationType();
  const navigate = useNavigate();
  useEffect(() => {
    h.location = `${loc.pathname}${loc.search}`;
    h.navType = navType;
    h.navigate = (to) => { if (typeof to === 'number') navigate(to); else navigate(to); };
  });
  return null;
}
const ui = (at = '/') => <MemoryRouter initialEntries={[at]}><App /><LocationProbe /></MemoryRouter>;
const pdf = () => h.pdfProps as { onOpenChordChart?: () => void; chordChartBusy?: boolean };
const barstock = () => h.barstockProps as {
  chartContent: string;
  chordsViewLyrics?: { on: boolean; onChange: (on: boolean) => void };
};

beforeEach(() => {
  h.profile = { instrument: 'piano', displayName: 'Nico', createdAt: new Date(0), updatedAt: new Date(0), acceptedTermsVersion: TERMS_VERSION };
  h.catalog = [row()];
  h.store = null;
  h.mirror = null;
  h.following = false;
  h.location = '';
  h.navType = '';
  h.navigate = null;
  h.viewer = pdfViewer;
  h.pdfProps = null;
  h.barstockProps = null;
  h.switchToDerivedChart.mockReset();
  h.fetchForm.mockReset();
  h.fetchForm.mockResolvedValue(form);
  h.setBarstockDefaults.mockReset();
  h.setBarstockDefaults.mockResolvedValue(undefined);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  localStorage.clear();
});

/** Open the chords view from the PDF viewer and wait for App to switch. */
async function openChordsView() {
  await act(async () => { pdf().onOpenChordChart!(); });
  await waitFor(() => expect(h.switchToDerivedChart).toHaveBeenCalledTimes(1));
  return h.switchToDerivedChart.mock.calls[0][0] as DerivedChart;
}

describe('App: the chords view', () => {
  it('offers the Chord chart row on a hosted chart with a version, and not on one without', () => {
    const { rerender } = render(ui());
    expect(pdf().onOpenChordChart).toBeTypeOf('function');
    expect(pdf().chordChartBusy).toBe(false);

    h.catalog = [row({ chart_sha256: undefined })];
    rerender(ui());
    expect(pdf().onOpenChordChart).toBeUndefined();
  });

  it('opens the projected chart through switchToDerivedChart', async () => {
    render(ui());
    const chart = await openChordsView();
    expect(h.fetchForm).toHaveBeenCalledWith(SHA, expect.anything());
    expect(chart.chartContent.startsWith('Title: ')).toBe(true);
  });

  it('(i) opens from the form held on the device when the network is down', async () => {
    h.mirror = new InMemoryScoreMirror();
    await h.mirror.putForms([form]);
    h.fetchForm.mockRejectedValue(new Error('offline'));
    render(ui());
    const chart = await openChordsView();
    expect(h.fetchForm).not.toHaveBeenCalled();
    expect(chart.chartContent.startsWith('Title: ')).toBe(true);
  });

  it('hands the derived viewer the projected text with lyrics, and the Lyrics switch redraws it without', async () => {
    const { rerender } = render(ui());
    await openChordsView();
    h.viewer = barstockViewer({ derived: true, sheetReturn: pdfViewer });
    rerender(ui());
    expect(barstock().chartContent).toContain('^');
    expect(barstock().chordsViewLyrics?.on).toBe(true);

    act(() => { barstock().chordsViewLyrics!.onChange(false); });
    expect(barstock().chartContent).not.toContain('^');
    expect(barstock().chordsViewLyrics?.on).toBe(false);
  });

  it('leaves a derived chart with no sheet to return to as it is', () => {
    h.viewer = barstockViewer({ derived: true });
    render(ui());
    expect(barstock().chartContent).toBe('Title: Own text');
    expect(barstock().chordsViewLyrics).toBeUndefined();
  });

  it('shows the neutral notice when the chart has no form file', async () => {
    h.fetchForm.mockResolvedValue(null);
    render(ui());
    await act(async () => { pdf().onOpenChordChart!(); });
    await waitFor(() => expect(screen.getByText(copy.notAvailable)).toBeTruthy());
    expect(h.switchToDerivedChart).not.toHaveBeenCalled();
  });

  describe('the Lyrics switch is kept per account', () => {
    /** Open the chords view and show its derived viewer, as case (c) does. */
    async function showDerivedViewer() {
      const view = render(ui());
      await openChordsView();
      h.viewer = barstockViewer({ derived: true, sheetReturn: pdfViewer });
      view.rerender(ui());
      return view;
    }

    it('(f) draws the chart with no lyrics when the account stored off', async () => {
      h.profile = { ...h.profile, barstockDefaults: { chordsViewLyrics: false } };
      await showDerivedViewer();
      expect(barstock().chordsViewLyrics?.on).toBe(false);
      expect(barstock().chartContent).not.toContain('^');
    });

    it('(g) writes the choice to the account defaults, keeping the other fields', async () => {
      h.profile = { ...h.profile, barstockDefaults: { pageTextStep: 2 } };
      await showDerivedViewer();
      act(() => { barstock().chordsViewLyrics!.onChange(false); });
      expect(h.setBarstockDefaults).toHaveBeenCalledTimes(1);
      expect(h.setBarstockDefaults).toHaveBeenCalledWith({ pageTextStep: 2, chordsViewLyrics: false });
    });
  });
});

describe('App: the chords view in the address (#68)', () => {
  it('(a) a link with view=chords opens the chords view, saying nothing', async () => {
    render(ui(`/song/${SLUG}?view=chords`));
    await waitFor(() => expect(h.switchToDerivedChart).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(copy.notAvailable)).toBeNull();
  });

  it('(b) the chords view up puts view=chords in the address, replacing', async () => {
    h.viewer = barstockViewer({ derived: true, sheetReturn: pdfViewer });
    render(ui(`/song/${SLUG}?key=f`));
    await waitFor(() => expect(h.location).toBe(`/song/${SLUG}?key=f&view=chords`));
    expect(h.navType).toBe('REPLACE');
  });

  it('(c) Sheet music takes view out of the address, replacing, and does not reopen', async () => {
    h.viewer = barstockViewer({ derived: true, sheetReturn: pdfViewer });
    const { rerender } = render(ui(`/song/${SLUG}`));
    await waitFor(() => expect(h.location).toBe(`/song/${SLUG}?view=chords`));
    h.viewer = pdfViewer;
    rerender(ui(`/song/${SLUG}`));
    await waitFor(() => expect(h.location).toBe(`/song/${SLUG}`));
    expect(h.navType).toBe('REPLACE');
    expect(h.fetchForm).not.toHaveBeenCalled();
    expect(h.switchToDerivedChart).not.toHaveBeenCalled();
  });

  it('(d) a link to a chart with no chords view opens the PDF, says nothing, and drops view', async () => {
    h.catalog = [row({ chart_sha256: undefined })];
    render(ui(`/song/${SLUG}?view=chords`));
    await waitFor(() => expect(h.location).toBe(`/song/${SLUG}`));
    expect(h.fetchForm).not.toHaveBeenCalled();
    expect(h.switchToDerivedChart).not.toHaveBeenCalled();
    expect(screen.queryByText(copy.notAvailable)).toBeNull();
  });

  it('(e) a link whose form does not come says nothing and drops view once the fetch settles', async () => {
    h.fetchForm.mockResolvedValue(null);
    render(ui(`/song/${SLUG}?view=chords`));
    await waitFor(() => expect(h.location).toBe(`/song/${SLUG}`));
    expect(h.fetchForm).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(copy.notAvailable)).toBeNull();
  });

  it('(f) a follower: the address is neither read nor written', async () => {
    h.following = true;
    render(ui(`/song/${SLUG}?view=chords`));
    await act(async () => {});
    expect(h.fetchForm).not.toHaveBeenCalled();
    expect(h.location).toBe(`/song/${SLUG}?view=chords`);
    expect(h.navType).toBe('POP');
  });

  it('(h) Back onto a view=chords entry after another chart opens the chords view again and keeps view', async () => {
    const OTHER = 'Other Song';
    const otherSlug = toSongSlug(OTHER);
    h.catalog = [row(), row({ title: OTHER, song_id: 'song-other', chart_sha256: 'b'.repeat(64) })];
    h.viewer = barstockViewer({ derived: true, sheetReturn: pdfViewer });
    const { rerender } = render(ui(`/song/${SLUG}`));
    await waitFor(() => expect(h.location).toBe(`/song/${SLUG}?view=chords`));

    // Another chart opens by Spin or search: a push.
    h.viewer = { ...pdfViewer, metadata: { ...pdfViewer.metadata, songTitle: OTHER, songID: 'song-other' } };
    await act(async () => { h.navigate!(`/song/${otherSlug}`); });
    rerender(ui(`/song/${SLUG}`));
    await act(async () => {});
    expect(h.location).toBe(`/song/${otherSlug}`);

    // Back: the route reopens the first chart as its PDF, with view=chords in the address.
    // The switch shows the derived viewer, as the real one does in the same render.
    h.switchToDerivedChart.mockImplementation(() => { h.viewer = barstockViewer({ derived: true, sheetReturn: pdfViewer }); });
    h.viewer = pdfViewer;
    await act(async () => { h.navigate!(-1); });
    rerender(ui(`/song/${SLUG}`));
    await waitFor(() => expect(h.switchToDerivedChart).toHaveBeenCalledTimes(1));
    expect(h.fetchForm).toHaveBeenCalledTimes(1);
    expect(h.location).toBe(`/song/${SLUG}?view=chords`);
    expect(screen.queryByText(copy.notAvailable)).toBeNull();
  });

  it('(g) a chart open from a setlist keeps the setlist address', async () => {
    h.viewer = barstockViewer({ derived: true, sheetReturn: pdfViewer });
    render(ui('/setlist/abc'));
    await act(async () => {});
    expect(h.location).toBe('/setlist/abc');
  });
});
