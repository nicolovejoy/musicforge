// @vitest-environment happy-dom
//
// #753: the print surface's lifecycle in React. A frame job ends on the next
// job (or release), or on unmount, and never on a timer: on iOS
// window.print() returns before the print sheet has its preview. Nor on
// afterprint (#852): iPad Safari fires it while the sheet is still drawing
// the page images. The app's Print prints from a hidden iframe (#775), so
// print() and afterprint are the frame's, and the top document gets no body
// class.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { usePrintSurface, type AdoptResult, type UsePrintSurface } from './usePrintSurface';
import { PRINT_SURFACE_BODY_CLASS } from './printSurfaceLogic';
import { fireFrameAfterprint, frameSurface, printFrame, printFrameWindow, stubFramePrint } from '@/test/printFrame';

let api: UsePrintSurface;
function Harness() {
  const hook = usePrintSurface();
  useEffect(() => { api = hook; });
  return <>{hook.surface}</>;
}

let printSpy: ReturnType<typeof vi.fn<(win: Window) => void>>;
let revokeSpy: ReturnType<typeof vi.fn<(url: string) => void>>;

beforeEach(() => {
  printSpy = vi.fn<(win: Window) => void>(); // returns early, like iOS: no afterprint yet
  revokeSpy = vi.fn<(url: string) => void>();
  vi.stubGlobal('print', vi.fn()); // the top window must never print
  stubFramePrint(printSpy);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(revokeSpy);
  vi.spyOn(HTMLImageElement.prototype, 'decode').mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.classList.remove(PRINT_SURFACE_BODY_CLASS);
});

const surfaceEl = frameSurface;
const pages = (...urls: string[]) => <>{urls.map(u => <img key={u} src={u} alt="" />)}</>;

async function printJob(urls: string[]) {
  let done!: Promise<void>;
  act(() => { done = api.print({ content: pages(...urls), objectUrls: urls }); });
  await act(async () => { await done; });
  return done;
}

describe('usePrintSurface', () => {
  it('keeps the surface mounted after print() returns, with no timer', async () => {
    render(<Harness />);
    await printJob(['blob:a']);
    expect(printSpy).toHaveBeenCalledTimes(1);
    expect(printSpy.mock.calls[0][0]).toBe(printFrameWindow());
    expect(window.print).not.toHaveBeenCalled();

    vi.useFakeTimers();
    act(() => { vi.advanceTimersByTime(10 * 60 * 1000); });
    expect(surfaceEl()).not.toBeNull();
    expect(document.body.classList.contains(PRINT_SURFACE_BODY_CLASS)).toBe(false);
    expect(revokeSpy).not.toHaveBeenCalled();
    expect(api.active).toBe(true);
  });

  // #852: on iPad Safari afterprint comes ~130 ms after beforeprint, while
  // the print sheet is still drawing the page images. The frame, its images
  // and their object URLs must all still be there.
  it('afterprint keeps the printed frame, its images and their URLs; release() then frees them', async () => {
    render(<Harness />);
    await printJob(['blob:a', 'blob:b']);
    const frame = printFrame();

    vi.useFakeTimers();
    act(() => { fireFrameAfterprint(); });
    act(() => { vi.advanceTimersByTime(10 * 60 * 1000); });
    expect(printFrame()).toBe(frame);
    const srcs = Array.from(surfaceEl()!.querySelectorAll('img')).map(i => i.getAttribute('src'));
    expect(srcs).toEqual(['blob:a', 'blob:b']);
    expect(revokeSpy).not.toHaveBeenCalled();
    expect(api.active).toBe(true);
    vi.useRealTimers();

    act(() => { api.release(); });
    expect(printFrame()).toBeNull();
    expect(revokeSpy.mock.calls.map(c => c[0])).toEqual(['blob:a', 'blob:b']);
    expect(api.active).toBe(false);
  });

  it('a printed frame that saw afterprint is freed by the next Print, which prints from a fresh frame', async () => {
    render(<Harness />);
    await printJob(['blob:a']);
    act(() => { fireFrameAfterprint(); });
    expect(revokeSpy).not.toHaveBeenCalled();

    await printJob(['blob:b']);
    expect(revokeSpy.mock.calls.map(c => c[0])).toEqual(['blob:a']);
    expect(printSpy).toHaveBeenCalledTimes(2);
    expect(document.querySelectorAll('iframe.print-frame')).toHaveLength(1);
    const srcs = Array.from(surfaceEl()!.querySelectorAll('img')).map(i => i.getAttribute('src'));
    expect(srcs).toEqual(['blob:b']);
  });

  it('a printed frame that saw afterprint is freed when the caller unmounts, revoking once', async () => {
    const view = render(<Harness />);
    await printJob(['blob:a']);
    act(() => { fireFrameAfterprint(); });
    act(() => { fireFrameAfterprint(); });
    view.unmount();
    expect(printFrame()).toBeNull();
    expect(revokeSpy.mock.calls.map(c => c[0])).toEqual(['blob:a']);
  });

  // #856: a browser-started print over a printed frame keeps the frame (iOS
  // may be printing it) and mounts the document surface beside it.
  it('adoptBrowserPrint over a printed frame keeps the frame and its URLs; unmount frees both, revoking once', async () => {
    const view = render(<Harness />);
    await printJob(['blob:a']);
    const frame = printFrame();
    act(() => { fireFrameAfterprint(); });

    let adopted: AdoptResult = false;
    act(() => { adopted = api.adoptBrowserPrint(<p className="browser-print">browser print</p>); });
    expect(adopted).toBe('kept');
    expect(printFrame()).toBe(frame);
    expect(surfaceEl()!.querySelectorAll('img')).toHaveLength(1);
    expect(revokeSpy).not.toHaveBeenCalled();
    expect(document.body.classList.contains(PRINT_SURFACE_BODY_CLASS)).toBe(true);
    expect(document.body.querySelector(':scope > [data-testid="print-surface"] .browser-print')).not.toBeNull();

    view.unmount();
    expect(printFrame()).toBeNull();
    expect(document.querySelector('[data-testid="print-surface"]')).toBeNull();
    expect(document.body.classList.contains(PRINT_SURFACE_BODY_CLASS)).toBe(false);
    expect(revokeSpy.mock.calls.map(c => c[0])).toEqual(['blob:a']);
  });

  it('a second job replaces a surface still awaiting afterprint, revoking the old URLs first', async () => {
    render(<Harness />);
    await printJob(['blob:a1', 'blob:a2']);
    expect(revokeSpy).not.toHaveBeenCalled();

    let second!: Promise<void>;
    act(() => { second = api.print({ content: pages('blob:b1'), objectUrls: ['blob:b1'] }); });
    expect(revokeSpy.mock.calls.map(c => c[0])).toEqual(['blob:a1', 'blob:a2']);
    await act(async () => { await second; });
    expect(printSpy).toHaveBeenCalledTimes(2);
    const srcs = Array.from(surfaceEl()!.querySelectorAll('img')).map(i => i.getAttribute('src'));
    expect(srcs).toEqual(['blob:b1']);
    expect(document.querySelectorAll('iframe.print-frame')).toHaveLength(1);

    // The second job's afterprint keeps its frame and URLs (#852).
    act(() => { fireFrameAfterprint(); });
    expect(surfaceEl()).not.toBeNull();
    expect(revokeSpy.mock.calls.map(c => c[0])).toEqual(['blob:a1', 'blob:a2']);
  });

  it('a job replaced before it printed rejects with AbortError and never prints', async () => {
    let releaseDecode!: () => void;
    vi.spyOn(HTMLImageElement.prototype, 'decode').mockImplementation(() => new Promise<void>(r => { releaseDecode = r; }));
    render(<Harness />);
    let first!: Promise<void>;
    act(() => { first = api.print({ content: pages('blob:a'), objectUrls: ['blob:a'] }); });
    const firstResult = first.catch((e: Error) => e);
    await waitFor(() => expect(releaseDecode).toBeTypeOf('function'));
    act(() => { api.release(); });
    expect(await firstResult).toMatchObject({ name: 'AbortError' });
    releaseDecode();
    await act(async () => {});
    expect(printSpy).not.toHaveBeenCalled();
    expect(surfaceEl()).toBeNull();
    expect(revokeSpy.mock.calls.map(c => c[0])).toEqual(['blob:a']);
  });

  // #867: a song change while the frame decodes aborts the job; its frame
  // must never reach print(), and a Print on the new song must work.
  it("a job whose signal aborts while decoding rejects with AbortError, never prints, and the next job prints", async () => {
    const decodes: Array<() => void> = [];
    const decode = vi.spyOn(HTMLImageElement.prototype, 'decode').mockImplementation(() => new Promise<void>(r => { decodes.push(r); }));
    render(<Harness />);
    const controller = new AbortController();
    let first!: Promise<void>;
    act(() => { first = api.print({ content: pages('blob:a'), objectUrls: ['blob:a'], signal: controller.signal }); });
    const firstResult = first.catch((e: Error) => e);
    await waitFor(() => expect(decodes).toHaveLength(1));
    act(() => { controller.abort(); });
    expect(await firstResult).toMatchObject({ name: 'AbortError' });
    expect(surfaceEl()).toBeNull();
    expect(revokeSpy.mock.calls.map(c => c[0])).toEqual(['blob:a']);
    expect(api.active).toBe(false);
    decodes[0]();
    await act(async () => {});
    expect(printSpy).not.toHaveBeenCalled();

    decode.mockResolvedValue(undefined);
    await printJob(['blob:b']);
    expect(printSpy).toHaveBeenCalledTimes(1);
    const srcs = Array.from(surfaceEl()!.querySelectorAll('img')).map(i => i.getAttribute('src'));
    expect(srcs).toEqual(['blob:b']);
  });

  it('a job whose signal is already aborted never mounts and revokes its URLs', async () => {
    render(<Harness />);
    const controller = new AbortController();
    controller.abort();
    await expect(api.print({ content: pages('blob:a'), objectUrls: ['blob:a'], signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(printFrame()).toBeNull();
    expect(printSpy).not.toHaveBeenCalled();
    expect(revokeSpy.mock.calls.map(c => c[0])).toEqual(['blob:a']);
  });

  // #777: a Cmd+P that takes over a preparing job must keep its sheet when
  // that job's signal aborts afterwards.
  it("an abort after a browser print took the job over leaves the browser's sheet up", async () => {
    vi.spyOn(HTMLImageElement.prototype, 'decode').mockImplementation(() => new Promise<void>(() => {}));
    render(<Harness />);
    const controller = new AbortController();
    let first!: Promise<void>;
    act(() => { first = api.print({ content: pages('blob:a'), objectUrls: ['blob:a'], signal: controller.signal }); });
    const firstResult = first.catch((e: Error) => e);
    act(() => { api.adoptBrowserPrint(<p className="browser-print">browser print</p>); });
    expect(await firstResult).toMatchObject({ name: 'AbortError' });
    act(() => { controller.abort(); });
    expect(document.body.classList.contains(PRINT_SURFACE_BODY_CLASS)).toBe(true);
    expect(document.body.querySelector(':scope > [data-testid="print-surface"] .browser-print')).not.toBeNull();
  });

  it('an abort after the frame printed keeps the printed frame (its sheet may be up)', async () => {
    render(<Harness />);
    const controller = new AbortController();
    let done!: Promise<void>;
    act(() => { done = api.print({ content: pages('blob:a'), objectUrls: ['blob:a'], signal: controller.signal }); });
    await act(async () => { await done; });
    act(() => { controller.abort(); });
    expect(surfaceEl()).not.toBeNull();
    expect(revokeSpy).not.toHaveBeenCalled();
  });

  it('release() tears down a printed surface and revokes once', async () => {
    render(<Harness />);
    await printJob(['blob:a']);
    act(() => { api.release(); });
    act(() => { api.release(); });
    act(() => { fireFrameAfterprint(); });
    expect(surfaceEl()).toBeNull();
    expect(revokeSpy.mock.calls.map(c => c[0])).toEqual(['blob:a']);
  });

  it('unmounting the caller tears the surface down and revokes', async () => {
    const view = render(<Harness />);
    await printJob(['blob:a', 'blob:b']);
    view.unmount();
    expect(printFrame()).toBeNull();
    expect(revokeSpy.mock.calls.map(c => c[0])).toEqual(['blob:a', 'blob:b']);
  });

  it('a blocking print() that fires afterprint inside it (Chrome) resolves and keeps the frame until release', async () => {
    printSpy.mockImplementation(win => { win.dispatchEvent(new Event('afterprint')); });
    render(<Harness />);
    await printJob(['blob:a']);
    expect(surfaceEl()).not.toBeNull();
    expect(revokeSpy).not.toHaveBeenCalled();
    act(() => { api.release(); });
    expect(surfaceEl()).toBeNull();
    expect(revokeSpy.mock.calls.map(c => c[0])).toEqual(['blob:a']);
  });

  it('a print() that throws rejects with that error and tears down', async () => {
    printSpy.mockImplementation(() => { throw new Error('blocked'); });
    render(<Harness />);
    let job!: Promise<void>;
    act(() => { job = api.print({ content: pages('blob:a'), objectUrls: ['blob:a'] }); });
    const result = job.catch((e: Error) => e);
    await act(async () => { await result; });
    expect(await result).toMatchObject({ message: 'blocked' });
    expect(surfaceEl()).toBeNull();
    expect(revokeSpy.mock.calls.map(c => c[0])).toEqual(['blob:a']);
  });

  it('tells the job its phases: decoded, print-called, print-returned, then afterprint', async () => {
    render(<Harness />);
    const onPhase = vi.fn<(phase: string) => void>();
    let done!: Promise<void>;
    act(() => { done = api.print({ content: pages('blob:a'), objectUrls: ['blob:a'], onPhase }); });
    await act(async () => { await done; });
    expect(onPhase.mock.calls.map(c => c[0])).toEqual(['decoded', 'print-called', 'print-returned']);
    act(() => { fireFrameAfterprint(); });
    act(() => { fireFrameAfterprint(); });
    expect(onPhase.mock.calls.map(c => c[0])).toEqual(['decoded', 'print-called', 'print-returned', 'afterprint']);
    // The kept frame going later (the next Print) tells the job only that,
    // once: the print watch's late window ends there (#856).
    act(() => { api.release(); });
    act(() => { api.release(); });
    expect(onPhase.mock.calls.map(c => c[0])).toEqual(['decoded', 'print-called', 'print-returned', 'afterprint', 'released']);
  });

  it('a job torn down before its afterprint is never told released', async () => {
    render(<Harness />);
    const onPhase = vi.fn<(phase: string) => void>();
    let done!: Promise<void>;
    act(() => { done = api.print({ content: pages('blob:a'), objectUrls: ['blob:a'], onPhase }); });
    await act(async () => { await done; });
    act(() => { api.release(); });
    expect(onPhase.mock.calls.map(c => c[0])).toEqual(['decoded', 'print-called', 'print-returned']);
  });

  it("adoptBrowserPrint with nothing mounted says 'fresh': no printed frame was kept", () => {
    render(<Harness />);
    let adopted: AdoptResult = false;
    act(() => { adopted = api.adoptBrowserPrint(<p className="browser-print">browser print</p>); });
    expect(adopted).toBe('fresh');
  });

  // #852: the print watch called every PDF print "blank": its pages are
  // images, so the surface has no text. It is told the image count too.
  it('tells the job what the surface held at print(): pages, text, images, attached', async () => {
    render(<Harness />);
    const onPhase = vi.fn<(phase: string, extra?: unknown) => void>();
    const content = <>{['blob:a', 'blob:b'].map(u => <div key={u} className="print-surface-page"><img src={u} alt="" /></div>)}</>;
    let done!: Promise<void>;
    act(() => { done = api.print({ content, objectUrls: ['blob:a', 'blob:b'], onPhase }); });
    await act(async () => { await done; });
    expect(onPhase.mock.calls.find(c => c[0] === 'print-called')?.[1]).toEqual({ pages: 2, chars: 0, images: 2, attached: true });
  });

  it("tells the job the frame's beforeprint, once", async () => {
    printSpy.mockImplementation(win => { win.dispatchEvent(new Event('beforeprint')); win.dispatchEvent(new Event('beforeprint')); });
    render(<Harness />);
    const onPhase = vi.fn<(phase: string) => void>();
    let done!: Promise<void>;
    act(() => { done = api.print({ content: pages('blob:a'), objectUrls: ['blob:a'], onPhase }); });
    await act(async () => { await done; });
    expect(onPhase.mock.calls.map(c => c[0])).toEqual(['decoded', 'print-called', 'beforeprint', 'print-returned']);
  });

  it('titles the frame after the top document, for the Save as PDF filename', async () => {
    document.title = 'All of Me';
    let titleAtPrint = '';
    printSpy.mockImplementation(win => { titleAtPrint = win.document.title; });
    render(<Harness />);
    await printJob(['blob:a']);
    expect(titleAtPrint).toBe('All of Me');
  });

  it('tells the job it failed, with the reason, when an image does not decode', async () => {
    vi.spyOn(HTMLImageElement.prototype, 'decode').mockRejectedValue(new Error('EncodingError'));
    render(<Harness />);
    const onPhase = vi.fn<(phase: string, extra?: { reason?: string }) => void>();
    let job!: Promise<void>;
    act(() => { job = api.print({ content: pages('blob:a'), objectUrls: ['blob:a'], onPhase }); });
    const result = job.catch((e: Error) => e);
    await act(async () => { await result; });
    expect(onPhase.mock.calls).toEqual([['fail', { reason: 'EncodingError' }]]);
  });

  it('a print() after the caller unmounted rejects with AbortError, adds no body class and revokes the URLs', async () => {
    const view = render(<Harness />);
    const late = api;
    view.unmount();
    const add = vi.spyOn(document.body.classList, 'add');
    await expect(late.print({ content: pages('blob:late'), objectUrls: ['blob:late'] })).rejects.toMatchObject({ name: 'AbortError' });
    expect(add).not.toHaveBeenCalledWith(PRINT_SURFACE_BODY_CLASS);
    expect(printFrame()).toBeNull();
    expect(revokeSpy.mock.calls.map(c => c[0])).toEqual(['blob:late']);
  });
});
