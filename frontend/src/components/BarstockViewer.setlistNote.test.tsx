// @vitest-environment happy-dom
//
// #742: the "Setlist note" control and panel in the paged BarStock viewer —
// the PDF viewer's surface, from shared code. The decisions (gate, label,
// icon state) are pinned in setlistNoteLogic.test.ts; what is pinned here is
// the wiring in THIS viewer: the control's two homes (⋯ by default, the row
// when promoted), the reader gate, the panel's dismissals, the auto-hide
// guard, the page-through write target (ruling 3) and the lost-draft paths
// (ruling 5, #738 item 4). Mock scaffold follows BarstockViewer.paged.test.tsx
// with the mutable setlist seam from SongNoteBadge.viewers.test.tsx.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BarstockViewer } from './BarstockViewer';
import { NAV_HIDE_MS } from './pdfViewerLogic';
import { AUTOSAVE_DELAY_MS } from './songNoteAutosaveLogic';
import { NOTE_TIER_LABELS } from '@/services/gigNotesLogic';
import { resetGigNoteFailures } from '@/services/gigNoteFailures';
import type { Setlist, SetlistItem } from '@/types/setlist';
import type { SetlistNavigation } from '@/types/app';
import { textboxes } from '@/test/textboxes';

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    metronomeAutoStart: false,
    // #197: default on; with no instrument prop the viewer still draws concert.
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
  updateItemNotes: vi.fn<(setlistId: string, itemId: string, notes: string | null) => Promise<void>>(),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({
    setlists: [],
    loading: false,
    addItem: vi.fn(),
    createSetlist: vi.fn(),
    updateItemNotes: setlistState.updateItemNotes,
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
const NEXT_CHART = 'Title: Next Song\nKey: F\n\n[A]\n| F | Bb | C7 | F |';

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
    } else if (this.style.visibility === 'hidden' && (this.querySelector('.sb-head') || this.querySelector('.sb-foot'))) {
      height = 40;
    }
    return { x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height, toJSON: () => ({}) } as DOMRect;
  });
  setViewport(1024, 768);
  setlistState.updateItemNotes.mockReset();
  setlistState.updateItemNotes.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setlistState.value = { setlist: null, loading: false };
  resetGigNoteFailures();
  setViewport(original.w, original.h);
});

/** Put a two-item setlist behind `useSetlist`; `notes` is item-1's note. */
function seedSetlist(notes: string | null, ownerId = 'u1', nextNotes: string | null = null) {
  const items = [
    { id: 'item-1', songTitle: 'All of Me', position: 0, notes },
    { id: 'item-2', songTitle: 'Next Song', position: 1, notes: nextNotes },
  ] as unknown as SetlistItem[];
  setlistState.value = {
    setlist: { id: 'sl-1', name: 'Friday Gig', ownerId, shares: [], createdAt: new Date(), updatedAt: new Date(), items } as Setlist,
    loading: false,
  };
}

const nav = (itemId = 'item-1', over: Partial<SetlistNavigation> = {}): SetlistNavigation => ({
  setlistId: 'sl-1',
  itemId,
  currentIndex: itemId === 'item-1' ? 0 : 1,
  totalSongs: 2,
  onPrevSong: vi.fn(),
  onNextSong: vi.fn(),
  ...over,
});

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
        setlistNav={nav()}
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

const more = () => screen.getByRole('button', { name: 'More options' });
const openMenu = () => fireEvent.click(more());
const menuItem = (label = 'Add a note about this song') => screen.getByRole('button', { name: label });
const panel = () => document.querySelector('[data-note-panel].fixed') as HTMLElement | null;
const badge = () => screen.queryByTestId('song-note-badge');
const toolbar = () => screen.getByTestId('barstock-toolbar');
const anyNoteControl = () => [
  ...screen.queryAllByLabelText(/note about this song/i),
  ...screen.queryAllByText('Setlist note'),
];

/** The owner's path from ⋯ to an open editor holding `text`. */
function typeInPanel(text: string) {
  openMenu();
  fireEvent.click(menuItem());
  fireEvent.click(screen.getByLabelText('Add a setlist note for this song'));
  fireEvent.change(screen.getByLabelText('Setlist note for this song in this setlist'), { target: { value: text } });
}

describe('BarstockViewer paged: the Setlist note control (#742)', () => {
  it('lives in ⋯ (the row is fixed, the note is menu-only) and opens the panel from there', () => {
    seedSetlist(null);
    renderChart();
    expect(within(toolbar()).queryByLabelText(/note about this song/i)).toBeNull();
    openMenu();
    const item = menuItem();
    expect(item.textContent).toContain('Setlist note');
    fireEvent.click(item);
    expect(more().getAttribute('aria-expanded')).toBe('false');
    expect(panel()).not.toBeNull();
    expect(screen.getByText(NOTE_TIER_LABELS.band)).toBeTruthy();
    // The panel names the song: it is detached from the toolbar that shows the title.
    expect(within(panel()!).getByText('All of Me')).toBeTruthy();
    // It does not open straight into the editor (readers need a safe view).
    expect(screen.getByLabelText('Add a setlist note for this song')).toBeTruthy();
    expect(textboxes()).toHaveLength(0);
  });

  it('the icon says has / none / unknown, never claiming a state the store cannot know', () => {
    seedSetlist('skip the second chorus');
    const view = renderChart();
    openMenu();
    expect(screen.getByLabelText('Notes about this song')).toBeTruthy();

    seedSetlist(null);
    view.rerender(viewer());
    expect(screen.getByLabelText('Add a note about this song')).toBeTruthy();

    setlistState.value = { setlist: null, loading: true };
    view.rerender(viewer());
    // The ⋯ opened above is still open: the loading case is judged inside it
    // (a second openMenu() would close it and pass vacuously).
    expect(more().getAttribute('aria-expanded')).toBe('true');
    expect(anyNoteControl()).toEqual([]);
  });

  it('#603: a reader with no note sees no control, in the row or in the open ⋯', () => {
    seedSetlist(null, 'owner-elsewhere');
    renderChart();
    expect(anyNoteControl()).toEqual([]);
    openMenu();
    expect(anyNoteControl()).toEqual([]);
  });

  it('#603: a reader with a note gets the control and a read-only panel', () => {
    seedSetlist('skip the second chorus', 'owner-elsewhere');
    renderChart();
    openMenu();
    fireEvent.click(menuItem('Notes about this song'));
    expect(within(panel()!).getByText('skip the second chorus')).toBeTruthy();
    expect(screen.queryByLabelText('Edit the setlist note for this song')).toBeNull();
    expect(screen.queryByLabelText('Add a setlist note for this song')).toBeNull();
    expect(textboxes()).toHaveLength(0);
  });

  it('catalog browse (no setlist target): no control, no panel', () => {
    seedSetlist('skip the second chorus');
    renderChart({ setlistNav: undefined });
    openMenu();
    expect(anyNoteControl()).toEqual([]);
    expect(panel()).toBeNull();
  });

  it('catalog paging (setlistNav with no setlist id) is browse too', () => {
    seedSetlist('skip the second chorus');
    renderChart({ setlistNav: nav('item-1', { setlistId: undefined, itemId: undefined }) });
    openMenu();
    expect(anyNoteControl()).toEqual([]);
  });

  it('while following a Groove Sync session the owner keeps the control, as in the PDF viewer', () => {
    seedSetlist(null);
    renderChart({ isFollowing: true });
    openMenu();
    expect(menuItem()).toBeTruthy();
  });
});

describe('BarstockViewer paged: how the note panel closes (#742)', () => {
  it('Escape closes the panel, not the viewer; Space under it is swallowed', () => {
    seedSetlist('skip the second chorus');
    const onClose = vi.fn();
    renderChart({ onClose });
    openMenu();
    fireEvent.click(menuItem('Notes about this song'));
    expect(panel()).not.toBeNull();
    act(() => {
      screen.getByText(NOTE_TIER_LABELS.band).focus();
      fireEvent.keyDown(window, { key: ' ' });
    });
    expect(panel()).not.toBeNull();
    act(() => { fireEvent.keyDown(window, { key: 'Escape' }); });
    // MUTATION GUARD: leave the panel out of `modalOpen` and Escape closes
    // the chart instead, mid-song.
    expect(panel()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a pointerdown on the page closes it and the viewer stays; one inside it does not', () => {
    seedSetlist('skip the second chorus');
    const onClose = vi.fn();
    renderChart({ onClose });
    openMenu();
    fireEvent.click(menuItem('Notes about this song'));
    fireEvent.pointerDown(within(panel()!).getByText('skip the second chorus'));
    expect(panel()).not.toBeNull();
    fireEvent.pointerDown(screen.getByTestId('barstock-paged-body'));
    expect(panel()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    // The tap's click follows and is swallowed (#676): consume it here.
    fireEvent.click(screen.getByTestId('barstock-paged-body'));
  });

  it('the X closes it; the badge stands down while it is open and comes back after', () => {
    seedSetlist('skip the second chorus');
    renderChart();
    expect(badge()).toBeTruthy();
    openMenu();
    fireEvent.click(menuItem('Notes about this song'));
    expect(badge()).toBeNull();
    fireEvent.click(screen.getByLabelText('Close the note panel'));
    expect(panel()).toBeNull();
    expect(badge()).toBeTruthy();
  });

  it('the toolbar does not auto-hide while the panel is open — typing fires no page interaction', () => {
    vi.useFakeTimers();
    seedSetlist('skip the second chorus');
    renderChart();
    act(() => { openMenu(); });
    act(() => { fireEvent.click(menuItem('Notes about this song')); });
    expect(toolbar().className).toContain('opacity-100');
    act(() => { vi.advanceTimersByTime(NAV_HIDE_MS + 100); });
    // MUTATION GUARD: leave the panel out of the auto-hide guard and the
    // toolbar fades out from under an open editor.
    expect(toolbar().className).toContain('opacity-100');
    expect(panel()).not.toBeNull();
  });

  it('is portaled to <body>, as a sibling of the viewer root, not inside the toolbar', () => {
    seedSetlist('skip the second chorus');
    renderChart();
    openMenu();
    fireEvent.click(menuItem('Notes about this song'));
    const p = panel()!;
    expect(p.parentElement).toBe(document.body);
    expect(p.closest('[data-viewer-toolbar]')).toBeNull();
    // Translucent chrome over the chart (docs/decisions.md 2026-09-18).
    expect(p.className).toContain('bg-black/25');
    expect(p.className).not.toMatch(/\bbg-(surface|deep|chrome)\b/);
  });
});

describe('BarstockViewer paged: the page-through write target (ruling 3)', () => {
  it('a debounced write typed on one setlist item lands on THAT item when Next song swaps the chart before it fires', async () => {
    vi.useFakeTimers();
    seedSetlist(null);
    const view = renderChart();
    typeInPanel('smoke 742');
    expect(setlistState.updateItemNotes).not.toHaveBeenCalled();

    // Next song: the setlist nav carries item-2 and the chart is another song.
    // Nothing has advanced a timer since the keystroke, so a write present
    // after this swap was caused by the swap, not the debounce.
    act(() => {
      view.rerender(viewer({ chartContent: NEXT_CHART, songTitle: 'Next Song', songID: 'song-2', setlistNav: nav('item-2') }));
    });
    expect(setlistState.updateItemNotes.mock.calls).toEqual([['sl-1', 'item-1', 'smoke 742']]);
    // The panel opened for the previous song does not stay up over the next.
    expect(panel()).toBeNull();

    await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS * 2); });
    // MUTATION GUARD: address the write by "the item on screen now" and a
    // second call lands "smoke 742" on item-2.
    expect(setlistState.updateItemNotes.mock.calls).toEqual([['sl-1', 'item-1', 'smoke 742']]);
    expect(setlistState.updateItemNotes.mock.calls.some(([, itemId]) => itemId === 'item-2')).toBe(false);
  });
});

describe('BarstockViewer paged: the lost-draft warning (ruling 5, #738 item 4)', () => {
  it('ownership lost mid-edit: the open panel says the edit was not saved, and no write goes out', () => {
    vi.useFakeTimers();
    seedSetlist(null);
    const view = renderChart();
    typeInPanel('unsaved draft');

    seedSetlist(null, 'owner-elsewhere');
    act(() => { view.rerender(viewer()); });
    act(() => { vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 2); });

    expect(screen.getByText('Your unsaved edit was not saved — you no longer own this setlist.')).toBeTruthy();
    expect(textboxes()).toHaveLength(0);
    expect(setlistState.updateItemNotes).not.toHaveBeenCalled();
    // Reader chrome never warns: with no stored note there is no control now (#603).
    expect(anyNoteControl()).toEqual([]);
  });

  it('a write the store refused leaves the N3 mark on the control after the panel closes', async () => {
    vi.useFakeTimers();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    setlistState.updateItemNotes.mockRejectedValue(new Error('permission-denied'));
    seedSetlist('stored note');
    renderChart();
    openMenu();
    fireEvent.click(menuItem('Notes about this song'));
    fireEvent.click(screen.getByLabelText('Edit the setlist note for this song'));
    fireEvent.change(screen.getByLabelText('Setlist note for this song in this setlist'), { target: { value: 'refused text' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS + 50); });
    expect(setlistState.updateItemNotes).toHaveBeenCalledWith('sl-1', 'item-1', 'refused text');
    expect(screen.getByLabelText('Retry saving the setlist note')).toBeTruthy();

    act(() => { fireEvent.click(screen.getByLabelText('Close the note panel')); });
    expect(panel()).toBeNull();
    // MUTATION GUARD: drop the warning query and the icon goes on claiming the
    // stored note is what was typed.
    act(() => { openMenu(); });
    const item = screen.getByLabelText('Notes about this song — not saved');
    // #872: the row shows the mark too, not only its label.
    expect(within(item).getByTestId('note-warning-mark')).toBeTruthy();
    expect(badge()).toBeTruthy();
    expect(within(badge()!).getByLabelText(/not saved/i)).toBeTruthy();
    consoleError.mockRestore();
  });
});
