// @vitest-environment happy-dom
//
// Fixed chart toolbar (no placement prefs, no zoom): the pill holds
// Metronome, Print and Add to Setlist by width; the rest lives in ⋯. Every
// action is reachable — the menu rows carry the same aria-labels as the
// inline buttons — and the ⋯ menu itself opens on click, not hover, or it
// would be unreachable on the iPads this is for.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, act } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import type { PdfMetadata } from '@/types/app';
import type { MetronomeState } from './Metronome';
import { INSTRUMENTS } from '@/types/catalog';
import { withFullscreenEnabled } from '@/test/fullscreenEnabled';

// The Fullscreen row shows only where document.fullscreenEnabled is true, and
// the test DOM does not define it. These tests find the open ⋯ menu by that
// row, or tell it is closed by the row's absence.
withFullscreenEnabled();

// #753: Print draws the pages into the print surface; here it only has to
// prove the ⋯ row reaches the handler (PDFViewer.print.test.tsx covers the rest).
const renderPdfPages = vi.hoisted(() => vi.fn(() => new Promise<never>(() => {})));
vi.mock('./print/renderPdfPages', () => ({ renderPdfPages }));

const chartOptionsState = vi.hoisted(() => ({
  props: null as { currentConcertKey?: string; defaultConcertKey?: string } | null,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// --- Mocks (same shape as PDFViewer.download.test.tsx) ---

// #391: PDFViewer now renders FeedbackModal -> FeedbackWidget, which reads
// useAuth(); without this mock AuthContext drags firebase.ts in at import
// time and getAuth() throws (auth/invalid-api-key) before any test runs.
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: null }),
}));

vi.mock('react-pdf', () => ({
  Document: ({ children }: { children?: React.ReactNode }) => <div data-testid="pdf-doc">{children}</div>,
  Page: ({ scale }: { scale?: number }) => <div data-testid="pdf-page" data-scale={scale} />,
  pdfjs: { GlobalWorkerOptions: {} },
}));

vi.mock('./ChartOptionsModal', () => ({
  ChartOptionsModal: (props: { currentConcertKey?: string; defaultConcertKey?: string }) => {
    chartOptionsState.props = props;
    return <div data-testid="chart-options-modal" />;
  },
}));

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ metronomeAutoStart: false }),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({ setlists: [], addItem: vi.fn(), updateItemNotes: vi.fn() }),
  useSetlist: () => ({ setlist: null, loading: false }),
}));

const groupsState = vi.hoisted(() => ({ groups: [] as { id: string; name: string }[] }));
vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({ groups: groupsState.groups }),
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

const metronomeToggle = vi.hoisted(() => vi.fn());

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
    // sessionActive → the toolbar tap is a plain toggle (no overlay), which
    // keeps the assertion about "same action from the menu row" simple.
    sessionActive: true,
    setBpm: vi.fn(),
    adjustBpm: vi.fn(),
    setTimeSignature: vi.fn(),
    setSoundType: vi.fn(),
    setSubdivisionFeel: vi.fn(),
    setVolume: vi.fn(),
    setVisualIntensity: vi.fn(),
    setCountInBars: vi.fn(),
    cycleBeatLevel: vi.fn(),
    toggle: metronomeToggle,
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

function renderViewer() {
  return render(<PDFViewer pdfUrl="blob:test" metadata={METADATA} onClose={vi.fn()} />);
}

const pill = () => screen.getByTestId('pdf-toolbar');
const inlineButton = (label: string) =>
  Array.from(pill().querySelectorAll('button')).find(b => b.getAttribute('aria-label') === label && !b.closest('[data-overflow-menu]'));
/** A row of the open ⋯ menu, by its accessible name. */
const menuButton = (name: string) =>
  screen.queryAllByRole('button', { name }).find(b => b.closest('[data-overflow-menu]'));

beforeEach(() => {
  metronomeToggle.mockClear();
  chartOptionsState.props = null;
});

describe('fixed chart toolbar', () => {
  it('Metronome and Print are in the pill; Listen is only in the ⋯ menu', () => {
    renderViewer();
    expect(inlineButton('Metronome')).toBeTruthy();
    expect(inlineButton('Print')).toBeTruthy();
    expect(inlineButton('Listen')).toBeUndefined();

    fireEvent.click(screen.getByLabelText('More options'));
    expect(screen.getByText('Listen')).toBeTruthy();
    expect(screen.queryByText('Print')).toBeNull(); // inline, so no menu row
  });

  it('the ⋯ menu opens on click and stays open when the pointer leaves — it is not a hover menu', () => {
    renderViewer();
    const trigger = screen.getByLabelText('More options');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    fireEvent.mouseEnter(trigger.parentElement!);
    expect(screen.queryByText('Fullscreen')).toBeNull();

    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    fireEvent.mouseLeave(trigger.parentElement!);
    expect(screen.getByText('Fullscreen')).toBeTruthy();

    // A pointerdown anywhere outside the menu closes it. The tap's click
    // follows and is swallowed (#676, one action per tap) — fire it so the
    // armed swallow is consumed here, not by the next test's first click.
    fireEvent.pointerDown(document.body);
    expect(screen.queryByText('Fullscreen')).toBeNull();
    fireEvent.click(document.body);
  });

  it('the menu row does exactly what the inline button does', () => {
    // At 200px (no key chip here) Metronome is folded by width alone, so its row is in ⋯.
    const original = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: 200, configurable: true, writable: true });
    try {
      renderViewer();
      expect(inlineButton('Metronome')).toBeUndefined();
      fireEvent.click(screen.getByLabelText('More options'));
      fireEvent.click(screen.getByLabelText('Metronome'));
      expect(metronomeToggle).toHaveBeenCalledTimes(1);
      // Choosing a row dismisses the menu.
      expect(screen.queryByText('Fullscreen')).toBeNull();
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: original, configurable: true, writable: true });
    }
  });
});

describe('key chip (the Chart Options button)', () => {
  const byId = (id: string) => INSTRUMENTS.find(i => i.id === id)!;
  const renderWith = (instrumentId: string, key: string) =>
    render(
      <PDFViewer
        pdfUrl="blob:test"
        metadata={{ ...METADATA, key, defaultKey: key }}
        instrument={byId(instrumentId)}
        onUpdateRendition={vi.fn(async () => {})}
        onClose={vi.fn()}
      />,
    );

  it('shows the WRITTEN key for the instrument and keeps its name for the e2e specs', () => {
    renderWith('trumpet', 'ef'); // concert E♭ → written F for a B♭ horn
    const button = screen.getByRole('button', { name: 'Chart Options' });
    expect(button.textContent).toBe('F');
    expect(button.querySelector('svg')).toBeNull(); // no accidental on F
  });

  // #568: the chip sits in a pill that composites over the WHITE PDF sheet,
  // so studio's ember label measured 2.21:1 there (at the old black/60) —
  // below even the 3:1 large-text floor. The label went to ink; the ember
  // tint and border stay. Since the 2026-09-25 "darker ink" ruling the pill
  // carries viewer-floating-ink, so that ink is dark (#111111). Pinned
  // because the failure only exists once the pill composites at runtime, which
  // is exactly what a token-pair test like themeContrast cannot see.
  it('paints the key letter in ink, not ember, and keeps the ember capsule', () => {
    renderWith('trumpet', 'ef');
    const chip = screen.getByRole('button', { name: 'Chart Options' }).querySelector('span')!;
    expect(chip.classList.contains('text-ink-strong')).toBe(true);
    expect(chip.classList.contains('text-accent')).toBe(false);
    expect(chip.classList.contains('bg-accent-tint')).toBe(true);
    expect(chip.classList.contains('border-accent-line')).toBe(true);
  });

  it('draws the accidental as a glyph beside the letter, and a minor suffix after', () => {
    renderWith('piano', 'efm');
    const button = screen.getByRole('button', { name: 'Chart Options' });
    expect(button.textContent).toBe('Em'); // the ♭ is an SVG, not text
    expect(button.querySelector('svg')).toBeTruthy();
  });

  it('passes the resolved viewer key to Chart Options separately from the catalog standard', () => {
    render(
      <PDFViewer
        pdfUrl="blob:test"
        metadata={{ ...METADATA, key: 'g', defaultKey: 'c' }}
        instrument={byId('piano')}
        onUpdateRendition={vi.fn(async () => {})}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Chart Options' }));
    expect(screen.getByTestId('chart-options-modal')).toBeTruthy();
    expect(chartOptionsState.props).toMatchObject({
      currentConcertKey: 'g',
      defaultConcertKey: 'c',
    });
  });
});

// #340: the window width decides what fits in the pill (viewerToolbarLogic);
// these pin that the viewer renders the decision, both ways, and that a
// folded control's ⋯ row still does the job.
describe('toolbar row by width (#340)', () => {
  const originalWidth = window.innerWidth;
  const setWidth = (w: number) => {
    Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true });
  };
  afterEach(() => setWidth(originalWidth));
  const renderWithChip = () =>
    render(
      <PDFViewer
        pdfUrl="blob:test"
        metadata={METADATA}
        instrument={INSTRUMENTS.find(i => i.id === 'trumpet')!}
        onUpdateRendition={vi.fn(async () => {})}
        onClose={vi.fn()}
      />,
    );

  it('1024: Metronome, Print and Add to Setlist in the pill, no zoom anywhere; Listen and Chord chart in ⋯', () => {
    setWidth(1024);
    render(
      <PDFViewer
        pdfUrl="blob:test"
        metadata={METADATA}
        instrument={INSTRUMENTS.find(i => i.id === 'trumpet')!}
        onUpdateRendition={vi.fn(async () => {})}
        onOpenChordChart={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(inlineButton('Metronome')).toBeTruthy();
    expect(inlineButton('Print')).toBeTruthy();
    expect(inlineButton('Add to Setlist')).toBeTruthy();
    expect(screen.queryByLabelText('Zoom in')).toBeNull();
    expect(screen.queryByLabelText('Zoom out')).toBeNull();
    fireEvent.click(screen.getByLabelText('More options'));
    expect(menuButton('Listen')).toBeTruthy();
    expect(menuButton('Chord chart')).toBeTruthy();
    expect(screen.queryByLabelText('Zoom in')).toBeNull();
  });

  // The mocked metronome has a live session, so the pill also draws the tempo
  // beside the icon (one more slot): at 390 that costs Print its place.
  it('phone (390), a session live: the key chip, Metronome with its tempo and ⋯ stay; the rest folds into ⋯ and still works', () => {
    setWidth(390);
    renderWithChip();
    expect(inlineButton('Chart Options')).toBeTruthy();
    expect(screen.getByLabelText('More options')).toBeTruthy();
    expect(inlineButton('Metronome')).toBeTruthy();
    expect(inlineButton('Metronome options')?.textContent).toBe('120');
    expect(inlineButton('Print')).toBeUndefined();
    expect(inlineButton('Add to Setlist')).toBeUndefined();
    expect(inlineButton('Listen')).toBeUndefined();

    fireEvent.click(screen.getByLabelText('More options'));
    expect(menuButton('Print')).toBeTruthy();
    expect(menuButton('Add to Setlist')).toBeTruthy();
    expect(menuButton('Listen')).toBeTruthy();
    expect(screen.queryByLabelText('Zoom in')).toBeNull();
  });

  // #825: Return to a minimized session leads the row, so it folds last; at
  // 390 with a 20px root (Chrome "Large") even it no longer fits beside the
  // key chip and ⋯, and its ⋯ row reads "Return to session".
  it('phone (390) at a 20px root, following: Return folds into ⋯ as "Return to session", and that row returns', () => {
    setWidth(390);
    document.documentElement.style.fontSize = '20px';
    try {
      const onReturnToFollower = vi.fn();
      render(
        <PDFViewer
          pdfUrl="blob:test"
          metadata={METADATA}
          instrument={INSTRUMENTS.find(i => i.id === 'trumpet')!}
          onUpdateRendition={vi.fn(async () => {})}
          onClose={vi.fn()}
          isFollowing
          showFollowerView={false}
          leaderName="Nico"
          onReturnToFollower={onReturnToFollower}
        />,
      );
      expect(inlineButton("Return to Nico's session")).toBeUndefined();
      fireEvent.click(screen.getByLabelText('More options'));
      fireEvent.click(menuButton('Return to session')!);
      expect(onReturnToFollower).toHaveBeenCalledTimes(1);
      expect(screen.queryByText('Fullscreen')).toBeNull();
    } finally {
      document.documentElement.style.fontSize = '';
    }
  });

  it('phone (390), following with the follower view up: no Return in the row or in ⋯', () => {
    setWidth(390);
    render(
      <PDFViewer
        pdfUrl="blob:test"
        metadata={METADATA}
        onClose={vi.fn()}
        isFollowing
        showFollowerView
        leaderName="Nico"
        onReturnToFollower={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByLabelText('More options'));
    expect(screen.queryByRole('button', { name: /^Return to/ })).toBeNull();
  });

  it('rotating to a narrow width re-decides the row without a remount', () => {
    setWidth(820);
    renderWithChip();
    expect(inlineButton('Metronome')).toBeTruthy();
    act(() => {
      setWidth(280);
      window.dispatchEvent(new Event('resize'));
    });
    expect(inlineButton('Metronome')).toBeUndefined();
  });
});

describe('pill order, left to right (spec: Share, key chip, Metronome, Print, Add to Setlist)', () => {
  const originalWidth = window.innerWidth;
  afterEach(() => {
    groupsState.groups = [];
    Object.defineProperty(window, 'innerWidth', { value: originalWidth, configurable: true, writable: true });
  });
  it('draws the pill buttons in the spec order at 1024px', () => {
    Object.defineProperty(window, 'innerWidth', { value: 1024, configurable: true, writable: true });
    groupsState.groups = [{ id: 'g1', name: 'Test Band' }];
    render(
      <PDFViewer
        pdfUrl="blob:test"
        metadata={METADATA}
        instrument={INSTRUMENTS.find(i => i.id === 'trumpet')!}
        onUpdateRendition={vi.fn(async () => {})}
        onClose={vi.fn()}
      />,
    );
    const pill = screen.getByTestId('pdf-toolbar-pill');
    const labels = within(pill).getAllByRole('button').map(b => b.getAttribute('aria-label') ?? '');
    const at = (l: string) => labels.findIndex(x => x.startsWith(l));
    const order = ['Share with band', 'Chart Options', 'Metronome', 'Print', 'Add to Setlist', 'More options'].map(at);
    expect(order.every(i => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});

describe('⋯ menu order', () => {
  const originalWidth = window.innerWidth;
  afterEach(() => Object.defineProperty(window, 'innerWidth', { value: originalWidth, configurable: true, writable: true }));
  it('lists the folded items in the layout\'s priority order', () => {
    Object.defineProperty(window, 'innerWidth', { value: 200, configurable: true, writable: true });
    render(
      <PDFViewer
        pdfUrl="blob:test"
        metadata={METADATA}
        onOpenChordChart={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByLabelText('More options'));
    const menu = screen.getByText('Fullscreen').closest('button')!.parentElement as HTMLElement;
    const labels = within(menu).getAllByRole('button').map(b => b.getAttribute('aria-label'));
    const idx = (l: string) => labels.indexOf(l);
    expect(idx('Metronome')).toBeGreaterThanOrEqual(0);
    expect(idx('Metronome')).toBeLessThan(idx('Print'));
    expect(idx('Print')).toBeLessThan(idx('Listen'));
    expect(idx('Listen')).toBeLessThan(idx('Chord chart'));
  });
});

// The Zoom in/out buttons were retired 2026-11-02; the two-finger pinch is the
// only zoom left and must keep changing the page scale.
describe('pinch zoom (the only zoom)', () => {
  it('spreading two fingers enlarges the page scale; no Zoom buttons exist', () => {
    render(
      <PDFViewer
        pdfUrl="blob:test"
        metadata={METADATA}
        instrument={INSTRUMENTS.find(i => i.id === 'trumpet')!}
        onUpdateRendition={vi.fn(async () => {})}
        onClose={vi.fn()}
      />,
    );
    const scaleOf = () => Number(screen.getAllByTestId('pdf-page')[0].getAttribute('data-scale'));
    const before = scaleOf();
    const content = screen.getByTestId('pdf-content');
    const touches = (gap: number) => [{ clientX: 100, clientY: 100 }, { clientX: 100 + gap, clientY: 100 }];
    fireEvent.touchStart(content, { touches: touches(100), targetTouches: touches(100) });
    fireEvent.touchMove(content, { touches: touches(120), targetTouches: touches(120) });
    expect(scaleOf()).toBeGreaterThan(before);
    fireEvent.touchEnd(content, { touches: [], targetTouches: [] });
    expect(screen.queryByLabelText('Zoom in')).toBeNull();
    expect(screen.queryByLabelText('Zoom out')).toBeNull();
  });
});
