import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import type { SongSummary } from '@/types/catalog';
import type { MirrorHead } from '@/storage/scoreMirror';
import {
  coreUrl, formUrl, includeSetFromZip, includeZipUrl, libraryIncludeVersionOf, libraryPassEvent, libraryPassLine, libraryRowsOf, librarySkipEvent, localStorageMissingMemory, planFormPass, formPassLine, planLibraryPass,
  type FormPassResult, type LibraryPassResult, type LibraryRow,
} from './deviceLibraryLogic';

const H = (c: string) => c.repeat(64);
const row = (id: string, sha: string) => ({ title: id, song_id: id, chart_id: `neonscribe/${id}`, chart_sha256: sha }) as SongSummary;

describe('libraryRowsOf', () => {
  it('takes only rows under neonscribe/ with a 64-hex hash', () => {
    const custom = { ...row('c', H('c')), chart_id: 'musicforge/c' } as SongSummary;
    const noHash = { ...row('n', ''), chart_sha256: undefined } as SongSummary;
    expect(libraryRowsOf([row('a', H('a')), custom, noHash, row('a', H('b'))])).toEqual([{ chartId: 'neonscribe/a', sha256: H('a') }]);
  });
  it('refuses a hash that is not 64 lowercase hex', () => {
    expect(libraryRowsOf([row('s', 'abc'), row('u', H('A')), row('l', `${H('a')}0`)])).toEqual([]);
  });
});

describe('libraryIncludeVersionOf', () => {
  it('reads the standard provider\'s Include version, or nothing', () => {
    expect(libraryIncludeVersionOf({ standard: { includeVersion: '8ad2254e26f7' } })).toBe('8ad2254e26f7');
    expect(libraryIncludeVersionOf({ standard: { includeVersion: 'unknown' } })).toBeUndefined();
    expect(libraryIncludeVersionOf(undefined)).toBeUndefined();
  });
});

describe('bucket paths', () => {
  it('builds the two bucket paths and refuses anything that is not a hash', () => {
    expect(coreUrl(H('a'))).toBe(`https://musicforge-bundles.s3.amazonaws.com/neonscribe/cores/${H('a')}.ly`);
    expect(includeZipUrl('8ad2254e26f7')).toBe('https://musicforge-bundles.s3.amazonaws.com/neonscribe/includes/8ad2254e26f7.zip');
    expect(() => coreUrl('../x')).toThrow();
    expect(() => includeZipUrl('unknown')).toThrow();
  });
  it('builds the form file path and refuses anything that is not a hash', () => {
    expect(formUrl(H('a'))).toBe(`https://musicforge-bundles.s3.amazonaws.com/neonscribe/forms/v1/${H('a')}.json`);
    expect(() => formUrl('../x')).toThrow();
    expect(() => formUrl(H('A'))).toThrow();
  });
});

describe('planLibraryPass', () => {
  const V = '8ad2254e26f7';
  const rows: LibraryRow[] = [{ chartId: 'neonscribe/a', sha256: H('a') }, { chartId: 'neonscribe/b', sha256: H('b') }];
  const head = (chartId: string, version: string, includeVersion: string | null = V): MirrorHead => ({
    key: `rel:${chartId}`, fileId: '', version, updatedAt: '2026-11-14T00:00:00Z', ...(includeVersion ? { includeVersion } : {}),
  });

  it('plans a first fill', () => {
    const drv: MirrorHead = { key: 'drv:x', fileId: 'f', version: 'v', updatedAt: '2026-11-14T00:00:00Z' };
    expect(planLibraryPass(rows, [drv], V)).toEqual({
      fetch: [{ ...rows[0], replaces: false }, { ...rows[1], replaces: false }], restamp: [], drop: [], firstFill: true,
    });
  });
  it('plans nothing when every head is current', () => {
    expect(planLibraryPass(rows, [head('neonscribe/a', H('a')), head('neonscribe/b', H('b'))], V))
      .toEqual({ fetch: [], restamp: [], drop: [], firstFill: false });
  });
  it('fetches a row whose head has another hash, as a replacement', () => {
    expect(planLibraryPass(rows, [head('neonscribe/a', H('a')), head('neonscribe/b', H('c'))], V))
      .toEqual({ fetch: [{ ...rows[1], replaces: true }], restamp: [], drop: [], firstFill: false });
  });
  it('fetches a row that has no head as new when other heads exist', () => {
    expect(planLibraryPass(rows, [head('neonscribe/a', H('a'))], V).fetch).toEqual([{ ...rows[1], replaces: false }]);
  });
  it('restamps a head current by hash whose Include version differs', () => {
    const plan = planLibraryPass(rows, [head('neonscribe/a', H('a'), '000000000000'), head('neonscribe/b', H('b'), null)], V);
    expect(plan.restamp).toEqual([{ key: 'rel:neonscribe/a', version: H('a') }, { key: 'rel:neonscribe/b', version: H('b') }]);
    expect(plan.fetch).toEqual([]);
  });
  it('a head with another hash is fetched, not restamped', () => {
    const plan = planLibraryPass(rows, [head('neonscribe/a', H('c'), '000000000000'), head('neonscribe/b', H('b'))], V);
    expect(plan.fetch).toEqual([{ ...rows[0], replaces: true }]);
    expect(plan.restamp).toEqual([]);
  });
  it('drops a release head no row names, and never a drv: head', () => {
    const drv: MirrorHead = { key: 'drv:neonscribe/gone', fileId: 'f', version: 'v', updatedAt: '2026-11-14T00:00:00Z' };
    const plan = planLibraryPass(rows, [head('neonscribe/a', H('a')), head('neonscribe/b', H('b')), head('neonscribe/gone', H('d')), drv], V);
    expect(plan.drop).toEqual(['rel:neonscribe/gone']);
    expect(plan.fetch).toEqual([]);
    expect(plan.restamp).toEqual([]);
  });
});

describe('includeSetFromZip', () => {
  /** compute_include_version in build_catalog.py: each name (no folder) then its bytes, names sorted. */
  const versionOf = (files: Record<string, string>) => {
    const hash = createHash('sha256');
    for (const name of Object.keys(files).sort()) {
      hash.update(Buffer.from(name, 'utf8'));
      hash.update(Buffer.from(files[name], 'utf8'));
    }
    return hash.digest('hex').slice(0, 12);
  };
  const zipOf = (files: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(files).map(([n, t]) => [n, strToU8(t)])));
  const GOOD = { utilities: '\\version "2.24"\n', chords: '% chords\n' };
  const goodZip = () => zipOf({ 'Include/utilities.ily': GOOD.utilities, 'Include/chords.ily': GOOD.chords });
  const goodVersion = () => versionOf({ 'utilities.ily': GOOD.utilities, 'chords.ily': GOOD.chords });

  it('reads the bucket\'s Include zip', async () => {
    const version = goodVersion();
    expect(version).toMatch(/^[0-9a-f]{12}$/);
    expect(await includeSetFromZip(goodZip(), version)).toEqual({
      includeVersion: version,
      files: { 'Include/utilities.ily': GOOD.utilities, 'Include/chords.ily': GOOD.chords },
    });
  });
  it('refuses a zip whose bytes are not the version\'s', async () => {
    const version = goodVersion();
    const changed = zipOf({ 'Include/utilities.ily': GOOD.utilities, 'Include/chords.ily': '% chordz\n' });
    await expect(includeSetFromZip(changed, version)).rejects.toThrow(/name claims/);
  });
  it('refuses a zip with a file the version does not cover', async () => {
    for (const extra of ['Include/songbook.tex', 'Include/sub/x.ily', '../x.ily']) {
      const files = { 'Include/utilities.ily': GOOD.utilities, 'Include/chords.ily': GOOD.chords, [extra]: 'x' };
      await expect(includeSetFromZip(zipOf(files), goodVersion())).rejects.toThrow(/does not cover/);
    }
  });
  it('refuses a zip with too many files or one that is too large', async () => {
    // Each set is its own correct version, so only the limits can refuse it.
    const many = Object.fromEntries(Array.from({ length: 513 }, (_, i) => [`f${i}.ily`, 'x']));
    await expect(includeSetFromZip(zipOf(Object.fromEntries(Object.entries(many).map(([n, t]) => [`Include/${n}`, t]))), versionOf(many)))
      .rejects.toThrow(/too large/);
    const big = { 'big.ily': 'x'.repeat(2 * 1024 * 1024 + 1) };
    await expect(includeSetFromZip(zipOf({ 'Include/big.ily': big['big.ily'] }), versionOf(big))).rejects.toThrow(/too large/);
  });
  it('refuses an empty zip and a file that is not a zip', async () => {
    await expect(includeSetFromZip(zipSync({}), goodVersion())).rejects.toThrow(/no Include files/);
    await expect(includeSetFromZip(strToU8('<html>not a zip</html>'), goodVersion())).rejects.toThrow(/not a zip/);
  });
});

/** A MissingMemory held in a variable; `unreadable` and `unwritable` make it fail the way a blocked storage does. */
function fakeMemory(start: number | null = null) {
  const m = {
    value: start as number | null, unreadable: false, unwritable: false,
    read: (): number | null | 'unreadable' => (m.unreadable ? 'unreadable' : m.value),
    write: (n: number) => { if (m.unwritable) throw new Error('quota'); m.value = n; },
    clear: () => { m.value = null; },
  };
  return m;
}

describe('libraryPassEvent', () => {
  const none: LibraryPassResult = { fetched: 0, replaced: 0, missing: 0, restamped: 0, dropped: 0, includeFetched: false, firstFill: false };
  const IV = '8ad2254e26f7';
  it('sends nothing for an update that did nothing, and no memory is touched', () => {
    const memory = fakeMemory(3);
    expect(libraryPassEvent(none, IV, 40, memory)).toBeNull();
    expect(memory.value).toBeNull(); // missing is 0: a new outage reports again
  });
  it('sends an update that only fetched the Include zip', () => {
    expect(libraryPassEvent({ ...none, includeFetched: true }, IV, 900, fakeMemory()))
      .toMatchObject({ mode: 'update', fetched: 0, includeFetched: true, ms: 900 });
  });
  it.each([
    ['fetched', { fetched: 1 }],
    ['restamped', { restamped: 1 }],
    ['dropped', { dropped: 1 }],
  ])('always sends a pass that %s something, even with the memory unreadable', (_name, change) => {
    const memory = fakeMemory();
    memory.unreadable = true;
    expect(libraryPassEvent({ ...none, ...change }, IV, 5, memory)).not.toBeNull();
    expect(libraryPassEvent({ ...none, ...change }, IV, 5, memory)).not.toBeNull();
  });
  it('carries the counts, renaming replaced to changed and dropped to removed, and rounds the time', () => {
    expect(libraryPassEvent({ fetched: 10, replaced: 6, missing: 1, restamped: 4, dropped: 2, includeFetched: false, firstFill: false }, IV, 2_100.6, fakeMemory()))
      .toEqual({ mode: 'update', fetched: 10, changed: 6, restamped: 4, removed: 2, missing: 1, includeVersion: IV, includeFetched: false, ms: 2_101 });
  });
  it('a working pass with missing Cores records the count, so the next missing-only pass with it stays quiet', () => {
    const memory = fakeMemory();
    expect(libraryPassEvent({ ...none, fetched: 5, missing: 2 }, IV, 5, memory)).not.toBeNull();
    expect(memory.value).toBe(2);
    expect(libraryPassEvent({ ...none, missing: 2 }, IV, 5, memory)).toBeNull();
  });
  it('a working pass with nothing missing clears the memory', () => {
    const memory = fakeMemory(2);
    expect(libraryPassEvent({ ...none, fetched: 1 }, IV, 5, memory)).not.toBeNull();
    expect(memory.value).toBeNull();
  });

  describe('a pass whose only news is missing Cores (it plans the same fetch again on every load)', () => {
    it('an update repeated across loads sends once', () => {
      const memory = fakeMemory();
      const missingOnly = { ...none, missing: 1 };
      expect(libraryPassEvent(missingOnly, IV, 5, memory)).toMatchObject({ mode: 'update', fetched: 0, missing: 1 });
      expect(libraryPassEvent(missingOnly, IV, 5, memory)).toBeNull();
      expect(libraryPassEvent(missingOnly, IV, 5, memory)).toBeNull();
    });
    it('a changed count sends again', () => {
      const memory = fakeMemory();
      expect(libraryPassEvent({ ...none, missing: 1 }, IV, 5, memory)).not.toBeNull();
      expect(libraryPassEvent({ ...none, missing: 2 }, IV, 5, memory)).toMatchObject({ missing: 2 });
      expect(libraryPassEvent({ ...none, missing: 2 }, IV, 5, memory)).toBeNull();
    });
    it('a first fill where every Core is missing, repeated across loads, sends once', () => {
      const memory = fakeMemory();
      const allMissing = { ...none, missing: 841, firstFill: true };
      expect(libraryPassEvent(allMissing, IV, 5, memory)).toMatchObject({ mode: 'fill', missing: 841 });
      expect(libraryPassEvent(allMissing, IV, 5, memory)).toBeNull();
    });
    it('an outage that clears and comes back reports again', () => {
      const memory = fakeMemory();
      expect(libraryPassEvent({ ...none, missing: 1 }, IV, 5, memory)).not.toBeNull();
      expect(libraryPassEvent(none, IV, 5, memory)).toBeNull(); // the Core landed
      expect(libraryPassEvent({ ...none, missing: 1 }, IV, 5, memory)).not.toBeNull();
    });
    it('sends nothing, and does not throw, when the memory cannot be read', () => {
      const memory = fakeMemory();
      memory.unreadable = true;
      expect(() => libraryPassEvent({ ...none, missing: 1 }, IV, 5, memory)).not.toThrow();
      expect(libraryPassEvent({ ...none, missing: 1 }, IV, 5, memory)).toBeNull();
    });
    it('sends nothing, and does not throw, when the memory cannot be written', () => {
      const memory = fakeMemory();
      memory.unwritable = true;
      expect(() => libraryPassEvent({ ...none, missing: 1 }, IV, 5, memory)).not.toThrow();
      expect(libraryPassEvent({ ...none, missing: 1 }, IV, 5, memory)).toBeNull();
    });
    it('does not throw when the memory itself throws on read or clear', () => {
      const hostile = { read: () => { throw new Error('denied'); }, write: () => { throw new Error('denied'); }, clear: () => { throw new Error('denied'); } };
      expect(() => libraryPassEvent({ ...none, missing: 1 }, IV, 5, hostile)).not.toThrow();
      expect(libraryPassEvent({ ...none, missing: 1 }, IV, 5, hostile)).toBeNull();
      expect(() => libraryPassEvent(none, IV, 5, hostile)).not.toThrow();
      expect(libraryPassEvent({ ...none, fetched: 1 }, IV, 5, hostile)).not.toBeNull();
    });
  });
});

describe('localStorageMissingMemory', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('reads null when nothing is stored, the stored count, and unreadable for junk', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } });
    const memory = localStorageMissingMemory();
    expect(memory.read()).toBeNull();
    memory.write(4);
    expect(memory.read()).toBe(4);
    expect(store.get('mf_library_last_missing')).toBe('4');
    memory.clear();
    expect(memory.read()).toBeNull();
    store.set('mf_library_last_missing', 'abc');
    expect(memory.read()).toBe('unreadable');
  });
  it('reads unreadable when storage throws', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => { throw new Error('blocked'); } });
    const memory = localStorageMissingMemory();
    expect(memory.read()).toBe('unreadable');
    expect(() => memory.clear()).not.toThrow();
  });
});

describe('librarySkipEvent', () => {
  it('takes an Error message, or the text of anything else', () => {
    expect(librarySkipEvent(new Error('Failed to fetch'))).toEqual({ message: 'Failed to fetch' });
    expect(librarySkipEvent('plain')).toEqual({ message: 'plain' });
  });
  it('collapses whitespace and truncates to 160 characters', () => {
    expect(librarySkipEvent(new Error('a\n  b\tc')).message).toBe('a b c');
    expect(librarySkipEvent(new Error('x'.repeat(500))).message).toHaveLength(160);
  });
  it('never throws on a hostile value', () => {
    const hostile = { toString() { throw new Error('no'); } };
    expect(librarySkipEvent(hostile).message).toBe('unknown error');
  });
});

describe('libraryPassLine', () => {
  const none: LibraryPassResult = { fetched: 0, replaced: 0, missing: 0, restamped: 0, dropped: 0, includeFetched: false, firstFill: false };
  it('says nothing for a pass that did nothing', () => {
    expect(libraryPassLine(none, '8ad2254e26f7', 40)).toBeNull();
  });
  it('speaks when only the Include zip was fetched', () => {
    expect(libraryPassLine({ ...none, includeFetched: true }, '8ad2254e26f7', 900))
      .toBe('[library] update: 0 fetched (0 changed), 0 restamped, 0 removed, 0 missing, Include 8ad2254e26f7, 0.9 s');
  });
  it('names a first fill and an update', () => {
    expect(libraryPassLine({ fetched: 841, replaced: 0, missing: 0, restamped: 0, dropped: 0, includeFetched: true, firstFill: true }, '8ad2254e26f7', 19_040))
      .toBe('[library] fill: 841 fetched (0 changed), 0 restamped, 0 removed, 0 missing, Include 8ad2254e26f7, 19.0 s');
    expect(libraryPassLine({ fetched: 10, replaced: 6, missing: 1, restamped: 0, dropped: 2, includeFetched: false, firstFill: false }, '8ad2254e26f7', 2_100))
      .toBe('[library] update: 10 fetched (6 changed), 0 restamped, 2 removed, 1 missing, Include 8ad2254e26f7, 2.1 s');
  });
});

describe('planFormPass', () => {
  const rowOf = (n: string, sha: string): LibraryRow => ({ chartId: `neonscribe/${n}`, sha256: sha });
  it('fetches every row\'s hash when nothing is held', () => {
    expect(planFormPass([rowOf('a', H('a')), rowOf('b', H('b'))], [])).toEqual({ fetch: [H('a'), H('b')], drop: [] });
  });
  it('does nothing when every hash is held', () => {
    expect(planFormPass([rowOf('a', H('a')), rowOf('b', H('b'))], [H('b'), H('a')])).toEqual({ fetch: [], drop: [] });
  });
  it('fetches the new hash and drops the old one when a row\'s hash changed', () => {
    expect(planFormPass([rowOf('a', H('2'))], [H('1')])).toEqual({ fetch: [H('2')], drop: [H('1')] });
  });
  it('fetches a hash once when two rows share it', () => {
    expect(planFormPass([rowOf('a', H('a')), rowOf('b', H('a'))], [])).toEqual({ fetch: [H('a')], drop: [] });
  });
  it('drops a held hash no row names', () => {
    expect(planFormPass([rowOf('a', H('a'))], [H('a'), H('9')])).toEqual({ fetch: [], drop: [H('9')] });
  });
  it('orders fetch by rows and drop by held', () => {
    expect(planFormPass([rowOf('a', H('c')), rowOf('b', H('a'))], [H('z'), H('y')])).toEqual({ fetch: [H('c'), H('a')], drop: [H('z'), H('y')] });
  });
});

describe('formPassLine', () => {
  const none: FormPassResult = { fetched: 0, missing: 0, dropped: 0, stopped: false };
  it('says nothing for a pass that did nothing', () => {
    expect(formPassLine(none, 10)).toBeNull();
  });
  it('counts what it did', () => {
    expect(formPassLine({ fetched: 3, missing: 1, dropped: 2, stopped: false }, 1234)).toBe('[forms] 3 fetched, 1 missing, 2 removed, 1.2 s');
  });
  it('says when it stopped', () => {
    expect(formPassLine({ fetched: 3, missing: 1, dropped: 2, stopped: true }, 1234)).toBe('[forms] 3 fetched, 1 missing, 2 removed, 1.2 s, stopped');
  });
});
