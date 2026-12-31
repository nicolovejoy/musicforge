// @vitest-environment happy-dom
//
// #660 landscape split view, PDF viewer half. In landscape on a viewport at
// least 1000px wide, an open metronome or Chart Options docks on the right and
// the chart re-lays into the region to its left: one page (the left page of
// the pair), turned one at a time, or a pair when that region is wider than
// the viewport is tall (2026-12-23); closing restores the pair that holds the
// page being read. Portrait and narrow landscape are unchanged. The mock
// scaffold follows PDFViewer.metronomeOverlay.test.tsx.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { PDFViewer } from './PDFViewer';
import type { PdfMetadata } from '@/types/app';
import { INSTRUMENTS } from '@/types/catalog';
import type { MetronomeState } from './Metronome';
import { SPLIT_PANEL_WIDTH } from './viewerSplitLogic';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }));

// Pages in the mocked document; the #883 toast tests change it per chart.
const pdfDoc = vi.hoisted(() => ({ numPages: 4 }));
vi.mock('react-pdf', () => ({
  Document: ({ children, onLoadSuccess }: { children?: React.ReactNode; onLoadSuccess?: (d: { numPages: number }) => void }) => {
    useEffect(() => { onLoadSuccess?.({ numPages: pdfDoc.numPages }); }, [onLoadSuccess]);
    return <div data-testid="pdf-doc">{children}</div>;
  },
  Page: ({ pageNumber }: { pageNumber: number }) => <div data-testid="pdf-page" data-page={pageNumber} />,
  pdfjs: { GlobalWorkerOptions: {} },
}));

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ metronomeAutoStart: false, setMetronomeAutoStart: vi.fn(), setSongMetronomeSettings: vi.fn() }),
}));
vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({ setlists: [], addItem: vi.fn(), updateItemNotes: vi.fn() }),
  useSetlist: () => ({ setlist: null, loading: false }),
}));
const groupsState = vi.hoisted(() => ({ groups: [] as { id: string; name: string }[] }));
vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: groupsState.groups }) }));
vi.mock('./ChartOptionsModal', () => ({
  ChartOptionsModal: ({ docked }: { docked?: boolean }) => <div data-testid="chart-options-modal" data-docked={docked ? '1' : '0'} />,
}));
vi.mock('./AddToSetlistModal', () => ({ AddToSetlistModal: () => null }));
vi.mock('@/services/api', () => ({ api: { setPersonalRenderParams: vi.fn(), updateSongMetadata: vi.fn() } }));

const grooveSync = vi.hoisted(() => ({ isLeading: false, leadingGroupId: null as string | null, shareSong: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/contexts/GrooveSyncContext', () => ({
  useGrooveSync: () => ({
    isLeading: grooveSync.isLeading,
    leadingGroupId: grooveSync.leadingGroupId,
    leaderTakeoverName: null,
    shareSong: grooveSync.shareSong,
    stopSharing: vi.fn(),
    dismissTakeoverToast: vi.fn(),
    getSessionForGroup: vi.fn(() => null),
  }),
}));

const metronomeValue: { current: MetronomeState } = { current: baseMetronome() };
vi.mock('./Metronome', async () => {
  const actual = await vi.importActual<typeof import('./Metronome')>('./Metronome');
  return { ...actual, useMetronome: () => metronomeValue.current };
});

function baseMetronome(): MetronomeState {
  return {
    isPlaying: false, currentBeat: 0, totalBeatsPlayed: 0, songBeatsPlayed: 0, songMeasure: 0,
    isCountingIn: false, countInBeatsRemaining: 0, currentCountInBeat: -1, countInBars: 0,
    bpm: 120, timeSignature: '4/4', beatsPerMeasure: 4, soundType: 'woodBlock', subdivisionFeel: 'straight',
    volume: 0.8, visualIntensity: 'moderate', beatLevels: ['accent', 'normal', 'normal', 'normal'],
    tempoStyle: null, catalogBpm: 120, catalogTimeSig: '4/4', hasUserOverride: false, tempoLoaded: true,
    sessionActive: false, visualActive: false,
    setBpm: vi.fn(), adjustBpm: vi.fn(), setTimeSignature: vi.fn(), setSoundType: vi.fn(), setSubdivisionFeel: vi.fn(),
    setVolume: vi.fn(), setVisualIntensity: vi.fn(), setCountInBars: vi.fn(), cycleBeatLevel: vi.fn(),
    toggle: vi.fn(), start: vi.fn(), stop: vi.fn(), tap: vi.fn(), endSession: vi.fn(), resetToDefaults: vi.fn(),
    loadSongTempo: vi.fn(), songChanged: vi.fn(), syncFromRendition: vi.fn(), startPreview: vi.fn(),
  };
}

const METADATA: PdfMetadata = {
  songTitle: 'Split Song', key: 'c', defaultKey: 'c', clef: 'treble', cached: true, generationTimeMs: 0, format: 'standard',
};

const original = { w: window.innerWidth, h: window.innerHeight };
function setViewport(w: number, h: number) {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true });
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true, writable: true });
}

beforeEach(() => {
  metronomeValue.current = baseMetronome();
  grooveSync.isLeading = false;
  grooveSync.leadingGroupId = null;
  grooveSync.shareSong.mockClear();
  groupsState.groups = [];
  pdfDoc.numPages = 4;
});
afterEach(() => {
  cleanup();
  setViewport(original.w, original.h);
});

function renderViewer() {
  return render(
    <PDFViewer pdfUrl="blob:mock-pdf" metadata={METADATA} instrument={INSTRUMENTS[0]} onUpdateRendition={vi.fn(async () => {})} onClose={vi.fn()} />,
  );
}

const shownPages = () => screen.getAllByTestId('pdf-page').map(el => Number(el.getAttribute('data-page')));
const regionRight = () => screen.getByTestId('pdf-chart-region').style.right;
const overlayOpen = () => document.querySelector('[data-metronome-overlay]') !== null;
const openMetronome = () => fireEvent.click(screen.getByLabelText('Metronome'));
const pressEscape = () => fireEvent.keyDown(window, { key: 'Escape' });
const pressRight = () => fireEvent.keyDown(window, { key: 'ArrowRight' });

describe('PDF viewer landscape split (#660)', () => {
  it('iPad landscape: the metronome docks, the chart shows one page in a region inset by the panel width', () => {
    setViewport(1180, 820);
    renderViewer();
    expect(shownPages()).toEqual([1, 2]);
    expect(regionRight()).toBe('');
    openMetronome();
    expect(overlayOpen()).toBe(true);
    expect(shownPages()).toEqual([1]);
    expect(regionRight()).toBe(`${SPLIT_PANEL_WIDTH}px`);
    pressEscape();
    expect(overlayOpen()).toBe(false);
    expect(shownPages()).toEqual([1, 2]);
    expect(regionRight()).toBe('');
  });

  it('docked: the left page of the pair stays, turns go one page at a time, closing restores the pair holding the page being read (#657)', () => {
    setViewport(1180, 820);
    renderViewer();
    pressRight();
    expect(shownPages()).toEqual([3, 4]);
    openMetronome();
    expect(shownPages()).toEqual([3]);
    pressRight();
    expect(shownPages()).toEqual([4]);
    pressEscape();
    // Page 4 is being read; the pair that holds it is 3–4, not 4 alone.
    expect(shownPages()).toEqual([3, 4]);
  });

  it('Chart Options docks too, and the viewer tells it so', () => {
    setViewport(1180, 820);
    renderViewer();
    fireEvent.click(screen.getByRole('button', { name: 'Chart Options' }));
    expect(screen.getByTestId('chart-options-modal').getAttribute('data-docked')).toBe('1');
    expect(shownPages()).toEqual([1]);
    expect(regionRight()).toBe(`${SPLIT_PANEL_WIDTH}px`);
  });

  it('a docked metronome has no scrim; a tap on the chart closes it and is spent', () => {
    setViewport(1180, 820);
    renderViewer();
    openMetronome();
    const overlay = document.querySelector('[data-metronome-overlay]')!;
    expect(overlay.classList.contains('pointer-events-none')).toBe(false);
    expect(overlay.classList.contains('inset-0')).toBe(false);
    const toolbarBefore = screen.getByTestId('pdf-toolbar').className;
    expect(toolbarBefore).toContain('opacity-100');
    // The pointer-down alone closes nothing: the column has no pointer-down
    // rule (a swipe that turns a page must not close it).
    fireEvent.pointerDown(screen.getByTestId('pdf-content'));
    expect(overlayOpen()).toBe(true);
    fireEvent.click(screen.getByTestId('pdf-content'));
    expect(overlayOpen()).toBe(false);
    expect(regionRight()).toBe('');
    // Spent on the close: the toolbar is as it was, and no page turned.
    expect(screen.getByTestId('pdf-toolbar').className).toBe(toolbarBefore);
    expect(shownPages()).toEqual([1, 2]);
  });

  it('the docked metronome\'s own X still closes it', () => {
    setViewport(1180, 820);
    renderViewer();
    openMetronome();
    fireEvent.click(screen.getByRole('button', { name: 'Close metronome' }));
    expect(overlayOpen()).toBe(false);
  });

  it('a tap inside the docked metronome does not close it', () => {
    setViewport(1180, 820);
    renderViewer();
    openMetronome();
    fireEvent.click(document.querySelector('[data-metronome-panel]')!);
    fireEvent.click(screen.getByRole('button', { name: 'One BPM faster' }));
    expect(overlayOpen()).toBe(true);
  });

  it('the viewer Close button closes a docked metronome first, not the chart (#658)', () => {
    setViewport(1180, 820);
    const onClose = vi.fn();
    render(<PDFViewer pdfUrl="blob:mock-pdf" metadata={METADATA} instrument={INSTRUMENTS[0]} onUpdateRendition={vi.fn(async () => {})} onClose={onClose} />);
    openMetronome();
    const close = screen.getByRole('button', { name: 'Close' });
    fireEvent.pointerDown(close);
    fireEvent.click(close);
    expect(overlayOpen()).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a Groove Sync leader keeps broadcasting the two-page count while docked (ruling 4)', () => {
    setViewport(1180, 820);
    grooveSync.isLeading = true;
    grooveSync.leadingGroupId = 'g1';
    renderViewer();
    openMetronome();
    expect(shownPages()).toEqual([1]);
    const lastShare = grooveSync.shareSong.mock.calls.at(-1)!;
    expect(lastShare[1].visiblePages).toBe(2);
  });

  it('a share started while docked names the pair the leader is on, not the lone page (ruling 4)', async () => {
    setViewport(1180, 820);
    groupsState.groups = [{ id: 'g1', name: 'Test Band' }];
    renderViewer();
    openMetronome();
    // Docked: one page at a time, read through to the last page (4 of 4).
    pressRight(); pressRight(); pressRight();
    expect(shownPages()).toEqual([4]);
    // Share with band opens its menu (closing the metronome — one surface at
    // a time, so the view is a pair again) and the band row shares the song.
    fireEvent.click(screen.getByLabelText('Share with band'));
    fireEvent.click(screen.getByText('Test Band'));
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalled());
    const payload = grooveSync.shareSong.mock.calls.at(-1)![1];
    // Two pages per view for followers: the pair holding page 4 starts at
    // page 3 (0-indexed 2), never a lone page 4 (0-indexed 3).
    expect(payload.visiblePages).toBe(2);
    expect(payload.currentPage).toBe(2);
  });

  // 2026-12-23: the region left of the panel decides. 1920x1080 leaves 1500x1080
  // (wider than tall): a pair. 1366x1024 leaves 946x1024: one page.
  it('a monitor: the docked metronome leaves the pair, in a region inset by the panel width', () => {
    setViewport(1920, 1080);
    renderViewer();
    expect(shownPages()).toEqual([1, 2]);
    openMetronome();
    expect(overlayOpen()).toBe(true);
    expect(shownPages()).toEqual([1, 2]);
    expect(regionRight()).toBe(`${SPLIT_PANEL_WIDTH}px`);
  });

  it('a monitor: docked Chart Options leaves the pair too', () => {
    setViewport(1920, 1080);
    renderViewer();
    fireEvent.click(screen.getByRole('button', { name: 'Chart Options' }));
    expect(screen.getByTestId('chart-options-modal').getAttribute('data-docked')).toBe('1');
    expect(shownPages()).toEqual([1, 2]);
  });

  it('a 1366x1024 iPad in landscape keeps one page beside the panel', () => {
    setViewport(1366, 1024);
    renderViewer();
    openMetronome();
    expect(shownPages()).toEqual([1]);
    expect(regionRight()).toBe(`${SPLIT_PANEL_WIDTH}px`);
  });

  it('resizing a monitor down to an iPad with the panel open on page 3 of 4: one page, and it is page 3', () => {
    setViewport(1920, 1080);
    renderViewer();
    pressRight();
    openMetronome();
    expect(shownPages()).toEqual([3, 4]);
    act(() => {
      setViewport(1366, 1024);
      window.dispatchEvent(new Event('resize'));
    });
    expect(overlayOpen()).toBe(true);
    expect(shownPages()).toEqual([3]);
  });

  it('resizing an iPad up to a monitor with the panel open: the page being read stays in the pair', () => {
    setViewport(1366, 1024);
    renderViewer();
    openMetronome();
    pressRight();
    expect(shownPages()).toEqual([2]);
    act(() => {
      setViewport(1920, 1080);
      window.dispatchEvent(new Event('resize'));
    });
    expect(shownPages()).toEqual([2, 3]);
  });

  it('a 3-page chart docked two-up ends on the full last pair, as undocked landscape does', () => {
    pdfDoc.numPages = 3;
    setViewport(1366, 1024);
    renderViewer();
    openMetronome();
    pressRight(); pressRight();
    expect(shownPages()).toEqual([3]);
    act(() => {
      setViewport(1920, 1080);
      window.dispatchEvent(new Event('resize'));
    });
    const docked = shownPages();
    cleanup();
    // Undocked landscape, same chart, same last page.
    renderViewer();
    pressRight(); pressRight();
    expect(docked).toEqual(shownPages());
    expect(docked).toEqual([2, 3]);
  });

  it('portrait is unchanged: one page, no inset, the panel is the bottom sheet', () => {
    setViewport(820, 1180);
    renderViewer();
    openMetronome();
    expect(shownPages()).toEqual([1]);
    expect(regionRight()).toBe('');
    const overlay = document.querySelector('[data-metronome-overlay]')!;
    expect(overlay.classList.contains('pointer-events-none')).toBe(true);
    act(() => { fireEvent.pointerDown(document.body); });
    expect(overlayOpen()).toBe(false);
    // The dismissing tap armed swallowNextClick on the document; spend it here
    // so it cannot eat the next test's first click.
    fireEvent.click(document.body);
  });

  it('landscape under 1000px is unchanged: two pages, no inset, the panel is the bottom sheet', () => {
    setViewport(960, 600);
    renderViewer();
    openMetronome();
    expect(shownPages()).toEqual([1, 2]);
    expect(regionRight()).toBe('');
    expect(document.querySelector('[data-metronome-overlay]')!.classList.contains('pointer-events-none')).toBe(true);
  });
});

// #883, #1021: a chart that opens with more pages than are on screen says so
// once, whatever the chart before it had.
describe('PDF viewer page-count toast (#883)', () => {
  const toast = () => screen.queryByTestId('page-count-toast');
  const viewer = (pdfUrl: string) => (
    <PDFViewer pdfUrl={pdfUrl} metadata={METADATA} instrument={INSTRUMENTS[0]} onUpdateRendition={vi.fn(async () => {})} onClose={vi.fn()} />
  );

  it('portrait: "Page 1 of 4" shows once the document loads, and a page turn hides it', () => {
    setViewport(820, 1180);
    renderViewer();
    expect(toast()?.textContent).toBe('Page 1 of 4');
    pressRight();
    expect(toast()).toBeNull();
  });

  it('portrait: one page then two shows it; two then another two shows it again (#1021)', () => {
    setViewport(820, 1180);
    pdfDoc.numPages = 1;
    const { rerender } = render(viewer('blob:chart-a'));
    expect(toast()).toBeNull();
    pdfDoc.numPages = 2;
    rerender(viewer('blob:chart-b'));
    expect(toast()?.textContent).toBe('Page 1 of 2');
    pressRight();
    expect(toast()).toBeNull();
    rerender(viewer('blob:chart-c'));
    expect(screen.getByTestId('page-indicator').textContent).toBe('(page 1 of 2)');
    expect(toast()?.textContent).toBe('Page 1 of 2');
  });

  it('landscape: two pages side by side need no toast', () => {
    setViewport(1024, 768);
    pdfDoc.numPages = 2;
    renderViewer();
    expect(shownPages()).toEqual([1, 2]);
    expect(toast()).toBeNull();
  });

  it('landscape: from three pages up the pair is not the whole chart, so it shows', () => {
    setViewport(1024, 768);
    pdfDoc.numPages = 3;
    renderViewer();
    expect(shownPages()).toEqual([1, 2]);
    expect(toast()?.textContent).toBe('Page 1 of 3');
  });
});

// The 200 ms slide class after a page turn is a timer the viewer owns: a turn
// then an unmount must leave nothing pending, or the timer fires into a torn
// down document ("window is not defined" on CI).
describe('PDF viewer page-turn slide timer', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); });

  function timersLeftAfterUnmount(turnPage: boolean) {
    setViewport(820, 1180);
    const { unmount } = renderViewer();
    if (turnPage) pressRight();
    unmount();
    const left = vi.getTimerCount();
    vi.clearAllTimers();
    return left;
  }

  it('a page turn then an unmount leaves no timer pending', () => {
    const baseline = timersLeftAfterUnmount(false);
    expect(timersLeftAfterUnmount(true)).toBe(baseline);
  });

  it('turning twice quickly keeps one slide timer, not two', () => {
    setViewport(820, 1180);
    renderViewer();
    pressRight();
    const afterFirst = vi.getTimerCount();
    pressRight();
    expect(vi.getTimerCount()).toBe(afterFirst);
  });
});

// The pedal key sink: a hidden text field that holds focus on a touch device so a
// page-turner pedal reaches the window key listener (PedalKeySink.tsx).
describe('PDF viewer: the pedal key sink', () => {
  const setTouchPoints = (n: number) => Object.defineProperty(navigator, 'maxTouchPoints', { value: n, configurable: true });
  const sink = () => document.querySelector<HTMLInputElement>('[data-pedal-sink]')!;
  beforeEach(() => setViewport(820, 1180));
  afterEach(() => setTouchPoints(0));

  it('touch, nothing else focused: the sink is the active element, and an arrow on it turns the page and back', () => {
    setTouchPoints(5);
    renderViewer();
    expect(document.activeElement).toBe(sink());
    expect(shownPages()).toEqual([1]);
    fireEvent.keyDown(sink(), { key: 'ArrowRight' });
    expect(shownPages()).toEqual([2]);
    fireEvent.keyDown(sink(), { key: 'ArrowLeft' });
    expect(shownPages()).toEqual([1]);
  });

  it('with the sink focused, Space still toggles the metronome and Escape still closes the viewer', () => {
    setTouchPoints(5);
    const onClose = vi.fn();
    render(<PDFViewer pdfUrl="blob:mock-pdf" metadata={METADATA} instrument={INSTRUMENTS[0]} onUpdateRendition={vi.fn(async () => {})} onClose={onClose} />);
    expect(document.activeElement).toBe(sink());
    fireEvent.keyDown(sink(), { key: ' ' });
    expect(metronomeValue.current.toggle).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(sink(), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('opening Chart Options takes focus off the sink; closing it returns focus to the sink', () => {
    setTouchPoints(5);
    renderViewer();
    expect(document.activeElement).toBe(sink());
    fireEvent.click(screen.getByRole('button', { name: 'Chart Options' }));
    expect(document.activeElement).not.toBe(sink());
    pressEscape();
    expect(document.activeElement).toBe(sink());
  });

  it('opening the ⋯ menu takes focus off the sink', () => {
    setTouchPoints(5);
    renderViewer();
    fireEvent.click(screen.getByLabelText('More options'));
    expect(document.activeElement).not.toBe(sink());
  });

  // useMenuKeyboard hands focus back to the ⋯ trigger when the menu closes. A close
  // by pointer then gives the sink the focus (it is re-enabled that render); a close
  // by Escape leaves it on the trigger, as a keyboard user expects.
  it('closing the ⋯ menu with a tap returns focus to the sink', () => {
    setTouchPoints(5);
    renderViewer();
    fireEvent.pointerDown(screen.getByLabelText('More options'));
    fireEvent.click(screen.getByLabelText('More options'));
    expect(document.activeElement).not.toBe(sink());
    fireEvent.pointerDown(screen.getByLabelText('More options'));
    fireEvent.click(screen.getByLabelText('More options'));
    expect(document.activeElement).toBe(sink());
  });

  it('closing the ⋯ menu with Escape leaves focus on the ⋯ trigger', () => {
    setTouchPoints(5);
    renderViewer();
    fireEvent.pointerDown(screen.getByLabelText('More options'));
    fireEvent.click(screen.getByLabelText('More options'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.activeElement).toBe(screen.getByLabelText('More options'));
    expect(document.activeElement).not.toBe(sink());
  });

  it('no touch points: the sink is there and not focused, and arrows turn the page as before', () => {
    setTouchPoints(0);
    renderViewer();
    expect(sink()).toBeTruthy();
    expect(document.activeElement).not.toBe(sink());
    pressRight();
    expect(shownPages()).toEqual([2]);
  });
});
