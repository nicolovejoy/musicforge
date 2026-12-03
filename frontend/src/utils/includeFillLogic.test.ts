import { describe, expect, it, vi } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { InMemoryScoreMirror, planMirrorSync, type MirroredScore } from '@/storage/scoreMirror';
import type { StoredChart } from '@/storage/driveTypes';
import { buildBundleManifest } from './bundle';
import { packBundle } from './bundleZip';
import { sha256Hex } from './bundleHash';
import { DEVICE_FILL_CHUNK } from './bundleImport';
import {
  decideFill, fillMarkerKey, fullStampKeys, nextMirrorSyncs, planStampPass, readFillMarker, scoreAfterStamp, seedMirrorFromRelease, settledWithin, stampMirror, writeFillMarker,
  FillAbortedError, NOTHING_STAMPED, SEED_WAIT_MS, type FillInputs,
} from './includeFillLogic';
import { syncMirror } from '@/storage/mirrorSync';
import { fillDoneLine, fillSkippedLine, stampDoneLine, stampSkippedLine } from './importCrumbLogic';

const HELD = { ordinal: 2, tag: 'bundle-2' };
const base: FillInputs = { renderSwitch: true, driveConnected: true, held: HELD, listed: true, mirrorSynced: false, marker: null };

describe('decideFill', () => {
  it('fills as soon as the listing is in, without waiting for a completed sync', () => {
    expect(decideFill(base)).toEqual({ kind: 'fill', held: HELD });
    expect(decideFill({ ...base, mirrorSynced: true })).toEqual({ kind: 'fill', held: HELD });
    expect(decideFill({ ...base, marker: { ordinal: 1, includeVersion: 'v1' } })).toEqual({ kind: 'fill', held: HELD });
  });
  it.each([
    ['the switch is off', { renderSwitch: false }],
    ['Drive is not connected', { driveConnected: false }],
    ['the profile holds no release', { held: null }],
    ['the store has not listed yet', { listed: false }],
  ])('does not fill when %s', (_name, over) => {
    expect(decideFill({ ...base, ...over })).toEqual({ kind: 'none' });
  });
  it('stamps (no download) when the marker matches the held ordinal and a sync has completed', () => {
    const marker = { ordinal: 2, includeVersion: 'v2' };
    expect(decideFill({ ...base, marker, mirrorSynced: true })).toEqual({ kind: 'stamp', includeVersion: 'v2' });
    expect(decideFill({ ...base, marker, mirrorSynced: true, listed: false })).toEqual({ kind: 'stamp', includeVersion: 'v2' });
  });
  it('does not stamp before a sync has completed, nor when the switch, Drive or the release is missing', () => {
    const marker = { ordinal: 2, includeVersion: 'v2' };
    expect(decideFill({ ...base, marker })).toEqual({ kind: 'none' });
    expect(decideFill({ ...base, marker, mirrorSynced: true, renderSwitch: false })).toEqual({ kind: 'none' });
    expect(decideFill({ ...base, marker, mirrorSynced: true, driveConnected: false })).toEqual({ kind: 'none' });
    expect(decideFill({ ...base, marker, mirrorSynced: true, held: null })).toEqual({ kind: 'none' });
  });
  it('does nothing when the device is ahead of the profile', () => {
    expect(decideFill({ ...base, marker: { ordinal: 3, includeVersion: 'v3' } })).toEqual({ kind: 'none' });
    expect(decideFill({ ...base, marker: { ordinal: 3, includeVersion: 'v3' }, mirrorSynced: true })).toEqual({ kind: 'none' });
  });
});

describe('the marker', () => {
  const memory = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m };
  };
  it('round-trips under mf-include-fill-<uid>', () => {
    const s = memory();
    expect(writeFillMarker('u1', { ordinal: 2, includeVersion: 'v2' }, s)).toBe(true);
    expect(s.m.get('mf-include-fill-u1')).toBe('{"ordinal":2,"includeVersion":"v2"}');
    expect(fillMarkerKey('u1')).toBe('mf-include-fill-u1');
    expect(readFillMarker('u1', s)).toEqual({ ordinal: 2, includeVersion: 'v2' });
    expect(readFillMarker('u2', s)).toBeNull();
  });
  it('fails soft on throwing storage and on junk', () => {
    const boom = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); } };
    expect(readFillMarker('u1', boom)).toBeNull();
    expect(writeFillMarker('u1', { ordinal: 2, includeVersion: 'v2' }, boom)).toBe(false);
    expect(readFillMarker('u1', { getItem: () => 'not json' })).toBeNull();
    expect(readFillMarker('u1', { getItem: () => '{"ordinal":"2","includeVersion":"v"}' })).toBeNull();
  });
});

const score = (over: Partial<MirroredScore>): MirroredScore => ({
  key: 'drv:a', chartId: 'eric/a', fileId: 'a', form: 'lilypond', version: 'sha-a', updatedAt: 't', text: 'x', ...over,
});

describe('stampMirror', () => {
  it('stamps only LilyPond scores that lack an includeVersion', async () => {
    const mirror = new InMemoryScoreMirror();
    await mirror.putScores([
      score({ key: 'drv:1', fileId: '1' }),
      score({ key: 'drv:2', fileId: '2', includeVersion: 'old' }),
      score({ key: 'drv:3', fileId: '3', form: 'barstock' }),
    ]);
    expect(scoreAfterStamp(score({ includeVersion: 'x' }), 'v')).toBeNull();
    expect(await stampMirror(mirror, 'inc-2')).toBe(1);
    expect((await mirror.getScore('drv:1'))!.includeVersion).toBe('inc-2');
    expect((await mirror.getScore('drv:2'))!.includeVersion).toBe('old');
    expect((await mirror.getScore('drv:3'))!.includeVersion).toBeUndefined();
  });

  it('a full stamp pass leaves a release score as it is', async () => {
    const mirror = new InMemoryScoreMirror();
    await mirror.putScores([score({ key: 'rel:eric/a', fileId: '', includeVersion: 'old' })]);
    expect(await stampMirror(mirror, 'new')).toBe(0);
    expect((await mirror.getScore('rel:eric/a'))!.includeVersion).toBe('old');
  });

  it('a full stamp pass skips a release score by its key, not by its being stamped already', async () => {
    const mirror = new InMemoryScoreMirror();
    // A release score with no includeVersion is a state the device library pass never writes: it is here
    // only to tell the key rule from an "already stamped" rule.
    await mirror.putScores([
      score({ key: 'rel:eric/a', fileId: '' }),
      score({ key: 'drv:1', fileId: '1' }),
    ]);
    expect(await stampMirror(mirror, 'new')).toBe(1);
    expect((await mirror.getScore('rel:eric/a'))!.includeVersion).toBeUndefined();
    expect((await mirror.getScore('drv:1'))!.includeVersion).toBe('new');
  });

  it('a full stamp pass never reads a release score', async () => {
    const mirror = new InMemoryScoreMirror();
    await mirror.putScores([
      score({ key: 'rel:eric/a', fileId: '', includeVersion: 'old' }),
      score({ key: 'rel:eric/b', fileId: '', includeVersion: 'old' }),
      score({ key: 'drv:1', fileId: '1' }),
    ]);
    const getScore = vi.spyOn(mirror, 'getScore');
    expect(await stampMirror(mirror, 'new')).toBe(1);
    expect(getScore.mock.calls.map((c) => c[0])).toEqual(['drv:1']);
    getScore.mockRestore();
  });

  it('a full stamp pass reads only the scores whose head carries no includeVersion (#959)', async () => {
    const mirror = new InMemoryScoreMirror();
    await mirror.putScores([
      score({ key: 'drv:1', fileId: '1' }),
      score({ key: 'drv:2', fileId: '2', form: 'barstock' }), // a head cannot tell the form: still read
      score({ key: 'drv:3', fileId: '3', includeVersion: 'inc-2' }),
      score({ key: 'drv:4', fileId: '4', includeVersion: 'old' }), // has one, though not the current one
      score({ key: 'rel:eric/a', fileId: '', includeVersion: 'inc-2' }),
      score({ key: 'rel:eric/b', fileId: '' }),
    ]);
    const getScore = vi.spyOn(mirror, 'getScore');
    expect(await stampMirror(mirror, 'inc-2')).toBe(1);
    expect(getScore.mock.calls.map((c) => c[0])).toEqual(['drv:1', 'drv:2']);
    getScore.mockRestore();
    expect((await mirror.getScore('drv:1'))!.includeVersion).toBe('inc-2');
    expect((await mirror.getScore('drv:2'))!.includeVersion).toBeUndefined();
    expect((await mirror.getScore('drv:4'))!.includeVersion).toBe('old');
  });

  it('fullStampKeys: every head but the release scores and those that carry an includeVersion', () => {
    const head = (key: string, includeVersion?: string) =>
      ({ key, fileId: key, version: 'v', updatedAt: 't', ...(includeVersion ? { includeVersion } : {}) });
    expect(fullStampKeys([
      head('drv:1'), head('drv:2', 'inc-2'), head('drv:3', 'old'), head('rel:eric/a'), head('rel:eric/b', 'inc-2'), head('drv:4'),
    ])).toEqual(['drv:1', 'drv:4']);
    expect(fullStampKeys([])).toEqual([]);
  });

  it('a score a sync rewrites after the full pass listed it as stamped is left for the keys pass, which stamps it (#959)', async () => {
    const mirror = new InMemoryScoreMirror();
    await mirror.putScores([score({ key: 'drv:1', fileId: '1', includeVersion: 'inc-2' })]);
    const realHeads = mirror.listHeads.bind(mirror);
    vi.spyOn(mirror, 'listHeads').mockImplementationOnce(async () => {
      const heads = await realHeads();
      // The sync's write (mirrorSync.ts): new bytes, so filledScore drops the includeVersion.
      await mirror.fillScore(score({ key: 'drv:1', fileId: '1', version: 'sha-new', text: 'edited' }));
      return heads;
    });
    expect(await stampMirror(mirror, 'inc-2')).toBe(0);
    expect((await mirror.getScore('drv:1'))!.includeVersion).toBeUndefined();
    // The sync logs the key it wrote; the keys pass over it reads the new body.
    expect(await stampMirror(mirror, 'inc-2', ['drv:1'])).toBe(1);
    expect(await mirror.getScore('drv:1')).toMatchObject({ version: 'sha-new', includeVersion: 'inc-2' });
  });

  const three = async () => {
    const mirror = new InMemoryScoreMirror();
    await mirror.putScores([
      score({ key: 'drv:1', fileId: '1' }),
      score({ key: 'drv:2', fileId: '2' }),
      score({ key: 'drv:3', fileId: '3' }),
    ]);
    return mirror;
  };

  it('given keys, reads exactly those scores and never lists the mirror (#916)', async () => {
    const mirror = await three();
    const getScore = vi.spyOn(mirror, 'getScore');
    const listHeads = vi.spyOn(mirror, 'listHeads');
    expect(await stampMirror(mirror, 'inc-2', ['drv:2', 'drv:gone', 'drv:2'])).toBe(1);
    expect(listHeads).not.toHaveBeenCalled();
    expect(getScore.mock.calls.map((c) => c[0])).toEqual(['drv:2', 'drv:gone']);
    getScore.mockRestore();
    expect((await mirror.getScore('drv:1'))!.includeVersion).toBeUndefined();
    expect((await mirror.getScore('drv:2'))!.includeVersion).toBe('inc-2');
    expect((await mirror.getScore('drv:3'))!.includeVersion).toBeUndefined();
  });

  it('given no keys to read, touches the mirror not at all', async () => {
    const mirror = await three();
    const calls = (['getScore', 'listHeads', 'mergeScoreFields'] as const).map((m) => vi.spyOn(mirror, m));
    expect(await stampMirror(mirror, 'inc-2', [])).toBe(0);
    for (const c of calls) expect(c).not.toHaveBeenCalled();
  });

  it('returns the merges applied, not attempted, when a score moved between read and merge', async () => {
    const mirror = await three();
    const merge = mirror.mergeScoreFields.bind(mirror);
    vi.spyOn(mirror, 'mergeScoreFields').mockImplementation(async (updates) => {
      // A sync stores new bytes for drv:2 after the stamp read it.
      await mirror.putScores([score({ key: 'drv:2', fileId: '2', version: 'sha-new', text: 'edited' })]);
      return merge(updates);
    });
    expect(await stampMirror(mirror, 'inc-2')).toBe(2);
    expect((await mirror.getScore('drv:2'))).toMatchObject({ version: 'sha-new', text: 'edited' });
    expect((await mirror.getScore('drv:2'))!.includeVersion).toBeUndefined();
    expect((await mirror.getScore('drv:1'))!.includeVersion).toBe('inc-2');
  });

  it('sums the applied merges across chunks', async () => {
    const mirror = new InMemoryScoreMirror();
    const n = DEVICE_FILL_CHUNK + 3;
    await mirror.putScores(Array.from({ length: n }, (_, i) => score({ key: `drv:${i}`, fileId: `${i}` })));
    expect(await stampMirror(mirror, 'inc-2')).toBe(n);
  });
});

describe('stampMirror on a mirror with strict methods', () => {
  it('reads and merges through them, so a storage failure rejects instead of reading as nothing to stamp', async () => {
    const mirror = new InMemoryScoreMirror();
    await mirror.putScores([score({ key: 'drv:1', fileId: '1' })]);
    const plain = (['listHeads', 'getScore', 'mergeScoreFields'] as const).map((m) => vi.spyOn(mirror, m));
    const strict = {
      listHeads: vi.fn(async () => [{ key: 'drv:1', fileId: '1', version: 'sha-a', updatedAt: 't' }]),
      getScore: vi.fn(async () => score({ key: 'drv:1', fileId: '1' })),
      mergeScoreFields: vi.fn(async () => 1),
    };
    const withStrict = Object.assign(mirror, { strict });
    expect(await stampMirror(withStrict, 'inc-2')).toBe(1);
    expect(await stampMirror(withStrict, 'inc-2', ['drv:1'])).toBe(1);
    for (const p of plain) expect(p).not.toHaveBeenCalled();
    strict.getScore.mockRejectedValueOnce(new Error('disk'));
    await expect(stampMirror(withStrict, 'inc-2', ['drv:1'])).rejects.toThrow('disk');
    strict.listHeads.mockRejectedValueOnce(new Error('disk'));
    await expect(stampMirror(withStrict, 'inc-2')).rejects.toThrow('disk');
  });
});

describe('planStampPass', () => {
  it('the first pass for a mirror is full and covers every key fetched so far', () => {
    expect(planStampPass(NOTHING_STAMPED, ['drv:1', 'drv:2'])).toEqual({ kind: 'full', next: { fullDone: true, taken: 2 } });
    expect(planStampPass(NOTHING_STAMPED, [])).toEqual({ kind: 'full', next: { fullDone: true, taken: 0 } });
  });
  it('a later pass takes only the keys fetched since, each once', () => {
    expect(planStampPass({ fullDone: true, taken: 2 }, ['drv:1', 'drv:2', 'drv:3', 'drv:1', 'drv:3']))
      .toEqual({ kind: 'keys', keys: ['drv:3', 'drv:1'], next: { fullDone: true, taken: 5 } });
  });
  it('nothing fetched since the last pass: no pass', () => {
    expect(planStampPass({ fullDone: true, taken: 2 }, ['drv:1', 'drv:2'])).toEqual({ kind: 'none' });
  });
  it('a log shorter than what was taken (it restarted) gets a full pass again', () => {
    expect(planStampPass({ fullDone: true, taken: 5 }, ['drv:9'])).toEqual({ kind: 'full', next: { fullDone: true, taken: 1 } });
  });
});

describe('nextMirrorSyncs', () => {
  const A = { name: 'a' };
  const B = { name: 'b' };
  const none = { mirror: null as typeof A | null, count: 0, fetchedKeys: [] as readonly string[] };
  it('counts a completed sync and appends its keys', () => {
    const one = nextMirrorSyncs(none, A, ['drv:1'], true);
    expect(one).toEqual({ mirror: A, count: 1, fetchedKeys: ['drv:1'] });
    expect(nextMirrorSyncs(one, A, ['drv:2', 'drv:1'], true)).toEqual({ mirror: A, count: 2, fetchedKeys: ['drv:1', 'drv:2', 'drv:1'] });
  });
  it('a sync that fetched nothing keeps the same key log', () => {
    const one = nextMirrorSyncs(none, A, ['drv:1'], true);
    const two = nextMirrorSyncs(one, A, [], true);
    expect(two.count).toBe(2);
    expect(two.fetchedKeys).toBe(one.fetchedKeys);
  });
  it('restarts the count and the log with the mirror', () => {
    const one = nextMirrorSyncs(none, A, ['drv:1'], true);
    expect(nextMirrorSyncs(one, B, ['drv:9'], true)).toEqual({ mirror: B, count: 1, fetchedKeys: ['drv:9'] });
  });
  it('a sync whose listing was replaced does not count, but its keys are kept', () => {
    const one = nextMirrorSyncs(none, A, ['drv:1'], true);
    expect(nextMirrorSyncs(one, A, ['drv:2'], false)).toEqual({ mirror: A, count: 1, fetchedKeys: ['drv:1', 'drv:2'] });
  });
  it('a replaced sync can be the first for its mirror', () => {
    expect(nextMirrorSyncs(none, A, ['drv:1'], false)).toEqual({ mirror: A, count: 0, fetchedKeys: ['drv:1'] });
  });
});

describe('stampDoneLine', () => {
  it('names the pass and the merges applied', () => {
    expect(stampDoneLine('full', 0)).toBe('[import] stamp: full pass, 0 stamped');
    expect(stampDoneLine(3, 2)).toBe('[import] stamp: read 3 scores, 2 stamped');
    expect(stampDoneLine(1, 0)).toBe('[import] stamp: read 1 score, 0 stamped');
    expect(stampSkippedLine(new Error('idb'))).toBe('[import] stamp: skipped, idb');
  });
});

describe('seedMirrorFromRelease', () => {
  const T1 = '2026-11-01T10:00:00.000Z';
  const T2 = '2026-11-02T10:00:00.000Z';
  interface ZipChart { id: string; text: string; format?: 'lilypond' | 'barstock'; baseOctave?: number; claim?: string }
  const CORES: ZipChart[] = [
    { id: 'eric/a', text: '\\version "2.24"\n{ a }', baseOctave: 1 },
    { id: 'eric/b', text: '\\version "2.24"\n{ b }' },
    { id: 'eric/c', text: 'Title: C\n| C |', format: 'barstock' },
  ];

  /** A release zip as the publish workflow builds it; `claim` overrides a chart's manifest hash. */
  async function releaseZip(
    cores: readonly ZipChart[],
    over: { ordinal?: number; tag?: string; includeVersion?: string; noInclude?: boolean; badInclude?: boolean } = {},
  ): Promise<Uint8Array> {
    const ordinal = over.ordinal ?? 2;
    const includeVersion = over.includeVersion ?? `inc-${ordinal}`;
    const shas = await Promise.all(cores.map((c) => sha256Hex(strToU8(c.text))));
    const { manifest } = buildBundleManifest({
      charts: cores.map((c, i) => ({ chartId: c.id, title: c.id, format: c.format ?? 'lilypond', sha256: shas[i] })),
      setlists: [],
      now: '2026-11-01T00:00:00Z',
    });
    const bytes = Object.fromEntries(manifest.charts.map((c, i) => [c.path, strToU8(cores[i].text)]));
    const files = unzipSync(await packBundle({ manifest, setlists: {}, charts: bytes }));
    const m = JSON.parse(strFromU8(files['manifest.json']));
    m.release = { ordinal, tag: over.tag ?? `bundle-${ordinal}`, publishedAt: '2026-11-01T00:00:00Z' };
    cores.forEach((c, i) => {
      if (c.baseOctave !== undefined) m.charts[i].baseOctave = c.baseOctave;
      if (c.claim) m.charts[i].sha256 = c.claim;
    });
    if (!over.noInclude) {
      const inc = strToU8(`inc ${includeVersion}`);
      const sha = over.badInclude ? '0'.repeat(64) : await sha256Hex(inc);
      m.lilypond = { includeVersion, includes: [{ path: 'includes/Include/a.ily', sha256: sha }] };
      files['includes/Include/a.ily'] = inc;
    }
    files['manifest.json'] = strToU8(JSON.stringify(m));
    return zipSync(files);
  }

  const listedOf = async (fileId: string, chartId: string | undefined, text: string, format: StoredChart['format'] = 'lilypond', updatedAt = T1): Promise<StoredChart> => ({
    id: fileId, title: fileId, format, ...(chartId ? { chartId } : {}), sha256: await sha256Hex(strToU8(text)), updatedAt, createdAt: T1,
  });
  const listingOf = (cores: readonly ZipChart[]) => Promise.all(cores.map((c, i) => listedOf(`f${i + 1}`, c.id, c.text, c.format)));

  it('fills an empty device from the zip under each listed file, so the sync then fetches none of them', async () => {
    const mirror = new InMemoryScoreMirror();
    const listed = await listingOf(CORES);
    const download = vi.fn(async () => releaseZip(CORES));
    const out = await seedMirrorFromRelease(HELD, listed, { mirror, download });
    expect(download).toHaveBeenCalledWith('bundle-2');
    expect(out).toEqual({ marker: { ordinal: 2, includeVersion: 'inc-2' }, scores: 3 });
    expect((await mirror.getInclude('inc-2'))!.files).toEqual({ 'Include/a.ily': 'inc inc-2' });
    expect(await mirror.getScore('drv:f1')).toEqual({
      key: 'drv:f1', chartId: 'eric/a', fileId: 'f1', form: 'lilypond', version: listed[0].sha256, updatedAt: T1,
      text: CORES[0].text, baseOctave: 1, release: 2, includeVersion: 'inc-2',
    });
    expect(await mirror.getScore('drv:f3')).toEqual({
      key: 'drv:f3', chartId: 'eric/c', fileId: 'f3', form: 'barstock', version: listed[2].sha256, updatedAt: T1,
      text: CORES[2].text, release: 2,
    });
    expect(planMirrorSync(listed, await mirror.listHeads())).toEqual({ fetch: [], drop: [] });
  });

  it('writes in chunks of DEVICE_FILL_CHUNK and refuses a chunk that does not read back', async () => {
    const many: ZipChart[] = Array.from({ length: DEVICE_FILL_CHUNK + 3 }, (_, i) => ({ id: `eric/s${i}`, text: `{ s${i} }` }));
    const listed = await listingOf(many);
    const mirror = new InMemoryScoreMirror();
    const put = vi.spyOn(mirror, 'putScoresIfUnchanged');
    const out = await seedMirrorFromRelease(HELD, listed, { mirror, download: async () => releaseZip(many) });
    expect(put.mock.calls.map((c) => c[0].length)).toEqual([DEVICE_FILL_CHUNK, 3]);
    expect(out.scores).toBe(DEVICE_FILL_CHUNK + 3);

    // A mirror with no IndexedDB swallows writes (and reports none stale): the seed fails and no marker is returned.
    const deaf = new InMemoryScoreMirror();
    vi.spyOn(deaf, 'putScoresIfUnchanged').mockResolvedValue([]);
    await expect(seedMirrorFromRelease(HELD, listed, { mirror: deaf, download: async () => releaseZip(many) })).rejects.toThrow('did not reach the device');
  });

  it('on a small update writes only the changed file and merges the bundle fields into the rest', async () => {
    const mirror = new InMemoryScoreMirror();
    const listed2 = await listingOf(CORES);
    await seedMirrorFromRelease(HELD, listed2, { mirror, download: async () => releaseZip(CORES) });

    const B3: ZipChart = { id: 'eric/b', text: '\\version "2.24"\n{ b b }' };
    const cores3 = [CORES[0], B3, CORES[2]];
    const listed3 = [listed2[0], await listedOf('f2', 'eric/b', B3.text, 'lilypond', T2), listed2[2]];
    const HELD3 = { ordinal: 3, tag: 'bundle-3' };
    const zip3 = await releaseZip(cores3, { ordinal: 3 });
    const put = vi.spyOn(mirror, 'putScoresIfUnchanged');
    const merge = vi.spyOn(mirror, 'mergeScoreFields');
    const out = await seedMirrorFromRelease(HELD3, listed3, { mirror, download: async () => zip3 });
    expect(put.mock.calls.flatMap((c) => c[0]).map((w) => w.score.key)).toEqual(['drv:f2']);
    expect(merge.mock.calls.flatMap((c) => c[0]).map((m) => m.key).sort()).toEqual(['drv:f1', 'drv:f3']);
    expect(out).toEqual({ marker: { ordinal: 3, includeVersion: 'inc-3' }, scores: 3 });
    expect(await mirror.getScore('drv:f2')).toMatchObject({ text: B3.text, version: listed3[1].sha256, updatedAt: T2, release: 3, includeVersion: 'inc-3' });
    expect(await mirror.getScore('drv:f1')).toMatchObject({ text: CORES[0].text, updatedAt: T1, baseOctave: 1, release: 3, includeVersion: 'inc-3' });
    expect(await mirror.getScore('drv:f3')).toMatchObject({ release: 3 });

    // The same release again changes nothing.
    put.mockClear();
    merge.mockClear();
    const again = await seedMirrorFromRelease(HELD3, listed3, { mirror, download: async () => zip3 });
    expect(again.scores).toBe(0);
    expect(put).not.toHaveBeenCalled();
    expect(merge.mock.calls.flatMap((c) => c[0])).toEqual([]);
  });

  it('does not write an edited chart (listed with no hash); a mirrored LilyPond copy only takes the includeVersion', async () => {
    const mirror = new InMemoryScoreMirror();
    const edited: StoredChart = { ...(await listedOf('f1', 'eric/a', 'mine')), sha256: undefined };
    const editedBs: StoredChart = { ...(await listedOf('f9', 'eric/c', 'mine', 'barstock')), sha256: undefined };
    const neverSynced: StoredChart = { ...(await listedOf('f2', 'eric/b', 'mine')), sha256: undefined };
    await mirror.putScores([
      score({ key: 'drv:f1', fileId: 'f1', version: '', updatedAt: T1, text: 'mine' }),
      score({ key: 'drv:f9', fileId: 'f9', chartId: 'eric/c', form: 'barstock', version: '', updatedAt: T1, text: 'mine' }),
    ]);
    const out = await seedMirrorFromRelease(HELD, [edited, editedBs, neverSynced], { mirror, download: async () => releaseZip(CORES) });
    expect(out.scores).toBe(1);
    const f1 = (await mirror.getScore('drv:f1'))!;
    expect(f1).toMatchObject({ text: 'mine', version: '', includeVersion: 'inc-2' });
    expect(f1.release).toBeUndefined();
    expect(f1.baseOctave).toBeUndefined();
    expect((await mirror.getScore('drv:f9'))!.includeVersion).toBeUndefined();
    expect(await mirror.getScore('drv:f2')).toBeUndefined();
  });

  it('does not write a listed file the zip does not carry under the same id and hash, nor bytes that do not hash to it', async () => {
    const mirror = new InMemoryScoreMirror();
    const otherBytes = await listedOf('f1', 'eric/a', 'not what the zip carries');
    const unknownId = await listedOf('f2', 'eric/zz', CORES[1].text);
    const noChartId = await listedOf('f3', undefined, CORES[1].text);
    const pdf = await listedOf('f4', 'eric/b', CORES[1].text, 'pdf-upload');
    // The manifest claims the hash Drive lists for eric/b, but the bytes in the zip are other bytes.
    const liar = await listedOf('f5', 'eric/b', 'claimed bytes');
    const cores = [CORES[0], { ...CORES[1], claim: liar.sha256 }];
    const out = await seedMirrorFromRelease(HELD, [otherBytes, unknownId, noChartId, pdf, liar], { mirror, download: async () => releaseZip(cores) });
    expect(out).toEqual({ marker: { ordinal: 2, includeVersion: 'inc-2' }, scores: 0 });
    expect(await mirror.listHeads()).toEqual([]);
  });

  it.each([
    ['a zip that is not the held release', { tag: 'bundle-9' }, 'the downloaded zip is not bundle-2'],
    ['an Include file that does not hash to the manifest', { badInclude: true }, 'does not match the manifest'],
    ['a zip with no Include set', { noInclude: true }, 'no complete Include set'],
  ])('refuses %s and leaves the mirror untouched', async (_name, over, message) => {
    const mirror = new InMemoryScoreMirror();
    const held = score({ key: 'drv:f1', fileId: 'f1', version: 'old', text: 'old' });
    await mirror.putScores([held]);
    const listed = await listingOf(CORES);
    await expect(seedMirrorFromRelease(HELD, listed, { mirror, download: async () => releaseZip(CORES, over) })).rejects.toThrow(message);
    expect(await mirror.listHeads()).toHaveLength(1);
    expect(await mirror.getScore('drv:f1')).toEqual(held);
    expect(await mirror.getInclude('inc-2')).toBeUndefined();
  });

  it('propagates a download failure', async () => {
    await expect(seedMirrorFromRelease(HELD, [], { mirror: new InMemoryScoreMirror(), download: async () => { throw new Error('offline'); } })).rejects.toThrow('offline');
  });

  it('writes nothing once the signal aborts (a sign-out mid-download)', async () => {
    const mirror = new InMemoryScoreMirror();
    const listed = await listingOf(CORES);
    const controller = new AbortController();
    const zip = await releaseZip(CORES);
    const run = seedMirrorFromRelease(HELD, listed, {
      mirror, signal: controller.signal, download: async () => { controller.abort(); return zip; },
    });
    await expect(run).rejects.toBeInstanceOf(FillAbortedError);
    expect(await mirror.listHeads()).toEqual([]);
    expect(await mirror.getInclude('inc-2')).toBeUndefined();
  });

  describe('beside a Drive sync on the same mirror (the 15 s timeout path)', () => {
    /** A Drive store whose downloads wait until released. */
    function gatedStore(texts: Record<string, string>) {
      const waiting: Array<() => void> = [];
      let open = false;
      const getChartText = vi.fn(async (id: string) => {
        if (!open) await new Promise<void>((r) => waiting.push(r));
        return texts[id];
      });
      return { store: { getChartText }, getChartText, releaseAll: () => { open = true; while (waiting.length) waiting.shift()!(); } };
    }

    it('a chart the seed wrote before a sync worker reached it is not downloaded, and each chart ends once at the listed version', async () => {
      const many: ZipChart[] = Array.from({ length: 6 }, (_, i) => ({ id: `eric/s${i}`, text: `{ s${i} }` }));
      const listed = await listingOf(many);
      const mirror = new InMemoryScoreMirror();
      const { store, getChartText, releaseAll } = gatedStore(Object.fromEntries(listed.map((l, i) => [l.id, many[i].text])));
      // The sync plans all six and starts four; the seed lands while they wait.
      const syncing = syncMirror(store, mirror, listed);
      await vi.waitFor(() => expect(getChartText).toHaveBeenCalledTimes(4));
      await seedMirrorFromRelease(HELD, listed, { mirror, download: async () => releaseZip(many) });
      releaseAll();
      await expect(syncing).resolves.toMatchObject({ fetched: 4, dropped: 0 });
      expect(getChartText.mock.calls.map((c) => c[0])).toEqual(['f1', 'f2', 'f3', 'f4']);
      const heads = await mirror.listHeads();
      expect(heads.map((h) => h.key).sort()).toEqual(listed.map((l) => `drv:${l.id}`).sort());
      for (const l of listed) {
        expect(await mirror.getScore(`drv:${l.id}`)).toMatchObject({ version: l.sha256, updatedAt: l.updatedAt, release: 2 });
      }
    });

    it('a newer version the sync stores before the seed writes survives the seed', async () => {
      const mirror = new InMemoryScoreMirror();
      const listed = [await listedOf('f1', 'eric/a', CORES[0].text)];
      const newer = await listedOf('f1', 'eric/a', 'my edit', 'lilypond', T2);
      const realHeads = mirror.listHeads.bind(mirror);
      // The seed reads the mirror (empty), then the user's edit syncs in before the seed's write.
      vi.spyOn(mirror, 'listHeads').mockImplementationOnce(async () => {
        const snapshot = await realHeads();
        await syncMirror({ getChartText: async () => 'my edit' }, mirror, [newer]);
        return snapshot;
      });
      const out = await seedMirrorFromRelease(HELD, listed, { mirror, download: async () => releaseZip(CORES) });
      const f1 = await mirror.getScore('drv:f1');
      expect(f1).toMatchObject({ text: 'my edit', version: newer.sha256, updatedAt: T2 });
      // The one chunk was skipped whole (no read-back failure); the newer score
      // only takes the stamp, as any unstamped LilyPond score does.
      expect(f1!.release).toBeUndefined();
      expect(f1!.includeVersion).toBe('inc-2');
      expect(out.scores).toBe(1);
    });

    it('a chart the sync fills from Drive with the same bytes before the seed writes still takes the bundle fields', async () => {
      const mirror = new InMemoryScoreMirror();
      const listed = await listingOf(CORES);
      const realHeads = mirror.listHeads.bind(mirror);
      // The seed sees an empty mirror, then the sync fills f1 from Drive (same hash, same updatedAt).
      vi.spyOn(mirror, 'listHeads').mockImplementationOnce(async () => {
        const snapshot = await realHeads();
        await syncMirror({ getChartText: async () => CORES[0].text }, mirror, [listed[0]]);
        return snapshot;
      });
      const out = await seedMirrorFromRelease(HELD, listed, { mirror, download: async () => releaseZip(CORES) });
      expect(await mirror.getScore('drv:f1')).toMatchObject({
        text: CORES[0].text, version: listed[0].sha256, updatedAt: T1, baseOctave: 1, release: 2, includeVersion: 'inc-2',
      });
      expect((await mirror.listHeads()).filter((h) => h.key === 'drv:f1')).toHaveLength(1);
      expect(out.scores).toBe(3);
    });

    it('a chunk whose writes are swallowed while an older copy of its last key exists fails the read-back', async () => {
      const mirror = new InMemoryScoreMirror();
      const listed = await listingOf(CORES);
      await mirror.putScores([score({ key: 'drv:f3', fileId: 'f3', chartId: 'eric/c', form: 'barstock', version: 'old', updatedAt: '2026-10-01T00:00:00.000Z', text: 'old' })]);
      // The transaction fails: nothing is written and nothing is reported stale.
      vi.spyOn(mirror, 'putScoresIfUnchanged').mockResolvedValue([]);
      await expect(seedMirrorFromRelease(HELD, listed, { mirror, download: async () => releaseZip(CORES) })).rejects.toThrow('did not reach the device');
    });

    it('a chart the sync drops before the seed writes stays dropped', async () => {
      const mirror = new InMemoryScoreMirror();
      const listed = await listingOf(CORES);
      await mirror.putScores([score({ key: 'drv:f2', fileId: 'f2', chartId: 'eric/b', version: 'old', updatedAt: '2026-10-01T00:00:00.000Z', text: 'old' })]);
      const realHeads = mirror.listHeads.bind(mirror);
      // The seed reads f2 at an old version, then a newer listing without f2 drops it.
      vi.spyOn(mirror, 'listHeads').mockImplementationOnce(async () => {
        const snapshot = await realHeads();
        await syncMirror({ getChartText: async () => '' }, mirror, []);
        return snapshot;
      });
      const out = await seedMirrorFromRelease(HELD, listed, { mirror, download: async () => releaseZip(CORES) });
      expect(await mirror.getScore('drv:f2')).toBeUndefined();
      expect(await mirror.getScore('drv:f1')).toMatchObject({ text: CORES[0].text });
      expect(await mirror.getScore('drv:f3')).toMatchObject({ text: CORES[2].text });
      expect(out.scores).toBe(2);
    });
  });
});

describe('settledWithin', () => {
  it('is 15 s for the sync wait', () => {
    expect(SEED_WAIT_MS).toBe(15_000);
  });
  it('resolves when the promise settles, either way', async () => {
    await expect(settledWithin(Promise.resolve(1), 1000)).resolves.toBeUndefined();
    await expect(settledWithin(Promise.reject(new Error('x')), 1000)).resolves.toBeUndefined();
  });
  it('resolves after the deadline when the promise never settles', async () => {
    vi.useFakeTimers();
    try {
      let done = false;
      void settledWithin(new Promise(() => {}), 1000).then(() => { done = true; });
      await vi.advanceTimersByTimeAsync(999);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(done).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('mergeScoreFields', () => {
  it('merges when the version still matches and skips a score a sync rewrote', async () => {
    const mirror = new InMemoryScoreMirror();
    await mirror.putScores([score({ key: 'drv:1', fileId: '1' }), score({ key: 'drv:2', fileId: '2' })]);
    // Both read at version sha-a; a sync stores new bytes for drv:2 before the merge lands.
    await mirror.putScores([score({ key: 'drv:2', fileId: '2', version: 'sha-new', text: 'new' })]);
    await mirror.mergeScoreFields([
      { key: 'drv:1', version: 'sha-a', fields: { release: 2, includeVersion: 'inc-2' } },
      { key: 'drv:2', version: 'sha-a', fields: { release: 2, includeVersion: 'inc-2' } },
      { key: 'drv:gone', version: 'sha-a', fields: { release: 2 } },
    ]);
    expect(await mirror.getScore('drv:1')).toMatchObject({ release: 2, includeVersion: 'inc-2', text: 'x' });
    expect(await mirror.getScore('drv:2')).toMatchObject({ version: 'sha-new', text: 'new' });
    expect((await mirror.getScore('drv:2'))!.includeVersion).toBeUndefined();
    expect(await mirror.getScore('drv:gone')).toBeUndefined();
  });
});

describe('fill console lines', () => {
  it('match the plan', () => {
    expect(fillDoneLine('bundle-2', 812, 3100)).toBe('[import] filled this device from bundle-2 (Include set + 812 scores) in 3 s');
    expect(fillSkippedLine(new Error('offline'))).toBe('[import] fill skipped: offline');
    expect(fillSkippedLine('x')).toBe('[import] fill skipped: x');
  });
});
