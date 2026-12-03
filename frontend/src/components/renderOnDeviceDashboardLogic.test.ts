import { describe, expect, it } from 'vitest';
import {
  formatImportDuration,
  importRows,
  renderOnDevice,
  topFallbackReasons,
} from './renderOnDeviceDashboardLogic';
import type { TelemetryDoc } from './usageDashboardLogic';

const row = (event: TelemetryDoc['event'], iso: string, extra: Partial<TelemetryDoc> = {}): TelemetryDoc => ({
  event,
  receivedAt: new Date(iso),
  ...extra,
});

describe('renderOnDevice', () => {
  it('buckets by Pacific day across 5 pm Pacific', () => {
    // 2026-11-06 00:59 UTC = Nov 5 16:59 PST; 01:01 UTC = Nov 5 17:01 PST (still Nov 5);
    // 08:01 UTC = Nov 6 00:01 PST.
    const out = renderOnDevice([
      row('pdf_load_ok', '2026-11-06T00:59:00Z', { engravedHere: true }),
      row('pdf_load_ok', '2026-11-06T01:01:00Z', { engravedHere: true }),
      row('engrave_fallback', '2026-11-06T08:01:00Z', { reason: 'compile' }),
    ]);
    expect(out.days).toEqual([
      { day: '2026-11-06', engraved: 0, fallbacks: 1 },
      { day: '2026-11-05', engraved: 2, fallbacks: 0 },
    ]);
    expect(out.engraved).toBe(2);
    expect(out.fallbacks).toBe(1);
  });

  it('ignores server opens and other events', () => {
    const out = renderOnDevice([
      row('pdf_load_ok', '2026-11-06T18:00:00Z', { cached: 'false' }),
      row('song_open', '2026-11-06T18:00:00Z'),
    ]);
    expect(out.days).toEqual([]);
    expect(out.topReasons).toEqual([]);
  });
});

describe('topFallbackReasons', () => {
  it('ranks by count, ties by name, at most three', () => {
    const r = (reason: string) => ({ reason });
    const out = topFallbackReasons([
      r('compile'), r('no-include'), r('no-include'), r('timeout'), r('timeout'), r('crash'), r('compile'), r('load'),
    ]);
    expect(out).toEqual([
      { reason: 'compile', count: 2 },
      { reason: 'no-include', count: 2 },
      { reason: 'timeout', count: 2 },
    ]);
  });

  it('names a row without a reason unknown', () => {
    expect(topFallbackReasons([{}])).toEqual([{ reason: 'unknown', count: 1 }]);
  });
});

describe('importRows', () => {
  it('lists done and failed imports newest first with counts and duration', () => {
    const rows = importRows([
      row('bundle_import_done', '2026-11-06T18:00:00Z', {
        displayName: 'Chris', release: 'bundle-2', added: '845', revised: '0', skipped: '3', ms: '312000',
      }),
      row('bundle_import_failed', '2026-11-06T19:00:00Z', { uid: 'abcdefgh1234', release: 'bundle-2', errorKind: 'zip', ms: '40000' }),
      row('song_open', '2026-11-06T20:00:00Z'),
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ ok: false, person: 'User abcdefgh', errorKind: 'zip', ms: 40000 });
    expect(rows[1]).toMatchObject({ ok: true, person: 'Chris', release: 'bundle-2', added: 845, revised: 0, skipped: 3, ms: 312000 });
  });

  it('survives missing fields', () => {
    const [r] = importRows([row('bundle_import_done', '2026-11-06T18:00:00Z')]);
    expect(r).toMatchObject({ person: 'Unknown', release: '—', added: 0, ms: undefined });
  });
});

describe('formatImportDuration', () => {
  it('shows minutes and seconds', () => {
    expect(formatImportDuration(312000)).toBe('5 m 12 s');
    expect(formatImportDuration(40000)).toBe('40 s');
    expect(formatImportDuration(undefined)).toBe('—');
  });
});
