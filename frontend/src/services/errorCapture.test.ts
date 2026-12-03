// Tests for the pure decision logic + capture engine in errorCapture.ts (#289).
//
// The browser wiring (initErrorCapture / window listeners) is a thin shell and
// deliberately untested; everything that decides — dedupe, rate limit, queue
// bounds, reentrancy, offline queueing — is driven here through injected deps.

import { describe, it, expect } from 'vitest';
import {
  MAX_MESSAGE_LEN,
  MAX_STACK_LEN,
  MAX_REPORTS_PER_SESSION,
  MIN_INTERVAL_MS,
  MAX_QUEUE_ENTRIES,
  initialCaptureState,
  truncate,
  dedupeKey,
  evaluateReport,
  buildReport,
  boundQueue,
  decodeQueue,
  describeRejectionReason,
  isIgnorableError,
  shouldReportFromHost,
  createErrorCapture,
  type CaptureDeps,
  type ErrorReport,
} from './errorCapture';

function report(overrides: Partial<ErrorReport> = {}): ErrorReport {
  return {
    message: 'boom',
    source: 'test',
    url: 'https://example.test/x',
    userAgent: 'ua',
    clientTimestamp: '2026-08-08T00:00:00.000Z',
    ...overrides,
  };
}

describe('truncate / buildReport', () => {
  it('truncates message to MAX_MESSAGE_LEN and stack to MAX_STACK_LEN', () => {
    const r = buildReport({
      message: 'm'.repeat(MAX_MESSAGE_LEN + 50),
      stack: 's'.repeat(MAX_STACK_LEN + 50),
      source: 'test',
      url: 'u',
      userAgent: 'ua',
      now: new Date('2026-08-08T00:00:00Z'),
    });
    expect(r.message).toHaveLength(MAX_MESSAGE_LEN);
    expect(r.stack).toHaveLength(MAX_STACK_LEN);
  });

  it('leaves short strings alone', () => {
    expect(truncate('abc', 10)).toBe('abc');
  });

  it('stringifies non-string messages and never emits empty', () => {
    expect(buildReport({ message: 42, source: 's', url: 'u', userAgent: 'a', now: new Date() }).message).toBe('42');
    expect(buildReport({ message: '', source: 's', url: 'u', userAgent: 'a', now: new Date() }).message).toBe(
      '(empty message)',
    );
  });

  it('omits uid/stack/appVersion/build when absent, includes them when present', () => {
    const bare = buildReport({ message: 'x', source: 's', url: 'u', userAgent: 'a', now: new Date() });
    expect(bare.uid).toBeUndefined();
    expect(bare.stack).toBeUndefined();
    expect(bare.build).toBeUndefined();
    const full = buildReport({
      message: 'x',
      stack: 'st',
      source: 's',
      url: 'u',
      userAgent: 'a',
      uid: 'user1',
      appVersion: 'v9',
      build: 'abc1234@2026-09-16T00:00',
      now: new Date(),
    });
    expect(full.uid).toBe('user1');
    expect(full.stack).toBe('st');
    expect(full.appVersion).toBe('v9');
    expect(full.build).toBe('abc1234@2026-09-16T00:00');
  });

  it('#547: truncates build to 40 chars', () => {
    const r = buildReport({
      message: 'x', source: 's', url: 'u', userAgent: 'a', now: new Date(),
      build: 'x'.repeat(100),
    });
    expect(r.build?.length).toBe(40);
  });

  it('stamps clientTimestamp from the injected clock in ISO UTC', () => {
    const r = buildReport({ message: 'x', source: 's', url: 'u', userAgent: 'a', now: new Date(1754600000000) });
    expect(r.clientTimestamp).toBe(new Date(1754600000000).toISOString());
  });
});

describe('evaluateReport (dedupe + rate limit)', () => {
  it('allows a fresh report and records it', () => {
    const d = evaluateReport(initialCaptureState(), 'k1', 1000);
    expect(d.allowed).toBe(true);
    expect(d.next.count).toBe(1);
    expect(d.next.seen.has('k1')).toBe(true);
  });

  it('drops an identical key for the whole session', () => {
    const first = evaluateReport(initialCaptureState(), 'k1', 1000);
    const dup = evaluateReport(first.next, 'k1', 1000 + MIN_INTERVAL_MS * 10);
    expect(dup.allowed).toBe(false);
    expect(dup.allowed === false && dup.reason).toBe('duplicate');
    expect(dup.next.count).toBe(1); // drop does not consume budget
  });

  it('drops distinct reports inside the minimum interval', () => {
    const first = evaluateReport(initialCaptureState(), 'k1', 1000);
    const tooSoon = evaluateReport(first.next, 'k2', 1000 + MIN_INTERVAL_MS - 1);
    expect(tooSoon.allowed).toBe(false);
    expect(tooSoon.allowed === false && tooSoon.reason).toBe('too-soon');
    const okLater = evaluateReport(first.next, 'k2', 1000 + MIN_INTERVAL_MS);
    expect(okLater.allowed).toBe(true);
  });

  it('caps at MAX_REPORTS_PER_SESSION distinct reports', () => {
    let state = initialCaptureState();
    let t = 0;
    for (let i = 0; i < MAX_REPORTS_PER_SESSION; i++) {
      t += MIN_INTERVAL_MS;
      const d = evaluateReport(state, `k${i}`, t);
      expect(d.allowed).toBe(true);
      state = d.next;
    }
    const over = evaluateReport(state, 'k-over', t + MIN_INTERVAL_MS);
    expect(over.allowed).toBe(false);
    expect(over.allowed === false && over.reason).toBe('session-cap');
  });

  it('does not mutate the input state', () => {
    const state = initialCaptureState();
    evaluateReport(state, 'k1', 1000);
    expect(state.count).toBe(0);
    expect(state.seen.size).toBe(0);
  });
});

describe('dedupeKey', () => {
  it('differs when stack differs, matches when identical', () => {
    expect(dedupeKey('m', 'a')).not.toBe(dedupeKey('m', 'b'));
    expect(dedupeKey('m', 'a')).toBe(dedupeKey('m', 'a'));
    expect(dedupeKey('m', undefined)).toBe(dedupeKey('m', undefined));
  });
});

describe('boundQueue / decodeQueue', () => {
  it('caps the queue at MAX_QUEUE_ENTRIES, dropping oldest', () => {
    let q: ErrorReport[] = [];
    for (let i = 0; i < MAX_QUEUE_ENTRIES + 5; i++) {
      q = boundQueue(q, report({ message: `m${i}` }));
    }
    expect(q).toHaveLength(MAX_QUEUE_ENTRIES);
    expect(q[0].message).toBe('m5'); // oldest five dropped
    expect(q[q.length - 1].message).toBe(`m${MAX_QUEUE_ENTRIES + 4}`);
  });

  it('decodes a round-trip and tolerates garbage', () => {
    const q = [report({ message: 'a' }), report({ message: 'b' })];
    expect(decodeQueue(JSON.stringify(q)).map((e) => e.message)).toEqual(['a', 'b']);
    expect(decodeQueue(null)).toEqual([]);
    expect(decodeQueue('not json {{{')).toEqual([]);
    expect(decodeQueue('{"a":1}')).toEqual([]);
    expect(decodeQueue('[1, null, {"message":"ok"}]').map((e) => e.message)).toEqual(['ok']);
  });
});

describe('describeRejectionReason', () => {
  it('handles Error, string, object, and circular reasons', () => {
    const err = new Error('nope');
    expect(describeRejectionReason(err)).toEqual({ message: 'nope', stack: err.stack });
    expect(describeRejectionReason('plain').message).toBe('plain');
    expect(describeRejectionReason({ code: 7 }).message).toContain('"code":7');
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(describeRejectionReason(circular).message).toContain('unserializable');
  });
});

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

function makeDeps(overrides: Partial<CaptureDeps> = {}): {
  deps: CaptureDeps;
  sent: ErrorReport[];
  stored: { queue: ErrorReport[] };
  tracked: Array<{ event: string; params: Record<string, string> }>;
} {
  const sent: ErrorReport[] = [];
  const stored = { queue: [] as ErrorReport[] };
  const tracked: Array<{ event: string; params: Record<string, string> }> = [];
  let t = 0;
  const deps: CaptureDeps = {
    send: async (r) => {
      sent.push(r);
    },
    loadQueue: () => stored.queue,
    saveQueue: (q) => {
      stored.queue = q;
    },
    getUid: () => null,
    // Each call advances past the min interval so rate limiting never bites
    // unless a test overrides now().
    now: () => new Date((t += MIN_INTERVAL_MS)),
    url: () => 'https://app.test/route',
    userAgent: () => 'test-agent',
    track: (event, params) => {
      tracked.push({ event, params });
    },
    ...overrides,
  };
  return { deps, sent, stored, tracked };
}

const flushMicrotasks = () => new Promise((r) => setTimeout(r, 0));

describe('createErrorCapture engine', () => {
  it('sends a report with uid and mirrors a client_error event to GA4', async () => {
    const { deps, sent, tracked } = makeDeps({ getUid: () => 'uid-1' });
    const cap = createErrorCapture(deps);
    cap.capture('kaboom', 'stack-here', 'window.onerror');
    await flushMicrotasks();
    expect(sent).toHaveLength(1);
    expect(sent[0].message).toBe('kaboom');
    expect(sent[0].uid).toBe('uid-1');
    expect(sent[0].source).toBe('window.onerror');
    expect(tracked).toEqual([
      { event: 'client_error', params: { message: 'kaboom', source: 'window.onerror' } },
    ]);
  });

  it('#547: carries the injected build id onto every sent report', async () => {
    const { deps, sent } = makeDeps({ build: 'abc1234@2026-09-16T00:00' });
    const cap = createErrorCapture(deps);
    cap.capture('kaboom', undefined, 'test');
    await flushMicrotasks();
    expect(sent[0].build).toBe('abc1234@2026-09-16T00:00');
  });

  it('reentrancy: an error raised by the GA4 mirror does not recurse or throw', async () => {
    const { deps, sent } = makeDeps();
    let calls = 0;
    deps.track = () => {
      calls++;
      // Simulate our own reporting path throwing — must be swallowed, and a
      // capture() from inside the capture window must be dropped.
      cap.capture('recursive', undefined, 'test');
      throw new Error('mirror blew up');
    };
    const cap = createErrorCapture(deps);
    expect(() => cap.capture('original', undefined, 'test')).not.toThrow();
    await flushMicrotasks();
    expect(calls).toBe(1); // the nested capture never reached the mirror
    expect(sent.map((r) => r.message)).not.toContain('recursive');
  });

  it('queues on send failure, bounded, and flushes when back online', async () => {
    const { deps, stored } = makeDeps();
    let online = false;
    const delivered: ErrorReport[] = [];
    deps.send = async (r) => {
      if (!online) throw new Error('offline');
      delivered.push(r);
    };
    const cap = createErrorCapture(deps);
    cap.capture('lost-1', undefined, 'test');
    cap.capture('lost-2', undefined, 'test');
    await flushMicrotasks();
    expect(stored.queue.map((r) => r.message)).toEqual(['lost-1', 'lost-2']);

    online = true;
    await cap.flushQueue();
    expect(delivered.map((r) => r.message)).toEqual(['lost-1', 'lost-2']);
    expect(stored.queue).toEqual([]);
  });

  it('flushQueue stops on first failure and keeps the remainder', async () => {
    const { deps, stored } = makeDeps();
    stored.queue = [report({ message: 'q1' }), report({ message: 'q2' }), report({ message: 'q3' })];
    let sends = 0;
    deps.send = async () => {
      sends++;
      if (sends >= 2) throw new Error('down again');
    };
    const cap = createErrorCapture(deps);
    await cap.flushQueue();
    expect(stored.queue.map((r) => r.message)).toEqual(['q2', 'q3']);
  });

  it('dedupes identical message+stack within the session', async () => {
    const { deps, sent } = makeDeps();
    const cap = createErrorCapture(deps);
    cap.capture('same', 'stack', 'test');
    cap.capture('same', 'stack', 'test');
    cap.capture('same', 'other-stack', 'test'); // different stack → distinct
    await flushMicrotasks();
    expect(sent).toHaveLength(2);
  });

  it('enforces the session cap through the engine', async () => {
    const { deps, sent } = makeDeps();
    const cap = createErrorCapture(deps);
    for (let i = 0; i < MAX_REPORTS_PER_SESSION + 5; i++) {
      cap.capture(`distinct-${i}`, undefined, 'test');
    }
    await flushMicrotasks();
    expect(sent).toHaveLength(MAX_REPORTS_PER_SESSION);
  });

  it('never throws when every dependency throws', () => {
    const boom = () => {
      throw new Error('dep exploded');
    };
    const cap = createErrorCapture({
      send: async () => boom(),
      loadQueue: boom,
      saveQueue: boom,
      getUid: boom,
      now: boom as unknown as () => Date,
      url: boom,
      userAgent: boom,
      track: boom,
    });
    expect(() => cap.capture('x', undefined, 'test')).not.toThrow();
    expect(() =>
      cap.handleWindowError({ message: 'y', error: new Error('y') } as unknown as ErrorEvent),
    ).not.toThrow();
    expect(() =>
      cap.handleRejection({ reason: new Error('z') } as unknown as PromiseRejectionEvent),
    ).not.toThrow();
    expect(() => cap.reportBoundaryError(new Error('w'), '<App/>')).not.toThrow();
  });

  it('reportBoundaryError appends the component stack', async () => {
    const { deps, sent } = makeDeps();
    const cap = createErrorCapture(deps);
    const err = new Error('render blew up');
    cap.reportBoundaryError(err, '\n  at Song\n  at App');
    await flushMicrotasks();
    expect(sent).toHaveLength(1);
    expect(sent[0].source).toBe('boundary');
    expect(sent[0].stack).toContain('Component stack:');
    expect(sent[0].stack).toContain('at Song');
  });

  it('handleWindowError falls back to filename:line:col when no Error object', async () => {
    const { deps, sent } = makeDeps();
    const cap = createErrorCapture(deps);
    cap.handleWindowError({
      message: 'Script error.',
      filename: 'https://x/app.js',
      lineno: 10,
      colno: 5,
    } as unknown as ErrorEvent);
    await flushMicrotasks();
    expect(sent[0].message).toBe('Script error.');
    expect(sent[0].stack).toBe('at https://x/app.js:10:5');
  });

  it('save-queue failure while offline is swallowed', async () => {
    const { deps } = makeDeps();
    deps.send = async () => {
      throw new Error('offline');
    };
    deps.saveQueue = () => {
      throw new Error('quota exceeded');
    };
    const cap = createErrorCapture(deps);
    expect(() => cap.capture('x', undefined, 'test')).not.toThrow();
    await flushMicrotasks(); // the async .catch path must also swallow
  });

  it('uid getter failure degrades to anonymous, not a drop', async () => {
    const { deps, sent } = makeDeps({
      getUid: () => {
        throw new Error('auth not ready');
      },
    });
    const cap = createErrorCapture(deps);
    cap.capture('anon', undefined, 'test');
    await flushMicrotasks();
    expect(sent).toHaveLength(1);
    expect(sent[0].uid).toBeUndefined();
  });
});

describe('isIgnorableError / shouldReportFromHost', () => {
  it('matches both ResizeObserver loop variants', () => {
    expect(isIgnorableError('ResizeObserver loop completed with undelivered notifications.')).toBe(true);
    expect(isIgnorableError('ResizeObserver loop limit exceeded')).toBe(true);
  });

  it('does not match real errors, including ones that merely mention ResizeObserver', () => {
    expect(isIgnorableError('boom')).toBe(false);
    expect(isIgnorableError("TypeError: Cannot read properties of undefined (reading 'x')")).toBe(false);
    expect(isIgnorableError('failed to construct ResizeObserver loop completed')).toBe(false);
  });

  it('ignorable noise never reaches send or track and never consumes the session budget', async () => {
    const { deps, sent, tracked } = makeDeps();
    const cap = createErrorCapture(deps);
    cap.capture('ResizeObserver loop completed with undelivered notifications.', undefined, 'window.onerror');
    await flushMicrotasks();
    expect(sent).toHaveLength(0);
    expect(tracked).toHaveLength(0);
    expect(cap._getState().count).toBe(0);
    // A real error afterwards still goes out — the ignore is a skip, not a trip.
    cap.capture('boom', undefined, 'test');
    await flushMicrotasks();
    expect(sent).toHaveLength(1);
  });

  it('blocks localhost hosts and allows prod hosts', () => {
    expect(shouldReportFromHost('localhost')).toBe(false);
    expect(shouldReportFromHost('127.0.0.1')).toBe(false);
    expect(shouldReportFromHost('[::1]')).toBe(false);
    expect(shouldReportFromHost('www.musicforge.org')).toBe(true);
    expect(shouldReportFromHost('musicforge.fly.dev')).toBe(true);
  });
});
