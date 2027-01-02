// @vitest-environment happy-dom
//
// A stale blob: URL makes the viewer ask its parent for a fresh one
// (onRefresh). When the parent cannot bring one it raises a toast and the
// URL stays as it was, so nothing remounts the document. react-pdf is NOT
// mocked here: the line left on the page is its own default error text, and
// this suite holds that the reader gets a Retry in its place.
import { describe, it, expect, vi, afterEach } from 'vitest';
import React, { useState } from 'react';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import pdfViewerCopy from '@/content/pdfViewer.json';
import type { PdfMetadata } from '@/types/app';
import type { MetronomeState } from './Metronome';

// react-pdf's own Document, watched: every `file` it was mounted with. A
// file in `held` gets a stand-in that stays mounted and never loads or
// fails: pdf.js cannot load a real file in this environment, and how soon it
// gives up depends on the machine.
const mounted = vi.hoisted(() => ({ files: [] as string[], held: new Set<string>() }));
vi.mock('react-pdf', async () => {
  const actual = await vi.importActual<typeof import('react-pdf')>('react-pdf');
  const Document = (props: React.ComponentProps<typeof actual.Document>) => {
    mounted.files.push(String(props.file));
    if (mounted.held.has(String(props.file))) return <div data-testid="held-document" data-file={String(props.file)} />;
    return <actual.Document {...props} />;
  };
  return { ...actual, Document };
});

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
  mounted.files.length = 0;
  mounted.held.clear();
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

  it('a Retry whose refresh succeeds clears the error screen and mounts the document at the fresh URL', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const FRESH = 'blob:fresh';
    mounted.held.add(FRESH);

    // As App does: the first refresh brings nothing; the second hands over a
    // fresh URL (PDF_REFRESHED) and resolves true.
    const onRefresh = vi.fn<() => Promise<boolean>>().mockResolvedValueOnce(false);
    function Harness() {
      const [url, setUrl] = useState('blob:stale');
      onRefresh.mockImplementation(async () => { setUrl(FRESH); return true; });
      return <PDFViewer pdfUrl={url} metadata={metadata} onClose={vi.fn()} onRefresh={onRefresh} />;
    }
    render(<Harness />);

    const retry = await screen.findByRole('button', { name: 'Retry' }, { timeout: 10_000 });
    expect(mounted.files).not.toContain(FRESH);
    fireEvent.click(retry);

    await waitFor(() => expect(mounted.files).toContain(FRESH));
    expect(onRefresh).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull());
    expect(screen.queryByText(pdfViewerCopy.refreshFailed)).toBeNull();
    expect(screen.queryByText('Failed to load PDF file.')).toBeNull();
    // The document is on screen, at the fresh URL.
    expect(screen.getByTestId('held-document').getAttribute('data-file')).toBe(FRESH);
  }, 20_000);
});
