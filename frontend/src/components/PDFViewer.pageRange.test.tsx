// @vitest-environment happy-dom
//
// One song of a PDF with many songs: the viewer opens the whole PDF's bytes but
// shows, pages through, counts and prints only the song's own page range, as
// pages 1 to n. Download is not offered (it would hand over the whole PDF), and
// a range wholly past the PDF's end says so. Mock scaffold follows
// PDFViewer.print.test.tsx; the react-pdf mock reports a 10-page document.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import type { PdfMetadata } from '@/types/app';
import type { MetronomeState } from './Metronome';
import { stubFramePrint } from '@/test/printFrame';
import manySongsPdf from '@/content/manySongsPdf.json';

const renderPdfPages = vi.hoisted(() => vi.fn());
vi.mock('./print/renderPdfPages', () => ({ renderPdfPages }));

let printSpy: ReturnType<typeof vi.fn<(win: Window) => void>>;

const original = { w: window.innerWidth, h: window.innerHeight };
function setViewport(w: number, h: number) {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true });
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true, writable: true });
}

beforeEach(() => {
  // Portrait: one page on screen at a time.
  setViewport(768, 1024);
  renderPdfPages.mockReset();
  renderPdfPages.mockResolvedValue([
    { url: 'blob:page-1', widthPt: 612, heightPt: 792 },
    { url: 'blob:page-2', widthPt: 612, heightPt: 792 },
  ]);
  printSpy = vi.fn<(win: Window) => void>(win => { win.dispatchEvent(new Event('afterprint')); });
  vi.stubGlobal('print', vi.fn());
  stubFramePrint(printSpy);
  vi.stubGlobal('open', vi.fn());
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.spyOn(HTMLImageElement.prototype, 'decode').mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  setViewport(original.w, original.h);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// The mocked <Document> reports a 10-page PDF loaded; each <Page> shows the page number it was asked for.
vi.mock('react-pdf', async () => {
  const { useEffect } = await vi.importActual<typeof import('react')>('react');
  function Document({ children, onLoadSuccess }: { children?: React.ReactNode; onLoadSuccess?: (doc: unknown) => void }) {
    // After the viewer's own reset-on-URL effect, as a real load lands.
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
  songTitle: 'Second Song', songID: 'drv:col1#p3-4', key: 'c', defaultKey: 'c', clef: 'treble',
  cached: true, generationTimeMs: 0, uploaded: true, pageRange: { first: 3, last: 4 },
};

function renderViewer(metadata: PdfMetadata = METADATA) {
  return render(<PDFViewer pdfUrl="blob:https://app.example/collection" metadata={metadata} onClose={vi.fn()} />);
}

const shownPages = () => screen.getAllByTestId('pdf-page').map(p => p.textContent);

describe('PDFViewer: one song of a PDF with many songs', () => {
  it('opens on the song\'s first page, counts its pages only, and pages forward within it', async () => {
    renderViewer();
    await waitFor(() => expect(screen.getByTestId('page-indicator').textContent).toBe('(page 1 of 2)'));
    expect(shownPages()).toEqual(['3']);
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await waitFor(() => expect(screen.getByTestId('page-indicator').textContent).toBe('(page 2 of 2)'));
    expect(shownPages()).toEqual(['4']);
    // The song's last page: no page forward past it into the next song.
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(shownPages()).toEqual(['4']);
  });

  it('in landscape shows the song\'s two pages side by side, and nothing of the next song', async () => {
    setViewport(1024, 768);
    renderViewer();
    await waitFor(() => expect(screen.getByTestId('page-indicator').textContent).toBe('(page 1 of 2)'));
    expect(shownPages()).toEqual(['3', '4']);
  });

  it('does not offer Download or Share of the PDF', async () => {
    renderViewer();
    await waitFor(() => expect(screen.getByTestId('page-indicator')).toBeTruthy());
    fireEvent.click(screen.getByLabelText('More options'));
    expect(screen.queryByText(/^(Download|Share)$/)).toBeNull();
  });

  it('a plain PDF still offers Download', async () => {
    renderViewer({ ...METADATA, songID: 'drv:f1', pageRange: undefined });
    await waitFor(() => expect(screen.getByTestId('page-indicator')).toBeTruthy());
    fireEvent.click(screen.getByLabelText('More options'));
    expect(screen.getByText(/^(Download|Share)$/)).toBeTruthy();
  });

  it('Print draws the song\'s pages only', async () => {
    renderViewer();
    await waitFor(() => expect(screen.getByTestId('page-indicator')).toBeTruthy());
    fireEvent.click(screen.getByLabelText('Print'));
    await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(1));
    expect(renderPdfPages.mock.calls[0][1]).toMatchObject({ pageRange: { first: 3, last: 4 } });
  });

  it('a range wholly past the PDF\'s end says the pages are not in the PDF, and shows no page', async () => {
    renderViewer({ ...METADATA, songID: 'drv:col1#p11-12', pageRange: { first: 11, last: 12 } });
    expect(await screen.findByText(manySongsPdf.pagesMissing)).toBeTruthy();
    expect(manySongsPdf.pagesMissing).toBe("This song's pages are not in the PDF.");
    expect(screen.queryByTestId('pdf-page')).toBeNull();
    expect(screen.queryByTestId('page-indicator')).toBeNull();
  });

  it('with the pages missing, Print is disabled and Add to Setlist is not offered, in the pill or the menu', async () => {
    renderViewer({ ...METADATA, songID: 'drv:col1#p11-12', pageRange: { first: 11, last: 12 } });
    expect(await screen.findByText(manySongsPdf.pagesMissing)).toBeTruthy();
    fireEvent.click(screen.getByLabelText('More options'));
    const prints = screen.getAllByLabelText('Print') as HTMLButtonElement[];
    expect(prints.length).toBeGreaterThan(0);
    expect(prints.every((b) => b.disabled)).toBe(true);
    expect(screen.queryByLabelText('Add to Setlist')).toBeNull();
  });

  it('with the pages there, Print is enabled and Add to Setlist is offered', async () => {
    renderViewer();
    await waitFor(() => expect(screen.getByTestId('page-indicator')).toBeTruthy());
    fireEvent.click(screen.getByLabelText('More options'));
    expect((screen.getAllByLabelText('Print') as HTMLButtonElement[]).every((b) => !b.disabled)).toBe(true);
    expect(screen.getAllByLabelText('Add to Setlist').length).toBeGreaterThan(0);
  });

  it('a range that runs past the end shows the pages that exist', async () => {
    renderViewer({ ...METADATA, songID: 'drv:col1#p9-12', pageRange: { first: 9, last: 12 } });
    await waitFor(() => expect(screen.getByTestId('page-indicator').textContent).toBe('(page 1 of 2)'));
    expect(shownPages()).toEqual(['9']);
  });
});

// Issue 199: on a phone in landscape the chart box scrolls down a page taller
// than the screen, so a drag is a scroll or a page turn by whichever way it
// mostly travels, and a new song of the same PDF starts at its top.
describe('PDFViewer: a page taller than the screen', () => {
  // A phone in landscape. The docked-off view shows two pages here.
  beforeEach(() => setViewport(844, 390));

  function drag(content: HTMLElement, from: { x: number; y: number }, to: { x: number; y: number }) {
    fireEvent.touchStart(content, {
      touches: [{ clientX: from.x, clientY: from.y }], targetTouches: [{ clientX: from.x, clientY: from.y }],
    });
    fireEvent.touchMove(content, {
      touches: [{ clientX: to.x, clientY: to.y }], targetTouches: [{ clientX: to.x, clientY: to.y }],
    });
    fireEvent.touchEnd(content, { touches: [] });
  }

  it('a drag up the page that drifts sideways does not turn the page; a mostly sideways swipe does', async () => {
    renderViewer({ ...METADATA, pageRange: { first: 3, last: 8 } });
    await waitFor(() => expect(shownPages()).toEqual(['3', '4']));
    const content = screen.getByTestId('pdf-content');
    expect(content.className).toContain('overflow-y-auto');
    drag(content, { x: 400, y: 300 }, { x: 345, y: 50 });
    expect(shownPages()).toEqual(['3', '4']);
    drag(content, { x: 400, y: 300 }, { x: 150, y: 240 });
    expect(shownPages()).toEqual(['5', '6']);
    drag(content, { x: 150, y: 50 }, { x: 205, y: 300 });
    expect(shownPages()).toEqual(['5', '6']);
    drag(content, { x: 150, y: 240 }, { x: 400, y: 300 });
    expect(shownPages()).toEqual(['3', '4']);
  });

  it('a drag up the page that drifts sideways on the last page does not go to the next song', async () => {
    const onNextSong = vi.fn();
    const onPrevSong = vi.fn();
    render(
      <PDFViewer
        pdfUrl="blob:https://app.example/collection"
        metadata={{ ...METADATA, pageRange: { first: 3, last: 3 } }}
        onClose={vi.fn()}
        setlistNav={{ currentIndex: 1, totalSongs: 3, onPrevSong, onNextSong, setlistName: 'Set' } as never}
      />,
    );
    await waitFor(() => expect(shownPages()).toEqual(['3']));
    const content = screen.getByTestId('pdf-content');
    drag(content, { x: 400, y: 600 }, { x: 345, y: 350 });
    drag(content, { x: 345, y: 350 }, { x: 400, y: 600 });
    expect(onNextSong).not.toHaveBeenCalled();
    expect(onPrevSong).not.toHaveBeenCalled();
    drag(content, { x: 400, y: 600 }, { x: 150, y: 600 });
    expect(onNextSong).toHaveBeenCalledTimes(1);
  });

  it('the next song of the same PDF opens at the top of its page, not where the last one was scrolled to', async () => {
    const url = 'blob:https://app.example/collection';
    const view = render(<PDFViewer pdfUrl={url} metadata={{ ...METADATA, pageRange: { first: 3, last: 3 } }} onClose={vi.fn()} />);
    await waitFor(() => expect(shownPages()).toEqual(['3']));
    const content = screen.getByTestId('pdf-content');
    content.scrollTop = 156;
    expect(content.scrollTop).toBe(156);
    view.rerender(<PDFViewer pdfUrl={url} metadata={{ ...METADATA, songTitle: 'Third Song', songID: 'drv:col1#p5-5', pageRange: { first: 5, last: 5 } }} onClose={vi.fn()} />);
    await waitFor(() => expect(shownPages()).toEqual(['5']));
    expect(content.scrollTop).toBe(0);
  });
});

// PR 213 review: off a phone in landscape nothing scrolls, so the box keeps its
// centring and a diagonal flick turns the page as it always did.
describe('PDFViewer: a diagonal flick where the page does not scroll', () => {
  function flick(content: HTMLElement, from: { x: number; y: number }, to: { x: number; y: number }) {
    fireEvent.touchStart(content, {
      touches: [{ clientX: from.x, clientY: from.y }], targetTouches: [{ clientX: from.x, clientY: from.y }],
    });
    fireEvent.touchMove(content, {
      touches: [{ clientX: to.x, clientY: to.y }], targetTouches: [{ clientX: to.x, clientY: to.y }],
    });
    fireEvent.touchEnd(content, { touches: [] });
  }

  it('on an iPad Pro in portrait a flick 120 px left and 140 px up turns the page, and one up and to the right turns it back', async () => {
    setViewport(1024, 1366);
    renderViewer();
    await waitFor(() => expect(shownPages()).toEqual(['3']));
    const content = screen.getByTestId('pdf-content');
    expect(content.className).toBe('flex-1 overflow-hidden flex items-center justify-center');
    flick(content, { x: 600, y: 900 }, { x: 480, y: 760 });
    expect(shownPages()).toEqual(['4']);
    // Up and to the right: a steep flick down is the swipe that closes (#858).
    flick(content, { x: 480, y: 900 }, { x: 600, y: 760 });
    expect(shownPages()).toEqual(['3']);
  });

  it('on an iPad in landscape the same flick turns the pair', async () => {
    setViewport(1180, 820);
    renderViewer({ ...METADATA, pageRange: { first: 3, last: 8 } });
    await waitFor(() => expect(shownPages()).toEqual(['3', '4']));
    const content = screen.getByTestId('pdf-content');
    expect(content.className).toBe('flex-1 overflow-hidden flex items-center justify-center');
    flick(content, { x: 600, y: 500 }, { x: 480, y: 360 });
    expect(shownPages()).toEqual(['5', '6']);
  });
});
