import { describe, it, expect } from 'vitest';
import { carriedPdf, filledScore, pdfHeadOf, pdfsToEvict, saveFailureOf, planMirrorSync, mirrorKeyOf, orderByPristineThenKey, PENDING_TTL_MS, isReleaseKey, releaseKeyOf } from './scoreMirrorLogic';
import type { StoredChart } from './driveTypes';
import type { MirrorHead, MirroredScore } from './scoreMirrorLogic';

const chart = (over: Partial<StoredChart>): StoredChart => ({
  id: 'f1', title: 'T', format: 'lilypond', updatedAt: '2026-01-01T00:00:00Z', createdAt: '2026-01-01T00:00:00Z', ...over,
});
const head = (over: Partial<MirrorHead>): MirrorHead => ({
  key: 'drv:f1', fileId: 'f1', version: '', updatedAt: '2026-01-01T00:00:00Z', ...over,
});

describe('planMirrorSync', () => {
  it('new, changed, unchanged, empty modifiedTime, gone', () => {
    const listed = [
      chart({ id: 'new' }),
      chart({ id: 'changed', updatedAt: '2026-02-01T00:00:00Z' }),
      chart({ id: 'same' }),
      chart({ id: 'empty', updatedAt: '' }),
      chart({ id: 'pdf', format: 'pdf-upload' }),
      chart({ id: 'bar', format: 'barstock', chartId: 'eric/bar' }),
    ];
    const heads = [
      head({ key: 'drv:changed', fileId: 'changed' }),
      head({ key: 'drv:same', fileId: 'same' }),
      head({ key: 'drv:empty', fileId: 'empty', updatedAt: '' }),
      head({ key: 'drv:gone', fileId: 'gone' }),
      head({ key: 'drv:bar', fileId: 'bar' }),
    ];
    const plan = planMirrorSync(listed, heads);
    expect(plan.fetch.map(c => c.id)).toEqual(['new', 'changed', 'empty']);
    expect(plan.drop).toEqual(['drv:gone']);
  });
});

describe('planMirrorSync pending heads', () => {
  const now = Date.parse('2026-11-06T12:00:00.000Z');
  const ago = (ms: number) => new Date(now - ms).toISOString();

  it('keeps a fresh pending head its listing lacks, drops one past the TTL, and drops a non-pending unlisted head', () => {
    const heads = [
      head({ key: 'drv:fresh', fileId: 'fresh', updatedAt: '', pendingSince: ago(PENDING_TTL_MS - 1000) }),
      head({ key: 'drv:stale', fileId: 'stale', updatedAt: '', pendingSince: ago(PENDING_TTL_MS + 1000) }),
      head({ key: 'drv:gone', fileId: 'gone' }),
    ];
    const plan = planMirrorSync([], heads, now);
    expect(plan.drop).toEqual(['drv:stale', 'drv:gone']);
    expect(plan.fetch).toEqual([]);
  });

  it('a pending head whose file is now listed is fetched (its fill clears pendingSince), never dropped', () => {
    const plan = planMirrorSync(
      [chart({ id: 'f1', updatedAt: '2026-11-06T12:00:05.000Z' })],
      [head({ updatedAt: '', pendingSince: ago(1000) })],
      now,
    );
    expect(plan.fetch.map(c => c.id)).toEqual(['f1']);
    expect(plan.drop).toEqual([]);
  });

  it('PENDING_TTL_MS is one hour', () => {
    expect(PENDING_TTL_MS).toBe(60 * 60 * 1000);
  });
});

describe('planMirrorSync key change', () => {
  it('drops a head written under another key for a listed file, and fetches it under drv:<id>', () => {
    const plan = planMirrorSync([chart({ id: 'f1', chartId: 'eric/x' })], [head({ key: 'eric/x', fileId: 'f1' })]);
    expect(plan.fetch.map(c => c.id)).toEqual(['f1']);
    expect(plan.drop).toEqual(['eric/x']);
  });
});

describe('release keys', () => {
  it('names a release score by its chart id', () => {
    expect(releaseKeyOf('neonscribe/all-of-me')).toBe('rel:neonscribe/all-of-me');
    expect(isReleaseKey('rel:neonscribe/all-of-me')).toBe(true);
    expect(isReleaseKey('drv:abc')).toBe(false);
  });

  it('never drops a release head, with an empty Drive listing or a full one', () => {
    const rel = head({ key: 'rel:neonscribe/all-of-me', fileId: '', version: 'a'.repeat(64), updatedAt: '' });
    const gone = head({ key: 'drv:gone', fileId: 'gone', updatedAt: 't1' });
    expect(planMirrorSync([], [rel, gone])).toEqual({ fetch: [], drop: ['drv:gone'] });
    expect(planMirrorSync([chart({ id: 'f1' })], [rel, gone])).toEqual({ fetch: [chart({ id: 'f1' })], drop: ['drv:gone'] });
  });
});

describe('mirrorKeyOf', () => {
  it('is drv:<id> always, chartId or not', () => {
    expect(mirrorKeyOf({ id: 'f9' })).toBe('drv:f9');
    expect(mirrorKeyOf({ id: 'f9', chartId: 'eric/x' } as { id: string })).toBe('drv:f9');
  });
});

describe('planMirrorSync duplicate chartId', () => {
  it('fetches and keeps both copies of one chart id (edited and pristine)', () => {
    const edited = chart({ id: 'f1', chartId: 'eric/x' });
    const pristine = chart({ id: 'f2', chartId: 'eric/x', sha256: 'h' });
    expect(planMirrorSync([edited, pristine], []).fetch.map(c => c.id)).toEqual(['f1', 'f2']);
    const heads = [head({ key: 'drv:f1', fileId: 'f1' }), head({ key: 'drv:f2', fileId: 'f2', version: 'h' })];
    expect(planMirrorSync([edited, pristine], heads)).toEqual({ fetch: [], drop: [] });
  });
});

describe('orderByPristineThenKey', () => {
  it('puts pristine copies first, then orders by key', () => {
    const got = orderByPristineThenKey([
      { key: 'drv:c', version: '' }, { key: 'drv:b', version: 'h' }, { key: 'drv:a', version: '' }, { key: 'drv:d', version: 'h2' },
    ]);
    expect(got.map(s => s.key)).toEqual(['drv:b', 'drv:d', 'drv:a', 'drv:c']);
  });
});

describe('filledScore (the Drive fill over what the mirror holds, Task 2.10)', () => {
  const fetched: MirroredScore = { key: 'drv:f1', chartId: 'eric/a', fileId: 'f1', form: 'lilypond', version: 'h-a', updatedAt: 'new', text: 'src' };
  const bundled: MirroredScore = { ...fetched, updatedAt: 'old', baseOctave: 1, release: 7, includeVersion: 'iv1' };
  it('keeps the bundle-written fields of a copy with the same version', () => {
    expect(filledScore(fetched, bundled)).toEqual({ ...fetched, baseOctave: 1, release: 7, includeVersion: 'iv1' });
  });
  it('drops them for another version, for an edited copy (no version), and with nothing mirrored', () => {
    expect(filledScore(fetched, { ...bundled, version: 'h-old' })).toEqual(fetched);
    expect(filledScore({ ...fetched, version: '' }, { ...bundled, version: '' })).toEqual({ ...fetched, version: '' });
    expect(filledScore(fetched, undefined)).toEqual(fetched);
  });
});

describe('pdfsToEvict (the saved mark)', () => {
  const rec = (fileId: string, lastUsedAt: number, pinnedAt?: number) => ({ fileId, lastUsedAt, ...(pinnedAt !== undefined ? { pinnedAt } : {}) });

  it('45 unsaved and 10 saved at max 40: the 5 oldest unsaved, never a saved one', () => {
    const unsaved = Array.from({ length: 45 }, (_, i) => rec(`u${i}`, 100 + i));
    const saved = Array.from({ length: 10 }, (_, i) => rec(`s${i}`, i, 1));
    expect(pdfsToEvict([...saved, ...unsaved], 40).sort()).toEqual(['u0', 'u1', 'u2', 'u3', 'u4']);
  });

  it('40 unsaved and 200 saved: nothing to evict', () => {
    const unsaved = Array.from({ length: 40 }, (_, i) => rec(`u${i}`, 100 + i));
    const saved = Array.from({ length: 200 }, (_, i) => rec(`s${i}`, i, 1));
    expect(pdfsToEvict([...saved, ...unsaved], 40)).toEqual([]);
  });

  it('a saved record older than every unsaved one is never returned', () => {
    const out = pdfsToEvict([rec('old-saved', 1, 5), rec('a', 10), rec('b', 20), rec('c', 30)], 2);
    expect(out).toEqual(['a']);
  });
});

describe('pdfHeadOf (the saved mark)', () => {
  it('copies pinnedAt and title, and prefers a stored bytes over the blob size', () => {
    const h = pdfHeadOf({ fileId: 'f', blob: new Blob(['abc']), lastUsedAt: 1, pinnedAt: 9, title: 'Wave', bytes: 77 });
    expect(h).toEqual({ fileId: 'f', bytes: 77, lastUsedAt: 1, pinnedAt: 9, title: 'Wave' });
  });
  it('falls back to the blob size and leaves absent fields out', () => {
    expect(pdfHeadOf({ fileId: 'f', blob: new Blob(['abc']), lastUsedAt: 1 })).toEqual({ fileId: 'f', bytes: 3, lastUsedAt: 1 });
  });
});

describe('saveFailureOf', () => {
  it('names a quota error, one carried as a cause, and everything else', () => {
    const quota = new DOMException('full', 'QuotaExceededError');
    expect(saveFailureOf(quota)).toBe('quota');
    expect(saveFailureOf(new Error('wrapped', { cause: quota }))).toBe('quota');
    expect(saveFailureOf(new Error('boom'))).toBe('failed');
    expect(saveFailureOf(undefined)).toBe('failed');
    expect(saveFailureOf(null)).toBe('failed');
  });
  it('does not loop on a cause that points back', () => {
    const a: { name: string; cause?: unknown } = { name: 'x' };
    a.cause = a;
    expect(saveFailureOf(a)).toBe('failed');
  });
});

describe('carriedPdf: a putPdf never unpins', () => {
  const blob = new Blob(['x']);
  it('an unmarked record over a saved one takes its mark and title', () => {
    expect(carriedPdf({ fileId: 'f', blob, lastUsedAt: 9 }, { fileId: 'f', blob, lastUsedAt: 1, pinnedAt: 5, title: 'T' }))
      .toEqual({ fileId: 'f', blob, lastUsedAt: 9, pinnedAt: 5, title: 'T' });
  });
  it('an incoming title wins over the held one', () => {
    expect(carriedPdf({ fileId: 'f', blob, lastUsedAt: 9, title: 'New' }, { fileId: 'f', blob, lastUsedAt: 1, pinnedAt: 5, title: 'Old' }))
      .toEqual({ fileId: 'f', blob, lastUsedAt: 9, pinnedAt: 5, title: 'New' });
  });
  it('a record that sets its own mark, or one with nothing held, is written as given', () => {
    const saved = { fileId: 'f', blob, lastUsedAt: 9, pinnedAt: 9 };
    expect(carriedPdf(saved, { fileId: 'f', blob, lastUsedAt: 1, pinnedAt: 5, title: 'T' })).toBe(saved);
    const plain = { fileId: 'f', blob, lastUsedAt: 9 };
    expect(carriedPdf(plain, undefined)).toBe(plain);
  });
  it('over an unsaved record with no title it stays unmarked', () => {
    expect(carriedPdf({ fileId: 'f', blob, lastUsedAt: 9 }, { fileId: 'f', blob, lastUsedAt: 1 })).toEqual({ fileId: 'f', blob, lastUsedAt: 9 });
  });
});
