// @vitest-environment happy-dom
//
// The PDF viewer draws its toolbar through the shared ViewerToolbar (the pill
// BarStock already mounts): what a reader gains there is the setlist count
// beside the pill, Previous song and Next song as ⋯'s first rows, and one
// sr-only h1 with the chart's title. The Fullscreen row shows only where the
// browser has fullscreen. Mock scaffold follows PDFViewer.editSongs.test.tsx;
// the react-pdf mock reports a 10-page document.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import type { PdfMetadata, SetlistNavigation } from '@/types/app';
import type { MetronomeState } from './Metronome';
import { INSTRUMENTS } from '@/types/catalog';
import { setFullscreenEnabled } from '@/test/fullscreenEnabled';

const original = { w: window.innerWidth, h: window.innerHeight };
function setViewport(w: number, h: number) {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true });
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true, writable: true });
}

let restoreFullscreen: () => void = () => {};
beforeEach(() => {
  setViewport(1024, 768);
  restoreFullscreen = setFullscreenEnabled(true);
  vi.stubGlobal('print', vi.fn());
  vi.stubGlobal('open', vi.fn());
});

afterEach(() => {
  cleanup();
  restoreFullscreen();
  setViewport(original.w, original.h);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

vi.mock('react-pdf', async () => {
  const { useEffect } = await vi.importActual<typeof import('react')>('react');
  function Document({ children, onLoadSuccess }: { children?: React.ReactNode; onLoadSuccess?: (doc: unknown) => void }) {
    useEffect(() => {
      const t = setTimeout(() => onLoadSuccess?.({ numPages: 10 }), 0);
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
  return { ...actual, useMetronome: () => baseMetronome(), MetronomeOverlay: () => <div data-metronome-overlay /> };
});

const CATALOG: PdfMetadata = {
  songTitle: 'Autumn Leaves', songID: 'autumn-leaves', key: 'g', defaultKey: 'g', clef: 'treble',
  cached: true, generationTimeMs: 0, format: 'standard',
};

const UPLOADED: PdfMetadata = {
  songTitle: 'Gig Book', songID: 'drv:f1', key: 'c', defaultKey: 'c', clef: 'treble',
  cached: true, generationTimeMs: 0, uploaded: true,
};

const nav = (over: Partial<SetlistNavigation> = {}): SetlistNavigation => ({
  setlistId: 's1', itemId: 'i1', currentIndex: 2, totalSongs: 12, onPrevSong: vi.fn(), onNextSong: vi.fn(), ...over,
});

type Props = Partial<React.ComponentProps<typeof PDFViewer>>;
const renderViewer = (props: Props = {}) =>
  render(<PDFViewer pdfUrl="blob:https://app.example/chart" metadata={CATALOG} onClose={vi.fn()} {...props} />);

const openMenu = async () => {
  await waitFor(() => expect(screen.getByTestId('page-indicator')).toBeTruthy());
  fireEvent.click(screen.getByLabelText('More options'));
  return screen.getByLabelText('More options').closest('[data-overflow-menu]')!.lastElementChild as HTMLElement;
};
/** The open menu's rows, top to bottom, by accessible name. */
const rowNames = (menu: HTMLElement) =>
  within(menu).getAllByRole('button').map(b => b.getAttribute('aria-label') ?? b.textContent);

describe('PDFViewer on the shared toolbar: the setlist count', () => {
  it('in a setlist at a wide window: the count reads "3/12" beside the pill and "Song 3 of 12" is read', () => {
    renderViewer({ setlistNav: nav() });
    expect(screen.getByTestId('pdf-toolbar-count').textContent).toBe('3/12');
    expect(screen.getByText('Song 3 of 12')).toBeTruthy();
  });

  it('at 390 px: no count is drawn, the hidden line still reads', () => {
    setViewport(390, 844);
    renderViewer({ setlistNav: nav() });
    expect(screen.queryByTestId('pdf-toolbar-count')).toBeNull();
    expect(screen.getByText('Song 3 of 12').className).toContain('sr-only');
  });

  it('a setlist whose id is the empty string: the count and the two song rows show', async () => {
    renderViewer({ setlistNav: nav({ setlistId: '' }) });
    expect(screen.getByTestId('pdf-toolbar-count').textContent).toBe('3/12');
    expect(screen.getByText('Song 3 of 12')).toBeTruthy();
    const menu = await openMenu();
    expect(rowNames(menu).slice(0, 2)).toEqual(['Previous song', 'Next song']);
  });

  it('paging the catalog (no setlistId): no count, no hidden line and no song rows in ⋯', async () => {
    renderViewer({ setlistNav: { currentIndex: 411, totalSongs: 842, onPrevSong: vi.fn(), onNextSong: vi.fn() } });
    expect(screen.queryByTestId('pdf-toolbar-count')).toBeNull();
    expect(screen.queryByText('Song 412 of 842')).toBeNull();
    expect(screen.queryByText(/^Song \d+ of \d+$/)).toBeNull();
    const menu = await openMenu();
    expect(within(menu).queryByRole('button', { name: 'Previous song' })).toBeNull();
    expect(within(menu).queryByRole('button', { name: 'Next song' })).toBeNull();
  });

  it('with nothing paged: no count and no song rows in ⋯', async () => {
    renderViewer();
    expect(screen.queryByTestId('pdf-toolbar-count')).toBeNull();
    expect(screen.queryByText(/^Song \d+ of \d+$/)).toBeNull();
    const menu = await openMenu();
    expect(within(menu).queryByRole('button', { name: 'Previous song' })).toBeNull();
    expect(within(menu).queryByRole('button', { name: 'Next song' })).toBeNull();
  });
});

describe('PDFViewer on the shared toolbar: song rows in ⋯', () => {
  it('lists Previous song then Next song first', async () => {
    renderViewer({ setlistNav: nav() });
    const menu = await openMenu();
    expect(rowNames(menu).slice(0, 2)).toEqual(['Previous song', 'Next song']);
  });

  it.each([
    ['Previous song', 'onPrevSong'],
    ['Next song', 'onNextSong'],
  ] as const)('%s calls its handler and closes the menu', async (name, handler) => {
    const setlistNav = nav();
    renderViewer({ setlistNav });
    const menu = await openMenu();
    fireEvent.click(within(menu).getByRole('button', { name }));
    expect(setlistNav[handler]).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('More options').getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: 'Previous song' })).toBeNull();
  });
});

describe('PDFViewer on the shared toolbar: the heading', () => {
  it('has exactly one h1; it holds the title and is sr-only', () => {
    renderViewer();
    const headings = document.querySelectorAll('h1');
    expect(headings).toHaveLength(1);
    expect(headings[0].textContent).toBe('Autumn Leaves');
    expect(headings[0].classList.contains('sr-only')).toBe(true);
    expect(screen.getByRole('heading', { level: 1 })).toBe(headings[0]);
  });
});

describe('PDFViewer on the shared toolbar: Fullscreen', () => {
  it.each([
    ['false', false],
    ['undefined', undefined],
  ] as const)('with document.fullscreenEnabled %s, ⋯ has no Fullscreen row', async (_label, value) => {
    restoreFullscreen();
    restoreFullscreen = setFullscreenEnabled(value);
    renderViewer();
    const menu = await openMenu();
    // The menu is open: its other tail rows are there.
    expect(within(menu).getByRole('button', { name: 'Send feedback' })).toBeTruthy();
    expect(within(menu).queryByRole('button', { name: 'Fullscreen' })).toBeNull();
  });

  it('with document.fullscreenEnabled true, ⋯ has a Fullscreen row', async () => {
    renderViewer();
    const menu = await openMenu();
    expect(within(menu).getByRole('button', { name: 'Fullscreen' })).toBeTruthy();
  });
});

describe('PDFViewer on the shared toolbar: the tail rows', () => {
  it('for an uploaded PDF: Fullscreen, Share/Download, Edit details, Edit songs, Send feedback, then Delete chart', async () => {
    renderViewer({ metadata: UPLOADED, onEditDetails: vi.fn(), onEditSongs: vi.fn(), onDelete: vi.fn() });
    const menu = await openMenu();
    const names = rowNames(menu);
    const download = 'share' in navigator ? 'Share' : 'Download';
    const tail = ['Fullscreen', download, 'Edit details', 'Edit songs in this PDF', 'Send feedback', 'Delete chart'];
    expect(names.slice(-tail.length)).toEqual(tail);
  });
});

describe('PDFViewer on the shared toolbar: a folded Metronome', () => {
  it('at 200 px Metronome is a row of ⋯; pressing it closes ⋯ and opens the metronome overlay', async () => {
    setViewport(200, 844);
    renderViewer();
    const pill = screen.getByTestId('pdf-toolbar');
    expect(Array.from(pill.querySelectorAll('button')).some(b => b.getAttribute('aria-label') === 'Metronome' && !b.closest('[data-overflow-menu]'))).toBe(false);
    const menu = await openMenu();
    expect(document.querySelector('[data-metronome-overlay]')).toBeNull();
    fireEvent.click(within(menu).getByRole('button', { name: 'Metronome' }));
    expect(screen.getByLabelText('More options').getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: 'Send feedback' })).toBeNull();
    expect(document.querySelector('[data-metronome-overlay]')).not.toBeNull();
  });
});

describe('PDFViewer on the shared toolbar: "Chart Options"', () => {
  /** Every element the name reaches: by label, by title, or by a role that takes its name from its text. */
  const named = () => [
    ...screen.queryAllByLabelText('Chart Options'),
    ...screen.queryAllByTitle('Chart Options'),
    ...(['button', 'menuitem', 'link', 'heading', 'dialog'] as const)
      .flatMap(role => screen.queryAllByRole(role, { name: 'Chart Options', hidden: true })),
  ].filter((el, i, all) => all.indexOf(el) === i);

  it('with a key chip, exactly one element takes the name', () => {
    renderViewer({ instrument: INSTRUMENTS.find(i => i.id === 'trumpet')!, onUpdateRendition: vi.fn(async () => {}) });
    expect(named()).toHaveLength(1);
  });

  it('for an uploaded PDF, none does', () => {
    renderViewer({ metadata: UPLOADED, instrument: INSTRUMENTS.find(i => i.id === 'trumpet')!, onUpdateRendition: vi.fn(async () => {}) });
    expect(named()).toHaveLength(0);
  });
});
