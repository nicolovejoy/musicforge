import { describe, it, expect } from 'vitest';
import {
  InMemoryChartStore, DuplicateBytesError, DuplicateCollectionError, DuplicateEntryError, DuplicateTitleError, findPdfBySha, findPdfClash, liveSources, type CollectionSaveInput, type TitleClashCandidate,
} from './chartStore';

describe('InMemoryChartStore', () => {
  it('creates a new barstock chart when no existingId is given', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.saveBarstockChart('All of Me', 'Title: All of Me\n');
    expect(chart).toMatchObject({ title: 'All of Me', format: 'barstock', content: 'Title: All of Me\n' });
    const charts = await store.listCharts();
    expect(charts).toHaveLength(1);
  });

  it('updates an existing barstock chart in place when existingId matches', async () => {
    const store = new InMemoryChartStore();
    const first = await store.saveBarstockChart('Blue Bossa', 'x');
    const updated = await store.saveBarstockChart('Blue Bossa', 'y', first.id);
    expect(updated.id).toBe(first.id);
    expect(updated.content).toBe('y');
    const charts = await store.listCharts();
    expect(charts).toHaveLength(1);
  });

  it('a read handed an aborted signal rejects, and a live signal changes nothing (#1035)', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.saveBarstockChart('Blue Bossa', 'x');
    const pdf = await store.uploadPdf('Scan', new Blob(['%PDF']));
    const live = new AbortController();
    const aborted = new AbortController();
    aborted.abort();

    expect(await store.getChartText(chart.id, { signal: live.signal })).toBe('x');
    expect((await store.getPdfBlob(pdf.id, { signal: live.signal })).size).toBe(4);
    await expect(store.getChartText(chart.id, { signal: aborted.signal })).rejects.toMatchObject({ name: 'AbortError' });
    await expect(store.getPdfBlob(pdf.id, { signal: aborted.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('rejects a duplicate title unless updating that same chart', async () => {
    const store = new InMemoryChartStore();
    await store.saveBarstockChart('Blue Bossa', 'x');
    await expect(store.saveBarstockChart('blue bossa', 'y')).rejects.toBeInstanceOf(DuplicateTitleError);
  });

  it('throws when saveBarstockChart is given an existingId that matches no chart', async () => {
    const store = new InMemoryChartStore();
    await expect(store.saveBarstockChart('New Title', 'z', 'no-such-id')).rejects.toThrow('not found');
  });

  it('deletes an existing chart', async () => {
    const store = new InMemoryChartStore();
    const chart = await store.saveBarstockChart('All of Me', 'x');
    await store.deleteChart(chart.id);
    expect(await store.listCharts()).toHaveLength(0);
  });

  it('throws when deleteChart is given an unknown id', async () => {
    const store = new InMemoryChartStore();
    await expect(store.deleteChart('no-such-id')).rejects.toThrow('not found');
  });

  it('deletes an existing draft', async () => {
    const store = new InMemoryChartStore();
    const draft = await store.createDraft('Title: New Tune\n');
    await store.deleteDraft(draft.id);
    expect(await store.listDrafts()).toHaveLength(0);
  });

  it('throws when deleteDraft is given an unknown id', async () => {
    const store = new InMemoryChartStore();
    await expect(store.deleteDraft('no-such-id')).rejects.toThrow('not found');
  });

  it('stores the chart id on a draft when setDraftCatalogStatus is given one', async () => {
    const store = new InMemoryChartStore();
    const draft = await store.createDraft('Title: New Tune\n');
    await store.setDraftCatalogStatus(draft.id, 'saved', 'chart-1');
    const [d] = await store.listDrafts();
    expect(d).toMatchObject({ catalogStatus: 'saved', savedChartFileId: 'chart-1' });
  });

  it('leaves the draft chart id untouched when none is given', async () => {
    const store = new InMemoryChartStore();
    const draft = await store.createDraft('Title: New Tune\n');
    await store.setDraftCatalogStatus(draft.id, 'draft');
    const [d] = await store.listDrafts();
    expect(d.savedChartFileId).toBeUndefined();
  });
});

describe('InMemoryChartStore imported charts (bundle redesign)', () => {
  it('saveImportedChart stores bytes, identity and text for text formats', async () => {
    const s = new InMemoryChartStore();
    const saved = await s.saveImportedChart({ title: 'T', format: 'lilypond', bytes: new TextEncoder().encode('\\version "2.26.0"'), identity: { chartId: 'eric/t', sha256: 'h' } });
    expect(saved.format).toBe('lilypond');
    expect(saved.chartId).toBe('eric/t');
    expect(await s.getChartText(saved.id)).toContain('2.26.0');
  });
  it('a LilyPond import records the Core\'s refrainKey as defaultKey; a revise rewrites it; setChartIdentity can set it alone (#682)', async () => {
    const s = new InMemoryChartStore();
    const saved = await s.saveImportedChart({ title: 'L', format: 'lilypond', bytes: new TextEncoder().encode('refrainKey = df\n'), identity: {} });
    expect(saved.defaultKey).toBe('df');
    const revised = await s.updateImportedChart(saved.id, { bytes: new TextEncoder().encode('melody = { c4 }'), identity: {} });
    expect(revised.defaultKey).toBe('c');
    await s.setChartIdentity(saved.id, { defaultKey: 'g' });
    expect((await s.listCharts())[0].defaultKey).toBe('g');
    const b = await s.saveImportedChart({ title: 'B', format: 'barstock', bytes: new TextEncoder().encode('Title: B\n'), identity: {} });
    expect(b).not.toHaveProperty('defaultKey');
  });
  it('editing an imported chart drops its sha256 and keeps its chartId', async () => {
    const s = new InMemoryChartStore();
    const saved = await s.saveImportedChart({ title: 'B', format: 'barstock', bytes: new TextEncoder().encode('Title: B\n'), identity: { chartId: 'nico/b', sha256: 'h' } });
    const edited = await s.saveBarstockChart('B', 'Title: B\nedited', saved.id);
    expect(edited.chartId).toBe('nico/b');
    expect(edited).not.toHaveProperty('sha256');
    expect(await s.getChartText(saved.id)).toContain('edited');
    const [listed] = await s.listCharts();
    expect(listed).not.toHaveProperty('sha256');
  });
  it('updateImportedChart replaces bytes and hash in place, keeping the id and title', async () => {
    const s = new InMemoryChartStore();
    const saved = await s.saveImportedChart({ title: 'Mine', format: 'barstock', bytes: new TextEncoder().encode('v1'), identity: { chartId: 'nico/b', sha256: 'h1' } });
    const updated = await s.updateImportedChart(saved.id, { bytes: new TextEncoder().encode('v2'), identity: { chartId: 'nico/b', sha256: 'h2' } });
    expect(updated).toMatchObject({ id: saved.id, title: 'Mine', chartId: 'nico/b', sha256: 'h2', content: 'v2' });
    expect(await s.getChartText(saved.id)).toBe('v2');
    expect(await s.listCharts()).toHaveLength(1);
  });
  it('updateImportedChart can retitle, with the duplicate-title rule', async () => {
    const s = new InMemoryChartStore();
    const a = await s.saveImportedChart({ title: 'A', format: 'barstock', bytes: new TextEncoder().encode('a'), identity: { chartId: 'nico/a', sha256: 'h' } });
    await s.saveBarstockChart('Taken', 'x');
    await expect(s.updateImportedChart(a.id, { bytes: new TextEncoder().encode('b'), identity: { chartId: 'nico/a', sha256: 'h2' }, title: 'taken' }))
      .rejects.toBeInstanceOf(DuplicateTitleError);
    await expect(s.updateImportedChart(a.id, { bytes: new TextEncoder().encode('b'), identity: { chartId: 'nico/a', sha256: 'h2' }, title: 'A2' }))
      .resolves.toMatchObject({ title: 'A2' });
  });
  it('updateImportedChart keeping the title passes with two PDFs of that title held; a retitle to a held title still fails', async () => {
    const s = new InMemoryChartStore();
    const waveC = await s.uploadPdf('Wave', new Blob(['%PDF']), { writtenFor: 'C' });
    await s.uploadPdf('Wave', new Blob(['%PDF']), { writtenFor: 'Bb' });
    await s.saveBarstockChart('Blue', 'x');
    await expect(s.updateImportedChart(waveC.id, { bytes: new TextEncoder().encode('%PDF-2'), identity: { sha256: 'h2' } }))
      .resolves.toMatchObject({ id: waveC.id, title: 'Wave', sha256: 'h2' });
    await expect(s.updateImportedChart(waveC.id, { bytes: new TextEncoder().encode('%PDF-3'), identity: {}, title: 'blue' }))
      .rejects.toBeInstanceOf(DuplicateTitleError);
  });
  it('reserveIds issues unique ids that saveImportedChart takes; count <= 0 issues none', async () => {
    const store = new InMemoryChartStore();
    const ids = await store.reserveIds(3);
    expect(new Set(ids).size).toBe(3);
    expect(await store.reserveIds(0)).toEqual([]);
    const saved = await store.saveImportedChart({ title: 'A', format: 'barstock', bytes: new TextEncoder().encode('a'), identity: {}, id: ids[1] });
    expect(saved.id).toBe(ids[1]);
    const next = await store.saveImportedChart({ title: 'B', format: 'barstock', bytes: new TextEncoder().encode('b'), identity: {} });
    expect(ids).not.toContain(next.id);
    expect(await store.getChartText(ids[1])).toBe('a');
  });

  it('saveImportedChart and updateImportedChart check titles against `listed` when given', async () => {
    const store = new InMemoryChartStore();
    const a = await store.saveImportedChart({ title: 'A', format: 'barstock', bytes: new Uint8Array(), identity: {} });
    // A listing that already names "B" refuses B, though the store does not hold it.
    const listed = [...await store.listCharts(), { ...a, id: 'other', title: 'b' }];
    await expect(store.saveImportedChart({ title: 'B', format: 'barstock', bytes: new Uint8Array(), identity: {} }, { listed }))
      .rejects.toBeInstanceOf(DuplicateTitleError);
    await expect(store.updateImportedChart(a.id, { bytes: new Uint8Array(), identity: {}, title: 'B' }, { listed }))
      .rejects.toBeInstanceOf(DuplicateTitleError);
    // A chart missing from the listing is not found, as a fresh listing would say.
    await expect(store.updateImportedChart(a.id, { bytes: new Uint8Array(), identity: {} }, { listed: [] })).rejects.toThrow('not found');
  });

  it('readChartNow answers from the store itself, never from a listing taken earlier', async () => {
    const s = new InMemoryChartStore();
    const saved = await s.saveImportedChart({ title: 'A', format: 'lilypond', bytes: new TextEncoder().encode('v1'), identity: { chartId: 'nico/a', sha256: 'h1' } });
    const listed = await s.listCharts();
    expect(await s.readChartNow(saved.id)).toEqual({ chart: saved, trashed: false });
    expect(await s.readChartNow('nope')).toBeNull();

    s.changeBehindListing(saved.id, { updatedAt: 'later', sha256: 'h2' });
    expect((await s.readChartNow(saved.id))?.chart).toMatchObject({ updatedAt: 'later', sha256: 'h2', chartId: 'nico/a' });
    // The listing taken before the change is as it was.
    expect(listed[0]).toMatchObject({ updatedAt: saved.updatedAt, sha256: 'h1' });

    s.changeBehindListing(saved.id, 'trashed');
    expect(await s.readChartNow(saved.id)).toMatchObject({ trashed: true });
    await s.deleteChart(saved.id);
    expect(await s.readChartNow(saved.id)).toBeNull();
    expect(() => s.changeBehindListing('nope', 'trashed')).toThrow('not found');
  });

  it('updateImportedChart throws on an unknown id', async () => {
    const s = new InMemoryChartStore();
    await expect(s.updateImportedChart('nope', { bytes: new Uint8Array(), identity: {} })).rejects.toThrow('not found');
  });
  it('setChartIdentity merges chartId and sha256 into a chart, keeping title and content', async () => {
    const s = new InMemoryChartStore();
    const c = await s.saveBarstockChart('Blue', 'Title: Blue');
    await s.setChartIdentity(c.id, { chartId: 'nico/blue', sha256: 'h1' });
    const [listed] = await s.listCharts();
    expect(listed).toMatchObject({ id: c.id, title: 'Blue', content: 'Title: Blue', chartId: 'nico/blue', sha256: 'h1' });
    await s.setChartIdentity(c.id, { sha256: 'h2' });
    expect((await s.listCharts())[0]).toMatchObject({ chartId: 'nico/blue', sha256: 'h2' });
    await expect(s.setChartIdentity('nope', { chartId: 'nico/x' })).rejects.toThrow('not found');
  });
});

describe('InMemoryChartStore uploaded PDF details', () => {
  const pdf = () => new Blob(['%PDF'], { type: 'application/pdf' });
  it('uploadPdf records composer, key, written for, pages, hash and a minted chart id', async () => {
    const s = new InMemoryChartStore();
    const c = await s.uploadPdf('Wave', pdf(), { composer: 'Jobim', key: 'd', writtenFor: 'Bb', sha256: 'h1', pages: 2, publisherSlug: 'nico' });
    expect(c).toMatchObject({ title: 'Wave', format: 'pdf-upload', composer: 'Jobim', defaultKey: 'd', writtenFor: 'Bb', sha256: 'h1', pages: 2, chartId: 'nico/wave' });
  });
  it('mints past the store\'s own charts and the shelf\'s taken ids; none without a valid slug', async () => {
    const s = new InMemoryChartStore();
    await s.uploadPdf('Wave', pdf(), { publisherSlug: 'nico' });
    const c = await s.uploadPdf('Wave!', pdf(), { publisherSlug: 'nico', takenChartIds: new Set(['nico/wave-2']) });
    expect(c.chartId).toBe('nico/wave-3');
    expect((await s.uploadPdf('Other', pdf(), { publisherSlug: 'Bad Slug!' })).chartId).toBeUndefined();
    expect((await s.uploadPdf('Plain', pdf())).chartId).toBeUndefined();
  });
  it('updatePdfDetails keeps hash, chart id, pages and the blob, and replaces title and details', async () => {
    const s = new InMemoryChartStore();
    const blob = pdf();
    const c = await s.uploadPdf('Wave', blob, { composer: 'Jobim', key: 'd', writtenFor: 'Bb', sha256: 'h1', pages: 2, publisherSlug: 'nico' });
    const u = await s.updatePdfDetails(c.id, { title: 'Wave 2', key: 'f', writtenFor: 'C' });
    expect(u).toMatchObject({ title: 'Wave 2', defaultKey: 'f', writtenFor: 'C', sha256: 'h1', chartId: 'nico/wave', pages: 2 });
    expect(u).not.toHaveProperty('composer');
    const [listed] = await s.listCharts();
    expect(listed).not.toHaveProperty('composer');
    expect(await s.getPdfBlob(c.id)).toBe(blob);
    const cleared = await s.updatePdfDetails(c.id, { title: 'Wave 2' });
    expect(cleared).not.toHaveProperty('defaultKey');
    expect(cleared).not.toHaveProperty('writtenFor');
  });
  it('updatePdfDetails refuses a duplicate title, allows a recase, and rejects a non-PDF or unknown id', async () => {
    const s = new InMemoryChartStore();
    const a = await s.uploadPdf('Wave', pdf());
    await s.uploadPdf('Other', pdf());
    const b = await s.saveBarstockChart('Blue', 'Title: Blue');
    await expect(s.updatePdfDetails(a.id, { title: ' other ' })).rejects.toBeInstanceOf(DuplicateTitleError);
    expect((await s.updatePdfDetails(a.id, { title: 'WAVE' })).title).toBe('WAVE');
    await expect(s.updatePdfDetails(b.id, { title: 'Blue 2' })).rejects.toThrow('not a PDF');
    await expect(s.updatePdfDetails('nope', { title: 'X' })).rejects.toThrow('not found');
  });
});

describe('findPdfClash (the relaxed duplicate rule)', () => {
  const p1: TitleClashCandidate = { id: 'p1', title: 'Wave', format: 'pdf-upload', defaultKey: 'f', writtenFor: 'C' };
  it('another PDF clashes only on title, key and written for together', () => {
    expect(findPdfClash([p1], { title: 'Wave', key: 'f', writtenFor: 'Bb' })).toBeUndefined();
    expect(findPdfClash([p1], { title: 'Wave', key: 'g', writtenFor: 'C' })).toBeUndefined();
    expect(findPdfClash([p1], { title: 'Wave', writtenFor: 'C' })).toBeUndefined();
    expect(findPdfClash([p1], { title: ' wave ', key: 'f', writtenFor: 'C' })).toEqual({ chart: p1, sameLabels: true });
    expect(findPdfClash([p1], { title: 'Wave', key: 'f' })).toEqual({ chart: p1, sameLabels: true });
  });
  it('enharmonic keys are one key, and absent equals absent', () => {
    const fs: TitleClashCandidate = { id: 'p2', title: 'Wave', format: 'pdf-upload', defaultKey: 'fs', writtenFor: 'C' };
    expect(findPdfClash([fs], { title: 'Wave', key: 'gf', writtenFor: 'C' })).toEqual({ chart: fs, sameLabels: true });
    const bare: TitleClashCandidate = { id: 'p3', title: 'Wave', format: 'pdf-upload' };
    expect(findPdfClash([bare], { title: 'Wave', writtenFor: 'C' })).toEqual({ chart: bare, sameLabels: true });
    expect(findPdfClash([bare], { title: 'Wave', key: 'f' })).toBeUndefined();
  });
  it('a song of a PDF with many songs is never a clash', () => {
    const entry: TitleClashCandidate = { id: 'e1', title: 'Wave', format: 'pdf-upload', defaultKey: 'f', writtenFor: 'C', inCollection: true };
    expect(findPdfClash([entry], { title: 'Wave', key: 'f', writtenFor: 'C' })).toBeUndefined();
    expect(findPdfClash([entry, p1], { title: 'Wave', key: 'f', writtenFor: 'C' })).toEqual({ chart: p1, sameLabels: true });
  });
  it('a score never clashes with a PDF, whatever the title', () => {
    const bs: TitleClashCandidate = { id: 'b1', title: 'Wave', format: 'barstock' };
    const ly: TitleClashCandidate = { id: 'l1', title: 'Wave', format: 'lilypond' };
    expect(findPdfClash([bs], { title: 'Wave', writtenFor: 'C' })).toBeUndefined();
    expect(findPdfClash([bs], { title: 'Wave', key: 'g', writtenFor: 'Bb' })).toBeUndefined();
    expect(findPdfClash([ly], { title: 'wave' })).toBeUndefined();
    expect(findPdfClash([bs, p1], { title: 'Wave', key: 'f', writtenFor: 'C' })).toEqual({ chart: p1, sameLabels: true });
  });
  it('skips exceptId', () => {
    expect(findPdfClash([p1], { title: 'Wave', key: 'f', writtenFor: 'C' }, 'p1')).toBeUndefined();
  });
  it('DuplicateTitleError keeps its message and carries sameLabels', () => {
    const e = new DuplicateTitleError('Wave');
    expect(e.message).toBe('You already have a chart called Wave');
    expect(e.sameLabels).toBe(false);
    expect(new DuplicateTitleError('Wave', true).sameLabels).toBe(true);
  });
});

describe('InMemoryChartStore uploadPdf under the relaxed rule', () => {
  const pdf = () => new Blob(['%PDF'], { type: 'application/pdf' });
  it('lets one title in twice when the key or written for differs; refuses the same labels', async () => {
    const s = new InMemoryChartStore();
    await s.uploadPdf('Wave', pdf(), { key: 'f', writtenFor: 'C' });
    await expect(s.uploadPdf('Wave', pdf(), { key: 'f', writtenFor: 'Bb' })).resolves.toMatchObject({ writtenFor: 'Bb' });
    await expect(s.uploadPdf('Wave', pdf(), { key: 'f', writtenFor: 'C' })).rejects.toMatchObject({ name: 'DuplicateTitleError', sameLabels: true });
  });
  it('a PDF is accepted beside a score of the title, and a score beside a PDF; two scores still clash', async () => {
    const s = new InMemoryChartStore();
    await s.saveBarstockChart('Wave', 'Title: Wave');
    await expect(s.uploadPdf('Wave', pdf(), { writtenFor: 'C' })).resolves.toMatchObject({ title: 'Wave', format: 'pdf-upload' });
    await expect(s.saveBarstockChart('Wave', 'Title: Wave')).rejects.toBeInstanceOf(DuplicateTitleError);
    const t = new InMemoryChartStore();
    await t.uploadPdf('Wave', pdf());
    await expect(t.saveBarstockChart('Wave', 'Title: Wave')).resolves.toMatchObject({ title: 'Wave', format: 'barstock' });
  });
  it('bundle import keeps the title rule: a score of a held PDF\'s title is still refused', async () => {
    const s = new InMemoryChartStore();
    await s.uploadPdf('Wave', pdf());
    await expect(s.saveImportedChart({ title: 'Wave', format: 'barstock', bytes: new TextEncoder().encode('x'), identity: {} }))
      .rejects.toBeInstanceOf(DuplicateTitleError);
  });
  it('updatePdfDetails into the same labels is refused and leaves the chart as it was', async () => {
    const s = new InMemoryChartStore();
    await s.uploadPdf('Wave', pdf(), { key: 'f', writtenFor: 'C' });
    const bb = await s.uploadPdf('Wave', pdf(), { key: 'f', writtenFor: 'Bb' });
    await expect(s.updatePdfDetails(bb.id, { title: 'Wave', key: 'f', writtenFor: 'C' })).rejects.toMatchObject({ sameLabels: true });
    expect((await s.listCharts()).find((c) => c.id === bb.id)).toMatchObject({ writtenFor: 'Bb' });
  });
  it('opts.listed stands in for the store\'s own charts', async () => {
    const s = new InMemoryChartStore();
    const listed = [{ id: 'x', title: 'Solar', format: 'pdf-upload' as const, createdAt: 't', updatedAt: 't' }];
    await expect(s.uploadPdf('Solar', pdf(), {}, { listed })).rejects.toBeInstanceOf(DuplicateTitleError);
    await expect(s.uploadPdf('Solar', pdf(), {})).resolves.toMatchObject({ title: 'Solar' });
  });
});

describe('InMemoryChartStore, a score kept with its source (MusicXML import)', () => {
  const SHA = 'b'.repeat(64);
  const source = (sha256 = SHA) => ({ fileName: 'Blue Moon.mxl', bytes: new Uint8Array([80, 75, 3, 4]), sha256 });
  const input = (title = 'Blue Moon', extra: Partial<Parameters<InMemoryChartStore['saveScoreWithSource']>[0]> = {}) => ({
    title, barstock: `Title: ${title}\n`, source: source(), ...extra,
  });

  it('saves the score as a BarStock chart and keeps the source beside it', async () => {
    const s = new InMemoryChartStore();
    const { chart, sourceKept } = await s.saveScoreWithSource(input());
    expect(sourceKept).toBe(true);
    expect(chart).toMatchObject({ title: 'Blue Moon', format: 'barstock', content: 'Title: Blue Moon\n' });
    expect(await s.listSources()).toEqual([expect.objectContaining({ fileName: 'Blue Moon.mxl', sourceOf: chart.id, sha256: SHA })]);
  });

  it('a source is not a chart', async () => {
    const s = new InMemoryChartStore();
    const { chart } = await s.saveScoreWithSource(input());
    expect((await s.listCharts()).map((c) => c.id)).toEqual([chart.id]);
  });

  it('gives the score a chart id as an upload gets one', async () => {
    const s = new InMemoryChartStore({ charts: [{ id: 'x', title: 'Old', format: 'pdf-upload', chartId: 'nico/blue-moon', createdAt: 't', updatedAt: 't' }] });
    const { chart } = await s.saveScoreWithSource(input('Blue Moon', { publisherSlug: 'nico', takenChartIds: new Set(['nico/blue-moon-2']) }));
    expect(chart.chartId).toBe('nico/blue-moon-3');
    const { chart: noSlug } = await s.saveScoreWithSource(input('Other'));
    expect(noSlug).not.toHaveProperty('chartId');
  });

  it('keeps the duplicate-title rule of saveBarstockChart and writes nothing when refused', async () => {
    const s = new InMemoryChartStore();
    await s.uploadPdf('Blue Moon', new Blob(['%PDF']));
    await expect(s.saveScoreWithSource(input())).resolves.toMatchObject({ sourceKept: true }); // beside a PDF: accepted
    await expect(s.saveScoreWithSource(input(' blue moon ', { source: source('c'.repeat(64)) }))).rejects.toBeInstanceOf(DuplicateTitleError);
    expect(await s.listCharts()).toHaveLength(2);
    expect(await s.listSources()).toHaveLength(1);
  });

  it('checks the title against `listed` when given', async () => {
    const s = new InMemoryChartStore();
    const listed = [{ id: 'x', title: 'Blue Moon', format: 'barstock' as const, createdAt: 't', updatedAt: 't' }];
    await expect(s.saveScoreWithSource(input(), { listed })).rejects.toBeInstanceOf(DuplicateTitleError);
  });

  it('deleteChart of the score deletes its source; another score keeps its own', async () => {
    const s = new InMemoryChartStore();
    const { chart } = await s.saveScoreWithSource(input());
    const { chart: other } = await s.saveScoreWithSource(input('Solar', { source: source('d'.repeat(64)) }));
    await s.deleteChart(chart.id);
    expect((await s.listSources()).map((x) => x.sourceOf)).toEqual([other.id]);
  });

});

describe('liveSources', () => {
  it('keeps only the sources whose chart is listed', () => {
    const src = (id: string, sourceOf: string) => ({ id, fileName: `${id}.xml`, sourceOf, sha256: 'e'.repeat(64), createdAt: 't' });
    const charts = [{ id: 'c1', title: 'A', format: 'barstock' as const, createdAt: 't', updatedAt: 't' }];
    expect(liveSources([src('s1', 'c1'), src('s2', 'gone')], charts).map((s) => s.id)).toEqual(['s1']);
  });
});

describe('InMemoryChartStore, a PDF with many songs (collection)', () => {
  const pdf = () => new Blob(['%PDF-many'], { type: 'application/pdf' });
  const twoSongs = (over: Partial<CollectionSaveInput> = {}): CollectionSaveInput => ({
    title: 'Real Book', file: pdf(), sha256: 'h-many', pages: 12, writtenFor: 'Bb', publisherSlug: 'nico',
    entries: [{ title: 'All of Me', first: 2, last: 3, key: 'c' }, { title: 'Wave', first: 7, last: 12 }],
    ...over,
  });

  it('saves the entries with ids, written for and minted chart ids, and lists one collection', async () => {
    const s = new InMemoryChartStore();
    await s.saveCollection(twoSongs());
    const listed = await s.listCollections();
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ title: 'Real Book', sha256: 'h-many', pages: 12, nextEntry: 3 });
    expect(listed[0].entries).toEqual([
      { id: 'e1', title: 'All of Me', first: 2, last: 3, key: 'c', writtenFor: 'Bb', chartId: 'nico/all-of-me' },
      { id: 'e2', title: 'Wave', first: 7, last: 12, writtenFor: 'Bb', chartId: 'nico/wave' },
    ]);
  });

  it('two entries of one title get two chart ids', async () => {
    const s = new InMemoryChartStore();
    const c = await s.saveCollection(twoSongs({ entries: [{ title: 'Wave', first: 1, last: 1 }, { title: 'Wave', first: 2, last: 2 }] }));
    const [a, b] = c.entries.map((e) => e.chartId!);
    expect(a).not.toBe(b);
    expect(a.startsWith('nico/wave')).toBe(true);
    expect(b.startsWith('nico/wave')).toBe(true);
  });

  it('does not reuse a chart id the shelf, a chart or another collection\'s entry holds', async () => {
    const s = new InMemoryChartStore();
    await s.uploadPdf('Wave', pdf(), { publisherSlug: 'nico' });                                   // nico/wave
    await s.saveCollection(twoSongs({ sha256: 'h-other', entries: [{ title: 'Wave', first: 1, last: 1 }] })); // nico/wave-2
    const c = await s.saveCollection(twoSongs({
      takenChartIds: new Set(['nico/wave-3', 'nico/all-of-me']),
      entries: [{ title: 'Wave', first: 1, last: 1 }, { title: 'All of Me', first: 2, last: 2 }],
    }));
    expect(c.entries.map((e) => e.chartId)).toEqual(['nico/wave-4', 'nico/all-of-me-2']);
  });

  it('an upload or an imported score never mints a chart id an entry holds, with no shelf ids passed', async () => {
    const s = new InMemoryChartStore();
    await s.saveCollection(twoSongs()); // nico/all-of-me, nico/wave
    expect((await s.uploadPdf('Wave', pdf(), { publisherSlug: 'nico' })).chartId).toBe('nico/wave-2');
    const { chart } = await s.saveScoreWithSource({
      title: 'All of Me', barstock: 'Title: All of Me', publisherSlug: 'nico',
      source: { fileName: 'a.musicxml', bytes: new Uint8Array([1]), sha256: 'x' },
    });
    expect(chart.chartId).toBe('nico/all-of-me-2');
  });

  it('no publisher slug: no chart ids', async () => {
    const s = new InMemoryChartStore();
    const c = await s.saveCollection(twoSongs({ publisherSlug: undefined }));
    expect(c.entries.every((e) => !('chartId' in e))).toBe(true);
  });

  it('a collection is not a chart', async () => {
    const s = new InMemoryChartStore();
    await s.saveCollection(twoSongs());
    expect(await s.listCharts()).toEqual([]);
  });

  it('the same bytes again are refused with DuplicateCollectionError and nothing is written', async () => {
    const s = new InMemoryChartStore();
    await s.saveCollection(twoSongs());
    const err = await s.saveCollection(twoSongs({ title: 'Again' })).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DuplicateCollectionError);
    expect((err as Error).name).toBe('DuplicateCollectionError');
    expect((await s.listCollections()).map((c) => c.title)).toEqual(['Real Book']);
  });

  it('updateCollectionEntry refuses a title that makes the entry the same song as another on its pages', async () => {
    const s = new InMemoryChartStore();
    const c = await s.saveCollection(twoSongs({ entries: [{ title: 'Wave', first: 5, last: 5 }, { title: 'Blue Bossa', first: 5, last: 5 }, { title: 'Solar', first: 6, last: 6 }] }));
    const err = await s.updateCollectionEntry(c.id, 'e2', { title: ' wave! ' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DuplicateEntryError);
    expect((err as DuplicateEntryError).name).toBe('DuplicateEntryError');
    expect((err as DuplicateEntryError).title).toBe('Wave');
    expect((await s.listCollections())[0].entries[1].title).toBe('Blue Bossa');
    // Other pages, or its own title again: allowed.
    await expect(s.updateCollectionEntry(c.id, 'e3', { title: 'Wave' })).resolves.toBeDefined();
    await expect(s.updateCollectionEntry(c.id, 'e1', { title: 'WAVE' })).resolves.toBeDefined();
  });

  it('updateCollectionEntry replaces that entry\'s details and keeps its pages, chart id and the other entry', async () => {
    const s = new InMemoryChartStore();
    const c = await s.saveCollection(twoSongs());
    const u = await s.updateCollectionEntry(c.id, 'e2', { title: 'Wave (Jobim)', key: 'd', composer: 'Jobim' });
    expect(u.entries[1]).toEqual({ id: 'e2', title: 'Wave (Jobim)', first: 7, last: 12, chartId: 'nico/wave', key: 'd', composer: 'Jobim' });
    expect(u.entries[0]).toEqual(c.entries[0]);
    expect((await s.listCollections())[0].entries).toEqual(u.entries);
    await expect(s.updateCollectionEntry(c.id, 'e9', { title: 'X' })).rejects.toThrow('not found');
  });

  it('removeCollectionEntry leaves the rest; removing the last returns null and the collection is gone', async () => {
    const s = new InMemoryChartStore();
    const c = await s.saveCollection(twoSongs());
    const left = await s.removeCollectionEntry(c.id, 'e1');
    expect(left!.entries.map((e) => e.id)).toEqual(['e2']);
    expect(left!.nextEntry).toBe(3);
    expect(await s.removeCollectionEntry(c.id, 'e2')).toBeNull();
    expect(await s.listCollections()).toEqual([]);
  });

  it('getPdfBlob reads the PDF; deleteCollection removes it', async () => {
    const s = new InMemoryChartStore();
    const file = pdf();
    const c = await s.saveCollection(twoSongs({ file }));
    expect(await s.getPdfBlob(c.id)).toBe(file);
    await s.deleteCollection(c.id);
    expect(await s.listCollections()).toEqual([]);
    await expect(s.getPdfBlob(c.id)).rejects.toThrow('not found');
  });
});

describe('InMemoryChartStore, rewriting the songs of a PDF and splitting a one-chart PDF', () => {
  const pdf = () => new Blob(['%PDF-many'], { type: 'application/pdf' });
  const saved = async () => {
    const s = new InMemoryChartStore();
    const c = await s.saveCollection({
      title: 'Real Book', file: pdf(), sha256: 'h-many', pages: 12, writtenFor: 'Bb', publisherSlug: 'nico',
      entries: [{ title: 'All of Me', first: 2, last: 3, key: 'c' }, { title: 'Wave', first: 7, last: 12 }],
    });
    return { s, c };
  };
  const edit = [
    { entryId: 'e1', title: 'All of Me', first: 2, last: 4 },
    { title: 'Corcovado', first: 5, last: 6 },
    { entryId: 'e2', title: 'Wave (Jobim)', first: 7, last: 12 },
  ];

  it('replaceCollectionEntries orders by first page, keeps what an entry already has and adds a new song', async () => {
    const { s, c } = await saved();
    const r = await s.replaceCollectionEntries(c.id, edit, { publisherSlug: 'nico' });
    expect(r.entries.map((e) => e.id)).toEqual(['e1', 'e3', 'e2']);
    expect(r.entries[0]).toEqual({ id: 'e1', title: 'All of Me', first: 2, last: 4, chartId: 'nico/all-of-me', key: 'c', writtenFor: 'Bb' });
    expect(r.entries[1]).toEqual({ id: 'e3', title: 'Corcovado', first: 5, last: 6, chartId: 'nico/corcovado', writtenFor: 'Bb' });
    expect(r.entries[2]).toMatchObject({ id: 'e2', title: 'Wave (Jobim)', chartId: 'nico/wave' });
    expect(r.nextEntry).toBe(4);
    expect((await s.listCollections())[0].entries).toEqual(r.entries);
  });

  it('an entry left out is removed and its id is never handed out again', async () => {
    const { s, c } = await saved();
    const first = await s.replaceCollectionEntries(c.id, edit, { publisherSlug: 'nico' });
    const kept = first.entries.filter((e) => e.id !== 'e2').map((e) => ({ entryId: e.id, title: e.title, first: e.first, last: e.last }));
    const r = await s.replaceCollectionEntries(c.id, kept, { publisherSlug: 'nico' });
    expect(r.entries.map((e) => e.id)).toEqual(['e1', 'e3']);
    const r2 = await s.replaceCollectionEntries(c.id, [
      ...r.entries.map((e) => ({ entryId: e.id, title: e.title, first: e.first, last: e.last })),
      { title: 'Blue Bossa', first: 8, last: 9 },
    ], { publisherSlug: 'nico' });
    expect(r2.entries.map((e) => e.id)).toEqual(['e1', 'e3', 'e4']);
  });

  it('refuses an unknown entry, an empty list and the same song twice, and writes nothing', async () => {
    const { s, c } = await saved();
    const before = await s.listCollections();
    await expect(s.replaceCollectionEntries(c.id, [{ entryId: 'e9', title: 'X', first: 1, last: 1 }])).rejects.toThrow('not found');
    await expect(s.replaceCollectionEntries(c.id, [])).rejects.toThrow('no songs');
    await expect(s.replaceCollectionEntries(c.id, [
      { title: 'Wave', first: 5, last: 6 }, { title: ' wave! ', first: 5, last: 6 },
    ])).rejects.toBeInstanceOf(DuplicateEntryError);
    expect(await s.listCollections()).toEqual(before);
  });

  it('no publisher slug: a new song has no chart id', async () => {
    const { s, c } = await saved();
    const r = await s.replaceCollectionEntries(c.id, edit);
    expect(r.entries.find((e) => e.id === 'e3')).toEqual({ id: 'e3', title: 'Corcovado', first: 5, last: 6, writtenFor: 'Bb' });
  });

  it('a new song never takes a chart id the shelf or another entry holds', async () => {
    const { s, c } = await saved();
    const r = await s.replaceCollectionEntries(c.id, [edit[0], { title: 'Wave', first: 5, last: 6 }, edit[2]], {
      publisherSlug: 'nico', takenChartIds: new Set(['nico/wave-2']),
    });
    expect(r.entries.find((e) => e.id === 'e3')!.chartId).toBe('nico/wave-3');
  });

  const gigPdf = async () => {
    const s = new InMemoryChartStore();
    const chart = await s.uploadPdf('Gig Book', pdf(), { sha256: 'h', writtenFor: 'Eb', composer: 'Various', publisherSlug: 'nico' });
    return { s, chart };
  };
  const songs = [{ title: 'Wave', first: 2, last: 3 }, { title: 'Corcovado', first: 4, last: 6 }];

  it('splitPdfIntoCollection turns the chart into a collection under its own id', async () => {
    const { s, chart } = await gigPdf();
    expect(chart.chartId).toBe('nico/gig-book');
    const r = await s.splitPdfIntoCollection(chart.id, songs, { publisherSlug: 'nico', pages: 6 });
    expect(await s.listCharts()).toEqual([]);
    const listed = await s.listCollections();
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: chart.id, title: 'Gig Book', sha256: 'h', pages: 6, nextEntry: 3 });
    expect(r.entries).toEqual([
      { id: 'e1', title: 'Wave', first: 2, last: 3, chartId: 'nico/wave', writtenFor: 'Eb' },
      { id: 'e2', title: 'Corcovado', first: 4, last: 6, chartId: 'nico/corcovado', writtenFor: 'Eb' },
    ]);
    expect(listed[0]).not.toHaveProperty('composer');
    expect(listed[0]).not.toHaveProperty('defaultKey');
    expect(await (await s.getPdfBlob(chart.id)).text()).toBe('%PDF-many');
  });

  it('splitPdfIntoCollection refuses a chart that is not a PDF and a song that names an entry', async () => {
    const { s, chart } = await gigPdf();
    const score = await s.saveBarstockChart('Solar', 'Title: Solar\n');
    await expect(s.splitPdfIntoCollection(score.id, songs)).rejects.toThrow('not a PDF');
    await expect(s.splitPdfIntoCollection('nope', songs)).rejects.toThrow('not found');
    await expect(s.splitPdfIntoCollection(chart.id, [{ entryId: 'e1', title: 'Wave', first: 1, last: 1 }])).rejects.toThrow('not found');
    expect(await s.listCollections()).toEqual([]);
    expect((await s.listCharts()).map((c) => c.id)).toContain(chart.id);
  });
});

describe('InMemoryChartStore, the same bytes are refused (DuplicateBytesError)', () => {
  const pdf = () => new Blob(['%PDF-bytes'], { type: 'application/pdf' });
  const manySongs = (over: Partial<CollectionSaveInput> = {}): CollectionSaveInput => ({
    title: 'Real Book', file: pdf(), sha256: 'h-same', pages: 12, writtenFor: 'Bb',
    entries: [{ title: 'All of Me', first: 1, last: 2 }, { title: 'Wave', first: 3, last: 4 }], ...over,
  });

  it('uploadPdf: the same bytes as a held chart are refused, naming it, and nothing is written', async () => {
    const s = new InMemoryChartStore();
    await s.uploadPdf('Wave', pdf(), { sha256: 'h-same' });
    const err = await s.uploadPdf('Solar', pdf(), { sha256: 'h-same' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DuplicateBytesError);
    expect((err as Error).name).toBe('DuplicateBytesError');
    expect((err as DuplicateBytesError).title).toBe('Wave');
    expect((await s.listCharts()).map((c) => c.title)).toEqual(['Wave']);
  });

  it('uploadPdf: the same bytes as a held PDF with many songs are refused and nothing is written', async () => {
    const s = new InMemoryChartStore();
    await s.saveCollection(manySongs());
    const err = await s.uploadPdf('Solar', pdf(), { sha256: 'h-same' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DuplicateBytesError);
    expect((err as DuplicateBytesError).title).toBe('Real Book');
    expect(await s.listCharts()).toEqual([]);
  });

  it('saveCollection: the same bytes as a held chart are refused and nothing is written', async () => {
    const s = new InMemoryChartStore();
    await s.uploadPdf('Wave', pdf(), { sha256: 'h-same' });
    const err = await s.saveCollection(manySongs()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DuplicateBytesError);
    expect((err as DuplicateBytesError).title).toBe('Wave');
    expect(await s.listCollections()).toEqual([]);
  });

  it('saveCollection: the same bytes as a held PDF with many songs still throw DuplicateCollectionError', async () => {
    const s = new InMemoryChartStore();
    await s.saveCollection(manySongs());
    await expect(s.saveCollection(manySongs({ title: 'Again' }))).rejects.toBeInstanceOf(DuplicateCollectionError);
    expect((await s.listCollections()).map((c) => c.title)).toEqual(['Real Book']);
  });

  it('no hash on either side never refuses', async () => {
    const s = new InMemoryChartStore();
    await s.uploadPdf('Wave', pdf());
    await expect(s.uploadPdf('Solar', pdf())).resolves.toMatchObject({ title: 'Solar' });
    await expect(s.saveCollection(manySongs({ sha256: undefined }))).resolves.toMatchObject({ title: 'Real Book' });
    await expect(s.uploadPdf('Blue Bossa', pdf())).resolves.toMatchObject({ title: 'Blue Bossa' });
  });

  it('uploadPdf with opts.listed checks only that list: not the store\'s own charts or collections', async () => {
    const s = new InMemoryChartStore();
    await s.saveCollection(manySongs());
    await s.uploadPdf('Wave', pdf(), { sha256: 'h-wave' });
    await expect(s.uploadPdf('Solar', pdf(), { sha256: 'h-same' }, { listed: [] })).resolves.toMatchObject({ title: 'Solar' });
    const listed = [{ id: 'x', title: 'Held', format: 'pdf-upload' as const, sha256: 'h-wave', createdAt: 't', updatedAt: 't' }];
    await expect(s.uploadPdf('Other', pdf(), { sha256: 'h-wave' }, { listed })).rejects.toMatchObject({ name: 'DuplicateBytesError', title: 'Held' });
  });
});

describe('findPdfBySha', () => {
  const chart = (title: string, sha256?: string, format: 'pdf-upload' | 'barstock' = 'pdf-upload') => ({ title, format, sha256 });
  it('finds a held chart or a PDF with many songs by hash', () => {
    expect(findPdfBySha([chart('Wave', 'h1')], [{ title: 'Real Book', sha256: 'h2' }], 'h1')).toMatchObject({ title: 'Wave' });
    expect(findPdfBySha([chart('Wave', 'h1')], [{ title: 'Real Book', sha256: 'h2' }], 'h2')).toMatchObject({ title: 'Real Book' });
  });
  it('finds nothing without a hash, on either side or at all', () => {
    expect(findPdfBySha([chart('Wave')], [{ title: 'Real Book' }], undefined)).toBeUndefined();
    expect(findPdfBySha([chart('Wave')], [{ title: 'Real Book' }], '')).toBeUndefined();
    expect(findPdfBySha([chart('Wave', 'h1')], [], 'h9')).toBeUndefined();
  });
  it('a chart that is not an uploaded PDF never counts', () => {
    expect(findPdfBySha([chart('Blue', 'h1', 'barstock')], [], 'h1')).toBeUndefined();
  });
});
