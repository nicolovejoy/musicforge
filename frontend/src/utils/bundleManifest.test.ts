import { describe, it, expect } from 'vitest';
import { chartZipPath, isCanonicalChartId, parseBundleManifest, setlistZipPath, isSafeManifestChartPath, isSafeSetlistPath, slugify, mintChartId, unusedChartId } from './bundleManifest';
import { BundleFormatError } from './bundle';

const good = () => ({ format: 'musicforge-bundle/2', exportedAt: '2026-10-03T00:00:00Z',
  charts: [{ id: 'eric/all-of-me', title: 'All of Me', format: 'lilypond', path: 'charts/eric/all-of-me.ly', sha256: 'ab' }],
  setlists: [{ path: 'setlists/standards.json', title: 'Standards' }] });

describe('bundleManifest', () => {
  it('accepts canonical ids and rejects the rest', () => {
    expect(isCanonicalChartId('eric/all-of-me')).toBe(true);
    for (const bad of ['Eric/all', 'eric', '/x', 'eric/', 'eric/a b', 'eric/../x', 'eric/all/of']) expect(isCanonicalChartId(bad)).toBe(false);
  });
  it('caps publisher at 32 and song-id at 64 characters, so the id fits a Drive appProperty', () => {
    const pub32 = 'p'.repeat(32); const song64 = 's'.repeat(64);
    expect(isCanonicalChartId(`${pub32}/${song64}`)).toBe(true);
    expect(isCanonicalChartId(`${'p'.repeat(33)}/x`)).toBe(false);
    expect(isCanonicalChartId(`eric/${'s'.repeat(65)}`)).toBe(false);
    expect(isSafeManifestChartPath(`charts/${pub32}/${song64}.ly`)).toBe(true);
    expect(isSafeManifestChartPath(`charts/${'p'.repeat(33)}/x.ly`)).toBe(false);
  });
  it('requires a non-empty chart title of at most 100 UTF-8 bytes (Drive appProperty budget)', () => {
    const withTitle = (title: string) => { const g = good(); g.charts[0].title = title; return JSON.stringify(g); };
    expect(() => parseBundleManifest(withTitle(''))).toThrow(BundleFormatError);
    expect(() => parseBundleManifest(withTitle('   '))).toThrow(BundleFormatError);
    expect(() => parseBundleManifest(withTitle('t'.repeat(101)))).toThrow(BundleFormatError);
    expect(parseBundleManifest(withTitle('t'.repeat(100))).charts[0].title).toHaveLength(100);
    expect(parseBundleManifest(withTitle('x')).charts[0].title).toBe('x');
  });
  it('counts the title cap in bytes, not characters, and names the chart', () => {
    const withTitle = (title: string) => { const g = good(); g.charts[0].title = title; return JSON.stringify(g); };
    // 'é' is 2 bytes: 50 of them are 100 bytes (fits); 50 plus 't' is 101 bytes in 51 characters.
    expect(parseBundleManifest(withTitle('é'.repeat(50))).charts[0].title).toBe('é'.repeat(50));
    const over = 'é'.repeat(50) + 't';
    expect(new TextEncoder().encode(over).length).toBe(101);
    expect(() => parseBundleManifest(withTitle(over))).toThrow(BundleFormatError);
    expect(() => parseBundleManifest(withTitle(over))).toThrow(/eric\/all-of-me/);
  });
  it('derives zip paths from id and format', () => {
    expect(chartZipPath('eric/all-of-me', 'lilypond')).toBe('charts/eric/all-of-me.ly');
    expect(chartZipPath('nico/blue', 'barstock')).toBe('charts/nico/blue.barstock');
    expect(chartZipPath('nico/scan', 'pdf-upload')).toBe('charts/nico/scan.pdf');
    const taken = new Set<string>();
    expect(setlistZipPath('Friday Night!', taken)).toBe('setlists/friday-night.json');
    expect(setlistZipPath('Friday Night', taken)).toBe('setlists/friday-night-2.json');
  });
  it('slugify folds diacritics to ASCII instead of dropping the letter', () => {
    expect(slugify('Águas de Março')).toBe('aguas-de-marco');
    expect(slugify('Café Noël')).toBe('cafe-noel');
    expect(setlistZipPath('Águas', new Set())).toBe('setlists/aguas.json');
  });
  it('slugify spells out the letters NFD cannot decompose', () => {
    expect(slugify('Smørrebrød')).toBe('smorrebrod');
    expect(slugify('Straße')).toBe('strasse');
    expect(slugify('Æsop Œuvre')).toBe('aesop-oeuvre');
    expect(slugify('Łódź Đak Þing')).toBe('lodz-dak-thing');
  });
  it('slugify falls back to the given word when nothing survives', () => {
    expect(slugify('///')).toBe('setlist');
    expect(slugify('///', 'chart')).toBe('chart');
  });
  it('chartZipPath refuses a non-canonical id', () => {
    expect(() => chartZipPath('Eric/x', 'lilypond')).toThrow(BundleFormatError);
  });
  it('parses a good manifest', () => {
    const m = parseBundleManifest(JSON.stringify(good()));
    expect(m.charts[0].id).toBe('eric/all-of-me');
    expect(m.setlists).toEqual([{ path: 'setlists/standards.json', title: 'Standards' }]);
  });
  it('rejects duplicate chart ids', () => {
    const g = good(); g.charts.push({ ...g.charts[0] });
    expect(() => parseBundleManifest(JSON.stringify(g))).toThrow(/eric\/all-of-me/);
  });
  it('rejects a chart path that does not match its id and format', () => {
    const g = good(); g.charts[0].path = 'charts/eric/other.ly';
    expect(() => parseBundleManifest(JSON.stringify(g))).toThrow(BundleFormatError);
  });
  it('rejects wrong format string, non-object, unsafe paths', () => {
    expect(() => parseBundleManifest('null')).toThrow(BundleFormatError);
    expect(() => parseBundleManifest('not json')).toThrow(BundleFormatError);
    expect(() => parseBundleManifest(JSON.stringify({ ...good(), format: 'musicforge-setlist' }))).toThrow(BundleFormatError);
    expect(isSafeManifestChartPath('charts/eric/../x.ly')).toBe(false);
    expect(isSafeManifestChartPath('charts/eric/x.exe')).toBe(false);
    expect(isSafeManifestChartPath('charts/eric/x.ly')).toBe(true);
    expect(isSafeSetlistPath('setlists/../manifest.json')).toBe(false);
    expect(isSafeSetlistPath('setlists/a.json')).toBe(true);
  });
  it('rejects an unsafe setlist path and an unknown chart format', () => {
    expect(() => parseBundleManifest(JSON.stringify({ ...good(), setlists: [{ path: 'manifest.json', title: 'x' }] }))).toThrow(BundleFormatError);
    const g = good(); (g.charts[0] as { format: string }).format = 'standard';
    expect(() => parseBundleManifest(JSON.stringify(g))).toThrow(BundleFormatError);
  });
  it('lowercases sha256 and copies only string fields of optional blocks', () => {
    const g = { ...good(), exportedBy: { publisher: 'eric', displayName: 7 }, lilypond: { includesCommit: 'abc' } };
    g.charts[0].sha256 = 'AB';
    const m = parseBundleManifest(JSON.stringify(g));
    expect(m.charts[0].sha256).toBe('ab');
    expect(m.exportedBy).toEqual({ publisher: 'eric' });
    expect(m.lilypond).toEqual({ includesCommit: 'abc' });
  });
  it('tolerates a missing setlists array and missing optional blocks', () => {
    const g = good() as Record<string, unknown>; delete g.setlists;
    expect(parseBundleManifest(JSON.stringify(g)).setlists).toEqual([]);
  });
  it('parses a format 2 manifest unchanged', () => {
    const m = parseBundleManifest(JSON.stringify(good()));
    expect(m.format).toBe('musicforge-bundle/2');
    expect(m.release).toBeUndefined();
    expect(m.lilypond).toBeUndefined();
    expect(m.charts[0].baseOctave).toBeUndefined();
  });
  it('parses format 3 with release, baseOctave and includes', () => {
    const g = { ...good(), format: 'musicforge-bundle/3',
      release: { ordinal: 12, tag: 'v12', publishedAt: '2026-11-04T00:00:00Z' },
      lilypond: { includesCommit: 'abc', includeVersion: '0123456789ab',
        includes: [{ path: 'includes/Include/a.ily', sha256: 'AB' }, { path: 'includes/Include/sub/b.ily', sha256: 'cd' }] } };
    g.charts[0] = { ...g.charts[0], baseOctave: -1 } as typeof g.charts[0];
    const m = parseBundleManifest(JSON.stringify(g));
    expect(m.format).toBe('musicforge-bundle/3');
    expect(m.release).toEqual({ ordinal: 12, tag: 'v12', publishedAt: '2026-11-04T00:00:00Z' });
    expect(m.charts[0].baseOctave).toBe(-1);
    expect(m.lilypond).toEqual({ includesCommit: 'abc', includeVersion: '0123456789ab',
      includes: [{ path: 'includes/Include/a.ily', sha256: 'ab' }, { path: 'includes/Include/sub/b.ily', sha256: 'cd' }] });
  });
  it('refuses baseOctave outside -2..2 or non-integer', () => {
    const withOctave = (v: unknown) => { const g = good(); (g.charts[0] as Record<string, unknown>).baseOctave = v; return JSON.stringify(g); };
    for (const ok of [-2, -1, 0, 1, 2]) expect(parseBundleManifest(withOctave(ok)).charts[0].baseOctave).toBe(ok);
    for (const bad of [3, -3, 0.5, '1', null, NaN]) expect(() => parseBundleManifest(withOctave(bad))).toThrow(BundleFormatError);
  });
  it('refuses an include path outside includes/Include/', () => {
    const withInclude = (path: string) => JSON.stringify({ ...good(), format: 'musicforge-bundle/3',
      lilypond: { includes: [{ path, sha256: 'ab' }] } });
    for (const bad of ['includes/other/a.ily', 'Include/a.ily', 'includes/Include/../x.ily', '/includes/Include/a.ily', 'includes/Include/', 'charts/eric/a.ly', 'includes/Include/a\\b.ily']) {
      expect(() => parseBundleManifest(withInclude(bad))).toThrow(BundleFormatError);
    }
    expect(parseBundleManifest(withInclude('includes/Include/a.ily')).lilypond?.includes).toHaveLength(1);
  });
  it('refuses a release block that is not {ordinal, tag, publishedAt}', () => {
    const withRelease = (r: unknown) => JSON.stringify({ ...good(), format: 'musicforge-bundle/3', release: r });
    expect(() => parseBundleManifest(withRelease({ ordinal: 1.5, tag: 'v', publishedAt: 'x' }))).toThrow(BundleFormatError);
    expect(() => parseBundleManifest(withRelease({ ordinal: 1, tag: 3, publishedAt: 'x' }))).toThrow(BundleFormatError);
  });
});

describe('mintChartId and unusedChartId', () => {
  it('mints publisher/slug, skipping ids already taken', () => {
    expect(mintChartId('nico', 'Blue Bossa', new Set())).toBe('nico/blue-bossa');
    expect(mintChartId('nico', 'Blue Bossa', new Set(['nico/blue-bossa']))).toBe('nico/blue-bossa-2');
    expect(mintChartId('nico', 'Blue Bossa', new Set(['nico/blue-bossa', 'nico/blue-bossa-2']))).toBe('nico/blue-bossa-3');
  });
  it('falls back to chart when the title has no letters', () => {
    expect(mintChartId('nico', '!!!', new Set())).toBe('nico/chart');
  });
  it('keeps a long title\'s id and its suffixed id canonical', () => {
    const title = 'abcdefghij'.repeat(8);
    const id = mintChartId('nico', title, new Set());
    expect(isCanonicalChartId(id)).toBe(true);
    const next = mintChartId('nico', title, new Set([id]));
    expect(next).not.toBe(id);
    expect(isCanonicalChartId(next)).toBe(true);
    expect(next.endsWith('-2')).toBe(true);
  });
  it('unusedChartId returns the id itself when it is free', () => {
    expect(unusedChartId('nico/x', new Set(['nico/y']))).toBe('nico/x');
  });
});
