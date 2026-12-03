// The print watch: one report per print job, in the message (the admin
// Errors panel shows messages only), naming the slow phase or the missing
// user activation. Model: services/chartOpenWatch.ts.
import { describe, it, expect, vi } from 'vitest';
import {
  createPrintWatch,
  PRINT_WATCH_SLOW_MS,
  PRINT_WATCH_REPORT_AFTER_MS,
  printWatchVerdict,
  printWatchMessage,
  type PrintWatchDeps,
  type PrintWatchTimes,
} from './printWatch';

function harness(overrides: Partial<PrintWatchDeps> = {}) {
  let t = 1000;
  const timers = new Map<number, { fn: () => void; at: number }>();
  let nextTimer = 1;
  const report = vi.fn<(message: string) => void>();
  const deps: PrintWatchDeps = {
    report,
    now: () => t,
    activation: () => true,
    standalone: false,
    viewport: () => '1024x1366@2',
    setTimer: (fn, ms) => { const id = nextTimer++; timers.set(id, { fn, at: t + ms }); return id; },
    clearTimer: id => { timers.delete(id); },
    ...overrides,
  };
  const watch = createPrintWatch(deps);
  const advance = (ms: number) => {
    t += ms;
    for (const [id, timer] of Array.from(timers)) {
      if (timer.at <= t) { timers.delete(id); timer.fn(); }
    }
  };
  return { watch, report, advance, pendingTimers: () => timers.size };
}

/** A whole good job, every phase a little after the last. */
function runGoodJob(h: ReturnType<typeof harness>) {
  h.watch.begin();
  h.advance(10); h.watch.mark('frame');
  h.advance(20); h.watch.mark('doc', { pages: 2 });
  h.advance(400); h.watch.mark('page', { n: 1 });
  h.advance(400); h.watch.mark('page', { n: 2 });
  h.advance(100); h.watch.mark('decoded');
  h.advance(5); h.watch.mark('print-called');
  h.advance(50); h.watch.mark('print-returned');
  h.advance(10); h.watch.mark('beforeprint');
  h.advance(3000); h.watch.mark('afterprint');
}

describe('printWatchVerdict', () => {
  const base: PrintWatchTimes = { printCalled: 1000, beforeprint: 1100, afterprint: 5000, activation: true };
  it('is ok for a quick, gestured print', () => {
    expect(printWatchVerdict(base)).toBe('ok');
  });
  it('failed beats everything', () => {
    expect(printWatchVerdict({ ...base, activation: false, failed: 'decode' })).toBe('failed');
  });
  it('a print without user activation beats a slow one', () => {
    expect(printWatchVerdict({ ...base, printCalled: PRINT_WATCH_SLOW_MS + 1, activation: false })).toBe('without user activation');
  });
  it('slow preparation: the tap to print() took too long', () => {
    expect(printWatchVerdict({ ...base, printCalled: PRINT_WATCH_SLOW_MS, beforeprint: PRINT_WATCH_SLOW_MS + 10 })).toBe('slow preparation');
  });
  it('slow start: print() to beforeprint took too long, or beforeprint never came', () => {
    expect(printWatchVerdict({ ...base, beforeprint: 1000 + PRINT_WATCH_SLOW_MS })).toBe('slow start');
    expect(printWatchVerdict({ ...base, beforeprint: undefined })).toBe('slow start');
  });
  it('a surface with no page boxes, no text, or a detached root at print() is blank, and beats activation', () => {
    expect(printWatchVerdict({ ...base, activation: false, printedPages: 0, printedChars: 0 })).toBe('blank');
    expect(printWatchVerdict({ ...base, printedPages: 2, printedChars: 0 })).toBe('blank');
    expect(printWatchVerdict({ ...base, printedPages: 2, printedChars: 900, printedAttached: false })).toBe('blank');
    expect(printWatchVerdict({ ...base, printedPages: 2, printedChars: 900, printedAttached: true })).toBe('ok');
  });
  // #852: a PDF chart prints as page images, so its surface has no text.
  it('an image-only surface with no text is not blank', () => {
    expect(printWatchVerdict({ ...base, printedPages: 2, printedChars: 0, printedImages: 2, printedAttached: true })).toBe('ok');
    expect(printWatchVerdict({ ...base, printedPages: 2, printedChars: 0, printedImages: 0, printedAttached: true })).toBe('blank');
    expect(printWatchVerdict({ ...base, printedPages: 0, printedChars: 0, printedImages: 2 })).toBe('blank');
    expect(printWatchVerdict({ ...base, printedPages: 2, printedChars: 0, printedImages: 2, printedAttached: false })).toBe('blank');
  });
  it('a frame job taken over by a browser-started print is a finding', () => {
    expect(printWatchVerdict({ ...base, adopted: 1200 })).toBe('adopted mid-print');
  });
  it('a takeover after the job saw afterprint is named apart (#856)', () => {
    expect(printWatchVerdict({ ...base, adopted: 5100 })).toBe('adopted after afterprint');
  });
  it('unknown activation (older browsers) is not a finding', () => {
    expect(printWatchVerdict({ ...base, activation: null })).toBe('ok');
  });
});

describe('printWatchMessage', () => {
  it('lays the phases out in order, since the tap, leaving unknown ones out', () => {
    const msg = printWatchMessage('slow start', {
      frame: 12, doc: 30, pages: 2, lastPage: 1800, decoded: 2100, printCalled: 2200, activation: false,
      printReturned: 2250, beforeprint: 43000, afterprint: 65100,
    }, { standalone: true, viewport: '1024x1366@2' });
    expect(msg).toBe(
      'Print: slow start — frame 12ms · doc 30ms · 2 pages 1.8s · decoded 2.1s · print() 2.2s act=no · returned 2.3s · beforeprint 43.0s · afterprint 65.1s · standalone · 1024x1366@2',
    );
  });
  it('says when afterprint has not come, and act=? when activation is unknown', () => {
    const msg = printWatchMessage('ok', { printCalled: 500, activation: null, printReturned: 600, beforeprint: 700, afterprintPending: true }, { standalone: false, viewport: '390x844@3' });
    expect(msg).toBe('Print: ok — print() 500ms act=? · returned 600ms · beforeprint 700ms · afterprint: not yet · 390x844@3');
  });
  it('carries the failure reason', () => {
    const msg = printWatchMessage('failed', { frame: 5, failed: 'Could not encode the page image' }, { standalone: false, viewport: '1x1@1' });
    expect(msg).toBe('Print: failed — frame 5ms · error: Could not encode the page image · 1x1@1');
  });
  it('stays under the report message cap', () => {
    const msg = printWatchMessage('failed', { frame: 5, failed: 'x'.repeat(2000) }, { standalone: true, viewport: '1x1@1' });
    expect(msg.length).toBeLessThanOrEqual(500);
  });
});

describe('createPrintWatch', () => {
  it('carries the surface snapshot from print-called and the adopted mark into the message', () => {
    const h = harness();
    h.watch.begin();
    h.advance(5); h.watch.mark('decoded');
    h.advance(5); h.watch.mark('print-called', { pages: 0, chars: 0, attached: false });
    h.advance(5); h.watch.mark('print-returned');
    h.advance(5); h.watch.mark('adopted');
    h.advance(5); h.watch.mark('afterprint');
    expect(h.report).toHaveBeenCalledTimes(1);
    expect(h.report.mock.calls[0][0]).toMatch(/^Print: blank — .*content 0p\/0c detached.*adopted 20ms/);
  });
  // #856: the job reports at afterprint, but on the iPad the print sheet is
  // still up then, and a top-window beforeprint after it adopts. That used to
  // land on a finished job and vanish; it is a second report, once.
  it('a takeover after the job reported at afterprint sends one more report', () => {
    const h = harness({ standalone: true });
    h.watch.begin();
    h.advance(5); h.watch.mark('print-called', { pages: 2, chars: 900, images: 0, attached: true });
    h.advance(5); h.watch.mark('print-returned');
    h.advance(5); h.watch.mark('beforeprint');
    h.advance(5); h.watch.mark('afterprint');
    expect(h.report).toHaveBeenCalledTimes(1);
    expect(h.report.mock.calls[0][0]).toMatch(/^Print: ok — /);
    h.advance(300); h.watch.mark('beforeprint');
    h.watch.mark('adopted', { overKeptFrame: true });
    h.advance(5); h.watch.mark('adopted', { overKeptFrame: true });
    expect(h.report).toHaveBeenCalledTimes(2);
    // Read in order: the delay is counted from afterprint, after it.
    expect(h.report.mock.calls[1][0]).toMatch(/^Print: adopted after afterprint — .*beforeprint 15ms · afterprint 20ms · adopted \+300ms after afterprint · standalone · 1024x1366@2$/);
  });
  // A browser print that mounted fresh (nothing kept: the viewer had closed
  // and reopened) is not part of the last job's print.
  it('an adopt that kept no printed frame is not pinned on the finished job', () => {
    const h = harness({ standalone: true });
    runGoodJob(h);
    h.advance(300); h.watch.mark('adopted');
    expect(h.report).toHaveBeenCalledTimes(1);
  });
  it("the job's kept frame torn down (release) ends the late window", () => {
    const h = harness({ standalone: true });
    runGoodJob(h);
    h.watch.mark('released');
    h.watch.mark('adopted', { overKeptFrame: true });
    expect(h.report).toHaveBeenCalledTimes(1);
  });
  it('released during a live job changes nothing in it', () => {
    const h = harness({ standalone: true });
    h.watch.begin();
    h.advance(5); h.watch.mark('print-called', { pages: 2, chars: 900, images: 0, attached: true });
    h.watch.mark('released');
    h.advance(5); h.watch.mark('beforeprint');
    h.advance(5); h.watch.mark('afterprint');
    expect(h.report).toHaveBeenCalledTimes(1);
    expect(h.report.mock.calls[0][0]).toMatch(/^Print: ok — .*afterprint 15ms/);
  });
  it('a takeover after a new begin or an abort is not pinned on the old job', () => {
    const h = harness({ standalone: true });
    runGoodJob(h);
    h.watch.begin();
    h.watch.mark('abort');
    h.watch.mark('adopted');
    expect(h.report).toHaveBeenCalledTimes(1);
  });
  it('carries the image count from print-called, and a two-image PDF print is ok', () => {
    const h = harness({ standalone: true });
    h.watch.begin();
    h.advance(5); h.watch.mark('decoded');
    h.advance(5); h.watch.mark('print-called', { pages: 2, chars: 0, images: 2, attached: true });
    h.advance(5); h.watch.mark('print-returned');
    h.advance(5); h.watch.mark('beforeprint');
    h.advance(5); h.watch.mark('afterprint');
    expect(h.report.mock.calls[0][0]).toMatch(/^Print: ok — .*content 2p\/0c\/2img/);
  });
  it('reports nothing for a good job on a browser tab', () => {
    const h = harness();
    runGoodJob(h);
    expect(h.report).not.toHaveBeenCalled();
    expect(h.pendingTimers()).toBe(0);
  });

  it('reports a good job once when the app is installed (standalone)', () => {
    const h = harness({ standalone: true });
    runGoodJob(h);
    expect(h.report).toHaveBeenCalledTimes(1);
    expect(h.report.mock.calls[0][0]).toBe(
      'Print: ok — frame 10ms · doc 30ms · 2 pages 830ms · decoded 930ms · print() 935ms act=yes · returned 985ms · beforeprint 995ms · afterprint 4.0s · standalone · 1024x1366@2',
    );
  });

  it('reports a print made without user activation, at afterprint', () => {
    const h = harness({ activation: () => false });
    h.watch.begin();
    h.advance(100); h.watch.mark('print-called');
    h.advance(10); h.watch.mark('print-returned');
    expect(h.report).not.toHaveBeenCalled();
    h.advance(10); h.watch.mark('beforeprint');
    h.advance(10); h.watch.mark('afterprint');
    expect(h.report).toHaveBeenCalledTimes(1);
    expect(h.report.mock.calls[0][0]).toMatch(/^Print: without user activation — print\(\) 100ms act=no/);
  });

  it('reports on the fallback timer when afterprint never comes, and not again at afterprint', () => {
    const h = harness();
    h.watch.begin();
    h.advance(100); h.watch.mark('print-called');
    h.advance(10); h.watch.mark('print-returned');
    h.advance(PRINT_WATCH_REPORT_AFTER_MS);
    expect(h.report).toHaveBeenCalledTimes(1);
    expect(h.report.mock.calls[0][0]).toBe('Print: slow start — print() 100ms act=yes · returned 110ms · afterprint: not yet · 1024x1366@2');
    h.watch.mark('afterprint');
    expect(h.report).toHaveBeenCalledTimes(1);
  });

  it('a failure reports at once and clears the timer', () => {
    const h = harness();
    h.watch.begin();
    h.advance(50); h.watch.mark('doc', { pages: 1 });
    h.watch.mark('fail', { reason: 'Could not encode the page image' });
    expect(h.report).toHaveBeenCalledTimes(1);
    expect(h.report.mock.calls[0][0]).toBe('Print: failed — doc 50ms · error: Could not encode the page image · 1024x1366@2');
    expect(h.pendingTimers()).toBe(0);
  });

  it('an abort is silent and ends the job', () => {
    const h = harness({ standalone: true });
    h.watch.begin();
    h.advance(50); h.watch.mark('doc', { pages: 1 });
    h.watch.mark('abort');
    h.watch.mark('afterprint'); // a stray late event: no job
    expect(h.report).not.toHaveBeenCalled();
  });

  it('a new begin replaces an unfinished job without reporting it', () => {
    const h = harness({ standalone: true });
    h.watch.begin();
    h.advance(100); h.watch.mark('print-called');
    h.watch.begin();
    runGoodJob(h);
    expect(h.report).toHaveBeenCalledTimes(1);
    expect(h.report.mock.calls[0][0]).toMatch(/^Print: ok — frame 10ms/);
  });

  it('marks before begin and a throwing report never escape', () => {
    const h = harness({ report: () => { throw new Error('boom'); }, standalone: true });
    expect(() => h.watch.mark('afterprint')).not.toThrow();
    expect(() => runGoodJob(h)).not.toThrow();
  });
});
