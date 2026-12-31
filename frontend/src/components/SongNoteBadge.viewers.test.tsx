// @vitest-environment happy-dom
//
// The note badge inside the two viewers that carry it.
//
// The reducer's rules are pinned in services/songNoteBadgeLogic.test.ts. What
// is pinned HERE is the wiring: does the mark appear in each viewer, does a tap
// open the setlist note under it and never anything else, is it absent when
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

/** Put a setlist carrying `notes` on item-1 (and `next` on item-2) behind
 *  `useSetlist`. */
function seedBandNote(notes: string | null, next: string | null = null) {
  const items = [
    { id: 'item-1', songTitle: 'All of Me', position: 0, notes },
    { id: 'item-2', songTitle: 'All of Me', position: 1, notes: next },
  ] as unknown as SetlistItem[];
  setlistState.value = {
    setlist: {
      id: 'sl-1',
      name: 'Friday Gig',
      ownerId: 'u1',
      createdAt: new Date(),
      updatedAt: new Date(),
      items,
    } as Setlist,
    loading: false,
  };
}

const NAV_2: SetlistNavigation = { ...NAV, itemId: 'item-2', currentIndex: 1 };

function pdfElement(nav: SetlistNavigation | null) {
  return (
    <PDFViewer
      pdfUrl="https://s3.example.com/chart.pdf"
      metadata={METADATA}
      setlistNav={nav ?? undefined}
      onClose={vi.fn()}
    />
  );
}

function chartElement(nav: SetlistNavigation | null) {
  return (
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

function renderPdf(nav: SetlistNavigation | null = NAV) {
  return render(pdfElement(nav));
}

function renderChart(nav: SetlistNavigation | null = NAV) {
  return render(chartElement(nav));
}

const badge = () => screen.queryByTestId('song-note-badge');
const stage = () => badge()!.getAttribute('data-badge-stage');
const mark = () => within(badge()!).getByRole('button', { name: /Tap to read it/ });
const NOTE = 'skip the second chorus';

describe.each([
  ['PDF viewer', renderPdf, pdfElement] as const,
  ['barstock viewer', renderChart, chartElement] as const,
])('the note badge in the %s', (_name, renderViewer, viewerElement) => {
  it('shows the mark and not the note when the song opens', () => {
    seedBandNote(NOTE);
    renderViewer();
    expect(stage()).toBe('mark');
    expect(within(badge()!).queryByText(NOTE)).toBeNull();
    expect(mark().getAttribute('aria-expanded')).toBe('false');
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

  it('the note does not open by itself, however long the song stays up', () => {
    vi.useFakeTimers();
    seedBandNote(NOTE);
    renderViewer();
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(stage()).toBe('mark');
  });

  it('a tap on the mark opens the whole note under it, and the mark stays', () => {
    seedBandNote(NOTE);
    renderViewer();
    fireEvent.click(mark());
    expect(stage()).toBe('open');
    expect(within(badge()!).getByText(NOTE)).toBeTruthy();
    expect(mark().getAttribute('aria-expanded')).toBe('true');
  });

  it('Close, a second tap on the mark, and a press outside each close the note', () => {
    seedBandNote(NOTE);
    renderViewer();

    fireEvent.click(mark());
    fireEvent.click(within(badge()!).getByRole('button', { name: 'Close the note' }));
    expect(stage()).toBe('mark');
    expect(within(badge()!).queryByText(NOTE)).toBeNull();

    fireEvent.click(mark());
    expect(stage()).toBe('open');
    fireEvent.click(mark());
    expect(stage()).toBe('mark');

    fireEvent.click(mark());
    expect(stage()).toBe('open');
    fireEvent.pointerDown(document.body);
    expect(stage()).toBe('mark');
  });

  it('a press inside the open note does not close it', () => {
    seedBandNote(NOTE);
    renderViewer();
    fireEvent.click(mark());
    fireEvent.pointerDown(within(badge()!).getByText(NOTE));
    expect(stage()).toBe('open');
  });

  it('a long note scrolls inside the card', () => {
    const long = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join('\n');
    seedBandNote(long);
    renderViewer();
    fireEvent.click(mark());
    const scroller = badge()!.querySelector<HTMLElement>('.overflow-y-auto');
    expect(scroller).toBeTruthy();
    expect(scroller!.style.maxHeight).toBe('220px');
    expect(scroller!.textContent).toContain('line 40');
    // Reachable by keyboard, so a long note can be scrolled without a pointer,
    // and named so a screen reader announces it.
    expect(scroller!.getAttribute('tabindex')).toBe('0');
    expect(scroller!.getAttribute('role')).toBe('group');
    expect(scroller!.getAttribute('aria-label')).toMatch(/^Setlist note: line 1/);
  });

  it('a changed note closes the card and does not reopen it', () => {
    seedBandNote(NOTE);
    const { rerender } = renderViewer();
    fireEvent.click(mark());
    expect(stage()).toBe('open');

    seedBandNote('take it out after the head');
    rerender(viewerElement(NAV));
    expect(stage()).toBe('mark');
    expect(within(badge()!).queryByText('take it out after the head')).toBeNull();
  });

  it("paging to another setlist song shows that song's mark, closed", () => {
    seedBandNote(NOTE, 'take it out after the head');
    const { rerender } = renderViewer();
    fireEvent.click(mark());
    expect(stage()).toBe('open');

    rerender(viewerElement(NAV_2));
    expect(stage()).toBe('mark');
    expect(within(badge()!).queryByText(NOTE)).toBeNull();
  });

  it('a tap on the mark or in the card does not reach the window', () => {
    // Both viewers show their auto-hiding toolbar on a window-level tap; a tap
    // on the badge must not slide it in over the music.
    seedBandNote(NOTE);
    renderViewer();
    const seen = vi.fn();
    window.addEventListener('click', seen);
    try {
      fireEvent.click(mark());
      fireEvent.click(within(badge()!).getByText(NOTE));
      expect(seen).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('click', seen);
    }
  });

  it('a press outside still reaches the viewer', () => {
    seedBandNote(NOTE);
    renderViewer();
    fireEvent.click(mark());
    const seen = vi.fn();
    window.addEventListener('pointerdown', seen);
    try {
      fireEvent.pointerDown(document.body);
      expect(seen).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('pointerdown', seen);
    }
  });

  it('a press on the mark closes an open ⋯ menu, and the tap does that one thing', () => {
    // One floating surface at a time: the mark's pointerdown is not stopped, so
    // the viewer's own press-outside listener closes the menu. That listener
    // also swallows the tap's click (one action per tap, #676), so the card
    // stays closed; the next tap opens it.
    seedBandNote(NOTE);
    renderViewer();
    const more = screen.getByLabelText('More options');
    fireEvent.click(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');

    fireEvent.pointerDown(mark());
    fireEvent.click(mark());
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(stage()).toBe('mark');

    fireEvent.pointerDown(mark());
    fireEvent.click(mark());
    expect(stage()).toBe('open');
  });

  it('Close returns focus to the mark', () => {
    seedBandNote(NOTE);
    renderViewer();
    fireEvent.click(mark());
    fireEvent.click(within(badge()!).getByRole('button', { name: 'Close the note' }));
    expect(stage()).toBe('mark');
    expect(document.activeElement).toBe(mark());
  });

  it('closing the card with a pointer tap on X leaves the pedal key sink holding focus', () => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true });
    try {
      seedBandNote(NOTE);
      renderViewer();
      const sink = screen.getByLabelText('Page turner');
      expect(document.activeElement).toBe(sink);
      fireEvent.click(mark());
      const close = within(badge()!).getByRole('button', { name: 'Close the note' });
      // A tap on X: the browser focuses it, the card unmounts it, and the
      // viewer's pointerup is the next chance the sink has to notice.
      act(() => { close.focus(); });
      fireEvent.click(close, { detail: 1 });
      expect(stage()).toBe('mark');
      expect(document.activeElement).not.toBe(mark());
      act(() => {
        document.dispatchEvent(new Event('pointerup', { bubbles: true }));
        vi.runAllTimers();
      });
      expect(document.activeElement).toBe(sink);
    } finally {
      Object.defineProperty(navigator, 'maxTouchPoints', { value: 0, configurable: true });
    }
  });

  it('after the note panel closes the mark is back, closed', () => {
    seedBandNote(NOTE);
    renderViewer();
    fireEvent.click(mark());
    expect(stage()).toBe('open');

    fireEvent.click(screen.getByLabelText('More options'));
    fireEvent.click(screen.getByLabelText('Notes about this song'));
    expect(badge()).toBeNull();
    fireEvent.click(screen.getByLabelText('Close the note panel'));
    expect(stage()).toBe('mark');
  });

  it('never prints — the badge is screen chrome, not part of the chart', () => {
    seedBandNote('skip the second chorus');
    renderViewer();
    expect(badge()!.className).toContain('print:hidden');
  });
});

// Escape: the viewers close themselves on it from a window listener; with the
// card open the card takes it first and nothing else happens.
describe.each([
  ['PDF viewer', (onClose: () => void) => <PDFViewer pdfUrl="https://s3.example.com/chart.pdf" metadata={METADATA} setlistNav={NAV} onClose={onClose} />] as const,
  ['barstock viewer', (onClose: () => void) => (
    <BarstockViewer
      chartContent={CHART}
      songTitle="All of Me"
      songID="song-1"
      defaultKey="C"
      tempoBpm={null}
      tempoStyle={null}
      timeSignature={null}
      composer={null}
      setlistNav={NAV}
      onClose={onClose}
    />
  )] as const,
])('Escape and the open note in the %s', (_name, element) => {
  it('closes the card and leaves the viewer open; a second Escape closes the viewer', () => {
    seedBandNote(NOTE);
    const onClose = vi.fn();
    render(element(onClose));
    fireEvent.click(mark());
    expect(stage()).toBe('open');

    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(stage()).toBe('mark');
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(mark());

    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('with the card closed, Escape is the viewer\'s as before', () => {
    seedBandNote(NOTE);
    const onClose = vi.fn();
    render(element(onClose));
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('the note badge and the note editor', () => {
  it('PDF viewer: the badge stands down while the note panel is open', () => {
    // It would otherwise sit beside the panel redrawing itself on every
    // autosave.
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
