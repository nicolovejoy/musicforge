import 'fake-indexeddb/auto';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createScoreMirror, InMemoryScoreMirror, MIRROR_PDF_MAX_ENTRIES, saveFailureOf } from './scoreMirror';
import type { MirroredScore, ScoreMirror } from './scoreMirror';
import { keptChartsRecord, keptCollectionsRecord } from './keptListingLogic';
import type { StoredChart } from './driveTypes';
import { parseCoreForm } from '@/lib/coreForm';
import type { CoreForm } from '@/lib/coreForm';
import canthelp from '@/lib/__fixtures__/coreForms/canthelp.json';

const score = (key: string, over: Partial<MirroredScore> = {}): MirroredScore => ({
  key, fileId: `file-${key}`, form: 'lilypond', version: 'abc', updatedAt: '2026-01-01T00:00:00Z', text: `\\score ${key}`, ...over,
});
const pdf = (fileId: string, lastUsedAt: number) => ({ fileId, blob: new Blob([fileId]), lastUsedAt });

afterEach(() => { vi.unstubAllGlobals(); });

describe('score mirror', () => {
  it('round-trip scores, include set and a PDF through fake-indexeddb', async () => {
    const m = createScoreMirror('rt-' + Math.random());
    await m.putScores([score('a'), score('b', { baseOctave: 1, release: 3 })]);
    expect(await m.getScore('a')).toEqual(score('a'));
    expect((await m.getScore('b'))?.baseOctave).toBe(1);
    expect(await m.getScore('zzz')).toBeUndefined();
    expect((await m.listHeads()).map(h => h.key).sort()).toEqual(['a', 'b']);
    expect((await m.listHeads())[0]).toEqual({ key: 'a', fileId: 'file-a', version: 'abc', updatedAt: '2026-01-01T00:00:00Z' });
    await m.deleteScores(['a']);
    expect(await m.getScore('a')).toBeUndefined();

    await m.putInclude({ includeVersion: 'v1', release: 2, files: { 'x.ily': 'body' } });
    expect(await m.getInclude('v1')).toEqual({ includeVersion: 'v1', release: 2, files: { 'x.ily': 'body' } });
    expect(await m.getInclude('nope')).toBeUndefined();

    await m.putPdf(pdf('p1', 5));
    const got = await m.getPdf('p1');
    expect(got?.fileId).toBe('p1');
    expect(got?.blob.size).toBe(2);
    expect(await m.getPdf('none')).toBeUndefined();
  });

  async function findByChartIdCheck(m: ScoreMirror) {
    await m.putScores([
      score('drv:f3', { fileId: 'f3', chartId: 'eric/x', version: '' }),
      score('drv:f2', { fileId: 'f2', chartId: 'eric/x', version: 'h' }),
      score('drv:f1', { fileId: 'f1', chartId: 'eric/x', version: '' }),
      score('drv:f4', { fileId: 'f4', chartId: 'eric/y', version: 'h' }),
      score('drv:f5', { fileId: 'f5' }),
    ]);
    expect((await m.findByChartId('eric/x')).map(s => s.key)).toEqual(['drv:f2', 'drv:f1', 'drv:f3']);
    expect((await m.findByChartId('eric/x'))[0]).toEqual(score('drv:f2', { fileId: 'f2', chartId: 'eric/x', version: 'h' }));
    expect(await m.findByChartId('nobody')).toEqual([]);
    // Two copies of one chart id are two scores: both listed as heads.
    expect((await m.listHeads()).filter(h => ['drv:f1', 'drv:f2', 'drv:f3'].includes(h.key))).toHaveLength(3);
  }

  it('findByChartId returns every copy, pristine first, through fake-indexeddb', async () => {
    await findByChartIdCheck(createScoreMirror('fbc-' + Math.random()));
  });

  it('InMemoryScoreMirror.findByChartId applies the same order', async () => {
    await findByChartIdCheck(new InMemoryScoreMirror());
  });

  async function evictionCheck(m: ScoreMirror) {
    for (let i = 0; i < MIRROR_PDF_MAX_ENTRIES; i++) await m.putPdf(pdf(`p${i}`, i + 1));
    await m.putPdf(pdf('extra', 1000));
    expect(await m.getPdf('p0')).toBeUndefined();
    expect(await m.getPdf('p1')).toBeDefined();
    expect(await m.getPdf('extra')).toBeDefined();
  }

  it('putPdf evicts the least recently used past the cap', async () => {
    await evictionCheck(createScoreMirror('lru-' + Math.random()));
  });

  it('InMemoryScoreMirror applies the same LRU rule', async () => {
    await evictionCheck(new InMemoryScoreMirror());
  });

  it('createScoreMirror resolves to a no-op mirror when indexedDB is unavailable', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const m = createScoreMirror('none');
    await expect(m.putScores([score('a')])).resolves.toBeUndefined();
    expect(await m.getScore('a')).toBeUndefined();
    expect(await m.listHeads()).toEqual([]);
    expect(await m.findByChartId('x')).toEqual([]);
    await expect(m.putPdf(pdf('p', 1))).resolves.toBeUndefined();
    expect(await m.getPdf('p')).toBeUndefined();
  });
});

describe('deletePdf: a kept PDF goes when its Drive file does', () => {
  async function deleteCheck(m: ScoreMirror) {
    await m.putPdf(pdf('p1', 1));
    await m.putPdf(pdf('p2', 2));
    await m.deletePdf('p1');
    expect(await m.getPdf('p1')).toBeUndefined();
    expect(await m.getPdf('p2')).toBeDefined();
    await expect(m.deletePdf('never-held')).resolves.toBeUndefined();
  }
  it('through fake-indexeddb', async () => { await deleteCheck(createScoreMirror('pdfs-' + Math.random())); });
  it('InMemoryScoreMirror applies the same rule', async () => { await deleteCheck(new InMemoryScoreMirror()); });
  it('resolves with no IndexedDB', async () => {
    vi.stubGlobal('indexedDB', undefined);
    await expect(createScoreMirror('none-pdfs').deletePdf('p')).resolves.toBeUndefined();
  });
});

describe('fillScore: the Drive fill reads and writes in one step (Task 2.10)', () => {
  it.each([
    ['fake-indexeddb', () => createScoreMirror('fill-' + Math.random())],
    ['in memory', () => new InMemoryScoreMirror()],
  ] as Array<[string, () => ScoreMirror]>)('%s: a same-version copy keeps its bundle fields, another version loses them', async (_name, make) => {
    const m = make();
    await m.putScores([score('a', { baseOctave: 1, release: 3, includeVersion: 'iv1' })]);
    await m.fillScore(score('a', { updatedAt: '2026-02-01T00:00:00Z' }));
    expect(await m.getScore('a')).toEqual(score('a', { updatedAt: '2026-02-01T00:00:00Z', baseOctave: 1, release: 3, includeVersion: 'iv1' }));
    await m.fillScore(score('a', { version: 'def', text: 'new text' }));
    expect(await m.getScore('a')).toEqual(score('a', { version: 'def', text: 'new text' }));
    await m.fillScore(score('b'));
    expect(await m.getScore('b')).toEqual(score('b'));
  });
});

describe('heads carry the include version', () => {
  it.each([
    ['fake-indexeddb', () => createScoreMirror('headiv-' + Math.random())],
    ['in memory', () => new InMemoryScoreMirror()],
  ] as Array<[string, () => ScoreMirror]>)('%s: a head carries the score\'s includeVersion, and a score without one has no such key', async (_name, make) => {
    const m = make();
    await m.putScores([score('a', { includeVersion: 'v1' }), score('b')]);
    const heads = await m.listHeads();
    expect(heads.find(h => h.key === 'a')?.includeVersion).toBe('v1');
    expect(heads.find(h => h.key === 'b')).not.toHaveProperty('includeVersion');
  });
});

describe('pending scores (a bundle import ahead of Drive)', () => {
  it.each([
    ['fake-indexeddb', () => createScoreMirror('pend-' + Math.random())],
    ['in memory', () => new InMemoryScoreMirror()],
  ] as Array<[string, () => ScoreMirror]>)('%s: listHeads returns pendingSince; the fill of the listed file clears it', async (_name, make) => {
    const m = make();
    const since = '2026-11-06T12:00:00.000Z';
    await m.putScores([score('a', { updatedAt: '', pendingSince: since, release: 4 }), score('b')]);
    const heads = await m.listHeads();
    expect(heads.find(h => h.key === 'a')).toEqual({ key: 'a', fileId: 'file-a', version: 'abc', updatedAt: '', pendingSince: since });
    expect(heads.find(h => h.key === 'b')).not.toHaveProperty('pendingSince');
    await m.fillScore(score('a', { updatedAt: '2026-11-06T12:00:05.000Z' }));
    expect(await m.getScore('a')).toEqual(score('a', { updatedAt: '2026-11-06T12:00:05.000Z', release: 4 }));
    expect((await m.listHeads()).find(h => h.key === 'a')).not.toHaveProperty('pendingSince');
  });
});

describe('putScoresIfUnchanged: a put guarded by what the caller saw', () => {
  it.each([
    ['fake-indexeddb', () => createScoreMirror('guard-' + Math.random())],
    ['in memory', () => new InMemoryScoreMirror()],
  ] as Array<[string, () => ScoreMirror]>)('%s: writes only keys still absent or still at the seen version and updatedAt', async (_name, make) => {
    const m = make();
    const T = '2026-01-01T00:00:00Z';
    // The caller saw: a and b absent, c and d at abc/T, e at abc/T.
    await m.putScores([score('b', { version: 'newer', text: 'sync' }), score('c'), score('d', { updatedAt: '2026-02-01T00:00:00Z' })]);
    // Meanwhile a sync stored b, rewrote d, and dropped e (never put here).
    const seed = (key: string) => score(key, { version: 'rel', text: `release ${key}` });
    const skipped = await m.putScoresIfUnchanged([
      { score: seed('a'), prior: null },
      { score: seed('b'), prior: null },
      { score: seed('c'), prior: { version: 'abc', updatedAt: T } },
      { score: seed('d'), prior: { version: 'abc', updatedAt: T } },
      { score: seed('e'), prior: { version: 'abc', updatedAt: T } },
    ]);
    expect([...skipped].sort()).toEqual(['b', 'd', 'e']);
    expect(await m.getScore('a')).toEqual(seed('a'));
    expect(await m.getScore('b')).toEqual(score('b', { version: 'newer', text: 'sync' }));
    expect(await m.getScore('c')).toEqual(seed('c'));
    expect(await m.getScore('d')).toEqual(score('d', { updatedAt: '2026-02-01T00:00:00Z' }));
    expect(await m.getScore('e')).toBeUndefined();
  });

  it.each([
    ['fake-indexeddb', () => createScoreMirror('guard-same-' + Math.random())],
    ['in memory', () => new InMemoryScoreMirror()],
  ] as Array<[string, () => ScoreMirror]>)('%s: a key a sync filled with the write\'s own version and updatedAt still takes the write', async (_name, make) => {
    const m = make();
    // The caller saw f absent; a sync then stored the same bytes without the bundle fields.
    await m.putScores([score('f', { version: 'rel', text: 'release f' })]);
    const write = score('f', { version: 'rel', text: 'release f', baseOctave: 1, release: 2 });
    expect(await m.putScoresIfUnchanged([{ score: write, prior: null }])).toEqual([]);
    expect(await m.getScore('f')).toEqual(write);
  });

  it('with no IndexedDB writes nothing and reports nothing stale', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const m = createScoreMirror('none-guard');
    expect(await m.putScoresIfUnchanged([{ score: score('a'), prior: null }])).toEqual([]);
    expect(await m.getScore('a')).toBeUndefined();
  });
});

describe('mergeScoreFields: an atomic, version-guarded merge', () => {
  async function mergeCheck(m: ScoreMirror) {
    await m.putScores([score('a'), score('b')]);
    // Both were read at version 'abc'; a sync stores new bytes for b before the merge lands, and c was deleted.
    await m.putScores([score('b', { version: 'new', text: 'new text' })]);
    const fields = { release: 2, includeVersion: 'inc-2', baseOctave: 1 };
    // The count is of merges applied: a only (#916).
    expect(await m.mergeScoreFields([
      { key: 'a', version: 'abc', fields },
      { key: 'b', version: 'abc', fields },
      { key: 'c', version: 'abc', fields },
    ])).toBe(1);
    expect(await m.mergeScoreFields([])).toBe(0);
    expect(await m.getScore('a')).toEqual(score('a', fields));
    expect(await m.getScore('b')).toEqual(score('b', { version: 'new', text: 'new text' }));
    expect(await m.getScore('c')).toBeUndefined();
  }
  it('through fake-indexeddb', async () => { await mergeCheck(createScoreMirror('merge-' + Math.random())); });
  it('InMemoryScoreMirror applies the same rule', async () => { await mergeCheck(new InMemoryScoreMirror()); });
  it('applies none with no IndexedDB', async () => {
    vi.stubGlobal('indexedDB', undefined);
    expect(await createScoreMirror('none-merge').mergeScoreFields([{ key: 'a', version: 'abc', fields: { release: 2 } }])).toBe(0);
  });
});

describe('strict: the reads and the merge a caller must not mistake for empty (#916)', () => {
  const failOnce = (method: 'get' | 'getAll' | 'put') =>
    vi.spyOn(IDBObjectStore.prototype, method).mockImplementationOnce(() => { throw new Error('disk'); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('the plain methods swallow a storage failure; the strict ones reject', async () => {
    const m = createScoreMirror('strict-' + Math.random());
    await m.putScores([score('a')]);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    failOnce('getAll');
    expect(await m.listHeads()).toEqual([]);
    failOnce('getAll');
    await expect(m.strict!.listHeads()).rejects.toThrow('disk');
    failOnce('get');
    expect(await m.getScore('a')).toBeUndefined();
    failOnce('get');
    await expect(m.strict!.getScore('a')).rejects.toThrow('disk');
    const merge = [{ key: 'a', version: 'abc', fields: { includeVersion: 'inc-2' } }];
    failOnce('put');
    expect(await m.mergeScoreFields(merge)).toBe(0);
    failOnce('put');
    await expect(m.strict!.mergeScoreFields(merge)).rejects.toThrow('disk');
    expect((await m.getScore('a'))!.includeVersion).toBeUndefined();
  });

  it('answers as the plain methods when storage works, a version-guarded skip included', async () => {
    const m = createScoreMirror('strict-' + Math.random());
    await m.putScores([score('a'), score('b', { version: 'new' })]);
    expect((await m.strict!.listHeads()).map((h) => h.key).sort()).toEqual(['a', 'b']);
    expect(await m.strict!.getScore('zzz')).toBeUndefined();
    const fields = { includeVersion: 'inc-2' };
    expect(await m.strict!.mergeScoreFields([{ key: 'a', version: 'abc', fields }, { key: 'b', version: 'abc', fields }])).toBe(1);
  });

  it('with no IndexedDB there is nothing to fail: empty answers, no rejection', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const m = createScoreMirror('strict-none');
    expect(await m.strict!.listHeads()).toEqual([]);
    expect(await m.strict!.getScore('a')).toBeUndefined();
    expect(await m.strict!.mergeScoreFields([{ key: 'a', version: 'abc', fields: {} }])).toBe(0);
  });
});

describe('forms store: a second database beside the mirror (#1087)', () => {
  const A = 'a'.repeat(64);
  const B = 'b'.repeat(64);
  const formOf = (sha: string): CoreForm => ({ ...parseCoreForm(canthelp)!, coreSha256: sha });

  const rawOpen = (name: string, upgrade?: (db: IDBDatabase) => void): Promise<IDBDatabase> =>
    new Promise((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => upgrade?.(req.result);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  const makeV1 = (db: IDBDatabase) => {
    db.createObjectStore('scores', { keyPath: 'key' }).createIndex('chartId', 'chartId');
    db.createObjectStore('includes', { keyPath: 'includeVersion' });
    db.createObjectStore('pdfs', { keyPath: 'fileId' });
  };
  const rawPut = (db: IDBDatabase, value: MirroredScore): Promise<void> =>
    new Promise((resolve, reject) => {
      const tx = db.transaction('scores', 'readwrite');
      tx.objectStore('scores').put(value);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

  it.each([
    ['fake-indexeddb', () => createScoreMirror('forms-' + Math.random())],
    ['in memory', () => new InMemoryScoreMirror()],
  ] as Array<[string, () => ScoreMirror]>)('%s: forms round-trip', async (_name, make) => {
    const m = make();
    await m.putForms([formOf(A), formOf(B)]);
    expect(await m.getForm(A)).toEqual(formOf(A));
    expect([...(await m.listFormKeys())].sort()).toEqual([A, B]);
    await m.deleteForms([A]);
    expect(await m.listFormKeys()).toEqual([B]);
    expect(await m.getForm(A)).toBeUndefined();
    expect(await m.getForm('c'.repeat(64))).toBeUndefined();
    await m.putForms([{ ...formOf(A), schema: 2 } as unknown as CoreForm]);
    expect(await m.getForm(A)).toBeUndefined();
  });

  it('a version-1 mirror with data opens unchanged, and forms land beside it', async () => {
    const name = 'forms-v1-' + Math.random();
    const raw = await rawOpen(name, makeV1);
    await rawPut(raw, score('a'));
    raw.close();
    const m = createScoreMirror(name);
    expect(await m.getScore('a')).toEqual(score('a'));
    await m.putForms([formOf(A)]);
    expect(await m.getForm(A)).toEqual(formOf(A));
    const check = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(name);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    expect(check.version).toBe(1);
    expect(check.objectStoreNames.contains('forms')).toBe(false);
    check.close();
  });

  it('an old tab\'s open connection blocks nothing', async () => {
    const name = 'forms-old-tab-' + Math.random();
    const raw = await rawOpen(name, makeV1);
    await rawPut(raw, score('a'));
    const m = createScoreMirror(name);
    expect(await m.getScore('a')).toEqual(score('a'));
    await m.putForms([formOf(A)]);
    expect(await m.getForm(A)).toEqual(formOf(A));
    raw.close();
  });

  it('with no IndexedDB the four methods answer empty and resolve', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const m = createScoreMirror('forms-none');
    await expect(m.putForms([formOf(A)])).resolves.toBeUndefined();
    expect(await m.getForm(A)).toBeUndefined();
    expect(await m.listFormKeys()).toEqual([]);
    await expect(m.deleteForms([A])).resolves.toBeUndefined();
  });
});

describe('deletePdfs: keepSaved leaves a copy saved offline at delete time', () => {
  const both = [
    ['fake-indexeddb', () => createScoreMirror('keep-saved-' + Math.random())],
    ['in memory', () => new InMemoryScoreMirror()],
  ] as Array<[string, () => ScoreMirror]>;

  it.each(both)('%s: with keepSaved a saved record stays and an unsaved one goes', async (_name, make) => {
    const m = make();
    await m.putPdf({ ...pdf('saved', 1), pinnedAt: 5, title: 'Fake Book' });
    await m.putPdf(pdf('plain', 2));
    await m.deletePdfs(['saved', 'plain', 'never-held'], { keepSaved: true });
    expect(await m.getPdf('saved')).toBeDefined();
    expect(await m.getPdf('plain')).toBeUndefined();
  });

  it.each(both)('%s: a copy pinned after it was listed survives a keepSaved delete', async (_name, make) => {
    const m = make();
    await m.putPdf(pdf('late', 1));
    await m.pinPdf('late', 'Late Chart', 9);
    await m.deletePdfs(['late'], { keepSaved: true });
    expect((await m.getPdf('late'))?.pinnedAt).toBe(9);
  });

  it.each(both)('%s: without opts every named record goes, saved or not', async (_name, make) => {
    const m = make();
    await m.putPdf({ ...pdf('saved', 1), pinnedAt: 5 });
    await m.putPdf(pdf('plain', 2));
    await m.deletePdfs(['saved', 'plain']);
    expect(await m.getPdf('saved')).toBeUndefined();
    expect(await m.getPdf('plain')).toBeUndefined();
  });
});

describe('the kept Drive listing and the PDF heads (offline PDFs)', () => {
  const chart: StoredChart = {
    id: 'f1', title: 'Autumn Leaves', format: 'pdf-upload', updatedAt: '2026-01-01T00:00:00Z', createdAt: '2026-01-01T00:00:00Z',
  } as StoredChart;
  const other: StoredChart = { ...chart, id: 'f2', title: 'Blue Monk' };
  const tables = [
    ['in memory', () => new InMemoryScoreMirror()],
    ['fake-indexeddb', () => createScoreMirror('listing-' + Math.random())],
  ] as Array<[string, () => ScoreMirror]>;

  it.each(tables)('%s: listPdfHeads lists each kept PDF without its blob', async (_name, make) => {
    const m = make();
    await m.putPdf({ fileId: 'p1', version: 'v1', blob: new Blob(['abc']), lastUsedAt: 7 });
    await m.putPdf(pdf('p2', 9));
    const heads = [...(await m.listPdfHeads())].sort((a, b) => a.fileId.localeCompare(b.fileId));
    expect(heads).toEqual([
      { fileId: 'p1', version: 'v1', bytes: 3, lastUsedAt: 7 },
      { fileId: 'p2', bytes: 2, lastUsedAt: 9 },
    ]);
    for (const h of heads) expect('blob' in h).toBe(false);
  });

  it.each(tables)('%s: the kept listing round-trips, replaces and keeps the two records apart', async (_name, make) => {
    const m = make();
    expect(await m.getKeptListing()).toEqual({});
    const first = keptChartsRecord('u1', [chart], 5);
    await m.putKeptListing(first);
    const got = await m.getKeptListing();
    expect(got.charts).toEqual(first);
    expect(got.collections).toBeUndefined();
    const second = keptChartsRecord('u1', [chart, other], 6);
    await m.putKeptListing(second);
    expect((await m.getKeptListing()).charts).toEqual(second);
    const coll = keptCollectionsRecord('u1', [], 7);
    await m.putKeptListing(coll);
    expect(await m.getKeptListing()).toEqual({ charts: second, collections: coll });
  });

  it.each(tables)('%s: clearKeptListing empties the listing and leaves PDFs and scores', async (_name, make) => {
    const m = make();
    await m.putScores([score('a')]);
    await m.putPdf(pdf('p1', 5));
    await m.putKeptListing(keptChartsRecord('u1', [chart], 5));
    await m.putKeptListing(keptCollectionsRecord('u1', [], 5));
    await m.clearKeptListing();
    expect(await m.getKeptListing()).toEqual({});
    expect((await m.getPdf('p1'))?.fileId).toBe('p1');
    expect(await m.getScore('a')).toEqual(score('a'));
  });

  it('opens the listing database on the first listing call, and the mirror stays at version 1', async () => {
    const name = 'listing-lazy-' + Math.random();
    const m = createScoreMirror(name);
    await m.getPdf('x');
    expect((await indexedDB.databases()).map(d => d.name)).not.toContain(`${name}-listing`);
    await m.getKeptListing();
    expect((await indexedDB.databases()).map(d => d.name)).toContain(`${name}-listing`);
    const own = (await indexedDB.databases()).find(d => d.name === name);
    expect(own?.version).toBe(1);
  });

  it('with no IndexedDB the four methods answer empty and resolve', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const m = createScoreMirror('listing-none');
    expect(await m.listPdfHeads()).toEqual([]);
    expect(await m.getKeptListing()).toEqual({});
    await expect(m.putKeptListing(keptChartsRecord('u1', [chart], 5))).resolves.toBeUndefined();
    await expect(m.clearKeptListing()).resolves.toBeUndefined();
  });
});

describe('the saved mark: savePdf, pinPdf, deletePdfs (offline PDFs)', () => {
  const tables = [
    ['in memory', () => new InMemoryScoreMirror()],
    ['fake-indexeddb', () => createScoreMirror('pinned-' + Math.random())],
  ] as Array<[string, () => ScoreMirror]>;

  it.each(tables)('%s: a saved PDF survives 41 further putPdf calls, which leave 40 unsaved', async (_name, make) => {
    const m = make();
    expect(await m.savePdf({ fileId: 'keep', blob: new Blob(['k']), lastUsedAt: 0, pinnedAt: 5, title: 'Keep' })).toBe('saved');
    expect((await m.getPdf('keep'))?.pinnedAt).toBe(5);
    for (let i = 0; i < 41; i++) await m.putPdf(pdf(`p${i}`, i + 1));
    expect((await m.getPdf('keep'))?.pinnedAt).toBe(5);
    const heads = await m.listPdfHeads();
    expect(heads.filter(h => h.pinnedAt === undefined)).toHaveLength(MIRROR_PDF_MAX_ENTRIES);
    expect(heads).toHaveLength(MIRROR_PDF_MAX_ENTRIES + 1);
  });

  it.each(tables)('%s: pinPdf marks a held copy without rewriting its bytes, and is false for an absent id', async (_name, make) => {
    const m = make();
    await m.putPdf({ fileId: 'f1', version: 'v', blob: new Blob(['wave!']), lastUsedAt: 3 });
    const before = await m.getPdf('f1');
    expect(await m.pinPdf('f1', 'Wave', 50)).toBe(true);
    const after = await m.getPdf('f1');
    expect(after?.pinnedAt).toBe(50);
    expect(after?.title).toBe('Wave');
    expect(after?.version).toBe('v');
    expect(after?.lastUsedAt).toBe(3);
    if (_name === 'in memory') expect(after?.blob).toBe(before?.blob);
    else expect(after?.blob.size).toBe(before?.blob.size);
    expect(await m.pinPdf('nope', 'X', 1)).toBe(false);
    expect(await m.getPdf('nope')).toBeUndefined();
  });

  it.each(tables)('%s: pinPdf on an already saved copy keeps its pinnedAt', async (_name, make) => {
    const m = make();
    await m.savePdf({ fileId: 'f1', blob: new Blob(['x']), lastUsedAt: 1, pinnedAt: 10, title: 'Old' });
    expect(await m.pinPdf('f1', 'New', 99)).toBe(true);
    expect((await m.getPdf('f1'))?.pinnedAt).toBe(10);
  });

  it.each(tables)('%s: listPdfHeads carries pinnedAt, title and bytes, and falls back to the blob size', async (_name, make) => {
    const m = make();
    await m.savePdf({ fileId: 'a', blob: new Blob(['abc']), lastUsedAt: 2, pinnedAt: 8, title: 'A', bytes: 1234 });
    await m.putPdf({ fileId: 'b', blob: new Blob(['abcd']), lastUsedAt: 3 });
    const heads = [...(await m.listPdfHeads())].sort((x, y) => x.fileId.localeCompare(y.fileId));
    expect(heads).toEqual([
      { fileId: 'a', bytes: 1234, lastUsedAt: 2, pinnedAt: 8, title: 'A' },
      { fileId: 'b', bytes: 4, lastUsedAt: 3 },
    ]);
  });

  it.each(tables)('%s: deletePdfs removes the named copies and nothing else', async (_name, make) => {
    const m = make();
    for (const id of ['a', 'b', 'c']) await m.putPdf(pdf(id, 1));
    await m.deletePdfs(['a', 'b', 'never-held']);
    expect(await m.getPdf('a')).toBeUndefined();
    expect(await m.getPdf('b')).toBeUndefined();
    expect(await m.getPdf('c')).toBeDefined();
    await expect(m.deletePdfs([])).resolves.toBeUndefined();
  });

  describe('savePdf classifies a failed write (fake-indexeddb)', () => {
    afterEach(() => { vi.restoreAllMocks(); });
    const saved = { fileId: 'q', blob: new Blob(['q']), lastUsedAt: 1, pinnedAt: 1 };

    it('QuotaExceededError is "quota"', async () => {
      const m = createScoreMirror('quota-' + Math.random());
      vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect(await m.savePdf(saved)).toBe('quota');
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it('any other error is "failed"', async () => {
      const m = createScoreMirror('failed-' + Math.random());
      vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new Error('boom'); });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect(await m.savePdf(saved)).toBe('failed');
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it('a transaction that aborts with a quota error is "quota"', async () => {
      const m = createScoreMirror('abort-' + Math.random());
      await m.getPdf('warm');
      const real = IDBObjectStore.prototype.put;
      vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
        const req = real.apply(this, args);
        queueMicrotask(() => {
          Object.defineProperty(this.transaction, 'error', { value: new DOMException('full', 'QuotaExceededError'), configurable: true });
          this.transaction.abort();
        });
        return req;
      });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect(await m.savePdf(saved)).toBe('quota');
      expect(warn).toHaveBeenCalledTimes(1);
    });
  });

  describe('pinPdf rejects on a storage failure (fake-indexeddb)', () => {
    afterEach(() => { vi.restoreAllMocks(); });

    it('a quota error on the mark rejects, classifies as quota, and leaves the held copy unsaved', async () => {
      const m = createScoreMirror('pin-quota-' + Math.random());
      await m.putPdf({ fileId: 'f1', blob: new Blob(['wave!']), lastUsedAt: 3 });
      vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
      const err = await m.pinPdf('f1', 'Wave', 50).then(() => undefined, (e: unknown) => e);
      expect(err).toBeDefined();
      expect(saveFailureOf(err)).toBe('quota');
      vi.restoreAllMocks();
      const held = await m.getPdf('f1');
      expect(held?.pinnedAt).toBeUndefined();
      expect(held?.title).toBeUndefined();
      expect(held?.blob.size).toBe(5);
    });

    it('false still means only "no copy held"', async () => {
      const m = createScoreMirror('pin-absent-' + Math.random());
      expect(await m.pinPdf('nope', 'X', 1)).toBe(false);
    });
  });

  it('with no IndexedDB savePdf answers "failed" and pinPdf and deletePdfs resolve empty', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const m = createScoreMirror('pinned-none');
    expect(await m.savePdf({ fileId: 'p', blob: new Blob(['p']), lastUsedAt: 1, pinnedAt: 1 })).toBe('failed');
    expect(await m.pinPdf('p', 'P')).toBe(false);
    await expect(m.deletePdfs(['p'])).resolves.toBeUndefined();
  });
});

describe('putPdf never unpins: a write over a saved copy keeps its mark and title', () => {
  const tables = [
    ['in memory', () => new InMemoryScoreMirror()],
    ['fake-indexeddb', () => createScoreMirror('carry-' + Math.random())],
  ] as Array<[string, () => ScoreMirror]>;

  it.each(tables)('%s: an unsaved put over a saved copy stays saved and keeps its title', async (_name, make) => {
    const m = make();
    await m.savePdf({ fileId: 'f1', version: 'A', blob: new Blob(['a']), lastUsedAt: 1, pinnedAt: 5, title: 'Gig Book' });
    await m.putPdf({ fileId: 'f1', version: 'B', blob: new Blob(['bb']), lastUsedAt: 9 });
    const held = await m.getPdf('f1');
    expect(held).toMatchObject({ version: 'B', lastUsedAt: 9, pinnedAt: 5, title: 'Gig Book' });
    expect(held?.blob.size).toBe(2);
  });

  it.each(tables)('%s: a title on the incoming put wins over the held one, and the mark stays', async (_name, make) => {
    const m = make();
    await m.savePdf({ fileId: 'f1', version: 'A', blob: new Blob(['a']), lastUsedAt: 1, pinnedAt: 5, title: 'Old' });
    await m.putPdf({ fileId: 'f1', version: 'B', blob: new Blob(['b']), lastUsedAt: 9, title: 'New' });
    expect(await m.getPdf('f1')).toMatchObject({ pinnedAt: 5, title: 'New' });
  });

  it.each(tables)('%s: an unsaved put over an unsaved copy stays unsaved', async (_name, make) => {
    const m = make();
    await m.putPdf({ fileId: 'f1', version: 'A', blob: new Blob(['a']), lastUsedAt: 1 });
    await m.putPdf({ fileId: 'f1', version: 'B', blob: new Blob(['b']), lastUsedAt: 9 });
    const held = await m.getPdf('f1');
    expect(held).toMatchObject({ version: 'B', lastUsedAt: 9 });
    expect(held).not.toHaveProperty('pinnedAt');
  });

  it.each(tables)('%s: savePdf still renews the mark', async (_name, make) => {
    const m = make();
    await m.savePdf({ fileId: 'f1', version: 'A', blob: new Blob(['a']), lastUsedAt: 1, pinnedAt: 5, title: 'T' });
    await m.savePdf({ fileId: 'f1', version: 'B', blob: new Blob(['b']), lastUsedAt: 9, pinnedAt: 9, title: 'T' });
    expect((await m.getPdf('f1'))?.pinnedAt).toBe(9);
  });

  describe('a quota-aborted savePdf over a saved copy (fake-indexeddb)', () => {
    afterEach(() => { vi.restoreAllMocks(); });

    it('leaves the saved version in place, still saved, and evicts nothing', async () => {
      const m = createScoreMirror('carry-abort-' + Math.random());
      await m.savePdf({ fileId: 'f1', version: 'A', blob: new Blob(['aaa']), lastUsedAt: 1, pinnedAt: 5, title: 'Gig Book' });
      for (let i = 0; i < MIRROR_PDF_MAX_ENTRIES; i++) await m.putPdf(pdf(`p${i}`, i + 2));
      const real = IDBObjectStore.prototype.put;
      vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
        const req = real.apply(this, args);
        queueMicrotask(() => {
          Object.defineProperty(this.transaction, 'error', { value: new DOMException('full', 'QuotaExceededError'), configurable: true });
          this.transaction.abort();
        });
        return req;
      });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect(await m.savePdf({ fileId: 'f1', version: 'B', blob: new Blob(['b']), lastUsedAt: 99, pinnedAt: 99, title: 'Gig Book' })).toBe('quota');
      expect(warn).toHaveBeenCalledTimes(1);
      vi.restoreAllMocks();
      const held = await m.getPdf('f1');
      expect(held).toMatchObject({ version: 'A', pinnedAt: 5, title: 'Gig Book', lastUsedAt: 1 });
      expect(held?.blob.size).toBe(3);
      expect(await m.listPdfHeads()).toHaveLength(MIRROR_PDF_MAX_ENTRIES + 1);
    });
  });
});

describe('listPdfHeads rejects on a storage failure, so "could not read" is not "no PDFs"', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('an empty store reads as []', async () => {
    expect(await createScoreMirror('heads-empty-' + Math.random()).listPdfHeads()).toEqual([]);
  });

  it('a failing read rejects', async () => {
    const m = createScoreMirror('heads-fail-' + Math.random());
    await m.putPdf(pdf('p1', 1));
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(() => { throw new Error('read failed'); });
    await expect(m.listPdfHeads()).rejects.toThrow('read failed');
  });

  it('the other methods still swallow the failure', async () => {
    const m = createScoreMirror('heads-swallow-' + Math.random());
    await m.getPdf('warm');
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(() => { throw new Error('read failed'); });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await m.getPdf('p1')).toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });
});
