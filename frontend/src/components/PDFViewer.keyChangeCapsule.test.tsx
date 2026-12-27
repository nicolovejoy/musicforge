// @vitest-environment happy-dom
//
// The "Changing key to ..." capsule stays until the new drawing settles, and
// never leaves before its one-second floor. Mount scaffold copied from
// PDFViewer.tempoAndPreview.test.tsx: a mocked ChartOptionsModal exposes the
// onUpdateRendition prop the viewer hands it, which is where a key pick lands.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import type { PdfMetadata } from '@/types/app';
import type { ChartRendition } from '@/types/chartRendition';
import { INSTRUMENTS } from '@/types/catalog';
import type { MetronomeState } from './Metronome';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: null }),
}));

vi.mock('react-pdf', () => ({
  Document: ({ children }: { children?: React.ReactNode }) => <div data-testid="pdf-doc">{children}</div>,
  Page: () => <div data-testid="pdf-page" />,
  pdfjs: { GlobalWorkerOptions: {} },
}));

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ metronomeAutoStart: false, metronomePreview: undefined }),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({ setlists: [], addItem: vi.fn(), updateItemNotes: vi.fn() }),
  useSetlist: () => ({ setlist: null, loading: false }),
}));

vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({ groups: [] }),
}));

type UpdateRendition = (patch: Partial<ChartRendition>) => Promise<void>;
const chartOptionsProps = vi.hoisted(() => ({ current: null as { onUpdateRendition: (patch: Record<string, unknown>) => Promise<void> } | null }));
vi.mock('./ChartOptionsModal', () => ({
  ChartOptionsModal: (props: { onUpdateRendition: (patch: Record<string, unknown>) => Promise<void> }) => {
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

vi.mock('./Metronome', async () => {
  const actual = await vi.importActual<typeof import('./Metronome')>('./Metronome');
  const state = {
    isPlaying: false, currentBeat: 0, totalBeatsPlayed: 0, songBeatsPlayed: 0, songMeasure: 0,
    isCountingIn: false, countInBeatsRemaining: 0, currentCountInBeat: -1, countInBars: 0,
    bpm: 120, timeSignature: '4/4', beatsPerMeasure: 4, soundType: 'woodBlock',
    subdivisionFeel: 'straight', volume: 0.8, visualIntensity: 'moderate',
    beatLevels: ['accent', 'normal', 'normal', 'normal'], tempoStyle: null,
    catalogBpm: 120, catalogTimeSig: '4/4', hasUserOverride: false, tempoLoaded: true,
    sessionActive: false, visualActive: false,
    setBpm: vi.fn(), adjustBpm: vi.fn(), setTimeSignature: vi.fn(), setSoundType: vi.fn(),
    setSubdivisionFeel: vi.fn(), setVolume: vi.fn(), setVisualIntensity: vi.fn(),
    setCountInBars: vi.fn(), cycleBeatLevel: vi.fn(), toggle: vi.fn(), start: vi.fn(),
    stop: vi.fn(), tap: vi.fn(), endSession: vi.fn(), resetToDefaults: vi.fn(),
    loadSongTempo: vi.fn(), songChanged: vi.fn(), syncFromRendition: vi.fn(), startPreview: vi.fn(),
  } as unknown as MetronomeState;
  return { ...actual, useMetronome: () => state };
});

const METADATA: PdfMetadata = {
  songTitle: 'Test Song',
  key: 'c',
  defaultKey: 'c',
  clef: 'treble',
  cached: true,
  generationTimeMs: 0,
  format: 'standard',
  tempoBpm: 120,
  timeSignature: '4/4',
};

const RENDITION: ChartRendition = {
  title: 'Test Song',
  concertKey: 'c',
  octaveOffset: 0,
  tempoBpm: 120,
  timeSignature: '4/4',
};

// One deferred render per pick: the test settles it when it wants the new
// drawing "in".
function deferred() {
  let resolve!: () => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const FIRST_WORDS = 'Changing key to F';
const SECOND_WORDS = 'Changing key to G';

let renders: Array<ReturnType<typeof deferred>>;

let rerenderViewer: (metadata: PdfMetadata) => void;

function mountViewer() {
  const onUpdateRendition: UpdateRendition = vi.fn(() => {
    const d = deferred();
    renders.push(d);
    return d.promise;
  });
  const element = (metadata: PdfMetadata) => (
    <PDFViewer
      pdfUrl="blob:mock-pdf"
      metadata={metadata}
      rendition={RENDITION}
      instrument={INSTRUMENTS[0]}
      onUpdateRendition={onUpdateRendition}
      onClose={vi.fn()}
    />
  );
  const { rerender } = render(element(METADATA));
  rerenderViewer = (metadata) => rerender(element(metadata));
  fireEvent.click(screen.getByRole('button', { name: 'Chart Options' }));
}

// A key pick, as Chart Options sends it.
function pick(key: string) {
  let call!: Promise<void>;
  act(() => { call = chartOptionsProps.current!.onUpdateRendition({ concertKey: key }); });
  return call;
}

async function advance(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

async function settle(i: number) {
  await act(async () => { renders[i].resolve(); await Promise.resolve(); });
}

beforeEach(() => {
  vi.useFakeTimers();
  chartOptionsProps.current = null;
  renders = [];
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('PDFViewer key-change capsule', () => {
  it('stays through a slow render and goes when the drawing is in', async () => {
    mountViewer();
    await advance(0);
    const call = pick('f');
    expect(screen.getByText(FIRST_WORDS)).toBeTruthy();
    await advance(5000);
    expect(screen.getByText(FIRST_WORDS)).toBeTruthy();
    await settle(0);
    await call;
    await advance(0);
    expect(screen.queryByText(FIRST_WORDS)).toBeNull();
  });

  it('after a fast render holds its one-second floor, then goes', async () => {
    mountViewer();
    await advance(0);
    const call = pick('f');
    await settle(0);
    await call;
    await advance(500);
    expect(screen.getByText(FIRST_WORDS)).toBeTruthy();
    await advance(500);
    expect(screen.queryByText(FIRST_WORDS)).toBeNull();
  });

  it('goes when the render fails, and the failure still reaches the caller', async () => {
    mountViewer();
    await advance(0);
    const call = pick('f');
    const reached = expect(call).rejects.toThrow('render failed');
    await advance(3000);
    expect(screen.getByText(FIRST_WORDS)).toBeTruthy();
    await act(async () => { renders[0].reject(new Error('render failed')); await Promise.resolve(); });
    await reached;
    await advance(0);
    expect(screen.queryByText(FIRST_WORDS)).toBeNull();
  });

  it('a second pick keeps its capsule when the first render settles', async () => {
    mountViewer();
    await advance(0);
    const first = pick('f');
    const second = pick('g');
    expect(screen.getByText(SECOND_WORDS)).toBeTruthy();
    await settle(0);
    await first;
    await advance(2000);
    expect(screen.getByText(SECOND_WORDS)).toBeTruthy();
    await settle(1);
    await second;
    await advance(0);
    expect(screen.queryByText(SECOND_WORDS)).toBeNull();
  });

  it('moving to an uploaded PDF drops the old words at once, and the old render settling shows nothing', async () => {
    mountViewer();
    await advance(0);
    const call = pick('f');
    expect(screen.getByText(FIRST_WORDS)).toBeTruthy();
    rerenderViewer({ ...METADATA, songTitle: 'Uploaded Chart', uploaded: true });
    await advance(0);
    expect(screen.queryByText(FIRST_WORDS)).toBeNull();
    await settle(0);
    await call;
    await advance(3000);
    expect(screen.queryByTestId('key-change-capsule')).toBeNull();
  });

  it('moving to another song shows that song\'s own capsule, which the old render settling does not hide', async () => {
    mountViewer();
    await advance(0);
    const call = pick('f');
    rerenderViewer({ ...METADATA, songTitle: 'Other Song', key: 'd' });
    await advance(0);
    expect(screen.queryByText(FIRST_WORDS)).toBeNull();
    expect(screen.getByText('Concert D')).toBeTruthy();
    await settle(0);
    await call;
    await advance(1500);
    expect(screen.getByText('Concert D')).toBeTruthy();
    await advance(1000);
    expect(screen.queryByTestId('key-change-capsule')).toBeNull();
  });
});
