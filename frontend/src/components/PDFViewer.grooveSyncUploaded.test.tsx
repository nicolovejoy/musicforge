// @vitest-environment happy-dom
//
// #683: a Groove Sync leader broadcasts every chart, user-held ones included.
// The session names the chart by reference (`chartId` + `version` from the
// open chart's shelf entry, which App hands the viewer as props) and marks a
// Drive-held chart `userHeld`, so each follower opens their own copy or is
// told they do not hold it. This file used to pin the opposite (an uploaded
// PDF or a Drive-held LilyPond chart was never broadcast; Task 8 review, fix
// round 2, and bundle fix wave M5). Mirrors PDFViewer.loadTiming.test.tsx's
// Document mock (fires onLoadSuccess once, so numPages > 0 and the effect's
// gate is satisfied) and PDFViewer.fixedToolbar.test.tsx's context mocks,
// with GrooveSyncContext made mutable so isLeading/shareSong can be asserted
// on directly instead of only through the toolbar button.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import React from 'react';
import { render, cleanup, waitFor, act } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import type { PdfMetadata } from '@/types/app';
import type { MetronomeState } from './Metronome';
import type { SharedSong } from '@/services/grooveSyncService';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// #391: PDFViewer now renders FeedbackModal -> FeedbackWidget, which reads
// useAuth(); without this mock AuthContext drags firebase.ts in at import
// time and getAuth() throws (auth/invalid-api-key) before any test runs.
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: null }),
}));

// Fires onLoadSuccess once so numPages > 0 — the song-change broadcast
// effect's gate — without needing a real PDF (memory: PDFViewer.loadTiming's
// Document mock).
vi.mock('react-pdf', () => ({
  // Fires onLoadSuccess on a macrotask, not synchronously in the mount
  // effect: PDFViewer's own "reset state when pdfUrl changes" mount effect
  // (dep [pdfUrl]) sets numPages back to 0, and effects fire child-before-
  // parent within one commit — a synchronous call here would have this
  // child's setNumPages(1) land BEFORE that parent reset effect runs and
  // clobbers it back to 0, so numPages would never actually reach the UI.
  // The real pdf.js is genuinely async (network + parse), so this race
  // never happens outside a hand-rolled synchronous test mock.
  Document: ({ children, onLoadSuccess }: { children?: React.ReactNode; onLoadSuccess?: (info: { numPages: number }) => void }) => {
    const fired = React.useRef(false);
    React.useEffect(() => {
      if (!fired.current) {
        fired.current = true;
        setTimeout(() => onLoadSuccess?.({ numPages: 1 }), 0);
      }
    }, [onLoadSuccess]);
    return <div data-testid="pdf-doc">{children}</div>;
  },
  Page: () => <div data-testid="pdf-page" />,
  pdfjs: { GlobalWorkerOptions: {} },
}));

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ metronomeAutoStart: false }),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({ setlists: [], addItem: vi.fn(), updateItemNotes: vi.fn() }),
  useSetlist: () => ({ setlist: null, loading: false }),
}));

vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({ groups: [{ id: 'g1', name: 'Test Band' }] }),
}));

vi.mock('@/services/api', () => ({
  api: { setPersonalRenderParams: vi.fn(), updateSongMetadata: vi.fn() },
}));

// Mutable + a spy the tests read directly, rather than only inferring
// broadcast behavior from toolbar clicks.
const grooveSync = vi.hoisted(() => ({
  shareSong: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/contexts/GrooveSyncContext', () => ({
  useGrooveSync: () => ({
    isLeading: true,
    leadingGroupId: 'g1',
    leaderTakeoverName: null,
    shareSong: grooveSync.shareSong,
    stopSharing: vi.fn(),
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

const UPLOADED_METADATA: PdfMetadata = {
  songTitle: 'My Uploaded Chart',
  songID: 'drv:f1',
  key: 'c',
  defaultKey: 'c',
  clef: 'treble',
  cached: true,
  generationTimeMs: 0,
  uploaded: true,
};

const STANDARD_METADATA: PdfMetadata = {
  songTitle: 'Standard Chart',
  key: 'c',
  defaultKey: 'c',
  clef: 'treble',
  cached: true,
  generationTimeMs: 0,
  format: 'standard',
};

beforeEach(() => {
  grooveSync.shareSong.mockClear();
});

const DRIVE_LILYPOND_METADATA: PdfMetadata = {
  songTitle: 'Body and Soul', songID: 'drv:ly1', key: 'ef', defaultKey: 'ef', clef: 'treble',
  cached: true, generationTimeMs: 0, format: 'lilypond', uploaded: false, driveLilypond: true,
};

const lastShare = (): SharedSong =>
  grooveSync.shareSong.mock.calls[grooveSync.shareSong.mock.calls.length - 1]?.[1] as SharedSong;

describe('Groove Sync broadcasts every chart, with its reference (#683)', () => {
  it('a hosted chart: chartId and version from the props ride on the wire, no userHeld', async () => {
    render(<PDFViewer pdfUrl="blob:test" metadata={STANDARD_METADATA} chartId="neonscribe/standard-chart" chartVersion="sha-std" onClose={vi.fn()} />);
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalledTimes(1));
    expect(grooveSync.shareSong.mock.calls[0][0]).toBe('g1');
    expect(lastShare()).toMatchObject({ title: 'Standard Chart', source: 'standard', chartId: 'neonscribe/standard-chart', version: 'sha-std' });
    expect(lastShare()).not.toHaveProperty('userHeld');
  });

  it('a hosted chart with no id goes out as today: title only, no reference fields', async () => {
    render(<PDFViewer pdfUrl="blob:test" metadata={STANDARD_METADATA} onClose={vi.fn()} />);
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalledTimes(1));
    expect(lastShare()).toMatchObject({ title: 'Standard Chart', source: 'standard' });
    expect(lastShare()).not.toHaveProperty('chartId');
    expect(lastShare()).not.toHaveProperty('version');
    expect(lastShare()).not.toHaveProperty('userHeld');
  });

  it('an uploaded (#drv) PDF is broadcast as source "pdf", userHeld, with its chartId and version', async () => {
    render(<PDFViewer pdfUrl="blob:test" metadata={UPLOADED_METADATA} chartId="nico/my-uploaded-chart" chartVersion="sha-up" onClose={vi.fn()} />);
    // #1073: the chart is shared at once, and again with its page count once
    // the document reports it.
    await waitFor(() => expect(lastShare()).toMatchObject({
      title: 'My Uploaded Chart',
      source: 'pdf',
      userHeld: true,
      chartId: 'nico/my-uploaded-chart',
      version: 'sha-up',
      currentPage: 0,
      pageCount: 1,
    }));
  });

  it('an uploaded PDF that has never been in a bundle (no id) is still broadcast: title only, userHeld (ruling 2)', async () => {
    render(<PDFViewer pdfUrl="blob:test" metadata={UPLOADED_METADATA} onClose={vi.fn()} />);
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalledTimes(1));
    expect(lastShare()).toMatchObject({ title: 'My Uploaded Chart', source: 'pdf', userHeld: true });
    expect(lastShare()).not.toHaveProperty('chartId');
    expect(lastShare()).not.toHaveProperty('version');
  });

  it("an uploaded PDF with no id still sends the hash of its bytes, for a follower to match (chart import Phase 1, Decision 10)", async () => {
    render(<PDFViewer pdfUrl="blob:test" metadata={UPLOADED_METADATA} chartVersion="sha-up" onClose={vi.fn()} />);
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalledTimes(1));
    expect(lastShare()).not.toHaveProperty('chartId');
    expect(lastShare().version).toBe('sha-up');
    expect(lastShare().userHeld).toBe(true);
    expect(lastShare()).not.toHaveProperty('pages');
  });

  it('one song of a PDF with many songs sends its page range with the hash', async () => {
    render(<PDFViewer pdfUrl="blob:test" metadata={{ ...UPLOADED_METADATA, pageRange: { first: 7, last: 12 } }} chartVersion="sha-up" onClose={vi.fn()} />);
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalledTimes(1));
    expect(lastShare()).toMatchObject({ source: 'pdf', version: 'sha-up', userHeld: true, pages: '7-12' });
  });

  it('any other chart sends no version without an id', async () => {
    render(<PDFViewer pdfUrl="blob:test" metadata={DRIVE_LILYPOND_METADATA} chartVersion="sha-ly" onClose={vi.fn()} />);
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalledTimes(1));
    expect(lastShare()).not.toHaveProperty('chartId');
    expect(lastShare()).not.toHaveProperty('version');
    expect(lastShare().userHeld).toBe(true);
  });

  it('a Drive-held LilyPond chart is broadcast as source "standard", userHeld, with its chartId and version', async () => {
    render(<PDFViewer pdfUrl="blob:test" metadata={DRIVE_LILYPOND_METADATA} chartId="neonscribe/body-and-soul" chartVersion="sha-ly" onClose={vi.fn()} />);
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalledTimes(1));
    expect(lastShare()).toMatchObject({
      title: 'Body and Soul',
      source: 'standard',
      userHeld: true,
      chartId: 'neonscribe/body-and-soul',
      version: 'sha-ly',
    });
  });

  it('a Drive-won chart (render switch) is broadcast as its hosted twin: the twin\'s title, the chart id and the twin\'s sha as version, no userHeld (Task 2.10)', async () => {
    const won = { ...DRIVE_LILYPOND_METADATA, songTitle: 'Body and Soul (mine)' };
    render(<PDFViewer pdfUrl="blob:test" metadata={won} chartId="neonscribe/body-and-soul" chartVersion="sha-ly"
      hostedTwin={{ song_id: 'id-bas', title: 'Body and Soul', chart_sha256: 'sha-hosted' }} onClose={vi.fn()} />);
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalledTimes(1));
    expect(lastShare()).toMatchObject({ title: 'Body and Soul', source: 'standard', chartId: 'neonscribe/body-and-soul', version: 'sha-hosted' });
    expect(lastShare()).not.toHaveProperty('userHeld');
  });

  it('a chart id that arrives after the first broadcast (the shelf landed late) re-broadcasts with it', async () => {
    const { rerender } = render(<PDFViewer pdfUrl="blob:test" metadata={UPLOADED_METADATA} onClose={vi.fn()} />);
    await waitFor(() => expect(lastShare()).toMatchObject({ pageCount: 1 }));
    expect(lastShare()).not.toHaveProperty('chartId');
    const callsBefore = grooveSync.shareSong.mock.calls.length;
    rerender(<PDFViewer pdfUrl="blob:test" metadata={UPLOADED_METADATA} chartId="nico/my-uploaded-chart" chartVersion="sha-up" onClose={vi.fn()} />);
    await waitFor(() => expect(grooveSync.shareSong).toHaveBeenCalledTimes(callsBefore + 1));
    expect(lastShare()).toMatchObject({ source: 'pdf', userHeld: true, chartId: 'nico/my-uploaded-chart', version: 'sha-up' });
  });

  it('a re-render with the same reference does not re-broadcast', async () => {
    const { rerender, getByText } = render(<PDFViewer pdfUrl="blob:test" metadata={UPLOADED_METADATA} chartId="nico/x" chartVersion="v1" onClose={vi.fn()} />);
    await waitFor(() => getByText('(1 page)'));
    await waitFor(() => expect(lastShare()).toMatchObject({ pageCount: 1 }));
    const callsBefore = grooveSync.shareSong.mock.calls.length;
    rerender(<PDFViewer pdfUrl="blob:test" metadata={UPLOADED_METADATA} chartId="nico/x" chartVersion="v1" onClose={vi.fn()} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(grooveSync.shareSong).toHaveBeenCalledTimes(callsBefore);
  });
});

// #708 review held a chart's page sync back with its share; now every chart
// is shared, and its page rides in the share (#1073).
describe('Groove Sync shares the page of every chart it shares (#683)', () => {
  // First page, of the one page the Document mock reports.
  it('a standard chart shares its page', async () => {
    render(<PDFViewer pdfUrl="blob:test" metadata={STANDARD_METADATA} onClose={vi.fn()} />);
    await waitFor(() => expect(lastShare()).toMatchObject({ currentPage: 0, pageCount: 1 }));
  });

  it('an uploaded (#drv) PDF shares its page', async () => {
    render(<PDFViewer pdfUrl="blob:test" metadata={UPLOADED_METADATA} onClose={vi.fn()} />);
    await waitFor(() => expect(lastShare()).toMatchObject({ currentPage: 0, pageCount: 1 }));
  });

  it('a Drive-held LilyPond chart shares its page', async () => {
    render(<PDFViewer pdfUrl="blob:test" metadata={DRIVE_LILYPOND_METADATA} onClose={vi.fn()} />);
    await waitFor(() => expect(lastShare()).toMatchObject({ currentPage: 0, pageCount: 1 }));
  });
});
