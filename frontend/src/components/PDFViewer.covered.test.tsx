// @vitest-environment happy-dom
//
// #841: when the Groove Sync follower view comes up over the PDF viewer
// (`covered` turns true), the viewer closes what it has open. #830 made the
// root inert, but Add to Setlist and the note panel are portaled to the
// floating host, outside that root and above the follower view (z-85/z-80
// over z-50), so one opened while the follower view was minimized stayed up,
// focusable, over it after the auto-return. The set that closes is pinned in
// metronomeDismissLogic.test.ts; this pins the wiring. Mock scaffold follows
// PDFViewer.addToSetlist.test.tsx, the setlist seam PDFViewer.download.test.tsx.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import type { PdfMetadata } from '@/types/app';
import type { MetronomeState } from './Metronome';
import type { Setlist } from '@/types/setlist';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setlistState.value = { setlist: null, loading: false };
});

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' } }),
}));

vi.mock('react-pdf', () => ({
  Document: ({ children }: { children?: React.ReactNode }) => <div data-testid="pdf-doc">{children}</div>,
  Page: () => <div data-testid="pdf-page" />,
  pdfjs: { GlobalWorkerOptions: {} },
}));

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ metronomeAutoStart: false }),
}));

const setlistState = vi.hoisted(() => ({
  value: { setlist: null as unknown, loading: false },
}));

const FRIDAY: Setlist = {
  id: 'sl-1',
  name: 'Friday Gig',
  ownerId: 'u1',
  shares: [],
  createdAt: new Date(),
  updatedAt: new Date(),
  items: [{ id: 'item-1', songTitle: 'Test Song', position: 0, notes: 'skip the second chorus' }],
} as unknown as Setlist;

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({
    setlists: [FRIDAY],
    loading: false,
    addItem: vi.fn(),
    createSetlist: vi.fn(),
    updateItemNotes: vi.fn(),
  }),
  useSetlist: () => setlistState.value,
}));

vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({ groups: [] }),
}));

vi.mock('@/services/api', () => ({
  api: { setPersonalRenderParams: vi.fn(), updateSongMetadata: vi.fn() },
}));

vi.mock('@/contexts/GrooveSyncContext', () => ({
  useGrooveSync: () => ({
    isLeading: false,
    leadingGroupId: null,
    leaderTakeoverName: null,
    shareSong: vi.fn(),
    stopSharing: vi.fn(),
    syncPage: vi.fn(),
    dismissTakeoverToast: vi.fn(),
    getSessionForGroup: vi.fn(() => null),
  }),
}));

function baseMetronome(): MetronomeState {
  return {
    isPlaying: false,
    currentBeat: 0,
    totalBeatsPlayed: 0,
    songBeatsPlayed: 0,
    songMeasure: 0,
    isCountingIn: false,
    countInBeatsRemaining: 0,
    currentCountInBeat: -1,
    countInBars: 0,
    bpm: 120,
    timeSignature: '4/4',
    beatsPerMeasure: 4,
    soundType: 'woodBlock',
    subdivisionFeel: 'straight',
    volume: 0.8,
    visualIntensity: 'moderate',
    beatLevels: ['accent', 'normal', 'normal', 'normal'],
    tempoStyle: null,
    catalogBpm: 120,
    catalogTimeSig: '4/4',
    hasUserOverride: false,
    tempoLoaded: true,
    sessionActive: false,
    setBpm: vi.fn(),
    adjustBpm: vi.fn(),
    setTimeSignature: vi.fn(),
    setSoundType: vi.fn(),
    setSubdivisionFeel: vi.fn(),
    setVolume: vi.fn(),
    setVisualIntensity: vi.fn(),
    setCountInBars: vi.fn(),
    cycleBeatLevel: vi.fn(),
    toggle: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    tap: vi.fn(),
    endSession: vi.fn(),
    resetToDefaults: vi.fn(),
    loadSongTempo: vi.fn(),
    songChanged: vi.fn(),
    syncFromRendition: vi.fn(), visualActive: false, startPreview: vi.fn(),
  };
}

vi.mock('./Metronome', async () => {
  const actual = await vi.importActual<typeof import('./Metronome')>('./Metronome');
  return {
    ...actual,
    useMetronome: () => baseMetronome(),
    MetronomeOverlay: () => null,
  };
});

const METADATA: PdfMetadata = {
  songTitle: 'Test Song',
  songID: 'song-1',
  key: 'c',
  defaultKey: 'c',
  clef: 'treble',
  cached: true,
  generationTimeMs: 0,
  format: 'standard',
};

const SETLIST_NAV = {
  setlistId: 'sl-1',
  itemId: 'item-1',
  currentIndex: 0,
  totalSongs: 1,
  onPrevSong: vi.fn(),
  onNextSong: vi.fn(),
};

type Props = Partial<React.ComponentProps<typeof PDFViewer>>;

function viewer(props: Props = {}) {
  return <PDFViewer pdfUrl="https://s3.example.com/chart.pdf" metadata={METADATA} onClose={vi.fn()} {...props} />;
}

const root = (container: HTMLElement) => container.querySelector('[data-ground="studio"]') as HTMLElement;
const addToSetlistDialog = () => screen.queryByRole('dialog', { name: 'Add to Setlist' });
const notePanel = () => document.querySelector('[data-note-panel].fixed') as HTMLElement | null;

function openAddToSetlist() {
  fireEvent.click(screen.getByRole('button', { name: 'Add to Setlist' }));
  const dialog = addToSetlistDialog()!;
  expect(dialog).not.toBeNull();
  // useDialogChrome moved focus into it: the state the bug left behind.
  expect(dialog.contains(document.activeElement)).toBe(true);
  return dialog;
}

function openNotePanel() {
  fireEvent.click(screen.getByLabelText('More options'));
  const button = screen.getAllByLabelText('Notes about this song')[0];
  fireEvent.mouseDown(button);
  fireEvent.click(button);
  const panel = notePanel()!;
  expect(panel).not.toBeNull();
  return panel;
}

describe('PDFViewer closes its surfaces when the follower view covers it (#841)', () => {
  it('Add to Setlist (portaled, above the follower view) closes, and focus is not left in it or the root', () => {
    const { container, rerender } = render(viewer({ covered: false }));
    const dialog = openAddToSetlist();
    rerender(viewer({ covered: true }));
    // MUTATION GUARD: drop useCloseSurfacesOnCover and the modal stays up
    // over the follower view, holding focus.
    expect(addToSetlistDialog()).toBeNull();
    expect(dialog.contains(document.activeElement)).toBe(false);
    expect(root(container).contains(document.activeElement)).toBe(false);
    expect(root(container).hasAttribute('inert')).toBe(true);
  });

  it('the note panel (portaled) closes', () => {
    setlistState.value = { setlist: FRIDAY, loading: false };
    const { rerender } = render(viewer({ covered: false, setlistNav: SETLIST_NAV }));
    const panel = openNotePanel();
    rerender(viewer({ covered: true, setlistNav: SETLIST_NAV }));
    expect(notePanel()).toBeNull();
    expect(panel.contains(document.activeElement)).toBe(false);
  });

  it('nothing reappears when the follower view is minimized again', () => {
    const { rerender } = render(viewer({ covered: false }));
    openAddToSetlist();
    rerender(viewer({ covered: true }));
    rerender(viewer({ covered: false }));
    expect(addToSetlistDialog()).toBeNull();
  });

  it('uncovered (following, follower view minimized), an open modal survives a rerender', () => {
    const { rerender } = render(viewer({ covered: false }));
    openAddToSetlist();
    rerender(viewer({ covered: false, isFollowing: true, showFollowerView: false }));
    expect(addToSetlistDialog()).not.toBeNull();
  });

  it('covered at mount, then minimized: a modal opened after that stays open (only the rising edge closes)', () => {
    const { rerender } = render(viewer({ covered: true }));
    rerender(viewer({ covered: false }));
    openAddToSetlist();
    rerender(viewer({ covered: false }));
    expect(addToSetlistDialog()).not.toBeNull();
  });
});

// Final review fix 4 (#886): the setlist notice is text only. On a phone its
// dock sits over the Chart Options modal's buttons, so it must let taps through.
describe('PDFViewer setlist notice dock', () => {
  it('does not intercept taps', () => {
    render(viewer({ notice: { text: 'Updated All of Me in Smoke 2.', tone: 'ink' } }));
    const dock = screen.getByTestId('setlist-notice-dock');
    expect(dock.textContent).toContain('Updated All of Me in Smoke 2.');
    expect(dock.className).toContain('pointer-events-none');
  });
});
