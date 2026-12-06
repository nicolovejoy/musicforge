// @vitest-environment happy-dom
//
// #708: an uploaded PDF (#drv) goes into a setlist from its viewer, like any
// other chart — the row names the file in the holder's Drive (`drv:<file id>`)
// and SetlistViewer opens it from there. It has no key: the 'c' on its
// metadata is the summary's placeholder (storage/catalogMergeLogic.ts), so the
// row is written with none. (Groove Sync share stays hidden for one:
// PDFViewer.grooveSyncUploaded.test.tsx.)
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import type { PdfMetadata } from '@/types/app';
import type { MetronomeState } from './Metronome';
import type { Setlist } from '@/types/setlist';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setlistsState.addItem.mockReset();
});

// #391: PDFViewer now renders FeedbackModal -> FeedbackWidget, which reads
// useAuth(); without this mock AuthContext drags firebase.ts in at import
// time and getAuth() throws (auth/invalid-api-key) before any test runs.
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' } }),
}));

const setlistsState = vi.hoisted(() => ({
  setlists: [] as Setlist[],
  addItem: vi.fn(),
}));

vi.mock('react-pdf', () => ({
  Document: ({ children }: { children?: React.ReactNode }) => <div data-testid="pdf-doc">{children}</div>,
  Page: () => <div data-testid="pdf-page" />,
  pdfjs: { GlobalWorkerOptions: {} },
}));

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ metronomeAutoStart: false }),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({ setlists: setlistsState.setlists, loading: false, addItem: setlistsState.addItem, createSetlist: vi.fn() }),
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

const FRIDAY_GIG: Setlist = {
  id: 'sl-1',
  name: 'Friday Gig',
  ownerId: 'u1',
  shares: [],
  createdAt: new Date(),
  updatedAt: new Date(),
  items: [],
};

function addFromViewer(viewer: React.ReactElement) {
  setlistsState.setlists = [FRIDAY_GIG];
  setlistsState.addItem.mockResolvedValue(undefined);
  render(viewer);
  fireEvent.click(screen.getByRole('button', { name: 'Add to Setlist' }));
  fireEvent.click(screen.getByText('Friday Gig'));
  expect(setlistsState.addItem).toHaveBeenCalledTimes(1);
  return setlistsState.addItem.mock.calls[0];
}

describe('Add to Setlist for an uploaded PDF (#708)', () => {
  it('control: a standard chart shows the Add to Setlist control', () => {
    render(<PDFViewer pdfUrl="blob:test" metadata={STANDARD_METADATA} onClose={vi.fn()} />);
    expect(screen.getByLabelText('Add to Setlist')).toBeTruthy();
  });

  it('an uploaded (#drv) chart shows the Add to Setlist control', () => {
    render(<PDFViewer pdfUrl="blob:test" metadata={UPLOADED_METADATA} onClose={vi.fn()} />);
    expect(screen.getByLabelText('Add to Setlist')).toBeTruthy();
  });

  it('the row names the file in the holder\'s Drive and stores no key (c is a placeholder)', () => {
    const call = addFromViewer(<PDFViewer pdfUrl="blob:test" metadata={UPLOADED_METADATA} onClose={vi.fn()} />);
    expect(call).toEqual(['sl-1', {
      songTitle: 'My Uploaded Chart',
      songID: 'drv:f1',
      rendition: { title: 'My Uploaded Chart', concertKey: '', octaveOffset: 0 },
    }]);
  });

  it('the row carries the chart id when the holding has one', () => {
    const call = addFromViewer(
      <PDFViewer pdfUrl="blob:test" metadata={UPLOADED_METADATA} chartId="nico/my-uploaded-chart" onClose={vi.fn()} />,
    );
    expect(call[1]).toMatchObject({ songID: 'drv:f1', chartId: 'nico/my-uploaded-chart' });
  });

  it('the row stores the file\'s hash App hands the viewer (chart import Phase 3, Part B)', () => {
    const call = addFromViewer(
      <PDFViewer pdfUrl="blob:test" metadata={UPLOADED_METADATA} pdfSha256="sha-f1" onClose={vi.fn()} />,
    );
    expect(call[1]).toMatchObject({ songID: 'drv:f1', pdfSha256: 'sha-f1' });
  });

  it('the row stores the PDF\'s own key App hands the viewer, while its rendition still stores none', () => {
    const call = addFromViewer(
      <PDFViewer pdfUrl="blob:test" metadata={UPLOADED_METADATA} pdfSha256="sha-f1" pdfKey="gm" onClose={vi.fn()} />,
    );
    expect(call[1]).toMatchObject({ songID: 'drv:f1', pdfKey: 'gm' });
    expect((call[1] as { rendition: { concertKey: string } }).rendition.concertKey).toBe('');
  });

  it('the row stores the page range App hands the viewer for a song of a PDF with many songs', () => {
    const call = addFromViewer(
      <PDFViewer pdfUrl="blob:test" metadata={UPLOADED_METADATA} pdfSha256="sha-f1" pdfPages="7-12" onClose={vi.fn()} />,
    );
    expect(call[1]).toMatchObject({ pdfSha256: 'sha-f1', pdfPages: '7-12' });
  });

  it('control: a score is handed no hash, and its row stores none', () => {
    const call = addFromViewer(<PDFViewer pdfUrl="blob:test" metadata={STANDARD_METADATA} onClose={vi.fn()} />);
    expect(call[1]).not.toHaveProperty('pdfSha256');
    expect(call[1]).not.toHaveProperty('pdfKey');
  });

  it('the placeholder key is dropped from the viewer\'s own rendition too, and its tempo is kept', () => {
    // App hands the viewer songViewer.viewer.rendition, whose concertKey came
    // from the same placeholder.
    const call = addFromViewer(
      <PDFViewer
        pdfUrl="blob:test"
        metadata={UPLOADED_METADATA}
        rendition={{ title: 'My Uploaded Chart', concertKey: 'c', octaveOffset: 0, tempoBpm: 132 }}
        onClose={vi.fn()}
      />,
    );
    expect(call[1].rendition).toEqual({ title: 'My Uploaded Chart', concertKey: '', octaveOffset: 0, tempoBpm: 132 });
  });

  it('control: a transposable chart still stores its key', () => {
    const call = addFromViewer(<PDFViewer pdfUrl="blob:test" metadata={STANDARD_METADATA} onClose={vi.fn()} />);
    expect(call[1].rendition).toEqual({ title: 'Standard Chart', concertKey: 'c', octaveOffset: 0 });
  });
});
