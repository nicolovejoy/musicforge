// @vitest-environment happy-dom
//
// Features plan 2026-09-25: PDFViewer wiring for tempo in Chart Options
// (Task 4) and the metronome preview on chart open (Task 9). Mock scaffold
// copied from PDFViewer.metronomeOverlay.test.tsx; if the render throws for a
// missing context mock after the fixes PR, copy that file's current mocks.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import type { PdfMetadata } from '@/types/app';
import type { ChartRendition } from '@/types/chartRendition';
import { INSTRUMENTS } from '@/types/catalog';
import type { MetronomeState } from './Metronome';

afterEach(cleanup);

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: null }),
}));

vi.mock('react-pdf', () => ({
  Document: ({ children }: { children?: React.ReactNode }) => <div data-testid="pdf-doc">{children}</div>,
  Page: () => <div data-testid="pdf-page" />,
  pdfjs: { GlobalWorkerOptions: {} },
}));

// Note: this mock object has no `loading` key, so `profileLoading` is
// `undefined` (falsy) in every test in this file.
const profile = vi.hoisted(() => ({
  metronomeAutoStart: false,
  metronomePreview: undefined as Record<string, unknown> | undefined,
}));

// Capture the beat visuals' props instead of inspecting their DOM (vi.mock is
// hoisted, so it applies to the whole file; the Task 4 test does not render them).
const beatVisualProps = vi.hoisted(() => ({
  pulse: null as { isPlaying: boolean } | null,
  dots: null as { isPlaying: boolean } | null,
}));
vi.mock('./BeatPulseOverlay', () => ({
  BeatPulseOverlay: (props: { isPlaying: boolean }) => {
    beatVisualProps.pulse = props;
    return null;
  },
}));
vi.mock('./BeatIndicatorDots', () => ({
  BeatIndicatorDots: (props: { isPlaying: boolean }) => {
    beatVisualProps.dots = props;
    return null;
  },
}));

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => profile,
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({ setlists: [], addItem: vi.fn(), updateItemNotes: vi.fn() }),
  useSetlist: () => ({ setlist: null, loading: false }),
}));

vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({ groups: [] }),
}));

const chartOptionsProps = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));
vi.mock('./ChartOptionsModal', () => ({
  ChartOptionsModal: (props: Record<string, unknown>) => {
    chartOptionsProps.current = props;
    return <div data-testid="chart-options-modal" />;
  },
}));
vi.mock('./AddToSetlistModal', () => ({
  AddToSetlistModal: () => <div data-testid="add-to-setlist-modal" />,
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

const metronomeValue: { current: MetronomeState } = { current: baseMetronome() };

vi.mock('./Metronome', async () => {
  const actual = await vi.importActual<typeof import('./Metronome')>('./Metronome');
  return { ...actual, useMetronome: () => metronomeValue.current };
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
  tempoBpm: 120,
  timeSignature: '3/4',
};

const RENDITION: ChartRendition = {
  title: 'Test Song',
  concertKey: 'c',
  octaveOffset: 0,
  tempoBpm: 132,
  timeSignature: '3/4',
};

type ViewerProps = React.ComponentProps<typeof PDFViewer>;

function viewer(props: Partial<ViewerProps> = {}) {
  return (
    <PDFViewer
      pdfUrl="blob:mock-pdf"
      metadata={METADATA}
      rendition={RENDITION}
      instrument={INSTRUMENTS[0]}
      onUpdateRendition={vi.fn(async () => {})}
      onClose={vi.fn()}
      {...props}
    />
  );
}

beforeEach(() => {
  metronomeValue.current = baseMetronome();
  chartOptionsProps.current = null;
  profile.metronomeAutoStart = false;
  profile.metronomePreview = undefined;
});

describe('PDFViewer → Chart Options tempo row (Task 4)', () => {
  it('seeds the tempo row from the rendition, with the catalog tempo as the default', () => {
    render(viewer({ catalogTempo: { tempoBpm: 100, timeSignature: '3/4' } }));
    fireEvent.click(screen.getByRole('button', { name: 'Chart Options' }));
    expect(chartOptionsProps.current).toMatchObject({ currentTempoBpm: 132, defaultTempoBpm: 100 });
  });

  it('falls back to the opened tempo when the song has no catalog entry', () => {
    render(viewer());
    fireEvent.click(screen.getByRole('button', { name: 'Chart Options' }));
    expect(chartOptionsProps.current).toMatchObject({ currentTempoBpm: 132, defaultTempoBpm: 120 });
  });
});

describe('PDFViewer → metronome preview on chart open (Task 9)', () => {
  const startPreview = vi.fn();
  beforeEach(() => {
    startPreview.mockClear();
    metronomeValue.current = baseMetronome({ startPreview });
  });

  it('measures 2: starts the preview with the song tempo and time signature', () => {
    profile.metronomePreview = { audio: true, measures: 2 };
    render(viewer());
    expect(startPreview).toHaveBeenCalledTimes(1);
    expect(startPreview).toHaveBeenCalledWith({
      measures: 2, audio: true, visual: false, bpm: 132, timeSignature: '3/4',
    });
  });

  it('measures 0: no preview', () => {
    profile.metronomePreview = { audio: true, visual: true, measures: 0 };
    render(viewer());
    expect(startPreview).not.toHaveBeenCalled();
  });

  it('defaults (outputs off): no preview', () => {
    render(viewer());
    expect(startPreview).not.toHaveBeenCalled();
  });

  it('auto-start on does not suppress the preview (web auto-start never starts on open)', () => {
    profile.metronomeAutoStart = true;
    profile.metronomePreview = { visual: true, measures: 2 };
    render(viewer());
    expect(startPreview).toHaveBeenCalledTimes(1);
  });

  it('never while following a Groove Sync leader', () => {
    profile.metronomePreview = { audio: true, measures: 2 };
    render(viewer({ isFollowing: true }));
    expect(startPreview).not.toHaveBeenCalled();
  });

  it('once per song open: a later tempo change on the same song does not re-preview', () => {
    profile.metronomePreview = { audio: true, measures: 2 };
    const { rerender } = render(viewer());
    rerender(viewer({ rendition: { ...RENDITION, tempoBpm: 140 } }));
    expect(startPreview).toHaveBeenCalledTimes(1);
  });

  it('a song with no tempo gets no preview', () => {
    profile.metronomePreview = { audio: true, measures: 2 };
    const { tempoBpm: _drop, ...noTempo } = RENDITION;
    void _drop;
    render(viewer({ rendition: noTempo, metadata: { ...METADATA, tempoBpm: null } }));
    expect(startPreview).not.toHaveBeenCalled();
  });

  it('beat visuals get visualActive as isPlaying, so a preview flashes while isPlaying is false', () => {
    metronomeValue.current = baseMetronome({ startPreview, isPlaying: false, visualActive: true });
    const { rerender } = render(viewer());
    expect(beatVisualProps.pulse?.isPlaying).toBe(true);
    expect(beatVisualProps.dots?.isPlaying).toBe(true);
    metronomeValue.current = baseMetronome({ startPreview, isPlaying: true, visualActive: false });
    rerender(viewer());
    expect(beatVisualProps.pulse?.isPlaying).toBe(false);
    expect(beatVisualProps.dots?.isPlaying).toBe(false);
  });
});
