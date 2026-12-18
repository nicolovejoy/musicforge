// @vitest-environment happy-dom
//
// #391: "Send feedback" in the PDF viewer's ⋯ menu, hidden while following a
// Groove Sync session (ruling 4). Mock scaffold follows
// PDFViewer.addToSetlist.test.tsx.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import type { PdfMetadata } from '@/types/app';
import type { MetronomeState } from './Metronome';
import { withFullscreenEnabled } from '@/test/fullscreenEnabled';

// The Fullscreen row shows only where document.fullscreenEnabled is true, and
// the test DOM does not define it. These tests find the open ⋯ menu by that
// row, or tell it is closed by the row's absence.
withFullscreenEnabled();

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

vi.mock('react-pdf', () => ({
  Document: ({ children }: { children?: React.ReactNode }) => <div data-testid="pdf-doc">{children}</div>,
  Page: () => <div data-testid="pdf-page" />,
  pdfjs: { GlobalWorkerOptions: {} },
}));

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ metronomeAutoStart: false }),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({
    setlists: [],
    loading: false,
    addItem: vi.fn(),
    createSetlist: vi.fn(),
    updateItemNotes: vi.fn(),
  }),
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

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: null }),
}));

function baseMetronome(): MetronomeState {
  return {
    isPlaying: false, currentBeat: 0, totalBeatsPlayed: 0, songBeatsPlayed: 0, songMeasure: 0,
    isCountingIn: false, countInBeatsRemaining: 0, currentCountInBeat: -1, countInBars: 0,
    bpm: 120, timeSignature: '4/4', beatsPerMeasure: 4, soundType: 'woodBlock',
    subdivisionFeel: 'straight', volume: 0.8, visualIntensity: 'moderate',
    beatLevels: ['accent', 'normal', 'normal', 'normal'], tempoStyle: null,
    catalogBpm: 120, catalogTimeSig: '4/4', hasUserOverride: false, tempoLoaded: true,
    sessionActive: false, setBpm: vi.fn(), adjustBpm: vi.fn(), setTimeSignature: vi.fn(),
    setSoundType: vi.fn(), setSubdivisionFeel: vi.fn(), setVolume: vi.fn(),
    setVisualIntensity: vi.fn(), setCountInBars: vi.fn(), cycleBeatLevel: vi.fn(),
    toggle: vi.fn(), start: vi.fn(), stop: vi.fn(), tap: vi.fn(), endSession: vi.fn(),
    resetToDefaults: vi.fn(), loadSongTempo: vi.fn(), songChanged: vi.fn(), syncFromRendition: vi.fn(), visualActive: false, startPreview: vi.fn(),
  };
}

vi.mock('./Metronome', async () => {
  const actual = await vi.importActual<typeof import('./Metronome')>('./Metronome');
  return { ...actual, useMetronome: () => baseMetronome(), MetronomeOverlay: () => null };
});

const METADATA: PdfMetadata = {
  songTitle: 'Test Song', songID: 'song-1', key: 'c', defaultKey: 'c', clef: 'treble',
  cached: true, generationTimeMs: 0, format: 'standard',
};

function renderViewer(isFollowing?: boolean) {
  return render(
    <PDFViewer pdfUrl="https://s3.example.com/chart.pdf" metadata={METADATA} onClose={vi.fn()} isFollowing={isFollowing} />,
  );
}

function openOverflowMenu() {
  fireEvent.click(screen.getByLabelText('More options'));
}

describe('PDFViewer "Send feedback" (#391)', () => {
  it('is present in the ⋯ menu when not following', () => {
    renderViewer(false);
    openOverflowMenu();
    expect(screen.getByLabelText('Send feedback')).toBeTruthy();
  });

  it('is present when isFollowing is undefined', () => {
    renderViewer(undefined);
    openOverflowMenu();
    expect(screen.getByLabelText('Send feedback')).toBeTruthy();
  });

  it('is absent from the ⋯ menu while following a Groove Sync session (ruling 4)', () => {
    renderViewer(true);
    openOverflowMenu();
    expect(screen.queryByLabelText('Send feedback')).toBeNull();
  });

  it('opens the feedback modal and closes the overflow menu', () => {
    renderViewer(false);
    openOverflowMenu();
    fireEvent.click(screen.getByLabelText('Send feedback'));
    expect(screen.getByRole('form', { name: 'Send feedback' })).toBeTruthy();
    expect(screen.queryByText('Fullscreen')).toBeNull(); // overflow menu closed
  });
});
