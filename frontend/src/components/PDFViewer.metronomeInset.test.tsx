// @vitest-environment happy-dom
//
// #823: the metronome floating control's place in the PDF viewer comes from
// floatingControlPlacement — 16px everywhere but a portrait iPad, where it
// moves half an inch further in so the options caret is not flush with the
// screen edge, and a wide landscape screen, where it is larger and 32px in. Scaffold copied from PDFViewer.metronomeOverlay.test.tsx.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import type { PdfMetadata } from '@/types/app';
import type { MetronomeState } from './Metronome';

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

const original = { w: window.innerWidth, h: window.innerHeight };
function setViewport(w: number, h: number) {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true });
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true, writable: true });
}
afterEach(() => setViewport(original.w, original.h));

const anchor = () => screen.getByTestId('metronome-floating-control-anchor');

describe('PDFViewer metronome floating control inset (#823)', () => {
  it('portrait iPad (834 by 1194): the control sits 64px in from the right edge', () => {
    setViewport(834, 1194);
    metronomeValue.current = baseMetronome({ sessionActive: true });
    renderViewer();
    expect(anchor().style.right).toBe('64px');
    expect(anchor().style.bottom).toBe('16px');
    expect(screen.getByRole('button', { name: 'Play' }).className.split(/\s+/)).toContain('h-10');
  });

  it('landscape iPad (1192 by 774): a big screen, so 32px in from the right, 16px up (below an engraved footer), and the larger control', () => {
    setViewport(1192, 774);
    metronomeValue.current = baseMetronome({ sessionActive: true });
    renderViewer();
    expect(anchor().style.right).toBe('32px');
    expect(anchor().style.bottom).toBe('16px');
    expect(screen.getByRole('button', { name: 'Play' }).className.split(/\s+/)).toContain('h-14');
  });

  it('a window under 1000px wide in landscape (844 by 390): the regular control, 16px in', () => {
    setViewport(844, 390);
    metronomeValue.current = baseMetronome({ sessionActive: true });
    renderViewer();
    expect(anchor().style.right).toBe('16px');
    expect(anchor().style.bottom).toBe('16px');
    expect(screen.getByRole('button', { name: 'Play' }).className.split(/\s+/)).toContain('h-10');
  });
});
