import { describe, expect, it } from 'vitest';
import type { MirrorHead } from '@/storage/scoreMirrorLogic';
import type { StoredChart } from '@/storage/driveTypes';
import type { LibraryRow } from './deviceLibraryLogic';
import {
  NO_OPEN_CHARTS, heldCopyGatesOpen, heldCopyRefreshFields, heldCopyRefreshLine, heldCopyStillAsListed, isOpenChart, openChartsOf, planHeldCopyRefresh,
  type HeldCopyGates, type HeldCopyRefreshResult,
} from './heldCopyRefreshLogic';

const OLD = 'a'.repeat(64);
const NEW = 'b'.repeat(64);
const OTHER = 'c'.repeat(64);
const AT = '2026-11-21T10:00:00.000Z';

const chart = (over: Partial<StoredChart> = {}): StoredChart => ({
  id: 'f1', title: "Don't Think Twice", format: 'lilypond', chartId: 'neonscribe/dont-think-twice', sha256: OLD,
  updatedAt: AT, createdAt: AT, ...over,
});
const drvHead = (over: Partial<MirrorHead> = {}): MirrorHead => ({ key: 'drv:f1', fileId: 'f1', version: OLD, updatedAt: AT, ...over });
const relHead = (chartId = 'neonscribe/dont-think-twice', version = NEW): MirrorHead => ({ key: `rel:${chartId}`, fileId: '', version, updatedAt: '' });
const ROWS: LibraryRow[] = [{ chartId: 'neonscribe/dont-think-twice', sha256: NEW }];
const hashes = (entries: Record<string, string> = { 'drv:f1': OLD }) => new Map(Object.entries(entries));

const plan = (over: Partial<Parameters<typeof planHeldCopyRefresh>[0]> = {}) => planHeldCopyRefresh({
  held: [chart()], heads: [drvHead(), relHead()], rows: ROWS, open: NO_OPEN_CHARTS, textHashes: hashes(), ...over,
});
const NOTHING = { refresh: [], unhashed: [], edited: 0, untagged: 0, notReady: 0, open: 0 };

describe('planHeldCopyRefresh', () => {
  it('refreshes an unchanged held copy that differs from the catalog', () => {
    expect(plan()).toEqual({
      ...NOTHING,
      refresh: [{ fileId: 'f1', chartId: 'neonscribe/dont-think-twice', fromHash: OLD, toHash: NEW }],
    });
  });

  describe('condition 1: a LilyPond chart with a chart id a catalog row carries', () => {
    it('leaves a chord chart alone', () => expect(plan({ held: [chart({ format: 'barstock' })] })).toEqual(NOTHING));
    it('leaves an uploaded PDF alone', () => expect(plan({ held: [chart({ format: 'pdf-upload' })] })).toEqual(NOTHING));
    it('leaves a chart with no chart id alone', () => expect(plan({ held: [chart({ chartId: undefined })] })).toEqual(NOTHING));
    it('leaves a chart with no catalog twin alone', () =>
      expect(plan({ held: [chart({ chartId: 'someone/else' })] })).toEqual(NOTHING));
  });

  describe('condition 2: a tag, and the text on the device hashes to it', () => {
    it('counts a copy with no tag and leaves it alone', () =>
      expect(plan({ held: [chart({ sha256: undefined })] })).toEqual({ ...NOTHING, untagged: 1 }));
    it('counts a copy whose text no longer hashes to its tag and leaves it alone', () =>
      expect(plan({ textHashes: hashes({ 'drv:f1': OTHER }) })).toEqual({ ...NOTHING, edited: 1 }));
    it('names a copy whose text hash it was not given, and plans nothing for it', () =>
      expect(plan({ textHashes: new Map() })).toEqual({ ...NOTHING, unhashed: ['drv:f1'] }));
    it('asks for no hash when another condition already rules the copy out', () => {
      expect(plan({ textHashes: new Map(), heads: [drvHead()] }).unhashed).toEqual([]);
      expect(plan({ textHashes: new Map(), open: { fileIds: ['f1'], chartIds: [] } }).unhashed).toEqual([]);
      expect(plan({ textHashes: new Map(), held: [chart({ sha256: NEW })] }).unhashed).toEqual([]);
    });
    it('waits for a device copy that is not the listed file: none, another version, another time, or no time', () => {
      for (const heads of [
        [relHead()],
        [drvHead({ version: OTHER }), relHead()],
        [drvHead({ updatedAt: '2026-11-22T10:00:00.000Z' }), relHead()],
        [drvHead({ updatedAt: '' }), relHead()],
      ]) {
        expect(plan({ heads })).toEqual({ ...NOTHING, notReady: 1 });
      }
      expect(plan({ held: [chart({ updatedAt: '' })], heads: [drvHead({ updatedAt: '' }), relHead()] })).toEqual({ ...NOTHING, notReady: 1 });
    });
  });

  it('condition 3: leaves a copy whose tag is the catalog hash alone, edited or not', () => {
    expect(plan({ held: [chart({ sha256: NEW })], heads: [drvHead({ version: NEW }), relHead()], textHashes: hashes({ 'drv:f1': OTHER }) })).toEqual(NOTHING);
  });

  describe('condition 4: the device holds the release score at the catalog hash', () => {
    it('waits when there is no release score', () => expect(plan({ heads: [drvHead()] })).toEqual({ ...NOTHING, notReady: 1 }));
    it('waits when the release score is another version', () =>
      expect(plan({ heads: [drvHead(), relHead(undefined, OLD)] })).toEqual({ ...NOTHING, notReady: 1 }));
  });

  describe('condition 5: not the chart open on screen', () => {
    it('leaves a copy open by its file id', () =>
      expect(plan({ open: { fileIds: ['f1'], chartIds: [] } })).toEqual({ ...NOTHING, open: 1 }));
    it('leaves a copy open by its chart id', () =>
      expect(plan({ open: { fileIds: [], chartIds: ['neonscribe/dont-think-twice'] } })).toEqual({ ...NOTHING, open: 1 }));
    it('refreshes it when another chart is open', () =>
      expect(plan({ open: { fileIds: ['f9'], chartIds: ['neonscribe/wave'] } }).refresh).toHaveLength(1));
  });

  it('plans two held copies of one chart id each by its own file', () => {
    const result = plan({
      held: [chart(), chart({ id: 'f2', title: "Don't Think Twice (2)" })],
      heads: [drvHead(), drvHead({ key: 'drv:f2', fileId: 'f2' }), relHead()],
      textHashes: hashes({ 'drv:f1': OLD, 'drv:f2': OLD }),
    });
    expect(result.refresh).toEqual([
      { fileId: 'f1', chartId: 'neonscribe/dont-think-twice', fromHash: OLD, toHash: NEW },
      { fileId: 'f2', chartId: 'neonscribe/dont-think-twice', fromHash: OLD, toHash: NEW },
    ]);
  });

  it('of two held copies of one chart id, refreshes the unchanged one and counts the edited and the untagged', () => {
    const result = plan({
      held: [chart(), chart({ id: 'f2' }), chart({ id: 'f3', sha256: undefined })],
      heads: [drvHead(), drvHead({ key: 'drv:f2', fileId: 'f2' }), drvHead({ key: 'drv:f3', fileId: 'f3', version: '' }), relHead()],
      textHashes: hashes({ 'drv:f1': OLD, 'drv:f2': OTHER }),
    });
    expect(result).toEqual({
      ...NOTHING, edited: 1, untagged: 1,
      refresh: [{ fileId: 'f1', chartId: 'neonscribe/dont-think-twice', fromHash: OLD, toHash: NEW }],
    });
  });

  it('plans nothing from empty inputs', () => expect(plan({ held: [], heads: [], rows: [] })).toEqual(NOTHING));
});

describe('openChartsOf, isOpenChart', () => {
  it('names nothing with no chart open', () => expect(openChartsOf({})).toEqual(NO_OPEN_CHARTS));
  it('names a Drive chart by its file id and its chart id', () => {
    expect(openChartsOf({ songId: 'drv:f1', row: { song_id: 'drv:f1', chart_id: 'neonscribe/wave' } }))
      .toEqual({ fileIds: ['f1'], chartIds: ['neonscribe/wave'] });
  });
  it('names a chart opened under its hosted id by the row the shelf shows for it', () => {
    expect(openChartsOf({ songId: 'wave', row: { song_id: 'drv:f1', chart_id: 'neonscribe/wave' } }))
      .toEqual({ fileIds: ['f1'], chartIds: ['neonscribe/wave'] });
  });
  it('names a Drive chart the shelf has no row for', () =>
    expect(openChartsOf({ songId: 'drv:f7#Old title' })).toEqual({ fileIds: ['f7'], chartIds: [] }));
  it('adds the chart a Groove Sync follower is on', () => {
    expect(openChartsOf({ songId: 'drv:f1', row: { song_id: 'drv:f1', chart_id: 'neonscribe/wave' }, followerChartId: 'neonscribe/all-of-me' }))
      .toEqual({ fileIds: ['f1'], chartIds: ['neonscribe/wave', 'neonscribe/all-of-me'] });
  });
  it('matches by file id or chart id', () => {
    const open = { fileIds: ['f1'], chartIds: ['neonscribe/wave'] };
    expect(isOpenChart({ fileId: 'f1', chartId: 'x/y' }, open)).toBe(true);
    expect(isOpenChart({ fileId: 'f2', chartId: 'neonscribe/wave' }, open)).toBe(true);
    expect(isOpenChart({ fileId: 'f2', chartId: 'x/y' }, open)).toBe(false);
  });
});

describe('heldCopyGatesOpen', () => {
  const ON: HeldCopyGates = { driveConnected: true, renderOnDevice: true, deviceLibrary: true, heldCopyRefresh: true, online: true };
  it('is open with every gate on', () => expect(heldCopyGatesOpen(ON)).toBe(true));
  it.each(Object.keys(ON) as (keyof HeldCopyGates)[])('is closed with %s off', (gate) =>
    expect(heldCopyGatesOpen({ ...ON, [gate]: false })).toBe(false));
});

// The last check before a write: the Drive file, read a moment ago, against
// the listing the plan was made from. Anything that differs leaves the file.
describe('heldCopyStillAsListed', () => {
  const T = '2026-11-21T10:00:00.000Z';
  const step = { fileId: 'f1', chartId: 'neonscribe/a', fromHash: 'old', toHash: 'new' };
  const listed: StoredChart = { id: 'f1', title: 'A', format: 'lilypond', chartId: 'neonscribe/a', sha256: 'old', updatedAt: T, createdAt: T };
  const now = (over: Partial<StoredChart> = {}, trashed = false) => ({ chart: { ...listed, ...over }, trashed });

  it('holds when the file is as the listing had it', () => expect(heldCopyStillAsListed(step, listed, now())).toBe(true));
  it.each([
    ['the file is gone', null],
    ['the file is in the trash', now({}, true)],
    ['its modified time moved', now({ updatedAt: '2026-12-01T00:00:00.000Z' })],
    ['it has no modified time', now({ updatedAt: '' })],
    ['its tag moved', now({ sha256: 'other' })],
    ['its tag is gone', now({ sha256: undefined })],
    ['its chart id moved', now({ chartId: 'neonscribe/b' })],
    ['its chart id is gone', now({ chartId: undefined })],
    ['its title moved', now({ title: 'A (mine)' })],
    ['it is no longer a LilyPond chart', now({ format: 'barstock' })],
    ['it is another file', now({ id: 'f2' })],
  ] as const)('fails when %s', (_name, fresh) => expect(heldCopyStillAsListed(step, listed, fresh)).toBe(false));
  it('fails with no listed chart to compare, or one with no modified time', () => {
    expect(heldCopyStillAsListed(step, undefined, now())).toBe(false);
    expect(heldCopyStillAsListed(step, { ...listed, updatedAt: '' }, now({ updatedAt: '' }))).toBe(false);
  });
  it('fails when the listing itself is not the copy the step was planned from', () => {
    expect(heldCopyStillAsListed(step, { ...listed, sha256: 'other' }, now({ sha256: 'other' }))).toBe(false);
    expect(heldCopyStillAsListed({ ...step, fileId: 'f9' }, listed, now())).toBe(false);
  });
});

describe('heldCopyRefreshLine', () => {
  const result = (over: Partial<HeldCopyRefreshResult> = {}): HeldCopyRefreshResult =>
    ({ refreshed: 0, failed: 0, changed: 0, edited: 0, untagged: 0, notReady: 0, open: 0, stopped: null, ...over });
  it('says nothing for a pass that wrote nothing and failed nothing', () => {
    expect(heldCopyRefreshLine(result({ edited: 3, untagged: 2, notReady: 1, open: 1 }), 10)).toBeNull();
    expect(heldCopyRefreshLine(result({ stopped: 'gate' }), 10)).toBeNull();
  });
  it('says what a pass did', () => {
    expect(heldCopyRefreshLine(result({ refreshed: 2, failed: 1, edited: 3, untagged: 4 }), 1234))
      .toBe('[held] 2 refreshed, 1 failed, 3 edited, 4 untagged, 0 changed in Drive, 1.2 s');
  });
  it('says when a copy was left because its Drive file had changed, even with nothing written', () => {
    expect(heldCopyRefreshLine(result({ changed: 2 }), 300))
      .toBe('[held] 0 refreshed, 0 failed, 0 edited, 0 untagged, 2 changed in Drive, 0.3 s');
  });
  it('says when Drive throttled the pass', () => {
    expect(heldCopyRefreshLine(result({ refreshed: 3, failed: 1, stopped: 'throttled' }), 31000))
      .toBe('[held] 3 refreshed, 1 failed, 0 edited, 0 untagged, 0 changed in Drive, 31.0 s, stopped: throttled');
  });
  it('says when Drive refused', () => {
    expect(heldCopyRefreshLine(result({ failed: 1, stopped: 'refused' }), 400))
      .toBe('[held] 0 refreshed, 1 failed, 0 edited, 0 untagged, 0 changed in Drive, 0.4 s, stopped: refused');
  });
});

describe('heldCopyRefreshFields', () => {
  const result = (over: Partial<HeldCopyRefreshResult> = {}): HeldCopyRefreshResult =>
    ({ refreshed: 0, failed: 0, changed: 0, edited: 0, untagged: 0, notReady: 0, open: 0, stopped: null, ...over });
  const ZEROS = { refreshed: '0', failed: '0', changed: '0', edited: '0', untagged: '0', notReady: '0', open: '0' };

  it('gives every count as a string, and no stopped field for a pass that ran to its end', () => {
    expect(heldCopyRefreshFields(result({ refreshed: 12, failed: 1, changed: 2, edited: 3, untagged: 4, notReady: 5, open: 6 }), 40)).toEqual({
      refreshed: '12', failed: '1', changed: '2', edited: '3', untagged: '4', notReady: '5', open: '6',
    });
  });
  it('sends a pass that ran to its end with every count at zero', () => {
    expect(heldCopyRefreshFields(result(), 3)).toEqual(ZEROS);
  });
  it('sends a pass the console line is silent about', () => {
    expect(heldCopyRefreshLine(result({ edited: 3, notReady: 1 }), 10)).toBeNull();
    expect(heldCopyRefreshFields(result({ edited: 3, notReady: 1 }), 9)).toEqual({ ...ZEROS, edited: '3', notReady: '1' });
  });
  it.each(['gate', 'refused', 'throttled', 'aborted'] as const)('carries the reason of a pass that stopped early: %s', (stopped) => {
    expect(heldCopyRefreshFields(result({ failed: 1, stopped }), 5)).toEqual({ ...ZEROS, failed: '1', stopped });
  });
  it('sends nothing when Drive lists no chart', () => {
    expect(heldCopyRefreshFields(result(), 0)).toBeNull();
  });
  it.each(['gate', 'refused', 'throttled', 'aborted'] as const)('sends nothing for a pass that stopped before it counted anything: %s', (stopped) => {
    expect(heldCopyRefreshFields(result({ stopped }), 5)).toBeNull();
  });
  it('sends only the counts and the reason, whatever else the result carries', () => {
    const wide = { ...result({ refreshed: 1, stopped: 'throttled' }), fileId: 'f1', chartId: 'neonscribe/x', title: 'Song' } as HeldCopyRefreshResult;
    const fields = heldCopyRefreshFields(wide, 1)!;
    expect(Object.keys(fields).sort()).toEqual(['changed', 'edited', 'failed', 'notReady', 'open', 'refreshed', 'stopped', 'untagged']);
    for (const value of Object.values(fields)) expect(typeof value).toBe('string');
  });
});
