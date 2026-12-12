import { describe, it, expect } from 'vitest';
import {
  rootFolderQuery, kindQuery, metaToChart, metaToDraft, chartFileName, draftFileName,
  buildMultipart, chartAppProperties, draftAppProperties, pdfUploadAppProperties, pdfDetailsProperties,
  sourceQuery, sourceAppProperties, metaToSource, sourceMimeType,
  collectionAppProperties, contentsAppProperties, contentsFileName, metaToCollectionHead, contentsOf, splitAppProperties,
} from './driveFileLogic';
import { isCanonicalChartId } from '@/utils/bundleManifest';

describe('queries', () => {
  it('finds the root folder by name, mime, marker and not trashed', () => {
    expect(rootFolderQuery()).toBe(
      "name = 'MusicForge' and mimeType = 'application/vnd.google-apps.folder' and appProperties has { key='mfRoot' and value='1' } and trashed = false",
    );
  });
  it('lists one kind inside a folder', () => {
    expect(kindQuery('F1', 'chart')).toBe(
      "'F1' in parents and appProperties has { key='mfKind' and value='chart' } and trashed = false",
    );
  });
});

describe('meta mapping', () => {
  const base = { id: 'abc', name: 'All of Me.chart', modifiedTime: '2026-09-09T10:00:00Z', createdTime: '2026-09-01T10:00:00Z' };
  it('maps a barstock chart', () => {
    const c = metaToChart({ ...base, appProperties: { mfKind: 'chart', mfFormat: 'barstock', mfTitle: 'All of Me' } });
    expect(c).toEqual({ id: 'abc', title: 'All of Me', format: 'barstock', updatedAt: '2026-09-09T10:00:00Z', createdAt: '2026-09-01T10:00:00Z' });
  });
  it('falls back to the file name minus extension when mfTitle is missing', () => {
    const c = metaToChart({ ...base, name: 'Blue Bossa.pdf', appProperties: { mfKind: 'chart', mfFormat: 'pdf-upload' } });
    expect(c?.title).toBe('Blue Bossa');
    expect(c?.format).toBe('pdf-upload');
  });
  it('returns null for an unknown format', () => {
    expect(metaToChart({ ...base, appProperties: { mfKind: 'chart', mfFormat: 'midi' } })).toBeNull();
  });
  it('maps a draft with its catalog status, defaulting to draft', () => {
    const d = metaToDraft({ ...base, name: 'X.draft.chart', appProperties: { mfKind: 'draft', mfTitle: 'X' } });
    expect(d).toMatchObject({ id: 'abc', title: 'X', catalogStatus: 'draft', content: '' });
    const s = metaToDraft({ ...base, name: 'X.draft.chart', appProperties: { mfKind: 'draft', mfTitle: 'X', mfCatalogStatus: 'saved' } });
    expect(s?.catalogStatus).toBe('saved');
  });
  it('maps a draft\'s saved chart id from mfChartId, and omits it when absent', () => {
    const withId = metaToDraft({ ...base, name: 'X.draft.chart', appProperties: { mfKind: 'draft', mfTitle: 'X', mfCatalogStatus: 'saved', mfChartId: 'c1' } });
    expect(withId?.savedChartFileId).toBe('c1');
    expect(withId).not.toHaveProperty('chartId'); // the persisted key stays mfChartId; the field is not the canonical id
    const withoutId = metaToDraft({ ...base, name: 'X.draft.chart', appProperties: { mfKind: 'draft', mfTitle: 'X', mfCatalogStatus: 'saved' } });
    expect(withoutId?.savedChartFileId).toBeUndefined();
  });
});

describe('names and properties', () => {
  it('builds file names per format', () => {
    expect(chartFileName('All of Me', 'barstock')).toBe('All of Me.chart');
    expect(chartFileName('All of Me', 'pdf-upload')).toBe('All of Me.pdf');
    expect(draftFileName('All of Me')).toBe('All of Me.draft.chart');
  });
  it('strips slashes from names', () => {
    expect(chartFileName('A/B', 'barstock')).toBe('A-B.chart');
  });
  it('builds app properties', () => {
    expect(chartAppProperties('T', 'barstock')).toEqual({ mfKind: 'chart', mfFormat: 'barstock', mfTitle: 'T' });
    expect(draftAppProperties('T', 'saved')).toEqual({ mfKind: 'draft', mfFormat: 'barstock', mfTitle: 'T', mfCatalogStatus: 'saved' });
  });
  it('truncates mfTitle to fit Drive\'s 124-byte appProperty cap without splitting a code point', () => {
    const enc = (s: string) => new TextEncoder().encode(s).length;
    // 300 characters, mixing 1-, 2-, 3- and 4-byte code points so the cut lands mid-sequence.
    const long = 'aé€𝄞'.repeat(75);
    expect([...long]).toHaveLength(300);
    for (const props of [chartAppProperties(long, 'barstock'), draftAppProperties(long, 'draft')]) {
      const t = props.mfTitle;
      expect(enc('mfTitle') + enc(t)).toBeLessThanOrEqual(124);
      expect(enc(t)).toBeLessThanOrEqual(117);
      expect(long.startsWith(t)).toBe(true);
      expect(t).not.toMatch(/[\uD800-\uDBFF]$/); // no lone high surrogate
      expect(new TextDecoder('utf-8', { fatal: true }).decode(new TextEncoder().encode(t))).toBe(t);
    }
    const plain300 = 'x'.repeat(300);
    expect(chartAppProperties(plain300, 'barstock').mfTitle).toBe('x'.repeat(117));
    expect(chartAppProperties('All of Me', 'barstock').mfTitle).toBe('All of Me');
  });
});

describe('buildMultipart', () => {
  it('produces a related multipart body with metadata json then content', () => {
    const { body, contentType } = buildMultipart({ name: 'x.chart' }, 'hello', 'text/plain', 'BOUNDARY');
    expect(contentType).toBe('multipart/related; boundary=BOUNDARY');
    expect(body).toBe(
      '--BOUNDARY\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{"name":"x.chart"}\r\n' +
      '--BOUNDARY\r\nContent-Type: text/plain\r\n\r\nhello\r\n--BOUNDARY--',
    );
  });
});

describe('chart identity (bundle redesign)', () => {
  it('lilypond charts round-trip through appProperties with identity', () => {
    const props = chartAppProperties('All of Me', 'lilypond', { chartId: 'eric/all-of-me', sha256: 'abc' });
    expect(props).toEqual({ mfKind: 'chart', mfFormat: 'lilypond', mfTitle: 'All of Me', mfChartId: 'eric/all-of-me', mfSha256: 'abc' });
    const chart = metaToChart({ id: 'f1', name: 'All of Me.ly', appProperties: props, modifiedTime: 't', createdTime: 't' });
    expect(chart).toEqual({ id: 'f1', title: 'All of Me', format: 'lilypond', chartId: 'eric/all-of-me', sha256: 'abc', updatedAt: 't', createdAt: 't' });
    expect(chartFileName('All of Me', 'lilypond')).toBe('All of Me.ly');
  });
  it('a maximum-length chart id fits Drive\'s 124-byte appProperty cap (key + value)', () => {
    const maxId = `${'p'.repeat(32)}/${'s'.repeat(64)}`;
    expect(isCanonicalChartId(maxId)).toBe(true);
    const props = chartAppProperties('T', 'lilypond', { chartId: maxId });
    const bytes = new TextEncoder().encode('mfChartId').length + new TextEncoder().encode(props.mfChartId).length;
    expect(bytes).toBeLessThanOrEqual(124);
  });
  it('identity is omitted from appProperties when absent', () => {
    expect(chartAppProperties('X', 'barstock')).toEqual({ mfKind: 'chart', mfFormat: 'barstock', mfTitle: 'X' });
    expect(metaToChart({ id: 'f', name: 'X.chart', appProperties: { mfKind: 'chart', mfFormat: 'barstock' } })).not.toHaveProperty('chartId');
  });
  it('a lilypond chart\'s own key round-trips as mfDefaultKey (#682), and is omitted when absent', () => {
    const props = chartAppProperties('Body and Soul', 'lilypond', { chartId: 'eric/body-and-soul', defaultKey: 'df' });
    expect(props).toEqual({ mfKind: 'chart', mfFormat: 'lilypond', mfTitle: 'Body and Soul', mfChartId: 'eric/body-and-soul', mfDefaultKey: 'df' });
    expect(metaToChart({ id: 'f2', name: 'Body and Soul.ly', appProperties: props, modifiedTime: 't', createdTime: 't' }))
      .toEqual({ id: 'f2', title: 'Body and Soul', format: 'lilypond', chartId: 'eric/body-and-soul', defaultKey: 'df', updatedAt: 't', createdAt: 't' });
    expect(chartAppProperties('X', 'lilypond')).not.toHaveProperty('mfDefaultKey');
    expect(metaToChart({ id: 'f', name: 'X.ly', appProperties: { mfKind: 'chart', mfFormat: 'lilypond' } })).not.toHaveProperty('defaultKey');
  });
});

describe('an uploaded PDF\'s details', () => {
  const base = { id: 'abc', name: 'Wave.pdf', modifiedTime: 't1', createdTime: 't0' };
  const S = 'a'.repeat(64);
  const meta = (extra: Record<string, string>) => ({
    ...base, appProperties: { mfKind: 'chart', mfFormat: 'pdf-upload', mfTitle: 'Wave', ...extra },
  });
  it('maps composer, written for, pages, key, hash and chart id', () => {
    const c = metaToChart(meta({ mfComposer: 'Jobim', mfWrittenFor: 'Bb', mfPages: '3', mfDefaultKey: 'f', mfSha256: S, mfChartId: 'nico/wave' }));
    expect(c).toMatchObject({ composer: 'Jobim', writtenFor: 'Bb', pages: 3, defaultKey: 'f', sha256: S, chartId: 'nico/wave' });
  });
  it('drops a written-for that is not one of ours and pages that are not a positive integer', () => {
    for (const bad of ['0', 'x', '-2', '1.5', '03', '']) {
      expect(metaToChart(meta({ mfPages: bad }))).not.toHaveProperty('pages');
    }
    expect(metaToChart(meta({ mfWrittenFor: 'F' }))).not.toHaveProperty('writtenFor');
    expect(metaToChart(meta({}))).not.toHaveProperty('composer');
  });
  it('reads the new fields from any format', () => {
    const c = metaToChart({ ...base, appProperties: { mfKind: 'chart', mfFormat: 'barstock', mfTitle: 'X', mfComposer: 'Y', mfPages: '2' } });
    expect(c).toMatchObject({ composer: 'Y', pages: 2 });
  });
  it('builds a new upload\'s tags', () => {
    expect(pdfUploadAppProperties('Wave', { composer: 'Jobim', key: 'd', writtenFor: 'C', sha256: S, pages: 2 }, 'nico/wave')).toEqual({
      mfKind: 'chart', mfFormat: 'pdf-upload', mfTitle: 'Wave', mfChartId: 'nico/wave', mfSha256: S,
      mfDefaultKey: 'd', mfComposer: 'Jobim', mfWrittenFor: 'C', mfPages: '2',
    });
    expect(pdfUploadAppProperties('Wave', {})).toEqual({ mfKind: 'chart', mfFormat: 'pdf-upload', mfTitle: 'Wave' });
  });
  it('writes mfPages only for a positive integer', () => {
    for (const pages of [0, -1, 1.5, NaN]) {
      expect(pdfUploadAppProperties('Wave', { pages })).not.toHaveProperty('mfPages');
    }
  });
  it('gives the three detail tags for an update, null where absent', () => {
    expect(pdfDetailsProperties({})).toEqual({ mfComposer: null, mfDefaultKey: null, mfWrittenFor: null });
    expect(pdfDetailsProperties({ composer: '  ', key: '', })).toEqual({ mfComposer: null, mfDefaultKey: null, mfWrittenFor: null });
    expect(pdfDetailsProperties({ composer: ' Jobim ', key: 'f', writtenFor: 'bass' })).toEqual({ mfComposer: 'Jobim', mfDefaultKey: 'f', mfWrittenFor: 'bass' });
  });
  it('fits a long composer to the 124-byte cap on a code-point boundary', () => {
    const enc = (s: string) => new TextEncoder().encode(s).length;
    for (const composer of ['é'.repeat(300), 'aé€𝄞'.repeat(75)]) {
      const props = { ...pdfDetailsProperties({ composer }), ...pdfUploadAppProperties('T', { composer }) };
      for (const [k, v] of Object.entries(props)) {
        if (v === null) continue;
        expect(enc(k) + enc(v)).toBeLessThanOrEqual(124);
        expect(new TextDecoder('utf-8', { fatal: true }).decode(new TextEncoder().encode(v))).toBe(v);
      }
      const c = pdfDetailsProperties({ composer }).mfComposer!;
      expect(composer.startsWith(c)).toBe(true);
      expect(c.length).toBeGreaterThan(0);
    }
  });
});

describe('a score\'s source (MusicXML import)', () => {
  const SHA = 'a'.repeat(64);
  const sourceMeta = {
    id: 's1', name: 'Blue Moon.mxl', modifiedTime: 't', createdTime: '2026-12-04T10:00:00Z',
    appProperties: sourceAppProperties('chart-1', SHA),
  };

  it('tags a source by kind, the chart it belongs to and its hash', () => {
    expect(sourceAppProperties('chart-1', SHA)).toEqual({ mfKind: 'source', mfSourceOf: 'chart-1', mfSha256: SHA });
    // Drive caps key + value at 124 bytes; the longest value fits.
    expect(new TextEncoder().encode(`mfSha256${SHA}`).length).toBeLessThanOrEqual(124);
  });

  it('a source is not a chart and not a draft', () => {
    expect(metaToChart(sourceMeta)).toBeNull();
    expect(metaToDraft(sourceMeta)).toBeNull();
    expect(metaToChart({ ...sourceMeta, appProperties: { ...sourceMeta.appProperties, mfFormat: 'barstock' } })).toBeNull();
  });

  it('maps a source to its file name, chart and hash', () => {
    expect(metaToSource(sourceMeta)).toEqual({ id: 's1', fileName: 'Blue Moon.mxl', sourceOf: 'chart-1', sha256: SHA, createdAt: '2026-12-04T10:00:00Z' });
    expect(metaToSource({ ...sourceMeta, appProperties: { mfKind: 'chart', mfFormat: 'barstock' } })).toBeNull();
    expect(metaToSource({ ...sourceMeta, appProperties: { mfKind: 'source', mfSha256: SHA } })).toBeNull();
    expect(metaToSource({ ...sourceMeta, appProperties: { mfKind: 'source', mfSourceOf: 'chart-1' } })).toBeNull();
  });

  it('lists every source across the roots, or the sources of one chart', () => {
    expect(sourceQuery(['F1', 'F2'])).toBe(
      "('F1' in parents or 'F2' in parents) and appProperties has { key='mfKind' and value='source' } and trashed = false",
    );
    expect(sourceQuery(['F1'], "c'1")).toBe(
      "'F1' in parents and appProperties has { key='mfKind' and value='source' } and appProperties has { key='mfSourceOf' and value='c\\'1' } and trashed = false",
    );
  });

  it('names a MusicXML type by the picked file\'s extension', () => {
    expect(sourceMimeType('A.mxl')).toBe('application/vnd.recordare.musicxml');
    expect(sourceMimeType('A.MusicXML')).toBe('application/vnd.recordare.musicxml+xml');
    expect(sourceMimeType('A.xml')).toBe('application/xml');
    expect(sourceMimeType('A')).toBe('application/octet-stream');
  });
});

describe('a PDF with many songs and its contents file', () => {
  const base = { id: 'col1', name: 'Standards Vol 1.pdf', modifiedTime: '2026-12-05T10:00:00Z', createdTime: '2026-12-01T10:00:00Z' };
  const props = collectionAppProperties('Standards Vol 1', { sha256: 'h', pages: 12 });

  it('tags the PDF as a collection', () => {
    expect(props).toEqual({ mfKind: 'collection', mfFormat: 'pdf-upload', mfTitle: 'Standards Vol 1', mfSha256: 'h', mfPages: '12' });
  });

  it('leaves out a hash and page count it was not given', () => {
    expect(collectionAppProperties('Vol 2', {})).toEqual({ mfKind: 'collection', mfFormat: 'pdf-upload', mfTitle: 'Vol 2' });
    expect(collectionAppProperties('Vol 2', { pages: 0 })).toEqual({ mfKind: 'collection', mfFormat: 'pdf-upload', mfTitle: 'Vol 2' });
  });

  it('fits a long title into the tag', () => {
    const long = 'x'.repeat(200);
    expect(new TextEncoder().encode(`mfTitle${collectionAppProperties(long, {}).mfTitle}`).length).toBeLessThanOrEqual(124);
  });

  it('is never listed as a chart', () => {
    expect(metaToChart({ ...base, appProperties: props })).toBeNull();
  });

  it('is read back as a collection head', () => {
    expect(metaToCollectionHead({ ...base, appProperties: props })).toEqual({
      id: 'col1', title: 'Standards Vol 1', sha256: 'h', pages: 12,
      updatedAt: '2026-12-05T10:00:00Z', createdAt: '2026-12-01T10:00:00Z',
    });
  });

  it('reads a head with no hash or page count, and takes the title from the file name', () => {
    expect(metaToCollectionHead({ ...base, appProperties: { mfKind: 'collection', mfFormat: 'pdf-upload' } })).toEqual({
      id: 'col1', title: 'Standards Vol 1', updatedAt: '2026-12-05T10:00:00Z', createdAt: '2026-12-01T10:00:00Z',
    });
  });

  it('is not a head when the file is a chart, a source or a contents file', () => {
    expect(metaToCollectionHead({ ...base, appProperties: chartAppProperties('All of Me', 'pdf-upload') })).toBeNull();
    expect(metaToCollectionHead({ ...base, appProperties: sourceAppProperties('x', 'h') })).toBeNull();
    expect(metaToCollectionHead({ ...base, appProperties: contentsAppProperties('col1') })).toBeNull();
    expect(metaToCollectionHead(base)).toBeNull();
  });

  it('tags a contents file with the PDF it belongs to', () => {
    expect(contentsAppProperties('col1')).toEqual({ mfKind: 'collectionContents', mfCollectionOf: 'col1' });
  });

  it('reads a contents file back', () => {
    const meta = { id: 'ct1', name: 'Standards Vol 1.contents.json', modifiedTime: '2026-12-05T11:00:00Z', appProperties: contentsAppProperties('col1') };
    expect(contentsOf(meta)).toEqual({ id: 'ct1', collectionId: 'col1', updatedAt: '2026-12-05T11:00:00Z' });
  });

  it('does not read another file as a contents file', () => {
    expect(contentsOf({ ...base, appProperties: props })).toBeNull();
    expect(contentsOf({ ...base, appProperties: { mfKind: 'collectionContents' } })).toBeNull();
  });

  it('names the contents file after the title, with a slash made safe', () => {
    expect(contentsFileName('A/B')).toBe('A-B.contents.json');
    expect(contentsFileName('  ')).toBe('Untitled.contents.json');
  });

  it('is found by kindQuery for its two kinds', () => {
    expect(kindQuery('F1', 'collection')).toBe("'F1' in parents and appProperties has { key='mfKind' and value='collection' } and trashed = false");
    expect(kindQuery('F1', 'collectionContents')).toBe("'F1' in parents and appProperties has { key='mfKind' and value='collectionContents' } and trashed = false");
  });
});

describe('splitAppProperties', () => {
  it('turns a chart into a collection and clears its chart-only tags, leaving title, format and hash unnamed', () => {
    expect(splitAppProperties(6)).toEqual({
      mfKind: 'collection', mfChartId: null, mfDefaultKey: null, mfComposer: null, mfWrittenFor: null, mfPages: '6',
    });
  });

  it('names no page count it was not given', () => {
    expect(splitAppProperties()).toEqual({ mfKind: 'collection', mfChartId: null, mfDefaultKey: null, mfComposer: null, mfWrittenFor: null });
    expect(splitAppProperties()).not.toHaveProperty('mfPages');
    expect(splitAppProperties(0)).not.toHaveProperty('mfPages');
  });
});
