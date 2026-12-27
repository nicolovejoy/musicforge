// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within, act } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { SettingsPage } from './SettingsPage';
import { RenderSwitchContext } from '@/contexts/RenderSwitchContext';
import { markNewVersionReady, _resetNewVersionReadyForTests } from '@/services/newVersionStatus';

const storage = vi.hoisted(() => ({
  status: 'disconnected' as string, store: null as object | null, error: null, remembered: null as boolean | null, hasConnectedBefore: false,
  connect: vi.fn(async () => {}), disconnect: vi.fn(async () => {}),
  restore: vi.fn(async () => false),
}));
vi.mock('@/contexts/StorageContext', () => ({ useStorage: () => storage }));

// Mutable so one test can exercise a user with no displayName/email, and so
// the #569 Dashboard-row tests can swap in an entitled uid.
let mockUser: { uid?: string; displayName?: string | null; email?: string | null } | null = {
  displayName: 'Nico',
  email: 'owner@example.com',
};
const signOut = vi.hoisted(() => vi.fn());
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: mockUser, signOut }),
}));
let mockLayout = 'spacious';
let mockHideLyrics = false;
vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    chartLayout: mockLayout, setChartLayout: vi.fn(),
    hideLyricsPreference: mockHideLyrics, setHideLyricsPreference: vi.fn(),
    metronomeAutoStart: false, setMetronomeAutoStart: vi.fn(),
    printNoteNames: false, setPrintNoteNames: vi.fn(),
    multiMeasureChords: false, setMultiMeasureChords: vi.fn(),
    listenService: 'youtube', setListenService: vi.fn(),
    mailingLists: undefined, setMailingListItem: vi.fn(),
    resetAllSongPreferences: vi.fn(),
  }),
}));
vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({
    groups: [{ id: 'g1', name: 'Swing Band', code: 'ABC', ownerId: 'u1' }],
    loading: false, loaded: true, error: null,
    createGroup: vi.fn(), joinGroup: vi.fn(), leaveGroup: vi.fn(),
    disbandGroup: vi.fn(), evictMember: vi.fn(), transferOwnership: vi.fn(),
    getMembers: vi.fn(), getUnsharePreview: vi.fn(), setLastUsedGroup: vi.fn(), refreshGroups: vi.fn(),
  }),
}));
// BandsSheet → GroupsSection and AccountSheet → MailingListsSettingsSection
// both reach ../firebase through this service, which throws
// auth/invalid-api-key under vitest with no real config.
vi.mock('@/services/userProfileService', () => ({
  getUserDisplayNames: vi.fn(async () => new Map<string, string>()),
}));
// Bundle redesign Task 11: the Publisher name row reads the hook, which reaches
// ../firebase; mock it so the CI env (no Firebase config) stays green.
const pub = vi.hoisted(() => ({
  state: { publisher: null as { slug: string; displayName?: string } | null, loading: false, error: null as string | null },
  claim: vi.fn<(slug: string, name: string) => Promise<void>>(async () => {}),
}));
vi.mock('@/hooks/usePublisher', () => ({
  usePublisher: () => ({ ...pub.state, claim: pub.claim }),
}));
// Render on device, Task 3.2: the Library updates block imports through
// useBundleImport, whose setlist writer reaches ../firebase.
vi.mock('@/contexts/SetlistContext', () => ({ useSetlists: () => ({ importSetlist: vi.fn() }) }));

afterEach(() => {
  cleanup();
  _resetNewVersionReadyForTests();
  window.history.replaceState({}, '', '/settings');
});

beforeEach(() => {
  mockUser = { displayName: 'Nico', email: 'owner@example.com' };
  mockLayout = 'spacious';
  mockHideLyrics = false;
  storage.status = 'disconnected';
  storage.store = null;
  storage.remembered = null;
  signOut.mockClear();
  pub.state = { publisher: null, loading: false, error: null };
  pub.claim.mockReset();
  pub.claim.mockResolvedValue(undefined);
});

function renderPage(overrides = {}, route = '/settings', switchOn = false) {
  const props = {
    instrumentLabel: 'Trumpet',
    onOpenInstrumentPicker: vi.fn(),
    catalog: [],
    ...overrides,
  };
  const tree = (p: typeof props) => (
    <RenderSwitchContext.Provider value={switchOn}>
      <BrowserRouter><SettingsPage {...p} /></BrowserRouter>
    </RenderSwitchContext.Provider>
  );
  window.history.replaceState({}, '', route);
  const view = render(tree(props));
  return { ...props, rerender: (more: object) => view.rerender(tree({ ...props, ...more })) };
}

/** The label of every row button on the page, in order (a SettingsRow's first inner span). */
const rowLabels = () => screen.getAllByRole('button')
  .map(b => b.querySelector('span > span')?.textContent)
  .filter(Boolean);

describe('SettingsPage (#410 A1)', () => {
  it('opens Library and storage when the app hands off a Settings OAuth return', () => {
    const onLibraryOpened = vi.fn();
    renderPage({ openLibraryOnMount: true, onLibraryOpened });
    expect(screen.getByRole('dialog', { name: 'Library and storage' })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Account' })).toBeNull();
    expect(onLibraryOpened).toHaveBeenCalledTimes(1);
  });

  it('calls onLibraryOpened once even when the page re-renders after the sheet opens', () => {
    const onLibraryOpened = vi.fn();
    const { rerender } = renderPage({ openLibraryOnMount: true, onLibraryOpened });
    rerender({ openLibraryOnMount: true, onLibraryOpened });
    rerender({ openLibraryOnMount: false, onLibraryOpened });
    expect(onLibraryOpened).toHaveBeenCalledTimes(1);
    // The sheet reaches Drive: the Storage section is the point of the return.
    expect(screen.getByRole('dialog', { name: 'Library and storage' })).toBeTruthy();
  });

  it('keeps every sheet closed when landing on Settings without an OAuth result', () => {
    renderPage();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows one identity line and exactly six rows in order, none for the metronome', () => {
    renderPage();
    expect(screen.getByText('Nico · owner@example.com')).toBeTruthy();
    expect(rowLabels()).toEqual(['Instrument', 'Chart Viewing Options', 'Bands', 'Library and storage', 'Account', 'About']);
    expect(screen.queryByText('Metronome Options')).toBeNull();
    expect(screen.queryByRole('button', { name: /Metronome/ })).toBeNull();
  });

  it('shows the build date as fine print below the identity line, at every width', () => {
    renderPage();
    const stamp = screen.getByTestId('settings-build-stamp');
    expect(stamp.textContent).toMatch(/^Built \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
    expect(stamp.className).not.toMatch(/hidden/);
    const heading = screen.getByRole('heading', { name: 'Settings' });
    const identity = screen.getByText('Nico · owner@example.com');
    expect(heading.compareDocumentPosition(identity) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(identity.compareDocumentPosition(stamp) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('puts the build date after the Drive line too when Drive is connected', () => {
    storage.status = 'connected';
    renderPage();
    const stamp = screen.getByTestId('settings-build-stamp');
    const identity = screen.getByText('Nico · owner@example.com');
    const drive = screen.getByText('Connected to Google Drive');
    expect(identity.compareDocumentPosition(drive) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(drive.compareDocumentPosition(stamp) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows an Apple relay account by name and "Signed in with Apple" (#628)', () => {
    mockUser = { displayName: 'Eric', email: 'x7q2abc9de@privaterelay.appleid.com' };
    renderPage();
    expect(screen.getByText('Eric · Signed in with Apple')).toBeTruthy();
    expect(screen.queryByText(/privaterelay/)).toBeNull();
  });

  it('retires the old rows and disclosures', () => {
    renderPage();
    expect(screen.queryByText(/Signed in as/)).toBeNull();
    expect(screen.queryByText('Updated Charts')).toBeNull();
    expect(screen.queryByText('Advanced')).toBeNull();
    expect(screen.queryByText('Email')).toBeNull();
    // Feedback lives in the app's floating button and every public page's
    // footer; the tour and What's new rows went with the About sheet.
    expect(screen.queryByText('Send feedback')).toBeNull();
    expect(screen.queryByText('Tour the features')).toBeNull();
    expect(screen.queryByText("What's new")).toBeNull();
  });

  it('opens the public About page from the About row, with no badge and no sheet', () => {
    renderPage();
    const row = screen.getByRole('button', { name: /^About/ });
    expect(row.textContent).not.toMatch(/\d+ new/i);
    fireEvent.click(row);
    expect(window.location.pathname).toBe('/about');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('never exposes a button whose accessible name is exactly "Chart Options"', () => {
    renderPage();
    // The viewer's key chip owns that name (PDFViewer.tsx:1105) and six e2e
    // specs select it by exact match. The settings row carries label +
    // summary, so it is reachable only by the looser name.
    expect(screen.queryByRole('button', { name: 'Chart Options' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Chart Viewing Options' })).toBeNull();
  });

  it('shows live summaries on the rows', () => {
    renderPage();
    expect(screen.getByText('Note names off · Chords every bar · YouTube')).toBeTruthy();
    expect(screen.getByText('Swing Band')).toBeTruthy();
    expect(screen.getByText('Publisher name · email updates · sign out')).toBeTruthy();
    // The default account is signed in and off the render switch.
    expect(screen.getByText('Google Drive · offline charts')).toBeTruthy();
    expect(screen.getByText('Who makes it · How it works · Privacy · Terms')).toBeTruthy();
  });

  // The page itself is rows only: the device blocks moved into the Library and
  // storage sheet, and Publisher name into Account.
  it('shows no Offline charts, Library updates, Publisher name or Appearance block on the page', () => {
    storage.status = 'connected';
    storage.store = {};
    renderPage({}, '/settings', true);
    expect(screen.queryByRole('region', { name: 'Offline charts' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Library updates' })).toBeNull();
    expect(screen.queryByText('Offline charts')).toBeNull();
    expect(screen.queryByText('Publisher name')).toBeNull();
    expect(screen.queryByText('Google Drive connected')).toBeNull();
    expect(screen.queryByRole('radiogroup', { name: 'Appearance' })).toBeNull();
  });

  it('opens the Library and storage sheet from its row and closes it', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /^Library and storage/ }));
    const sheet = screen.getByRole('dialog', { name: 'Library and storage' });
    const offline = within(sheet).getByRole('region', { name: 'Offline charts' });
    await waitFor(() => expect(offline.textContent).not.toContain('Checking this device'));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  describe('Library and storage summary', () => {
    // The Drive allowlist is gone: the row names Google Drive for any signed-in account.
    it('names Google Drive and offline charts for an account that was never on the list, off the switch', () => {
      mockUser = { displayName: 'Dana', email: 'dana@example.com' };
      renderPage();
      expect(screen.getByText('Google Drive · offline charts')).toBeTruthy();
    });

    it('names Google Drive for an account with no email (some Apple sign-ins)', () => {
      mockUser = { uid: 'apple-no-email', displayName: null, email: null };
      renderPage();
      expect(screen.getByText('Google Drive · offline charts')).toBeTruthy();
    });

    it('names only Offline charts with nobody signed in', () => {
      mockUser = null;
      renderPage();
      expect(screen.getByRole('button', { name: /^Library and storage/ }).textContent).toContain('Offline charts');
      expect(screen.queryByText('Google Drive · offline charts')).toBeNull();
    });

    it('names Google Drive, library updates and offline charts on the switch with Drive connected', () => {
      storage.status = 'connected';
      storage.store = {};
      renderPage({}, '/settings', true);
      expect(screen.getByText('Google Drive · library updates · offline charts')).toBeTruthy();
    });
  });

  it('puts Publisher name in the Account sheet', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /^Account/ }));
    expect(within(screen.getByRole('dialog', { name: 'Account' })).getByText('Publisher name')).toBeTruthy();
  });

  it('shows the Appearance choice inside the Chart Viewing Options sheet', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /^Chart Viewing Options/ }));
    const sheet = screen.getByRole('dialog', { name: 'Chart Viewing Options' });
    const group = within(sheet).getByRole('radiogroup', { name: 'Appearance' });
    expect(Array.from(group.querySelectorAll('[role="radio"]'), r => r.textContent)).toEqual(['Paper', 'Studio', 'System']);
  });

  // #569: the dashboard was reachable only by typing /dashboard.
  describe('Dashboard row (#569)', () => {
    // Nico's uid, from DASHBOARD_UIDS in dashboardShared.ts. Hard-coded on
    // purpose: importing the constant would let a bad edit to the allowlist
    // move this test's goalposts with it.
    const ENTITLED_UID = 'KzlTHsP7Q9YPiRPv7QkgT30S03X2';

    it('is hidden for an account that is not entitled', () => {
      mockUser = { uid: 'someone-else', displayName: 'Dana', email: 'dana@example.com' };
      renderPage();
      expect(screen.queryByText('Dashboard')).toBeNull();
      expect(screen.queryByRole('button', { name: /Dashboard/ })).toBeNull();
    });

    it('is hidden when there is no signed-in user', () => {
      mockUser = null;
      renderPage();
      expect(screen.queryByText('Dashboard')).toBeNull();
    });

    it('shows for an entitled account, below the six standing rows', () => {
      mockUser = { uid: ENTITLED_UID, displayName: 'Nico', email: 'owner@example.com' };
      renderPage();
      expect(screen.getByText('Dashboard')).toBeTruthy();
      expect(screen.getByText('Usage, people, errors')).toBeTruthy();
      expect(rowLabels()).toEqual([
        'Instrument', 'Chart Viewing Options',
        'Bands', 'Library and storage', 'Account', 'About', 'Dashboard',
      ]);
    });

    it('navigates to /dashboard instead of opening a sheet', () => {
      mockUser = { uid: ENTITLED_UID, displayName: 'Nico', email: 'owner@example.com' };
      renderPage();
      fireEvent.click(screen.getByRole('button', { name: /Dashboard/ }));
      expect(window.location.pathname).toBe('/dashboard');
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  // #557: switching test accounts meant hunting for Sign Out inside Account.
  describe('Sign Out on the page (#557)', () => {
    it('is the last button on the page and calls the same signOut', () => {
      renderPage();
      const buttons = screen.getAllByRole('button');
      expect(buttons[buttons.length - 1].textContent).toBe('Sign Out');
      fireEvent.click(screen.getByRole('button', { name: 'Sign Out' }));
      expect(signOut).toHaveBeenCalledTimes(1);
    });

    it('keeps the one inside Account', () => {
      renderPage();
      fireEvent.click(screen.getByRole('button', { name: /^Account/ }));
      expect(screen.getAllByRole('button', { name: 'Sign Out' })).toHaveLength(2);
    });

    it('is absent with no signed-in user', () => {
      mockUser = null;
      renderPage();
      expect(screen.queryByRole('button', { name: 'Sign Out' })).toBeNull();
    });
  });

  // #557: which account has Drive connected, at a glance.
  describe('Drive-connected badge (#557)', () => {
    it('shows when the Drive connection is live', () => {
      storage.status = 'connected';
      renderPage();
      expect(screen.getByText('Connected to Google Drive')).toBeTruthy();
    });

    it.each(['disconnected', 'connecting', 'unconfigured'])('shows nothing while the status is %s', (status) => {
      storage.status = status;
      renderPage();
      expect(screen.queryByText('Connected to Google Drive')).toBeNull();
    });

    it('shows nothing for a remembered but not live connection', () => {
      storage.status = 'disconnected';
      storage.remembered = true;
      renderPage();
      expect(screen.queryByText('Connected to Google Drive')).toBeNull();
    });
  });

  it('delegates the Instrument row to the existing picker', () => {
    const props = renderPage();
    fireEvent.click(screen.getByRole('button', { name: /Instrument/ }));
    expect(props.onOpenInstrumentPicker).toHaveBeenCalledTimes(1);
  });

  it('opens and closes a sheet', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /Chart Viewing Options/ }));
    expect(screen.getByText('Print note names above the staff')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByText('Print note names above the staff')).toBeNull();
  });

  // #987: the two new preferences reach the Chart Viewing Options summary.
  it('adds the layout and hide-lyrics segments to the Chart Viewing Options summary only when set', () => {
    const row = () => screen.getByRole('button', { name: /^Chart Viewing Options/ }).textContent ?? '';
    renderPage();
    expect(row()).toContain('Note names off · Chords every bar · YouTube');
    expect(row()).not.toContain('layout');
    expect(row()).not.toContain('Lyrics hidden');
    cleanup();
    mockLayout = 'compact';
    mockHideLyrics = true;
    renderPage();
    expect(row()).toContain('Note names off · Chords every bar · Compact layout · Lyrics hidden · YouTube');
  });

  it('omits the identity paragraph entirely when there is no name or email', () => {
    mockUser = { displayName: null, email: null };
    renderPage();
    expect(document.body.querySelector('p.text-ink-muted.mt-1')).toBeNull();
  });
});

describe('SettingsPage newer-version line', () => {
  it('shows nothing about a newer version at load', () => {
    renderPage();
    expect(screen.queryByTestId('new-version-line')).toBeNull();
  });

  it('shows the line, with its Reload button, under the build stamp once a newer version is ready', () => {
    renderPage();
    act(() => markNewVersionReady());
    const line = screen.getByTestId('new-version-line');
    expect(line.textContent).toContain('A newer version of MusicForge is ready.');
    expect(within(line).getByRole('button', { name: 'Reload' })).toBeTruthy();
    const stamp = screen.getByTestId('settings-build-stamp');
    expect(stamp.parentElement!.contains(line)).toBe(true);
    expect(stamp.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
