import { describe, expect, it } from 'vitest';
import type { SongSummary } from '@/types/catalog';
import type { MirroredInclude, MirroredScore } from '@/storage/scoreMirrorLogic';
import { PAGE_START_INCLUDE_NAME } from '@/engine/lilypond/engraver';
import { renditionCacheKey } from '@/components/setlistPrefetch';
import {
  ENGINE_SW_CACHE_NAME,
  ENGINE_UP,
  baseOctaveFor,
  coreFileName,
  currentIncludeToTry,
  includeForEngrave,
  ownIncludeToRetry,
  engraveFiles,
  engraveWrapperInput,
  engineHealthAfter,
  engravedCacheKey,
  hostedEntryByTitle,
  hostedRowByChartId,
  isStaleEngineCacheUrl,
  engraveSubtitle,
  renderParamsFor,
  subtitleContextFor,
  usableChartScore,
} from './renderChartLogic';

const score = (over: Partial<MirroredScore> = {}): MirroredScore => ({
  key: 'drv:f1', chartId: 'neonscribe/all-of-me', fileId: 'f1', form: 'lilypond',
  version: 'abc', updatedAt: '2026-11-04T00:00:00Z', text: '% core', ...over,
});

const row = (over: Partial<SongSummary> = {}): SongSummary =>
  ({ title: 'All of Me', default_key: 'c', song_id: 'S1', chart_id: 'neonscribe/all-of-me', ...over }) as SongSummary;

describe('baseOctaveFor', () => {
  it('prefers the manifest baseOctave over the catalog row', () => {
    expect(baseOctaveFor(score({ baseOctave: 1 }), 'neonscribe/all-of-me', [row({ whatkey_octave: 0 })])).toBe(1);
  });

  it('a manifest baseOctave of 0 still wins over a catalog row', () => {
    expect(baseOctaveFor(score({ baseOctave: 0 }), 'neonscribe/all-of-me', [row({ whatkey_octave: 1 })])).toBe(0);
  });

  it('falls back to the hosted catalog row by chart id', () => {
    expect(baseOctaveFor(score(), 'neonscribe/all-of-me', [row({ whatkey_octave: -1 })])).toBe(-1);
  });

  it('ignores a Drive row with the same chart id (catalogBaseOctave rule)', () => {
    expect(baseOctaveFor(score(), 'neonscribe/all-of-me', [row({ song_id: 'drv:f1', whatkey_octave: 1 })])).toBe(0);
  });

  it('is 0 with no score, no chart id and no row', () => {
    expect(baseOctaveFor(undefined, undefined, [])).toBe(0);
  });
});

describe('coreFileName', () => {
  it('names the Core after the chart id song part', () => {
    expect(coreFileName(score())).toBe('all-of-me.ly');
  });

  it('uses the Drive file id when the score has no chart id', () => {
    expect(coreFileName(score({ chartId: undefined, fileId: 'AbC_12-x' }))).toBe('AbC_12-x.ly');
  });

  it('replaces characters a file name cannot carry', () => {
    expect(coreFileName(score({ chartId: 'eric/a b"c' }))).toBe('a_b_c.ly');
    expect(coreFileName(score({ chartId: 'eric/..' }))).toBe('score.ly');
  });
});

describe('engraveWrapperInput', () => {
  it('writes the key for the instrument, adds the base octave on treble, includes the Core', () => {
    expect(engraveWrapperInput({
      coreFile: 'all-of-me.ly', concertKey: 'Eb', instrument: { transposition: 'Bb', clef: 'treble' },
      octaveOffset: 0, baseOctave: 1, params: { hideLyrics: true },
    })).toEqual({
      coreInclude: '../Core/all-of-me.ly', writtenKey: 'f', clef: 'treble', renderOctave: 1, params: { hideLyrics: true },
    });
  });

  it('bass clef ignores the base octave; a missing offset is 0', () => {
    expect(engraveWrapperInput({
      coreFile: 'x.ly', concertKey: 'c', instrument: { transposition: 'C', clef: 'bass' }, baseOctave: 1,
    })).toMatchObject({ writtenKey: 'c', clef: 'bass', renderOctave: 0 });
  });

  it('carries the engraving date only when given (#232)', () => {
    const base = { coreFile: 'x.ly', concertKey: 'c', instrument: { transposition: 'C' as const, clef: 'treble' as const }, baseOctave: 0 };
    expect(engraveWrapperInput({ ...base, engravedOn: '2026-11-23' })).toMatchObject({ engravedOn: '2026-11-23' });
    expect(engraveWrapperInput(base)).not.toHaveProperty('engravedOn');
  });
});

describe('engraveFiles', () => {
  it('keeps an Include set name the bundle import stored with its Include/ prefix (never Include/Include/)', () => {
    const include: MirroredInclude = { includeVersion: 'iv1', files: { 'Include/a.ily': 'A', 'Include/sub/b.ily': 'B' } };
    const files = engraveFiles(include, 'song.ly', 'CORE', 'PAGESTART');
    expect(files['Include/a.ily']).toBe('A');
    expect(files['Include/sub/b.ily']).toBe('B');
    expect(Object.keys(files).some((k) => k.startsWith('Include/Include/'))).toBe(false);
  });

  it('puts the include set under Include/, the Core under Core/, and the page-start include beside them', () => {
    const include: MirroredInclude = { includeVersion: 'iv1', files: { 'a.ily': 'A', 'sub/b.ily': 'B' } };
    expect(engraveFiles(include, 'song.ly', 'CORE', 'PAGESTART')).toEqual({
      'Include/a.ily': 'A',
      'Include/sub/b.ily': 'B',
      'Core/song.ly': 'CORE',
      [PAGE_START_INCLUDE_NAME]: 'PAGESTART',
    });
  });
});

describe('renderParamsFor (partition_song_params)', () => {
  it('drops a param the song does not offer, keeps the always-allowed ones', () => {
    expect(renderParamsFor({ printNoteNames: true }, { alternateChords: 'x', bogus: true }, ['alternateChords']))
      .toEqual({ printNoteNames: true, alternateChords: 'x' });
  });

  it('request params win over personal params', () => {
    expect(renderParamsFor({ hideLyrics: false }, { hideLyrics: true }, [])).toEqual({ hideLyrics: true });
  });

  it("sends no layout key when a chart's explicit Spacious meets a Compact preference", () => {
    expect(
      renderParamsFor(
        { noManualBreaks: true, noManualPageBreaks: true },
        { noManualBreaks: false, noManualPageBreaks: false, noSectionBreaks: false },
        undefined,
      ),
    ).toEqual({});
  });

  it('passes everything through when the vocabulary is unknown (fails open)', () => {
    expect(renderParamsFor({}, { anything: 'goes' }, undefined)).toEqual({ anything: 'goes' });
    expect(renderParamsFor({}, undefined, null)).toEqual({});
  });
});

describe('engravedCacheKey', () => {
  it('is renditionCacheKey with the normalized concert key and offset 0 when absent', () => {
    const input = {
      chartId: 'neonscribe/all-of-me', version: 'abc', includeVersion: 'iv1', concertKey: 'Eb',
      params: { b: true, a: 'x' }, instrument: { transposition: 'Bb' as const, clef: 'treble' as const },
    };
    expect(engravedCacheKey(input)).toBe(renditionCacheKey({ ...input, concertKey: 'ef', octaveOffset: 0 }));
  });

  it('a subtitle that names a chord set is part of the key; without one the key is as it was (#232)', () => {
    const input = {
      chartId: 'neonscribe/all-of-me', version: 'abc', includeVersion: 'iv1', concertKey: 'c',
      params: { alternateChords: 'billevans' }, instrument: { transposition: 'C' as const, clef: 'treble' as const },
    };
    expect(engravedCacheKey(input)).toBe(renditionCacheKey({ ...input, octaveOffset: 0 }));
    const named = engravedCacheKey({ ...input, subtitle: 'Bill Evans Chords' });
    expect(named).not.toBe(engravedCacheKey(input));
    expect(named).toContain('"subtitle:Bill Evans Chords"');
    expect(engravedCacheKey({ ...input, subtitle: 'Bill Evans Reharm Chords' })).not.toBe(named);
  });

  it('a dated engraving has its own key, never its day: an undated PDF is not served for it (#232)', () => {
    const input = {
      chartId: 'neonscribe/all-of-me', version: 'abc', includeVersion: 'iv1', concertKey: 'c',
      params: {}, instrument: { transposition: 'C' as const, clef: 'treble' as const },
    };
    const dated = engravedCacheKey({ ...input, dated: true });
    expect(dated).not.toBe(engravedCacheKey(input));
    expect(dated).toContain('"dated"');
    expect(dated).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    // Absent or false leaves the key as it was.
    expect(engravedCacheKey({ ...input, dated: false })).toBe(renditionCacheKey({ ...input, octaveOffset: 0 }));
    // With a subtitle, both are kept apart from each other and from a base octave.
    const both = engravedCacheKey({ ...input, subtitle: 'Bill Evans Chords', dated: true });
    expect(both).toContain('"subtitle:Bill Evans Chords"');
    expect(both).toContain('"dated"');
    expect(both).not.toBe(engravedCacheKey({ ...input, subtitle: 'Bill Evans Chords' }));
  });

  it('a base octave other than 0 is part of the key; 0 leaves the key as it was (Gate B item d)', () => {
    const input = {
      chartId: 'neonscribe/spring-is-here', version: 'abc', includeVersion: 'iv1', concertKey: 'af',
      params: {}, instrument: { transposition: 'C' as const, clef: 'treble' as const },
    };
    expect(engravedCacheKey({ ...input, baseOctave: 0 })).toBe(engravedCacheKey(input));
    expect(engravedCacheKey({ ...input, baseOctave: 0 })).toBe(renditionCacheKey({ ...input, octaveOffset: 0 }));
    expect(engravedCacheKey({ ...input, baseOctave: 1 })).not.toBe(engravedCacheKey(input));
    expect(engravedCacheKey({ ...input, baseOctave: 1 })).not.toBe(engravedCacheKey({ ...input, octaveOffset: 1 }));
  });
});

describe('subtitleContextFor', () => {
  const core = '%{\n"Customizer": { "choices": { "alternateChords": [ "dfb", "hlrb" ] } }\n%}\n';
  const render = { concertKey: 'Eb', octaveOffset: undefined };
  it("takes the default chord set from the row's Customizer list, the row's presets and the render", () => {
    const presets = [{ key: 'c', octave: 0, subtitle: 'Ella Key', options: { alternateChords: 'hlrb' } }];
    expect(subtitleContextFor(
      row({ available_options: { toggles: [], choices: { alternateChords: ['hlrb', 'dfb'] } }, presets }), core, render,
    )).toEqual({ defaultChordSet: 'hlrb', presets, render: { concertKey: 'ef', octaveOffset: 0 } });
  });
  it("falls back to the Core's own Customizer list (a Drive-only score), with no presets", () => {
    expect(subtitleContextFor(undefined, core, render).defaultChordSet).toBe('dfb');
    expect(subtitleContextFor(undefined, core, render).presets).toEqual([]);
    expect(subtitleContextFor(row({ available_options: null }), '% no customizer', render).defaultChordSet).toBeNull();
  });
});

describe('engraveSubtitle', () => {
  const context = { defaultChordSet: 'hlrb', presets: [], render: { concertKey: 'c', octaveOffset: 0 } };
  it('names a hand-chosen chord set after the preset label, and keys it', async () => {
    const labels = async () => ({ billevans: 'Bill Evans Chords' });
    expect(await engraveSubtitle({ singerPreset: 'Ella Key (C)', alternateChords: 'billevans' }, context, labels))
      .toEqual({ subtitle: 'Ella Key (C), Bill Evans Chords', keyed: 'Ella Key (C), Bill Evans Chords' });
  });
  it('never asks for the labels, nor keys, when no chord set would be named', async () => {
    let asked = 0;
    const labels = async () => { asked += 1; return {}; };
    expect(await engraveSubtitle({ singerPreset: 'Ella Key (C)', alternateChords: 'hlrb' }, context, labels))
      .toEqual({ subtitle: 'Ella Key (C)', keyed: undefined });
    expect(await engraveSubtitle({}, context, labels)).toEqual({ subtitle: '', keyed: undefined });
    expect(asked).toBe(0);
  });
});

describe('isStaleEngineCacheUrl', () => {
  it('deletes an engine file of another build, keeps the current build and everything else', () => {
    expect(ENGINE_SW_CACHE_NAME).toBe('musicforge-engine-v1');
    expect(isStaleEngineCacheUrl('https://musicforge.org/engine/lilypond/0.1.0/worker.mjs', '0.2.0-mf2')).toBe(true);
    expect(isStaleEngineCacheUrl('https://musicforge.org/engine/lilypond/0.2.0-mf2/worker.mjs', '0.2.0-mf2')).toBe(false);
    expect(isStaleEngineCacheUrl('https://musicforge.org/engine/lilypond/0.2.0-mf2x/lilypond.wasm', '0.2.0-mf2')).toBe(true);
    expect(isStaleEngineCacheUrl('https://musicforge.org/assets/index.js', '0.2.0-mf2')).toBe(false);
    expect(isStaleEngineCacheUrl('not a url', '0.2.0-mf2')).toBe(false);
  });
});

describe('hostedEntryByTitle', () => {
  it('finds the hosted row by title, never a Drive row', () => {
    const hosted = row();
    const drive = row({ song_id: 'drv:f1' });
    expect(hostedEntryByTitle([drive, hosted], 'All of Me')).toBe(hosted);
    expect(hostedEntryByTitle([drive], 'All of Me')).toBeUndefined();
  });
});

describe('hostedRowByChartId', () => {
  it('finds the hosted row by chart id, never a Drive row', () => {
    const hosted = row();
    const drive = row({ song_id: 'drv:f1' });
    expect(hostedRowByChartId([drive, hosted], 'neonscribe/all-of-me')).toBe(hosted);
    expect(hostedRowByChartId([drive], 'neonscribe/all-of-me')).toBeUndefined();
    expect(hostedRowByChartId([hosted], 'neonscribe/other')).toBeUndefined();
  });
});

describe('usableChartScore', () => {
  const rel = (version: string, includeVersion = 'inc1'): MirroredScore =>
    ({ key: 'rel:neonscribe/x', chartId: 'neonscribe/x', fileId: '', form: 'lilypond', version, updatedAt: '', text: 't', includeVersion });
  const drv: MirroredScore = { key: 'drv:f1', chartId: 'neonscribe/x', fileId: 'f1', form: 'lilypond', version: 'old', updatedAt: 'u', text: 'd', includeVersion: 'inc0' };

  it('uses a release score whose hash and Include version are current', () =>
    expect(usableChartScore([rel('h1')], { chart_sha256: 'h1' }, 'inc1')).toEqual({ score: rel('h1'), behind: false, off: false }));
  it('skips a release score whose hash is not the row\'s', () =>
    expect(usableChartScore([rel('h0')], { chart_sha256: 'h1' }, 'inc1')).toEqual({ score: undefined, behind: true, off: false }));
  it('skips a release score stamped with another Include version', () =>
    expect(usableChartScore([rel('h1', 'inc0')], { chart_sha256: 'h1' }, 'inc1')).toEqual({ score: undefined, behind: true, off: false }));
  it('uses it when the current Include version is not known (offline start)', () =>
    expect(usableChartScore([rel('h1')], { chart_sha256: 'h1' }, undefined).score).toEqual(rel('h1')));
  it('skips it when there is no hosted row', () =>
    expect(usableChartScore([rel('h1')], undefined, 'inc1')).toEqual({ score: undefined, behind: true, off: false }));
  it('a Drive copy is used as it is, whatever its hash', () =>
    expect(usableChartScore([drv, rel('h1')], { chart_sha256: 'h1' }, 'inc1').score).toBe(drv));
  it('a Drive copy after a skipped release score is still used', () =>
    expect(usableChartScore([rel('h0'), drv], { chart_sha256: 'h1' }, 'inc1').score).toBe(drv));
  it('an edited Drive copy (version \'\') wins over a current release score held first in the mirror\'s order', () =>
    expect(usableChartScore([rel('h1'), { ...drv, version: '' }], { chart_sha256: 'h1' }, 'inc1'))
      .toEqual({ score: { ...drv, version: '' }, behind: false, off: false }));
  it('no scores: nothing, and not behind', () =>
    expect(usableChartScore([], { chart_sha256: 'h1' }, 'inc1')).toEqual({ score: undefined, behind: false, off: false }));
  it('with the library off a current release score is passed over', () =>
    expect(usableChartScore([rel('h1')], { chart_sha256: 'h1' }, 'inc1', false)).toEqual({ score: undefined, behind: false, off: true }));
  it("with the library off a person's own copy is still used", () =>
    expect(usableChartScore([rel('h1'), drv], { chart_sha256: 'h1' }, 'inc1', false)).toEqual({ score: drv, behind: false, off: false }));
  it('with the library off and nothing held, off is false', () =>
    expect(usableChartScore([], { chart_sha256: 'h1' }, 'inc1', false)).toEqual({ score: undefined, behind: false, off: false }));
});

describe('currentIncludeToTry (a Drive-held score stamped with another Include set)', () => {
  it('names the current set when the score carries another', () =>
    expect(currentIncludeToTry(score({ includeVersion: 'inc0' }), 'inc1')).toBe('inc1'));
  it('nothing when the score already carries the current set', () =>
    expect(currentIncludeToTry(score({ includeVersion: 'inc1' }), 'inc1')).toBeUndefined());
  it('nothing when the current set is not known (offline start)', () =>
    expect(currentIncludeToTry(score({ includeVersion: 'inc0' }), undefined)).toBeUndefined());
  it('nothing for a score that names no Include set', () =>
    expect(currentIncludeToTry(score(), 'inc1')).toBeUndefined());
  it('nothing for a release score (usableChartScore already holds it to the current set)', () =>
    expect(currentIncludeToTry(score({ key: 'rel:neonscribe/all-of-me', fileId: '', includeVersion: 'inc0' }), 'inc1')).toBeUndefined());
  it('nothing without a score', () =>
    expect(currentIncludeToTry(undefined, 'inc1')).toBeUndefined());
  it('an edited copy (no version) is treated as any other Drive copy', () =>
    expect(currentIncludeToTry(score({ version: '', includeVersion: 'inc0' }), 'inc1')).toBe('inc1'));
});

describe('includeForEngrave', () => {
  const own: MirroredInclude = { includeVersion: 'inc0', files: { 'a.ily': 'old' } };
  const current: MirroredInclude = { includeVersion: 'inc1', files: { 'a.ily': 'new' } };

  it('the current set when it is held', () =>
    expect(includeForEngrave(own, current)).toBe(current));
  it("the score's own set when the current one is not on the device", () =>
    expect(includeForEngrave(own, undefined)).toBe(own));
  it("the current set when the score's own is not on the device", () =>
    expect(includeForEngrave(undefined, current)).toBe(current));
  it('nothing when neither is held', () =>
    expect(includeForEngrave(undefined, undefined)).toBeUndefined());
  it('never an older release: both sets carry an ordinal and the current one is lower', () =>
    expect(includeForEngrave({ ...own, release: 12 }, { ...current, release: 11 })).toEqual({ ...own, release: 12 }));
  it('the current set when its ordinal is the higher', () =>
    expect(includeForEngrave({ ...own, release: 11 }, { ...current, release: 12 })).toEqual({ ...current, release: 12 }));
  it('the current set when only one of the two carries an ordinal', () => {
    expect(includeForEngrave({ ...own, release: 12 }, current)).toBe(current);
    expect(includeForEngrave(own, { ...current, release: 3 })).toEqual({ ...current, release: 3 });
  });
});

describe('ownIncludeToRetry', () => {
  const own: MirroredInclude = { includeVersion: 'inc0', files: {} };
  const current: MirroredInclude = { includeVersion: 'inc1', files: {} };

  it("the score's own set after a score error under the current set", () =>
    expect(ownIncludeToRetry(own, current, 'compile')).toBe(own));
  it('nothing when the engrave already used the own set', () =>
    expect(ownIncludeToRetry(own, own, 'compile')).toBeUndefined());
  it('nothing when the own set is not held', () =>
    expect(ownIncludeToRetry(undefined, current, 'compile')).toBeUndefined());
  it.each(['crash', 'timeout', 'load', 'worker', 'protocol', 'disposed', undefined] as const)(
    'nothing after %s: only a score error is tried again', (kind) =>
      expect(ownIncludeToRetry(own, current, kind)).toBeUndefined());
});

describe('engineHealthAfter', () => {
  it('a load or worker failure marks the engine down at once', () => {
    expect(engineHealthAfter(ENGINE_UP, 'load').down).toBe(true);
    expect(engineHealthAfter(ENGINE_UP, 'worker').down).toBe(true);
  });

  it('two crashes or timeouts in a row mark it down; one does not', () => {
    const once = engineHealthAfter(ENGINE_UP, 'crash');
    expect(once.down).toBe(false);
    expect(engineHealthAfter(once, 'timeout').down).toBe(true);
    expect(engineHealthAfter(engineHealthAfter(ENGINE_UP, 'timeout'), 'crash').down).toBe(true);
  });

  it('a successful compile resets the count', () => {
    const reset = engineHealthAfter(engineHealthAfter(ENGINE_UP, 'crash'), 'ok');
    expect(reset).toEqual(ENGINE_UP);
    expect(engineHealthAfter(reset, 'crash').down).toBe(false);
  });

  it('a score error, a protocol error or a disposed engine changes nothing', () => {
    const once = engineHealthAfter(ENGINE_UP, 'crash');
    for (const kind of ['compile', 'protocol', 'disposed'] as const) {
      expect(engineHealthAfter(once, kind)).toEqual(once);
    }
  });

  it('down stays down for the session, a later success included', () => {
    const down = engineHealthAfter(ENGINE_UP, 'load');
    expect(engineHealthAfter(down, 'ok').down).toBe(true);
  });
});
