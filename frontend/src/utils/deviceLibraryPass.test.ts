import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { InMemoryScoreMirror, type MirroredScore, type ScoreMirror } from '@/storage/scoreMirror';
import { LIBRARY_FETCH_CONCURRENCY, LibraryPassAborted, runFormPass, runLibraryPass, type LibraryPassDeps } from './deviceLibraryPass';
import type { LibraryRow } from './deviceLibraryLogic';
import canthelp from '@/lib/__fixtures__/coreForms/canthelp.json';
import { parseCoreForm, type CoreForm } from '@/lib/coreForm';

const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
const includeVersionOf = (files: Record<string, string>) => {
  const hash = createHash('sha256');
  for (const name of Object.keys(files).sort()) {
    hash.update(Buffer.from(name, 'utf8'));
    hash.update(Buffer.from(files[name], 'utf8'));
  }
  return hash.digest('hex').slice(0, 12);
};
const zipOf = (files: Record<string, string>) =>
  zipSync(Object.fromEntries(Object.entries(files).map(([n, t]) => [`Include/${n}`, strToU8(t)])));

const INCLUDE_V1 = { 'utilities.ily': '% utilities v1\n', 'chords.ily': '% chords v1\n' };
const INCLUDE_V2 = { 'utilities.ily': '% utilities v2\n', 'chords.ily': '% chords v2\n' };
const V1 = includeVersionOf(INCLUDE_V1);
const V2 = includeVersionOf(INCLUDE_V2);

/** n rows whose Cores are `% <tag> <i>`; `files` maps each hash to its bytes. */
function library(n: number, tag = 'core') {
  const files = new Map<string, Uint8Array>();
  const rows: LibraryRow[] = Array.from({ length: n }, (_, i) => {
    const text = `% ${tag} ${i}\n`;
    const hash = sha(text);
    files.set(hash, strToU8(text));
    return { chartId: `neonscribe/song-${i}`, sha256: hash };
  });
  return { rows, files };
}

/** Fetchers that are maps from name to bytes and count their calls. */
function bucket(files: Map<string, Uint8Array>, zips: Record<string, Record<string, string>> = { [V1]: INCLUDE_V1, [V2]: INCLUDE_V2 }) {
  const fetchCore = vi.fn(async (hash: string) => files.get(hash) ?? null);
  const fetchIncludeZip = vi.fn(async (version: string) => (zips[version] ? zipOf(zips[version]) : null));
  return { fetchCore, fetchIncludeZip };
}

const depsOf = (mirror: ScoreMirror, b: ReturnType<typeof bucket>, signal?: AbortSignal): LibraryPassDeps => ({ mirror, ...b, signal });

describe('runLibraryPass', () => {
  it('fills an empty mirror: the Include set, then every Core under rel:<chartId>', async () => {
    const mirror = new InMemoryScoreMirror();
    const { rows, files } = library(3);
    const result = await runLibraryPass(rows, V1, depsOf(mirror, bucket(files)));

    expect(result).toEqual({ fetched: 3, replaced: 0, missing: 0, restamped: 0, dropped: 0, includeFetched: true, firstFill: true });
    expect(await mirror.getInclude(V1)).toEqual({
      includeVersion: V1,
      files: { 'Include/utilities.ily': INCLUDE_V1['utilities.ily'], 'Include/chords.ily': INCLUDE_V1['chords.ily'] },
    });
    for (const [i, r] of rows.entries()) {
      expect(await mirror.getScore(`rel:${r.chartId}`)).toStrictEqual({
        key: `rel:neonscribe/song-${i}`,
        chartId: r.chartId,
        fileId: '',
        form: 'lilypond',
        version: r.sha256,
        updatedAt: '',
        text: `% core ${i}\n`,
        includeVersion: V1,
      });
    }
  });

  it('a second pass over the same rows fetches nothing', async () => {
    const mirror = new InMemoryScoreMirror();
    const { rows, files } = library(3);
    await runLibraryPass(rows, V1, depsOf(mirror, bucket(files)));
    const again = bucket(files);
    const result = await runLibraryPass(rows, V1, depsOf(mirror, again));
    expect(again.fetchCore).not.toHaveBeenCalled();
    expect(again.fetchIncludeZip).not.toHaveBeenCalled();
    expect(result).toEqual({ fetched: 0, replaced: 0, missing: 0, restamped: 0, dropped: 0, includeFetched: false, firstFill: false });
  });

  it('replaces a Core whose row has a new hash and leaves the others', async () => {
    const mirror = new InMemoryScoreMirror();
    const { rows, files } = library(3);
    await runLibraryPass(rows, V1, depsOf(mirror, bucket(files)));

    const changedText = '% song 1 edited\n';
    files.set(sha(changedText), strToU8(changedText));
    const nextRows = rows.map((r, i) => (i === 1 ? { ...r, sha256: sha(changedText) } : r));
    const again = bucket(files);
    const result = await runLibraryPass(nextRows, V1, depsOf(mirror, again));

    expect(again.fetchCore).toHaveBeenCalledTimes(1);
    expect(again.fetchCore).toHaveBeenCalledWith(sha(changedText));
    expect(result).toMatchObject({ fetched: 1, replaced: 1, missing: 0, firstFill: false });
    expect((await mirror.getScore('rel:neonscribe/song-1'))?.text).toBe(changedText);
    expect((await mirror.getScore('rel:neonscribe/song-0'))?.text).toBe('% core 0\n');
  });

  it('restamps every release score when the Include version moves, and fetches only the zip', async () => {
    const mirror = new InMemoryScoreMirror();
    const { rows, files } = library(3);
    await runLibraryPass(rows, V1, depsOf(mirror, bucket(files)));

    const again = bucket(files);
    const result = await runLibraryPass(rows, V2, depsOf(mirror, again));

    expect(again.fetchCore).not.toHaveBeenCalled();
    expect(again.fetchIncludeZip).toHaveBeenCalledTimes(1);
    expect(again.fetchIncludeZip).toHaveBeenCalledWith(V2);
    expect(result).toEqual({ fetched: 0, replaced: 0, missing: 0, restamped: 3, dropped: 0, includeFetched: true, firstFill: false });
    for (const r of rows) {
      const stored = await mirror.getScore(`rel:${r.chartId}`);
      expect(stored?.includeVersion).toBe(V2);
      expect(stored?.version).toBe(r.sha256);
    }
    expect(await mirror.getInclude(V2)).toBeDefined();
  });

  it('does not fetch the Include set when the device already holds that version', async () => {
    const mirror = new InMemoryScoreMirror();
    // As a Drive import leaves it.
    await mirror.putInclude({ includeVersion: V1, files: { 'Include/utilities.ily': INCLUDE_V1['utilities.ily'] } });
    const { rows, files } = library(2);
    const b = bucket(files);
    const result = await runLibraryPass(rows, V1, depsOf(mirror, b));
    expect(b.fetchIncludeZip).not.toHaveBeenCalled();
    expect(result).toMatchObject({ fetched: 2, includeFetched: false, firstFill: true });
  });

  it('drops a release score whose chart left the catalog and leaves drv: scores alone', async () => {
    const mirror = new InMemoryScoreMirror();
    const { rows, files } = library(3);
    await runLibraryPass(rows, V1, depsOf(mirror, bucket(files)));
    const drive: MirroredScore = { key: 'drv:file-1', chartId: 'drive-chart', fileId: 'file-1', form: 'lilypond', version: '', updatedAt: 't1', text: '% mine\n' };
    await mirror.putScores([drive]);

    const result = await runLibraryPass(rows.slice(0, 2), V1, depsOf(mirror, bucket(files)));

    expect(result).toMatchObject({ fetched: 0, dropped: 1, firstFill: false });
    expect(await mirror.getScore('rel:neonscribe/song-2')).toBeUndefined();
    expect(await mirror.getScore('rel:neonscribe/song-0')).toBeDefined();
    expect(await mirror.getScore('drv:file-1')).toEqual(drive);
  });

  it('counts a Core the bucket does not have as missing and writes the rest', async () => {
    const mirror = new InMemoryScoreMirror();
    const { rows, files } = library(3);
    files.delete(rows[1].sha256);
    const result = await runLibraryPass(rows, V1, depsOf(mirror, bucket(files)));
    expect(result).toMatchObject({ fetched: 2, missing: 1 });
    expect(await mirror.getScore('rel:neonscribe/song-1')).toBeUndefined();
    expect(await mirror.getScore('rel:neonscribe/song-0')).toBeDefined();
    expect(await mirror.getScore('rel:neonscribe/song-2')).toBeDefined();
  });

  it('counts a Core whose fetch throws as missing and writes the rest', async () => {
    const mirror = new InMemoryScoreMirror();
    const { rows, files } = library(3);
    const b = bucket(files);
    b.fetchCore.mockImplementation(async (hash: string) => {
      if (hash === rows[0].sha256) throw new Error('HTTP 500');
      return files.get(hash) ?? null;
    });
    const result = await runLibraryPass(rows, V1, depsOf(mirror, b));
    expect(result).toMatchObject({ fetched: 2, missing: 1 });
    expect(await mirror.getScore('rel:neonscribe/song-0')).toBeUndefined();
    expect(await mirror.getScore('rel:neonscribe/song-1')).toBeDefined();
  });

  it('never writes bytes that do not hash to their name', async () => {
    const mirror = new InMemoryScoreMirror();
    const { rows, files } = library(2);
    const b = bucket(files);
    // A truncated download, or the wrong object, answering under song 0's name.
    b.fetchCore.mockImplementation(async (hash: string) => (hash === rows[0].sha256 ? strToU8('% some other file\n') : files.get(hash) ?? null));
    const result = await runLibraryPass(rows, V1, depsOf(mirror, b));
    expect(result).toMatchObject({ fetched: 1, missing: 1 });
    expect(await mirror.getScore('rel:neonscribe/song-0')).toBeUndefined();
    expect(await mirror.getScore('rel:neonscribe/song-1')).toBeDefined();
  });

  it('counts bytes that hash to their name but are not UTF-8 as missing and writes the rest', async () => {
    const mirror = new InMemoryScoreMirror();
    const { rows, files } = library(3);
    // Song 1's file is not text: its bytes are served under their true sha256, so the hash check passes.
    const bad = Uint8Array.from([0xff, 0xfe, 0xfd]);
    const badHash = createHash('sha256').update(bad).digest('hex');
    rows[1] = { ...rows[1], sha256: badHash };
    files.set(badHash, bad);
    const result = await runLibraryPass(rows, V1, depsOf(mirror, bucket(files)));
    expect(result).toMatchObject({ fetched: 2, missing: 1 });
    expect(await mirror.getScore('rel:neonscribe/song-1')).toBeUndefined();
    expect(await mirror.getScore('rel:neonscribe/song-0')).toBeDefined();
    expect(await mirror.getScore('rel:neonscribe/song-2')).toBeDefined();
  });

  it('stops before any Core when the Include zip is missing', async () => {
    const mirror = new InMemoryScoreMirror();
    const { rows, files } = library(3);
    const b = bucket(files, {});
    await expect(runLibraryPass(rows, V1, depsOf(mirror, b))).rejects.toThrow('the Include set is not in the bucket yet');
    expect(b.fetchCore).not.toHaveBeenCalled();
    expect(await mirror.listHeads()).toEqual([]);
  });

  it('stops before any Core when the Include zip is not the version it names', async () => {
    const mirror = new InMemoryScoreMirror();
    const { rows, files } = library(3);
    const b = bucket(files, { [V1]: INCLUDE_V2 });
    await expect(runLibraryPass(rows, V1, depsOf(mirror, b))).rejects.toThrow(/not the set its name claims/);
    expect(b.fetchCore).not.toHaveBeenCalled();
    expect(await mirror.listHeads()).toEqual([]);
    expect(await mirror.getInclude(V1)).toBeUndefined();
  });

  it('rejects when the heads cannot be read', async () => {
    // Reading "nothing held" here would refetch every Core on every load.
    const base = new InMemoryScoreMirror();
    const mirror: ScoreMirror = Object.assign(Object.create(base) as ScoreMirror, {
      strict: { listHeads: async () => { throw new Error('storage unavailable'); }, getScore: base.getScore.bind(base), mergeScoreFields: base.mergeScoreFields.bind(base) },
    });
    const { rows, files } = library(3);
    const b = bucket(files);
    await expect(runLibraryPass(rows, V1, depsOf(mirror, b))).rejects.toThrow('storage unavailable');
    expect(b.fetchCore).not.toHaveBeenCalled();
    expect(b.fetchIncludeZip).not.toHaveBeenCalled();
  });

  it('rejects when a write does not land', async () => {
    const mirror = new InMemoryScoreMirror();
    mirror.putScores = async () => {};
    const { rows, files } = library(2);
    await expect(runLibraryPass(rows, V1, depsOf(mirror, bucket(files)))).rejects.toThrow('the scores did not reach the device');
  });

  it('rejects when the Include set does not land', async () => {
    const mirror = new InMemoryScoreMirror();
    mirror.putInclude = async () => {};
    const { rows, files } = library(2);
    const b = bucket(files);
    await expect(runLibraryPass(rows, V1, depsOf(mirror, b))).rejects.toThrow('the Include set did not reach the device');
    expect(b.fetchCore).not.toHaveBeenCalled();
  });

  it('an abort between slices stops it with LibraryPassAborted', async () => {
    const mirror = new InMemoryScoreMirror();
    const controller = new AbortController();
    const put = mirror.putScores.bind(mirror);
    mirror.putScores = async (scores) => { await put(scores); controller.abort(); };
    // 120 rows: the first slice writes 50, then the abort lands.
    const { rows, files } = library(120);
    await expect(runLibraryPass(rows, V1, depsOf(mirror, bucket(files), controller.signal))).rejects.toBeInstanceOf(LibraryPassAborted);
    const held = (await mirror.listHeads()).length;
    expect(held).toBeLessThanOrEqual(50);
    expect(held).toBeGreaterThan(0);
  });

  it('a sign-out during a fetch writes nothing further and drops nothing', async () => {
    const mirror = new InMemoryScoreMirror();
    const { rows, files } = library(4);
    await runLibraryPass(rows, V1, depsOf(mirror, bucket(files)));
    const before = await mirror.listHeads();

    const controller = new AbortController();
    const changed = rows.slice(0, 3).map((r, i) => ({ ...r, sha256: sha(`% new ${i}\n`) }));
    for (const r of changed) files.set(r.sha256, strToU8('% new\n'));
    const b = bucket(files);
    b.fetchCore.mockImplementation(async (hash: string) => { controller.abort(); return files.get(hash) ?? null; });
    // Rows 0 to 2 changed, row 3 left the catalog: a fetch and a drop were both due.
    await expect(runLibraryPass(changed, V1, depsOf(mirror, b, controller.signal))).rejects.toBeInstanceOf(LibraryPassAborted);
    expect(await mirror.listHeads()).toEqual(before);
  });

  it('is already aborted: touches nothing', async () => {
    const mirror = new InMemoryScoreMirror();
    const controller = new AbortController();
    controller.abort();
    const { rows, files } = library(2);
    const b = bucket(files);
    await expect(runLibraryPass(rows, V1, depsOf(mirror, b, controller.signal))).rejects.toBeInstanceOf(LibraryPassAborted);
    expect(b.fetchIncludeZip).not.toHaveBeenCalled();
    expect(b.fetchCore).not.toHaveBeenCalled();
  });

  it('keeps at most six Cores in flight', async () => {
    const mirror = new InMemoryScoreMirror();
    const { rows, files } = library(20);
    let inFlight = 0;
    let peak = 0;
    const b = bucket(files);
    b.fetchCore.mockImplementation(async (hash: string) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 1));
      inFlight--;
      return files.get(hash) ?? null;
    });
    await runLibraryPass(rows, V1, depsOf(mirror, b));
    expect(LIBRARY_FETCH_CONCURRENCY).toBe(6);
    expect(peak).toBe(6);
  });
});

describe('runFormPass', () => {
  const canthelpForm = parseCoreForm(canthelp)!;
  const formOf = (hash: string): CoreForm => ({ ...canthelpForm, coreSha256: hash });
  const fetcher = () => vi.fn(async (hash: string): Promise<CoreForm | null> => formOf(hash));

  it('fetches and stores every row\'s form on a first pass, and none on a second', async () => {
    const mirror = new InMemoryScoreMirror();
    const { rows } = library(3);
    const fetchForm = fetcher();
    expect(await runFormPass(rows, { mirror, fetchForm })).toEqual({ fetched: 3, missing: 0, dropped: 0, stopped: false });
    expect([...(await mirror.listFormKeys())].sort()).toEqual(rows.map((r) => r.sha256).sort());
    fetchForm.mockClear();
    expect(await runFormPass(rows, { mirror, fetchForm })).toEqual({ fetched: 0, missing: 0, dropped: 0, stopped: false });
    expect(fetchForm).not.toHaveBeenCalled();
  });

  it('counts a null, a throw and a wrong-hash answer as missing and stores the others', async () => {
    const mirror = new InMemoryScoreMirror();
    const { rows } = library(4);
    const fetchForm = vi.fn(async (hash: string): Promise<CoreForm | null> => {
      if (hash === rows[0].sha256) return null;
      if (hash === rows[1].sha256) throw new Error('network');
      if (hash === rows[2].sha256) return formOf(rows[0].sha256);
      return formOf(hash);
    });
    expect(await runFormPass(rows, { mirror, fetchForm })).toEqual({ fetched: 1, missing: 3, dropped: 0, stopped: false });
    expect(await mirror.listFormKeys()).toEqual([rows[3].sha256]);
  });

  it('drops the old hash\'s form when a row changed', async () => {
    const mirror = new InMemoryScoreMirror();
    const before = library(1, 'before');
    const after = library(1, 'after');
    await runFormPass(before.rows, { mirror, fetchForm: fetcher() });
    expect(await runFormPass(after.rows, { mirror, fetchForm: fetcher() })).toEqual({ fetched: 1, missing: 0, dropped: 1, stopped: false });
    expect(await mirror.listFormKeys()).toEqual([after.rows[0].sha256]);
  });

  it('leaves held forms alone when there are no rows', async () => {
    const mirror = new InMemoryScoreMirror();
    const { rows } = library(2);
    await runFormPass(rows, { mirror, fetchForm: fetcher() });
    const fetchForm = fetcher();
    expect(await runFormPass([], { mirror, fetchForm })).toEqual({ fetched: 0, missing: 0, dropped: 0, stopped: false });
    expect(await mirror.listFormKeys()).toHaveLength(2);
    expect(fetchForm).not.toHaveBeenCalled();
  });

  it('fetches nothing and reports stopped when the signal is already aborted', async () => {
    const mirror = new InMemoryScoreMirror();
    const controller = new AbortController();
    controller.abort();
    const fetchForm = fetcher();
    expect(await runFormPass(library(3).rows, { mirror, fetchForm, signal: controller.signal })).toEqual({ fetched: 0, missing: 0, dropped: 0, stopped: true });
    expect(fetchForm).not.toHaveBeenCalled();
    expect(await mirror.listFormKeys()).toEqual([]);
  });

  it('writes nothing from a slice whose signal aborted meanwhile', async () => {
    const mirror = new InMemoryScoreMirror();
    const controller = new AbortController();
    const fetchForm = vi.fn(async (hash: string): Promise<CoreForm | null> => { controller.abort(); return formOf(hash); });
    const result = await runFormPass(library(3).rows, { mirror, fetchForm, signal: controller.signal });
    expect(result.stopped).toBe(true);
    expect(result.fetched).toBe(0);
    expect(await mirror.listFormKeys()).toEqual([]);
  });

  it('stops before the next slice when the loop\'s inputs moved on', async () => {
    const mirror = new InMemoryScoreMirror();
    const fetchForm = fetcher();
    const result = await runFormPass(library(60).rows, { mirror, fetchForm, superseded: () => fetchForm.mock.calls.length >= 50 });
    expect(result).toEqual({ fetched: 50, missing: 0, dropped: 0, stopped: true });
    expect(fetchForm).toHaveBeenCalledTimes(50);
    expect(await mirror.listFormKeys()).toHaveLength(50);
  });

  it('keeps at most six forms in flight', async () => {
    const mirror = new InMemoryScoreMirror();
    let inFlight = 0;
    let peak = 0;
    const fetchForm = vi.fn(async (hash: string): Promise<CoreForm | null> => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 1));
      inFlight--;
      return formOf(hash);
    });
    await runFormPass(library(20).rows, { mirror, fetchForm });
    expect(peak).toBe(LIBRARY_FETCH_CONCURRENCY);
  });

  it('stops after the first slice when the store does not hold what it was given', async () => {
    const mirror = new InMemoryScoreMirror();
    mirror.putForms = async () => {};
    const fetchForm = fetcher();
    const result = await runFormPass(library(120).rows, { mirror, fetchForm });
    expect(result.stopped).toBe(true);
    expect(result.fetched).toBe(0);
    expect(fetchForm.mock.calls.length).toBeLessThanOrEqual(50);
  });

  it('never rejects: a store that throws ends the pass stopped', async () => {
    const mirror = new InMemoryScoreMirror();
    mirror.listFormKeys = async () => { throw new Error('idb'); };
    expect(await runFormPass(library(2).rows, { mirror, fetchForm: fetcher() })).toEqual({ fetched: 0, missing: 0, dropped: 0, stopped: true });
  });
});
