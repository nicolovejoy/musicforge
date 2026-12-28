// @vitest-environment happy-dom
//
// #186-follow-on — mirrors 883019d (BarstockViewer): the metronome settings
// overlay auto-closes the instant playback starts, because the chart is the
// show. This pins the same rising-edge semantics in PDFViewer.
//
// A hermetic e2e (like frontend/e2e/metronome-autostart-countin.spec.ts) covers the
// "Play closes the overlay" case fine, but PDFViewer's other two
// requirements — stop must NOT close it, and reopening mid-play must not
// immediately re-close it — need driving the floating control's expand
// button, which (unlike barstock's backdrop-click) has no accessible name
// (icon-only, no aria-label/title). A component test with a mocked
// useMetronome hook lets us drive isPlaying transitions directly and assert
// the effect's dependency-array behavior precisely, so that's the approach
// here instead of e2e.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { afterEach } from 'vitest';
import { PDFViewer } from './PDFViewer';
import type { PdfMetadata } from '@/types/app';
import { INSTRUMENTS } from '@/types/catalog';
import type { MetronomeState } from './Metronome';
import { VIEWER_MENU_SURFACE } from '@/utils/viewerToolbarLogic';
import { withFullscreenEnabled } from '@/test/fullscreenEnabled';

// The Fullscreen row shows only where document.fullscreenEnabled is true, and
// the test DOM does not define it. These tests find the open ⋯ menu by that
// row, or tell it is closed by the row's absence.
withFullscreenEnabled();

afterEach(cleanup);

// --- Mocks ---

// #391: PDFViewer now renders FeedbackModal -> FeedbackWidget, which reads
// useAuth(); without this mock AuthContext drags firebase.ts in at import
// time and getAuth() throws (auth/invalid-api-key) before any test runs.
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: null }),
}));

vi.mock('react-pdf', () => ({
  Document: ({ children }: { children?: React.ReactNode }) => <div data-testid="pdf-doc">{children}</div>,
  Page: () => <div data-testid="pdf-page" />,
  pdfjs: { GlobalWorkerOptions: {} },
}));

beforeEach(() => { metronomeValue.current = baseMetronome(); });

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ metronomeAutoStart: false }),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({ setlists: [], addItem: vi.fn(), updateItemNotes: vi.fn() }),
  // #290: the viewers read the band gig note through this hook. A mock that
  // omits it throws "No export is defined on the mock" rather than falling
  // through to the real module — which is the point, since the real one
  // reaches Firestore.
  useSetlist: () => ({ setlist: null, loading: false }),
}));

const groupsState = vi.hoisted(() => ({ groups: [] as { id: string; name: string }[] }));
beforeEach(() => { groupsState.groups = []; });

vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({ groups: groupsState.groups }),
}));

// Stand-ins: these tests only care whether each surface opened, and the real
// modals reach contexts this scaffold does not provide.
vi.mock('./ChartOptionsModal', () => ({
  ChartOptionsModal: () => <div data-testid="chart-options-modal" />,
}));
vi.mock('./AddToSetlistModal', () => ({
  AddToSetlistModal: () => <div data-testid="add-to-setlist-modal" />,
}));

// PDFViewer imports ChartOptionsModal (unconditionally, though it's only
// rendered when showChartOptionsModal is true), which pulls in
// @/services/api -> ../firebase for a real Firebase Auth init. Stub it.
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

// Mutable box so each test can hand useMetronome a fresh, controllable
// MetronomeState between rerenders.
const metronomeValue: { current: MetronomeState } = { current: baseMetronome() };

vi.mock('./Metronome', async () => {
  const actual = await vi.importActual<typeof import('./Metronome')>('./Metronome');
  return {
    ...actual,
    useMetronome: () => metronomeValue.current,
    // Keep both rendered controls real; only the engine state is controlled.
  };
});

function baseMetronome(overrides: Partial<MetronomeState> = {}): MetronomeState {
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
    ...overrides,
  };
}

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
  return render(
    <PDFViewer pdfUrl="blob:mock-pdf" metadata={METADATA} onClose={vi.fn()} />
  );
}

/** The floating control (bottom-right) shows only while sessionActive && overlay closed.
 *  #710: its buttons carry names; the PDF viewer floats it over the white
 *  sheet, so it takes the dark floating ink on the chrome wash. */
function clickFloatingExpand(container: HTMLElement) {
  const floating = within(container).queryByTestId('metronome-floating-control-anchor');
  expect(floating).not.toBeNull();
  expect(floating!.querySelector('[data-metronome-floating-control]')!.className.split(/\s+/)).toContain('viewer-floating-ink');
  fireEvent.click(within(floating as HTMLElement).getByRole('button', { name: 'Metronome options' }));
}

describe('PDFViewer metronome overlay auto-dismiss', () => {
  it('closes the overlay on the isPlaying rising edge, stays closed after reopen-then-rerender, and stop does not re-close a reopened overlay', () => {
    metronomeValue.current = baseMetronome({ sessionActive: false, isPlaying: false });
    const { container, rerender } = renderViewer();

    // Toolbar metronome button opens the overlay (not playing, no active session).
    fireEvent.click(screen.getByLabelText('Metronome'));
    expect(document.querySelector('[data-metronome-overlay]')).not.toBeNull();

    // Playback starts: isPlaying false -> true (rising edge) closes the overlay.
    metronomeValue.current = baseMetronome({ sessionActive: true, isPlaying: true });
    rerender(<PDFViewer pdfUrl="blob:mock-pdf" metadata={METADATA} onClose={vi.fn()} />);
    expect(document.querySelector('[data-metronome-overlay]')).toBeNull();

    // User reopens via the floating control's Expand button while still playing.
    clickFloatingExpand(container);
    expect(document.querySelector('[data-metronome-overlay]')).not.toBeNull();

    // isPlaying stays true across an unrelated rerender — no edge, overlay stays open.
    rerender(<PDFViewer pdfUrl="blob:mock-pdf" metadata={METADATA} onClose={vi.fn()} />);
    expect(document.querySelector('[data-metronome-overlay]')).not.toBeNull();

    // Stop: isPlaying true -> false must NOT force-close an overlay the user reopened.
    metronomeValue.current = baseMetronome({ sessionActive: true, isPlaying: false });
    rerender(<PDFViewer pdfUrl="blob:mock-pdf" metadata={METADATA} onClose={vi.fn()} />);
    expect(document.querySelector('[data-metronome-overlay]')).not.toBeNull();
  });
});

// Real overlay: a mocked div would miss both the stacking-context bug and opacity.
describe('PDFViewer floating layers (#624)', () => {
  it('portals the metronome to the body above the viewer stacking context', () => {
    renderViewer();
    fireEvent.click(screen.getByLabelText('Metronome'));
    const overlay = document.querySelector('[data-metronome-overlay]')!;
    expect(overlay).not.toBeNull();
    expect(overlay.parentElement).toBe(document.body);
    expect(overlay.classList.contains('z-[90]')).toBe(true);
    expect(screen.getByTestId('pdf-toolbar').className).toContain('z-[70]');
  });

  it('the metronome panel carries the Preview on chart open block (the viewer passes previewSettings)', () => {
    renderViewer();
    fireEvent.click(screen.getByLabelText('Metronome'));
    // The block is behind the fold. This file does not clear localStorage, so
    // the fold is closed again and the stored choice removed.
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(screen.getByText('Preview on chart open')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show less' }));
    localStorage.removeItem('metronome.showMore');
  });

  it('closes the overflow menu when its Metronome item opens the overlay', () => {
    // A 200px window leaves the pill no room, so Metronome folds into ⋯.
    const original = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: 200, configurable: true, writable: true });
    try {
      renderViewer();
      fireEvent.click(screen.getByLabelText('More options'));
      fireEvent.click(screen.getByLabelText('Metronome'));
      expect(document.querySelector('[data-metronome-overlay]')).not.toBeNull();
      expect(screen.getByLabelText('More options').getAttribute('aria-expanded')).toBe('false');
      // The menu's own rows are gone.
      expect(screen.queryByText('Fullscreen')).toBeNull();
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: original, configurable: true, writable: true });
    }
  });

  it('keeps the overflow panel near-opaque so its labels read over the chart (ruled 2026-10-30)', () => {
    renderViewer();
    fireEvent.click(screen.getByLabelText('More options'));
    // Found by its Fullscreen row, the menu's own container (#340).
    const menu = screen.getByText('Fullscreen').closest('[data-overflow-menu]')!.lastElementChild!;
    for (const button of menu.querySelectorAll('button')) {
      expect(button.className).not.toMatch(/hover:bg-surface-(raised|active)/);
    }
    expect(menu.classList.contains('bg-panel')).toBe(false);
    for (const cls of VIEWER_MENU_SURFACE.split(' ')) expect(menu.classList.contains(cls)).toBe(true);
    expect(menu.classList.contains('bg-black/25')).toBe(false);
    // #626 round 3: the menu sits inside the toolbar pill, which already
    // carries its own backdrop-blur-sm — a second blur on this nested
    // element samples an already-blurred backdrop and changes nothing
    // visible, so it was dropped.
    expect(menu.classList.contains('backdrop-blur-sm')).toBe(false);
  });
});

// #725: Space starts or stops the metronome whenever no text field, modal or
// menu has focus — with no session running too (was: only mid-session).
describe('PDFViewer: Space is the metronome (#725)', () => {
  const space = () => {
    const event = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
    (document.activeElement ?? document).dispatchEvent(event);
    return event;
  };

  it('with no session running, Space toggles (starts) the metronome', () => {
    metronomeValue.current = baseMetronome({ sessionActive: false, isPlaying: false });
    renderViewer();
    const event = space();
    expect(event.defaultPrevented).toBe(true);
    expect(metronomeValue.current.toggle).toHaveBeenCalledTimes(1);
  });

  it('with a toolbar button still focused from a click, Space is still the metronome\'s', () => {
    metronomeValue.current = baseMetronome({ sessionActive: true, isPlaying: true });
    renderViewer();
    const button = screen.getByLabelText('Metronome');
    fireEvent.pointerDown(button);
    button.focus();
    expect(document.activeElement).toBe(button);
    const event = space();
    expect(event.defaultPrevented).toBe(true);
    expect(metronomeValue.current.toggle).toHaveBeenCalledTimes(1);
  });

  it('while the overlay is up, Space is swallowed and toggles nothing', () => {
    metronomeValue.current = baseMetronome({ sessionActive: false, isPlaying: false });
    renderViewer();
    fireEvent.click(screen.getByLabelText('Metronome'));
    expect(document.querySelector('[data-metronome-overlay]')).not.toBeNull();
    const event = space();
    expect(event.defaultPrevented).toBe(true);
    expect(metronomeValue.current.toggle).not.toHaveBeenCalled();
  });
});

// #626 round 3 (Nico): one floating surface at a time. The metronome sits in
// a body portal at z90, so anything opened while it is up would land under it.
describe('PDFViewer: one floating surface at a time (#626)', () => {
  const overlayOpen = () => document.querySelector('[data-metronome-overlay]') !== null;
  const renderWithChip = () => render(
    <PDFViewer
      pdfUrl="blob:mock-pdf"
      metadata={METADATA}
      instrument={INSTRUMENTS[0]}
      onUpdateRendition={vi.fn(async () => {})}
      onClose={vi.fn()}
    />,
  );

  it('opening the ⋯ menu closes the metronome', () => {
    renderViewer();
    fireEvent.click(screen.getByLabelText('Metronome'));
    expect(overlayOpen()).toBe(true);
    fireEvent.click(screen.getByLabelText('More options'));
    expect(screen.getByLabelText('More options').getAttribute('aria-expanded')).toBe('true');
    expect(overlayOpen()).toBe(false);
  });

  it('opening Chart Options from the key chip closes the metronome', () => {
    renderWithChip();
    fireEvent.click(screen.getByLabelText('Metronome'));
    fireEvent.click(screen.getByRole('button', { name: 'Chart Options' }));
    expect(screen.getByTestId('chart-options-modal')).toBeTruthy();
    expect(overlayOpen()).toBe(false);
  });

  it('opening Add to Setlist closes the metronome', () => {
    renderViewer();
    fireEvent.click(screen.getByLabelText('Metronome'));
    fireEvent.click(screen.getByLabelText('Add to Setlist'));
    expect(screen.getByTestId('add-to-setlist-modal')).toBeTruthy();
    expect(overlayOpen()).toBe(false);
  });

  it('opening the metronome from the floating control closes an open Add to Setlist modal', () => {
    metronomeValue.current = baseMetronome({ sessionActive: true });
    const { container } = renderViewer();
    fireEvent.click(screen.getByLabelText('Add to Setlist'));
    expect(screen.getByTestId('add-to-setlist-modal')).toBeTruthy();
    // Stopped: the floating control is Play, the readout, Metronome options, End metronome.
    clickFloatingExpand(container);
    expect(overlayOpen()).toBe(true);
    expect(screen.queryByTestId('add-to-setlist-modal')).toBeNull();
  });

  it('a live session shows the tempo in the toolbar pill, a tap on it opens the panel, and the floating caret keeps its own name', () => {
    metronomeValue.current = baseMetronome({ sessionActive: true, bpm: 132 });
    const { container } = renderViewer();
    const floating = within(container).getByTestId('metronome-floating-control-anchor');
    expect(within(floating).getAllByRole('button', { name: 'Metronome options' })).toHaveLength(1);
    const tempo = within(screen.getByTestId('pdf-toolbar-pill')).getByRole('button', { name: 'Metronome options' });
    expect(tempo.textContent).toBe('132');
    expect(screen.getAllByRole('button', { name: 'Metronome options' })).toHaveLength(2);
    expect(overlayOpen()).toBe(false);
    fireEvent.click(tempo);
    expect(overlayOpen()).toBe(true);
  });

  it('with no session the pill shows no tempo', () => {
    metronomeValue.current = baseMetronome({ sessionActive: false, bpm: 132 });
    renderViewer();
    expect(screen.queryByRole('button', { name: 'Metronome options' })).toBeNull();
  });

  // Final review M1: the toolbar (z-70) stays clickable above Chart Options'
  // scrim, so without this both dialogs could be up at once.
  it('opening Add to Setlist closes an open Chart Options', () => {
    renderWithChip();
    fireEvent.click(screen.getByRole('button', { name: 'Chart Options' }));
    expect(screen.getByTestId('chart-options-modal')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add to Setlist' }));
    expect(screen.getByTestId('add-to-setlist-modal')).toBeTruthy();
    expect(screen.queryByTestId('chart-options-modal')).toBeNull();
  });

  it('opening Share with band closes the metronome, and opening the metronome closes Share', () => {
    groupsState.groups = [{ id: 'g1', name: 'Test Band' }];
    renderViewer();
    fireEvent.click(screen.getByLabelText('Metronome'));
    fireEvent.click(screen.getByLabelText('Share with band'));
    expect(screen.getByText('Test Band')).toBeTruthy();
    expect(overlayOpen()).toBe(false);
    fireEvent.click(screen.getByLabelText('Metronome'));
    expect(overlayOpen()).toBe(true);
    expect(screen.queryByText('Test Band')).toBeNull();
  });
});

// #658: Close dismisses an open panel first; only a second tap closes the chart.
describe('PDFViewer Close with a panel open (#658)', () => {
  const overlayOpen = () => document.querySelector('[data-metronome-overlay]') !== null;
  const renderWithClose = (onClose: () => void) => render(
    <PDFViewer
      pdfUrl="blob:mock-pdf"
      metadata={METADATA}
      instrument={INSTRUMENTS[0]}
      onUpdateRendition={vi.fn(async () => {})}
      onClose={onClose}
    />,
  );
  const tapClose = () => {
    const close = screen.getByRole('button', { name: 'Close' });
    fireEvent.pointerDown(close);
    fireEvent.click(close);
  };

  it('with the metronome open, the first tap closes it and leaves the chart open', () => {
    const onClose = vi.fn();
    renderWithClose(onClose);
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
    renderWithClose(onClose);
    fireEvent.click(screen.getByLabelText('Metronome'));
    expect(overlayOpen()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(overlayOpen()).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('with Chart Options open, Close closes the modal and does not close the chart', () => {
    const onClose = vi.fn();
    renderWithClose(onClose);
    fireEvent.click(screen.getByRole('button', { name: 'Chart Options' }));
    expect(screen.getByTestId('chart-options-modal')).toBeTruthy();
    tapClose();
    expect(screen.queryByTestId('chart-options-modal')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    tapClose();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('with nothing open, Close closes the chart', () => {
    const onClose = vi.fn();
    renderWithClose(onClose);
    tapClose();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

// #309: the PDF share trigger was already click-latched; it now says so to
// assistive tech the way ⋯ does.
describe('PDFViewer Share with band trigger aria (#309)', () => {
  it('declares a menu popup and reflects whether it is open', () => {
    groupsState.groups = [{ id: 'g1', name: 'Test Band' }];
    renderViewer();
    const trigger = screen.getByLabelText('Share with band');
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(trigger);
    expect(screen.getByText('Test Band')).toBeTruthy();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
  });
});
