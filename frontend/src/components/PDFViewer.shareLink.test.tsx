// @vitest-environment happy-dom
//
// Share link in the PDF viewer's ⋯ menu: a hosted LilyPond chart has an
// address a band mate can open; an uploaded PDF and a Drive-held LilyPond chart
// do not, unless the Drive chart won over a hosted twin (then the link names
// the twin). Harness from PDFViewer.driveLilypond.test.tsx.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import type { PdfMetadata } from '@/types/app';
import type { Instrument } from '@/types/catalog';
import type { MetronomeState } from './Metronome';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('react-pdf', () => ({
  Document: ({ children }: { children?: React.ReactNode }) => <div data-testid="pdf-doc">{children}</div>,
  Page: () => <div data-testid="pdf-page" />,
  pdfjs: { GlobalWorkerOptions: {} },
}));
vi.mock('@/contexts/UserProfileContext', () => ({ useUserProfile: () => ({ metronomeAutoStart: false }) }));
vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({ setlists: [], loading: false, addItem: vi.fn(), createSetlist: vi.fn() }),
  useSetlist: () => ({ setlist: null, loading: false }),
}));
vi.mock('@/contexts/GroupsContext', () => ({ useGroups: () => ({ groups: [] }) }));
vi.mock('@/services/api', () => ({
  api: { setPersonalRenderParams: vi.fn(), updateSongMetadata: vi.fn() },
}));
vi.mock('@/contexts/GrooveSyncContext', () => ({
  useGrooveSync: () => ({
    isLeading: false, leadingGroupId: null, leaderTakeoverName: null,
    shareSong: vi.fn(), stopSharing: vi.fn(), syncPage: vi.fn(),
    dismissTakeoverToast: vi.fn(), getSessionForGroup: vi.fn(() => null),
  }),
}));

function baseMetronome(): MetronomeState {
  return {
    isPlaying: false, currentBeat: 0, totalBeatsPlayed: 0, songBeatsPlayed: 0, songMeasure: 0,
    isCountingIn: false, countInBeatsRemaining: 0, currentCountInBeat: -1, countInBars: 0,
    bpm: 120, timeSignature: '4/4', beatsPerMeasure: 4, soundType: 'woodBlock', subdivisionFeel: 'straight',
    volume: 0.8, visualIntensity: 'moderate', beatLevels: ['accent', 'normal', 'normal', 'normal'],
    tempoStyle: null, catalogBpm: 120, catalogTimeSig: '4/4', hasUserOverride: false, tempoLoaded: true,
    sessionActive: false, setBpm: vi.fn(), adjustBpm: vi.fn(), setTimeSignature: vi.fn(), setSoundType: vi.fn(),
    setSubdivisionFeel: vi.fn(), setVolume: vi.fn(), setVisualIntensity: vi.fn(), setCountInBars: vi.fn(),
    cycleBeatLevel: vi.fn(), toggle: vi.fn(), start: vi.fn(), stop: vi.fn(), tap: vi.fn(), endSession: vi.fn(),
    resetToDefaults: vi.fn(), loadSongTempo: vi.fn(), songChanged: vi.fn(), syncFromRendition: vi.fn(),
    visualActive: false, startPreview: vi.fn(),
  };
}
vi.mock('./Metronome', async () => {
  const actual = await vi.importActual<typeof import('./Metronome')>('./Metronome');
  return { ...actual, useMetronome: () => baseMetronome(), MetronomeOverlay: () => null };
});

const piano: Instrument = { id: 'piano', label: 'Piano', transposition: 'C', clef: 'treble' };

const HOSTED: PdfMetadata = {
  songTitle: 'Body and Soul', key: 'ef', defaultKey: 'ef', clef: 'treble', cached: true, generationTimeMs: 0, format: 'standard',
};
const DRIVE_LILYPOND: PdfMetadata = {
  songTitle: 'Body and Soul', songID: 'drv:ly1', key: 'ef', defaultKey: 'ef', clef: 'treble',
  cached: true, generationTimeMs: 0, format: 'lilypond', uploaded: false, driveLilypond: true,
};
const UPLOADED: PdfMetadata = {
  songTitle: 'My Uploaded Chart', songID: 'drv:f1', key: 'c', defaultKey: 'c', clef: 'treble',
  cached: true, generationTimeMs: 0, uploaded: true,
};

function renderViewer(metadata: PdfMetadata, extra: Partial<React.ComponentProps<typeof PDFViewer>> = {}) {
  const view = render(
    <PDFViewer pdfUrl="blob:test" metadata={metadata} onClose={vi.fn()} instrument={piano} onUpdateRendition={vi.fn().mockResolvedValue(undefined)} {...extra} />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'More options' }));
  return view;
}
const row = () => screen.queryByRole('button', { name: 'Share link' });

describe('PDFViewer Share link', () => {
  it('a hosted LilyPond chart has the row in ⋯', () => {
    renderViewer(HOSTED);
    expect(row()).not.toBeNull();
  });

  it('an uploaded PDF has no row: it lives only in its holder\'s Drive', () => {
    renderViewer(UPLOADED);
    expect(row()).toBeNull();
  });

  it('a Drive-held LilyPond chart has no row', () => {
    renderViewer(DRIVE_LILYPOND);
    expect(row()).toBeNull();
  });

  it('a Drive row that won over its hosted twin has the row, and the link names the twin', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, share: undefined, clipboard: { writeText } });
    renderViewer(DRIVE_LILYPOND, { hostedTwin: { song_id: 'neonscribe/bas', title: 'Body And Soul (Hosted)', chart_sha256: 'x' } });
    fireEvent.click(row()!);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/song/body-and-soul-hosted?key=ef`));
  });

  it('tapping it copies the address with the key on view, then says "Link copied"', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, share: undefined, clipboard: { writeText } });
    renderViewer(HOSTED, { rendition: { title: 'Body and Soul', concertKey: 'f', octaveOffset: 0 } });
    fireEvent.click(row()!);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/song/body-and-soul?key=f`));
    await waitFor(() => expect(screen.getByTestId('share-link-notice').textContent).toBe('Link copied'));
  });

  it('a refused clipboard shows the address to copy by hand', async () => {
    vi.stubGlobal('navigator', { ...navigator, share: undefined, clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
    renderViewer(HOSTED);
    fireEvent.click(row()!);
    const field = await screen.findByLabelText('Song link') as HTMLInputElement;
    expect(field.value).toBe(`${window.location.origin}/song/body-and-soul?key=ef`);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByTestId('share-link-manual')).toBeNull();
  });

  it('the share sheet, when the platform has one, gets the title and the address', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn();
    vi.stubGlobal('navigator', { ...navigator, share, clipboard: { writeText } });
    renderViewer(HOSTED);
    fireEvent.click(row()!);
    await waitFor(() => expect(share).toHaveBeenCalledWith({ title: 'Body and Soul', url: `${window.location.origin}/song/body-and-soul?key=ef` }));
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.queryByTestId('share-link-notice')).toBeNull();
  });
});
