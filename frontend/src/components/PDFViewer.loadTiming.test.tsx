// @vitest-environment happy-dom
//
// Success-path chart timing (docs/archive.md, step 4). The
// browse path is the bulk of pdf_load_ok events and its whole wiring in this
// component is one line in onDocumentLoadSuccess — deletable with every other
// PDFViewer suite green, since their react-pdf mocks never fire
// onLoadSuccess. This one does, once, like the follower suite's mock.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import React from 'react';
import { render, waitFor, cleanup } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import type { PdfMetadata } from '@/types/app';
import type { MetronomeState } from './Metronome';
import { setTelemetrySink } from '@/services/telemetry';
import { beginPdfLoadTiming, resetPdfLoadTiming } from '@/utils/pdfLoadTiming';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setTelemetrySink(null);
  resetPdfLoadTiming();
});

// --- Mocks (same shape as PDFViewer.download.test.tsx, plus a Document that loads) ---

// #391: PDFViewer now renders FeedbackModal -> FeedbackWidget, which reads
// useAuth(); without this mock AuthContext drags firebase.ts in at import
// time and getAuth() throws (auth/invalid-api-key) before any test runs.
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: null }),
}));

vi.mock('react-pdf', () => ({
  Document: ({ children, onLoadSuccess }: { children?: React.ReactNode; onLoadSuccess?: (info: { numPages: number }) => void }) => {
    const fired = React.useRef(false);
    React.useEffect(() => {
      if (!fired.current) {
        fired.current = true;
        onLoadSuccess?.({ numPages: 1 });
      }
    });
    return <div data-testid="pdf-doc">{children}</div>;
  },
  Page: () => <div data-testid="pdf-page" />,
  pdfjs: { GlobalWorkerOptions: {} },
}));

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ metronomeAutoStart: false }),
}));

const setlistState = vi.hoisted(() => ({
  value: { setlist: null as unknown, loading: false },
  updateItemNotes: vi.fn(),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({
    setlists: [],
    addItem: vi.fn(),
    updateItemNotes: setlistState.updateItemNotes,
  }),
  useSetlist: () => setlistState.value,
}));

vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({ groups: [] }),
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
  key: 'c',
  defaultKey: 'c',
  clef: 'treble',
  cached: true,
  generationTimeMs: 0,
  format: 'standard',
};

// The browse path hands api.generatePDF's url straight to this prop.
const S3_URL = 'https://s3.example.com/chart.pdf';

type Call = [string, Record<string, string | number>];
let calls: Call[];

beforeEach(() => {
  calls = [];
  setTelemetrySink((event, params) => { calls.push([event, params]); });
});

describe('PDFViewer success-path timing', () => {
  it('reports the open once from onLoadSuccess when the URL was timed by generatePDF', async () => {
    beginPdfLoadTiming(S3_URL, {
      title: 'Test Song', source: 'tap', startedAt: Date.now() - 900, generatedAt: Date.now() - 100,
      cached: false, serverMs: 750,
    });

    const { getByTestId, rerender } = render(<PDFViewer pdfUrl={S3_URL} metadata={METADATA} onClose={vi.fn()} />);
    await waitFor(() => getByTestId('pdf-doc'));
    await waitFor(() => expect(calls.some(([e]) => e === 'pdf_load_ok')).toBe(true));

    // A re-render (same URL, same Document instance) must not report again.
    rerender(<PDFViewer pdfUrl={S3_URL} metadata={METADATA} onClose={vi.fn()} />);

    const ok = calls.filter(([e]) => e === 'pdf_load_ok');
    expect(ok).toHaveLength(1);
    expect(ok[0][1]).toMatchObject({ title: 'Test Song', source: 'tap', cached: 'false', server_ms: 750 });
    // Browse path: react-pdf fetched the URL itself, so there is no separate
    // download stage and render covers it.
    expect(ok[0][1].download_ms).toBeUndefined();
    expect(ok[0][1].render_ms).toBeTypeOf('number');
    expect(ok[0][1].ms).toBeTypeOf('number');
  });

  it('is silent for a URL nothing timed (offline-cache hit, share sheet re-open)', async () => {
    const { getByTestId } = render(<PDFViewer pdfUrl="blob:cache-hit" metadata={METADATA} onClose={vi.fn()} />);
    await waitFor(() => getByTestId('pdf-doc'));
    expect(calls.filter(([e]) => e === 'pdf_load_ok')).toEqual([]);
  });
});
