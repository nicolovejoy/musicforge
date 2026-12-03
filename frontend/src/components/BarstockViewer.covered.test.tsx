// @vitest-environment happy-dom
//
// #841: when the Groove Sync follower view comes up over the BarStock viewer
// (`covered` turns true), the viewer closes what it has open. #830 made the
// root inert, but Add to Setlist and the note panel are portaled to the
// floating host, outside that root and above the follower view, so one
// opened while the follower view was minimized stayed up, focusable, over it
// after the auto-return. The set that closes is pinned in
// metronomeDismissLogic.test.ts; this pins the wiring. Mock scaffold follows
// BarstockViewer.setlistNote.test.tsx.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BarstockViewer } from './BarstockViewer';
import type { Setlist, SetlistItem } from '@/types/setlist';
import type { SetlistNavigation } from '@/types/app';

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    metronomeAutoStart: false,
    barstockWrittenPitch: true,
    metronomePreview: undefined,
    loading: false,
    getBarstockDefaults: () => undefined,
    setBarstockDefaults: vi.fn(async () => {}),
    getPreferredKey: (_song: string, defaultKey: string) => defaultKey,
    printNoteNames: false,
    setPrintNoteNames: vi.fn(async () => {}),
    multiMeasureChords: false,
    setMultiMeasureChords: vi.fn(async () => {}),
  }),
}));

const setlistState = vi.hoisted(() => ({
  value: { setlist: null as unknown, loading: false },
}));

const ITEMS = [
  { id: 'item-1', songTitle: 'All of Me', position: 0, notes: 'skip the second chorus' },
] as unknown as SetlistItem[];
const FRIDAY = {
  id: 'sl-1', name: 'Friday Gig', ownerId: 'u1', shares: [], createdAt: new Date(), updatedAt: new Date(), items: ITEMS,
} as Setlist;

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

vi.mock('@/services/chartOptionsRegistry', () => ({
  getChartOptionsRegistry: () => Promise.resolve({ options: [], choices: [] }),
}));
vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [] }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
vi.mock('@/services/chartOpenWatch', () => ({ markChartRendered: vi.fn(), markChartClosed: vi.fn() }));
vi.mock('@/services/api', () => ({
  api: { setPersonalRenderParams: vi.fn(), updateSongMetadata: vi.fn() },
  setPersonalRenderParams: vi.fn(),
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
    updatePlayhead: vi.fn(),
  }),
}));

const CHART = 'Title: All of Me\nKey: C\n\n[A]\n| C | C | E7 | E7 |\n^ You took my heart';

let observers: Array<() => void> = [];
class FakeResizeObserver {
  private cb: () => void;
  constructor(cb: () => void) { this.cb = cb; }
  observe() { observers.push(this.cb); }
  disconnect() { observers = observers.filter(o => o !== this.cb); }
  unobserve() {}
}

const original = { w: window.innerWidth, h: window.innerHeight };
function setViewport(w: number, h: number) {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true });
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true, writable: true });
}

beforeEach(() => {
  observers = [];
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    let width = 0;
    let height = 0;
    if (this.getAttribute('data-testid') === 'barstock-paged-body') {
      width = window.innerWidth;
      height = window.innerHeight;
    } else if (this.hasAttribute('data-block')) {
      height = 200;
    }
    return { x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height, toJSON: () => ({}) } as DOMRect;
  });
  setViewport(1024, 768);
  setlistState.value = { setlist: FRIDAY, loading: false };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setlistState.value = { setlist: null, loading: false };
  setViewport(original.w, original.h);
});

const nav: SetlistNavigation = {
  setlistId: 'sl-1',
  itemId: 'item-1',
  currentIndex: 0,
  totalSongs: 1,
  onPrevSong: vi.fn(),
  onNextSong: vi.fn(),
};

type Props = Partial<React.ComponentProps<typeof BarstockViewer>>;

function viewer(props: Props = {}) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <BarstockViewer
        chartContent={CHART}
        songTitle="All of Me"
        songID="song-1"
        defaultKey="C"
        tempoBpm={null}
        tempoStyle={null}
        timeSignature={null}
        composer={null}
        setlistNav={nav}
        onClose={vi.fn()}
        {...props}
      />
    </QueryClientProvider>
  );
}

function renderChart(props: Props = {}) {
  const result = render(viewer(props));
  act(() => { observers.forEach(cb => cb()); });
  return result;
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
  // bandNote's default home is the ⋯ menu.
  fireEvent.click(screen.getByRole('button', { name: 'More options' }));
  fireEvent.click(screen.getByRole('button', { name: 'Notes about this song' }));
  const panel = notePanel()!;
  expect(panel).not.toBeNull();
  // Focus it the way a reader reaching for the editor would.
  act(() => { (panel.querySelector('button') as HTMLButtonElement).focus(); });
  expect(panel.contains(document.activeElement)).toBe(true);
  return panel;
}

describe('BarstockViewer closes its surfaces when the follower view covers it (#841)', () => {
  it('Add to Setlist (portaled, above the follower view) closes, and focus is not left in it or the root', () => {
    const { container, rerender } = renderChart({ covered: false });
    const dialog = openAddToSetlist();
    rerender(viewer({ covered: true }));
    // MUTATION GUARD: drop useCloseSurfacesOnCover and the modal stays up
    // over the follower view, holding focus.
    expect(addToSetlistDialog()).toBeNull();
    expect(dialog.contains(document.activeElement)).toBe(false);
    expect(root(container).contains(document.activeElement)).toBe(false);
    expect(root(container).hasAttribute('inert')).toBe(true);
  });

  it('the note panel (portaled) closes, and focus is not left in it', () => {
    const { container, rerender } = renderChart({ covered: false });
    const panel = openNotePanel();
    rerender(viewer({ covered: true }));
    expect(notePanel()).toBeNull();
    expect(panel.contains(document.activeElement)).toBe(false);
    expect(root(container).contains(document.activeElement)).toBe(false);
  });

  it('nothing reappears when the follower view is minimized again', () => {
    const { rerender } = renderChart({ covered: false });
    openNotePanel();
    rerender(viewer({ covered: true }));
    rerender(viewer({ covered: false }));
    expect(notePanel()).toBeNull();
  });

  it('uncovered (following, follower view minimized), open surfaces survive a rerender', () => {
    const { rerender } = renderChart({ covered: false });
    openAddToSetlist();
    rerender(viewer({ covered: false, isFollowing: true, showFollowerView: false }));
    expect(addToSetlistDialog()).not.toBeNull();
  });

  it('covered at mount, then minimized: a panel opened after that stays open (only the rising edge closes)', () => {
    const { rerender } = renderChart({ covered: true });
    rerender(viewer({ covered: false }));
    openNotePanel();
    rerender(viewer({ covered: false }));
    expect(notePanel()).not.toBeNull();
  });
});

// Final review fix 4 (#886): the setlist notice is text only. On a phone its
// dock sits over the Chart Options modal's buttons, so it must let taps through.
describe('BarstockViewer setlist notice dock', () => {
  it('does not intercept taps', () => {
    render(viewer({ notice: { text: 'Updated All of Me in Smoke 2.', tone: 'ink' } }));
    const dock = screen.getByTestId('setlist-notice-dock');
    expect(dock.textContent).toContain('Updated All of Me in Smoke 2.');
    expect(dock.className).toContain('pointer-events-none');
  });
});
