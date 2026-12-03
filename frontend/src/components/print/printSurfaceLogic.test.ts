// #753: the shared print surface's pure half — scale math, the body-class
// lifecycle, the afterprint cleanup (no timer) and the state machine.
import { describe, it, expect, vi } from 'vitest';
import {
  LANDSCAPE_PAGE_RULE,
  PRINT_SURFACE_PAGE_LANDSCAPE_CLASS,
  printSurfacePageClassName,
  PRINT_SURFACE_BODY_CLASS,
  MAX_PRINT_CANVAS_PIXELS,
  printDpiScale,
  printRenderScale,
  preparingPrintLabel,
  openPrintSurface,
  decodeImages,
  printThenClose,
  printSurfaceTransition,
  PRINT_SURFACE_IDLE,
  type PrintSurfaceState,
  type PrintWindow,
} from './printSurfaceLogic';

function fakeBody() {
  const classes = new Set<string>();
  return {
    classList: {
      add: (c: string) => { classes.add(c); },
      remove: (c: string) => { classes.delete(c); },
      contains: (c: string) => classes.has(c),
    },
    has: (c: string) => classes.has(c),
  };
}

describe('printDpiScale', () => {
  it('defaults to 200 dpi over the PDF point (72/in)', () => {
    expect(printDpiScale()).toBeCloseTo(200 / 72);
  });
  it('scales any dpi by 1/72', () => {
    expect(printDpiScale(72)).toBe(1);
    expect(printDpiScale(144)).toBe(2);
  });
});

describe('printRenderScale', () => {
  it('is the dpi scale for a letter page (1700 x 2200 px at 200 dpi)', () => {
    const scale = printRenderScale(612, 792);
    expect(scale).toBeCloseTo(200 / 72);
    expect(Math.round(612 * scale)).toBe(1700);
    expect(Math.round(792 * scale)).toBe(2200);
  });
  it('shrinks a page that would exceed the canvas pixel cap', () => {
    // 40in x 40in poster at 200 dpi = 64M px: over the cap.
    const scale = printRenderScale(2880, 2880);
    expect(scale).toBeLessThan(printDpiScale());
    expect(2880 * scale * 2880 * scale).toBeLessThanOrEqual(MAX_PRINT_CANVAS_PIXELS);
  });
  it('honours an explicit cap', () => {
    const scale = printRenderScale(100, 100, 72, 2500);
    expect(scale).toBeCloseTo(0.5);
  });
});

describe('preparingPrintLabel', () => {
  it('names the page count', () => {
    expect(preparingPrintLabel(3)).toBe('Preparing 3 pages…');
    expect(preparingPrintLabel(1)).toBe('Preparing 1 page…');
  });
  it('has a count-free form before the document is open', () => {
    expect(preparingPrintLabel(null)).toBe('Preparing the print…');
  });
});

describe('openPrintSurface', () => {
  it('adds the body class on open and removes it on close', () => {
    const body = fakeBody();
    const handle = openPrintSurface(body, [], vi.fn());
    expect(body.has(PRINT_SURFACE_BODY_CLASS)).toBe(true);
    handle.close();
    expect(body.has(PRINT_SURFACE_BODY_CLASS)).toBe(false);
    expect(handle.closed).toBe(true);
  });

  it('revokes every object URL exactly once, even when closed twice', () => {
    const body = fakeBody();
    const revoke = vi.fn();
    const handle = openPrintSurface(body, ['blob:a', 'blob:b', 'blob:c'], revoke);
    expect(revoke).not.toHaveBeenCalled();
    handle.close();
    handle.close();
    expect(revoke).toHaveBeenCalledTimes(3);
    expect(revoke.mock.calls.map(c => c[0])).toEqual(['blob:a', 'blob:b', 'blob:c']);
  });

  it('a stale handle closing does not strip a newer surface', () => {
    const body = fakeBody();
    const first = openPrintSurface(body, [], vi.fn());
    const second = openPrintSurface(body, [], vi.fn());
    first.close();
    expect(body.has(PRINT_SURFACE_BODY_CLASS)).toBe(true);
    second.close();
    expect(body.has(PRINT_SURFACE_BODY_CLASS)).toBe(false);
  });
});

describe('decodeImages', () => {
  it('waits for every image to decode', async () => {
    let release!: () => void;
    const slow = { decode: vi.fn(() => new Promise<void>(r => { release = r; })) };
    const fast = { decode: vi.fn(() => Promise.resolve()) };
    let settled = false;
    const p = decodeImages([fast, slow]).then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    release();
    await p;
    expect(settled).toBe(true);
    expect(fast.decode).toHaveBeenCalledTimes(1);
    expect(slow.decode).toHaveBeenCalledTimes(1);
  });

  it('rejects when an image fails to decode', async () => {
    await expect(decodeImages([{ decode: () => Promise.reject(new Error('bad')) }])).rejects.toThrow('bad');
  });
});

function fakeWindow(opts: { printFiresAfterprint?: boolean } = {}) {
  const listeners = new Map<string, Set<() => void>>();
  const win: PrintWindow & { fire: (t: string) => void; listenerCount: () => number } = {
    addEventListener: (t: string, fn: () => void) => {
      if (!listeners.has(t)) listeners.set(t, new Set());
      listeners.get(t)!.add(fn);
    },
    removeEventListener: (t: string, fn: () => void) => { listeners.get(t)?.delete(fn); },
    print: vi.fn(() => { if (opts.printFiresAfterprint) win.fire('afterprint'); }),
    fire: (t: string) => { for (const fn of [...(listeners.get(t) ?? [])]) fn(); },
    listenerCount: () => listeners.get('afterprint')?.size ?? 0,
  };
  return win;
}

describe('printThenClose', () => {
  it('closes on afterprint fired inside a blocking print() (Chrome)', () => {
    const win = fakeWindow({ printFiresAfterprint: true });
    const close = vi.fn();
    printThenClose(win, close);
    expect(win.print).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(win.listenerCount()).toBe(0);
  });

  it('never closes on a timer: a print() that returns early keeps the surface until afterprint (iOS)', () => {
    vi.useFakeTimers();
    try {
      const win = fakeWindow();
      const close = vi.fn();
      printThenClose(win, close);
      vi.advanceTimersByTime(10 * 60 * 1000);
      expect(close).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
      win.fire('afterprint');
      expect(close).toHaveBeenCalledTimes(1);
      win.fire('afterprint');
      expect(close).toHaveBeenCalledTimes(1);
      expect(win.listenerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rethrows when print() throws, drops the listener and leaves closing to the caller', () => {
    const win = fakeWindow();
    win.print = vi.fn(() => { throw new Error('blocked'); });
    const close = vi.fn();
    expect(() => printThenClose(win, close)).toThrow('blocked');
    expect(close).not.toHaveBeenCalled();
    expect(win.listenerCount()).toBe(0);
  });

  it('returns a cancel that closes once and ignores a later afterprint', () => {
    const win = fakeWindow();
    const close = vi.fn();
    const cancel = printThenClose(win, close);
    cancel();
    cancel();
    win.fire('afterprint');
    expect(close).toHaveBeenCalledTimes(1);
    expect(win.listenerCount()).toBe(0);
  });
});

describe('printSurfaceTransition', () => {
  const preparing = (jobId: number): PrintSurfaceState => ({ phase: 'preparing', jobId, target: 'frame' });
  const printing = (jobId: number, target: 'frame' | 'document' = 'frame'): PrintSurfaceState => ({ phase: 'printing', jobId, target });
  const printed = (jobId: number): PrintSurfaceState => ({ phase: 'printed', jobId, target: 'frame' });
  const docOverKept = (jobId: number, keptFrame: number): PrintSurfaceState => ({ phase: 'printing', jobId, target: 'document', keptFrame });

  // #852: iPad Safari fires the frame's afterprint ~130 ms after beforeprint,
  // while the print sheet is still building its preview and drawing the page
  // images. Tearing the frame down there (URLs revoked, frame removed)
  // printed a blank page. A frame job that has printed is kept.
  it('idle -> preparing -> printing -> printed on afterprint: a frame job keeps its frame', () => {
    const a = printSurfaceTransition(PRINT_SURFACE_IDLE, { type: 'start', jobId: 1 });
    expect(a).toEqual({ next: preparing(1), teardown: null, print: false });
    const b = printSurfaceTransition(a.next, { type: 'ready', jobId: 1 });
    expect(b).toEqual({ next: printing(1), teardown: null, print: true });
    const c = printSurfaceTransition(b.next, { type: 'afterprint', jobId: 1 });
    expect(c).toEqual({ next: printed(1), teardown: null, print: false });
  });

  it('a printed frame job ignores a second afterprint and a late ready', () => {
    expect(printSurfaceTransition(printed(1), { type: 'afterprint', jobId: 1 })).toEqual({ next: printed(1), teardown: null, print: false });
    expect(printSurfaceTransition(printed(1), { type: 'ready', jobId: 1 })).toEqual({ next: printed(1), teardown: null, print: false });
  });

  it('a printed frame job ends only on the next job or release (or unmount)', () => {
    expect(printSurfaceTransition(printed(1), { type: 'start', jobId: 2 })).toEqual({ next: preparing(2), teardown: 1, print: false });
    expect(printSurfaceTransition(printed(1), { type: 'release' })).toEqual({ next: PRINT_SURFACE_IDLE, teardown: 1, print: false });
  });

  // #856: a top-window beforeprint after the frame's afterprint is either
  // Cmd+P (#777: the top document must hold the sheet) or iOS mirroring the
  // frame's own print (the frame must stay). Both are served: the document
  // job mounts and the printed frame is kept beneath it, never torn down.
  it('adopt over a printed frame job mounts the document job and keeps the frame beneath it', () => {
    expect(printSurfaceTransition(printed(1), { type: 'adopt', jobId: 2 }))
      .toEqual({ next: docOverKept(2, 1), teardown: null, print: false });
  });

  it('the document job over a kept frame ends on its own afterprint, back to the printed frame', () => {
    const s = docOverKept(2, 1);
    expect(printSurfaceTransition(s, { type: 'afterprint', jobId: 2 })).toEqual({ next: printed(1), teardown: 2, print: false });
    // The kept frame's own late events, and another beforeprint, change nothing.
    expect(printSurfaceTransition(s, { type: 'afterprint', jobId: 1 })).toEqual({ next: s, teardown: null, print: false });
    expect(printSurfaceTransition(s, { type: 'ready', jobId: 1 })).toEqual({ next: s, teardown: null, print: false });
    expect(printSurfaceTransition(s, { type: 'adopt', jobId: 3 })).toEqual({ next: s, teardown: null, print: false });
    // A failed document job leaves the kept frame as it was.
    expect(printSurfaceTransition(s, { type: 'fail', jobId: 2 })).toEqual({ next: printed(1), teardown: 2, print: false });
  });

  it('the next job or release ends the document job and the frame kept beneath it', () => {
    expect(printSurfaceTransition(docOverKept(2, 1), { type: 'start', jobId: 3 }))
      .toEqual({ next: preparing(3), teardown: 2, teardownKept: 1, print: false });
    expect(printSurfaceTransition(docOverKept(2, 1), { type: 'release' }))
      .toEqual({ next: PRINT_SURFACE_IDLE, teardown: 2, teardownKept: 1, print: false });
  });

  it('a document job (browser-started) still ends on afterprint: the body class must come off', () => {
    expect(printSurfaceTransition(printing(7, 'document'), { type: 'afterprint', jobId: 7 })).toEqual({ next: PRINT_SURFACE_IDLE, teardown: 7, print: false });
  });

  it('a second job while one is mounted replaces it, tearing the old one down first', () => {
    expect(printSurfaceTransition(printing(1), { type: 'start', jobId: 2 }))
      .toEqual({ next: preparing(2), teardown: 1, print: false });
    expect(printSurfaceTransition(preparing(1), { type: 'start', jobId: 2 }))
      .toEqual({ next: preparing(2), teardown: 1, print: false });
  });

  it('release (next job about to draw, or unmount) tears down whatever is mounted', () => {
    expect(printSurfaceTransition(printing(3), { type: 'release' })).toEqual({ next: PRINT_SURFACE_IDLE, teardown: 3, print: false });
    expect(printSurfaceTransition(preparing(3), { type: 'release' })).toEqual({ next: PRINT_SURFACE_IDLE, teardown: 3, print: false });
    expect(printSurfaceTransition(PRINT_SURFACE_IDLE, { type: 'release' })).toEqual({ next: PRINT_SURFACE_IDLE, teardown: null, print: false });
  });

  it('a failed job ends at once', () => {
    expect(printSurfaceTransition(preparing(4), { type: 'fail', jobId: 4 })).toEqual({ next: PRINT_SURFACE_IDLE, teardown: 4, print: false });
    expect(printSurfaceTransition(printing(4), { type: 'fail', jobId: 4 })).toEqual({ next: PRINT_SURFACE_IDLE, teardown: 4, print: false });
  });

  // #867: a job's own cancel (its caller aborted, e.g. a song change) ends
  // it only while it is still preparing. It never ends a job that has
  // printed (its sheet may be up), a document job that took it over (#777),
  // or a newer job.
  it('cancel ends only the named job, and only while it is preparing', () => {
    expect(printSurfaceTransition(preparing(4), { type: 'cancel', jobId: 4 })).toEqual({ next: PRINT_SURFACE_IDLE, teardown: 4, print: false });
    expect(printSurfaceTransition(preparing(5), { type: 'cancel', jobId: 4 })).toEqual({ next: preparing(5), teardown: null, print: false });
    expect(printSurfaceTransition(printing(4), { type: 'cancel', jobId: 4 })).toEqual({ next: printing(4), teardown: null, print: false });
    expect(printSurfaceTransition(printed(4), { type: 'cancel', jobId: 4 })).toEqual({ next: printed(4), teardown: null, print: false });
    expect(printSurfaceTransition(printing(5, 'document'), { type: 'cancel', jobId: 4 })).toEqual({ next: printing(5, 'document'), teardown: null, print: false });
    expect(printSurfaceTransition(PRINT_SURFACE_IDLE, { type: 'cancel', jobId: 4 })).toEqual({ next: PRINT_SURFACE_IDLE, teardown: null, print: false });
  });

  it('ignores events for a job that is not the current one', () => {
    expect(printSurfaceTransition(preparing(2), { type: 'ready', jobId: 1 })).toEqual({ next: preparing(2), teardown: null, print: false });
    expect(printSurfaceTransition(printing(2), { type: 'afterprint', jobId: 1 })).toEqual({ next: printing(2), teardown: null, print: false });
    expect(printSurfaceTransition(preparing(2), { type: 'fail', jobId: 1 })).toEqual({ next: preparing(2), teardown: null, print: false });
    expect(printSurfaceTransition(PRINT_SURFACE_IDLE, { type: 'afterprint', jobId: 1 })).toEqual({ next: PRINT_SURFACE_IDLE, teardown: null, print: false });
  });

  it('afterprint while still preparing (a Cmd+P mid-decode) does not end the job', () => {
    expect(printSurfaceTransition(preparing(5), { type: 'afterprint', jobId: 5 })).toEqual({ next: preparing(5), teardown: null, print: false });
  });

  // A print the browser started (Cmd+P, the browser menu): the surface is
  // mounted straight into `printing` (print() is never called by us) and
  // ends on afterprint like any other job.
  it('adopt from idle mounts straight into printing in the document, without calling print, and ends on afterprint', () => {
    const a = printSurfaceTransition(PRINT_SURFACE_IDLE, { type: 'adopt', jobId: 7 });
    expect(a).toEqual({ next: printing(7, 'document'), teardown: null, print: false });
    expect(printSurfaceTransition(a.next, { type: 'afterprint', jobId: 7 }))
      .toEqual({ next: PRINT_SURFACE_IDLE, teardown: 7, print: false });
  });

  // #777: the browser prints the top document, never a frame that has not
  // printed, so a frame job still preparing is torn down and taken over.
  it('adopt while a frame job is still preparing takes it over: the frame job is torn down, the document job prints', () => {
    expect(printSurfaceTransition(preparing(2), { type: 'adopt', jobId: 3 })).toEqual({ next: printing(3, 'document'), teardown: 2, print: false });
  });

  // 2026-10-19: on iOS the frame's own print raises beforeprint on the top
  // window after print() has returned; taking the job over there removed the
  // frame under the print sheet, which printed blank.
  it('adopt while a frame job has printed and awaits afterprint keeps the frame: that beforeprint is its own print', () => {
    expect(printSurfaceTransition(printing(2), { type: 'adopt', jobId: 3 })).toEqual({ next: printing(2), teardown: null, print: false });
  });

  it('the frame job taken over cannot end the document job: its ready and afterprint are ignored', () => {
    const s = printSurfaceTransition(preparing(2), { type: 'adopt', jobId: 3 }).next;
    expect(printSurfaceTransition(s, { type: 'ready', jobId: 2 })).toEqual({ next: s, teardown: null, print: false });
    expect(printSurfaceTransition(s, { type: 'afterprint', jobId: 2 })).toEqual({ next: s, teardown: null, print: false });
    expect(printSurfaceTransition(s, { type: 'afterprint', jobId: 3 })).toEqual({ next: PRINT_SURFACE_IDLE, teardown: 3, print: false });
  });

  it('adopt while a document job is up changes nothing: the browser is printing that one', () => {
    expect(printSurfaceTransition(printing(2, 'document'), { type: 'adopt', jobId: 3 })).toEqual({ next: printing(2, 'document'), teardown: null, print: false });
  });

  it('a ready for a job already printing does not print twice', () => {
    expect(printSurfaceTransition(printing(6), { type: 'ready', jobId: 6 }).print).toBe(false);
  });
});

describe('the print frame holds either orientation (iPad pagination, 2026-10-19)', () => {
  it('is at least as wide as the wider page plus its margins', async () => {
    const { PRINT_FRAME_SIDE_IN, PRINT_PAGE_MARGIN_IN } = await import('./printPageConstants');
    const { printGeometry } = await import('@/lib/songbookGeometry');
    const widest = Math.max(printGeometry('landscape').pageWidth, printGeometry('portrait').pageWidth) / 96 + 2 * PRINT_PAGE_MARGIN_IN;
    expect(PRINT_FRAME_SIDE_IN).toBeGreaterThanOrEqual(widest);
  });
});

// #856: a BarStock print's page images go on paper turned the sheet's way.
describe('printSurfacePageClassName', () => {
  it('is the plain page class for the PDF path and portrait, plus the landscape class for landscape', () => {
    expect(printSurfacePageClassName()).toBe('print-surface-page');
    expect(printSurfacePageClassName('portrait')).toBe('print-surface-page');
    expect(printSurfacePageClassName('landscape')).toBe(`print-surface-page ${PRINT_SURFACE_PAGE_LANDSCAPE_CLASS}`);
    expect(LANDSCAPE_PAGE_RULE).toBe('@page { size: letter landscape; }');
  });
});
