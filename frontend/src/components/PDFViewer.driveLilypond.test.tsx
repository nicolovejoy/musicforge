// @vitest-environment happy-dom
//
// Bundle redesign Task 10: a Drive-held LilyPond chart (`driveLilypond`)
// renders through the backend route and is transposable, so — unlike an
// uploaded PDF — the viewer keeps the key chip (the "Chart Options" button)
// and Add to Setlist. Groove Sync share shows on both (#683: the session
// names the chart by reference and each follower opens their own copy; it
// was hidden until then, bundle fix wave M5). Harness from
// PDFViewer.addToSetlistUploaded.test.tsx.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import type { PdfMetadata } from '@/types/app';
import type { Instrument } from '@/types/catalog';
import type { MetronomeState } from './Metronome';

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

vi.mock('react-pdf', () => ({
  Document: ({ children }: { children?: React.ReactNode }) => <div data-testid="pdf-doc">{children}</div>,
  Page: () => <div data-testid="pdf-page" />,
  pdfjs: { GlobalWorkerOptions: {} },
}));

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ metronomeAutoStart: false }),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({ setlists: [], loading: false, addItem: vi.fn(), createSetlist: vi.fn() }),
  useSetlist: () => ({ setlist: null, loading: false }),
}));

vi.mock('@/contexts/GroupsContext', () => ({
  useGroups: () => ({ groups: [{ id: 'g1', name: 'Test Band' }] }),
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

const piano: Instrument = { id: 'piano', label: 'Piano', transposition: 'C', clef: 'treble' };

const DRIVE_LILYPOND_METADATA: PdfMetadata = {
  songTitle: 'Body and Soul',
  songID: 'drv:ly1',
  key: 'ef',
  defaultKey: 'ef',
  clef: 'treble',
  cached: true,
  generationTimeMs: 0,
  availableParams: [],
  format: 'lilypond',
  uploaded: false,
  driveLilypond: true,
};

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

function renderViewer(metadata: PdfMetadata) {
  return render(
    <PDFViewer pdfUrl="blob:test" metadata={metadata} onClose={vi.fn()} instrument={piano} onUpdateRendition={vi.fn().mockResolvedValue(undefined)} />,
  );
}

describe('PDFViewer with a Drive-held LilyPond chart', () => {
  it('shows the key chip (the Chart Options button) with the chart key', () => {
    renderViewer(DRIVE_LILYPOND_METADATA);
    const button = screen.getByRole('button', { name: 'Chart Options' });
    expect(button.textContent).toContain('E');
  });

  it('shows Add to Setlist and Groove Sync share (#683: followers open their own copy by reference)', () => {
    renderViewer(DRIVE_LILYPOND_METADATA);
    expect(screen.getByLabelText('Share with band')).toBeTruthy();
    expect(screen.getByLabelText('Add to Setlist')).toBeTruthy();
  });

  it('control: an uploaded PDF in the same harness has no key chip, and shows Add to Setlist (#708) and Groove Sync share (#683)', () => {
    renderViewer(UPLOADED_METADATA);
    expect(screen.queryByRole('button', { name: 'Chart Options' })).toBeNull();
    expect(screen.getByLabelText('Share with band')).toBeTruthy();
    expect(screen.getByLabelText('Add to Setlist')).toBeTruthy();
  });
});
