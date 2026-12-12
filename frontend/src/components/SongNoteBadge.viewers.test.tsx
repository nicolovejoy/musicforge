// @vitest-environment happy-dom
//
// The note badge inside the two viewers that carry it (#288 v3 web leg).
//
// The reducer's rules are pinned in services/songNoteBadgeLogic.test.ts. What
// is pinned HERE is the wiring — the part a unit test on the reducer cannot
// see and a smoke would have to catch: does the badge appear at all in each
// viewer, does it carry the setlist note from setlist context, is it absent when
// there is no note or no setlist, does the editor suppress it, and does a tap
// on it stay out of the viewer's own chrome handlers.
//
// Mock setup follows PDFViewer.addToSetlist.test.tsx and
// BarstockViewer.addToSetlist.test.tsx: every context either viewer imports is
// mocked, which is what keeps Firebase out of the module graph. That is not
// tidiness — `src/firebase.ts` calls initializeApp at module load, so on CI
// (which has no frontend/.env) an unmocked context makes the whole test FILE
// fail to load rather than fail an assertion.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, within } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import { BarstockViewer } from './BarstockViewer';
import type { PdfMetadata, SetlistNavigation } from '@/types/app';
import type { MetronomeState } from './Metronome';
import type { Setlist, SetlistItem } from '@/types/setlist';
import { BADGE_AUTO_COLLAPSE_MS } from '@/services/songNoteBadgeLogic';
import { resetGigNoteFailures } from '@/services/gigNoteFailures';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setlistState.value = { setlist: null as unknown, loading: false };
  setlistState.updateItemNotes.mockReset();
  resetGigNoteFailures();
});

vi.mock('react-pdf', () => ({
  Document: ({ children }: { children?: React.ReactNode }) => <div data-testid="pdf-doc">{children}</div>,
  Page: () => <div data-testid="pdf-page" />,
  pdfjs: { GlobalWorkerOptions: {} },
}));

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({
    metronomeAutoStart: false,
    getBarstockDefaults: () => undefined,
    setBarstockDefaults: vi.fn(async () => {}),
  }),
}));

const setlistState = vi.hoisted(() => ({
  value: { setlist: null as unknown, loading: false },
  updateItemNotes: vi.fn(),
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

vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [] }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }));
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
  return { ...actual, useMetronome: () => baseMetronome(), MetronomeOverlay: () => null };
});

const METADATA: PdfMetadata = {
  songTitle: 'All of Me',
  songID: 'song-1',
  key: 'c',
  defaultKey: 'c',
  clef: 'treble',
  cached: true,
  generationTimeMs: 0,
  format: 'standard',
};

const CHART = 'Title: All of Me\nKey: C\n\n[A]\n| C | C | E7 | E7 |\n^ You took my heart';

const NAV: SetlistNavigation = {
  setlistId: 'sl-1',
  itemId: 'item-1',
  currentIndex: 0,
  totalSongs: 3,
  onPrevSong: vi.fn(),
  onNextSong: vi.fn(),
};

/** Put a setlist carrying `notes` on item-1 behind `useSetlist`. */
function seedBandNote(notes: string | null) {
  const item = {
    id: 'item-1',
    songTitle: 'All of Me',
    position: 0,
    notes,
  } as unknown as SetlistItem;
  setlistState.value = {
    setlist: {
      id: 'sl-1',
      name: 'Friday Gig',
      ownerId: 'u1',
      createdAt: new Date(),
      updatedAt: new Date(),
      items: [item],
    } as Setlist,
    loading: false,
  };
}

function renderPdf(nav: SetlistNavigation | null = NAV) {
  return render(
    <PDFViewer
      pdfUrl="https://s3.example.com/chart.pdf"
      metadata={METADATA}
      setlistNav={nav ?? undefined}
      onClose={vi.fn()}
    />
  );
}

function renderChart(nav: SetlistNavigation | null = NAV) {
  return render(
    <BarstockViewer
      chartContent={CHART}
      songTitle="All of Me"
      songID="song-1"
      defaultKey="C"
      tempoBpm={null}
      tempoStyle={null}
      timeSignature={null}
      composer={null}
      setlistNav={nav ?? undefined}
      onClose={vi.fn()}
    />
  );
}

const badge = () => screen.queryByTestId('song-note-badge');

function setViewportWidth(w: number) {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true });
}
const DEFAULT_WIDTH = window.innerWidth;

/** The inline style React was given for `el`. happy-dom drops a declaration
 *  holding env() from the element's style; React's props still hold it. */
const styleProp = (el: HTMLElement): Record<string, unknown> | undefined => {
  const key = Object.keys(el).find(k => k.startsWith('__reactProps$'));
  expect(key, 'React props on the node').toBeDefined();
  return (el as unknown as Record<string, { style?: Record<string, unknown> }>)[key!].style;
};
const TOP_LEFT = { left: '1rem', top: 'calc(env(safe-area-inset-top, 0px) + 1rem)' };
const BELOW_PILL = { left: '1rem', top: 'calc(env(safe-area-inset-top, 0px) + 6.25rem)' };

describe.each([
  ['PDF viewer', renderPdf] as const,
  ['barstock viewer', renderChart] as const,
])('the note badge in the %s', (_name, renderViewer) => {
  it('shows the setlist note without the reader opening anything', () => {
    // The whole point: the affordance that holds this note is either behind an
    // auto-hiding toolbar or scrolled off the top of the chart.
    seedBandNote('skip the second chorus');
    renderViewer();
    expect(badge()).toBeTruthy();
    expect(screen.getAllByText('skip the second chorus').length).toBeGreaterThan(0);
  });

  it('renders nothing when the song has no note', () => {
    seedBandNote(null);
    renderViewer();
    expect(badge()).toBeNull();
  });

  it('renders nothing when the song was not opened from a setlist', () => {
    // Outside a setlist there is no setlist note, and web does not surface the
    // private tier (#296 phase 1) — so there is nothing for the badge to say.
    seedBandNote('skip the second chorus');
    renderViewer(null);
    expect(badge()).toBeNull();
  });

  it('renders nothing for a whitespace-only note', () => {
    // A blank string is a reachable stored value (interchange imports, book
    // projections), and an empty chip over the music is worse than no chip.
    seedBandNote('   \n\t ');
    renderViewer();
    expect(badge()).toBeNull();
  });

  it('opens clamped, and the twiddle unclamps then re-clamps', () => {
    seedBandNote('skip the second chorus');
    renderViewer();
    expect(badge()!.getAttribute('data-badge-stage')).toBe('clamped');

    fireEvent.click(screen.getByLabelText('Show the whole note'));
    expect(badge()!.getAttribute('data-badge-stage')).toBe('expanded');

    fireEvent.click(screen.getByLabelText('Show less of the note'));
    expect(badge()!.getAttribute('data-badge-stage')).toBe('clamped');
  });

  it('zips to the pill and the pill brings the note back', () => {
    // The v2 regression this version exists to fix: the collapse must be
    // reversible in place, without leaving the song.
    seedBandNote('skip the second chorus');
    renderViewer();

    fireEvent.click(screen.getByLabelText('Collapse the note to an icon'));
    expect(badge()!.getAttribute('data-badge-stage')).toBe('pill');
    // Scoped to the badge: the barstock viewer also renders the same note
    // inline under its chart header, which is exactly the surface this badge
    // exists to survive scrolling away from.
    expect(within(badge()!).queryByText('skip the second chorus')).toBeNull();

    fireEvent.click(screen.getByLabelText(/Tap to read it/));
    expect(badge()!.getAttribute('data-badge-stage')).toBe('clamped');
    expect(within(badge()!).getByText('skip the second chorus')).toBeTruthy();
  });

  it('collapses to the pill on its own after the contract delay', () => {
    vi.useFakeTimers();
    seedBandNote('skip the second chorus');
    renderViewer();
    expect(badge()!.getAttribute('data-badge-stage')).toBe('clamped');

    act(() => {
      vi.advanceTimersByTime(BADGE_AUTO_COLLAPSE_MS + 50);
    });
    expect(badge()!.getAttribute('data-badge-stage')).toBe('pill');
  });

  it('MUTATION GUARD — the clock never fires on a badge the reader has touched', () => {
    // The rule that is invisible in a screenshot, and the one that would ship
    // broken if the reducer's `hasInteracted` guard were dropped.
    //
    // The sequence matters, and the obvious one does not test this: leaving the
    // badge EXPANDED when the tick lands is caught by the stage check alone, so
    // that version passes with the latch removed. The discriminating case is a
    // badge the reader deliberately put BACK to clamped — same stage the clock
    // fires from, and their choice rather than the clock's. Verified by
    // deleting the `hasInteracted` half of the guard: this goes red, that one
    // does not.
    vi.useFakeTimers();
    seedBandNote('skip the second chorus');
    renderViewer();

    fireEvent.click(screen.getByLabelText('Show the whole note'));
    fireEvent.click(screen.getByLabelText('Show less of the note'));
    expect(badge()!.getAttribute('data-badge-stage')).toBe('clamped');

    act(() => {
      vi.advanceTimersByTime(BADGE_AUTO_COLLAPSE_MS * 3);
    });
    expect(badge()!.getAttribute('data-badge-stage')).toBe('clamped');
  });

  it('a tap on the badge does not reach the viewer’s own handlers', () => {
    // The regression the iOS device smoke caught: a twiddle tap that also
    // summoned the auto-hiding chrome over the music. On web the guard is
    // stopPropagation rather than a callback, so what is asserted is that the
    // click never arrives at the window.
    seedBandNote('skip the second chorus');
    renderViewer();
    const seen = vi.fn();
    window.addEventListener('click', seen);
    try {
      fireEvent.click(screen.getByLabelText('Show the whole note'));
      expect(seen).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('click', seen);
    }
  });

  it('never prints — the badge is screen chrome, not part of the chart', () => {
    seedBandNote('skip the second chorus');
    renderViewer();
    expect(badge()!.className).toContain('print:hidden');
  });
});

describe.each([
  ['PDF viewer', renderPdf, 'pdf-note-badge'] as const,
  ['barstock viewer', renderChart, 'barstock-note-badge'] as const,
])('the note badge\'s place in the %s', (_name, renderViewer, boxId) => {
  afterEach(() => setViewportWidth(DEFAULT_WIDTH));
  const box = () => screen.getByTestId(boxId);

  it('at 390 px an open note sits below the pill; zipped to its icon it goes back to the top left', () => {
    setViewportWidth(390);
    seedBandNote('skip the second chorus');
    renderViewer();
    expect(badge()!.getAttribute('data-badge-stage')).toBe('clamped');
    expect(styleProp(box())).toEqual(BELOW_PILL);
    fireEvent.click(screen.getByLabelText('Show the whole note'));
    expect(styleProp(box())).toEqual(BELOW_PILL);
    fireEvent.click(screen.getByLabelText('Collapse the note to an icon'));
    expect(badge()!.getAttribute('data-badge-stage')).toBe('pill');
    expect(styleProp(box())).toEqual(TOP_LEFT);
    fireEvent.click(screen.getByLabelText(/Tap to read it/));
    expect(styleProp(box())).toEqual(BELOW_PILL);
  });

  it('at 820 px an open note stays at the top left', () => {
    setViewportWidth(820);
    seedBandNote('skip the second chorus');
    renderViewer();
    expect(badge()!.getAttribute('data-badge-stage')).toBe('clamped');
    expect(styleProp(box())).toEqual(TOP_LEFT);
  });
});

describe('the note badge and the note editor', () => {
  it('PDF viewer: the badge stands down while the note panel is open', () => {
    // It would otherwise sit beside the panel redrawing itself on every
    // autosave, and its clock would restart from the reader's last keystroke.
    seedBandNote('skip the second chorus');
    renderPdf();
    expect(badge()).toBeTruthy();

    fireEvent.click(screen.getByLabelText('More options'));
    fireEvent.click(screen.getByLabelText('Notes about this song'));
    expect(badge()).toBeNull();
  });
  it('barstock viewer: the badge stands down while the note panel is open (#742)', () => {
    // The paged viewer has the PDF viewer's note panel from shared code; the
    // badge/panel handshake is the same one.
    seedBandNote('skip the second chorus');
    renderChart();
    expect(badge()).toBeTruthy();

    fireEvent.click(screen.getByLabelText('More options'));
    fireEvent.click(screen.getByLabelText('Notes about this song'));
    expect(badge()).toBeNull();
    fireEvent.click(screen.getByLabelText('Close the note panel'));
    expect(badge()).toBeTruthy();
  });
});
