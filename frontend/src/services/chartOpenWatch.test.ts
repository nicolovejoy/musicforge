// Tests for the pure logic + watch engine in chartOpenWatch.ts.
//
// The browser wiring (localStorage, timers, DOM probe) is a thin shell and
// untested, as in errorCapture.ts; everything that decides is driven here
// through injected deps.

import { describe, it, expect } from 'vitest';
import {
  RENDER_TIMEOUT_MS,
  SLOW_RENDER_MS,
  reportForOutcome,
  encodePending,
  decodePending,
  describeOpen,
  createChartOpenWatch,
  type ChartOpenContext,
  type WatchDeps,
} from './chartOpenWatch';

const CONTEXT: ChartOpenContext = {
  format: 'barstock',
  title: 'Monday Comes too Early',
  chars: 2393,
  viewport: '1280x720',
  screen: '1440x900',
  dpr: 1,
};

function harness(initialStored: string | null = null) {
  let clock = 1_000_000;
  let stored = initialStored;
  let timer: { fn: () => void; ms: number } | null = null;
  const reports: { message: string; detail: string }[] = [];
  const deps: WatchDeps = {
    report: (message, detail) => { reports.push({ message, detail }); },
    now: () => clock,
    load: () => stored,
    save: (raw) => { stored = raw; },
    setTimer: (fn, ms) => { timer = { fn, ms }; return 1; },
    clearTimer: () => { timer = null; },
    probe: () => 'pages=0 rows=0',
  };
  return {
    watch: createChartOpenWatch(deps),
    reports,
    advance: (ms: number) => { clock += ms; },
    fireTimer: () => { const t = timer; timer = null; t?.fn(); },
    timerMs: () => timer?.ms ?? null,
    stored: () => stored,
  };
}

describe('reportForOutcome', () => {
  it('says nothing for a chart that rendered promptly', () => {
    expect(reportForOutcome('rendered', SLOW_RENDER_MS - 1)).toBeNull();
  });

  it('reports a slow render', () => {
    expect(reportForOutcome('rendered', SLOW_RENDER_MS)).toBe('Chart open: slow render');
  });

  it('says nothing when the viewer closes straight away', () => {
    expect(reportForOutcome('closed', SLOW_RENDER_MS - 1)).toBeNull();
  });

  it('reports a viewer the reader gave up on', () => {
    expect(reportForOutcome('closed', SLOW_RENDER_MS)).toBe('Chart open: closed before it rendered');
  });

  it('always reports a timeout', () => {
    expect(reportForOutcome('timeout', 0)).toBe('Chart open: nothing rendered in time');
  });
});

describe('pending breadcrumb', () => {
  it('round-trips', () => {
    const pending = { startedAt: 42, context: CONTEXT };
    expect(decodePending(encodePending(pending))).toEqual(pending);
  });

  it('decodes garbage as nothing pending', () => {
    expect(decodePending(null)).toBeNull();
    expect(decodePending('not json')).toBeNull();
    expect(decodePending('{"startedAt":"soon"}')).toBeNull();
    expect(decodePending('{"startedAt":1}')).toBeNull();
  });
});

describe('describeOpen', () => {
  it('lists the context one field per line', () => {
    expect(describeOpen(CONTEXT, { elapsedMs: 8000, dom: 'pages=0 rows=0' })).toBe(
      'format: barstock\ntitle: Monday Comes too Early\nchars: 2393\nviewport: 1280x720\nscreen: 1440x900\ndpr: 1\nelapsedMs: 8000\ndom: pages=0 rows=0',
    );
  });

  it('leaves out a title it was not given', () => {
    expect(describeOpen({ ...CONTEXT, title: undefined }, {})).not.toContain('title');
  });
});

describe('createChartOpenWatch', () => {
  it('reports nothing for an open that renders promptly, and clears the breadcrumb', () => {
    const h = harness();
    h.watch.begin(CONTEXT);
    expect(h.stored()).not.toBeNull();
    expect(h.timerMs()).toBe(RENDER_TIMEOUT_MS);
    h.advance(200);
    h.watch.rendered();
    expect(h.reports).toEqual([]);
    expect(h.stored()).toBeNull();
    expect(h.timerMs()).toBeNull();
  });

  it('reports an open that renders nothing before the timeout, with what the page held', () => {
    const h = harness();
    h.watch.begin(CONTEXT);
    h.advance(RENDER_TIMEOUT_MS);
    h.fireTimer();
    expect(h.reports).toHaveLength(1);
    expect(h.reports[0].message).toBe('Chart open: nothing rendered in time');
    expect(h.reports[0].detail).toContain('title: Monday Comes too Early');
    expect(h.reports[0].detail).toContain(`elapsedMs: ${RENDER_TIMEOUT_MS}`);
    expect(h.reports[0].detail).toContain('dom: pages=0 rows=0');
    expect(h.stored()).toBeNull();
  });

  it('reports a render that arrives after the timeout as slow, with the full wait', () => {
    const h = harness();
    h.watch.begin(CONTEXT);
    h.advance(RENDER_TIMEOUT_MS);
    h.fireTimer();
    h.advance(4000);
    h.watch.rendered();
    expect(h.reports.map((r) => r.message)).toEqual([
      'Chart open: nothing rendered in time',
      'Chart open: slow render',
    ]);
    expect(h.reports[1].detail).toContain(`elapsedMs: ${RENDER_TIMEOUT_MS + 4000}`);
  });

  it('reports a viewer closed after a wait with nothing rendered', () => {
    const h = harness();
    h.watch.begin(CONTEXT);
    h.advance(SLOW_RENDER_MS + 500);
    h.watch.closed();
    expect(h.reports.map((r) => r.message)).toEqual(['Chart open: closed before it rendered']);
    expect(h.stored()).toBeNull();
    expect(h.timerMs()).toBeNull();
  });

  it('does not report the close twice once the timeout has', () => {
    const h = harness();
    h.watch.begin(CONTEXT);
    h.advance(RENDER_TIMEOUT_MS);
    h.fireTimer();
    h.advance(1000);
    h.watch.closed();
    expect(h.reports).toHaveLength(1);
  });

  it('ignores rendered and closed when nothing is opening', () => {
    const h = harness();
    h.watch.rendered();
    h.watch.closed();
    expect(h.reports).toEqual([]);
  });

  it('lets a second open replace the first without a report', () => {
    const h = harness();
    h.watch.begin(CONTEXT);
    h.advance(SLOW_RENDER_MS + 1);
    h.watch.begin({ ...CONTEXT, title: 'Be Nice' });
    h.advance(100);
    h.watch.rendered();
    expect(h.reports).toEqual([]);
  });

  it('reports a breadcrumb left by an earlier visit, once', () => {
    const h = harness(encodePending({ startedAt: 5, context: CONTEXT }));
    h.watch.reportStale();
    h.watch.reportStale();
    expect(h.reports).toHaveLength(1);
    expect(h.reports[0].message).toBe('Chart open: the last visit ended before the chart rendered');
    expect(h.reports[0].detail).toContain('title: Monday Comes too Early');
    expect(h.stored()).toBeNull();
  });

  it('has nothing stale to report on a clean start', () => {
    const h = harness();
    h.watch.reportStale();
    expect(h.reports).toEqual([]);
  });

  it('still reports a timeout when storage is blocked', () => {
    const reports: string[] = [];
    let fire: (() => void) | null = null;
    const watch = createChartOpenWatch({
      report: (message) => { reports.push(message); },
      now: () => 0,
      load: () => { throw new Error('storage blocked'); },
      save: () => { throw new Error('storage blocked'); },
      setTimer: (fn) => { fire = fn; return 1; },
      clearTimer: () => { fire = null; },
      probe: () => '',
    });
    watch.begin(CONTEXT);
    (fire as (() => void) | null)?.();
    expect(reports).toEqual(['Chart open: nothing rendered in time']);
  });

  it('never throws when a dependency does', () => {
    const h = harness();
    const watch = createChartOpenWatch({
      report: () => { throw new Error('reporter down'); },
      now: () => 0,
      load: () => { throw new Error('storage blocked'); },
      save: () => { throw new Error('storage blocked'); },
      setTimer: () => { throw new Error('no timers'); },
      clearTimer: () => { throw new Error('no timers'); },
      probe: () => { throw new Error('no dom'); },
    });
    expect(() => {
      watch.begin(CONTEXT);
      watch.rendered();
      watch.closed();
      watch.reportStale();
    }).not.toThrow();
    expect(h.reports).toEqual([]);
  });
});
