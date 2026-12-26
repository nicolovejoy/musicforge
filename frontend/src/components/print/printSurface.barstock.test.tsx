// @vitest-environment happy-dom
//
// #753: BarStock Print prints the songbook sheet the paged viewer draws,
// laid out for letter paper (#786). Since #856 the Print button lays the
// sheet out in a hidden host in the top document, draws each page to an
// image (rasterizeElements, stubbed here: happy-dom has no canvas; the
// drawing is e2e/barstock-raster.spec.ts's job) and prints the images from
// the print frame (#775), titled after the song for the browser's "Save as
// PDF" filename (#286). A browser-started print still mounts the HTML sheet
// in the top document.
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { parseChart } from '@/lib/chartParser';
import { formatKey } from '@/types/catalog';
import { buildPrintChart, type PrintChart } from '@/lib/printChartModel';
import { PRINT_RASTER_HOST_CLASS, useBarstockPrint } from './useBarstockPrint';
import { PRINT_COPY, PRINT_DPI, PRINT_SURFACE_BODY_CLASS, PRINT_SURFACE_PAGE_LANDSCAPE_CLASS } from './printSurfaceLogic';
import { browserPrintWatch } from './printWatch';
import type { RasterizeOptions } from './rasterizeSheet';
import { fireFrameAfterprint, frameSurface, printFrame, stubFramePrint } from '@/test/printFrame';
import { reportHandledError } from '@/services/errorCapture';

// The print watch reports through this; the late-adopt rows are read from it.
vi.mock('@/services/errorCapture', async importOriginal => ({
  ...(await importOriginal<typeof import('@/services/errorCapture')>()),
  reportHandledError: vi.fn(),
}));
const reports = () => vi.mocked(reportHandledError).mock.calls.map(c => c[0]);

// The drawing, stubbed: it records what it was handed and returns one image per sheet.
type Rasterize = (els: readonly HTMLElement[], opts: RasterizeOptions) => Promise<{ url: string; widthPt: number; heightPt: number }[]>;
const raster = vi.hoisted(() => ({ fn: null as unknown as Mock<Rasterize> }));
vi.mock('./rasterizeSheet', async importOriginal => ({
  ...(await importOriginal<typeof import('./rasterizeSheet')>()),
  rasterizeElements: (els: readonly HTMLElement[], opts: RasterizeOptions) => raster.fn(els, opts),
}));
/** What each drawing call saw: the sheets' classes, whether they sat in the hidden host, and the options. */
let drawn: { classes: string[]; inHost: boolean; hostWidth: string; opts: RasterizeOptions }[];
const drawSheets: Rasterize = async (els, opts) => {
  const host = els[0]?.closest<HTMLElement>(`.${PRINT_RASTER_HOST_CLASS}`);
  drawn.push({ classes: els.map(e => e.className), inHost: !!host?.isConnected, hostWidth: host?.style.width ?? '', opts });
  opts.onProgress?.(0, els.length);
  return els.map((_, i) => {
    opts.onProgress?.(i + 1, els.length);
    return { url: `blob:sheet-${drawn.length}-${i + 1}`, widthPt: 540, heightPt: 720 };
  });
};
const hostEl = () => document.querySelector<HTMLElement>(`.${PRINT_RASTER_HOST_CLASS}`);

const CHART = buildPrintChart(parseChart('Title: Test\nKey: C\n\n[Verse 1]\n| C | G7 |\nWhen I ^wake up ^alone\n'), {
  title: 'Test Song', composer: null, viewKey: 'C', defaultKey: 'C', tempoBpm: 120, timeSignature: '4/4', formatKey,
});

const OTHER_CHART = buildPrintChart(parseChart('Title: Other\nKey: F\n\n[A]\n| F | C7 |\nAnother ^song\n'), {
  title: 'Other Song', composer: null, viewKey: 'F', defaultKey: 'F', tempoBpm: 100, timeSignature: '4/4', formatKey,
});

let trigger: (() => void) | null = null;

function Harness({ chart = CHART, title = 'Test Song' }: { chart?: PrintChart; title?: string }) {
  const { handlePrint, surface, status, preparing } = useBarstockPrint({ chart, title });
  useEffect(() => { trigger = handlePrint; });
  return (
    <>
      {status && <div data-testid="status" data-kind={status.kind} data-preparing={String(preparing)}>{status.text}</div>}
      {surface}
    </>
  );
}

/** The images the frame prints. */
const frameImages = () => Array.from(frameSurface()?.querySelectorAll<HTMLImageElement>('.print-surface-page img') ?? []);

let print: ReturnType<typeof vi.fn<(win: Window) => void>>;
let topPrint: ReturnType<typeof vi.fn<() => void>>;
beforeEach(() => {
  vi.mocked(reportHandledError).mockClear();
  drawn = [];
  raster.fn = vi.fn(drawSheets);
  vi.spyOn(HTMLImageElement.prototype, 'decode').mockResolvedValue(undefined);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  print = vi.fn<(win: Window) => void>(); // returns at once, no afterprint (like iOS)
  topPrint = vi.fn<() => void>();
  vi.stubGlobal('print', topPrint);
  stubFramePrint(print);
});

const topSurface = () => document.querySelector('[data-testid="print-surface"]');

/** Stub `matchMedia`: `(pointer: coarse)` is true on a touch tablet, false on a PC; any other query is false. */
const stubPointer = (coarse: boolean) => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: coarse && query === '(pointer: coarse)',
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
};

const originalWidth = window.innerWidth;
const originalHeight = window.innerHeight;
const setWindow = (w: number, h: number) => {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true });
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true, writable: true });
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  setWindow(originalWidth, originalHeight);
  trigger = null;
  document.title = '';
});

describe('BarStock print surface (#753)', () => {
  it('lays the sheet out in a hidden host, draws its pages at 200 dpi, prints the images once, and removes the host', async () => {
    setWindow(820, 1180); // portrait
    let hostAtPrint: Element | null | undefined;
    print.mockImplementation(() => { hostAtPrint = hostEl(); });
    render(<Harness />);
    expect(printFrame()).toBeNull();

    act(() => { trigger!(); });
    // The sheet is laid out off-screen in the top document, not in a frame.
    expect(hostEl()).not.toBeNull();
    expect(hostEl()!.style.left).toBe('-10000px');
    expect(hostEl()!.getAttribute('aria-hidden')).toBe('true');
    expect(printFrame()).toBeNull();

    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    // The layout goes once drawn, before the print dialog.
    expect(hostAtPrint).toBeNull();
    expect(drawn).toHaveLength(1);
    expect(drawn[0].inHost).toBe(true);
    // Portrait: the area inside the 0.5in margin, 7.5in wide.
    expect(drawn[0].hostWidth).toBe('720px');
    expect(drawn[0].classes.length).toBeGreaterThan(0);
    for (const c of drawn[0].classes) expect(c).toContain('print-page');
    expect(drawn[0].opts.dpi).toBe(PRINT_DPI);

    // The frame prints one image per drawn sheet, and no HTML sheet.
    expect(frameImages().map(img => img.getAttribute('src'))).toEqual(drawn[0].classes.map((_, i) => `blob:sheet-1-${i + 1}`));
    expect(frameSurface()!.querySelector('.sb-sheet')).toBeNull();
    expect(frameSurface()!.innerHTML).not.toContain('landscape');
    expect(hostEl()).toBeNull();
    expect(topSurface()).toBeNull();
    expect(document.body.classList.contains(PRINT_SURFACE_BODY_CLASS)).toBe(false);
    expect(topPrint).not.toHaveBeenCalled();
    expect(screen.queryByTestId('status')).toBeNull();
    // Still up after print() returns: it ends on afterprint, never a timer.
    expect(frameSurface()).not.toBeNull();
  });

  it('a touch tablet in a landscape window lays out a landscape sheet and prints its images on landscape paper', async () => {
    setWindow(1440, 900);
    stubPointer(true);
    render(<Harness />);
    act(() => { trigger!(); });
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(drawn[0].hostWidth).toBe('960px');
    expect(frameSurface()!.innerHTML).toContain('size: letter landscape');
    const pages = frameSurface()!.querySelectorAll('.print-surface-page');
    expect(pages.length).toBeGreaterThan(0);
    for (const p of Array.from(pages)) expect(p.classList.contains(PRINT_SURFACE_PAGE_LANDSCAPE_CLASS)).toBe(true);
  });

  it('a PC (fine pointer) in a wide window lays out a portrait sheet and prints it on portrait paper', async () => {
    setWindow(1440, 900);
    stubPointer(false);
    render(<Harness />);
    act(() => { trigger!(); });
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(drawn[0].hostWidth).toBe('720px');
    expect(frameSurface()!.innerHTML).not.toContain('landscape');
    const pages = frameSurface()!.querySelectorAll('.print-surface-page');
    expect(pages.length).toBeGreaterThan(0);
    for (const p of Array.from(pages)) expect(p.classList.contains(PRINT_SURFACE_PAGE_LANDSCAPE_CLASS)).toBe(false);
  });

  it('shows "Preparing…" while the pages are drawn, ignores a second press, then clears', async () => {
    let finish: (() => void) | null = null;
    raster.fn = vi.fn((els: readonly HTMLElement[], opts: RasterizeOptions) => new Promise(resolve => {
      opts.onProgress?.(0, 2);
      finish = () => resolve(els.map((_, i) => ({ url: `blob:held-${i}`, widthPt: 540, heightPt: 720 })));
    }));
    render(<Harness />);
    act(() => { trigger!(); });
    expect(screen.getByTestId('status').textContent).toBe('Preparing the print…');
    expect(screen.getByTestId('status').dataset.preparing).toBe('true');
    await waitFor(() => expect(finish).not.toBeNull());
    expect(screen.getByTestId('status').textContent).toBe('Preparing 2 pages…');

    act(() => { trigger!(); });
    expect(raster.fn).toHaveBeenCalledTimes(1);

    await act(async () => { finish!(); });
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('status')).toBeNull();
    expect(raster.fn).toHaveBeenCalledTimes(1);
  });

  it('marks the print watch: the sheet count, then each page drawn', async () => {
    const mark = vi.spyOn(browserPrintWatch(), 'mark');
    render(<Harness />);
    act(() => { trigger!(); });
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    const marks = mark.mock.calls.map(([phase, extra]) => (extra ? `${phase} ${JSON.stringify(extra)}` : phase));
    const total = drawn[0].classes.length;
    expect(marks).toContain(`doc {"pages":${total}}`);
    for (let n = 1; n <= total; n++) expect(marks).toContain(`page {"n":${n}}`);
    expect(marks.indexOf(`page {"n":${total}}`)).toBeLessThan(marks.indexOf('decoded'));
    const called = mark.mock.calls.find(([phase]) => phase === 'print-called');
    expect(called?.[1]).toMatchObject({ pages: total, images: total, attached: true });
  });

  it('closing the viewer while the pages are drawn stops the drawing: no print, no toast, no host', async () => {
    let signal: AbortSignal | undefined;
    raster.fn = vi.fn((_els: readonly HTMLElement[], opts: RasterizeOptions) => new Promise((_resolve, reject) => {
      signal = opts.signal;
      opts.signal?.addEventListener('abort', () => reject(Object.assign(new Error('cancelled'), { name: 'AbortError' })));
    }));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { unmount } = render(<Harness />);
    act(() => { trigger!(); });
    await waitFor(() => expect(signal).toBeDefined());
    unmount();
    expect(signal!.aborted).toBe(true);
    await act(async () => {});
    expect(hostEl()).toBeNull();
    expect(printFrame()).toBeNull();
    expect(print).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  });

  // #856 review: the drawing in flight is the old song's. Like the PDF
  // viewer moving to another chart, it stops and never prints.
  it('another song in the same viewer while the pages are drawn stops the drawing: no print, no toast, no host', async () => {
    let signal: AbortSignal | undefined;
    let finish: (() => void) | null = null;
    raster.fn = vi.fn((els: readonly HTMLElement[], opts: RasterizeOptions) => new Promise(resolve => {
      signal = opts.signal;
      // A drawing that ignores the abort and finishes anyway still never prints.
      finish = () => resolve(els.map((_, i) => ({ url: `blob:old-${i}`, widthPt: 540, heightPt: 720 })));
    }));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { rerender } = render(<Harness />);
    act(() => { trigger!(); });
    await waitFor(() => expect(signal).toBeDefined());

    rerender(<Harness chart={OTHER_CHART} title="Other Song" />);
    expect(signal!.aborted).toBe(true);
    await act(async () => { finish!(); });
    expect(print).not.toHaveBeenCalled();
    expect(printFrame()).toBeNull();
    expect(hostEl()).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:old-0');
    expect(screen.queryByTestId('status')).toBeNull();
    expect(errors).not.toHaveBeenCalled();

    // The next Print draws and prints the new song.
    raster.fn = vi.fn(drawSheets);
    act(() => { trigger!(); });
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(print.mock.calls[0][0].document.title).toBe('Other Song');
  });

  // #862: a song change while the frame decodes the images (print() not yet
  // settled) aborted the job, which then left "Preparing…" up and both Print
  // controls disabled until the viewer remounted.
  it('another song while the frame decodes the images clears "Preparing…", and Print works again', async () => {
    let open!: () => void;
    const gate = new Promise<void>(resolve => { open = resolve; });
    vi.mocked(HTMLImageElement.prototype.decode).mockImplementation(() => gate);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { rerender } = render(<Harness />);
    act(() => { trigger!(); });
    await waitFor(() => expect(HTMLImageElement.prototype.decode).toHaveBeenCalled());
    expect(screen.getByTestId('status').dataset.preparing).toBe('true');

    rerender(<Harness chart={OTHER_CHART} title="Other Song" />);
    await act(async () => { open(); });
    await waitFor(() => expect(screen.queryByTestId('status')).toBeNull());
    expect(errors).not.toHaveBeenCalled();

    vi.mocked(HTMLImageElement.prototype.decode).mockResolvedValue(undefined);
    const before = raster.fn.mock.calls.length;
    act(() => { trigger!(); });
    await waitFor(() => expect(raster.fn.mock.calls.length).toBe(before + 1));
    await waitFor(() => expect(screen.queryByTestId('status')).toBeNull());
  });

  // #862: Cmd+P while the frame decodes the images takes the frame job over
  // (#777), so print() rejects with AbortError though this hook never
  // aborted its own job. A takeover, not a failure.
  it('beforeprint while the frame decodes the images takes over: "Preparing…" clears with no error toast', async () => {
    let open!: () => void;
    const gate = new Promise<void>(resolve => { open = resolve; });
    vi.mocked(HTMLImageElement.prototype.decode).mockImplementation(() => gate);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<Harness />);
    act(() => { trigger!(); });
    await waitFor(() => expect(HTMLImageElement.prototype.decode).toHaveBeenCalled());

    act(() => { window.dispatchEvent(new Event('beforeprint')); });
    await waitFor(() => expect(screen.queryByTestId('status')).toBeNull());
    expect(errors).not.toHaveBeenCalled();
    expect(printFrame()).toBeNull();
    expect(topSurface()!.querySelector('.print-page.sb-sheet')).not.toBeNull();
    // Let the decode resolve and every await after it run (a macrotask): a
    // live frame job prints by then; the one taken over never does.
    await act(async () => { open(); await gate; await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(print).not.toHaveBeenCalled();
    act(() => { window.dispatchEvent(new Event('afterprint')); });
    expect(topSurface()).toBeNull();
  });

  it('a failed drawing shows the print toast, logs, prints nothing, and removes the host', async () => {
    raster.fn = vi.fn(async () => { throw Object.assign(new Error('decode'), { name: 'RasterLoadError' }); });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<Harness />);
    act(() => { trigger!(); });
    await waitFor(() => expect(screen.getByTestId('status').dataset.kind).toBe('error'));
    expect(screen.getByTestId('status').textContent).toBe(PRINT_COPY.failed);
    expect(screen.getByTestId('status').dataset.preparing).toBe('false');
    expect(errors).toHaveBeenCalledWith('Print preparation failed', expect.objectContaining({ name: 'RasterLoadError' }));
    expect(print).not.toHaveBeenCalled();
    expect(printFrame()).toBeNull();
    expect(hostEl()).toBeNull();
    // The next press tries again.
    raster.fn = vi.fn(drawSheets);
    act(() => { trigger!(); });
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
  });

  // Review fix: a print the browser starts (Cmd+P, the browser menu) with no
  // surface up is carried by the same surface, mounted synchronously on
  // beforeprint so the browser's snapshot sees it.
  it('beforeprint with no surface mounts the sb-sheet layout synchronously, never calls print, afterprint releases it', () => {
    document.title = 'MusicForge';
    render(<Harness />);
    act(() => { window.dispatchEvent(new Event('beforeprint')); });
    const surface = document.querySelector('[data-testid="print-surface"]');
    expect(surface).not.toBeNull();
    expect(surface!.querySelector('.print-page.sb-sheet')).not.toBeNull();
    expect(document.body.classList.contains(PRINT_SURFACE_BODY_CLASS)).toBe(true);
    expect(document.title).toBe('Test Song');
    expect(print).not.toHaveBeenCalled();
    expect(topPrint).not.toHaveBeenCalled();
    expect(printFrame()).toBeNull();

    act(() => { window.dispatchEvent(new Event('afterprint')); });
    expect(document.querySelector('[data-testid="print-surface"]')).toBeNull();
    expect(document.body.classList.contains(PRINT_SURFACE_BODY_CLASS)).toBe(false);
    expect(document.title).toBe('MusicForge');
  });

  it('beforeprint is synchronous: the surface is in the DOM when dispatchEvent returns, before React gets another turn', () => {
    render(<Harness />);
    // No act() around the dispatch: a browser takes its snapshot right after
    // the beforeprint handlers return.
    window.dispatchEvent(new Event('beforeprint'));
    expect(document.querySelector('[data-testid="print-surface"] .print-page.sb-sheet')).not.toBeNull();
    expect(document.body.classList.contains(PRINT_SURFACE_BODY_CLASS)).toBe(true);
    act(() => { window.dispatchEvent(new Event('afterprint')); });
  });

  it('our own Print may fire beforeprint on the top window too: the frame surface is kept and nothing is adopted', async () => {
    print.mockImplementation(win => {
      win.dispatchEvent(new Event('beforeprint'));
      window.dispatchEvent(new Event('beforeprint'));
    });
    render(<Harness />);
    act(() => { trigger!(); });
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    const first = frameSurface();
    expect(first).not.toBeNull();
    await act(async () => {});
    expect(frameSurface()).toBe(first);
    expect(topSurface()).toBeNull();
    expect(document.body.classList.contains(PRINT_SURFACE_BODY_CLASS)).toBe(false);
  });

  // 2026-10-19: on iOS the frame's own print raises beforeprint on the top
  // window after print() has returned. Taking the job over there (#777)
  // removed the frame under the print sheet, which printed one blank page.
  // A printed frame keeps its frame; nothing mounts in the top document.
  it('beforeprint while a printed frame is still mounted keeps the frame and mounts nothing in the top document', async () => {
    render(<Harness />);
    act(() => { trigger!(); });
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(frameSurface()).not.toBeNull();

    act(() => { window.dispatchEvent(new Event('beforeprint')); });
    expect(printFrame()).not.toBeNull();
    expect(frameImages().length).toBeGreaterThan(0);
    expect(topSurface()).toBeNull();
    expect(document.body.classList.contains(PRINT_SURFACE_BODY_CLASS)).toBe(false);
    expect(print).toHaveBeenCalledTimes(1);
    expect(topPrint).not.toHaveBeenCalled();
  });

  it('beforeprint while the images are drawn takes over: the drawing stops and that job never prints', async () => {
    let signal: AbortSignal | undefined;
    let finish: (() => void) | null = null;
    raster.fn = vi.fn((els: readonly HTMLElement[], opts: RasterizeOptions) => new Promise(resolve => {
      signal = opts.signal;
      // A drawing that ignores the abort and finishes anyway still never prints.
      finish = () => resolve(els.map((_, i) => ({ url: `blob:late-${i}`, widthPt: 540, heightPt: 720 })));
    }));
    render(<Harness />);
    act(() => { trigger!(); });
    await waitFor(() => expect(signal).toBeDefined());

    act(() => { window.dispatchEvent(new Event('beforeprint')); });
    expect(signal!.aborted).toBe(true);
    expect(topSurface()!.querySelector('.print-page.sb-sheet')).not.toBeNull();
    expect(document.body.classList.contains(PRINT_SURFACE_BODY_CLASS)).toBe(true);
    await act(async () => { finish!(); });
    expect(print).not.toHaveBeenCalled();
    expect(topPrint).not.toHaveBeenCalled();
    expect(printFrame()).toBeNull();
    expect(hostEl()).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:late-0');
    expect(topSurface()).not.toBeNull();
    expect(screen.queryByTestId('status')).toBeNull();
    act(() => { window.dispatchEvent(new Event('afterprint')); });
    expect(topSurface()).toBeNull();
  });

  it('a browser print after the viewer unmounts mounts nothing', () => {
    const { unmount } = render(<Harness />);
    unmount();
    window.dispatchEvent(new Event('beforeprint'));
    expect(document.querySelector('[data-testid="print-surface"]')).toBeNull();
    expect(document.body.classList.contains(PRINT_SURFACE_BODY_CLASS)).toBe(false);
  });

  // #852: a printed frame is kept past its afterprint, so the title stays the
  // song's until the frame goes (the next Print, or the viewer closing).
  it('titles the document after the song while the surface is up, and restores it when the viewer closes', async () => {
    document.title = 'MusicForge';
    const { unmount } = render(<Harness />);
    act(() => { trigger!(); });
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(document.title).toBe('Test Song');
    expect(print.mock.calls[0][0].document.title).toBe('Test Song');

    act(() => { fireFrameAfterprint(); });
    expect(printFrame()).not.toBeNull();
    expect(document.title).toBe('Test Song');
    unmount();
    expect(printFrame()).toBeNull();
    expect(document.title).toBe('MusicForge');
  });

  // #856: iPad Safari fires the frame's afterprint while its print sheet is
  // still up, and WebKit raises a frame's print events on the top window too.
  // A top-window beforeprint after that afterprint took the kept frame over
  // (#854's rule) and removed the frame Safari was printing: one blank sheet.
  // The frame stays; the sheet also mounts in the top document, so a real
  // Cmd+P there still prints the chart (#777).
  it('beforeprint after the frame saw its afterprint keeps the frame and also mounts the sheet in the top document', async () => {
    // iOS: print() returns at once; the frame's beforeprint reaches the top window.
    print.mockImplementation(win => {
      window.dispatchEvent(new Event('beforeprint'));
      win.dispatchEvent(new Event('beforeprint'));
    });
    render(<Harness />);
    act(() => { trigger!(); });
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    const frame = printFrame();
    act(() => { fireFrameAfterprint(); });
    expect(printFrame()).toBe(frame);

    act(() => { window.dispatchEvent(new Event('beforeprint')); });
    expect(printFrame()).toBe(frame);
    expect(frameImages().length).toBeGreaterThan(0);
    expect(topSurface()!.querySelector('.print-page.sb-sheet')).not.toBeNull();
    expect(document.body.classList.contains(PRINT_SURFACE_BODY_CLASS)).toBe(true);

    act(() => { window.dispatchEvent(new Event('afterprint')); });
    expect(topSurface()).toBeNull();
    expect(document.body.classList.contains(PRINT_SURFACE_BODY_CLASS)).toBe(false);
    expect(printFrame()).toBe(frame);
    expect(frameImages().length).toBeGreaterThan(0);
    expect(print).toHaveBeenCalledTimes(1);
    expect(topPrint).not.toHaveBeenCalled();

    // A second Print in the same viewer prints the chart from a fresh frame.
    act(() => { trigger!(); });
    await waitFor(() => expect(print).toHaveBeenCalledTimes(2));
    expect(document.querySelectorAll('iframe.print-frame')).toHaveLength(1);
    expect(printFrame()).not.toBe(frame);
    expect(frameImages().length).toBeGreaterThan(0);
    expect(topSurface()).toBeNull();
  });

  it('a second Print while that top-document sheet is still up (no top afterprint) frees both and prints the chart', async () => {
    render(<Harness />);
    act(() => { trigger!(); });
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    act(() => { fireFrameAfterprint(); });
    act(() => { window.dispatchEvent(new Event('beforeprint')); });
    expect(topSurface()).not.toBeNull();

    act(() => { trigger!(); });
    expect(topSurface()).toBeNull();
    expect(document.body.classList.contains(PRINT_SURFACE_BODY_CLASS)).toBe(false);
    await waitFor(() => expect(print).toHaveBeenCalledTimes(2));
    expect(document.querySelectorAll('iframe.print-frame')).toHaveLength(1);
    expect(frameImages().length).toBeGreaterThan(0);
    expect(topPrint).not.toHaveBeenCalled();
  });
  // #856 smoke row: a takeover over the kept frame is reported once, late,
  // with its delay counted from the frame's afterprint.
  it('beforeprint over the kept frame sends one late "adopted +Xms after afterprint" row', async () => {
    render(<Harness />);
    act(() => { trigger!(); });
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    act(() => { fireFrameAfterprint(); });
    const before = reports().length;
    act(() => { window.dispatchEvent(new Event('beforeprint')); });
    const late = reports().slice(before);
    expect(late).toHaveLength(1);
    expect(late[0]).toMatch(/^Print: adopted after afterprint — .*afterprint \d+ms · adopted \+\d+ms after afterprint/);
  });

  // The old job's print ended with its viewer: a browser print in a
  // reopened viewer mounts fresh and is not reported against it.
  it('a browser print after the viewer closed and reopened is not reported as adopted after afterprint', async () => {
    const first = render(<Harness />);
    act(() => { trigger!(); });
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    act(() => { fireFrameAfterprint(); });
    first.unmount();

    render(<Harness />);
    act(() => { window.dispatchEvent(new Event('beforeprint')); });
    expect(topSurface()).not.toBeNull();
    expect(reports().filter(r => r.includes('adopted'))).toEqual([]);
  });
  // Both sheets set the title; when the kept frame and the document sheet
  // over it go in one commit, the title must come back to the app's.
  it('a document sheet over the kept frame, then the viewer closing, restores the title', async () => {
    document.title = 'MusicForge';
    const { unmount } = render(<Harness />);
    act(() => { trigger!(); });
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    act(() => { fireFrameAfterprint(); });
    act(() => { window.dispatchEvent(new Event('beforeprint')); });
    expect(topSurface()).not.toBeNull();
    expect(document.title).toBe('Test Song');
    unmount();
    expect(document.title).toBe('MusicForge');
  });

  // The newest-first order must not move the kept iframe: a re-inserted
  // iframe reloads and loses the document written into it.
  it('mounting the document sheet over the kept frame never re-inserts the iframe', async () => {
    render(<Harness />);
    act(() => { trigger!(); });
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    act(() => { fireFrameAfterprint(); });
    const frame = printFrame()!;
    const moved: Node[] = [];
    const observer = new MutationObserver(records => {
      for (const r of records) moved.push(...Array.from(r.removedNodes), ...Array.from(r.addedNodes));
    });
    observer.observe(document.body, { childList: true, subtree: true });
    act(() => { window.dispatchEvent(new Event('beforeprint')); });
    await act(async () => {});
    observer.disconnect();
    expect(topSurface()).not.toBeNull();
    expect(moved.length).toBeGreaterThan(0);
    expect(moved).not.toContain(frame);
    expect(printFrame()).toBe(frame);
  });

  it('a second Print over that pair, then the viewer closing, restores the title', async () => {
    document.title = 'MusicForge';
    const { unmount } = render(<Harness />);
    act(() => { trigger!(); });
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    act(() => { fireFrameAfterprint(); });
    act(() => { window.dispatchEvent(new Event('beforeprint')); });
    act(() => { trigger!(); });
    await waitFor(() => expect(print).toHaveBeenCalledTimes(2));
    expect(document.title).toBe('Test Song');
    unmount();
    expect(document.title).toBe('MusicForge');
  });
});
