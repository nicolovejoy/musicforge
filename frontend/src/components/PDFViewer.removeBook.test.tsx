// @vitest-environment happy-dom
//
// "Remove this PDF and its songs" in the PDF viewer's ⋯ menu: the row sits directly under "Edit songs in this PDF", on
// the same test (a song of a PDF with many songs, or a PDF of more than one page) when the parent hands `onRemoveBook`
// and its question; a click closes the menu, asks with that question and calls the prop only on OK. Mock scaffold
// follows PDFViewer.editSongs.test.tsx; the react-pdf mock reports a 10-page document.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import type { PdfMetadata } from '@/types/app';
import type { MetronomeState } from './Metronome';

const docPages = vi.hoisted(() => ({ n: 10 }));

const original = { w: window.innerWidth, h: window.innerHeight };
function setViewport(w: number, h: number) {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true });
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true, writable: true });
}

beforeEach(() => {
  setViewport(768, 1024);
  docPages.n = 10;
  vi.stubGlobal('print', vi.fn());
  vi.stubGlobal('open', vi.fn());
});

afterEach(() => {
  cleanup();
  setViewport(original.w, original.h);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

vi.mock('react-pdf', async () => {
  const { useEffect } = await vi.importActual<typeof import('react')>('react');
  function Document({ children, onLoadSuccess }: { children?: React.ReactNode; onLoadSuccess?: (doc: unknown) => void }) {
    useEffect(() => {
      const t = setTimeout(() => onLoadSuccess?.({ numPages: docPages.n }), 0);
      return () => clearTimeout(t);
    }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, like a load
    return <div data-testid="pdf-doc">{children}</div>;
  }
  return {
    Document,
    Page: ({ pageNumber }: { pageNumber: number }) => <div data-testid="pdf-page">{pageNumber}</div>,
    pdfjs: { GlobalWorkerOptions: {} },
  };
});

vi.mock('@/contexts/UserProfileContext', () => ({
  useUserProfile: () => ({ metronomeAutoStart: false }),
}));

vi.mock('@/contexts/SetlistContext', () => ({
  useSetlists: () => ({ setlists: [], loading: false, addItem: vi.fn(), createSetlist: vi.fn(), updateItemNotes: vi.fn() }),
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
    isLeading: false, leadingGroupId: null, leaderTakeoverName: null, shareSong: vi.fn(), stopSharing: vi.fn(),
    syncPage: vi.fn(), dismissTakeoverToast: vi.fn(), getSessionForGroup: vi.fn(() => null),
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

const WHOLE: PdfMetadata = {
  songTitle: 'Gig Book', songID: 'drv:f1', key: 'c', defaultKey: 'c', clef: 'treble',
  cached: true, generationTimeMs: 0, uploaded: true,
};

const QUESTION = 'Remove Gig Book and its 2 songs? The PDF moves to Drive Trash.';
const SONG: PdfMetadata = { ...WHOLE, songTitle: 'Wave', songID: 'drv:col1#p3-3.e2', pageRange: { first: 3, last: 3 } };
const ROW = 'Remove this PDF and its songs';

function renderViewer(props: {
  onEditSongs?: () => void; onRemoveBook?: () => void; removeBookConfirmText?: string; onDelete?: () => void; metadata?: PdfMetadata;
} = {}) {
  const { metadata = SONG, ...rest } = props;
  return render(<PDFViewer pdfUrl="blob:https://app.example/whole" metadata={metadata} onClose={vi.fn()} {...rest} />);
}

async function openMenu() {
  await waitFor(() => expect(screen.getByTestId('page-indicator')).toBeTruthy());
  fireEvent.click(screen.getByLabelText('More options'));
}

describe('PDFViewer: Remove this PDF and its songs', () => {
  it('sits directly under Edit songs; a click closes the menu, asks with the question and calls the prop on OK', async () => {
    const onRemoveBook = vi.fn();
    const confirmSpy = vi.fn(() => true);
    vi.stubGlobal('confirm', confirmSpy);
    renderViewer({ onEditSongs: vi.fn(), onRemoveBook, removeBookConfirmText: QUESTION, onDelete: vi.fn() });
    await openMenu();
    const row = screen.getByRole('button', { name: ROW });
    expect(screen.getByRole('button', { name: 'Edit songs in this PDF' }).nextElementSibling).toBe(row);
    // Delete chart (one song) stays its own row.
    expect(screen.getByRole('button', { name: 'Delete chart' })).not.toBe(row);
    fireEvent.click(row);
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(confirmSpy).toHaveBeenCalledWith(QUESTION);
    expect(onRemoveBook).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: ROW })).toBeNull();
  });

  it('does nothing when the question is declined', async () => {
    const onRemoveBook = vi.fn();
    vi.stubGlobal('confirm', vi.fn(() => false));
    renderViewer({ onRemoveBook, removeBookConfirmText: QUESTION });
    await openMenu();
    fireEvent.click(screen.getByRole('button', { name: ROW }));
    expect(onRemoveBook).not.toHaveBeenCalled();
  });

  it('is not in the menu when the prop is not given (a follower, no Drive, a chart that is no song of such a PDF)', async () => {
    renderViewer({ onEditSongs: vi.fn() });
    await openMenu();
    expect(screen.getByRole('button', { name: 'Edit songs in this PDF' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: ROW })).toBeNull();
  });

  it('follows the Edit songs test: off for a one-page document with no page range, on for a one-page song', async () => {
    docPages.n = 1;
    renderViewer({ onRemoveBook: vi.fn(), removeBookConfirmText: QUESTION, metadata: WHOLE });
    await openMenu();
    expect(screen.queryByRole('button', { name: ROW })).toBeNull();
    cleanup();
    docPages.n = 10;
    renderViewer({ onRemoveBook: vi.fn(), removeBookConfirmText: QUESTION });
    await openMenu();
    expect(screen.getByRole('button', { name: ROW })).toBeTruthy();
  });
});
