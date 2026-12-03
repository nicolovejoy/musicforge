// @vitest-environment happy-dom
//
// #309: Add to Setlist used to be a hover-only dropdown — a 4px dead band
// between the trigger and the panel meant moving the pointer toward the panel
// dismissed it before you got there ("exactly straight down" or it vanished).
// It is now a click-to-open backdrop modal (AddToSetlistModal), matching
// Chart Options and the key pickers. These tests pin the trigger's behavior
// in the viewer shell; AddToSetlistModal.test.tsx pins the modal's own
// contract (payload, backdrop dismiss, book-bound rows).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import type { PdfMetadata } from '@/types/app';
import type { MetronomeState } from './Metronome';
import type { Setlist } from '@/types/setlist';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// #391: PDFViewer now renders FeedbackModal -> FeedbackWidget, which reads
// useAuth(); without this mock AuthContext drags firebase.ts in at import
// time and getAuth() throws (auth/invalid-api-key) before any test runs.
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' } }),
}));

vi.mock('react-pdf', () => ({
  Document: ({ children }: { children?: React.ReactNode }) => <div data-testid="pdf-doc">{children}</div>,
  Page: () => <div data-testid="pdf-page" />,
  pdfjs: { GlobalWorkerOptions: {} },
}));

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ metronomeAutoStart: false }),
}));

const setlistsState = vi.hoisted(() => ({
  setlists: [] as Setlist[],
  addItem: vi.fn(),
}));

const setlistState = vi.hoisted(() => ({
  value: { setlist: null as unknown, loading: false },
  updateItemNotes: vi.fn(),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({
    setlists: setlistsState.setlists,
    loading: false,
    addItem: setlistsState.addItem,
    createSetlist: vi.fn(),
    updateItemNotes: setlistState.updateItemNotes,
  }),
  useSetlist: () => setlistState.value,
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
  songID: 'song-1',
  key: 'c',
  defaultKey: 'c',
  clef: 'treble',
  cached: true,
  generationTimeMs: 0,
  format: 'standard',
};

function makeSetlist(overrides: Partial<Setlist> = {}): Setlist {
  return {
    id: 'sl-1',
    name: 'Friday Gig',
    ownerId: 'u1',
    shares: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    items: [],
    ...overrides,
  };
}

function renderViewer() {
  return render(<PDFViewer pdfUrl="https://s3.example.com/chart.pdf" metadata={METADATA} onClose={vi.fn()} />);
}

const trigger = () => screen.getByRole('button', { name: 'Add to Setlist' });

describe('PDFViewer Add to Setlist trigger (#309)', () => {
  afterEach(() => {
    setlistsState.setlists = [];
    setlistsState.addItem.mockReset();
  });

  it('does NOT open on hover — clicking is the only way in', () => {
    renderViewer();
    fireEvent.mouseEnter(trigger());
    fireEvent.mouseMove(trigger());
    expect(screen.queryByText('Add to Setlist to...', { exact: false })).toBeNull();
    expect(screen.queryByPlaceholderText('Create new setlist...')).toBeNull();
  });

  it('opens the modal on click', () => {
    setlistsState.setlists = [makeSetlist()];
    renderViewer();
    fireEvent.click(trigger());
    expect(screen.getByText('Friday Gig')).toBeTruthy();
  });

  it('MUTATION GUARD — moving the mouse off the trigger after opening does not close it (this is the #309 bug: a 4px dead band used to dismiss on the way to the panel)', () => {
    setlistsState.setlists = [makeSetlist()];
    renderViewer();
    fireEvent.click(trigger());
    expect(screen.getByText('Friday Gig')).toBeTruthy();

    fireEvent.mouseLeave(trigger());
    fireEvent.mouseMove(document.body);

    expect(screen.getByText('Friday Gig')).toBeTruthy();
  });

  it('the modal is portaled out of the toolbar pill, so its backdrop covers the screen and a backdrop tap closes it', () => {
    // The pill carries backdrop-blur-sm; a backdrop-filter ancestor becomes
    // the containing block for position:fixed, so rendered in place the
    // "fixed inset-0" backdrop was only the pill's size — a tap beside the
    // panel hit the chart and the modal never closed (#309 close gate).
    setlistsState.setlists = [makeSetlist()];
    renderViewer();
    fireEvent.click(trigger());
    const backdrop = screen.getByRole('heading', { name: 'Add to Setlist' }).closest('.fixed.inset-0')!;
    expect(backdrop).not.toBeNull();
    // Final review I-1: the portal is a data-ground="studio" wrapper, so the
    // modal keeps the viewer's dark ground outside fullscreen too.
    expect(backdrop.parentElement!.parentElement).toBe(document.body);
    expect(backdrop.closest('[data-testid="pdf-toolbar-pill"]')).toBeNull();
    fireEvent.click(backdrop);
    expect(screen.queryByText('Friday Gig')).toBeNull();
  });

  it('the portaled modal stays on the studio ground (it leaves the viewer root, which carries data-ground)', () => {
    setlistsState.setlists = [makeSetlist()];
    renderViewer();
    fireEvent.click(trigger());
    const dialog = screen.getByRole('dialog', { name: 'Add to Setlist' });
    const ground = dialog.closest('[data-ground]')!;
    expect(ground).not.toBeNull();
    expect(ground.getAttribute('data-ground')).toBe('studio');
    // Its own wrapper, not the viewer root: the portal left the root.
    expect(ground.parentElement).toBe(document.body);
    // Above the z-70 toolbar, below the z-90 metronome.
    expect(ground.classList.contains('z-[85]')).toBe(true);
  });

  it('Escape closes the modal without closing the whole viewer', () => {
    setlistsState.setlists = [makeSetlist()];
    const onClose = vi.fn();
    render(<PDFViewer pdfUrl="https://s3.example.com/chart.pdf" metadata={METADATA} onClose={onClose} />);
    fireEvent.click(trigger());
    expect(screen.getByText('Friday Gig')).toBeTruthy();

    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });

    expect(screen.queryByText('Friday Gig')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('clicking a setlist row adds the song with the viewer\'s metadata', async () => {
    setlistsState.setlists = [makeSetlist()];
    setlistsState.addItem.mockResolvedValue(undefined);
    renderViewer();
    fireEvent.click(trigger());
    fireEvent.click(screen.getByText('Friday Gig'));

    expect(setlistsState.addItem).toHaveBeenCalledWith('sl-1', {
      songTitle: 'Test Song',
      songID: 'song-1',
      rendition: { title: 'Test Song', concertKey: 'c', octaveOffset: 0 },
    });
  });

  it('does not store a rendition tempo equal to the CATALOG tempo as an override', () => {
    setlistsState.setlists = [makeSetlist()];
    setlistsState.addItem.mockResolvedValue(undefined);
    render(
      <PDFViewer
        pdfUrl="https://s3.example.com/chart.pdf"
        metadata={{ ...METADATA, tempoBpm: 120, timeSignature: '4/4' }}
        onClose={vi.fn()}
        rendition={{ title: 'Test Song', concertKey: 'c', octaveOffset: 0, tempoBpm: 120, timeSignature: '4/4' }}
        catalogTempo={{ tempoBpm: 120, timeSignature: '4/4' }}
      />,
    );
    fireEvent.click(trigger());
    fireEvent.click(screen.getByText('Friday Gig'));

    expect(setlistsState.addItem).toHaveBeenCalledWith('sl-1', {
      songTitle: 'Test Song',
      songID: 'song-1',
      rendition: { title: 'Test Song', concertKey: 'c', octaveOffset: 0 },
    });
  });

  it('keeps a tempo override the song was opened at (metadata carries it, the catalog does not)', () => {
    // Opened from a setlist item at 180: the viewer's metadata already holds
    // the override, so only the catalog tempo may decide what is stripped.
    setlistsState.setlists = [makeSetlist()];
    setlistsState.addItem.mockResolvedValue(undefined);
    render(
      <PDFViewer
        pdfUrl="https://s3.example.com/chart.pdf"
        metadata={{ ...METADATA, tempoBpm: 180, timeSignature: '4/4' }}
        onClose={vi.fn()}
        rendition={{ title: 'Test Song', concertKey: 'c', octaveOffset: 0, tempoBpm: 180, timeSignature: '4/4' }}
        catalogTempo={{ tempoBpm: 120, timeSignature: '4/4' }}
      />,
    );
    fireEvent.click(trigger());
    fireEvent.click(screen.getByText('Friday Gig'));

    expect(setlistsState.addItem).toHaveBeenCalledWith('sl-1', {
      songTitle: 'Test Song',
      songID: 'song-1',
      rendition: { title: 'Test Song', concertKey: 'c', octaveOffset: 0, tempoBpm: 180 },
    });
  });
});

// Rendition propagation review, leak 4: docs/superpowers/specs/2026-09-25-rendition-propagation-review.md
describe('LEAK 4: Add to Setlist carries the viewer\'s current rendition', () => {
  afterEach(() => {
    setlistsState.setlists = [];
    setlistsState.addItem.mockReset();
  });

  // Loose shape: the fix may write flat fields, params, or a whole rendition.
  function valuesFor(obj: unknown, key: string): unknown[] {
    if (!obj || typeof obj !== 'object') return [];
    const o = obj as Record<string, unknown>;
    const here = key in o ? [o[key]] : [];
    return [...here, ...Object.values(o).flatMap((v) => valuesFor(v, key))];
  }

  function addFromViewer() {
    setlistsState.setlists = [makeSetlist()];
    setlistsState.addItem.mockResolvedValue(undefined);
    render(
      <PDFViewer
        pdfUrl="https://s3.example.com/chart.pdf"
        metadata={METADATA}
        onClose={vi.fn()}
        rendition={{
          title: 'Test Song',
          concertKey: 'c',
          octaveOffset: 1,
          options: { alternateChords: 'dfb' },
          lyricsLanguage: 'french',
        }}
      />,
    );
    fireEvent.click(trigger());
    fireEvent.click(screen.getByText('Friday Gig'));
    expect(setlistsState.addItem).toHaveBeenCalledTimes(1);
    return setlistsState.addItem.mock.calls[0][1] as unknown;
  }

  it('the written item carries octaveOffset 1', () => {
    const input = addFromViewer();
    expect(
      valuesFor(input, 'octaveOffset'),
      `LEAK 4: Add to Setlist dropped the octave (addItem got ${JSON.stringify(input)})`,
    ).toContain(1);
  });

  it('the written item carries the alternateChords option', () => {
    const input = addFromViewer();
    expect(
      valuesFor(input, 'alternateChords'),
      `LEAK 4: Add to Setlist dropped chart options (addItem got ${JSON.stringify(input)})`,
    ).toContain('dfb');
  });

  it('the written item carries lyricsLanguage french', () => {
    const input = addFromViewer();
    expect(
      valuesFor(input, 'lyricsLanguage'),
      `LEAK 4: Add to Setlist dropped the lyrics language (addItem got ${JSON.stringify(input)})`,
    ).toContain('french');
  });
});
