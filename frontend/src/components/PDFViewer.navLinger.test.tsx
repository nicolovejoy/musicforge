// @vitest-environment happy-dom
//
// Toolbar linger (Nico, 2026-09-02): the floating toolbar stays up
// NAV_HIDE_MS after the last interaction, and touching the toolbar pill
// itself grants NAV_INTERACT_EXTEND_MS more. Fake timers drive the clock;
// visibility is the `showNav` ternary on the `pdf-toolbar` container.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import React from 'react';
import { render, act, cleanup, fireEvent } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import { NAV_HIDE_MS, NAV_INTERACT_EXTEND_MS } from './pdfViewerLogic';
import type { PdfMetadata } from '@/types/app';
import type { MetronomeState } from './Metronome';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  groupsMock.groups = [];
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// --- Mocks (same shape as PDFViewer.loadTiming.test.tsx) ---

// #391: PDFViewer now renders FeedbackModal -> FeedbackWidget, which reads
// useAuth(); without this mock AuthContext drags firebase.ts in at import
// time and getAuth() throws (auth/invalid-api-key) before any test runs.
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: null }),
}));

// Calls onLoadSuccess with a multi-page doc so ArrowRight / swipe actually
// turn a page in these tests (Task 1: page turns must not reveal the
// toolbar) — a real page turn requires numPages > 1.
vi.mock('react-pdf', () => ({
  Document: ({ children, onLoadSuccess }: { children?: React.ReactNode; onLoadSuccess?: (doc: { numPages: number }) => void }) => {
    React.useEffect(() => {
      onLoadSuccess?.({ numPages: 5 });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return <div data-testid="pdf-doc">{children}</div>;
  },
  Page: () => <div data-testid="pdf-page" />,
  pdfjs: { GlobalWorkerOptions: {} },
}));

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ metronomeAutoStart: false }),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({
    setlists: [],
    addItem: vi.fn(),
    updateItemNotes: vi.fn(),
  }),
  useSetlist: () => ({ setlist: null, loading: false }),
}));

const groupsMock = vi.hoisted(() => ({ groups: [] as Array<{ id: string; name: string }> }));
vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({ groups: groupsMock.groups }),
}));

vi.mock('@/services/api', () => ({
  api: {
    setPersonalRenderParams: vi.fn(),
    updateSongMetadata: vi.fn(),
  },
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
  key: 'c',
  defaultKey: 'c',
  clef: 'treble',
  cached: true,
  generationTimeMs: 0,
  format: 'standard',
};

function mount() {
  const utils = render(<PDFViewer pdfUrl="blob:test" metadata={METADATA} onClose={vi.fn()} />);
  return { ...utils, toolbar: utils.getByTestId('pdf-toolbar'), content: utils.getByTestId('pdf-content') };
}

const isVisible = (el: HTMLElement) => !el.className.includes('opacity-0');

const tick = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

// Drives a one-finger swipe on `content`: touchstart at `startX`, then a
// touchmove/touchend far enough left or right to cross minSwipeDistance
// (50px) and turn a page.
function swipe(content: HTMLElement, direction: 'left' | 'right') {
  const startX = 200;
  const endX = direction === 'left' ? startX - 100 : startX + 100;
  fireEvent.touchStart(content, {
    touches: [{ clientX: startX, clientY: 0 }],
    targetTouches: [{ clientX: startX, clientY: 0 }],
  });
  fireEvent.touchMove(content, {
    touches: [{ clientX: endX, clientY: 0 }],
    targetTouches: [{ clientX: endX, clientY: 0 }],
  });
  fireEvent.touchEnd(content);
}

describe('PDFViewer toolbar linger', () => {
  it('(a) visible on mount, hidden after NAV_HIDE_MS with no interaction', () => {
    const { toolbar } = mount();
    expect(isVisible(toolbar)).toBe(true);

    tick(NAV_HIDE_MS - 1);
    expect(isVisible(toolbar)).toBe(true);

    tick(1);
    expect(isVisible(toolbar)).toBe(false);
    expect(toolbar.className).toContain('pointer-events-none');
  });

  it('(b) a pointerdown on a toolbar button keeps it up NAV_HIDE_MS + NAV_INTERACT_EXTEND_MS', () => {
    const { toolbar, getByLabelText } = mount();

    fireEvent.pointerDown(getByLabelText('More options'));

    tick(NAV_HIDE_MS);
    expect(isVisible(toolbar)).toBe(true);

    tick(NAV_INTERACT_EXTEND_MS - 1);
    expect(isVisible(toolbar)).toBe(true);

    tick(1);
    expect(isVisible(toolbar)).toBe(false);
  });

  it('(c) a window mousemove after the pointerdown changes nothing (#853)', () => {
    const { toolbar, getByLabelText } = mount();

    fireEvent.pointerDown(getByLabelText('More options'));
    tick(1000);
    fireEvent.mouseMove(window);

    tick(NAV_HIDE_MS);
    expect(isVisible(toolbar)).toBe(true);

    // Deadline is anchored to the pointerdown, not the mousemove.
    tick(NAV_INTERACT_EXTEND_MS - 1000 - 1);
    expect(isVisible(toolbar)).toBe(true);
    tick(1);
    expect(isVisible(toolbar)).toBe(false);
  });

  it('the Close button does not extend the linger', () => {
    const { toolbar, getByLabelText } = mount();

    fireEvent.pointerDown(getByLabelText('Close'));

    tick(NAV_HIDE_MS);
    expect(isVisible(toolbar)).toBe(false);
  });

  it('after hiding, the next appearance starts fresh at the base delay', () => {
    const { toolbar, getByLabelText, getByTestId } = mount();

    fireEvent.pointerDown(getByLabelText('More options'));
    tick(NAV_HIDE_MS + NAV_INTERACT_EXTEND_MS);
    expect(isVisible(toolbar)).toBe(false);

    fireEvent.click(getByTestId('pdf-content'));
    expect(isVisible(toolbar)).toBe(true);
    tick(NAV_HIDE_MS);
    expect(isVisible(toolbar)).toBe(false);
  });
});

// Task 1 (2026-09-25): page turns — keyboard or swipe — must never reveal
// or extend the auto-hiding toolbar. Only a plain tap on the chart may
// (#853: mouse movement and other key presses never do).
describe('PDFViewer toolbar linger — page turns stay silent', () => {
  it('a keyboard page turn (ArrowRight) with the toolbar hidden leaves it hidden', () => {
    const { toolbar } = mount();
    tick(NAV_HIDE_MS);
    expect(isVisible(toolbar)).toBe(false);

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(isVisible(toolbar)).toBe(false);
  });

  // Public issue 156 (Eric): a pedal at the end of a chart goes on to the next
  // song, and the toolbar must not come up over the top of the new page.
  it('a song change by key (ArrowRight at the last page, ArrowLeft at the first) leaves the toolbar hidden', () => {
    const onNextSong = vi.fn();
    const onPrevSong = vi.fn();
    const utils = render(
      <PDFViewer
        pdfUrl="blob:test"
        metadata={METADATA}
        onClose={vi.fn()}
        setlistNav={{ currentIndex: 1, totalSongs: 3, onNextSong, onPrevSong }}
      />,
    );
    const toolbar = utils.getByTestId('pdf-toolbar');
    tick(NAV_HIDE_MS);
    expect(isVisible(toolbar)).toBe(false);

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(onNextSong).toHaveBeenCalledTimes(1);
    expect(isVisible(toolbar)).toBe(false);

    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(onPrevSong).toHaveBeenCalledTimes(1);
    expect(isVisible(toolbar)).toBe(false);

    // Both ask that the next chart's toolbar stay down if it opens in the
    // BarStock viewer.
    expect(onNextSong).toHaveBeenCalledWith({ quietToolbar: true });
    expect(onPrevSong).toHaveBeenCalledWith({ arriveAtEnd: true, quietToolbar: true });
  });

  it('a song change by swipe asks the same; a follower asks for nothing', () => {
    const onNextSong = vi.fn();
    const onPrevSong = vi.fn();
    const nav = { currentIndex: 1, totalSongs: 3, onNextSong, onPrevSong };
    const utils = render(<PDFViewer pdfUrl="blob:test" metadata={METADATA} onClose={vi.fn()} setlistNav={nav} />);
    swipe(utils.getByTestId('pdf-content'), 'right');
    expect(onPrevSong).toHaveBeenLastCalledWith({ arriveAtEnd: true, quietToolbar: true });

    utils.rerender(<PDFViewer pdfUrl="blob:test" metadata={METADATA} onClose={vi.fn()} setlistNav={nav} isFollowing />);
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(onPrevSong).toHaveBeenLastCalledWith({ arriveAtEnd: false, quietToolbar: false });
  });

  // The crossing from the BarStock viewer: this viewer mounts for the chart a
  // key, pedal or swipe opened.
  it('opened by a quiet song change, the toolbar starts hidden and stays hidden; a tap on the chart brings it up', () => {
    const utils = render(<PDFViewer pdfUrl="blob:test" metadata={METADATA} onClose={vi.fn()} quietToolbar />);
    const toolbar = utils.getByTestId('pdf-toolbar');
    expect(isVisible(toolbar)).toBe(false);
    tick(NAV_HIDE_MS * 3);
    expect(isVisible(toolbar)).toBe(false);

    fireEvent.click(utils.getByTestId('pdf-content'));
    expect(isVisible(toolbar)).toBe(true);
    tick(NAV_HIDE_MS);
    expect(isVisible(toolbar)).toBe(false);
  });

  it("a follower's viewer opens with the toolbar up whatever was asked", () => {
    const utils = render(<PDFViewer pdfUrl="blob:test" metadata={METADATA} onClose={vi.fn()} quietToolbar isFollowing />);
    expect(isVisible(utils.getByTestId('pdf-toolbar'))).toBe(true);
  });

  it('a swipe page turn leaves the toolbar hidden', () => {
    const { toolbar, content } = mount();
    tick(NAV_HIDE_MS);
    expect(isVisible(toolbar)).toBe(false);

    swipe(content, 'left');
    expect(isVisible(toolbar)).toBe(false);
  });

  it('a page turn while the toolbar is visible does not extend its timer', () => {
    const { toolbar } = mount();
    // Visible on mount; a page turn NAV_HIDE_MS - 1 later must not push the
    // hide deadline out any further than the mount-time arm already set.
    tick(NAV_HIDE_MS - 1);
    expect(isVisible(toolbar)).toBe(true);

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(isVisible(toolbar)).toBe(true);

    tick(1);
    expect(isVisible(toolbar)).toBe(false);
  });

  it('a plain tap on the chart (not a page turn) reveals a hidden toolbar and arms the timer', () => {
    const { toolbar, content } = mount();
    tick(NAV_HIDE_MS);
    expect(isVisible(toolbar)).toBe(false);

    fireEvent.click(content);
    expect(isVisible(toolbar)).toBe(true);
    tick(NAV_HIDE_MS - 1);
    expect(isVisible(toolbar)).toBe(true);
    tick(1);
    expect(isVisible(toolbar)).toBe(false);
  });

  // #853 (Eric): on desktop the chrome shows on a click, not on hover.
  it('mouse movement does not reveal the toolbar', () => {
    const { toolbar, content } = mount();
    tick(NAV_HIDE_MS);
    expect(isVisible(toolbar)).toBe(false);

    fireEvent.mouseMove(window);
    fireEvent.mouseMove(content);
    expect(isVisible(toolbar)).toBe(false);
  });

  it('a desktop click (pointer moves onto the chart, then clicks) shows a hidden toolbar; a second click hides it', () => {
    const { toolbar, content } = mount();
    tick(NAV_HIDE_MS);
    expect(isVisible(toolbar)).toBe(false);

    fireEvent.mouseMove(content);
    fireEvent.pointerDown(content);
    fireEvent.click(content);
    expect(isVisible(toolbar)).toBe(true);

    fireEvent.mouseMove(content);
    fireEvent.pointerDown(content);
    fireEvent.click(content);
    expect(isVisible(toolbar)).toBe(false);
  });

  it('a key press that is not a page turn does not reveal the toolbar', () => {
    const { toolbar } = mount();
    tick(NAV_HIDE_MS);
    fireEvent.keyDown(window, { key: 'a' });
    expect(isVisible(toolbar)).toBe(false);
  });

  it('tabbing onto a toolbar control reveals the toolbar and keeps it up while focused', () => {
    const { toolbar, getByLabelText } = mount();
    tick(NAV_HIDE_MS);
    expect(isVisible(toolbar)).toBe(false);

    act(() => {
      fireEvent.keyDown(document, { key: 'Tab' });
      getByLabelText('More options').focus();
    });
    expect(isVisible(toolbar)).toBe(true);
    tick(NAV_HIDE_MS * 3);
    expect(isVisible(toolbar)).toBe(true);
  });
});

// #676 (ruled 2026-10-03): a tap on the chart toggles the toolbar; panels do
// not pin it; one action per tap.
describe('PDFViewer toolbar — tap on the chart hides it (#676)', () => {
  const openMetronomeFromMenu = (getByLabelText: ReturnType<typeof mount>['getByLabelText']) => {
    fireEvent.click(getByLabelText('More options'));
    fireEvent.click(getByLabelText('Metronome'));
  };

  it('a chart tap hides a visible toolbar at once; a second tap brings it back', () => {
    const { toolbar, content } = mount();
    expect(isVisible(toolbar)).toBe(true);

    fireEvent.click(content);
    expect(isVisible(toolbar)).toBe(false);
    expect(toolbar.className).toContain('pointer-events-none');

    fireEvent.click(content);
    expect(isVisible(toolbar)).toBe(true);
  });

  it('a chart tap drops a pending toolbar-touch extension: the next appearance is the base delay', () => {
    const { toolbar, content, getByLabelText } = mount();
    fireEvent.pointerDown(getByLabelText('More options'));
    fireEvent.click(content);
    expect(isVisible(toolbar)).toBe(false);

    fireEvent.click(content);
    tick(NAV_HIDE_MS);
    expect(isVisible(toolbar)).toBe(false);
  });

  it('a tap on the toolbar itself, or on Close, is not a chart tap', () => {
    const { toolbar, getByLabelText } = mount();
    fireEvent.click(getByLabelText('More options'));
    expect(isVisible(toolbar)).toBe(true);
    fireEvent.click(getByLabelText('Close'));
    expect(isVisible(toolbar)).toBe(true);
  });

  it('a touch tap (touchstart, touchend, compatibility mousemove, click) on a hidden toolbar shows it', () => {
    const { toolbar, content } = mount();
    tick(NAV_HIDE_MS);
    expect(isVisible(toolbar)).toBe(false);

    // The browser's order for a tap: touchstart … mousemove, click.
    fireEvent.touchStart(content, {
      touches: [{ clientX: 100, clientY: 100 }],
      targetTouches: [{ clientX: 100, clientY: 100 }],
    });
    fireEvent.touchEnd(content);
    fireEvent.mouseMove(window);
    expect(isVisible(toolbar)).toBe(false);
    fireEvent.click(content);
    expect(isVisible(toolbar)).toBe(true);
  });

  it('ruling 3: with the metronome docked the toolbar still fades on the timer; a chart tap closes the metronome and leaves the toolbar as it was', () => {
    const { toolbar, content, getByLabelText, getByTestId } = mount();
    openMetronomeFromMenu(getByLabelText);
    expect(isVisible(toolbar)).toBe(true);
    // The base delay, not the pill-touch extension: opening a panel restarts
    // the timer and drops the extension the opening tap granted.
    tick(NAV_HIDE_MS - 1);
    expect(isVisible(toolbar)).toBe(true);
    tick(1);
    expect(isVisible(toolbar)).toBe(false);

    // The test window is 1024 x 768, so the metronome is the docked column
    // (the panel itself is mocked away here; the chart region's inset says it
    // is open). A chart tap closes it and is spent on that (2026-12-27).
    const docked = () => getByTestId('pdf-chart-region').style.right !== '';
    expect(docked()).toBe(true);
    fireEvent.click(content);
    expect(docked()).toBe(false);
    expect(isVisible(toolbar)).toBe(false);
    // The next tap is an ordinary chart tap again.
    fireEvent.click(content);
    expect(isVisible(toolbar)).toBe(true);
  });

  // Review of #677: every outside-tap dismissal is one action, not just the
  // floating metronome's. The ⋯ menu closes on a document pointerdown; the
  // same tap's click must not then hide the pill as a chart tap.
  it('ruling 2: the tap that closes the ⋯ menu leaves the toolbar as it was', () => {
    const { toolbar, content, getByLabelText } = mount();
    fireEvent.click(getByLabelText('More options'));
    expect(getByLabelText('More options').getAttribute('aria-expanded')).toBe('true');
    expect(isVisible(toolbar)).toBe(true);

    fireEvent.pointerDown(content);
    fireEvent.click(content);
    expect(getByLabelText('More options').getAttribute('aria-expanded')).toBe('false');
    expect(isVisible(toolbar)).toBe(true);

    // The next tap is an ordinary chart tap again.
    fireEvent.pointerDown(content);
    fireEvent.click(content);
    expect(isVisible(toolbar)).toBe(false);
  });

  it('ruling 3: opening the metronome shows a hidden toolbar once', () => {
    const { toolbar, getByLabelText } = mount();
    tick(NAV_HIDE_MS);
    expect(isVisible(toolbar)).toBe(false);
    // The faded toolbar still has its buttons in the DOM; the keyboard or
    // the floating control open the metronome without a toolbar tap.
    openMetronomeFromMenu(getByLabelText);
    expect(isVisible(toolbar)).toBe(true);
  });
});

// 2026-12-23: the toolbar stays up under an open menu, as BarStock's does.
describe('PDFViewer toolbar — an open menu holds it', () => {
  it('the ⋯ menu stays open with its toolbar well past the hide delay', () => {
    const { toolbar, getByLabelText } = mount();
    fireEvent.click(getByLabelText('More options'));
    expect(getByLabelText('More options').getAttribute('aria-expanded')).toBe('true');

    tick(10_000);
    expect(isVisible(toolbar)).toBe(true);
    expect(getByLabelText('More options').getAttribute('aria-expanded')).toBe('true');
  });

  it('the share menu stays open with its toolbar well past the hide delay', () => {
    groupsMock.groups = [{ id: 'g1', name: 'Testing time' }];
    const { toolbar, getByLabelText, getByText } = mount();
    fireEvent.click(getByLabelText('Share with band'));
    expect(getByLabelText('Share with band').getAttribute('aria-expanded')).toBe('true');
    expect(getByText(/Testing time/)).toBeTruthy();

    tick(10_000);
    expect(isVisible(toolbar)).toBe(true);
    expect(getByLabelText('Share with band').getAttribute('aria-expanded')).toBe('true');
  });

  // With the menu open past the hide delay the timer skipped its hide and
  // nothing re-armed it; closing the menu must start the clock again.
  it('the ⋯ menu closing by Escape after a long hold lets the toolbar hide again', () => {
    const { toolbar, getByLabelText } = mount();
    fireEvent.click(getByLabelText('More options'));
    tick(10_000);
    expect(isVisible(toolbar)).toBe(true);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(getByLabelText('More options').getAttribute('aria-expanded')).toBe('false');
    expect(isVisible(toolbar)).toBe(true);

    tick(NAV_HIDE_MS);
    expect(isVisible(toolbar)).toBe(false);
  });

  it('the share menu closing by Escape after a long hold lets the toolbar hide again', () => {
    groupsMock.groups = [{ id: 'g1', name: 'Testing time' }];
    const { toolbar, getByLabelText } = mount();
    fireEvent.click(getByLabelText('Share with band'));
    tick(10_000);
    expect(isVisible(toolbar)).toBe(true);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(getByLabelText('Share with band').getAttribute('aria-expanded')).toBe('false');

    tick(NAV_HIDE_MS);
    expect(isVisible(toolbar)).toBe(false);
  });
});
