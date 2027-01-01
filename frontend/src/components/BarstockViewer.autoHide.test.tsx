// @vitest-environment happy-dom
//
// #469: BarstockViewer's toolbar auto-hides after inactivity, same
// NAV_HIDE_MS / +NAV_INTERACT_EXTEND_MS timing as the PDF viewer's toolbar
// pill (useAutoHide). Mock scaffold follows BarstockViewer.feedback.test.tsx.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BarstockViewer } from './BarstockViewer';
import { NAV_HIDE_MS, NAV_INTERACT_EXTEND_MS } from './pdfViewerLogic';
import { MetronomeEngine } from '@/lib/metronomeEngine';
import type { Setlist } from '@/types/setlist';
import { VIEWER_MENU_SURFACE } from '@/utils/viewerToolbarLogic';

// The paged body lays out through a ResizeObserver and getBoundingClientRect;
// both are stubbed (as in BarstockPagedBody.test.tsx) so the page, and the
// rows a tap can land on, render in vitest.
let observers: Array<() => void> = [];
class FakeResizeObserver {
  private cb: () => void;
  constructor(cb: () => void) { this.cb = cb; }
  observe() { observers.push(this.cb); }
  disconnect() { observers = observers.filter(o => o !== this.cb); }
  unobserve() {}
}
const fireResize = () => { act(() => { observers.forEach(cb => cb()); }); };

// An iPad in portrait: the metronome and Chart Options float (in landscape at
// ≥1000px they dock, #660, and a chart tap then leaves them open by rule).
// The two ⋯ cases narrow the window themselves.
const original = { w: window.innerWidth, h: window.innerHeight };
const setViewport = (w: number, h: number) => {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true });
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true, writable: true });
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setViewport(original.w, original.h);
});

beforeEach(() => {
  vi.useFakeTimers();
  setViewport(820, 1180);
  observers = [];
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    let width = 0;
    let height = 0;
    if (this.getAttribute('data-testid') === 'barstock-paged-body') {
      width = 1024;
      height = 700;
    } else if (this.hasAttribute('data-block')) {
      height = 200;
    } else if (this.style.visibility === 'hidden' && (this.querySelector('.sb-head') || this.querySelector('.sb-foot'))) {
      height = 40;
    }
    return { x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height, toJSON: () => ({}) } as DOMRect;
  });
});

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    metronomeAutoStart: false,
    // #197: default on; with no instrument prop the viewer still draws concert.
    barstockWrittenPitch: true,
    getBarstockDefaults: () => undefined,
    setBarstockDefaults: vi.fn(async () => {}),
  }),
}));

const setlistsState = vi.hoisted(() => ({
  setlists: [] as Setlist[],
  addItem: vi.fn(),
}));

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

vi.mock('@/contexts/GroupsContext', () => ({
  // Non-empty so the Share-with-band popover trigger renders (it's hidden
  // entirely when there are no groups) — needed to test the guard against
  // hiding the toolbar while that popover is open.
  useGroups: () => ({ groups: [{ id: 'g1', name: 'Test Band' }] }),
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' } }),
}));

vi.mock('@/services/chartOptionsRegistry', () => ({
  getChartOptionsRegistry: () => Promise.resolve({ options: [], choices: [] }),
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
    updatePlayhead: vi.fn(),
  }),
}));

const MAJOR_CHART = 'Title: All of Me\nKey: C\n\n[A]\n| C | C | E7 | E7 |\n^ You took my heart';

function renderChart(props: Partial<React.ComponentProps<typeof BarstockViewer>> = {}) {
  const result = render(
    <QueryClientProvider client={new QueryClient()}>
      <BarstockViewer
        chartContent={MAJOR_CHART}
        songTitle="All of Me"
        defaultKey="C"
        tempoBpm={null}
        tempoStyle={null}
        timeSignature={null}
        composer={null}
        onClose={vi.fn()}
        {...props}
      />
    </QueryClientProvider>,
  );
  fireResize();
  return result;
}

const toolbarOpacity = () => screen.getByTestId('barstock-toolbar').className;

describe('BarstockViewer toolbar auto-hide (#469)', () => {
  it('starts visible', () => {
    renderChart();
    expect(toolbarOpacity()).toContain('opacity-100');
  });

  // Public issue 156: the crossing from the PDF viewer. This viewer mounts for
  // the chart a key, pedal or swipe opened.
  it('opened by a quiet song change, the toolbar starts hidden and stays hidden; a tap on the chart brings it up', () => {
    renderChart({ quietToolbar: true });
    expect(toolbarOpacity()).toContain('opacity-0');
    act(() => { vi.advanceTimersByTime(NAV_HIDE_MS * 3); });
    expect(toolbarOpacity()).toContain('opacity-0');

    act(() => { fireEvent.click(document.querySelector<HTMLElement>('[data-viewer-chart]')!); });
    expect(toolbarOpacity()).toContain('opacity-100');
    act(() => { vi.advanceTimersByTime(NAV_HIDE_MS); });
    expect(toolbarOpacity()).toContain('opacity-0');
  });

  it("a follower's viewer opens with the toolbar up whatever was asked", () => {
    renderChart({ quietToolbar: true, isFollowing: true });
    expect(toolbarOpacity()).toContain('opacity-100');
  });

  it('hides after NAV_HIDE_MS of no interaction', () => {
    renderChart();
    act(() => {
      vi.advanceTimersByTime(NAV_HIDE_MS);
    });
    expect(toolbarOpacity()).toContain('opacity-0');
  });

  // #853 (Eric): on desktop the chrome shows on a click, not on hover.
  it('a window pointer move does not bring it back', () => {
    renderChart();
    act(() => {
      vi.advanceTimersByTime(NAV_HIDE_MS);
    });
    expect(toolbarOpacity()).toContain('opacity-0');

    act(() => {
      fireEvent.mouseMove(window);
      fireEvent.mouseMove(document.querySelector('[data-viewer-chart]')!);
    });
    expect(toolbarOpacity()).toContain('opacity-0');
  });

  it('a pointer move while visible does not extend the timer', () => {
    renderChart();
    act(() => { vi.advanceTimersByTime(NAV_HIDE_MS - 1); });
    act(() => { fireEvent.mouseMove(window); });
    act(() => { vi.advanceTimersByTime(1); });
    expect(toolbarOpacity()).toContain('opacity-0');
  });

  // #853: the BarStock keydown reveal is gone, so both viewers match; paging
  // keys never revealed and no other key does now.
  it('a key press does not bring it back', () => {
    renderChart();
    act(() => { vi.advanceTimersByTime(NAV_HIDE_MS); });
    act(() => {
      fireEvent.keyDown(window, { key: 'a' });
      fireEvent.keyDown(window, { key: 'Shift' });
    });
    expect(toolbarOpacity()).toContain('opacity-0');
  });

  it('tabbing onto a toolbar control brings it back and keeps it up while focused', () => {
    renderChart();
    act(() => { vi.advanceTimersByTime(NAV_HIDE_MS); });
    expect(toolbarOpacity()).toContain('opacity-0');
    act(() => {
      fireEvent.keyDown(document, { key: 'Tab' });
      screen.getByLabelText('Add to Setlist').focus();
    });
    expect(toolbarOpacity()).toContain('opacity-100');
    act(() => { vi.advanceTimersByTime(NAV_HIDE_MS * 3); });
    expect(toolbarOpacity()).toContain('opacity-100');
  });

  it('touching the pill grants the +NAV_INTERACT_EXTEND_MS extension', () => {
    renderChart();
    act(() => {
      fireEvent.pointerDown(screen.getByTestId('barstock-toolbar-pill'));
    });
    act(() => {
      vi.advanceTimersByTime(NAV_HIDE_MS);
    });
    // Base delay alone would have hidden it; the extension keeps it up.
    expect(toolbarOpacity()).toContain('opacity-100');

    act(() => {
      vi.advanceTimersByTime(NAV_INTERACT_EXTEND_MS);
    });
    expect(toolbarOpacity()).toContain('opacity-0');
  });

  // Critical fix: the share popover and AddToSetlistModal are plain DOM
  // descendants of the auto-hiding toolbar div (not portaled), so fading the
  // toolbar to opacity-0/pointer-events-none used to take them with it —
  // invisible and unclickable mid-interaction, with no window-level
  // mousemove/click to save them (reading a list or typing in a form does
  // neither).
  it('keeps the toolbar visible while the share-with-band popover is open', () => {
    renderChart();
    act(() => {
      fireEvent.click(screen.getByLabelText('Share with band'));
    });
    expect(screen.getByText('Share with Band')).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(toolbarOpacity()).toContain('opacity-100');
  });

  // With the menu open past the hide delay the timer skipped its hide and
  // nothing re-armed it; closing the menu must start the clock again.
  it('the share menu closing by Escape after a long hold lets the toolbar hide again', () => {
    renderChart();
    act(() => { fireEvent.click(screen.getByLabelText('Share with band')); });
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(toolbarOpacity()).toContain('opacity-100');

    act(() => { fireEvent.keyDown(window, { key: 'Escape' }); });
    expect(screen.queryByText('Share with Band')).toBeNull();
    expect(toolbarOpacity()).toContain('opacity-100');

    act(() => { vi.advanceTimersByTime(NAV_HIDE_MS); });
    expect(toolbarOpacity()).toContain('opacity-0');
  });

  it('the ⋯ menu closing by Escape after a long hold lets the toolbar hide again', () => {
    // A phone width: the row folds its rare actions into ⋯.
    setViewport(390, 844);
    renderChart();
    act(() => { fireEvent.click(screen.getByLabelText('More options')); });
    expect(screen.getByLabelText('Send feedback')).toBeTruthy();
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(toolbarOpacity()).toContain('opacity-100');

    act(() => { fireEvent.keyDown(window, { key: 'Escape' }); });
    expect(screen.queryByLabelText('Send feedback')).toBeNull();
    expect(toolbarOpacity()).toContain('opacity-100');

    act(() => { vi.advanceTimersByTime(NAV_HIDE_MS); });
    expect(toolbarOpacity()).toContain('opacity-0');
  });

  it('keeps the toolbar visible while the Add to Setlist modal is open', () => {
    renderChart();
    act(() => {
      fireEvent.click(screen.getByLabelText('Add to Setlist'));
    });
    expect(screen.getByRole('heading', { name: 'Add to Setlist' })).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(toolbarOpacity()).toContain('opacity-100');
  });
});


// #676 (ruled 2026-10-03): a tap on the chart toggles the toolbar; the
// metronome does not pin it; one action per tap.
describe('BarstockViewer toolbar — tap on the chart hides it (#676)', () => {
  const chart = () => document.querySelector<HTMLElement>('[data-viewer-chart]')!;
  const line = () => document.querySelector<HTMLElement>('[data-viewer-chart] [data-measure-start]')!;

  it('a chart tap hides a visible toolbar at once; a second tap brings it back and arms the timer', () => {
    renderChart();
    expect(toolbarOpacity()).toContain('opacity-100');
    act(() => { fireEvent.click(chart()); });
    expect(toolbarOpacity()).toContain('opacity-0');
    act(() => { fireEvent.click(chart()); });
    expect(toolbarOpacity()).toContain('opacity-100');
    act(() => { vi.advanceTimersByTime(NAV_HIDE_MS); });
    expect(toolbarOpacity()).toContain('opacity-0');
  });

  it('a touch tap (touchstart, touchend, compatibility mousemove, click) on a hidden toolbar shows it', () => {
    renderChart();
    act(() => { vi.advanceTimersByTime(NAV_HIDE_MS); });
    expect(toolbarOpacity()).toContain('opacity-0');
    act(() => {
      fireEvent.touchStart(chart(), { touches: [{ clientX: 10, clientY: 300 }] });
      fireEvent.touchEnd(chart(), { touches: [], changedTouches: [{ clientX: 10, clientY: 300 }] });
      fireEvent.mouseMove(window);
    });
    expect(toolbarOpacity()).toContain('opacity-0');
    act(() => { fireEvent.click(chart()); });
    expect(toolbarOpacity()).toContain('opacity-100');
  });

  it('a swipe (touchstart, no click) does not reveal the toolbar', () => {
    renderChart();
    act(() => { vi.advanceTimersByTime(NAV_HIDE_MS); });
    act(() => {
      fireEvent.touchStart(chart(), { touches: [{ clientX: 10, clientY: 300 }] });
    });
    expect(toolbarOpacity()).toContain('opacity-0');
  });

  it('a tap on the toolbar itself is not a chart tap', () => {
    renderChart();
    act(() => { fireEvent.click(screen.getByTestId('barstock-toolbar')); });
    expect(toolbarOpacity()).toContain('opacity-100');
  });

  it('ruling 3: with the metronome open the toolbar still fades on the timer, and a chart tap hides it', () => {
    renderChart();
    act(() => { fireEvent.click(screen.getByLabelText('Metronome')); });
    expect(document.querySelector('[data-metronome-overlay]')).toBeTruthy();
    // The base delay, not the toolbar-touch extension: opening a panel
    // restarts the timer and drops the extension the opening tap granted.
    act(() => { vi.advanceTimersByTime(NAV_HIDE_MS - 1); });
    expect(toolbarOpacity()).toContain('opacity-100');
    act(() => { vi.advanceTimersByTime(1); });
    expect(toolbarOpacity()).toContain('opacity-0');
    expect(document.querySelector('[data-metronome-overlay]')).toBeTruthy();

    // Reveal, then hide, by tapping the chart. A click alone: the floating
    // metronome's dismissal is on pointerdown and swallows the click that
    // follows (covered below); this is the toggle on its own.
    act(() => { fireEvent.click(chart()); });
    expect(toolbarOpacity()).toContain('opacity-100');
    act(() => { fireEvent.click(chart()); });
    expect(toolbarOpacity()).toContain('opacity-0');
  });

  it('ruling 2: the tap that dismisses the floating metronome leaves the toolbar as it was', () => {
    renderChart();
    act(() => { fireEvent.click(screen.getByLabelText('Metronome')); });
    expect(toolbarOpacity()).toContain('opacity-100');
    act(() => {
      fireEvent.pointerDown(chart());
      fireEvent.click(chart());
    });
    expect(document.querySelector('[data-metronome-overlay]')).toBeNull();
    expect(toolbarOpacity()).toContain('opacity-100');
  });

  // Review of #677: every outside-tap dismissal is one action. The ⋯ menu
  // closes on a document pointerdown; the same tap's click must not then hide
  // the toolbar as a chart tap.
  it('ruling 2: the tap that closes the ⋯ menu leaves the toolbar as it was', () => {
    // A phone width: the row folds its rare actions into ⋯.
    setViewport(390, 844);
    renderChart();
    act(() => { fireEvent.click(screen.getByLabelText('More options')); });
    expect(screen.getByLabelText('Send feedback')).toBeTruthy();
    expect(toolbarOpacity()).toContain('opacity-100');
    act(() => {
      fireEvent.pointerDown(chart());
      fireEvent.click(chart());
    });
    expect(screen.queryByLabelText('Send feedback')).toBeNull();
    expect(toolbarOpacity()).toContain('opacity-100');
    // The next tap is an ordinary chart tap again.
    act(() => {
      fireEvent.pointerDown(chart());
      fireEvent.click(chart());
    });
    expect(toolbarOpacity()).toContain('opacity-0');
  });

  it('ruling 3: opening the metronome shows a hidden toolbar once', () => {
    renderChart();
    act(() => { vi.advanceTimersByTime(NAV_HIDE_MS); });
    expect(toolbarOpacity()).toContain('opacity-0');
    act(() => { fireEvent.click(screen.getByLabelText('Metronome')); });
    expect(toolbarOpacity()).toContain('opacity-100');
  });

  it('idle: a tap on a chord line is a chart tap (lines do nothing without a session)', () => {
    renderChart();
    act(() => { fireEvent.click(line()); });
    expect(toolbarOpacity()).toContain('opacity-0');
  });

  it('with a metronome session live, a tap on a chord row is the row\'s (arm/jump), not a toolbar toggle', async () => {
    vi.spyOn(MetronomeEngine.prototype, 'start').mockImplementation(() => {});
    renderChart();
    const button = screen.getByLabelText('Metronome');
    fireEvent.click(button); // settings open
    await act(async () => { fireEvent.click(button); }); // play: session starts, settings close
    expect(toolbarOpacity()).toContain('opacity-100');
    act(() => { fireEvent.click(line()); });
    expect(toolbarOpacity()).toContain('opacity-100');
    // The margin beside the lines is still the chart.
    act(() => { fireEvent.click(chart()); });
    expect(toolbarOpacity()).toContain('opacity-0');
  });
});

describe('BarstockViewer floating layers (#624)', () => {
  it('starts playback when the toolbar metronome is pressed with settings open', async () => {
    // Audio hardware is unavailable in DOM tests; keep the real hook/reducer.
    vi.spyOn(MetronomeEngine.prototype, 'start').mockImplementation(() => {});
    renderChart();
    const button = screen.getByLabelText('Metronome');
    fireEvent.click(button);
    expect(document.querySelector('[data-metronome-overlay]')).toBeTruthy();
    await act(async () => { fireEvent.click(button); });
    expect(button.querySelector('svg')!.classList.contains('text-[rgb(51,179,77)]')).toBe(true);
    expect(document.querySelector('[data-metronome-overlay]')).toBeNull();
  });

  it('portals the real metronome outside the viewer stacking context; the metronome sheet is opaque and the share menu is near-opaque', () => {
    renderChart();
    fireEvent.click(screen.getByLabelText('Metronome'));
    const overlay = document.querySelector('[data-metronome-overlay]')!;
    expect(overlay).not.toBeNull();
    expect(overlay.parentElement).toBe(document.body);
    expect(overlay.classList.contains('z-[90]')).toBe(true);
    expect(screen.getByTestId('barstock-toolbar').closest('.z-40')).not.toBeNull();
    // The metronome keeps its own black/60 panel. The share panel is a menu,
    // so it is near-opaque (VIEWER_MENU_SURFACE, ruled 2026-10-30) with the
    // dark ink: band names must read over the sheet beneath.
    expect(overlay.firstElementChild!.classList.contains('bg-panel')).toBe(true);
    expect(overlay.firstElementChild!.classList.contains('bg-black/60')).toBe(false);
    // #626: opening Share closes the metronome, so check each panel while it is up.
    fireEvent.click(screen.getByLabelText('Share with band'));
    const share = screen.getByText('Test Band').closest('[data-share-panel]')!;
    for (const cls of VIEWER_MENU_SURFACE.split(' ')) expect(share.classList.contains(cls)).toBe(true);
    expect(share.classList.contains('bg-black/25')).toBe(false);
    expect(share.classList.contains('viewer-floating-ink')).toBe(true);
    expect(share.classList.contains('viewer-floating-ink-light')).toBe(false);
  });
});

// #626 round 3 (Nico): one floating surface at a time. The metronome sits in
// a body portal at z90, so anything opened while it is up would land under it.
describe('BarstockViewer: one floating surface at a time (#626)', () => {
  const overlayOpen = () => document.querySelector('[data-metronome-overlay]') !== null;

  it('opening Share with band closes the metronome', () => {
    renderChart();
    fireEvent.click(screen.getByLabelText('Metronome'));
    expect(overlayOpen()).toBe(true);
    fireEvent.click(screen.getByLabelText('Share with band'));
    expect(screen.getByText('Test Band')).toBeTruthy();
    expect(overlayOpen()).toBe(false);
  });

  it('hovering Share with band while the metronome is open does not slide the menu under it', () => {
    renderChart();
    fireEvent.click(screen.getByLabelText('Metronome'));
    fireEvent.mouseEnter(screen.getByLabelText('Share with band').closest('[data-share-menu]')!);
    expect(screen.queryByText('Test Band')).toBeNull();
    expect(overlayOpen()).toBe(true);
  });

  it('opening the metronome closes Share with band', () => {
    renderChart();
    fireEvent.click(screen.getByLabelText('Share with band'));
    expect(screen.getByText('Test Band')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Metronome'));
    expect(overlayOpen()).toBe(true);
    expect(screen.queryByText('Test Band')).toBeNull();
  });

  it('opening Add to Setlist closes the metronome', () => {
    renderChart();
    fireEvent.click(screen.getByLabelText('Metronome'));
    fireEvent.click(screen.getByLabelText('Add to Setlist'));
    expect(screen.getByRole('heading', { name: 'Add to Setlist' })).toBeTruthy();
    expect(overlayOpen()).toBe(false);
  });

  // Send feedback is menu-only, so reaching it opens ⋯ first; opening ⋯ is what
  // closes the metronome here (the feedback modal itself is covered elsewhere).
  it('opening the ⋯ menu to reach Send feedback closes the metronome', () => {
    renderChart();
    fireEvent.click(screen.getByLabelText('Metronome'));
    expect(overlayOpen()).toBe(true);
    fireEvent.click(screen.getByLabelText('More options'));
    expect(overlayOpen()).toBe(false);
    expect(screen.getByLabelText('Send feedback')).toBeTruthy();
  });

  it('opening Chart Options (the key chip) closes the metronome', () => {
    renderChart();
    fireEvent.click(screen.getByLabelText('Metronome'));
    fireEvent.click(screen.getByLabelText('Chart Options'));
    expect(overlayOpen()).toBe(false);
  });

  // Final review M1: opening Add to Setlist over Chart Options must close it.
  it('opening Add to Setlist closes an open Chart Options', () => {
    renderChart();
    fireEvent.click(screen.getByLabelText('Chart Options'));
    expect(document.querySelector('[data-chart-options-frame]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add to Setlist' }));
    expect(screen.getByRole('heading', { name: 'Add to Setlist' })).toBeTruthy();
    expect(document.querySelector('[data-chart-options-frame]')).toBeNull();
  });

  it('opening the metronome from the floating control closes an open Add to Setlist modal', async () => {
    // The modal nests in the toolbar with no stacking context of its own, and
    // the floating control (z-50, later in the DOM) stays tappable over it.
    vi.spyOn(MetronomeEngine.prototype, 'start').mockImplementation(() => {});
    renderChart();
    const button = screen.getByLabelText('Metronome');
    fireEvent.click(button); // settings open
    await act(async () => { fireEvent.click(button); }); // play: session starts, settings close
    await act(async () => { fireEvent.click(button); }); // stop: floating control stays
    fireEvent.click(screen.getByLabelText('Add to Setlist'));
    expect(screen.getByRole('heading', { name: 'Add to Setlist' })).toBeTruthy();
    const floating = screen.getByTestId('metronome-floating-control-anchor');
    // #710: over the page's sheet, the control takes the dark floating ink.
    expect(floating.querySelector('[data-metronome-floating-control]')!.className.split(/\s+/)).toContain('viewer-floating-ink');
    fireEvent.click(within(floating).getByRole('button', { name: 'Metronome options' }));
    expect(overlayOpen()).toBe(true);
    expect(screen.queryByRole('heading', { name: 'Add to Setlist' })).toBeNull();
  });

  it('a live session shows the tempo in the toolbar pill, a tap on it opens the panel, and the floating caret keeps its own name', async () => {
    vi.spyOn(MetronomeEngine.prototype, 'start').mockImplementation(() => {});
    renderChart();
    expect(screen.queryByRole('button', { name: 'Metronome options' })).toBeNull();
    const button = screen.getByLabelText('Metronome');
    fireEvent.click(button); // settings open
    await act(async () => { fireEvent.click(button); }); // play: session starts, settings close
    await act(async () => { fireEvent.click(button); }); // stop: the session stays
    const floating = screen.getByTestId('metronome-floating-control-anchor');
    expect(within(floating).getAllByRole('button', { name: 'Metronome options' })).toHaveLength(1);
    const tempo = within(screen.getByTestId('barstock-toolbar-pill')).getByRole('button', { name: 'Metronome options' });
    expect(tempo.textContent).toMatch(/^\d+$/);
    expect(screen.getAllByRole('button', { name: 'Metronome options' })).toHaveLength(2);
    expect(overlayOpen()).toBe(false);
    fireEvent.click(tempo);
    expect(overlayOpen()).toBe(true);
  });

  it('a tap on a chord row that dismisses the metronome does not also act on the chart', async () => {
    vi.spyOn(MetronomeEngine.prototype, 'start').mockImplementation(() => {});
    const { container } = renderChart();
    const button = screen.getByLabelText('Metronome');
    fireEvent.click(button); // settings open
    await act(async () => { fireEvent.click(button); }); // play: session starts, settings close
    await act(async () => { fireEvent.click(button); }); // stop: the session (and row taps) stay live
    const floating = screen.getByTestId('metronome-floating-control-anchor');
    fireEvent.click(within(floating).getByRole('button', { name: 'Metronome options' }));
    expect(overlayOpen()).toBe(true);
    const row = container.querySelector<HTMLElement>('.sbv-page [data-measure-start]')!;
    expect(row).not.toBeNull();

    fireEvent.pointerDown(row);
    fireEvent.click(row);
    expect(overlayOpen()).toBe(false);
    // Spent on the dismissal: nothing armed.
    expect(container.querySelector('.sb-dot-armed')).toBeNull();

    // The next, separate tap is the row's again: it arms the start there.
    fireEvent.pointerDown(row);
    fireEvent.click(row);
    expect(container.querySelector('.sb-dot-armed')).not.toBeNull();
  });
});

// #658: Close dismisses an open metronome first; only a second tap closes the chart.
// (Chart Options is paged-only; its Close case is in BarstockViewer.paged.test.tsx.)
describe('BarstockViewer Close with the metronome open (#658)', () => {
  const overlayOpen = () => document.querySelector('[data-metronome-overlay]') !== null;
  const closeButton = () => screen.getByTestId('barstock-toolbar').querySelector('[data-viewer-close]') as HTMLButtonElement;
  const tapClose = () => {
    const close = closeButton();
    fireEvent.pointerDown(close);
    fireEvent.click(close);
  };

  it('the first tap closes the metronome and leaves the chart open; the second closes the chart', () => {
    const onClose = vi.fn();
    renderChart({ onClose });
    fireEvent.click(screen.getByLabelText('Metronome'));
    expect(overlayOpen()).toBe(true);
    tapClose();
    expect(overlayOpen()).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
    tapClose();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keyboard Close (click with no pointerdown) closes the metronome, not the chart', () => {
    const onClose = vi.fn();
    renderChart({ onClose });
    fireEvent.click(screen.getByLabelText('Metronome'));
    expect(overlayOpen()).toBe(true);
    fireEvent.click(closeButton());
    expect(overlayOpen()).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('with nothing open, Close closes the chart', () => {
    const onClose = vi.fn();
    renderChart({ onClose });
    tapClose();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

// #309: Barstock's Share menu was the last hover-driven overlay — hover opened
// it and mouseleave closed it, so on touch the synthesized hover opened it and
// the tap's click then toggled it shut. Now it is click-latched like ⋯.
describe('BarstockViewer Share with band is a tap menu, not a hover menu (#309)', () => {
  const trigger = () => screen.getByLabelText('Share with band');
  const wrapper = () => trigger().closest('[data-share-menu]')!;
  const panelOpen = () => screen.queryByText('Test Band') !== null;

  it('hovering the trigger does not open it', () => {
    renderChart();
    fireEvent.mouseEnter(wrapper());
    fireEvent.mouseOver(trigger());
    expect(panelOpen()).toBe(false);
  });

  it('a touch tap (synthesized hover, then click) opens it and leaves it open', () => {
    renderChart();
    fireEvent.mouseEnter(wrapper());
    fireEvent.click(trigger());
    expect(panelOpen()).toBe(true);
  });

  it('stays open while the pointer leaves the trigger and wanders off', () => {
    renderChart();
    fireEvent.click(trigger());
    fireEvent.mouseLeave(wrapper());
    fireEvent.mouseMove(window, { clientX: 5, clientY: 400 });
    expect(panelOpen()).toBe(true);
  });

  it('a second click on the trigger closes it', () => {
    renderChart();
    fireEvent.click(trigger());
    fireEvent.click(trigger());
    expect(panelOpen()).toBe(false);
  });

  it('closes on a tap outside, and on Escape', () => {
    renderChart();
    fireEvent.click(trigger());
    fireEvent.pointerDown(screen.getByTestId('barstock-toolbar'));
    expect(panelOpen()).toBe(false);
    // The dismissing tap's click is swallowed (#676, one action per tap); a
    // real tap on the trigger starts with its own pointerdown, which clears it.
    fireEvent.pointerDown(trigger());
    fireEvent.click(trigger());
    expect(panelOpen()).toBe(true);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(panelOpen()).toBe(false);
  });

  it('tells assistive tech it opens a menu, and whether it is open', () => {
    renderChart();
    expect(trigger().tagName).toBe('BUTTON');
    expect(trigger().getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(trigger());
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
  });
});
