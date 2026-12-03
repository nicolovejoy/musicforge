import { describe, it, expect } from 'vitest';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { BUNDLE_LIMITS, BundleFormatError, bundleFileName, packBundle, unpackBundle } from './bundleZip';
import { buildBundleManifest } from './bundle';
import type { BundleManifest } from './bundleManifest';
import { exportSetlist } from './setlistInterchange';
import { sha256Hex } from './bundleHash';
import type { StoredFormat } from '@/storage/driveTypes';
import type { Setlist } from '@/types/setlist';

const EXT: Record<string, StoredFormat> = { ly: 'lilypond', barstock: 'barstock', pdf: 'pdf-upload' };

/** A manifest describing `charts` (keyed by zip path) with real hashes, plus the given setlist titles. */
async function manifestFor(charts: Record<string, Uint8Array>, setlistTitles: string[] = []) {
  const held = await Promise.all(Object.entries(charts).map(async ([path, bytes], i) => {
    const m = /^charts\/(.+)\.(ly|barstock|pdf)$/.exec(path)!;
    return { id: `d${i}`, title: m[1], format: EXT[m[2]], chartId: m[1], sha256: await sha256Hex(bytes) };
  }));
  return buildBundleManifest({ charts: held, setlists: setlistTitles.map((title) => ({ title })), now: '2026-10-03T00:00:00Z' });
}

function setlistJson(name: string, chartIds: Record<string, string> = {}): string {
  const setlist: Setlist = {
    id: 's', name, ownerId: 'u', shares: [], createdAt: new Date(0), updatedAt: new Date(0),
    items: Object.keys(chartIds).map((songID, i) => ({ id: String(i), songTitle: songID, songID, position: i, notes: null })),
  };
  return JSON.stringify(exportSetlist(setlist, undefined, undefined, undefined, new Map(Object.entries(chartIds))));
}

const ly = strToU8('\\version "2.26.0"');
const pdf = strToU8('%PDF-1.4 fake');

describe('packBundle / unpackBundle', () => {
  it('packs and unpacks a manifest, one setlist and two charts', async () => {
    const charts = { 'charts/eric/all-of-me.ly': ly, 'charts/nico/scan.pdf': pdf };
    const { manifest, setlistPaths } = await manifestFor(charts, ['Friday Night']);
    const json = setlistJson('Friday Night', { 'drv:f1': 'eric/all-of-me' });
    const zip = await packBundle({ manifest, setlists: { [setlistPaths[0]]: json }, charts });

    expect(Object.keys(unzipSync(zip)).sort()).toEqual(
      ['charts/eric/all-of-me.ly', 'charts/nico/scan.pdf', 'manifest.json', 'setlists/friday-night.json']);

    const out = unpackBundle(zip);
    expect(out.manifest).toEqual(manifest);
    expect(Object.keys(out.charts).sort()).toEqual(Object.keys(charts).sort());
    expect(Array.from(out.charts['charts/eric/all-of-me.ly'])).toEqual(Array.from(ly));
    expect(Array.from(out.charts['charts/nico/scan.pdf'])).toEqual(Array.from(pdf));
    expect(Object.keys(out.setlists)).toEqual(['setlists/friday-night.json']);
    expect(out.setlists['setlists/friday-night.json']).toMatchObject({ version: 3, name: 'Friday Night' });
    expect(out.setlists['setlists/friday-night.json'].items[0].chartId).toBe('eric/all-of-me');
  });

  it('keeps every hash intact across the round trip', async () => {
    const charts = { 'charts/nico/scan.pdf': pdf };
    const { manifest } = await manifestFor(charts);
    const out = unpackBundle(await packBundle({ manifest, setlists: {}, charts }));
    expect(await sha256Hex(out.charts['charts/nico/scan.pdf'])).toBe(manifest.charts[0].sha256);
  });

  it('ignores __MACOSX and nested junk', async () => {
    const charts = { 'charts/eric/a.ly': ly };
    const { manifest } = await manifestFor(charts);
    const zip = zipSync({
      'bundle/manifest.json': strToU8(JSON.stringify(manifest)),
      '__MACOSX/._manifest.json': strToU8('junk'),
      '__MACOSX/bundle/charts/eric/._a.ly': strToU8('junk'),
      'bundle/charts/eric/._a.ly': strToU8('junk'),
      'bundle/charts/eric/a.ly': ly,
    });
    const out = unpackBundle(zip);
    expect(out.manifest.charts[0].id).toBe('eric/a');
    expect(Object.keys(out.charts)).toEqual(['charts/eric/a.ly']);
    expect(Array.from(out.charts['charts/eric/a.ly'])).toEqual(Array.from(ly));
  });

  it('treats a stripped bundle/__proto__ entry as an ordinary name', async () => {
    const charts = { 'charts/eric/a.ly': ly };
    const { manifest } = await manifestFor(charts);
    const zip = zipSync({
      'bundle/manifest.json': strToU8(JSON.stringify(manifest)),
      ['bundle/__proto__']: strToU8('{"polluted":true}'),
      'bundle/charts/eric/a.ly': ly,
    });
    const out = unpackBundle(zip);
    expect(out.manifest).toEqual(manifest);
    expect(Object.keys(out.charts)).toEqual(['charts/eric/a.ly']);
    expect(Object.getPrototypeOf(out.charts)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('does not strip a folder when the manifest sits at the root', async () => {
    const { manifest } = await manifestFor({});
    const zip = zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest)), 'notes/readme.txt': strToU8('x') });
    expect(unpackBundle(zip).manifest.charts).toEqual([]);
  });

  it('refuses a zip with no manifest', () => {
    expect(() => unpackBundle(zipSync({ 'readme.txt': strToU8('x') }))).toThrow(BundleFormatError);
  });

  it('refuses a file that is not a zip', () => {
    expect(() => unpackBundle(strToU8('not a zip at all'))).toThrow(BundleFormatError);
  });

  it('refuses a zip whose manifest is not a bundle manifest', () => {
    const zip = zipSync({ 'manifest.json': strToU8(JSON.stringify({ format: 'musicforge-setlist', version: 1 })) });
    expect(() => unpackBundle(zip)).toThrow(BundleFormatError);
  });

  it('a setlist entry not listed in the manifest is dropped; a chart path not in the manifest is dropped', async () => {
    const charts = { 'charts/eric/a.ly': ly };
    const { manifest, setlistPaths } = await manifestFor(charts, ['Listed']);
    const zip = zipSync({
      'manifest.json': strToU8(JSON.stringify(manifest)),
      [setlistPaths[0]]: strToU8(setlistJson('Listed')),
      'setlists/extra.json': strToU8(setlistJson('Extra')),
      'charts/eric/a.ly': ly,
      'charts/eric/extra.ly': ly,
      'includes/eric/lib.ily': strToU8('% reserved'),
    });
    const out = unpackBundle(zip);
    expect(Object.keys(out.setlists)).toEqual(['setlists/listed.json']);
    expect(Object.keys(out.charts)).toEqual(['charts/eric/a.ly']);
  });

  it('unpackBundle returns the include files the manifest lists and nothing else', async () => {
    const { manifest } = await manifestFor({ 'charts/eric/a.ly': ly });
    const a = strToU8('% a');
    const deep = strToU8('% deep');
    const v3: BundleManifest = { ...manifest, format: 'musicforge-bundle/3', lilypond: {
      includeVersion: '0123456789ab',
      includes: [{ path: 'includes/Include/a.ily', sha256: await sha256Hex(a) }, { path: 'includes/Include/sub/deep.ily', sha256: await sha256Hex(deep) },
        { path: 'includes/Include/missing.ily', sha256: 'ab' }] } };
    const out = unpackBundle(zipSync({
      'manifest.json': strToU8(JSON.stringify(v3)),
      'charts/eric/a.ly': ly,
      'includes/Include/a.ily': a,
      'includes/Include/sub/deep.ily': deep,
      'includes/Include/unlisted.ily': strToU8('% not listed'),
      'includes/eric/lib.ily': strToU8('% elsewhere'),
    }));
    expect(Object.keys(out.includes).sort()).toEqual(['includes/Include/a.ily', 'includes/Include/sub/deep.ily']);
    expect(out.includes['includes/Include/a.ily']).toEqual(a);
  });

  it('a format 2 bundle unpacks with no includes', async () => {
    const { manifest } = await manifestFor({ 'charts/eric/a.ly': ly });
    expect(unpackBundle(zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest)), 'charts/eric/a.ly': ly })).includes).toEqual({});
  });

  it('a chart the manifest lists but the zip lacks is simply absent', async () => {
    const { manifest } = await manifestFor({ 'charts/eric/a.ly': ly });
    const out = unpackBundle(zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest)) }));
    expect(out.charts).toEqual({});
    expect(out.manifest.charts).toHaveLength(1);
  });

  it('refuses a listed setlist that does not parse, naming its path', async () => {
    const { manifest, setlistPaths } = await manifestFor({}, ['Broken']);
    const zip = zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest)), [setlistPaths[0]]: strToU8('{"format":"nope"}') });
    expect(() => unpackBundle(zip)).toThrow(BundleFormatError);
    expect(() => unpackBundle(zip)).toThrow(/setlists\/broken\.json/);
  });

  it('refuses a listed setlist the zip does not carry', async () => {
    const { manifest } = await manifestFor({}, ['Gone']);
    const zip = zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest)) });
    expect(() => unpackBundle(zip)).toThrow(/setlists\/gone\.json/);
  });
});

// The manifest's sha256 and the bytes in the zip are written by the same
// call, so packBundle is where they are proved equal — a recipient can only
// ever check a claim someone already made.
describe('packBundle refusals', () => {
  it('pack refuses charts whose bytes do not hash to the manifest', async () => {
    const { manifest } = await manifestFor({ 'charts/nico/scan.pdf': pdf });
    await expect(packBundle({ manifest, setlists: {}, charts: { 'charts/nico/scan.pdf': strToU8('other bytes') } }))
      .rejects.toThrow(BundleFormatError);
  });

  it('refuses a manifest chart whose bytes are not supplied', async () => {
    const { manifest } = await manifestFor({ 'charts/nico/scan.pdf': pdf });
    await expect(packBundle({ manifest, setlists: {}, charts: {} })).rejects.toThrow(BundleFormatError);
  });

  it('refuses a chart or setlist path outside the grammar, so nothing can clobber manifest.json', async () => {
    const { manifest } = await manifestFor({});
    await expect(packBundle({ manifest, setlists: {}, charts: { 'manifest.json': pdf } })).rejects.toThrow(BundleFormatError);
    await expect(packBundle({ manifest, setlists: {}, charts: { 'charts/../x.pdf': pdf } })).rejects.toThrow(BundleFormatError);
    await expect(packBundle({ manifest, setlists: { 'manifest.json': '{}' }, charts: {} })).rejects.toThrow(BundleFormatError);
    await expect(packBundle({ manifest, setlists: { 'setlists/../x.json': '{}' }, charts: {} })).rejects.toThrow(BundleFormatError);
  });

  it('refuses charts and setlists the manifest does not list', async () => {
    const { manifest } = await manifestFor({});
    await expect(packBundle({ manifest, setlists: {}, charts: { 'charts/eric/a.ly': ly } })).rejects.toThrow(BundleFormatError);
    await expect(packBundle({ manifest, setlists: { 'setlists/a.json': setlistJson('A') }, charts: {} })).rejects.toThrow(BundleFormatError);
  });

  it('refuses a manifest setlist whose JSON is not supplied', async () => {
    const { manifest } = await manifestFor({}, ['Missing']);
    await expect(packBundle({ manifest, setlists: {}, charts: {} })).rejects.toThrow(BundleFormatError);
  });
});

// A bundle is a file a stranger hands you, so every dimension of it is
// bounded before anything is inflated. The tiny `limits` in most of these
// tests keep the fixtures small; the last one proves the shipped caps are the
// ones `unpackBundle` uses by default.
describe('unpackBundle limits', () => {
  const tiny = { maxZipBytes: 4096, maxEntries: 3, maxEntryBytes: 512, maxTotalBytes: 1024 };

  async function packCharts(charts: Record<string, Uint8Array>): Promise<{ zip: Uint8Array; manifest: BundleManifest }> {
    const { manifest } = await manifestFor(charts);
    return { zip: await packBundle({ manifest, setlists: {}, charts }), manifest };
  }

  it('rejects a zip larger than the compressed cap before reading it', async () => {
    const { zip } = await packCharts({ 'charts/eric/a.pdf': new Uint8Array(8192) });
    expect(() => unpackBundle(zip, { ...tiny, maxZipBytes: 16 })).toThrow(/too large/i);
  });

  it('rejects a zip with more entries than a setlist of charts could hold', async () => {
    const charts: Record<string, Uint8Array> = {};
    for (let i = 0; i < 6; i++) charts[`charts/eric/a${i}.pdf`] = strToU8('x');
    const { zip } = await packCharts(charts);
    // Room for the six-chart manifest itself, so only the entry count trips.
    expect(() => unpackBundle(zip, { ...tiny, maxEntryBytes: 4096, maxTotalBytes: 8192 })).toThrow(/too many/i);
  });

  it('rejects a highly compressible entry on its declared size, before inflating it', async () => {
    // 4 KB of zeros deflates to a few dozen bytes: the classic zip bomb shape.
    const { zip } = await packCharts({ 'charts/eric/a.pdf': new Uint8Array(4096) });
    expect(zip.length).toBeLessThan(tiny.maxZipBytes);
    expect(() => unpackBundle(zip, tiny)).toThrow(/too large/i);
  });

  it('rejects a set of entries that is individually fine but too much in total', async () => {
    const { zip } = await packCharts({
      'charts/eric/a.pdf': new Uint8Array(400),
      'charts/eric/b.pdf': new Uint8Array(400),
      'charts/eric/c.pdf': new Uint8Array(400),
    });
    expect(() => unpackBundle(zip, { ...tiny, maxEntries: 8 })).toThrow(/too large/i);
  });

  it('accepts a bundle inside the limits', async () => {
    const { zip, manifest } = await packCharts({ 'charts/eric/a.pdf': strToU8('%PDF') });
    expect(unpackBundle(zip, tiny).manifest).toEqual(manifest);
  });

  it('counts junk entries against the entry cap too', async () => {
    const { manifest } = await manifestFor({});
    const entries: Record<string, Uint8Array> = { 'manifest.json': strToU8(JSON.stringify(manifest)) };
    for (let i = 0; i < 5; i++) entries[`__MACOSX/._${i}`] = strToU8('x');
    expect(() => unpackBundle(zipSync(entries), tiny)).toThrow(/too many/i);
  });

  it('uses the shipped caps by default', async () => {
    expect(BUNDLE_LIMITS).toEqual({ maxZipBytes: 128 * 1024 * 1024, maxEntries: 2048, maxEntryBytes: 32 * 1024 * 1024, maxTotalBytes: 256 * 1024 * 1024 });
    const { zip: bomb } = await packCharts({ 'charts/eric/a.pdf': new Uint8Array(BUNDLE_LIMITS.maxEntryBytes + 1) });
    expect(bomb.length).toBeLessThan(1024 * 1024); // all zeros: a tiny file claiming a huge one
    expect(() => unpackBundle(bomb)).toThrow(BundleFormatError);
  });
});

describe('bundleFileName', () => {
  it('slugs the name', () => {
    expect(bundleFileName('Friday Night Set')).toBe('friday-night-set.musicforge.zip');
  });
  it('trims punctuation from both ends', () => {
    expect(bundleFileName('!! Gig !!')).toBe('gig.musicforge.zip');
  });
  it('falls back rather than producing a bare extension', () => {
    expect(bundleFileName('///')).toBe('setlist.musicforge.zip');
  });
});

describe('sha256Hex', () => {
  it('is the known digest of the empty input', async () => {
    expect(await sha256Hex(new Uint8Array())).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });

  it('hashes only the view, not the buffer behind it', async () => {
    const buffer = new Uint8Array([1, 2, 3, 4, 5, 6]);
    expect(await sha256Hex(buffer.subarray(0, 3))).toBe(await sha256Hex(new Uint8Array([1, 2, 3])));
  });

  it('differs for different bytes', async () => {
    expect(await sha256Hex(strToU8('a'))).not.toBe(await sha256Hex(strToU8('b')));
  });
});
