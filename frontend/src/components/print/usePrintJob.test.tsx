// @vitest-environment happy-dom
//
// #862: the one print job runner both viewers' Print hooks share (busy
// guard, print watch, controller, status, print, the abort and failure
// paths). The surface is a stand-in here: its frame, decode and print() are
// usePrintSurface's and the hooks' own tests.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { PrintJob } from './usePrintSurface';
import type { PrintPageImage } from './renderPdfPages';
import { usePrintJob, type PrintDraw } from './usePrintJob';
import { PRINT_COPY, PRINT_ERROR_TOAST_MS } from './printSurfaceLogic';

const PAGES: PrintPageImage[] = [
  { url: 'blob:p1', widthPt: 612, heightPt: 792 },
  { url: 'blob:p2', widthPt: 612, heightPt: 792 },
];

function abortError(): Error {
  return Object.assign(new Error('cancelled'), { name: 'AbortError' });
}

/** A promise and the functions that settle it. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

let print: ReturnType<typeof vi.fn<(job: PrintJob) => Promise<void>>>;
let release: ReturnType<typeof vi.fn<() => void>>;
let errors: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  print = vi.fn<(job: PrintJob) => Promise<void>>(async () => {});
  release = vi.fn<() => void>();
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const setup = () => renderHook(() => usePrintJob({ print, release }));
const content = (pages: readonly PrintPageImage[]) => <div data-pages={pages.length} />;

describe('usePrintJob (#862)', () => {
  it('frees the last surface, draws with a signal, shows Preparing, prints the drawn pages, then clears', async () => {
    const drawing = deferred<PrintPageImage[]>();
    let progress: ((done: number, total: number) => void) | undefined;
    const draw = vi.fn<PrintDraw>((signal, onProgress) => {
      expect(signal.aborted).toBe(false);
      progress = onProgress;
      return drawing.promise;
    });
    const { result } = setup();

    act(() => { void result.current.run(draw, content); });
    expect(release).toHaveBeenCalledTimes(1);
    expect(release.mock.invocationCallOrder[0]).toBeLessThan(draw.mock.invocationCallOrder[0]);
    expect(result.current.status).toEqual({ kind: 'preparing', text: 'Preparing the print…' });
    expect(result.current.preparing).toBe(true);
    act(() => { progress!(0, 2); });
    expect(result.current.status?.text).toBe('Preparing 2 pages…');

    await act(async () => { drawing.resolve(PAGES); });
    expect(print).toHaveBeenCalledTimes(1);
    expect(print.mock.calls[0][0].objectUrls).toEqual(['blob:p1', 'blob:p2']);
    expect(print.mock.calls[0][0].content).toEqual(content(PAGES));
    expect(result.current.status).toBeNull();
    expect(result.current.preparing).toBe(false);
    expect(errors).not.toHaveBeenCalled();
  });

  it('ignores a run while one is in flight', async () => {
    const drawing = deferred<PrintPageImage[]>();
    const draw = vi.fn<PrintDraw>(() => drawing.promise);
    const { result } = setup();
    act(() => { void result.current.run(draw, content); });
    act(() => { void result.current.run(draw, content); });
    expect(draw).toHaveBeenCalledTimes(1);
    await act(async () => { drawing.resolve(PAGES); });
    expect(print).toHaveBeenCalledTimes(1);
  });

  it('a failed drawing shows the toast for PRINT_ERROR_TOAST_MS, logs it, and the next run tries again', async () => {
    vi.useFakeTimers();
    const { result } = setup();
    await act(async () => { await result.current.run(async () => { throw new Error('decode'); }, content); });
    expect(result.current.status).toEqual({ kind: 'error', text: PRINT_COPY.failed });
    expect(result.current.preparing).toBe(false);
    expect(errors).toHaveBeenCalledWith('Print preparation failed', expect.objectContaining({ message: 'decode' }));
    expect(print).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(PRINT_ERROR_TOAST_MS); });
    expect(result.current.status).toBeNull();

    await act(async () => { await result.current.run(async () => PAGES, content); });
    expect(print).toHaveBeenCalledTimes(1);
  });

  it('an abort while drawing: the pages a draw returns anyway are revoked, nothing prints, no toast', async () => {
    const drawing = deferred<PrintPageImage[]>();
    let signal: AbortSignal | undefined;
    const { result } = setup();
    act(() => { void result.current.run((s) => { signal = s; return drawing.promise; }, content); });
    act(() => { result.current.abort(); });
    expect(signal!.aborted).toBe(true);
    await act(async () => { drawing.resolve(PAGES); });
    expect(print).not.toHaveBeenCalled();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:p1');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:p2');
    expect(result.current.status).toBeNull();
    expect(errors).not.toHaveBeenCalled();
  });

  // The two hooks had diverged: the PDF one called an AbortError it did not
  // raise itself a failure.
  it('an AbortError the draw or print() raises without an abort here is an abort too: no toast', async () => {
    const { result } = setup();
    await act(async () => { await result.current.run(async () => { throw abortError(); }, content); });
    expect(result.current.status).toBeNull();
    print.mockRejectedValueOnce(abortError());
    await act(async () => { await result.current.run(async () => PAGES, content); });
    expect(print).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBeNull();
    expect(errors).not.toHaveBeenCalled();
  });

  // The latent bug both hooks shared: an abort while print() is pending (the
  // frame decoding the images) left "Preparing…" up and Print disabled.
  it('an abort while print() is pending clears "Preparing…" when it settles, and the next run starts', async () => {
    const printing = deferred<void>();
    print.mockReturnValueOnce(printing.promise);
    const { result } = setup();
    act(() => { void result.current.run(async () => PAGES, content); });
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(result.current.preparing).toBe(true);

    // #867: the surface is handed the job's signal, so the abort cancels the frame job too.
    const printSignal = (print.mock.calls[0][0] as { signal?: AbortSignal }).signal;
    expect(printSignal?.aborted).toBe(false);
    act(() => { result.current.abort(); });
    expect(printSignal?.aborted).toBe(true);
    await act(async () => { printing.resolve(); });
    expect(result.current.status).toBeNull();
    expect(result.current.preparing).toBe(false);
    expect(errors).not.toHaveBeenCalled();

    await act(async () => { await result.current.run(async () => PAGES, content); });
    expect(print).toHaveBeenCalledTimes(2);
  });

  it('unmounting aborts the job in flight', () => {
    let signal: AbortSignal | undefined;
    const { result, unmount } = setup();
    act(() => { void result.current.run((s) => { signal = s; return new Promise(() => {}); }, content); });
    unmount();
    expect(signal!.aborted).toBe(true);
  });
});
