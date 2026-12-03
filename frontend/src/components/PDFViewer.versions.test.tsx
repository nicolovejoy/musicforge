// @vitest-environment happy-dom
//
// Chart import Phase 3: Versions is a ⋯ row of the PDF viewer, shown only when
// App hands `onShowVersions` (the open chart's song has two or more versions).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import type { PdfMetadata } from '@/types/app';
import type { MetronomeState } from './Metronome';
import copy from '@/content/songVersions.json';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' } }),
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
    isPlaying: false, currentBeat: 0, totalBeatsPlayed: 0, songBeatsPlayed: 0, songMeasure: 0,
    isCountingIn: false, countInBeatsRemaining: 0, currentCountInBeat: -1, countInBars: 0,
    bpm: 120, timeSignature: '4/4', beatsPerMeasure: 4, soundType: 'woodBlock', subdivisionFeel: 'straight',
    volume: 0.8, visualIntensity: 'moderate', beatLevels: ['accent', 'normal', 'normal', 'normal'],
    tempoStyle: null, catalogBpm: 120, catalogTimeSig: '4/4', hasUserOverride: false, tempoLoaded: true,
    sessionActive: false, setBpm: vi.fn(), adjustBpm: vi.fn(), setTimeSignature: vi.fn(), setSoundType: vi.fn(),
    setSubdivisionFeel: vi.fn(), setVolume: vi.fn(), setVisualIntensity: vi.fn(), setCountInBars: vi.fn(),
    cycleBeatLevel: vi.fn(), toggle: vi.fn(), start: vi.fn(), stop: vi.fn(), tap: vi.fn(), endSession: vi.fn(),
    resetToDefaults: vi.fn(), loadSongTempo: vi.fn(), songChanged: vi.fn(),
    syncFromRendition: vi.fn(), visualActive: false, startPreview: vi.fn(),
  };
}

vi.mock('./Metronome', async () => {
  const actual = await vi.importActual<typeof import('./Metronome')>('./Metronome');
  return { ...actual, useMetronome: () => baseMetronome(), MetronomeOverlay: () => null };
});

const WAVE: PdfMetadata = {
  songTitle: 'Wave',
  songID: 'wave-hosted',
  key: 'd',
  defaultKey: 'd',
  clef: 'treble',
  cached: true,
  generationTimeMs: 0,
};

function openMore() {
  fireEvent.click(screen.getByRole('button', { name: 'More options' }));
}

describe('PDFViewer Versions (chart import Phase 3)', () => {
  it('⋯ holds Versions when App hands onShowVersions', () => {
    render(<PDFViewer pdfUrl="blob:x" metadata={WAVE} onClose={vi.fn()} onShowVersions={vi.fn()} />);
    openMore();
    const row = screen.getByRole('button', { name: copy.menuRow });
    expect(row.textContent).toBe(copy.menuRow);
  });

  it('a tap calls onShowVersions once and closes the menu', () => {
    const onShowVersions = vi.fn();
    render(<PDFViewer pdfUrl="blob:x" metadata={WAVE} onClose={vi.fn()} onShowVersions={onShowVersions} />);
    openMore();
    fireEvent.click(screen.getByRole('button', { name: copy.menuRow }));
    expect(onShowVersions).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: copy.menuRow })).toBeNull();
    expect(screen.getByRole('button', { name: 'More options' }).getAttribute('aria-expanded')).toBe('false');
  });

  it('the transition is announced in a live region that is mounted first, and Close stays reachable', () => {
    const view = render(<PDFViewer pdfUrl="blob:x" metadata={WAVE} onClose={vi.fn()} />);
    const status = screen.getByTestId('viewer-transition-status');
    expect(status.getAttribute('role')).toBe('status');
    expect(status.textContent).toBe('');

    view.rerender(<PDFViewer pdfUrl="blob:x" metadata={WAVE} onClose={vi.fn()} isTransitioning transitionLabel={copy.opening} />);
    // The same node, so a screen reader hears the words arrive.
    expect(screen.getByTestId('viewer-transition-status')).toBe(status);
    expect(status.textContent).toBe(copy.opening);
    expect(status.closest('[inert]')).toBeNull();
    expect(status.closest('[aria-hidden="true"]')).toBeNull();
    const close = screen.getByRole('button', { name: 'Close' });
    expect(close.closest('[inert]')).toBeNull();

    view.rerender(<PDFViewer pdfUrl="blob:x" metadata={WAVE} onClose={vi.fn()} isTransitioning />);
    expect(status.textContent).toBe('Loading next song...');
  });

  it('⋯ holds no Versions without onShowVersions', () => {
    render(<PDFViewer pdfUrl="blob:x" metadata={WAVE} onClose={vi.fn()} />);
    openMore();
    expect(screen.queryByRole('button', { name: copy.menuRow })).toBeNull();
  });
});
