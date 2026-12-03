// @vitest-environment happy-dom
//
// #753: Print in the PDF viewer goes straight to the print dialog. It draws
// the pages into the shared print surface, in the print frame (#775), and
// calls the frame's print() once; it never opens a new tab. Both call sites (toolbar, ⋯ menu) share the handler.
// Mock scaffold follows PDFViewer.feedback.test.tsx.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { PDFViewer } from './PDFViewer';
import type { PdfMetadata } from '@/types/app';
import type { MetronomeState } from './Metronome';
import { PRINT_SURFACE_BODY_CLASS } from './print/printSurfaceLogic';
import { frameSurface, printFrame, stubFramePrint } from '@/test/printFrame';

const renderPdfPages = vi.hoisted(() => vi.fn());
vi.mock('./print/renderPdfPages', () => ({ renderPdfPages }));

let printSpy: ReturnType<typeof vi.fn<(win: Window) => void>>;
let openSpy: ReturnType<typeof vi.fn<() => void>>;
let revokeSpy: ReturnType<typeof vi.fn<(url: string) => void>>;

beforeEach(() => {
  renderPdfPages.mockReset();
  renderPdfPages.mockResolvedValue([
    { url: 'blob:page-1', widthPt: 612, heightPt: 792 },
    { url: 'blob:page-2', widthPt: 612, heightPt: 792 },
  ]);
  // Chrome's print() blocks and fires afterprint before returning.
  printSpy = vi.fn<(win: Window) => void>(win => { win.dispatchEvent(new Event('afterprint')); });
  openSpy = vi.fn<() => void>();
  revokeSpy = vi.fn<(url: string) => void>();
  vi.stubGlobal('print', vi.fn()); // the top window must never print
  stubFramePrint(printSpy);
  vi.stubGlobal('open', openSpy);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(revokeSpy);
  vi.spyOn(HTMLImageElement.prototype, 'decode').mockResolvedValue(undefined);
});

const originalInnerWidth = window.innerWidth;
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.classList.remove(PRINT_SURFACE_BODY_CLASS);
  Object.defineProperty(window, 'innerWidth', { value: originalInnerWidth, configurable: true, writable: true });
  loadedDoc.doc = null;
});

// When set, the mocked <Document> reports it loaded (react-pdf's onLoadSuccess).
const loadedDoc = vi.hoisted(() => ({ doc: null as null | { numPages: number } }));
vi.mock('react-pdf', async () => {
  const { useEffect } = await vi.importActual<typeof import('react')>('react');
  function Document({ children, onLoadSuccess }: { children?: React.ReactNode; onLoadSuccess?: (doc: unknown) => void }) {
    useEffect(() => { if (loadedDoc.doc) onLoadSuccess?.(loadedDoc.doc); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, like a load
    return <div data-testid="pdf-doc">{children}</div>;
  }
  return {
  Document,
  Page: () => <div data-testid="pdf-page" />,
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
  songTitle: 'Test Song', songID: 'song-1', key: 'c', defaultKey: 'c', clef: 'treble',
  cached: true, generationTimeMs: 0, format: 'standard',
};

const PDF_URL = 'blob:https://app.example/drive-chart';

function renderViewer() {
  return render(<PDFViewer pdfUrl={PDF_URL} metadata={METADATA} onClose={vi.fn()} />);
}

/** The toolbar's Print button (in the pill by default at this width). */
function clickPrint() {
  fireEvent.click(screen.getByLabelText('Print'));
}

describe('PDFViewer Print (#753)', () => {
  it('draws the pages at 200 dpi, mounts the surface and prints once, never opening a tab', async () => {
    renderViewer();
    clickPrint();
    await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(1));
    expect(renderPdfPages).toHaveBeenCalledTimes(1);
    expect(renderPdfPages.mock.calls[0][0]).toEqual({ url: PDF_URL });
    expect(renderPdfPages.mock.calls[0][1]).toMatchObject({ dpi: 200 });
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('shows one image per page in the surface while printing, and keeps them past afterprint until the viewer closes', async () => {
    let imagesAtPrint: string[] = [];
    let classAtPrint = false;
    printSpy.mockImplementation(win => {
      const surface = frameSurface();
      imagesAtPrint = Array.from(surface?.querySelectorAll('img') ?? []).map(img => img.getAttribute('src') ?? '');
      classAtPrint = document.body.classList.contains(PRINT_SURFACE_BODY_CLASS);
      win.dispatchEvent(new Event('afterprint'));
    });
    const view = renderViewer();
    clickPrint();
    await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(1));
    expect(imagesAtPrint).toEqual(['blob:page-1', 'blob:page-2']);
    expect(classAtPrint).toBe(false); // the frame is its own document: the app is not hidden
    // #852: iPad Safari draws the images after afterprint; the frame stays.
    await waitFor(() => expect(screen.queryByText(/Preparing/)).toBeNull());
    expect(printFrame()).not.toBeNull();
    expect(revokeSpy).not.toHaveBeenCalled();
    view.unmount();
    expect(printFrame()).toBeNull();
    expect(document.body.classList.contains(PRINT_SURFACE_BODY_CLASS)).toBe(false);
    expect(revokeSpy.mock.calls.map(c => c[0]).sort()).toEqual(['blob:page-1', 'blob:page-2']);
  });

  it('the ⋯ menu row goes through the same handler', async () => {
    // Print folds into ⋯ by width alone: at 280px only Metronome fits the row.
    Object.defineProperty(window, 'innerWidth', { value: 280, configurable: true, writable: true });
    renderViewer();
    expect(screen.queryByLabelText('Print')).toBeNull();
    fireEvent.click(screen.getByLabelText('More options'));
    fireEvent.click(screen.getByLabelText('Print'));
    await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(1));
    expect(renderPdfPages).toHaveBeenCalledTimes(1);
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('disables Print and shows the progress while the pages are drawn', async () => {
    let finish!: (pages: unknown) => void;
    renderPdfPages.mockImplementation((_url: string, opts: { onProgress?: (d: number, t: number) => void }) => {
      opts.onProgress?.(0, 3);
      return new Promise(resolve => { finish = resolve; });
    });
    renderViewer();
    clickPrint();
    expect(await screen.findByText('Preparing 3 pages…')).toBeTruthy();
    expect((screen.getByLabelText('Print') as HTMLButtonElement).disabled).toBe(true);
    clickPrint();
    expect(renderPdfPages).toHaveBeenCalledTimes(1);
    finish([{ url: 'blob:page-1', widthPt: 612, heightPt: 792 }]);
    await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByText('Preparing 3 pages…')).toBeNull());
  });

  it("shows \"Couldn't prepare the print\" and leaves no surface when drawing fails", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    renderPdfPages.mockRejectedValue(new Error('network'));
    renderViewer();
    clickPrint();
    expect(await screen.findByText("Couldn't prepare the print")).toBeTruthy();
    expect(printSpy).not.toHaveBeenCalled();
    expect(openSpy).not.toHaveBeenCalled();
    expect(printFrame()).toBeNull();
    expect(document.body.classList.contains(PRINT_SURFACE_BODY_CLASS)).toBe(false);
  });

  it('an image that fails to decode tears the surface down, revokes the URLs and shows the error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(HTMLImageElement.prototype, 'decode').mockRejectedValue(new Error('decode'));
    renderViewer();
    clickPrint();
    expect(await screen.findByText("Couldn't prepare the print")).toBeTruthy();
    expect(printSpy).not.toHaveBeenCalled();
    await waitFor(() => expect(printFrame()).toBeNull());
    expect(document.body.classList.contains(PRINT_SURFACE_BODY_CLASS)).toBe(false);
    expect(revokeSpy.mock.calls.map(c => c[0]).sort()).toEqual(['blob:page-1', 'blob:page-2']);
  });
  it('a print() that throws shows the error and leaves no surface behind', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    printSpy.mockImplementation(() => { throw new Error('blocked'); });
    renderViewer();
    clickPrint();
    expect(await screen.findByText("Couldn't prepare the print")).toBeTruthy();
    await waitFor(() => expect(printFrame()).toBeNull());
    expect(document.body.classList.contains(PRINT_SURFACE_BODY_CLASS)).toBe(false);
    expect(revokeSpy.mock.calls.map(c => c[0]).sort()).toEqual(['blob:page-1', 'blob:page-2']);
  });

  it('closing the viewer mid-print tears the surface down', async () => {
    printSpy.mockImplementation(() => {}); // a print() that returns before afterprint
    const view = renderViewer();
    clickPrint();
    await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(1));
    expect(frameSurface()).not.toBeNull();
    view.unmount();
    expect(printFrame()).toBeNull();
    expect(document.body.classList.contains(PRINT_SURFACE_BODY_CLASS)).toBe(false);
    expect(revokeSpy.mock.calls.map(c => c[0]).sort()).toEqual(['blob:page-1', 'blob:page-2']);
  });
  it('a second Print while the last surface awaits afterprint frees the old images before drawing new ones', async () => {
    printSpy.mockImplementation(() => {}); // returns early (iOS): no afterprint
    const revokedAtSecondDraw: string[][] = [];
    renderViewer();
    clickPrint();
    await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(1));
    expect(frameSurface()).not.toBeNull();
    expect(revokeSpy).not.toHaveBeenCalled();

    renderPdfPages.mockImplementation(async () => {
      revokedAtSecondDraw.push(revokeSpy.mock.calls.map(c => c[0]));
      return [{ url: 'blob:page-3', widthPt: 612, heightPt: 792 }];
    });
    clickPrint();
    await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(2));
    expect(revokedAtSecondDraw).toEqual([['blob:page-1', 'blob:page-2']]);
    expect(document.querySelectorAll('iframe.print-frame')).toHaveLength(1);
    const srcs = Array.from(frameSurface()!.querySelectorAll('img')).map(i => i.getAttribute('src'));
    expect(srcs).toEqual(['blob:page-3']);
  });
  it("prints from the document react-pdf already loaded, not a re-fetch of a URL that may have expired", async () => {
    const doc = { numPages: 2 };
    loadedDoc.doc = doc;
    renderViewer();
    clickPrint();
    await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(1));
    expect(renderPdfPages.mock.calls[0][0]).toEqual({ doc });
  });

  it('closing the viewer while pages are drawn never adds the print surface', async () => {
    let finish!: (pages: unknown) => void;
    renderPdfPages.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const classAdds: string[] = [];
    const add = document.body.classList.add.bind(document.body.classList);
    vi.spyOn(document.body.classList, 'add').mockImplementation((...c: string[]) => { classAdds.push(...c); add(...c); });
    const view = renderViewer();
    clickPrint();
    await waitFor(() => expect(renderPdfPages).toHaveBeenCalledTimes(1));
    view.unmount();
    finish([{ url: 'blob:page-1', widthPt: 612, heightPt: 792 }]);
    await new Promise(r => setTimeout(r, 0));
    expect(classAdds).not.toContain(PRINT_SURFACE_BODY_CLASS);
    expect(printFrame()).toBeNull();
    expect(printSpy).not.toHaveBeenCalled();
    expect(revokeSpy.mock.calls.map(c => c[0])).toEqual(['blob:page-1']);
  });
});
