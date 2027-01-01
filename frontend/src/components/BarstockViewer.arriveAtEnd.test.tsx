// @vitest-environment happy-dom
//
// Book-style page back in the BarStock viewer: a chart reached by paging back
// from the next chart's first page opens on its last page. The page state holds
// the LAST_PAGE sentinel from the song change on, and the body clamps it, so
// page one is never drawn. Mock scaffold, LONG_CHART and the ResizeObserver and
// getBoundingClientRect stubs follow BarstockViewer.paged.test.tsx.
import { describe, it, expect, vi, afterEach, beforeEach, onTestFinished } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BarstockViewer } from './BarstockViewer';
import { NAV_HIDE_MS } from './pdfViewerLogic';
import type { SetlistNavigation } from '@/types/app';

const fake = vi.hoisted(() => {
  type Beat = { beat: number; isDownbeat: boolean; isSubdivision: boolean; restarted?: boolean };
  const engines: FakeEngine[] = [];
  class FakeEngine {
    bpm = 120;
    timeSignature = '4/4';
    soundType = 'woodBlock';
    subdivisionFeel = 'straight';
    volume = 0.8;
    beatLevels: string[] = [];
    private cb: ((e: Beat) => void) | null = null;
    start = vi.fn();
    stop = vi.fn();
    resume = vi.fn();
    destroy = vi.fn();
    tap = vi.fn();
    set onBeat(cb: ((e: Beat) => void) | null) {
      this.cb = cb;
    }
    fireBeat(beat: number) {
      this.cb?.({ beat, isDownbeat: beat === 0, isSubdivision: false });
    }
    constructor() {
      engines.push(this);
    }
  }
  return { FakeEngine, engines };
});

vi.mock('@/lib/metronomeEngine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/metronomeEngine')>();
  return { ...actual, MetronomeEngine: fake.FakeEngine };
});

const profile = vi.hoisted(() => ({
  stored: { textScale: 7, spacing: 30, showBarlines: true } as Record<string, unknown>,
}));

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    metronomeAutoStart: false,
    barstockWrittenPitch: true,
    metronomePreview: undefined,
    loading: false,
    getBarstockDefaults: () => profile.stored,
    setBarstockDefaults: vi.fn(async () => {}),
    getPreferredKey: (_song: string, defaultKey: string) => defaultKey,
    printNoteNames: false,
    setPrintNoteNames: vi.fn(async () => {}),
    multiMeasureChords: false,
    setMultiMeasureChords: vi.fn(async () => {}),
  }),
}));

vi.mock('@/services/chartOptionsRegistry', () => ({
  getChartOptionsRegistry: () => Promise.resolve({ options: [], choices: [] }),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({
    setlists: [],
    loading: false,
    addItem: vi.fn(),
    createSetlist: vi.fn(),
    updateItemNotes: vi.fn(),
  }),
  useSetlist: () => ({ setlist: null, loading: false }),
}));

vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [{ id: 'g1', name: 'Test Band' }] }) }));
vi.mock('@/services/chartOpenWatch', () => ({ markChartRendered: vi.fn(), markChartClosed: vi.fn() }));
vi.mock('@/services/errorCapture', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/errorCapture')>()),
  reportHandledError: vi.fn(),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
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

const SHORT_CHART = 'Title: All of Me\nKey: C\n\n[A]\n| C | C | E7 | E7 |\n^ You took my heart';
// Seventeen rows: three pages at 768 by 1024 with 200px blocks (see the body test).
const LONG_CHART = `Title: All of Me\nKey: C\n\n[Verse 1]\n${Array.from(
  { length: 17 },
  () => '| C | F | G | C |\nA ^line of ^lyric to ^fill it up',
).join('\n')}\n`;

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

let onArrivalConsumed = vi.fn();

beforeEach(() => {
  fake.engines.length = 0;
  observers = [];
  onArrivalConsumed = vi.fn();
  localStorage.clear();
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
  setViewport(768, 1024);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  setViewport(original.w, original.h);
});

function fireResize() {
  act(() => { observers.forEach(cb => cb()); });
}

let queryClient = new QueryClient();
function viewer(props: Partial<React.ComponentProps<typeof BarstockViewer>> = {}) {
  return (
    <QueryClientProvider client={queryClient}>
      <BarstockViewer
        chartContent={LONG_CHART}
        songTitle="All of Me"
        defaultKey="C"
        tempoBpm={null}
        tempoStyle={null}
        timeSignature={null}
        composer={null}
        onClose={vi.fn()}
        onArrivalConsumed={onArrivalConsumed}
        {...props}
      />
    </QueryClientProvider>
  );
}

function renderChart(props: Partial<React.ComponentProps<typeof BarstockViewer>> = {}) {
  queryClient = new QueryClient();
  const result = render(viewer(props));
  fireResize();
  return result;
}

const indicator = () => screen.queryByTestId('barstock-page-indicator')?.textContent;
const toast = () => screen.queryByTestId('page-count-toast');
const body = () => screen.getByTestId('barstock-paged-body');

function swipe(dir: 'forward' | 'backward') {
  const [from, to] = dir === 'forward' ? [400, 100] : [100, 400];
  fireEvent.touchStart(body(), { touches: [{ clientX: from, clientY: 500 }] });
  fireEvent.touchEnd(body(), { touches: [], changedTouches: [{ clientX: to, clientY: 500 }] });
}

const setlistNav = (over: Partial<SetlistNavigation> = {}): SetlistNavigation => ({
  setlistId: 's1',
  itemId: 'i1',
  currentIndex: 1,
  totalSongs: 3,
  onPrevSong: vi.fn(),
  onNextSong: vi.fn(),
  onPageTurn: vi.fn(),
  ...over,
} as SetlistNavigation);

/**
 * Renders outside act and records the indicator after every DOM change. A
 * MutationObserver callback runs in the microtask after a commit, before the
 * scheduler's next task (passive effects, where the body reports its count)
 * and before a browser paints, so `seen` holds every page the screen could show.
 */
async function watchPaint(setup: (root: ReturnType<typeof createRoot>) => Promise<void>, step: (root: ReturnType<typeof createRoot>) => void, settled: string) {
  queryClient = new QueryClient();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  onTestFinished(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
  });
  await setup(root);
  const read = () => container.querySelector('[data-testid="barstock-page-indicator"]')?.textContent;
  const seen: string[] = [];
  const observer = new MutationObserver(() => {
    const t = read();
    if (t) seen.push(t);
  });
  observer.observe(container, { subtree: true, childList: true, characterData: true });
  const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  env.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    step(root);
    // The body lays out once its ResizeObserver reports a size.
    await waitFor(() => {
      observers.forEach(cb => cb());
      expect(read()).toBe(settled);
    });
  } finally {
    env.IS_REACT_ACT_ENVIRONMENT = true;
    observer.disconnect();
  }
  return seen;
}

describe('BarstockViewer: arriving at the end of a chart', () => {
  it('1. mounted with the intent (a crossing from the PDF viewer): page 3 of 3 from the first layout, page 1 never on screen, consumed once', async () => {
    const seen = await watchPaint(
      async () => {},
      (root) => root.render(viewer({ arriveAtEnd: true })),
      '(page 3 of 3)',
    );
    expect(seen.length).toBeGreaterThan(0);
    expect(seen[0]).toBe('(page 3 of 3)');
    expect(seen).not.toContain('(page 1 of 3)');
    await waitFor(() => expect(onArrivalConsumed).toHaveBeenCalledTimes(1));
  });

  it('2. from a one-page song to a three-page song in the same viewer: page 3 of 3, page 1 never on screen', async () => {
    const seen = await watchPaint(
      async (root) => {
        await act(async () => { root.render(viewer({ songTitle: 'Blue Bossa', chartContent: SHORT_CHART })); });
        fireResize();
        expect(document.querySelector('[data-testid="barstock-page-indicator"]')?.textContent).toBe('(1 page)');
      },
      (root) => root.render(viewer({ songTitle: 'Monday Comes too Early', arriveAtEnd: true })),
      '(page 3 of 3)',
    );
    expect(seen.filter(t => t !== '(1 page)')[0]).toBe('(page 3 of 3)');
    expect(seen).not.toContain('(page 1 of 3)');
    await waitFor(() => expect(onArrivalConsumed).toHaveBeenCalledTimes(1));
  });

  it('3. a one-page chart: (1 page), consumed once', () => {
    renderChart({ chartContent: SHORT_CHART, arriveAtEnd: true });
    expect(indicator()).toBe('(1 page)');
    expect(onArrivalConsumed).toHaveBeenCalledTimes(1);
  });

  it('4. without the intent: page 1, nothing consumed', () => {
    renderChart();
    expect(indicator()).toBe('(page 1 of 3)');
    expect(onArrivalConsumed).not.toHaveBeenCalled();
  });

  it('5. following: page 1, the intent consumed once without moving', () => {
    renderChart({ arriveAtEnd: true, isFollowing: true });
    expect(indicator()).toBe('(page 1 of 3)');
    expect(onArrivalConsumed).toHaveBeenCalledTimes(1);
  });

  it('6. after an arrival the keys work from the real page number', () => {
    const nav = setlistNav();
    const { rerender } = renderChart({ arriveAtEnd: true, setlistNav: nav });
    expect(indicator()).toBe('(page 3 of 3)');
    rerender(viewer({ arriveAtEnd: false, setlistNav: nav }));
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(indicator()).toBe('(page 2 of 3)');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(indicator()).toBe('(page 3 of 3)');
    expect(nav.onNextSong).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(nav.onNextSong).toHaveBeenCalledTimes(1);
    expect(nav.onNextSong).toHaveBeenCalledWith({ quietToolbar: true });
  });

  it('7. a re-layout after an arrival, no page turned since: the reader stays on the last page; after a page turn they are where any reader on that page would be', () => {
    // The reference: page 3 reached by turning pages, then a rotation.
    const plain = renderChart();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(indicator()).toBe('(page 3 of 3)');
    setViewport(1024, 768);
    fireResize();
    const paged = indicator();
    plain.unmount();
    observers = [];

    // Untouched since the arrival: the end of the chart, in the new layout too.
    setViewport(768, 1024);
    const held = renderChart({ arriveAtEnd: true });
    expect(indicator()).toBe('(page 3 of 3)');
    held.rerender(viewer({ arriveAtEnd: false }));
    setViewport(1024, 768);
    fireResize();
    expect(indicator()).toMatch(/^\(page (\d+) of \1\)$/);
    held.unmount();
    observers = [];

    // Back a page and forward again, then the rotation: the paged reader's page.
    setViewport(768, 1024);
    const { rerender } = renderChart({ arriveAtEnd: true });
    rerender(viewer({ arriveAtEnd: false }));
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(indicator()).toBe('(page 3 of 3)');
    setViewport(1024, 768);
    fireResize();
    expect(indicator()).toBe(paged);
  });

  it('15. the count already known: the same chart given the intent goes to its last page', () => {
    const { rerender } = renderChart();
    expect(indicator()).toBe('(page 1 of 3)');
    rerender(viewer({ arriveAtEnd: true }));
    expect(indicator()).toBe('(page 3 of 3)');
    expect(onArrivalConsumed).toHaveBeenCalledTimes(1);
  });
});

// The body can report its page count more than once while it lays out, each
// larger than the last (seen on a phone: 1, then 2, then 4). Here a phone-width
// body that gets shorter stands in for that: the same chart is 1 page at
// 390 by 6000, 2 at 2500, 3 at 1400 and 6 at 844.
describe('BarstockViewer: an arrival while the count is still growing', () => {
  /** Mounts with the intent in a tall body, then drops the intent as useSongViewer does once it is consumed. */
  function arriveWhileTall(props: Partial<React.ComponentProps<typeof BarstockViewer>> = {}) {
    setViewport(390, 6000);
    const view = renderChart({ arriveAtEnd: true, ...props });
    expect(indicator()).toBe('(1 page)');
    expect(onArrivalConsumed).toHaveBeenCalled();
    view.rerender(viewer({ ...props, arriveAtEnd: false }));
    return view;
  }
  function shrinkTo(h: number) {
    setViewport(390, h);
    fireResize();
  }

  it('16. the count grows 1, 2, 3 after the arrival: the reader is on the last page each time', () => {
    const nav = setlistNav();
    arriveWhileTall({ setlistNav: nav });
    shrinkTo(2500);
    expect(indicator()).toBe('(page 2 of 2)');
    shrinkTo(1400);
    expect(indicator()).toBe('(page 3 of 3)');
    expect(toast()).toBeNull();
    expect(nav.onPageTurn).not.toHaveBeenCalled();
    expect(onArrivalConsumed).toHaveBeenCalledTimes(1);
  });

  it('17. a first count of more than one page, then a larger one: still the last page', () => {
    setViewport(390, 2500);
    const { rerender } = renderChart({ arriveAtEnd: true });
    expect(indicator()).toBe('(page 2 of 2)');
    rerender(viewer({ arriveAtEnd: false }));
    shrinkTo(1400);
    expect(indicator()).toBe('(page 3 of 3)');
    shrinkTo(844);
    expect(indicator()).toBe('(page 6 of 6)');
  });

  it('18. the keys work from the last page after the count has grown', () => {
    const nav = setlistNav();
    arriveWhileTall({ setlistNav: nav });
    shrinkTo(1400);
    expect(indicator()).toBe('(page 3 of 3)');
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(indicator()).toBe('(page 2 of 3)');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(indicator()).toBe('(page 3 of 3)');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(nav.onNextSong).toHaveBeenCalledTimes(1);
  });

  it('19. a reader who has turned a page is not taken back to the end by a later recount', () => {
    // The reference: page 2 of 3 reached on a plain open, then the body shrinks.
    setViewport(390, 1400);
    const plain = renderChart();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(indicator()).toBe('(page 2 of 3)');
    shrinkTo(844);
    const expected = indicator();
    plain.unmount();
    observers = [];

    setViewport(390, 1400);
    const { rerender } = renderChart({ arriveAtEnd: true });
    rerender(viewer({ arriveAtEnd: false }));
    expect(indicator()).toBe('(page 3 of 3)');
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(indicator()).toBe('(page 2 of 3)');
    shrinkTo(844);
    expect(indicator()).toBe(expected);
    const [, n, of] = indicator()!.match(/^\(page (\d+) of (\d+)\)$/)!;
    expect(Number(n)).toBeLessThan(Number(of));
  });

  it('20. back one page and forward again ends the hold: a recount then keeps the row, as for any reader on that page', () => {
    setViewport(390, 1400);
    const plain = renderChart();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(indicator()).toBe('(page 3 of 3)');
    shrinkTo(844);
    const expected = indicator();
    expect(expected).not.toBe('(page 6 of 6)');
    plain.unmount();
    observers = [];

    setViewport(390, 1400);
    const { rerender } = renderChart({ arriveAtEnd: true });
    rerender(viewer({ arriveAtEnd: false }));
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(indicator()).toBe('(page 3 of 3)');
    shrinkTo(844);
    expect(indicator()).toBe(expected);
  });

  it('21. following: the count grows and the follower stays on page 1', () => {
    setViewport(390, 2500);
    const { rerender } = renderChart({ arriveAtEnd: true, isFollowing: true });
    expect(indicator()).toBe('(page 1 of 2)');
    rerender(viewer({ arriveAtEnd: false, isFollowing: true }));
    shrinkTo(1400);
    expect(indicator()).toBe('(page 1 of 3)');
  });

  it('22. Play after the count has grown starts at the top', async () => {
    const props = { tempoBpm: 240, timeSignature: '4/4' };
    arriveWhileTall(props);
    shrinkTo(1400);
    expect(indicator()).toBe('(page 3 of 3)');
    fireEvent.click(screen.getByLabelText('Metronome'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Play' })); await Promise.resolve(); });
    await act(async () => { fake.engines[0].fireBeat(0); await Promise.resolve(); });
    expect(indicator()).toMatch(/^\(page 1 of \d+\)$/);
  });
});

describe('BarstockViewer: who asks for the arrival', () => {
  it('8. ArrowLeft on page 1 asks for it; while following it does not', () => {
    const nav = setlistNav();
    const { rerender } = renderChart({ setlistNav: nav });
    expect(indicator()).toBe('(page 1 of 3)');
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(nav.onPrevSong).toHaveBeenCalledTimes(1);
    expect(nav.onPrevSong).toHaveBeenCalledWith({ arriveAtEnd: true, quietToolbar: true });

    const following = setlistNav();
    rerender(viewer({ setlistNav: following, isFollowing: true, covered: false }));
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(following.onPrevSong).toHaveBeenCalledTimes(1);
    expect(following.onPrevSong).toHaveBeenCalledWith({ arriveAtEnd: false, quietToolbar: false });
  });

  it('9. a swipe back on page 1 asks for it', () => {
    const nav = setlistNav();
    renderChart({ setlistNav: nav });
    swipe('backward');
    expect(nav.onPrevSong).toHaveBeenCalledTimes(1);
    expect(nav.onPrevSong).toHaveBeenCalledWith({ arriveAtEnd: true, quietToolbar: true });
  });

  it("10. the toolbar's Previous song calls onPrevSong with nothing", () => {
    const nav = setlistNav();
    renderChart({ setlistNav: nav });
    fireEvent.click(screen.getByLabelText('More options'));
    fireEvent.click(screen.getByRole('button', { name: 'Previous song' }));
    expect(nav.onPrevSong).toHaveBeenCalledTimes(1);
    expect(nav.onPrevSong).toHaveBeenCalledWith();
  });

  it('11. a key or swipe page turn reports a page turn; a song change and an arrival do not', () => {
    const nav = setlistNav();
    const view = renderChart({ setlistNav: nav });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(indicator()).toBe('(page 2 of 3)');
    expect(nav.onPageTurn).toHaveBeenCalledTimes(1);
    swipe('forward');
    expect(indicator()).toBe('(page 3 of 3)');
    expect(nav.onPageTurn).toHaveBeenCalledTimes(2);
    view.unmount();
    observers = [];

    const atStart = setlistNav();
    renderChart({ setlistNav: atStart });
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(atStart.onPrevSong).toHaveBeenCalledTimes(1);
    expect(atStart.onPageTurn).not.toHaveBeenCalled();
    cleanup();
    observers = [];

    const arriving = setlistNav();
    renderChart({ setlistNav: arriving, arriveAtEnd: true });
    expect(indicator()).toBe('(page 3 of 3)');
    expect(arriving.onPageTurn).not.toHaveBeenCalled();
  });
});

describe('BarstockViewer: what an arrival shows', () => {
  it('12. no "Page 1 of N" toast on an arrival; a plain open still shows it', () => {
    const view = renderChart({ arriveAtEnd: true });
    expect(indicator()).toBe('(page 3 of 3)');
    expect(toast()).toBeNull();
    view.unmount();
    observers = [];

    renderChart();
    expect(toast()?.textContent).toBe('Page 1 of 3');
  });

  it('13. the toolbar stays hidden through a page-back to the previous chart', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { rerender } = renderChart({ songTitle: 'Blue Bossa', chartContent: SHORT_CHART });
    act(() => { vi.advanceTimersByTime(NAV_HIDE_MS); });
    expect(screen.getByTestId('barstock-toolbar').className).toContain('opacity-0');
    rerender(viewer({ songTitle: 'Monday Comes too Early', arriveAtEnd: true }));
    fireResize();
    expect(indicator()).toBe('(page 3 of 3)');
    expect(screen.getByTestId('barstock-toolbar').className).toContain('opacity-0');
    expect(screen.getByTestId('barstock-toolbar').className).not.toContain('opacity-100');
  });

  it('14. the metronome open: no row marked on arrival; Play then turns to page 1', async () => {
    const dot = () => document.querySelector('.sbv-page .sb-dot');
    const { rerender } = renderChart({ songTitle: 'Blue Bossa', chartContent: SHORT_CHART, tempoBpm: 240, timeSignature: '4/4' });
    fireEvent.click(screen.getByLabelText('Metronome'));
    rerender(viewer({ songTitle: 'Monday Comes too Early', arriveAtEnd: true, tempoBpm: 240, timeSignature: '4/4' }));
    fireResize();
    expect(indicator()).toBe('(page 3 of 3)');
    expect(dot()).toBeNull();
    if (!screen.queryByRole('button', { name: 'Play' })) fireEvent.click(screen.getByLabelText('Metronome'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Play' })); await Promise.resolve(); });
    await act(async () => { fake.engines[0].fireBeat(0); await Promise.resolve(); });
    expect(dot()?.getAttribute('data-dot')).toBe('playing');
    expect(indicator()).toBe('(page 1 of 3)');
  });
});
