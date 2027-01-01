// @vitest-environment happy-dom
//
// Paged mode in the BarStock viewer, on every screen: the full-size page where
// it fits, the phone page layout below a 600px short side (#728). Mock scaffold
// follows BarstockViewer.autoHide.test.tsx; the ResizeObserver and
// getBoundingClientRect stubs follow BarstockPagedBody.test.tsx, so pages
// appear in vitest.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BarstockViewer } from './BarstockViewer';
import { NAV_HIDE_MS } from './pdfViewerLogic';
import { markChartRendered, markChartClosed } from '@/services/chartOpenWatch';
import { reportHandledError } from '@/services/errorCapture';
import { styleProp } from '@/test/styleProp';
import { setFullscreenEnabled, withFullscreenEnabled } from '@/test/fullscreenEnabled';
import type { Setlist } from '@/types/setlist';
import type { SetlistNavigation } from '@/types/app';
import { textboxes } from '@/test/textboxes';

// The metronome engine is faked (pattern from Metronome.preview.test.tsx) so
// the session 2 tests can fire beats by hand.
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
    fireBeat(beat: number, restarted = false) {
      this.cb?.({ beat, isDownbeat: beat === 0, isSubdivision: false, restarted });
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
  setBarstockDefaults: vi.fn<(d: unknown) => Promise<void>>(async () => {}),
  stored: { textScale: 7, spacing: 30, showBarlines: true } as Record<string, unknown>,
  // Chart-open metronome preview prefs; undefined = off (the default).
  metronomePreview: undefined as Record<string, unknown> | undefined,
}));

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    metronomeAutoStart: false,
    // #197: default on; with no instrument prop the viewer still draws concert.
    barstockWrittenPitch: true,
    metronomePreview: profile.metronomePreview,
    loading: false,
    getBarstockDefaults: () => profile.stored,
    setBarstockDefaults: profile.setBarstockDefaults,
    getPreferredKey: (_song: string, defaultKey: string) => defaultKey,
    printNoteNames: false,
    setPrintNoteNames: vi.fn(async () => {}),
    multiMeasureChords: false,
    setMultiMeasureChords: vi.fn(async () => {}),
    // A time signature changed in the sheet is saved for the song a second later.
    setSongMetronomeSettings: vi.fn(async () => {}),
  }),
}));

vi.mock('@/services/chartOptionsRegistry', () => ({
  getChartOptionsRegistry: () => Promise.resolve({ options: [], choices: [] }),
}));

const setlistsState = vi.hoisted(() => ({ setlists: [] as Setlist[], addItem: vi.fn() }));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({
    setlists: setlistsState.setlists,
    loading: false,
    addItem: setlistsState.addItem,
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

beforeEach(() => {
  fake.engines.length = 0;
  profile.metronomePreview = undefined;
  observers = [];
  profile.setBarstockDefaults.mockClear();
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
  setViewport(1024, 768);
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

// The client renderChart made last, so a rerender keeps the same one.
let lastQueryClient = new QueryClient();
function chartElement(props: Partial<React.ComponentProps<typeof BarstockViewer>> = {}) {
  return (
    <QueryClientProvider client={lastQueryClient}>
      <BarstockViewer
        chartContent={SHORT_CHART}
        songTitle="All of Me"
        defaultKey="C"
        tempoBpm={null}
        tempoStyle={null}
        timeSignature={null}
        composer={null}
        onClose={vi.fn()}
        {...props}
      />
    </QueryClientProvider>
  );
}

function renderChart(props: Partial<React.ComponentProps<typeof BarstockViewer>> = {}) {
  lastQueryClient = new QueryClient();
  const result = render(chartElement(props));
  fireResize();
  return result;
}

// A phone: below a 600px short side the paged viewer draws its phone layout (#728).
const phone = () => setViewport(390, 844);
const scrollPane = (c: HTMLElement) => c.querySelector('.overflow-y-auto');
const indicator = () => screen.queryByTestId('barstock-page-indicator')?.textContent;
/** The shared toolbar's wrapper: absolute, its top and right as inline style
 *  (24px below the safe area, 20px or the safe area from the right). */
const expectToolbarPlace = () => {
  const toolbar = screen.getByTestId('barstock-toolbar');
  expect(toolbar.classList.contains('absolute')).toBe(true);
  expect(styleProp(toolbar)).toEqual({
    top: 'calc(env(safe-area-inset-top, 0px) + 1.5rem)',
    right: 'max(1.25rem, env(safe-area-inset-right, 0px))',
  });
};
const closeButton = () => screen.getByTestId('barstock-toolbar').querySelector('[data-viewer-close]') as HTMLButtonElement;

const setlistNav = (over: Partial<SetlistNavigation> = {}): SetlistNavigation => ({
  setlistId: 's1',
  itemId: 'i1',
  currentIndex: 1,
  totalSongs: 3,
  onPrevSong: vi.fn(),
  onNextSong: vi.fn(),
  ...over,
} as SetlistNavigation);

describe('BarstockViewer paged mode: which viewer renders', () => {
  it('at 1024 by 768: the paged body renders and nothing scrolls', () => {
    const { container } = renderChart();
    expect(screen.getByTestId('barstock-paged-body')).toBeTruthy();
    expect(scrollPane(container)).toBeNull();
  });

  it('#726: a stored mf.barstockPages "0" or a ?barstockPages=0 link no longer forces the scroll viewer', () => {
    localStorage.setItem('mf.barstockPages', '0');
    window.history.replaceState({}, '', '/?barstockPages=0');
    try {
      const { container } = renderChart();
      expect(screen.getByTestId('barstock-paged-body')).toBeTruthy();
      expect(scrollPane(container)).toBeNull();
    } finally {
      window.history.replaceState({}, '', '/');
    }
  });

  it('at 390 by 844 (phone): the phone page layout renders, with the indicator in the dock', () => {
    phone();
    const { container } = renderChart();
    expect(scrollPane(container)).toBeNull();
    const body = screen.getByTestId('barstock-paged-body');
    expect(body.getAttribute('data-phone-layout')).toBe('true');
    expect(container.querySelector('.sbv-page.sbv-phone')).not.toBeNull();
    // One column, the phone margins, type at the iPad-portrait scale (768 / 816).
    const cols = container.querySelector('.sbv-page .sb-columns') as HTMLElement;
    expect(cols.style.getPropertyValue('--sb-column-count')).toBe('1');
    const sheet = container.querySelector('.sbv-page') as HTMLElement;
    expect(sheet.style.getPropertyValue('--sb-inset-side')).not.toBe('');
    expect(Number(sheet.style.getPropertyValue('--sbv-scale'))).toBeCloseTo(768 / 816, 5);
    // The page indicator lives in the dock under the page, not over it.
    const dock = screen.getByTestId('barstock-phone-dock');
    expect(within(dock).getByTestId('barstock-page-indicator')).toBeTruthy();
    expect(within(body).queryByTestId('barstock-page-indicator')).toBeNull();
    // The toolbar floats over the page top, as on iPad, at the shared place.
    expectToolbarPlace();
    // The chart region keeps the body and the dock inside the safe area
    // (notch, status bar); the root, the element that goes fullscreen, carries
    // no inset. The floating toolbar keeps its controls clear of a notch on its
    // own; the DOM cannot evaluate env(), so this pins the values.
    const region = body.closest('[data-testid="barstock-chart-region"]') as HTMLElement;
    expect(region.className).toContain('pt-[env(safe-area-inset-top)]');
    expect(region.className).toContain('pl-[env(safe-area-inset-left)]');
    expect(region.className).toContain('pr-[env(safe-area-inset-right)]');
    const root = region.closest('[data-testid="barstock-viewer-root"]') as HTMLElement;
    expect(root.className).not.toContain('safe-area-inset');
    expect(within(region).getByTestId('barstock-phone-dock')).toBeTruthy();
  });

  it('at 1024 by 768 (iPad): the strip under the status bar is the root\'s own opaque ground, and the toolbar starts below it (#1142)', () => {
    setViewport(1024, 768);
    renderChart();
    const root = screen.getByTestId('barstock-viewer-root');
    const region = screen.getByTestId('barstock-chart-region');
    expect(region.parentElement).toBe(root);
    // The region pads the strip and paints nothing, so the root's bg-deep is
    // what shows there; it sets no layer, so it makes no stacking context.
    expect(root.className.split(/\s+/)).toContain('bg-deep');
    expect(region.className).toContain('pt-[env(safe-area-inset-top)]');
    expect(region.className).not.toContain('safe-area-inset-left');
    expect(region.className.split(/\s+/).some(c => /^bg-/.test(c))).toBe(false);
    expect(region.className.split(/\s+/).some(c => /^z-/.test(c))).toBe(false);
    expect(region.contains(screen.getByTestId('barstock-toolbar'))).toBe(true);
    expectToolbarPlace();
  });

  it.each([
    ['the paged view', false],
    ['the chords view', true],
  ])('in %s the one level-1 heading is the page\'s own title; the chrome adds none', (_view, derived) => {
    renderChart({ derived });
    // The hidden measuring passes (aria-hidden) draw a header too; they are
    // not in the accessibility tree.
    const headings = Array.from(document.querySelectorAll('h1')).filter(h => !h.closest('[aria-hidden="true"]'));
    expect(headings).toHaveLength(1);
    expect(headings[0].textContent).toBe('All of Me');
    expect(headings[0].closest('.sbv-page .sb-head')).not.toBeNull();
    expect(screen.getByRole('heading', { level: 1 })).toBe(headings[0]);
    expect(document.querySelectorAll('h1.sr-only')).toHaveLength(0);
  });

  it('the song note badge sits in one box at the PDF viewer\'s place, top left', () => {
    renderChart();
    const box = screen.getByTestId('barstock-note-badge');
    expect(box.className.split(/\s+/)).toEqual(expect.arrayContaining(['absolute', 'print:hidden']));
    expect(styleProp(box)).toEqual({ left: '1rem', top: 'calc(env(safe-area-inset-top, 0px) + 1rem)' });
    // The value the DOM can hold reaches the element too.
    expect(box.style.left).toBe('1rem');
  });

  it('the song note badge sits under the toolbar\'s layer, so an open note never takes a tap meant for the pill or Close', () => {
    renderChart();
    const layer = (el: Element) => {
      const z = el.className.split(/\s+/).map((c) => /^z-(\d+)$/.exec(c)?.[1]).filter(Boolean);
      expect(z, el.className).toHaveLength(1);
      return Number(z[0]);
    };
    const badge = layer(screen.getByTestId('barstock-note-badge'));
    const toolbar = layer(screen.getByTestId('barstock-toolbar'));
    expect(badge).toBeLessThan(toolbar);
  });

  it('at 844 by 390 (phone, landscape): the phone page layout renders with two columns', () => {
    setViewport(844, 390);
    const { container } = renderChart();
    expect(scrollPane(container)).toBeNull();
    const cols = container.querySelector('.sbv-page .sb-columns') as HTMLElement;
    expect(cols.style.getPropertyValue('--sb-column-count')).toBe('');
    expect(container.querySelector('.sbv-page.sbv-phone')).not.toBeNull();
  });

  it('at 507 by 1024 (iPad Split View): the phone page layout renders', () => {
    setViewport(507, 1024);
    const { container } = renderChart();
    expect(scrollPane(container)).toBeNull();
    expect(screen.getByTestId('barstock-paged-body').getAttribute('data-phone-layout')).toBe('true');
  });

  it('phone: the metronome floating control sits in the dock, not fixed over the page', async () => {
    // Landscape, where the pill holds the Metronome button (opening ⋯ would
    // close the panel: one surface at a time).
    setViewport(844, 390);
    renderChart({ tempoBpm: 120, timeSignature: '4/4' });
    // Open the panel, then start the session (the panel closes): the mini control shows.
    fireEvent.click(screen.getByLabelText('Metronome'));
    await act(async () => { fireEvent.click(screen.getByLabelText('Metronome')); });
    const dock = screen.getByTestId('barstock-phone-dock');
    expect(within(dock).getByText('120')).toBeTruthy();
    expect(screen.queryByTestId('metronome-floating-control-anchor')).toBeNull();
  });

  it('while following a Groove Sync leader: the paged body renders and Close responds', () => {
    const onClose = vi.fn();
    const { container } = renderChart({ isFollowing: true, onClose });
    expect(screen.getByTestId('barstock-paged-body')).toBeTruthy();
    expect(scrollPane(container)).toBeNull();
    fireEvent.click(closeButton());
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('BarstockViewer paged mode: floating control inset (#823)', () => {
  const wrapper = () => screen.getByTestId('metronome-floating-control-anchor');
  async function startSession() {
    renderChart({ tempoBpm: 120, timeSignature: '4/4' });
    // Open the panel, press Play, close the panel: the mini control shows.
    fireEvent.click(screen.getByLabelText('Metronome'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Play' })); await Promise.resolve(); });
    fireEvent.keyDown(window, { key: 'Escape' });
  }

  it('portrait iPad (834 by 1194): the control sits 64px in from the right edge', async () => {
    setViewport(834, 1194);
    await startSession();
    expect(wrapper().style.right).toBe('64px');
  });

  it('landscape iPad (1192 by 774): a big screen, so 32px in from the right and bottom, and the larger control', async () => {
    setViewport(1192, 774);
    await startSession();
    expect(wrapper().style.right).toBe('32px');
    expect(wrapper().style.bottom).toBe('32px');
    expect(within(wrapper()).getByRole('button', { name: 'Play' }).className.split(/\s+/)).toContain('h-14');
  });

  it('a landscape window under 1000px wide (960 by 700): the regular control, 16px in', async () => {
    setViewport(960, 700);
    await startSession();
    expect(wrapper().style.right).toBe('16px');
    expect(wrapper().style.bottom).toBe('16px');
    expect(within(wrapper()).getByRole('button', { name: 'Play' }).className.split(/\s+/)).toContain('h-10');
  });
});

describe('BarstockViewer paged mode: chrome', () => {
  it('has exactly one "Chart Options" button; it opens the modal, not the piano picker', () => {
    renderChart();
    const buttons = screen.getAllByRole('button', { name: 'Chart Options' });
    expect(buttons).toHaveLength(1);
    expect(screen.queryByLabelText('Change key')).toBeNull();
    fireEvent.click(buttons[0]);
    expect(screen.getByText('Your view')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Key' })).toBeNull();
  });

  // #658: defensive guard. In a real browser the modal's scrim (fixed inset-0
  // z-50) covers the paged toolbar (z-30), so the scrim takes the tap; if Close
  // is reached anyway, it dismisses Chart Options first.
  it('Close dismisses an open Chart Options first, then closes the chart', () => {
    const onClose = vi.fn();
    renderChart({ onClose });
    fireEvent.click(screen.getByRole('button', { name: 'Chart Options' }));
    expect(screen.getByText('Your view')).toBeTruthy();
    fireEvent.click(closeButton());
    expect(screen.queryByText('Your view')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(closeButton());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('the toolbar floats over the page as the shared pill: no band, no wash, no blur (#1142)', () => {
    renderChart();
    const toolbar = screen.getByTestId('barstock-toolbar');
    expect(toolbar.classList.contains('absolute')).toBe(true);
    expect(toolbar.classList.contains('z-30')).toBe(true);
    expect(toolbar.classList.contains('inset-x-0')).toBe(false);
    expect(toolbar.classList.contains('bg-black/25')).toBe(false);
    expect(toolbar.querySelector('[class*="backdrop-blur"]')).toBeNull();
    expect(toolbar.className).not.toContain('backdrop-blur');
    expect(screen.getByTestId('barstock-toolbar-pill').classList.contains('viewer-pill-ink')).toBe(true);
  });

  it('has no Spacing control, no zoom buttons and no auto-scroll, in the row or in the menu', () => {
    renderChart();
    const gone = () => {
      expect(screen.queryByText('Spacing')).toBeNull();
      expect(screen.queryByLabelText('Zoom in')).toBeNull();
      expect(screen.queryByLabelText('Zoom out')).toBeNull();
      expect(screen.queryByLabelText('Start auto-scroll')).toBeNull();
    };
    gone();
    const more = screen.queryByLabelText('More options');
    if (more) fireEvent.click(more);
    gone();
  });
});

describe('BarstockViewer paged mode: header text (#723, #738 item 6)', () => {
  // #723 ruled a viewer tempo or time-signature change a rendition attribute,
  // set through Chart Options and the metronome, never a chart edit. The
  // scroll viewer's header pinned that (BarstockViewer.headerText.test.tsx,
  // gone with #734); this is the paged page's header (songbookLayout's
  // `.sb-head`, whose meta line is "Key of C · ♩ = 96 · 3/4" as text nodes).
  const metas = () => Array.from(document.querySelectorAll('.sb-head .sb-meta'));
  const heads = () => Array.from(document.querySelectorAll('.sb-head'));
  const INTERACTIVE = 'button, input, select, textarea, [role="button"], [contenteditable]';

  it('shows the chart tempo and time signature as plain text in the page header', () => {
    renderChart({ tempoBpm: 96, timeSignature: '3/4', ownerId: 'u1' });
    expect(metas().length).toBeGreaterThan(0);
    for (const meta of metas()) {
      expect(meta.textContent).toContain('♩ = 96');
      expect(meta.textContent).toContain('3/4');
      // Text nodes between separator spans: nothing wraps the tempo or time
      // in a control, and the header holds no control at all.
      expect(meta.querySelector(INTERACTIVE)).toBeNull();
      expect(meta.closest('.sb-head')!.querySelector(INTERACTIVE)).toBeNull();
    }
    expect(screen.queryByRole('button', { name: /96/ })).toBeNull();
    // A tap on the tempo opens nothing to type into.
    fireEvent.click(metas()[metas().length - 1]);
    expect(screen.queryByRole('spinbutton')).toBeNull();
    expect(textboxes()).toHaveLength(0);
  });

  it('offers no Set tempo or Set time sig, even to the owner of a chart with neither', () => {
    renderChart({ tempoBpm: null, timeSignature: null, ownerId: 'u1', composer: 'Someone' });
    expect(heads().length).toBeGreaterThan(0);
    expect(screen.queryByText(/Set tempo/i)).toBeNull();
    expect(screen.queryByText(/Set time sig/i)).toBeNull();
    for (const head of heads()) {
      expect(head.textContent).not.toMatch(/♩|bpm/);
      expect(head.querySelector(INTERACTIVE)).toBeNull();
    }
  });

  it('the header carries no data-chart-control, so a tap there is a chart tap (#676)', () => {
    renderChart({ tempoBpm: 96, timeSignature: '3/4' });
    for (const meta of metas()) expect(meta.closest('[data-chart-control]')).toBeNull();
  });
});

describe('BarstockViewer paged mode: personal settings', () => {
  function openModal(props: Partial<React.ComponentProps<typeof BarstockViewer>> = {}) {
    const onUpdateRendition = vi.fn(async () => {});
    const onKeyChange = vi.fn();
    const utils = renderChart({ onUpdateRendition, onKeyChange, ...props });
    fireEvent.click(screen.getByRole('button', { name: 'Chart Options' }));
    return { ...utils, onUpdateRendition, onKeyChange };
  }

  it('a barline style persists to the profile defaults only, keeping textScale, spacing and pageTextStep', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const saved = profile.stored;
    profile.stored = { ...saved, pageTextStep: 1 };
    try {
      const { onUpdateRendition } = openModal();
      fireEvent.click(screen.getByRole('radio', { name: 'Chords only' }));
      expect(profile.setBarstockDefaults).toHaveBeenCalledTimes(1);
      expect(profile.setBarstockDefaults.mock.calls[0][0]).toMatchObject({
        barlineStyle: 'chords', textScale: 7, spacing: 30, pageTextStep: 1, showBarlines: true,
      });
      expect(screen.getByTestId('barstock-paged-body').querySelector('.sb-sheet')!.classList.contains('sb-bars-chords')).toBe(true);
      act(() => { vi.advanceTimersByTime(1000); });
      expect(onUpdateRendition).not.toHaveBeenCalled();
    } finally {
      profile.stored = saved;
    }
  });

  it('paged barlines seed from the account default', () => {
    const saved = profile.stored;
    profile.stored = { ...saved, showBarlines: false };
    try {
      openModal();
      expect(screen.getByRole('radio', { name: 'None' }).getAttribute('aria-checked')).toBe('true');
      expect(screen.getByTestId('barstock-paged-body').querySelectorAll('.sb-bar')).toHaveLength(0);
    } finally {
      profile.stored = saved;
    }
  });

  it('Larger text persists pageTextStep 1 and never touches the rendition', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { onUpdateRendition } = openModal();
    fireEvent.click(screen.getByRole('button', { name: 'Larger text' }));
    expect(profile.setBarstockDefaults).toHaveBeenCalledTimes(1);
    expect(profile.setBarstockDefaults.mock.calls[0][0]).toMatchObject({ pageTextStep: 1, textScale: 7, spacing: 30 });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(onUpdateRendition).not.toHaveBeenCalled();
  });

  it('Larger text leaves a stored barlineStyle the viewer does not know untouched', () => {
    const saved = profile.stored;
    profile.stored = { ...saved, barlineStyle: 'dashed' as never };
    try {
      openModal();
      fireEvent.click(screen.getByRole('button', { name: 'Larger text' }));
      expect(profile.setBarstockDefaults).toHaveBeenCalledTimes(1);
      const written = profile.setBarstockDefaults.mock.calls[0][0] as Record<string, unknown>;
      expect(written.pageTextStep).toBe(1);
      expect(written.barlineStyle).toBe('dashed');
    } finally {
      profile.stored = saved;
    }
  });

  it('a key tapped in the modal reaches onKeyChange in chart form', () => {
    const { onKeyChange } = openModal();
    const grid = screen.getByText(/Published key/).parentElement!;
    fireEvent.click(within(grid).getByRole('button', { name: 'D' }));
    expect(onKeyChange).toHaveBeenCalledWith('D');
  });
});

describe('BarstockViewer paged mode: keyboard', () => {
  it('ArrowRight turns the page; on the last page it goes to the next setlist song', () => {
    setViewport(768, 1024);
    const nav = setlistNav();
    renderChart({ chartContent: LONG_CHART, setlistNav: nav });
    expect(indicator()).toBe('(page 1 of 3)');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(indicator()).toBe('(page 2 of 3)');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(indicator()).toBe('(page 3 of 3)');
    expect(nav.onNextSong).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(nav.onNextSong).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(indicator()).toBe('(page 2 of 3)');
  });

  it('ArrowRight does not make a hidden toolbar visible', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    setViewport(768, 1024);
    renderChart({ chartContent: LONG_CHART });
    act(() => { vi.advanceTimersByTime(NAV_HIDE_MS); });
    const toolbar = screen.getByTestId('barstock-toolbar');
    expect(toolbar.className).toContain('opacity-0');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(indicator()).toBe('(page 2 of 3)');
    expect(toolbar.className).toContain('opacity-0');
    expect(toolbar.className).not.toContain('opacity-100');
  });
});

// #676: in paged mode a tap on the page (or the letterbox around it) toggles
// the toolbar; a tap on a row arms the start (#670) and is spent on that.
describe('BarstockViewer paged mode: toolbar tap-to-hide (#676)', () => {
  const toolbarClass = () => screen.getByTestId('barstock-toolbar').className;

  it('a tap on the page body hides the toolbar; a second tap shows it', () => {
    setViewport(768, 1024);
    renderChart({ chartContent: LONG_CHART });
    expect(toolbarClass()).toContain('opacity-100');
    fireEvent.click(screen.getByTestId('barstock-paged-body'));
    expect(toolbarClass()).toContain('opacity-0');
    fireEvent.click(screen.getByTestId('barstock-paged-body'));
    expect(toolbarClass()).toContain('opacity-100');
  });

  it('with no metronome in play, a tap on a row is a chart tap: it toggles the toolbar and arms nothing', () => {
    setViewport(768, 1024);
    renderChart({ chartContent: LONG_CHART });
    const row = document.querySelector<HTMLElement>('.sbv-page [data-measure-start]')!;
    expect(row).not.toBeNull();
    fireEvent.click(row);
    expect(document.querySelector('.sbv-page .sb-dot')).toBeNull();
    expect(toolbarClass()).toContain('opacity-0');
  });

  it('with the metronome open, a tap on a row arms it and leaves the toolbar as it was (one action per tap)', () => {
    setViewport(768, 1024);
    renderChart({ chartContent: LONG_CHART });
    fireEvent.click(screen.getByLabelText('Metronome'));
    const row = document.querySelector<HTMLElement>('.sbv-page [data-measure-start]')!;
    expect(row).not.toBeNull();
    fireEvent.click(row);
    expect(document.querySelector('.sbv-page .sb-dot')?.getAttribute('data-dot')).toBe('armed');
    expect(toolbarClass()).toContain('opacity-100');
  });

  it('the metronome panel carries the Preview on chart open block (the viewer passes previewSettings)', () => {
    localStorage.setItem('metronome.showMore', 'true');
    setViewport(768, 1024);
    renderChart({ chartContent: LONG_CHART });
    fireEvent.click(screen.getByLabelText('Metronome'));
    expect(screen.getByText('Preview on chart open')).toBeTruthy();
  });

  it('closing the metronome with no session live drops the armed row', () => {
    setViewport(768, 1024);
    renderChart({ chartContent: LONG_CHART });
    fireEvent.click(screen.getByLabelText('Metronome'));
    fireEvent.click(document.querySelector<HTMLElement>('.sbv-page [data-measure-start]')!);
    expect(document.querySelector('.sbv-page .sb-dot')?.getAttribute('data-dot')).toBe('armed');
    fireEvent.pointerDown(document.body); // dismisses the floating metronome
    expect(document.querySelector('[data-metronome-overlay]')).toBeNull();
    expect(document.querySelector('.sbv-page .sb-dot')).toBeNull();
    fireEvent.click(document.body); // spend swallowNextClick
  });
});

describe('BarstockViewer paged mode: metronome dot', () => {
  const LOOP_CHART = `Title: Loop\nKey: C\nTempo: 240\nTime: 4/4\n\n[A]\n| C |\nrow one\n| F |\nrow two\n| G |\nrow three\n`;
  const dot = () => document.querySelector('.sbv-page .sb-dot');
  const rowAt = (start: number) => document.querySelector<HTMLElement>(`.sbv-page [data-measure-start="${start}"]`)!;
  async function beats(n: number) {
    for (let i = 0; i < n; i++) {
      await act(async () => { fake.engines[0].fireBeat(i % 4); await Promise.resolve(); });
    }
  }
  // Rows arm only once the metronome is invoked: open the panel, then tap.
  // Portrait, so the panel is the bottom sheet and a click on a row reaches
  // the row: with the column docked that click closes the column and arms
  // nothing (2026-12-27; its own test is in the landscape split block).
  beforeEach(() => setViewport(768, 1024));
  const openMetronome = () => fireEvent.click(screen.getByLabelText('Metronome'));
  async function pressPlay() {
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Play' })); await Promise.resolve(); });
  }
  async function play() {
    openMetronome();
    await pressPlay();
  }

  it('a tap while idle (metronome open) arms the row; Play starts there; the dot advances by bar and loops', async () => {
    renderChart({ chartContent: LOOP_CHART, tempoBpm: 240, timeSignature: '4/4' });
    expect(dot()).toBeNull();
    openMetronome();
    fireEvent.click(rowAt(1));
    expect(dot()!.getAttribute('data-dot')).toBe('armed');
    expect(dot()!.parentElement).toBe(rowAt(1));

    await pressPlay();
    // Count-in is off in this profile mock; the first beat is the song's.
    await beats(1);
    expect(dot()!.getAttribute('data-dot')).toBe('playing');
    expect(dot()!.parentElement).toBe(rowAt(1));
    await beats(4);
    expect(dot()!.parentElement).toBe(rowAt(2));
    await beats(4);
    expect(dot()!.parentElement).toBe(rowAt(0)); // looped past the last bar
  });

  it('after an interruption the click restarts at beat one and the dot stays on the bar it was in, then moves on at that bar\'s end', async () => {
    renderChart({ chartContent: LOOP_CHART, tempoBpm: 240, timeSignature: '4/4' });
    await play();
    const fire = async (beat: number, restarted = false) => {
      await act(async () => { fake.engines[0].fireBeat(beat, restarted); await Promise.resolve(); });
    };
    for (const b of [0, 1, 2, 3, 0, 1]) await fire(b);
    expect(dot()!.parentElement).toBe(rowAt(1));
    await fire(0, true); // the restart: beat one of bar 2 again
    await fire(1);
    await fire(2);
    expect(dot()!.parentElement).toBe(rowAt(1)); // without the realignment it is already on row 2
    await fire(3);
    await fire(0);
    expect(dot()!.parentElement).toBe(rowAt(2));
  });

  it.each(['3/4', '6/4'])('a change from 4/4 to %s while playing leaves the dot on its bar, and it moves on when that bar ends', async (meter) => {
    const beatsInBar = Number(meter.split('/')[0]);
    renderChart({ chartContent: LOOP_CHART, tempoBpm: 240, timeSignature: '4/4' });
    await play();
    const fire = async (beat: number, restarted = false) => {
      await act(async () => { fake.engines[0].fireBeat(beat, restarted); await Promise.resolve(); });
    };
    for (const b of [0, 1, 2, 3, 0, 1, 2, 3, 0, 1]) await fire(b); // bar 3, two beats in
    expect(dot()!.parentElement).toBe(rowAt(2));
    // The toolbar's Metronome button stops a playing click; the pill's options button opens the sheet.
    fireEvent.click(screen.getAllByLabelText('Metronome options')[0]);
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Time Signature'), { target: { value: meter } });
      await Promise.resolve();
    });
    expect(fake.engines[0].timeSignature).toBe(meter);
    expect(dot()!.parentElement).toBe(rowAt(2));
    await fire(0, true); // the click restarts the bar in the new signature
    // Before the fix the dot left bar 3 here: on to the next bar in 3/4, back to bar 2 in 6/4.
    expect(dot()!.parentElement).toBe(rowAt(2));
    for (let b = 1; b < beatsInBar - 1; b++) await fire(b);
    expect(dot()!.parentElement).toBe(rowAt(2));
    await fire(beatsInBar - 1);
    await fire(0);
    expect(dot()!.parentElement).toBe(rowAt(0)); // the chart has three bars: on to the next, which is the first
  });

  it('a second tap on the armed row disarms it; Play then starts at the top', async () => {
    renderChart({ chartContent: LOOP_CHART, tempoBpm: 240, timeSignature: '4/4' });
    openMetronome();
    fireEvent.click(rowAt(1));
    expect(dot()!.getAttribute('data-dot')).toBe('armed');
    expect(dot()!.parentElement).toBe(rowAt(1));
    fireEvent.click(rowAt(1));
    expect(dot()).toBeNull();

    await pressPlay();
    await beats(1);
    expect(dot()!.getAttribute('data-dot')).toBe('playing');
    expect(dot()!.parentElement).toBe(rowAt(0));
  });

  it('a tap while playing lands on the next downbeat', async () => {
    renderChart({ chartContent: LOOP_CHART, tempoBpm: 240, timeSignature: '4/4' });
    await play();
    await beats(2); // mid-bar on row 0
    fireEvent.click(rowAt(2));
    expect(dot()!.parentElement).toBe(rowAt(0)); // not yet
    await beats(1); // beat 3: the next beat, not a downbeat
    expect(dot()!.parentElement).toBe(rowAt(0));
    await beats(1); // the downbeat of bar 2
    expect(dot()!.parentElement).toBe(rowAt(2));
    // #238: the jump rebases the start; the engine is never restarted.
    expect(fake.engines[0].start).toHaveBeenCalledTimes(1);
  });

  it('a tap on the last row while on it loops cleanly: the dot never leaves the chart', async () => {
    renderChart({ chartContent: LOOP_CHART, tempoBpm: 240, timeSignature: '4/4' });
    await play();
    await beats(8); // songMeasure 2: the last row
    expect(dot()!.parentElement).toBe(rowAt(2));
    fireEvent.click(rowAt(2));
    const seen: number[] = [];
    for (let i = 0; i < 8; i++) {
      await beats(1);
      const d = dot();
      expect(d).not.toBeNull();
      const start = Number(d!.parentElement!.getAttribute('data-measure-start'));
      expect(start).toBeLessThan(3); // totalMeasures
      expect(start).toBeGreaterThanOrEqual(0);
      seen.push(start);
    }
    // Beats 9-12 stay on the last bar; beat 12 lands the jump on it again;
    // beat 16 loops to the top.
    expect(seen).toEqual([2, 2, 2, 2, 2, 2, 2, 0]);
    expect(fake.engines[0].start).toHaveBeenCalledTimes(1);
  });

  it('a tap during the count-in moves this play\'s start; the dot is hollow until the song begins', async () => {
    localStorage.setItem('metronome.countInBars', '1');
    renderChart({ chartContent: LOOP_CHART, tempoBpm: 240, timeSignature: '4/4' });
    openMetronome();
    fireEvent.click(rowAt(1));
    await pressPlay();
    expect(dot()!.getAttribute('data-dot')).toBe('armed');
    expect(dot()!.parentElement).toBe(rowAt(1));
    await beats(1); // count-in beat
    fireEvent.click(rowAt(2));
    expect(dot()!.getAttribute('data-dot')).toBe('armed');
    expect(dot()!.parentElement).toBe(rowAt(2));
    await beats(2); // still counting in
    expect(dot()!.getAttribute('data-dot')).toBe('armed');
    expect(dot()!.parentElement).toBe(rowAt(2));
    await beats(1); // count-in complete: song beats run from here
    expect(dot()!.getAttribute('data-dot')).toBe('playing');
    expect(dot()!.parentElement).toBe(rowAt(2));
    await beats(1); // first song beat
    expect(dot()!.getAttribute('data-dot')).toBe('playing');
    expect(dot()!.parentElement).toBe(rowAt(2));
    expect(fake.engines[0].start).toHaveBeenCalledTimes(1);
  });

  it('Play pressed mid-preview starts on the armed row with no row-0 reading', async () => {
    profile.metronomePreview = { audio: true, visual: false, measures: 2 };
    renderChart({ chartContent: LOOP_CHART, tempoBpm: 240, timeSignature: '4/4' });
    // Engine side effects run in a microtask; flush so the preview starts.
    await act(async () => { await Promise.resolve(); });
    expect(fake.engines[0].start).toHaveBeenCalledTimes(1); // the open preview
    await beats(5); // into the second preview bar: totalBeatsPlayed is 5
    openMetronome();
    fireEvent.click(rowAt(2)); // not playing: arms
    expect(dot()!.getAttribute('data-dot')).toBe('armed');
    expect(dot()!.parentElement).toBe(rowAt(2));
    await pressPlay(); // START hand-off: isPlaying and totalBeatsPlayed (5 % 4) change together
    expect(dot()!.getAttribute('data-dot')).toBe('playing');
    expect(dot()!.parentElement).toBe(rowAt(2));
    expect(fake.engines[0].start).toHaveBeenCalledTimes(1); // hand-off, no restart
    await beats(1);
    expect(dot()!.parentElement).toBe(rowAt(2));
  });

  it('Space starts a session in paged mode, as it does in scroll mode', async () => {
    renderChart({ chartContent: LOOP_CHART, tempoBpm: 240, timeSignature: '4/4' });
    await act(async () => { fireEvent.keyDown(document, { key: ' ' }); await Promise.resolve(); });
    expect(fake.engines[0].start).toHaveBeenCalled();
  });

  // A following user's viewer sits under the follower view and still hears the
  // keyboard: Space must not start a metronome nobody can see (#705 review).
  it('Space does not start a session for a following user', async () => {
    renderChart({ chartContent: LOOP_CHART, tempoBpm: 240, timeSignature: '4/4', isFollowing: true });
    await act(async () => { fireEvent.keyDown(document, { key: ' ' }); await Promise.resolve(); });
    expect(fake.engines.some(engine => engine.start.mock.calls.length > 0)).toBe(false);
  });

  // #725: Chrome leaves focus on a toolbar button after a click. Space after
  // that tap means "the metronome", not "press that button again".
  describe('#725: Space after a toolbar tap', () => {
    /** A pointer tap as Chrome delivers it: pointerdown, focus, click. */
    const tap = (el: HTMLElement) => {
      fireEvent.pointerDown(el);
      el.focus();
      fireEvent.click(el);
    };
    const toolbarMetronome = () => within(screen.getByTestId('barstock-toolbar')).getByLabelText('Metronome');
    const space = () => {
      const event = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
      act(() => { (document.activeElement ?? document).dispatchEvent(event); });
      return event;
    };

    it('tap Metronome (overlay up): Space is swallowed, not re-activating the focused button', () => {
      renderChart({ chartContent: LOOP_CHART, tempoBpm: 240, timeSignature: '4/4' });
      tap(toolbarMetronome());
      expect(document.querySelector('[data-metronome-overlay]')).not.toBeNull();
      expect(document.activeElement).toBe(toolbarMetronome());
      const event = space();
      expect(event.defaultPrevented).toBe(true);
      expect(fake.engines.some(engine => engine.start.mock.calls.length > 0)).toBe(false);
      expect(document.querySelector('[data-metronome-overlay]')).not.toBeNull();
    });

    it('tap Metronome twice (session playing, button still focused): Space pauses it', async () => {
      renderChart({ chartContent: LOOP_CHART, tempoBpm: 240, timeSignature: '4/4' });
      tap(toolbarMetronome());
      await act(async () => { tap(toolbarMetronome()); await Promise.resolve(); });
      expect(fake.engines[0].start).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(toolbarMetronome());
      const event = space();
      await act(async () => { await Promise.resolve(); });
      expect(event.defaultPrevented).toBe(true);
      expect(fake.engines.some(engine => engine.stop.mock.calls.length > 0)).toBe(true);
    });

    it('tap Chart Options then its Close (focus on Close): Space starts a session', async () => {
      renderChart({ chartContent: LOOP_CHART, tempoBpm: 240, timeSignature: '4/4' });
      tap(screen.getByRole('button', { name: 'Chart Options' }));
      tap(closeButton());
      expect(document.activeElement).toBe(closeButton());
      const event = space();
      await act(async () => { await Promise.resolve(); });
      expect(event.defaultPrevented).toBe(true);
      expect(fake.engines[0].start).toHaveBeenCalled();
    });

    it('a toolbar button reached by Tab keeps Space as its own activation', () => {
      renderChart({ chartContent: LOOP_CHART, tempoBpm: 240, timeSignature: '4/4' });
      fireEvent.keyDown(document, { key: 'Tab' });
      screen.getByRole('button', { name: 'Chart Options' }).focus();
      const event = space();
      expect(event.defaultPrevented).toBe(false);
      expect(fake.engines.some(engine => engine.start.mock.calls.length > 0)).toBe(false);
    });
  });

  it('a lyrics-only chart plays with no dot and no crash', async () => {
    renderChart({ chartContent: 'Title: Words\nKey: C\n\n[Verse 1]\nJust words here\nAnd more words\n' });
    await play();
    await beats(6);
    expect(dot()).toBeNull();
  });
});

// #660: in landscape at ≥1000px the metronome and Chart Options dock on the
// right and the paged body's container narrows by the panel width; the body
// re-lays through its ResizeObserver (BarstockPagedBody) and keeps its measure.
// #883, #1021: a song that opens with more than one page says so once.
describe('BarstockViewer paged mode: page-count toast (#883)', () => {
  const toast = () => screen.queryByTestId('page-count-toast');

  it('portrait: "Page 1 of 3" shows once the pages are laid out, and a page turn hides it', () => {
    setViewport(768, 1024);
    renderChart({ chartContent: LONG_CHART });
    expect(toast()?.textContent).toBe('Page 1 of 3');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(indicator()).toBe('(page 2 of 3)');
    expect(toast()).toBeNull();
  });

  it('moving from a one-page song to a three-page song shows it for the new song', () => {
    setViewport(768, 1024);
    const queryClient = new QueryClient();
    const viewer = (songTitle: string, chartContent: string) => (
      <QueryClientProvider client={queryClient}>
        <BarstockViewer
          chartContent={chartContent}
          songTitle={songTitle}
          defaultKey="C"
          tempoBpm={null}
          tempoStyle={null}
          timeSignature={null}
          composer={null}
          onClose={vi.fn()}
        />
      </QueryClientProvider>
    );
    const { rerender } = render(viewer('Blue Bossa', SHORT_CHART));
    fireResize();
    expect(indicator()).toBe('(1 page)');
    expect(toast()).toBeNull();
    rerender(viewer('Monday Comes too Early', LONG_CHART));
    fireResize();
    expect(indicator()).toBe('(page 1 of 3)');
    expect(toast()?.textContent).toBe('Page 1 of 3');
  });

  it('a one-page song shows no toast', () => {
    setViewport(768, 1024);
    renderChart();
    expect(toast()).toBeNull();
  });

  it('landscape shows it too: BarStock shows one page at a time in every orientation', () => {
    setViewport(1024, 768);
    renderChart({ chartContent: LONG_CHART });
    const shown = indicator()!.match(/^\(page 1 of ([2-9])\)$/);
    expect(shown).not.toBeNull();
    expect(toast()?.textContent).toBe(`Page 1 of ${shown![1]}`);
  });
});

describe('BarstockViewer paged mode: landscape split (#660)', () => {
  const root = () => document.querySelector<HTMLElement>('[data-testid="barstock-viewer-root"]')!;
  const region = () => document.querySelector<HTMLElement>('[data-testid="barstock-chart-region"]')!;
  const overlay = () => document.querySelector('[data-metronome-overlay]');

  it('iPad landscape: the metronome docks and the chart region takes a 420px right inset; the root, the fullscreen element, takes none', () => {
    setViewport(1180, 820);
    renderChart();
    expect(region().style.right).toBe('');
    fireEvent.click(screen.getByLabelText('Metronome'));
    expect(overlay()!.getAttribute('data-docked')).toBe('true');
    expect(region().style.right).toBe('420px');
    expect(root().style.right).toBe('');
    // Escape closes it and the inset goes.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(overlay()).toBeNull();
    expect(region().style.right).toBe('');
  });

  it('docked: a tap on the page closes the metronome and arms no row', () => {
    setViewport(1180, 820);
    renderChart({ chartContent: LONG_CHART });
    fireEvent.click(screen.getByLabelText('Metronome'));
    expect(overlay()!.getAttribute('data-docked')).toBe('true');
    const toolbarBefore = screen.getByTestId('barstock-toolbar').className;
    const row = document.querySelector<HTMLElement>('.sbv-page [data-measure-start]')!;
    expect(row).not.toBeNull();
    // The pointer-down alone closes nothing; the click does.
    fireEvent.pointerDown(row);
    expect(overlay()).not.toBeNull();
    fireEvent.click(row);
    expect(overlay()).toBeNull();
    expect(region().style.right).toBe('');
    expect(document.querySelector('.sbv-page .sb-dot-armed')).toBeNull();
    expect(document.querySelector('.sbv-page .sb-dot')).toBeNull();
    expect(screen.getByTestId('barstock-toolbar').className).toBe(toolbarBefore);
  });

  it('docked: a tap on the page body, off any row, closes the metronome too', () => {
    setViewport(1180, 820);
    renderChart();
    fireEvent.click(screen.getByLabelText('Metronome'));
    fireEvent.click(screen.getByTestId('barstock-paged-body'));
    expect(overlay()).toBeNull();
    expect(region().style.right).toBe('');
  });

  it('the toolbar, the page and the badge are inside the region; docked Chart Options is beside it, inside the root', () => {
    setViewport(1180, 820);
    renderChart();
    fireEvent.click(screen.getByRole('button', { name: 'Chart Options' }));
    const frame = document.querySelector<HTMLElement>('[data-chart-options-frame]')!;
    for (const id of ['barstock-toolbar', 'barstock-paged-body', 'barstock-note-badge']) {
      expect(region().contains(screen.getByTestId(id)), id).toBe(true);
    }
    expect(region().contains(frame)).toBe(false);
    expect(root().contains(frame)).toBe(true);
  });

  it('Chart Options docks and stays open across a key tap (ruling 5)', () => {
    setViewport(1180, 820);
    const onKeyChange = vi.fn();
    renderChart({ onKeyChange });
    fireEvent.click(screen.getByRole('button', { name: 'Chart Options' }));
    const frame = document.querySelector('[data-chart-options-frame]')!;
    expect(frame.getAttribute('data-docked')).toBe('true');
    expect(region().style.right).toBe('420px');
    expect(root().style.right).toBe('');
    fireEvent.click(within(frame as HTMLElement).getByText('G'));
    expect(onKeyChange).toHaveBeenCalledWith('G');
    expect(document.querySelector('[data-chart-options-frame]')).not.toBeNull();
    expect(screen.getByText('Your view')).toBeTruthy();
    // The viewer Close dismisses it first (#658).
    fireEvent.click(closeButton());
    expect(document.querySelector('[data-chart-options-frame]')).toBeNull();
    expect(region().style.right).toBe('');
  });

  it('portrait: the bottom sheet, no inset, a tap outside closes it', () => {
    setViewport(768, 1024);
    renderChart();
    fireEvent.click(screen.getByLabelText('Metronome'));
    expect(overlay()!.getAttribute('data-docked')).toBeNull();
    expect(region().style.right).toBe('');
    fireEvent.pointerDown(document.body);
    expect(overlay()).toBeNull();
    fireEvent.click(document.body); // spend swallowNextClick
  });

  it('a wide, short desktop window is a phone (#728) and, being landscape at ≥1000px, still docks the panel (#660)', () => {
    setViewport(1180, 560);
    renderChart();
    expect(screen.getByTestId('barstock-paged-body').getAttribute('data-phone-layout')).toBe('true');
    fireEvent.click(screen.getByLabelText('Metronome'));
    expect(overlay()!.getAttribute('data-docked')).toBe('true');
    expect(region().style.right).toBe('420px');
    expect(root().style.right).toBe('');
    // The phone dock is in the region, so it narrows with the page.
    expect(region().contains(screen.getByTestId('barstock-phone-dock'))).toBe(true);
  });
});

// PR 4 of the toolbar pill plan: Fullscreen in BarStock, as in the PDF viewer.
// The root goes fullscreen; the docked inset stays on the chart region.
describe('BarstockViewer: Fullscreen', () => {
  withFullscreenEnabled();
  const root = () => screen.getByTestId('barstock-viewer-root');
  const region = () => screen.getByTestId('barstock-chart-region');
  let element: Element | null = null;
  let exitFullscreen = vi.fn(async () => {});
  let own: { element?: PropertyDescriptor; exit?: PropertyDescriptor } = {};
  const restoreOwn = (key: 'fullscreenElement' | 'exitFullscreen', desc: PropertyDescriptor | undefined) => {
    if (desc) Object.defineProperty(document, key, desc);
    else Reflect.deleteProperty(document, key);
  };

  beforeEach(() => {
    element = null;
    own = {
      element: Object.getOwnPropertyDescriptor(document, 'fullscreenElement'),
      exit: Object.getOwnPropertyDescriptor(document, 'exitFullscreen'),
    };
    exitFullscreen = vi.fn(async () => {
      element = null;
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => element });
    Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exitFullscreen });
  });

  afterEach(() => {
    restoreOwn('fullscreenElement', own.element);
    restoreOwn('exitFullscreen', own.exit);
  });

  /** The root's requestFullscreen, as a browser's: it becomes the fullscreen element and the change fires. */
  const stubRequest = () => {
    const el = root();
    const request = vi.fn(async () => {
      element = el;
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    Object.defineProperty(el, 'requestFullscreen', { configurable: true, value: request });
    return request;
  };
  const openMenu = () => {
    fireEvent.click(screen.getByLabelText('More options'));
    return screen.getByLabelText('More options').closest('[data-overflow-menu]')!.lastElementChild as HTMLElement;
  };
  const enterFromMenu = async () => {
    const request = stubRequest();
    const menu = openMenu();
    await act(async () => { fireEvent.click(within(menu).getByRole('button', { name: 'Fullscreen' })); });
    return request;
  };

  it('⋯ has Fullscreen and no Download, and Fullscreen puts the viewer root into fullscreen', async () => {
    renderChart();
    const request = stubRequest();
    const menu = openMenu();
    expect(within(menu).queryByRole('button', { name: /^(Download|Share)$/ })).toBeNull();
    await act(async () => { fireEvent.click(within(menu).getByRole('button', { name: 'Fullscreen' })); });
    expect(request).toHaveBeenCalledTimes(1);
    expect(document.fullscreenElement).toBe(root());
  });

  it('in fullscreen the row reads Exit Fullscreen, and it leaves fullscreen', async () => {
    renderChart();
    await enterFromMenu();
    const menu = openMenu();
    expect(within(menu).queryByRole('button', { name: 'Fullscreen' })).toBeNull();
    await act(async () => { fireEvent.click(within(menu).getByRole('button', { name: 'Exit Fullscreen' })); });
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
    expect(document.fullscreenElement).toBeNull();
  });

  it('f enters fullscreen; Escape leaves it first and a second Escape closes the chart', async () => {
    const onClose = vi.fn();
    renderChart({ onClose });
    const request = stubRequest();
    await act(async () => { fireEvent.keyDown(window, { key: 'f' }); });
    expect(request).toHaveBeenCalledTimes(1);
    expect(document.fullscreenElement).toBe(root());
    await act(async () => { fireEvent.keyDown(window, { key: 'Escape' }); });
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(document.fullscreenElement).toBeNull();
    await act(async () => { fireEvent.keyDown(window, { key: 'Escape' }); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a second f leaves fullscreen', async () => {
    renderChart();
    stubRequest();
    await act(async () => { fireEvent.keyDown(window, { key: 'f' }); });
    await act(async () => { fireEvent.keyDown(window, { key: 'F' }); });
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
    expect(document.fullscreenElement).toBeNull();
  });

  it('a surface that covers the viewer (Versions, the follower view) leaves fullscreen so it can be seen', async () => {
    const { rerender } = renderChart();
    stubRequest();
    await act(async () => { fireEvent.keyDown(window, { key: 'f' }); });
    expect(document.fullscreenElement).toBe(root());
    expect(exitFullscreen).not.toHaveBeenCalled();
    await act(async () => { rerender(chartElement({ covered: true })); });
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
    expect(document.fullscreenElement).toBeNull();
  });

  it('covered while not fullscreen leaves nothing to exit', async () => {
    const { rerender } = renderChart();
    await act(async () => { rerender(chartElement({ covered: true })); });
    expect(exitFullscreen).not.toHaveBeenCalled();
  });

  it('where the browser has no element fullscreen (an iPhone), ⋯ has no Fullscreen row', () => {
    const restore = setFullscreenEnabled(false);
    try {
      renderChart();
      const menu = openMenu();
      expect(within(menu).getByRole('button', { name: 'Send feedback' })).toBeTruthy();
      expect(within(menu).queryByRole('button', { name: 'Fullscreen' })).toBeNull();
    } finally {
      restore();
    }
  });

  it('docked in fullscreen: Chart Options sits on the right inside the fullscreen root, and the region, not the root, takes the inset', async () => {
    setViewport(1180, 820);
    renderChart();
    await enterFromMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Chart Options' }));
    const frame = document.querySelector<HTMLElement>('[data-chart-options-frame]')!;
    expect(frame.getAttribute('data-docked')).toBe('true');
    expect(root().contains(frame)).toBe(true);
    expect(region().style.right).toBe('420px');
    expect(root().style.right).toBe('');
  });

  it('in fullscreen the metronome portals into the fullscreen root and docks', async () => {
    setViewport(1180, 820);
    renderChart();
    await enterFromMenu();
    fireEvent.click(screen.getByLabelText('Metronome'));
    const overlay = document.querySelector('[data-metronome-overlay]')!;
    expect(overlay.getAttribute('data-docked')).toBe('true');
    expect(overlay.parentElement).toBe(root());
    expect(region().style.right).toBe('420px');
  });
});

// chartOpenWatch.ts reports an open that draws nothing; the viewer is what
// tells it the chart has been drawn, and that the viewer has gone away.
describe('chart-open watch', () => {
  beforeEach(() => {
    vi.mocked(markChartRendered).mockClear();
    vi.mocked(markChartClosed).mockClear();
    vi.mocked(reportHandledError).mockClear();
  });

  it('paged: says rendered once the pages are laid out, not before', () => {
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <BarstockViewer
          chartContent={SHORT_CHART} songTitle="All of Me" defaultKey="C"
          tempoBpm={null} tempoStyle={null} timeSignature={null} composer={null} onClose={vi.fn()}
        />
      </QueryClientProvider>,
    );
    expect(markChartRendered).not.toHaveBeenCalled();
    fireResize();
    expect(markChartRendered).toHaveBeenCalled();
  });

  it('says closed when the viewer goes away', () => {
    const { unmount } = renderChart();
    expect(markChartClosed).not.toHaveBeenCalled();
    unmount();
    expect(markChartClosed).toHaveBeenCalledTimes(1);
  });

  it('reports a chart that parses to no rows', () => {
    renderChart({ chartContent: 'Title: Empty\nKey: C\n' });
    expect(reportHandledError).toHaveBeenCalledWith('Chart open: the chart has no rows', expect.any(String));
  });

  it('does not report a chart that has rows', () => {
    renderChart();
    expect(reportHandledError).not.toHaveBeenCalled();
  });
});

// #1087, Phase 3: the chords view (a chart opened with `derived`) draws square
// rows; every other BarStock chart keeps its flowing rows.
describe('BarstockViewer paged mode: the chords view draws square rows (#1087)', () => {
  it('derived: the paged body draws square rows', () => {
    const { container } = renderChart({ derived: true });
    expect(container.querySelector('.sbv-page')!.classList.contains('sb-square')).toBe(true);
    expect(container.querySelectorAll('.sbv-page [data-measure]').length).toBeGreaterThan(0);
  });

  it('not derived: no square rows', () => {
    const { container } = renderChart();
    expect(container.querySelector('.sbv-page')!.classList.contains('sb-square')).toBe(false);
    expect(container.querySelectorAll('[data-measure]')).toHaveLength(0);
  });
});

// The pedal key sink: a hidden text field that holds focus on a touch device so a
// page-turner pedal reaches the window key listener (PedalKeySink.tsx).
describe('BarstockViewer paged mode: the pedal key sink', () => {
  const PEDAL_CHART = `Title: Loop\nKey: C\nTempo: 240\nTime: 4/4\n\n[A]\n| C |\nrow one\n| F |\nrow two\n| G |\nrow three\n`;
  const setTouchPoints = (n: number) => Object.defineProperty(navigator, 'maxTouchPoints', { value: n, configurable: true });
  const sink = () => document.querySelector<HTMLInputElement>('[data-pedal-sink]')!;
  beforeEach(() => setViewport(768, 1024));
  afterEach(() => setTouchPoints(0));

  it('touch, nothing else focused: the sink is the active element, and an arrow on it turns the page and back', () => {
    setTouchPoints(5);
    renderChart({ chartContent: LONG_CHART });
    expect(document.activeElement).toBe(sink());
    expect(indicator()).toBe('(page 1 of 3)');
    fireEvent.keyDown(sink(), { key: 'ArrowRight' });
    expect(indicator()).toBe('(page 2 of 3)');
    fireEvent.keyDown(sink(), { key: 'ArrowLeft' });
    expect(indicator()).toBe('(page 1 of 3)');
  });

  it('with the sink focused, Space still toggles the metronome and Escape still closes the viewer', async () => {
    setTouchPoints(5);
    const onClose = vi.fn();
    renderChart({ chartContent: PEDAL_CHART, tempoBpm: 240, timeSignature: '4/4', onClose });
    expect(document.activeElement).toBe(sink());
    await act(async () => { fireEvent.keyDown(sink(), { key: ' ' }); await Promise.resolve(); });
    expect(fake.engines[0].start).toHaveBeenCalled();
    fireEvent.keyDown(sink(), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('opening the Chart Options modal takes focus off the sink; closing it returns focus to the sink', () => {
    setTouchPoints(5);
    renderChart({ chartContent: LONG_CHART });
    expect(document.activeElement).toBe(sink());
    fireEvent.click(screen.getByRole('button', { name: 'Chart Options' }));
    expect(document.activeElement).not.toBe(sink());
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(document.activeElement).toBe(sink());
  });

  it('opening the ⋯ menu takes focus off the sink', () => {
    setTouchPoints(5);
    renderChart({ chartContent: LONG_CHART });
    expect(document.activeElement).toBe(sink());
    fireEvent.click(screen.getByLabelText('More options'));
    expect(document.activeElement).not.toBe(sink());
  });

  // useMenuKeyboard hands focus back to the ⋯ trigger when the menu closes. A close
  // by pointer then gives the sink the focus (it is re-enabled that render); a close
  // by Escape leaves it on the trigger, as a keyboard user expects.
  it('closing the ⋯ menu with a tap returns focus to the sink', () => {
    setTouchPoints(5);
    renderChart({ chartContent: LONG_CHART });
    fireEvent.pointerDown(screen.getByLabelText('More options'));
    fireEvent.click(screen.getByLabelText('More options'));
    expect(document.activeElement).not.toBe(sink());
    fireEvent.pointerDown(screen.getByLabelText('More options'));
    fireEvent.click(screen.getByLabelText('More options'));
    expect(document.activeElement).toBe(sink());
  });

  it('closing the ⋯ menu with Escape leaves focus on the ⋯ trigger', () => {
    setTouchPoints(5);
    renderChart({ chartContent: LONG_CHART });
    fireEvent.pointerDown(screen.getByLabelText('More options'));
    fireEvent.click(screen.getByLabelText('More options'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.activeElement).toBe(screen.getByLabelText('More options'));
    expect(document.activeElement).not.toBe(sink());
  });

  it('no touch points: the sink is there and not focused, and arrows turn the page as before', () => {
    setTouchPoints(0);
    renderChart({ chartContent: LONG_CHART });
    expect(sink()).toBeTruthy();
    expect(document.activeElement).not.toBe(sink());
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(indicator()).toBe('(page 2 of 3)');
  });
});
