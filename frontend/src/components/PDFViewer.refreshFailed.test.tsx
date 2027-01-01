// @vitest-environment happy-dom
//
// A stale blob: URL makes the viewer ask its parent for a fresh one
// (onRefresh). When the parent cannot bring one it raises a toast and the
// URL stays as it was, so nothing remounts the document. react-pdf is NOT
// mocked here: the line left on the page is its own default error text, and
// this suite holds that the reader gets a Retry in its place.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import pdfViewerCopy from '@/content/pdfViewer.json';
import type { PdfMetadata } from '@/types/app';
import type { MetronomeState } from './Metronome';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ metronomeAutoStart: false }) }));
vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({ setlists: [], loading: false, addItem: vi.fn(), createSetlist: vi.fn(), updateItemNotes: vi.fn() }),
  useSetlist: () => ({ setlist: null, loading: false }),
}));
vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [] }) }));
vi.mock('@/services/api', () => ({ api: { setPersonalRenderParams: vi.fn(), updateSongMetadata: vi.fn() } }));
vi.mock('@/contexts/GrooveSyncContext', () => ({
  useGrooveSync: () => ({
    isLeading: false, leadingGroupId: null, leaderTakeoverName: null, shareSong: vi.fn(),
    stopSharing: vi.fn(), syncPage: vi.fn(), dismissTakeoverToast: vi.fn(), getSessionForGroup: vi.fn(() => null),
  }),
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

const metadata: PdfMetadata = {
  songTitle: 'Song', key: 'c', defaultKey: 'c', clef: 'treble', cached: true, generationTimeMs: 0, format: 'standard',
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('a refresh that brings no fresh URL', () => {
  it('leaves a Retry, not the bare react-pdf line', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    // As useSongViewer.handleRefresh does when the re-read fails: it reports
    // (the toast) and resolves false, and the URL is not replaced.
    const onRefresh = vi.fn(async () => false);
    render(<PDFViewer pdfUrl="blob:stale" metadata={metadata} onClose={vi.fn()} onRefresh={onRefresh} />);

    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1), { timeout: 10_000 });
    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(screen.queryByText('Failed to load PDF file.')).toBeNull();
    expect(screen.getByText(pdfViewerCopy.refreshFailed)).toBeTruthy();

    // Retry asks the parent again; remounting the dead blob: URL could not
    // work. A second failure leaves the same screen, Retry live again.
    fireEvent.click(retry);
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(2));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Retry' }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByText(pdfViewerCopy.refreshFailed)).toBeTruthy();
    expect(screen.queryByText('Failed to load PDF file.')).toBeNull();
  }, 20_000);
});
