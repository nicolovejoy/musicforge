import { describe, expect, it } from 'vitest';
import { parseCoreForm, type CoreForm } from '@/lib/coreForm';
import canthelp from '@/lib/__fixtures__/coreForms/canthelp.json';
import {
  chordsFormVersions, chordsViewChart, chordsViewContent, isChordsViewAvailable, isChordsViewForm,
  resolveChordsViewLyrics, withChordsViewLyrics,
} from './chordsViewLogic';

const H = (c: string) => c.repeat(64);
const form = parseCoreForm(canthelp) as CoreForm;
const OPTIONS = { lyrics: true };
const barstockViewer = { kind: 'barstock', derived: true, sheetReturn: {} };

describe('isChordsViewAvailable', () => {
  it('is true for a neonscribe/ chart id with a 64-hex version', () => {
    expect(isChordsViewAvailable('neonscribe/Can_t_Help', H('b'))).toBe(true);
  });
  it('is false with no version, a short version, another prefix or no id', () => {
    expect(isChordsViewAvailable('neonscribe/x', undefined)).toBe(false);
    expect(isChordsViewAvailable('neonscribe/x', 'abc')).toBe(false);
    expect(isChordsViewAvailable('neonscribe/x', H('B'))).toBe(false);
    expect(isChordsViewAvailable('musicforge/x', H('b'))).toBe(false);
    expect(isChordsViewAvailable(undefined, H('b'))).toBe(false);
  });
});

describe('chordsFormVersions', () => {
  it('is the row\'s own version alone with no hosted twin', () => {
    expect(chordsFormVersions({ chart_sha256: H('a') })).toEqual([H('a')]);
  });
  it('is the row\'s own version alone when the twin has the same one, or none', () => {
    expect(chordsFormVersions({ chart_sha256: H('a'), hosted_twin: { chart_sha256: H('a') } })).toEqual([H('a')]);
    expect(chordsFormVersions({ chart_sha256: H('a'), hosted_twin: {} })).toEqual([H('a')]);
  });
  it('is the row\'s own version, then the twin\'s, when they differ', () => {
    expect(chordsFormVersions({ chart_sha256: H('a'), hosted_twin: { chart_sha256: H('b') } })).toEqual([H('a'), H('b')]);
  });
  it('is the twin\'s version alone when the row has none, and empty with neither or no row', () => {
    expect(chordsFormVersions({ hosted_twin: { chart_sha256: H('b') } })).toEqual([H('b')]);
    expect(chordsFormVersions({ chart_sha256: '', hosted_twin: { chart_sha256: H('b') } })).toEqual([H('b')]);
    expect(chordsFormVersions({})).toEqual([]);
    expect(chordsFormVersions(undefined)).toEqual([]);
  });
});

describe('isChordsViewForm', () => {
  it('refuses a form with more than one score', () => {
    expect(isChordsViewForm({ ...form, unresolved: ['multi-score'] })).toBe(false);
    expect(isChordsViewForm({ ...form, unresolved: ['instruction', 'multi-score'] })).toBe(false);
  });
  it('accepts a form with other or no unresolved parts', () => {
    expect(isChordsViewForm({ ...form, unresolved: ['instruction'] })).toBe(true);
    expect(isChordsViewForm({ ...form, unresolved: [] })).toBe(true);
  });
});

describe('chordsViewChart', () => {
  it('builds the derived chart from the form and the sheet', () => {
    const chart = chordsViewChart(form, { songID: 'song-1', composer: 'Jerome Kern' }, OPTIONS);
    expect(chart.docId).toBe(`form:${form.coreSha256}`);
    expect(chart.title).toBe(form.title);
    expect(chart.chartContent.startsWith('Title: ')).toBe(true);
    expect(chart.defaultKey).toBe('Eb');
    expect(chart.composer).toBe('Jerome Kern');
    expect(chart.tempoBpm).toBe(form.tempoBpm);
    expect(chart.timeSignature).toBe(form.time);
    expect(chart.sourceSongId).toBe('song-1');
    expect(chart.warnings).toEqual([]);
  });
  // Ruled 2026-12-26: `%` after a no-chord ending could be read as the chord again.
  it('writes a bar with no chord after a bar that ends on a no chord as a no chord', () => {
    const stop: CoreForm = {
      ...form,
      pickup: null,
      sections: [],
      form: [],
      verses: [],
      measures: [
        { n: 1, harmony: [{ at: '0', root: 'G', kind: 'major', text: '' }, { at: '1/2', root: null, kind: 'none', text: 'N.C.' }], lyrics: {} },
        { n: 2, harmony: [], lyrics: {} },
        { n: 3, harmony: [{ at: '0', root: 'C', kind: 'major', text: '' }], lyrics: {} },
        { n: 4, harmony: [], lyrics: {} },
      ],
      order: [1, 2, 3, 4],
    };
    const text = chordsViewChart(stop, {}, { lyrics: false }).chartContent;
    expect(text.split('\n')).toContain('| G - | - | C | % |');
    expect(chordsViewContent(stop, barstockViewer, stop.coreSha256, { lyrics: false })).toBe(text);
  });
  it('takes null for a sheet with no composer or songID', () => {
    const chart = chordsViewChart(form, {}, OPTIONS);
    expect(chart.composer).toBeNull();
    expect(chart.sourceSongId).toBeNull();
  });
});

describe('chordsViewContent', () => {
  const sha = form.coreSha256;
  it('is null with no form held', () => {
    expect(chordsViewContent(null, barstockViewer, sha, OPTIONS)).toBeNull();
  });
  it('is null when the held form is for another version', () => {
    expect(chordsViewContent(form, barstockViewer, H('c'), OPTIONS)).toBeNull();
    expect(chordsViewContent(form, barstockViewer, undefined, OPTIONS)).toBeNull();
  });
  it('is null for a PDF viewer', () => {
    expect(chordsViewContent(form, { kind: 'pdf' }, sha, OPTIONS)).toBeNull();
    expect(chordsViewContent(form, null, sha, OPTIONS)).toBeNull();
  });
  it('is null for a barstock viewer that is not derived or has no sheetReturn', () => {
    expect(chordsViewContent(form, { kind: 'barstock', sheetReturn: {} }, sha, OPTIONS)).toBeNull();
    expect(chordsViewContent(form, { kind: 'barstock', derived: true }, sha, OPTIONS)).toBeNull();
  });
  it('is the projected text when form, version and viewer all agree', () => {
    const text = chordsViewContent(form, barstockViewer, sha, OPTIONS);
    expect(text).toMatch(/^Title: /);
  });
  it('is null when the projection throws, so the viewer keeps the text it opened with', () => {
    const broken = { ...form, measures: null } as unknown as CoreForm;
    expect(chordsViewContent(broken, barstockViewer, sha, OPTIONS)).toBeNull();
  });
  it('changes when lyrics flips', () => {
    const on = chordsViewContent(form, barstockViewer, sha, { lyrics: true });
    const off = chordsViewContent(form, barstockViewer, sha, { lyrics: false });
    expect(on).not.toBeNull();
    expect(off).not.toBeNull();
    expect(off).not.toBe(on);
  });
});

describe('resolveChordsViewLyrics', () => {
  it('is on unless the stored value is the literal false', () => {
    expect(resolveChordsViewLyrics(undefined)).toBe(true);
    expect(resolveChordsViewLyrics({})).toBe(true);
    expect(resolveChordsViewLyrics({ chordsViewLyrics: true })).toBe(true);
    expect(resolveChordsViewLyrics({ chordsViewLyrics: false })).toBe(false);
  });
});

describe('withChordsViewLyrics', () => {
  it('sets false for off and drops the key for on, keeping the other fields', () => {
    expect(withChordsViewLyrics({ pageTextStep: 1 }, false)).toEqual({ pageTextStep: 1, chordsViewLyrics: false });
    expect(withChordsViewLyrics({ pageTextStep: 1, chordsViewLyrics: false }, true)).toEqual({ pageTextStep: 1 });
    expect(withChordsViewLyrics(undefined, true)).toEqual({});
  });

  it('returns a copy and leaves the input alone', () => {
    const input = { pageTextStep: 1, chordsViewLyrics: false };
    const out = withChordsViewLyrics(input, true);
    expect(out).not.toBe(input);
    expect(input).toEqual({ pageTextStep: 1, chordsViewLyrics: false });
  });
});
