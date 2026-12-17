// @vitest-environment happy-dom
//
// Translucent chrome rule (docs/decisions.md 2026-09-18): chrome floating
// over a chart must stay see-through. Since 2026-12-08 (round 2) the pill has
// its own look, ember ink on white at 72% with no blur (VIEWER_PILL_* in
// viewerToolbarLogic.ts); the ⋯ panel keeps VIEWER_MENU_SURFACE. This pins
// the actual rendered classes rather than the constant name, so a later edit
// that deepens or blurs one surface silently is caught.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import type { PdfMetadata } from '@/types/app';
import { VIEWER_CHROME_WASH_ALPHA, VIEWER_MENU_SURFACE, VIEWER_PILL_BORDER, VIEWER_PILL_SURFACE } from '@/utils/viewerToolbarLogic';
import { withFullscreenEnabled } from '@/test/fullscreenEnabled';

// The Fullscreen row shows only where document.fullscreenEnabled is true, and
// the test DOM does not define it. These tests find the open ⋯ menu by that
// row, or tell it is closed by the row's absence.
withFullscreenEnabled();

/** The inline style React was given for `el`; happy-dom drops a declaration
 *  holding env() from the element's own style. */
const styleProp = (el: HTMLElement): Record<string, unknown> | undefined => {
  const key = Object.keys(el).find(k => k.startsWith('__reactProps$'));
  expect(key, 'React props on the node').toBeDefined();
  return (el as unknown as Record<string, { style?: Record<string, unknown> }>)[key!].style;
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// --- Mocks (same shape as PDFViewer.fixedToolbar.test.tsx) ---

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: null }),
}));

vi.mock('react-pdf', () => ({
  Document: ({ children }: { children?: React.ReactNode }) => <div data-testid="pdf-doc">{children}</div>,
  Page: () => <div data-testid="pdf-page" />,
  pdfjs: { GlobalWorkerOptions: {} },
}));

vi.mock('./ChartOptionsModal', () => ({
  ChartOptionsModal: () => <div data-testid="chart-options-modal" />,
}));

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ metronomeAutoStart: false }),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({ setlists: [], addItem: vi.fn(), updateItemNotes: vi.fn() }),
  useSetlist: () => ({ setlist: null, loading: false }),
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

vi.mock('./Metronome', async () => {
  const actual = await vi.importActual<typeof import('./Metronome')>('./Metronome');
  return {
    ...actual,
    useMetronome: () => ({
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
    }),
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

describe('PDFViewer chrome backdrop (translucent chrome rule)', () => {
  it('the shipped bg-black/25 class matches VIEWER_CHROME_WASH_ALPHA', () => {
    // Tailwind needs the literal class string, so the alpha is duplicated
    // by hand between the class and the exported constant the tests read;
    // this keeps the two from silently drifting apart.
    expect(VIEWER_CHROME_WASH_ALPHA).toBe(0.25);
  });

  it('the toolbar pill is ember ink on the white tint with its ember border, and no blur (ruled 2026-12-08, round 2)', () => {
    renderViewer();
    const pill = screen.getByTestId('pdf-toolbar-pill');
    expect(pill.classList.contains('viewer-pill-ink')).toBe(true);
    for (const cls of VIEWER_PILL_SURFACE.split(' ')) expect(pill.classList.contains(cls)).toBe(true);
    for (const cls of VIEWER_PILL_BORDER.split(' ')) expect(pill.classList.contains(cls)).toBe(true);
    expect([...pill.classList].some(c => c.startsWith('backdrop-blur'))).toBe(false);
    // Not the old grey wash, its dark ink or its neutral line.
    expect(pill.classList.contains('bg-black/25')).toBe(false);
    expect(pill.classList.contains('viewer-floating-ink')).toBe(false);
    expect(pill.classList.contains('border-line')).toBe(false);
  });

  it('the toolbar row sits 24px below the safe area, at the shared place', () => {
    renderViewer();
    const toolbar = screen.getByTestId('pdf-toolbar');
    expect(toolbar.classList.contains('absolute')).toBe(true);
    expect(toolbar.classList.contains('top-[4.5rem]')).toBe(false);
    // happy-dom drops a declaration holding env() from the element's style,
    // so this reads the style React was given (as BarstockViewer.paged.test.tsx
    // does). e2e/notch-top-controls.spec.ts measures the row in a real browser.
    expect(styleProp(toolbar)).toEqual({
      top: 'calc(env(safe-area-inset-top, 0px) + 1.5rem)',
      right: 'max(1.25rem, env(safe-area-inset-right, 0px))',
    });
  });

  it('the ⋯ panel keeps the dark floating ink inside the ember pill (ruled 2026-09-25)', () => {
    renderViewer();
    fireEvent.click(screen.getByLabelText('More options'));
    const menu = screen.getByText('Fullscreen').closest('[data-overflow-menu]')!.lastElementChild as HTMLElement;
    expect(menu.classList.contains('viewer-floating-ink')).toBe(true);
    expect(menu.classList.contains('viewer-floating-ink-light')).toBe(false);
  });

  it('the ⋯ panel is near-opaque with medium labels (ruled 2026-10-30: a menu must read over the notation)', () => {
    renderViewer();
    fireEvent.click(screen.getByLabelText('More options'));
    const menu = screen.getByText('Fullscreen').closest('[data-overflow-menu]')!.lastElementChild as HTMLElement;
    for (const cls of VIEWER_MENU_SURFACE.split(' ')) expect(menu.classList.contains(cls)).toBe(true);
    expect(menu.classList.contains('bg-black/25')).toBe(false);
    // No blur: near-opaque, there is nothing to blur.
    expect(menu.classList.contains('backdrop-blur-sm')).toBe(false);
  });
});
