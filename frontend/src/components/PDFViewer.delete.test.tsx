// @vitest-environment happy-dom
//
// #718: an uploaded PDF or a Drive-held LilyPond chart can be moved to Drive
// Trash from the PDF viewer. Delete is a ⋯ row (the pill is full and a delete
// is rare), shown only when App hands the viewer `onDelete`; it confirms with
// the words App hands it.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import type { PdfMetadata } from '@/types/app';
import type { MetronomeState } from './Metronome';

// happy-dom ships no window.confirm, so spyOn needs something to wrap.
beforeEach(() => {
  vi.stubGlobal('confirm', () => true);
});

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

const UPLOADED: PdfMetadata = {
  songTitle: 'NMS roadmap',
  songID: 'drv:p9',
  key: 'c',
  defaultKey: 'c',
  clef: 'treble',
  cached: true,
  generationTimeMs: 0,
  uploaded: true,
};

function openMore() {
  fireEvent.click(screen.getByRole('button', { name: 'More options' }));
}

describe('PDFViewer Delete chart (#718)', () => {
  it('⋯ holds Delete chart when App hands onDelete', () => {
    render(<PDFViewer pdfUrl="blob:x" metadata={UPLOADED} onClose={vi.fn()} onDelete={vi.fn()} deleteConfirmText='Move "NMS roadmap" to Drive Trash?' />);
    openMore();
    expect(screen.getByRole('button', { name: 'Delete chart' })).toBeTruthy();
  });

  it('⋯ holds no Delete chart without onDelete', () => {
    render(<PDFViewer pdfUrl="blob:x" metadata={UPLOADED} onClose={vi.fn()} />);
    openMore();
    expect(screen.queryByRole('button', { name: 'Delete chart' })).toBeNull();
  });

  it('confirms with the text App handed it, calls onDelete and closes the menu', () => {
    const onDelete = vi.fn();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<PDFViewer pdfUrl="blob:x" metadata={UPLOADED} onClose={vi.fn()} onDelete={onDelete} deleteConfirmText='Move "NMS roadmap" to Drive Trash?' />);
    openMore();
    fireEvent.click(screen.getByRole('button', { name: 'Delete chart' }));
    expect(confirmSpy).toHaveBeenCalledWith('Move "NMS roadmap" to Drive Trash?');
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Delete chart' })).toBeNull();
  });

  it('a declined confirm calls nothing', () => {
    const onDelete = vi.fn();
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<PDFViewer pdfUrl="blob:x" metadata={UPLOADED} onClose={vi.fn()} onDelete={onDelete} deleteConfirmText='Move "NMS roadmap" to Drive Trash?' />);
    openMore();
    fireEvent.click(screen.getByRole('button', { name: 'Delete chart' }));
    expect(onDelete).not.toHaveBeenCalled();
  });
});

describe('PDFViewer Edit details (chart import Phase 1)', () => {
  it('"Edit details" calls onEditDetails once and closes the menu', () => {
    const onEditDetails = vi.fn();
    render(<PDFViewer pdfUrl="blob:x" metadata={UPLOADED} onClose={vi.fn()} onEditDetails={onEditDetails} />);
    openMore();
    fireEvent.click(screen.getByRole('button', { name: 'Edit details' }));
    expect(onEditDetails).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Edit details' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send feedback' })).toBeNull();
  });

  it('sits directly above Send feedback', () => {
    render(<PDFViewer pdfUrl="blob:x" metadata={UPLOADED} onClose={vi.fn()} onEditDetails={vi.fn()} />);
    openMore();
    const edit = screen.getByRole('button', { name: 'Edit details' });
    expect(edit.nextElementSibling).toBe(screen.getByRole('button', { name: 'Send feedback' }));
  });

  it('⋯ holds no Edit details without onEditDetails', () => {
    render(<PDFViewer pdfUrl="blob:x" metadata={UPLOADED} onClose={vi.fn()} />);
    openMore();
    expect(screen.queryByRole('button', { name: 'Edit details' })).toBeNull();
  });
});
