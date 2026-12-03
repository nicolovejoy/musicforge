import { describe, it, expect } from 'vitest';
import {
  derivedChartDocId,
  derivedChartLookupKey,
  parseDerivedChartDoc,
  resolveDerivedChartLookup,
} from './derivedChart';

// Shape mirrors build_derived_doc() in tools/materialize_barstock_derived.py.
const doc = {
  title: 'All of Me',
  format: 'barstock',
  derived: true,
  ownerId: null,
  sourceSongId: '2026-06-01T22:16:31.034642Z',
  sourceTitle: 'All of Me',
  sourceFormat: 'standard',
  defaultKey: 'c',
  composer: 'Gerald Marks',
  timeSignature: '4/4',
  tempoBpm: 132,
  chartContent: 'Title: All of Me\nKey: C\n\n[A]\n| C | C | E7 | E7 |',
  warnings: ['bar_count mismatch: 32 vs 34'],
  qaChecks: {},
  converterVersion: '1',
  audiences: ['public'],
};

describe('resolveDerivedChartLookup', () => {
  it('prefers the songID doc id — the materializer default', () => {
    expect(resolveDerivedChartLookup({ title: 'All of Me', songID: 'abc', format: 'standard' }))
      .toEqual({ kind: 'doc', docId: 'abc-derived' });
  });

  it('falls back to a sourceTitle query when the song has no songID', () => {
    expect(resolveDerivedChartLookup({ title: 'All of Me', songID: null, format: 'standard' }))
      .toEqual({ kind: 'query', sourceTitle: 'All of Me' });
  });

  it('treats a missing format as standard (LilyPond)', () => {
    expect(resolveDerivedChartLookup({ title: 'All of Me', songID: 'abc' }).kind).toBe('doc');
  });

  it('covers custom LilyPond songs too', () => {
    expect(resolveDerivedChartLookup({ title: 'Mine', songID: 'abc', format: 'custom' }).kind).toBe('doc');
  });

  it('skips barstock songs — they already are a chord chart', () => {
    expect(resolveDerivedChartLookup({ title: 'Mine', songID: 'abc', format: 'barstock' }))
      .toEqual({ kind: 'skip' });
  });

  it('skips pdf-upload songs — no Core file to convert', () => {
    expect(resolveDerivedChartLookup({ title: 'Scan', songID: 'abc', format: 'pdf-upload' }))
      .toEqual({ kind: 'skip' });
  });

  it('skips when there is neither a songID nor a title', () => {
    expect(resolveDerivedChartLookup({ title: '  ', songID: '  ', format: 'standard' }))
      .toEqual({ kind: 'skip' });
    expect(resolveDerivedChartLookup(null)).toEqual({ kind: 'skip' });
    expect(resolveDerivedChartLookup(undefined)).toEqual({ kind: 'skip' });
  });

  it('trims whitespace around a songID before building the doc id', () => {
    expect(resolveDerivedChartLookup({ title: 'x', songID: ' abc ', format: 'standard' }))
      .toEqual({ kind: 'doc', docId: 'abc-derived' });
  });
});

describe('derivedChartDocId', () => {
  it('matches the backend derived_doc_id() songID branch', () => {
    expect(derivedChartDocId('2026-06-01T22:16:31.034642Z'))
      .toBe('2026-06-01T22:16:31.034642Z-derived');
  });
});

describe('derivedChartLookupKey', () => {
  it('separates doc and title lookups', () => {
    expect(derivedChartLookupKey({ kind: 'doc', docId: 'a-derived' })).toBe('doc:a-derived');
    expect(derivedChartLookupKey({ kind: 'query', sourceTitle: 'All of Me' })).toBe('title:All of Me');
    expect(derivedChartLookupKey({ kind: 'skip' })).toBe('skip');
  });
});

describe('parseDerivedChartDoc', () => {
  it('decodes a materializer-shaped doc', () => {
    const chart = parseDerivedChartDoc('abc-derived', doc);
    expect(chart).toEqual({
      docId: 'abc-derived',
      title: 'All of Me',
      chartContent: doc.chartContent,
      defaultKey: 'c',
      composer: 'Gerald Marks',
      tempoBpm: 132,
      timeSignature: '4/4',
      sourceSongId: '2026-06-01T22:16:31.034642Z',
      warnings: ['bar_count mismatch: 32 vs 34'],
    });
  });

  it('rejects a doc that is not flagged derived', () => {
    expect(parseDerivedChartDoc('x', { ...doc, derived: false })).toBeNull();
  });

  it('rejects a non-barstock format', () => {
    expect(parseDerivedChartDoc('x', { ...doc, format: 'standard' })).toBeNull();
  });

  it('rejects empty or missing chart content', () => {
    expect(parseDerivedChartDoc('x', { ...doc, chartContent: '   ' })).toBeNull();
    expect(parseDerivedChartDoc('x', { ...doc, chartContent: undefined })).toBeNull();
  });

  it('rejects a doc with no title of any kind', () => {
    expect(parseDerivedChartDoc('x', { ...doc, title: undefined, sourceTitle: undefined })).toBeNull();
  });

  it('falls back to sourceTitle when title is absent', () => {
    expect(parseDerivedChartDoc('x', { ...doc, title: undefined })?.title).toBe('All of Me');
  });

  it('tolerates missing optional fields', () => {
    const chart = parseDerivedChartDoc('x', {
      derived: true,
      format: 'barstock',
      title: 'Bare',
      chartContent: '| C |',
    });
    expect(chart).toMatchObject({
      defaultKey: 'c',
      composer: null,
      tempoBpm: null,
      timeSignature: null,
      sourceSongId: null,
      warnings: [],
    });
  });

  it('drops non-string warnings rather than passing them through', () => {
    expect(parseDerivedChartDoc('x', { ...doc, warnings: ['ok', 3, null] })?.warnings).toEqual(['ok']);
    expect(parseDerivedChartDoc('x', { ...doc, warnings: 'nope' })?.warnings).toEqual([]);
  });

  it('rejects junk', () => {
    expect(parseDerivedChartDoc('x', null)).toBeNull();
    expect(parseDerivedChartDoc('x', 'string')).toBeNull();
  });
});
