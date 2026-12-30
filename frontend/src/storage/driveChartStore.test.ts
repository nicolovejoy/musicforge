import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createDriveChartStore } from './driveChartStore';
import { DuplicateBytesError, DuplicateCollectionError, DuplicateEntryError, DuplicateTitleError, type CollectionSaveInput } from './chartStore';
import { collectionAppProperties, contentsAppProperties, contentsFileName, pdfUploadAppProperties, splitAppProperties } from './driveFileLogic';
import { parseContents, serializeContents } from './collectionLogic';
import { TOMBSTONE_TTL_MS } from './driveTombstoneLogic';
import type { DriveClient } from './driveClient';
import { DriveError, type DriveFileMeta } from './driveTypes';

/** The fake stores parents so a `'<id>' in parents` clause means something — #556
 *  turns on reading across two roots, and a parent-blind fake would pass either way. */
type FakeFile = DriveFileMeta & { parents?: string[] };

type FakeClient = DriveClient & { files: FakeFile[]; texts: Map<string, string>; settleIndex: () => void };

/** Mirrors the `'<id>' in parents` clauses driveFileLogic emits (one, or several OR'd). */
function parentsInQuery(query: string): string[] {
  return [...query.matchAll(/'([^']+)' in parents/g)].map((m) => m[1]);
}

/** Drive merges an appProperties patch and deletes a key set to null. */
function mergeProps(current: Record<string, string> | undefined, patch: Record<string, string | null>): Record<string, string> {
  const out: Record<string, string> = { ...current };
  for (const [k, v] of Object.entries(patch)) { if (v === null) delete out[k]; else out[k] = v; }
  return out;
}

function fakeClient(files: FakeFile[] = []): FakeClient {
  const texts = new Map<string, string>();
  let n = 0;
  let folders = 0;
  const client = {
    files,
    texts,
    list: vi.fn(async (query: string) => {
      if (query.includes("key='mfRoot'")) return files.filter((f) => f.appProperties?.mfRoot === '1');
      // Every `appProperties has { key=… and value=… }` clause must match (kind, and a source's chart).
      const wanted = [...query.matchAll(/appProperties has \{ key='(\w+)' and value='([^']*)' \}/g)].map((m) => [m[1], m[2]]);
      const parents = parentsInQuery(query);
      return files.filter((f) => wanted.every(([k, v]) => f.appProperties?.[k] === v) && (f.parents ?? []).some((p) => parents.includes(p)));
    }),
    createFolder: vi.fn(async (name: string, appProperties: Record<string, string>) => {
      const f = { id: `folder-${++folders}`, name, appProperties, createdTime: '2026-09-18T00:00:00Z' }; files.push(f); return f;
    }),
    createFile: vi.fn(async (meta: { name: string; parents: string[]; appProperties: Record<string, string> }, content: string | Blob) => {
      const f = { id: `f-${++n}`, name: meta.name, appProperties: meta.appProperties, parents: meta.parents, modifiedTime: 't', createdTime: 't' };
      files.push(f); if (typeof content === 'string') texts.set(f.id, content); return f;
    }),
    updateContent: vi.fn(async (id: string, content: string | Blob) => { if (typeof content === 'string') texts.set(id, content); return files.find((f) => f.id === id)!; }),
    updateMeta: vi.fn(async (id: string, meta: { name?: string; appProperties?: Record<string, string | null> }) => {
      const f = files.find((x) => x.id === id)!; if (meta.name) f.name = meta.name; if (meta.appProperties) f.appProperties = mergeProps(f.appProperties, meta.appProperties); return f;
    }),
    updateFile: vi.fn(async (id: string, meta: { name?: string; appProperties?: Record<string, string | null> }, content: string | Blob) => {
      const f = files.find((x) => x.id === id)!;
      if (meta.name) f.name = meta.name;
      if (meta.appProperties) f.appProperties = mergeProps(f.appProperties, meta.appProperties);
      if (typeof content === 'string') texts.set(id, content);
      return f;
    }),
    getText: vi.fn(async (id: string) => texts.get(id) ?? ''),
    // As files.get answers: a trashed file is still there and says so; a file that is gone is a 404.
    getMeta: vi.fn(async (id: string) => {
      const f = files.find((x) => x.id === id);
      if (!f) throw new DriveError('not_found', 'File not found', 404);
      return { ...f, trashed: trashed.has(id) };
    }),
    getBlob: vi.fn(async () => new Blob(['%PDF'])),
    // Models real Drive: a trashed file keeps showing up in `trashed = false`
    // listings until the search index catches up (seconds to minutes). The
    // test calls `settleIndex()` to simulate the index finally dropping it.
    trash: vi.fn(async (id: string) => { trashed.add(id); }),
    settleIndex: () => { for (const id of trashed) { const i = files.findIndex((f) => f.id === id); if (i >= 0) files.splice(i, 1); } trashed.clear(); },
  };
  const trashed = new Set<string>();
  return client as unknown as FakeClient;
}

function fakeStorage(): Storage {
  const bag: Record<string, string> = {};
  return {
    getItem: (k: string) => bag[k] ?? null,
    setItem: (k: string, v: string) => { bag[k] = v; },
    removeItem: (k: string) => { delete bag[k]; },
    clear: () => { for (const k of Object.keys(bag)) delete bag[k]; },
    key: () => null,
    length: 0,
  };
}

/** Every store in this file skips the #556 empty-lookup wait; the retry itself is
 *  asserted below by counting root lookups, not by burning wall-clock time. */
function makeStore(client: DriveClient, opts: Parameters<typeof createDriveChartStore>[1] = {}) {
  return createDriveChartStore(client, { sleep: async () => {}, ...opts });
}

describe('createDriveChartStore', () => {
  let client: ReturnType<typeof fakeClient>;
  beforeEach(() => { client = fakeClient(); });

  it('creates the MusicForge folder once and reuses it', async () => {
    const store = makeStore(client);
    await store.listCharts();
    await store.listCharts();
    expect(client.createFolder).toHaveBeenCalledTimes(1);
    expect(client.createFolder).toHaveBeenCalledWith('MusicForge', { mfRoot: '1' });
  });

  it('a chart read hands its signal to the Drive client (#1035)', async () => {
    const store = makeStore(client);
    const controller = new AbortController();

    await store.getChartText('f-1', { signal: controller.signal });
    await store.getPdfBlob('f-2', { signal: controller.signal });

    expect(client.getText).toHaveBeenCalledWith('f-1', { signal: controller.signal });
    expect(client.getBlob).toHaveBeenCalledWith('f-2', { signal: controller.signal });
  });

  it('picks the oldest folder deterministically when duplicates exist', async () => {
    client.files.push(
      { id: 'folder-new', name: 'MusicForge', appProperties: { mfRoot: '1' }, createdTime: '2026-09-10T00:00:00Z' } as DriveFileMeta,
      { id: 'folder-old', name: 'MusicForge', appProperties: { mfRoot: '1' }, createdTime: '2026-01-01T00:00:00Z' } as DriveFileMeta,
    );
    const store = makeStore(client);
    await store.saveBarstockChart('All of Me', 'Title: All of Me\n');
    expect(client.createFile).toHaveBeenCalledWith(
      expect.objectContaining({ parents: ['folder-old'] }),
      expect.anything(), expect.anything(),
    );
  });

  // #556: a session whose first root lookup came back empty created a second
  // MusicForge folder, then spent its whole life in it — the account's charts
  // read as gone and everything saved was stranded where no other session looks.
  describe('root folder convergence (#556)', () => {
    const root = (id: string, createdTime: string): FakeFile => ({
      id, name: 'MusicForge', appProperties: { mfRoot: '1' }, createdTime,
    });

    it('retries an empty lookup once before creating a folder, and adopts what the retry finds', async () => {
      let lookups = 0;
      const lagging = fakeClient();
      const realList = lagging.list;
      lagging.list = vi.fn(async (query: string, fields?: string) => {
        // The index is one beat behind: the first root lookup sees nothing.
        if (query.includes("key='mfRoot'") && ++lookups === 1) return [];
        return realList(query, fields);
      }) as typeof lagging.list;
      lagging.files.push(root('folder-old', '2026-01-01T00:00:00Z'));

      const store = makeStore(lagging);
      await store.saveBarstockChart('All of Me', 'Title: All of Me\n');

      expect(lagging.createFolder).not.toHaveBeenCalled();
      expect(lagging.createFile).toHaveBeenCalledWith(
        expect.objectContaining({ parents: ['folder-old'] }), expect.anything(), expect.anything(),
      );
    });

    it('still creates a folder when both lookups come back empty', async () => {
      const store = makeStore(client);
      await store.listCharts();
      expect(client.createFolder).toHaveBeenCalledTimes(1);
    });

    it('adopts the oldest root when a racing session created one while we were creating ours', async () => {
      // Both lookups empty, so we create. By the time we look again the racing
      // session's older folder is visible: we must converge on it now, not at
      // the next reload.
      let lookups = 0;
      const racing = fakeClient();
      const realList = racing.list;
      racing.list = vi.fn(async (query: string, fields?: string) => {
        if (query.includes("key='mfRoot'") && ++lookups === 3) {
          racing.files.push(root('folder-theirs', '2026-01-01T00:00:00Z'));
        }
        return realList(query, fields);
      }) as typeof racing.list;

      const store = makeStore(racing);
      await store.saveBarstockChart('All of Me', 'Title: All of Me\n');

      expect(racing.createFolder).toHaveBeenCalledTimes(1);
      expect(racing.createFile).toHaveBeenCalledWith(
        expect.objectContaining({ parents: ['folder-theirs'] }), expect.anything(), expect.anything(),
      );
    });

    it('lists charts and drafts across every root, and still writes to the oldest', async () => {
      client.files.push(root('folder-old', '2026-01-01T00:00:00Z'), root('folder-stray', '2026-09-10T00:00:00Z'));
      client.files.push(
        { id: 'in-old', name: 'Old.pdf', parents: ['folder-old'], appProperties: { mfKind: 'chart', mfTitle: 'Old One', mfFormat: 'pdf-upload' }, modifiedTime: 't', createdTime: 't' },
        { id: 'in-stray', name: 'Stray.pdf', parents: ['folder-stray'], appProperties: { mfKind: 'chart', mfTitle: 'Stray One', mfFormat: 'pdf-upload' }, modifiedTime: 't', createdTime: 't' },
        { id: 'draft-stray', name: 'Stray.draft.chart', parents: ['folder-stray'], appProperties: { mfKind: 'draft', mfTitle: 'Stray Draft', mfCatalogStatus: 'draft' }, modifiedTime: 't', createdTime: 't' },
      );

      const store = makeStore(client);
      const charts = await store.listCharts();
      expect(charts.map((c) => c.title).sort()).toEqual(['Old One', 'Stray One']);
      expect((await store.listDrafts()).map((d) => d.title)).toEqual(['Stray Draft']);

      await store.saveBarstockChart('New Tune', 'Title: New Tune\n');
      expect(client.createFile).toHaveBeenCalledWith(
        expect.objectContaining({ parents: ['folder-old'] }), expect.anything(), expect.anything(),
      );
    });

    it('resolves the root once even when two calls race', async () => {
      const store = makeStore(client);
      await Promise.all([store.listCharts(), store.listDrafts()]);
      expect(client.createFolder).toHaveBeenCalledTimes(1);
    });
  });

  it('saves a barstock chart as <title>.chart with app properties and lists it with content', async () => {
    const store = makeStore(client);
    const saved = await store.saveBarstockChart('All of Me', 'Title: All of Me\n');
    expect(saved).toMatchObject({ title: 'All of Me', format: 'barstock', content: 'Title: All of Me\n' });
    expect(client.createFile).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'All of Me.chart', parents: ['folder-1'], appProperties: { mfKind: 'chart', mfFormat: 'barstock', mfTitle: 'All of Me' } }),
      'Title: All of Me\n', 'text/plain; charset=UTF-8',
    );
    const charts = await store.listCharts();
    expect(charts).toHaveLength(1);
    expect(charts[0].content).toBe('Title: All of Me\n');
  });

  it('refuses a duplicate title (case-insensitive) unless updating that same file', async () => {
    const store = makeStore(client);
    const first = await store.saveBarstockChart('Blue Bossa', 'x');
    await expect(store.saveBarstockChart('blue bossa', 'y')).rejects.toBeInstanceOf(DuplicateTitleError);
    await expect(store.saveBarstockChart('Blue Bossa', 'z', first.id)).resolves.toMatchObject({ id: first.id });
    expect(client.updateFile).toHaveBeenCalledWith(
      first.id, { name: 'Blue Bossa.chart', appProperties: { mfKind: 'chart', mfFormat: 'barstock', mfTitle: 'Blue Bossa', mfSha256: null } }, 'z', 'text/plain; charset=UTF-8',
    );
  });

  it('editing an imported chart drops its sha256 and keeps its chartId', async () => {
    const store = makeStore(client);
    const imported = await store.saveImportedChart({
      title: 'Blue', format: 'barstock', bytes: new TextEncoder().encode('Title: Blue\n'), identity: { chartId: 'nico/blue', sha256: 'h1' },
    });
    expect(imported).toMatchObject({ chartId: 'nico/blue', sha256: 'h1', content: 'Title: Blue\n' });
    const edited = await store.saveBarstockChart('Blue', 'Title: Blue\nedited', imported.id);
    expect(edited.chartId).toBe('nico/blue');
    expect(edited).not.toHaveProperty('sha256');
    const [listed] = await store.listCharts();
    expect(listed.chartId).toBe('nico/blue');
    expect(listed).not.toHaveProperty('sha256');
  });

  describe('readChartNow', () => {
    const importOne = async (store: ReturnType<typeof makeStore>) => store.saveImportedChart({
      title: 'My Blue', format: 'lilypond', bytes: new TextEncoder().encode('v1'), identity: { chartId: 'nico/blue', sha256: 'h1' },
    });

    it('reads the one file by id, with no list request, as a listing would show it', async () => {
      const store = makeStore(client);
      const imported = await importOne(store);
      vi.mocked(client.list).mockClear();
      expect(await store.readChartNow(imported.id)).toEqual({ chart: imported, trashed: false });
      expect(client.getMeta).toHaveBeenCalledWith(imported.id);
      expect(client.list).not.toHaveBeenCalled();
    });

    it('shows a change made in Drive since the listing', async () => {
      const store = makeStore(client);
      const imported = await importOne(store);
      const file = client.files.find((f) => f.id === imported.id)!;
      file.modifiedTime = 'later';
      file.appProperties = { ...file.appProperties, mfSha256: 'h9', mfChartId: 'nico/other', mfTitle: 'Renamed' };
      expect((await store.readChartNow(imported.id))?.chart).toMatchObject({ updatedAt: 'later', sha256: 'h9', chartId: 'nico/other', title: 'Renamed' });
    });

    it('says a file in the trash is trashed, whoever put it there', async () => {
      const store = makeStore(client);
      const imported = await importOne(store);
      await client.trash(imported.id);
      expect(await store.readChartNow(imported.id)).toMatchObject({ trashed: true });
    });

    it('reads a file that does not say it is out of the trash as trashed', async () => {
      const store = makeStore(client);
      const imported = await importOne(store);
      const { appProperties, name, modifiedTime, createdTime } = client.files.find((f) => f.id === imported.id)!;
      vi.mocked(client.getMeta).mockResolvedValueOnce({ id: imported.id, name, appProperties, modifiedTime, createdTime });
      expect(await store.readChartNow(imported.id)).toMatchObject({ trashed: true });
    });

    it('is null for a file that is gone, and for a file that is no longer a chart', async () => {
      const store = makeStore(client);
      const imported = await importOne(store);
      expect(await store.readChartNow('missing')).toBeNull();
      client.files.find((f) => f.id === imported.id)!.appProperties = { mfKind: 'draft' };
      expect(await store.readChartNow(imported.id)).toBeNull();
    });

    it('any other failed read is thrown', async () => {
      const store = makeStore(client);
      vi.mocked(client.getMeta).mockRejectedValueOnce(new DriveError('network', 'offline'));
      await expect(store.readChartNow('x')).rejects.toMatchObject({ kind: 'network' });
    });
  });

  it('updateImportedChart overwrites the file in place with the new hash, keeping its title', async () => {
    const store = makeStore(client);
    const imported = await store.saveImportedChart({
      title: 'My Blue', format: 'barstock', bytes: new TextEncoder().encode('v1'), identity: { chartId: 'nico/blue', sha256: 'h1' },
    });
    const revised = await store.updateImportedChart(imported.id, { bytes: new TextEncoder().encode('v2'), identity: { chartId: 'nico/blue', sha256: 'h2' } });
    expect(client.updateFile).toHaveBeenCalledWith(
      imported.id,
      { name: 'My Blue.chart', appProperties: { mfKind: 'chart', mfFormat: 'barstock', mfTitle: 'My Blue', mfChartId: 'nico/blue', mfSha256: 'h2' } },
      expect.any(Blob), 'text/plain; charset=UTF-8',
    );
    expect(revised).toMatchObject({ id: imported.id, title: 'My Blue', chartId: 'nico/blue', sha256: 'h2', content: 'v2' });
    const [listed] = await store.listCharts();
    expect(listed).toMatchObject({ id: imported.id, sha256: 'h2' });
  });

  it('updateImportedChart keeping the title passes with two PDFs of that title held; a retitle to a held title still fails', async () => {
    const store = makeStore(client);
    const waveC = await store.uploadPdf('Wave', new Blob(['%PDF']), { writtenFor: 'C' });
    await store.uploadPdf('Wave', new Blob(['%PDF']), { writtenFor: 'Bb' });
    await store.saveBarstockChart('Blue', 'x');
    await expect(store.updateImportedChart(waveC.id, { bytes: new TextEncoder().encode('%PDF-2'), identity: { sha256: 'h2' } }))
      .resolves.toMatchObject({ id: waveC.id, title: 'Wave', sha256: 'h2' });
    await expect(store.updateImportedChart(waveC.id, { bytes: new TextEncoder().encode('%PDF-3'), identity: {}, title: 'blue' }))
      .rejects.toBeInstanceOf(DuplicateTitleError);
  });

  describe('a caller that holds the listing (bundle import)', () => {
    const chartLists = () => vi.mocked(client.list).mock.calls.filter(([q]) => /value='chart'/.test(q)).length;

    it('saveImportedChart with `listed` checks titles against it and makes no list request', async () => {
      const store = makeStore(client);
      const listed = await store.listCharts();
      const before = vi.mocked(client.list).mock.calls.length;
      await store.saveImportedChart({ title: 'Blue', format: 'barstock', bytes: new TextEncoder().encode('v1'), identity: { chartId: 'nico/blue' } }, { listed });
      expect(vi.mocked(client.list).mock.calls.length).toBe(before);
      const held = await store.listCharts();
      const lists = chartLists();
      await expect(store.saveImportedChart({ title: ' BLUE', format: 'barstock', bytes: new Uint8Array(), identity: {} }, { listed: held }))
        .rejects.toBeInstanceOf(DuplicateTitleError);
      expect(chartLists()).toBe(lists);
    });

    it('updateImportedChart with `listed` finds the chart there and makes no list request', async () => {
      const store = makeStore(client);
      const imported = await store.saveImportedChart({ title: 'Blue', format: 'barstock', bytes: new TextEncoder().encode('v1'), identity: { chartId: 'nico/blue', sha256: 'h1' } });
      const listed = await store.listCharts();
      const before = vi.mocked(client.list).mock.calls.length;
      const revised = await store.updateImportedChart(imported.id, { bytes: new TextEncoder().encode('v2'), identity: { chartId: 'nico/blue', sha256: 'h2' } }, { listed });
      expect(vi.mocked(client.list).mock.calls.length).toBe(before);
      expect(revised).toMatchObject({ id: imported.id, title: 'Blue', sha256: 'h2', content: 'v2' });
      await expect(store.updateImportedChart(imported.id, { bytes: new Uint8Array(), identity: {} }, { listed: [] })).rejects.toThrow('not found');
      expect(vi.mocked(client.list).mock.calls.length).toBe(before);
    });

    it('without `listed`, saveImportedChart still lists the folder first', async () => {
      const store = makeStore(client);
      await store.listCharts();
      const lists = chartLists();
      await store.saveImportedChart({ title: 'Blue', format: 'barstock', bytes: new Uint8Array(), identity: {} });
      expect(chartLists()).toBe(lists + 1);
    });

    it('a reserved id goes into the create metadata; none leaves the metadata as it was', async () => {
      const store = makeStore(client);
      const generateIds = vi.fn(async (n: number) => Array.from({ length: n }, (_, i) => `pre-${i}`));
      (client as unknown as { generateIds: typeof generateIds }).generateIds = generateIds;
      expect(await store.reserveIds(2)).toEqual(['pre-0', 'pre-1']);
      expect(generateIds).toHaveBeenCalledWith(2);
      await store.saveImportedChart({ title: 'A', format: 'barstock', bytes: new Uint8Array(), identity: {}, id: 'pre-0' });
      await store.saveImportedChart({ title: 'B', format: 'barstock', bytes: new Uint8Array(), identity: {} });
      const [withId, withoutId] = vi.mocked(client.createFile).mock.calls.map(([meta]) => meta);
      expect(withId).toMatchObject({ id: 'pre-0', name: 'A.chart' });
      expect(Object.keys(withoutId)).toEqual(['name', 'parents', 'appProperties']);
    });
  });

  it('setChartIdentity writes mfChartId and mfSha256 through updateMeta, leaving the bytes alone', async () => {
    const store = makeStore(client);
    const c = await store.saveBarstockChart('Blue', 'Title: Blue');
    await store.setChartIdentity(c.id, { chartId: 'nico/blue', sha256: 'h1' });
    expect(client.updateMeta).toHaveBeenCalledWith(c.id, { appProperties: { mfChartId: 'nico/blue', mfSha256: 'h1' } });
    expect(client.updateFile).not.toHaveBeenCalled();
    const [listed] = await store.listCharts();
    expect(listed).toMatchObject({ id: c.id, title: 'Blue', chartId: 'nico/blue', sha256: 'h1' });
  });

  describe('a LilyPond chart\'s own key (#682)', () => {
    const ly = (key?: string) => new TextEncoder().encode(`\\version "2.24.0"\n${key ? `refrainKey = ${key}\n` : ''}melody = { c4 }\n`);

    it('import records the Core\'s refrainKey as mfDefaultKey and returns it', async () => {
      const store = makeStore(client);
      const saved = await store.saveImportedChart({ title: 'Body and Soul', format: 'lilypond', bytes: ly('df'), identity: { chartId: 'eric/body-and-soul' } });
      expect(client.createFile).toHaveBeenCalledWith(
        expect.objectContaining({ appProperties: expect.objectContaining({ mfDefaultKey: 'df' }) }), expect.any(Blob), 'text/plain; charset=UTF-8',
      );
      expect(saved.defaultKey).toBe('df');
      const [listed] = await store.listCharts();
      expect(listed.defaultKey).toBe('df');
    });

    it('a Core with no refrainKey records c', async () => {
      const store = makeStore(client);
      const saved = await store.saveImportedChart({ title: 'Plain', format: 'lilypond', bytes: ly(), identity: {} });
      expect(saved.defaultKey).toBe('c');
      expect(client.files.find((f) => f.id === saved.id)!.appProperties!.mfDefaultKey).toBe('c');
    });

    it('updateImportedChart rewrites the key from the new bytes', async () => {
      const store = makeStore(client);
      const saved = await store.saveImportedChart({ title: 'Body and Soul', format: 'lilypond', bytes: ly('df'), identity: { chartId: 'eric/body-and-soul', sha256: 'h1' } });
      const revised = await store.updateImportedChart(saved.id, { bytes: ly('ef'), identity: { chartId: 'eric/body-and-soul', sha256: 'h2' } });
      expect(revised.defaultKey).toBe('ef');
      const [listed] = await store.listCharts();
      expect(listed.defaultKey).toBe('ef');
    });

    it('other formats record no key', async () => {
      const store = makeStore(client);
      const saved = await store.saveImportedChart({ title: 'B', format: 'barstock', bytes: new TextEncoder().encode('Title: B\nrefrainKey = ef'), identity: {} });
      expect(saved).not.toHaveProperty('defaultKey');
      expect(client.files.find((f) => f.id === saved.id)!.appProperties).not.toHaveProperty('mfDefaultKey');
    });

    it('setChartIdentity can record the key alone (the viewer\'s backfill), metadata only', async () => {
      const store = makeStore(client);
      const saved = await store.saveImportedChart({ title: 'Old', format: 'lilypond', bytes: ly('g'), identity: { chartId: 'eric/old' } });
      delete client.files.find((f) => f.id === saved.id)!.appProperties!.mfDefaultKey; // imported before #682
      await store.setChartIdentity(saved.id, { defaultKey: 'g' });
      expect(client.updateMeta).toHaveBeenCalledWith(saved.id, { appProperties: { mfDefaultKey: 'g' } });
      const [listed] = await store.listCharts();
      expect(listed).toMatchObject({ chartId: 'eric/old', defaultKey: 'g' });
    });
  });

  it('updateImportedChart uploads a PDF with the PDF type and refuses an unknown id', async () => {
    const store = makeStore(client);
    const pdf = await store.saveImportedChart({
      title: 'Sheet', format: 'pdf-upload', bytes: new Uint8Array([37, 80, 68, 70]), identity: { chartId: 'nico/sheet', sha256: 'h1' },
    });
    await store.updateImportedChart(pdf.id, { bytes: new Uint8Array([37, 80]), identity: { chartId: 'nico/sheet', sha256: 'h2' } });
    expect(client.updateFile).toHaveBeenLastCalledWith(pdf.id, expect.objectContaining({ name: 'Sheet.pdf' }), expect.any(Blob), 'application/pdf');
    await expect(store.updateImportedChart('missing', { bytes: new Uint8Array(), identity: {} })).rejects.toThrow();
  });

  it('uploads a PDF as <title>.pdf and does not load content for it', async () => {
    const store = makeStore(client);
    const c = await store.uploadPdf('Lead Sheet', new Blob(['%PDF'], { type: 'application/pdf' }));
    expect(c.format).toBe('pdf-upload');
    expect(client.createFile).toHaveBeenCalledWith(expect.objectContaining({ name: 'Lead Sheet.pdf' }), expect.any(Blob), 'application/pdf');
    const charts = await store.listCharts();
    expect(charts[0].content).toBeUndefined();
    expect(client.getText).not.toHaveBeenCalled();
  });

  it('creates, lists (with content), updates and deletes drafts', async () => {
    const store = makeStore(client);
    const d = await store.createDraft('Title: New Tune\n');
    expect(d.title).toBe('New Tune');
    expect(client.createFile).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'New Tune.draft.chart', appProperties: { mfKind: 'draft', mfFormat: 'barstock', mfTitle: 'New Tune', mfCatalogStatus: 'draft' } }),
      'Title: New Tune\n', 'text/plain; charset=UTF-8',
    );
    await store.updateDraftContent(d.id, 'Title: Renamed\n');
    expect(client.updateFile).toHaveBeenCalledWith(
      d.id, { name: 'Renamed.draft.chart', appProperties: { mfTitle: 'Renamed' } }, 'Title: Renamed\n', 'text/plain; charset=UTF-8',
    );
    await store.setDraftCatalogStatus(d.id, 'saved', 'chart-1');
    expect(client.updateMeta).toHaveBeenCalledWith(d.id, { appProperties: { mfCatalogStatus: 'saved', mfChartId: 'chart-1' } });
    const drafts = await store.listDrafts();
    expect(drafts[0]).toMatchObject({ title: 'Renamed', content: 'Title: Renamed\n', catalogStatus: 'saved', savedChartFileId: 'chart-1' });
    await store.deleteDraft(d.id);
    expect(client.trash).toHaveBeenCalledWith(d.id);
    expect(await store.listDrafts()).toEqual([]);
  });

  describe('trash tombstones (Drive index lag)', () => {
    it('a deleted draft stays out of listDrafts while Drive still lists it, and costs no getText', async () => {
      const store = makeStore(client, { storage: fakeStorage() });
      const d = await store.createDraft('Title: Gone\n');
      await store.deleteDraft(d.id);
      vi.mocked(client.getText).mockClear();
      expect(await store.listDrafts()).toEqual([]);
      expect(client.getText).not.toHaveBeenCalled();
      client.settleIndex();
      expect(await store.listDrafts()).toEqual([]);
    });

    it('a deleted chart stays out of listCharts while Drive still lists it', async () => {
      const store = makeStore(client, { storage: fakeStorage() });
      const c = await store.saveBarstockChart('Gone', 'Title: Gone\n');
      await store.deleteChart(c.id);
      expect(await store.listCharts()).toEqual([]);
    });

    it('tombstones survive a new store instance on the same storage (reload inside the window)', async () => {
      const storage = fakeStorage();
      const first = makeStore(client, { storage });
      const d = await first.createDraft('Title: Gone\n');
      await first.deleteDraft(d.id);
      const second = makeStore(client, { storage });
      expect(await second.listDrafts()).toEqual([]);
    });

    it('a tombstone expires after the TTL (documents the ceiling)', async () => {
      let now = 1_000_000;
      const store = makeStore(client, { storage: fakeStorage(), now: () => now });
      const d = await store.createDraft('Title: Gone\n');
      await store.deleteDraft(d.id);
      now += TOMBSTONE_TTL_MS;
      expect((await store.listDrafts()).map((x) => x.id)).toEqual([d.id]);
    });
  });

  it('omits mfChartId from setDraftCatalogStatus when no chart id is given', async () => {
    const store = makeStore(client);
    const d = await store.createDraft('Title: New Tune\n');
    await store.setDraftCatalogStatus(d.id, 'draft');
    expect(client.updateMeta).toHaveBeenCalledWith(d.id, { appProperties: { mfCatalogStatus: 'draft' } });
  });

  describe('listCharts text cache (#476)', () => {
    it('fetches BarStock text once while modifiedTime is unchanged', async () => {
      const store = makeStore(client);
      await store.saveBarstockChart('Blue Bossa', 'Title: Blue Bossa\n', undefined);
      vi.mocked(client.getText).mockClear();
      const first = await store.listCharts();
      const second = await store.listCharts();
      expect(client.getText).toHaveBeenCalledTimes(0);
      expect(first[0].content).toBe('Title: Blue Bossa\n');
      expect(second[0].content).toBe('Title: Blue Bossa\n');
    });

    it('refetches when modifiedTime changes', async () => {
      const store = makeStore(client);
      const saved = await store.saveBarstockChart('Blue Bossa', 'Title: Blue Bossa\n', undefined);
      vi.mocked(client.getText).mockClear();
      const f = client.files.find((x) => x.id === saved.id)!;
      f.modifiedTime = 't2';
      client.texts.set(saved.id, 'Title: Blue Bossa\nKey: F\n');
      const charts = await store.listCharts();
      expect(client.getText).toHaveBeenCalledTimes(1);
      expect(charts[0].content).toBe('Title: Blue Bossa\nKey: F\n');
    });

    it('fetches text for a chart it has never seen', async () => {
      client.files.push({ id: 'ext-1', name: 'Ext.txt', parents: ['folder-1'], appProperties: { mfKind: 'chart', mfTitle: 'Ext', mfFormat: 'barstock' }, modifiedTime: 't', createdTime: 't' });
      client.texts.set('ext-1', 'Title: Ext\n');
      const store = makeStore(client);
      const charts = await store.listCharts();
      expect(client.getText).toHaveBeenCalledTimes(1);
      expect(charts.find((c) => c.id === 'ext-1')?.content).toBe('Title: Ext\n');
    });

    it('refetches every call when Drive omits modifiedTime (empty updatedAt must never cache-hit)', async () => {
      client.files.push({ id: 'no-mtime', name: 'NoTime.txt', parents: ['folder-1'], appProperties: { mfKind: 'chart', mfTitle: 'NoTime', mfFormat: 'barstock' }, modifiedTime: undefined, createdTime: 't' });
      client.texts.set('no-mtime', 'Title: NoTime\n');
      const store = makeStore(client);
      await store.listCharts();
      await store.listCharts();
      expect(client.getText).toHaveBeenCalledTimes(2);
    });
  });

  describe('an uploaded PDF\'s details', () => {
    const pdfBlob = () => new Blob(['%PDF'], { type: 'application/pdf' });
    const pdfFile = (id: string, title: string, extra: Record<string, string> = {}) => ({
      id, name: `${title}.pdf`, parents: ['folder-1'], modifiedTime: 't', createdTime: 't',
      appProperties: { mfKind: 'chart', mfFormat: 'pdf-upload', mfTitle: title, ...extra },
    });
    const withRoot = (...files: ReturnType<typeof pdfFile>[]) => {
      client.files.push({ id: 'folder-1', name: 'MusicForge', appProperties: { mfRoot: '1' }, createdTime: 't' }, ...files);
    };

    it('uploadPdf mints a chart id past the listed charts and the shelf\'s taken ids', async () => {
      withRoot(pdfFile('old', 'Wave (old)', { mfChartId: 'nico/wave' }));
      const store = makeStore(client);
      const saved = await store.uploadPdf('Wave', pdfBlob(), { publisherSlug: 'nico', takenChartIds: new Set(['nico/wave-2']) });
      expect(saved.chartId).toBe('nico/wave-3');
      expect(client.createFile).toHaveBeenCalledWith(
        expect.objectContaining({ appProperties: pdfUploadAppProperties('Wave', {}, 'nico/wave-3') }),
        expect.any(Blob), 'application/pdf',
      );
    });
    it('uploadPdf writes every detail and mints no id for a missing or invalid slug', async () => {
      const store = makeStore(client);
      const input = { composer: 'Jobim', key: 'd', writtenFor: 'C' as const, sha256: 'h1', pages: 2 };
      await store.uploadPdf('A', pdfBlob(), { ...input, publisherSlug: 'Bad Slug!' });
      const inputB = { ...input, sha256: 'h2' }; // other bytes: the same bytes twice are refused
      await store.uploadPdf('B', pdfBlob(), inputB);
      const props = vi.mocked(client.createFile).mock.calls.map(([m]) => m.appProperties);
      expect(props[0]).toEqual(pdfUploadAppProperties('A', input));
      expect(props[1]).toEqual(pdfUploadAppProperties('B', inputB));
      expect(props[0]).not.toHaveProperty('mfChartId');
      expect(props[0]).toMatchObject({ mfComposer: 'Jobim', mfDefaultKey: 'd', mfWrittenFor: 'C', mfPages: '2', mfSha256: 'h1' });
    });
    it('updatePdfDetails writes the title and the three detail tags, nothing else', async () => {
      withRoot(pdfFile('f1', 'Wave', { mfComposer: 'Jobim', mfSha256: 'h1', mfChartId: 'nico/wave', mfPages: '2' }));
      const store = makeStore(client);
      const updated = await store.updatePdfDetails('f1', { title: 'New', key: 'f', writtenFor: 'Bb' });
      expect(client.updateMeta).toHaveBeenCalledTimes(1);
      expect(client.updateMeta).toHaveBeenCalledWith('f1', {
        name: 'New.pdf', appProperties: { mfTitle: 'New', mfComposer: null, mfDefaultKey: 'f', mfWrittenFor: 'Bb' },
      });
      expect(updated).toMatchObject({ title: 'New', defaultKey: 'f', writtenFor: 'Bb', sha256: 'h1', chartId: 'nico/wave', pages: 2 });
      expect(updated).not.toHaveProperty('composer');
    });
    it('updatePdfDetails refuses another chart\'s title, allows a recase of its own', async () => {
      withRoot(pdfFile('f1', 'Wave'), pdfFile('f2', 'New'));
      const store = makeStore(client);
      await expect(store.updatePdfDetails('f1', { title: ' new ' })).rejects.toBeInstanceOf(DuplicateTitleError);
      expect(client.updateMeta).not.toHaveBeenCalled();
      await expect(store.updatePdfDetails('f1', { title: 'WAVE' })).resolves.toMatchObject({ title: 'WAVE' });
    });
    it('uploadPdf with `listed` makes no list request, mints past it, and lets a differing label in', async () => {
      const store = makeStore(client);
      await store.listCharts();
      const cWave = { id: 'w1', title: 'Wave', format: 'pdf-upload' as const, chartId: 'nico/wave', defaultKey: 'f', writtenFor: 'C' as const, createdAt: 't', updatedAt: 't' };
      const lists = vi.mocked(client.list).mock.calls.length;
      const saved = await store.uploadPdf('Wave', pdfBlob(), { key: 'f', writtenFor: 'Bb', publisherSlug: 'nico' }, { listed: [cWave] });
      expect(client.createFile).toHaveBeenCalledTimes(1);
      expect(vi.mocked(client.list).mock.calls.length).toBe(lists);
      expect(saved.chartId).toBe('nico/wave-2');
      expect(vi.mocked(client.createFile).mock.calls[0][0].appProperties).toMatchObject({ mfChartId: 'nico/wave-2' });
    });
    it('uploadPdf refuses the same labels with sameLabels and writes nothing', async () => {
      withRoot(pdfFile('w1', 'Wave', { mfDefaultKey: 'f', mfWrittenFor: 'C' }));
      const store = makeStore(client);
      await expect(store.uploadPdf('Wave', pdfBlob(), { key: 'f', writtenFor: 'C' })).rejects.toMatchObject({ name: 'DuplicateTitleError', sameLabels: true });
      await expect(store.uploadPdf('Wave', pdfBlob(), { key: 'f', writtenFor: 'Bb' })).resolves.toBeDefined();
      expect(client.createFile).toHaveBeenCalledTimes(1);
    });
    it('uploadPdf is accepted beside a score of the title, as another version', async () => {
      withRoot({ ...pdfFile('b1', 'Wave'), name: 'Wave.chart', appProperties: { mfKind: 'chart', mfFormat: 'barstock', mfTitle: 'Wave' } });
      const store = makeStore(client);
      await expect(store.uploadPdf('Wave', pdfBlob(), { key: 'g', writtenFor: 'Bb' })).resolves.toMatchObject({ title: 'Wave', format: 'pdf-upload' });
      expect(client.createFile).toHaveBeenCalledTimes(1);
    });
    it('saveBarstockChart is accepted beside an uploaded PDF of the title, and still refused beside a score', async () => {
      withRoot(pdfFile('w1', 'Wave'));
      const store = makeStore(client);
      await expect(store.saveBarstockChart('Wave', 'Title: Wave')).resolves.toMatchObject({ title: 'Wave', format: 'barstock' });
      expect(client.createFile).toHaveBeenCalledTimes(1);
      await expect(store.saveBarstockChart('Wave', 'Title: Wave')).rejects.toBeInstanceOf(DuplicateTitleError);
      expect(client.createFile).toHaveBeenCalledTimes(1);
    });
    it('updatePdfDetails into a same-labelled clash is refused and writes nothing', async () => {
      withRoot(pdfFile('w1', 'Wave', { mfDefaultKey: 'f', mfWrittenFor: 'C' }), pdfFile('w2', 'Wave', { mfDefaultKey: 'f', mfWrittenFor: 'Bb' }));
      const store = makeStore(client);
      await expect(store.updatePdfDetails('w2', { title: 'Wave', key: 'f', writtenFor: 'C' })).rejects.toMatchObject({ sameLabels: true });
      expect(client.updateMeta).not.toHaveBeenCalled();
    });
    it('updatePdfDetails rejects a BarStock chart and an unknown id', async () => {
      withRoot({ ...pdfFile('b1', 'Blue'), name: 'Blue.chart', appProperties: { mfKind: 'chart', mfFormat: 'barstock', mfTitle: 'Blue' } });
      const store = makeStore(client);
      await expect(store.updatePdfDetails('b1', { title: 'Blue 2' })).rejects.toThrow('not a PDF');
      await expect(store.updatePdfDetails('nope', { title: 'X' })).rejects.toThrow('not found');
      expect(client.updateMeta).not.toHaveBeenCalled();
    });
  });

  describe('a score kept with its source (MusicXML import)', () => {
    const SHA = 'f'.repeat(64);
    const zip = () => new Uint8Array([80, 75, 3, 4, 20, 0]);
    const input = (title = 'Blue Moon', extra: Record<string, unknown> = {}) => ({
      title, barstock: `Title: ${title}\n`, source: { fileName: 'Blue Moon.mxl', bytes: zip(), sha256: SHA }, ...extra,
    });
    const withRoot = () => { client.files.push({ id: 'folder-1', name: 'MusicForge', appProperties: { mfRoot: '1' }, createdTime: 't' }); };

    it('saves the score as a BarStock chart, then the source in the same folder, its name and bytes unchanged', async () => {
      withRoot();
      const store = makeStore(client);
      const { chart, sourceKept } = await store.saveScoreWithSource(input());
      expect(sourceKept).toBe(true);
      expect(chart).toMatchObject({ title: 'Blue Moon', format: 'barstock', content: 'Title: Blue Moon\n' });
      const [scoreCall, sourceCall] = vi.mocked(client.createFile).mock.calls;
      expect(scoreCall).toEqual([
        { name: 'Blue Moon.chart', parents: ['folder-1'], appProperties: { mfKind: 'chart', mfFormat: 'barstock', mfTitle: 'Blue Moon' } },
        'Title: Blue Moon\n', 'text/plain; charset=UTF-8',
      ]);
      expect(sourceCall[0]).toEqual({ name: 'Blue Moon.mxl', parents: ['folder-1'], appProperties: { mfKind: 'source', mfSourceOf: chart.id, mfSha256: SHA } });
      expect(new Uint8Array(await (sourceCall[1] as Blob).arrayBuffer())).toEqual(zip());
      expect(sourceCall[2]).toBe('application/vnd.recordare.musicxml');
    });

    it('a source is not a chart: listCharts leaves it out and reads none of its bytes', async () => {
      withRoot();
      const store = makeStore(client);
      const { chart } = await store.saveScoreWithSource(input());
      vi.mocked(client.getText).mockClear();
      expect((await store.listCharts()).map((c) => c.id)).toEqual([chart.id]);
      expect(client.getText).not.toHaveBeenCalled();
    });

    it('gives the score a chart id as an upload gets one', async () => {
      withRoot();
      client.files.push({ id: 'old', name: 'Blue Moon.pdf', parents: ['folder-1'], appProperties: { mfKind: 'chart', mfFormat: 'pdf-upload', mfTitle: 'Blue Moon', mfChartId: 'nico/blue-moon' } });
      const store = makeStore(client);
      const { chart } = await store.saveScoreWithSource(input('Blue Moon', { publisherSlug: 'nico', takenChartIds: new Set(['nico/blue-moon-2']) }));
      expect(chart.chartId).toBe('nico/blue-moon-3');
      expect(vi.mocked(client.createFile).mock.calls[0][0].appProperties).toMatchObject({ mfChartId: 'nico/blue-moon-3' });
    });

    it('a duplicate title is refused as saveBarstockChart refuses it, and nothing is written', async () => {
      withRoot();
      client.files.push({ id: 'b1', name: 'Blue Moon.chart', parents: ['folder-1'], appProperties: { mfKind: 'chart', mfFormat: 'barstock', mfTitle: 'Blue Moon' } });
      const store = makeStore(client);
      await expect(store.saveScoreWithSource(input('blue moon'))).rejects.toBeInstanceOf(DuplicateTitleError);
      expect(client.createFile).not.toHaveBeenCalled();
    });

    it('when the source cannot be saved the score is kept and the caller is told', async () => {
      withRoot();
      const store = makeStore(client);
      const create = vi.mocked(client.createFile);
      const real = create.getMockImplementation()!;
      create.mockImplementationOnce(real).mockRejectedValueOnce(new Error('Drive 500'));
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { chart, sourceKept } = await store.saveScoreWithSource(input());
      expect(sourceKept).toBe(false);
      expect((await store.listCharts()).map((c) => c.id)).toEqual([chart.id]);
      expect(client.trash).not.toHaveBeenCalled();
      expect(warn.mock.calls.flat().join(' ')).not.toContain('Blue Moon');
      warn.mockRestore();
    });

    it('listSources reads metadata only and leaves out a source whose chart is gone', async () => {
      withRoot();
      client.files.push({ id: 'orphan', name: 'Old.xml', parents: ['folder-1'], createdTime: 't', appProperties: { mfKind: 'source', mfSourceOf: 'gone', mfSha256: 'a'.repeat(64) } });
      const store = makeStore(client);
      const { chart } = await store.saveScoreWithSource(input());
      vi.mocked(client.getText).mockClear();
      expect(await store.listSources()).toEqual([expect.objectContaining({ fileName: 'Blue Moon.mxl', sourceOf: chart.id, sha256: SHA })]);
      expect(client.getText).not.toHaveBeenCalled();
      expect(client.getBlob).not.toHaveBeenCalled();
    });

    it('deleteChart of the score trashes its source too', async () => {
      withRoot();
      const store = makeStore(client, { storage: fakeStorage() });
      const { chart } = await store.saveScoreWithSource(input());
      const sourceId = client.files.find((f) => f.appProperties?.mfKind === 'source')!.id;
      await store.deleteChart(chart.id);
      expect(client.trash).toHaveBeenCalledWith(chart.id);
      expect(client.trash).toHaveBeenCalledWith(sourceId);
      expect(await store.listSources()).toEqual([]);
    });

    it('a source that cannot be trashed does not fail the chart delete', async () => {
      withRoot();
      const store = makeStore(client, { storage: fakeStorage() });
      const { chart } = await store.saveScoreWithSource(input());
      vi.mocked(client.trash).mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Drive 500'));
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      await expect(store.deleteChart(chart.id)).resolves.toBeUndefined();
      expect(await store.listCharts()).toEqual([]);
      expect(await store.listSources()).toEqual([]); // its chart is gone: harmless
      warn.mockRestore();
    });

    it('deleting a chart with no source trashes only the chart', async () => {
      withRoot();
      const store = makeStore(client, { storage: fakeStorage() });
      const c = await store.saveBarstockChart('Solar', 'Title: Solar\n');
      await store.deleteChart(c.id);
      expect(client.trash).toHaveBeenCalledTimes(1);
    });
  });
});

describe('createDriveChartStore, a PDF with many songs (collection)', () => {
  let client: ReturnType<typeof fakeClient>;
  beforeEach(() => { client = fakeClient(); });
  const pdf = () => new Blob(['%PDF-many'], { type: 'application/pdf' });
  const twoSongs = (over: Partial<CollectionSaveInput> = {}): CollectionSaveInput => ({
    title: 'Real Book', file: pdf(), sha256: 'h-many', pages: 12, writtenFor: 'Bb', publisherSlug: 'nico',
    entries: [{ title: 'All of Me', first: 2, last: 3, key: 'c' }, { title: 'Wave', first: 7, last: 12 }],
    ...over,
  });

  it('saves the PDF tagged as a collection and its contents file beside it, and lists one collection', async () => {
    const store = makeStore(client);
    const saved = await store.saveCollection(twoSongs());
    expect(client.createFile).toHaveBeenNthCalledWith(1,
      expect.objectContaining({ name: 'Real Book.pdf', parents: ['folder-1'], appProperties: collectionAppProperties('Real Book', { sha256: 'h-many', pages: 12 }) }),
      expect.any(Blob), 'application/pdf');
    expect(client.createFile).toHaveBeenNthCalledWith(2,
      { name: 'Real Book.contents.json', parents: ['folder-1'], appProperties: contentsAppProperties(saved.id) },
      expect.any(String), 'application/json');
    const listed = await store.listCollections();
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: saved.id, contentsId: saved.contentsId, title: 'Real Book', sha256: 'h-many', pages: 12, nextEntry: 3 });
    expect(listed[0].entries).toEqual([
      { id: 'e1', title: 'All of Me', first: 2, last: 3, key: 'c', writtenFor: 'Bb', chartId: 'nico/all-of-me' },
      { id: 'e2', title: 'Wave', first: 7, last: 12, writtenFor: 'Bb', chartId: 'nico/wave' },
    ]);
  });

  it('two entries of one title get two chart ids', async () => {
    const store = makeStore(client);
    const c = await store.saveCollection(twoSongs({ entries: [{ title: 'Wave', first: 1, last: 1 }, { title: 'Wave', first: 2, last: 2 }] }));
    const [a, b] = c.entries.map((e) => e.chartId!);
    expect(a).not.toBe(b);
    expect(a.startsWith('nico/wave')).toBe(true);
    expect(b.startsWith('nico/wave')).toBe(true);
  });

  it('does not reuse a chart id the shelf, a chart or another collection\'s entry holds', async () => {
    const store = makeStore(client);
    await store.uploadPdf('Wave', pdf(), { publisherSlug: 'nico' });
    await store.saveCollection(twoSongs({ sha256: 'h-other', entries: [{ title: 'Wave', first: 1, last: 1 }] }));
    const c = await store.saveCollection(twoSongs({
      takenChartIds: new Set(['nico/wave-3', 'nico/all-of-me']),
      entries: [{ title: 'Wave', first: 1, last: 1 }, { title: 'All of Me', first: 2, last: 2 }],
    }));
    expect(c.entries.map((e) => e.chartId)).toEqual(['nico/wave-4', 'nico/all-of-me-2']);
  });

  it('an upload or an imported score never mints a chart id an entry holds, with no shelf ids passed', async () => {
    const store = makeStore(client);
    await store.saveCollection(twoSongs()); // nico/all-of-me, nico/wave
    expect((await store.uploadPdf('Wave', pdf(), { publisherSlug: 'nico' })).chartId).toBe('nico/wave-2');
    const { chart } = await store.saveScoreWithSource({
      title: 'All of Me', barstock: 'Title: All of Me', publisherSlug: 'nico',
      source: { fileName: 'a.musicxml', bytes: new Uint8Array([1]), sha256: 'x' },
    });
    expect(chart.chartId).toBe('nico/all-of-me-2');
  });

  it('a failed collections listing does not stop an upload; the shelf\'s ids still count', async () => {
    const store = makeStore(client);
    const list = vi.mocked(client.list).getMockImplementation()!;
    vi.mocked(client.list).mockImplementation(async (query: string) => {
      if (query.includes("value='collection'")) throw new Error('Drive 500');
      return list(query);
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const saved = await store.uploadPdf('Wave', pdf(), { publisherSlug: 'nico', takenChartIds: new Set(['nico/wave']) });
    expect(saved.chartId).toBe('nico/wave-2');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('no publisher slug: no chart ids', async () => {
    const store = makeStore(client);
    const c = await store.saveCollection(twoSongs({ publisherSlug: undefined }));
    expect(c.entries.every((e) => !('chartId' in e))).toBe(true);
  });

  it('a collection is not a chart', async () => {
    const store = makeStore(client);
    await store.saveCollection(twoSongs());
    expect(await store.listCharts()).toEqual([]);
  });

  it('the same bytes again are refused with DuplicateCollectionError and nothing is written', async () => {
    const store = makeStore(client);
    await store.saveCollection(twoSongs());
    vi.mocked(client.createFile).mockClear();
    await expect(store.saveCollection(twoSongs({ title: 'Again' }))).rejects.toBeInstanceOf(DuplicateCollectionError);
    expect(client.createFile).not.toHaveBeenCalled();
  });

  describe('the same bytes are refused (DuplicateBytesError)', () => {
    const pdfFile = (id: string, title: string, sha: string) => ({
      id, name: `${title}.pdf`, parents: ['folder-1'], modifiedTime: 't', createdTime: 't',
      appProperties: { mfKind: 'chart', mfFormat: 'pdf-upload', mfTitle: title, mfSha256: sha },
    });
    const withChart = (title: string, sha: string) => {
      client.files.push({ id: 'folder-1', name: 'MusicForge', appProperties: { mfRoot: '1' }, createdTime: 't' }, pdfFile('held', title, sha));
    };

    it('uploadPdf: the same bytes as a held chart are refused, naming it, and nothing is written', async () => {
      withChart('Wave', 'h-same');
      const store = makeStore(client);
      const err = await store.uploadPdf('Solar', pdf(), { sha256: 'h-same' }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(DuplicateBytesError);
      expect((err as DuplicateBytesError).title).toBe('Wave');
      expect(client.createFile).not.toHaveBeenCalled();
    });

    it('uploadPdf: the same bytes as a held PDF with many songs are refused and nothing is written', async () => {
      const store = makeStore(client);
      await store.saveCollection(twoSongs({ sha256: 'h-same' }));
      vi.mocked(client.createFile).mockClear();
      const err = await store.uploadPdf('Solar', pdf(), { sha256: 'h-same' }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(DuplicateBytesError);
      expect((err as DuplicateBytesError).title).toBe('Real Book');
      expect(client.createFile).not.toHaveBeenCalled();
    });

    it('saveCollection: the same bytes as a held chart are refused and nothing is written', async () => {
      withChart('Wave', 'h-same');
      const store = makeStore(client);
      const err = await store.saveCollection(twoSongs({ sha256: 'h-same' })).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(DuplicateBytesError);
      expect((err as DuplicateBytesError).title).toBe('Wave');
      expect(client.createFile).not.toHaveBeenCalled();
    });

    it('saveCollection: the same bytes as a held PDF with many songs still throw DuplicateCollectionError', async () => {
      const store = makeStore(client);
      await store.saveCollection(twoSongs());
      vi.mocked(client.createFile).mockClear();
      await expect(store.saveCollection(twoSongs({ title: 'Again' }))).rejects.toBeInstanceOf(DuplicateCollectionError);
      expect(client.createFile).not.toHaveBeenCalled();
    });

    it('no hash never refuses, and an upload with no hash lists no collections', async () => {
      withChart('Wave', 'h-same');
      const store = makeStore(client);
      const collectionLists = () => vi.mocked(client.list).mock.calls.filter(([q]) => q.includes("value='collection'")).length;
      const before = collectionLists();
      await expect(store.uploadPdf('Solar', pdf(), {})).resolves.toMatchObject({ title: 'Solar' });
      expect(collectionLists()).toBe(before);
      await expect(store.saveCollection(twoSongs({ sha256: undefined }))).resolves.toMatchObject({ title: 'Real Book' });
    });

    it('uploadPdf with `listed` checks only that list and makes no list request', async () => {
      const store = makeStore(client);
      await store.saveCollection(twoSongs({ sha256: 'h-same' }));
      const lists = vi.mocked(client.list).mock.calls.length;
      vi.mocked(client.createFile).mockClear();
      // The held PDF with many songs is not in the queue's list: the save goes through, with no listing of its own.
      await expect(store.uploadPdf('Solar', pdf(), { sha256: 'h-same' }, { listed: [] })).resolves.toMatchObject({ title: 'Solar' });
      expect(vi.mocked(client.list).mock.calls.length).toBe(lists);
      const held = [{ id: 'x', title: 'Held', format: 'pdf-upload' as const, sha256: 'h-held', createdAt: 't', updatedAt: 't' }];
      await expect(store.uploadPdf('Other', pdf(), { sha256: 'h-held' }, { listed: held })).rejects.toMatchObject({ name: 'DuplicateBytesError', title: 'Held' });
      expect(vi.mocked(client.list).mock.calls.length).toBe(lists);
      expect(client.createFile).toHaveBeenCalledTimes(1);
    });
  });

  it('a contents file that cannot be saved trashes the PDF and fails the save', async () => {
    const store = makeStore(client, { storage: fakeStorage() });
    const realCreate = client.createFile;
    const refused = new Error('quota');
    client.createFile = vi.fn(async (meta: Parameters<DriveClient['createFile']>[0], content: string | Blob, type: string) => {
      if (meta.appProperties.mfKind === 'collectionContents') throw refused;
      return realCreate(meta, content, type);
    }) as DriveClient['createFile'];
    await expect(store.saveCollection(twoSongs())).rejects.toBe(refused);
    const pdfFile = client.files.find((f) => f.appProperties?.mfKind === 'collection')!;
    expect(client.trash).toHaveBeenCalledWith(pdfFile.id);
    expect(await store.listCollections()).toEqual([]);
  });

  it('a PDF trash that fails too still rejects with the contents error', async () => {
    const store = makeStore(client, { storage: fakeStorage() });
    const realCreate = client.createFile;
    const refused = new Error('quota');
    client.createFile = vi.fn(async (meta: Parameters<DriveClient['createFile']>[0], content: string | Blob, type: string) => {
      if (meta.appProperties.mfKind === 'collectionContents') throw refused;
      return realCreate(meta, content, type);
    }) as DriveClient['createFile'];
    vi.mocked(client.trash).mockRejectedValueOnce(new Error('offline'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(store.saveCollection(twoSongs())).rejects.toBe(refused);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('a contents file that does not parse leaves that collection out, with a warning, and lists the other', async () => {
    const store = makeStore(client);
    const good = await store.saveCollection(twoSongs());
    const bad = await store.saveCollection(twoSongs({ title: 'Broken', sha256: 'h-broken' }));
    const badContents = client.files.find((f) => f.id === bad.contentsId)!;
    badContents.modifiedTime = 't2';
    client.texts.set(bad.contentsId, '{not json');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const listed = await store.listCollections();
    expect(listed.map((c) => c.id)).toEqual([good.id]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('a contents file whose read fails leaves that collection out, with a warning, and lists the other', async () => {
    const store = makeStore(client);
    const good = await store.saveCollection(twoSongs());
    const bad = await store.saveCollection(twoSongs({ title: 'Unread', sha256: 'h-unread' }));
    client.files.find((f) => f.id === bad.contentsId)!.modifiedTime = 't2';
    const getText = vi.mocked(client.getText).getMockImplementation()!;
    vi.mocked(client.getText).mockImplementation(async (id: string) => {
      if (id === bad.contentsId) throw new Error('Drive 500');
      return getText(id);
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const listed = await store.listCollections();
    expect(listed.map((c) => c.id)).toEqual([good.id]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('a PDF with no contents file is left out', async () => {
    client.files.push({
      id: 'lone', name: 'Lone.pdf', parents: ['folder-1'], appProperties: collectionAppProperties('Lone', {}), modifiedTime: 't', createdTime: 't',
    });
    const store = makeStore(client);
    expect(await store.listCollections()).toEqual([]);
  });

  it('an unchanged contents file is not downloaded again', async () => {
    client.files.push(
      { id: 'pdf-x', name: 'X.pdf', parents: ['folder-1'], appProperties: collectionAppProperties('X', {}), modifiedTime: 't', createdTime: 't' },
      { id: 'cx', name: 'X.contents.json', parents: ['folder-1'], appProperties: contentsAppProperties('pdf-x'), modifiedTime: 'm1', createdTime: 't' },
    );
    client.texts.set('cx', serializeContents({ entries: [{ id: 'e1', title: 'Wave', first: 1, last: 2 }], nextEntry: 2 }));
    const store = makeStore(client);
    const first = await store.listCollections();
    const second = await store.listCollections();
    expect(client.getText).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
    expect(first[0].entries.map((e) => e.title)).toEqual(['Wave']);
  });

  it('updateCollectionEntry refuses the title of another song on its pages and writes nothing', async () => {
    const store = makeStore(client);
    const c = await store.saveCollection(twoSongs({ entries: [{ title: 'Wave', first: 5, last: 5 }, { title: 'Blue Bossa', first: 5, last: 5 }] }));
    await expect(store.updateCollectionEntry(c.id, 'e2', { title: 'Wave' })).rejects.toMatchObject({ name: 'DuplicateEntryError', title: 'Wave' });
    expect(client.updateContent).not.toHaveBeenCalled();
  });

  it('updateCollectionEntry rewrites the whole contents file and keeps pages, chart id and the other entry', async () => {
    const store = makeStore(client);
    const c = await store.saveCollection(twoSongs());
    const u = await store.updateCollectionEntry(c.id, 'e2', { title: 'Wave (Jobim)', key: 'd', composer: 'Jobim' });
    expect(u.entries[1]).toEqual({ id: 'e2', title: 'Wave (Jobim)', first: 7, last: 12, chartId: 'nico/wave', key: 'd', composer: 'Jobim' });
    expect(u.entries[0]).toEqual(c.entries[0]);
    expect(client.updateContent).toHaveBeenCalledWith(c.contentsId, expect.any(String), 'application/json');
    expect(parseContents(client.texts.get(c.contentsId)!)!.entries).toEqual(u.entries);
    expect((await store.listCollections())[0].entries).toEqual(u.entries);
  });

  it('removeCollectionEntry leaves the rest; removing the last trashes both files and returns null', async () => {
    const store = makeStore(client, { storage: fakeStorage() });
    const c = await store.saveCollection(twoSongs());
    const left = await store.removeCollectionEntry(c.id, 'e1');
    expect(left!.entries.map((e) => e.id)).toEqual(['e2']);
    expect(parseContents(client.texts.get(c.contentsId)!)!.nextEntry).toBe(3);
    expect(await store.removeCollectionEntry(c.id, 'e2')).toBeNull();
    expect(client.trash).toHaveBeenCalledWith(c.id);
    expect(client.trash).toHaveBeenCalledWith(c.contentsId);
    expect(await store.listCollections()).toEqual([]);
  });

  it('getPdfBlob reads the PDF; deleteCollection trashes the PDF then its contents, and stays gone before the index catches up', async () => {
    const store = makeStore(client, { storage: fakeStorage() });
    const c = await store.saveCollection(twoSongs());
    expect(await (await store.getPdfBlob(c.id)).text()).toBe('%PDF');
    await store.deleteCollection(c.id);
    expect(vi.mocked(client.trash).mock.calls.map(([id]) => id)).toEqual([c.id, c.contentsId]);
    expect(await store.listCollections()).toEqual([]);
    client.settleIndex();
    expect(await store.listCollections()).toEqual([]);
  });

  it('a contents listing that fails trashes nothing and fails the delete', async () => {
    const store = makeStore(client, { storage: fakeStorage() });
    const c = await store.saveCollection(twoSongs());
    const realList = client.list;
    client.list = vi.fn(async (query: string, fields?: string) => {
      if (query.includes("value='collectionContents'")) throw new Error('offline');
      return realList(query, fields);
    }) as DriveClient['list'];
    await expect(store.deleteCollection(c.id)).rejects.toThrow('offline');
    expect(client.trash).not.toHaveBeenCalled();
  });

  it('a contents file that cannot be trashed does not fail the delete once the PDF is trashed', async () => {
    const store = makeStore(client, { storage: fakeStorage() });
    const c = await store.saveCollection(twoSongs());
    vi.mocked(client.trash).mockImplementation(async (id: string) => { if (id === c.contentsId) throw new Error('offline'); });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(store.deleteCollection(c.id)).resolves.toBeUndefined();
    expect(client.trash).toHaveBeenCalledWith(c.id);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('deleting one collection leaves another collection\'s contents file alone', async () => {
    const store = makeStore(client, { storage: fakeStorage() });
    const gone = await store.saveCollection(twoSongs());
    const kept = await store.saveCollection(twoSongs({ title: 'Other', sha256: 'h-kept' }));
    await store.deleteCollection(gone.id);
    expect(vi.mocked(client.trash).mock.calls.map(([id]) => id)).toEqual([gone.id, gone.contentsId]);
    expect((await store.listCollections()).map((x) => x.id)).toEqual([kept.id]);
  });

  describe('rewriting the songs of a PDF', () => {
    const edit = [
      { entryId: 'e1', title: 'All of Me', first: 2, last: 4 },
      { title: 'Corcovado', first: 5, last: 6 },
      { entryId: 'e2', title: 'Wave (Jobim)', first: 7, last: 12 },
    ];

    it('orders by first page, keeps what an entry already has, adds a new song, and writes the contents file once', async () => {
      const store = makeStore(client);
      const c = await store.saveCollection(twoSongs());
      const r = await store.replaceCollectionEntries(c.id, edit, { publisherSlug: 'nico' });
      expect(r.entries.map((e) => e.id)).toEqual(['e1', 'e3', 'e2']);
      expect(r.entries[0]).toEqual({ id: 'e1', title: 'All of Me', first: 2, last: 4, chartId: 'nico/all-of-me', key: 'c', writtenFor: 'Bb' });
      expect(r.entries[1]).toEqual({ id: 'e3', title: 'Corcovado', first: 5, last: 6, chartId: 'nico/corcovado', writtenFor: 'Bb' });
      expect(r.entries[2]).toMatchObject({ id: 'e2', title: 'Wave (Jobim)', chartId: 'nico/wave' });
      expect(r.nextEntry).toBe(4);
      expect(client.updateContent).toHaveBeenCalledTimes(1);
      expect(client.updateContent).toHaveBeenCalledWith(c.contentsId, expect.any(String), 'application/json');
      const written = parseContents(client.texts.get(c.contentsId)!)!;
      expect(written.entries).toEqual(r.entries);
      expect(written.nextEntry).toBe(4);
      expect((await store.listCollections())[0].entries).toEqual(r.entries);
    });

    it('an entry left out is removed and its id is never handed out again', async () => {
      const store = makeStore(client);
      const c = await store.saveCollection(twoSongs());
      const first = await store.replaceCollectionEntries(c.id, edit, { publisherSlug: 'nico' });
      const kept = first.entries.filter((e) => e.id !== 'e2').map((e) => ({ entryId: e.id, title: e.title, first: e.first, last: e.last }));
      const r = await store.replaceCollectionEntries(c.id, kept, { publisherSlug: 'nico' });
      expect(r.entries.map((e) => e.id)).toEqual(['e1', 'e3']);
      const r2 = await store.replaceCollectionEntries(c.id, [
        ...r.entries.map((e) => ({ entryId: e.id, title: e.title, first: e.first, last: e.last })),
        { title: 'Blue Bossa', first: 8, last: 9 },
      ], { publisherSlug: 'nico' });
      expect(r2.entries.map((e) => e.id)).toEqual(['e1', 'e3', 'e4']);
    });

    it('refuses an unknown entry, an empty list and the same song twice, and writes nothing', async () => {
      const store = makeStore(client);
      const c = await store.saveCollection(twoSongs());
      const before = await store.listCollections();
      await expect(store.replaceCollectionEntries(c.id, [{ entryId: 'e9', title: 'X', first: 1, last: 1 }])).rejects.toThrow('not found');
      await expect(store.replaceCollectionEntries(c.id, [])).rejects.toThrow('no songs');
      await expect(store.replaceCollectionEntries(c.id, [
        { title: 'Wave', first: 5, last: 6 }, { title: ' wave! ', first: 5, last: 6 },
      ])).rejects.toBeInstanceOf(DuplicateEntryError);
      await expect(store.replaceCollectionEntries('nope', edit)).rejects.toThrow('not found');
      expect(client.updateContent).not.toHaveBeenCalled();
      expect(await store.listCollections()).toEqual(before);
    });

    it('no publisher slug: a new song has no chart id', async () => {
      const store = makeStore(client);
      const c = await store.saveCollection(twoSongs());
      const r = await store.replaceCollectionEntries(c.id, edit);
      expect(r.entries.find((e) => e.id === 'e3')).toEqual({ id: 'e3', title: 'Corcovado', first: 5, last: 6, writtenFor: 'Bb' });
    });

    it('a new song never takes a chart id the shelf, a chart or another entry holds', async () => {
      const store = makeStore(client);
      const c = await store.saveCollection(twoSongs());
      await store.uploadPdf('Corcovado', pdf(), { publisherSlug: 'nico' }); // nico/corcovado
      const r = await store.replaceCollectionEntries(c.id, edit, { publisherSlug: 'nico', takenChartIds: new Set(['nico/corcovado-2']) });
      expect(r.entries.find((e) => e.id === 'e3')!.chartId).toBe('nico/corcovado-3');
    });

    it('a contents write that fails rejects with its error and leaves the old entries', async () => {
      const store = makeStore(client);
      const c = await store.saveCollection(twoSongs());
      const refused = new Error('quota');
      vi.mocked(client.updateContent).mockRejectedValueOnce(refused);
      await expect(store.replaceCollectionEntries(c.id, edit, { publisherSlug: 'nico' })).rejects.toBe(refused);
      expect((await store.listCollections())[0].entries).toEqual(c.entries);
    });
  });

  describe('splitting a one-chart PDF into its songs', () => {
    const songs = [{ title: 'Wave', first: 2, last: 3 }, { title: 'Corcovado', first: 4, last: 6 }];
    const gigPdf = async (store: ReturnType<typeof makeStore>) =>
      store.uploadPdf('Gig Book', pdf(), { sha256: 'h', writtenFor: 'Eb', composer: 'Various', pages: 6, publisherSlug: 'nico' });

    it('writes the contents file, then flips the PDF to a collection in place', async () => {
      const store = makeStore(client);
      const chart = await gigPdf(store);
      expect(chart.chartId).toBe('nico/gig-book');
      vi.mocked(client.createFile).mockClear();
      const r = await store.splitPdfIntoCollection(chart.id, songs, { publisherSlug: 'nico', pages: 6 });
      expect(client.createFile).toHaveBeenCalledTimes(1);
      expect(client.createFile).toHaveBeenCalledWith(
        { name: contentsFileName('Gig Book'), parents: ['folder-1'], appProperties: contentsAppProperties(chart.id) },
        expect.any(String), 'application/json');
      expect(client.updateMeta).toHaveBeenCalledTimes(1);
      expect(client.updateMeta).toHaveBeenCalledWith(chart.id, { appProperties: splitAppProperties(6) });
      expect(client.updateContent).not.toHaveBeenCalled();
      expect(client.updateFile).not.toHaveBeenCalled();
      expect(r).toMatchObject({ id: chart.id, title: 'Gig Book', sha256: 'h', pages: 6, nextEntry: 3 });
      expect(r.entries).toEqual([
        { id: 'e1', title: 'Wave', first: 2, last: 3, chartId: 'nico/wave', writtenFor: 'Eb' },
        { id: 'e2', title: 'Corcovado', first: 4, last: 6, chartId: 'nico/corcovado', writtenFor: 'Eb' },
      ]);
      expect(await store.listCharts()).toEqual([]);
      const listed = await store.listCollections();
      expect(listed).toEqual([r]);
      expect(listed[0]).not.toHaveProperty('composer');
      expect(client.files.find((f) => f.id === chart.id)!.name).toBe('Gig Book.pdf');
      expect(await (await store.getPdfBlob(chart.id)).text()).toBe('%PDF');
    });

    it('refuses a chart that is not a PDF and a song that names an entry, and writes nothing', async () => {
      const store = makeStore(client);
      const chart = await gigPdf(store);
      const score = await store.saveBarstockChart('Solar', 'Title: Solar\n');
      vi.mocked(client.createFile).mockClear();
      await expect(store.splitPdfIntoCollection(score.id, songs)).rejects.toThrow('not a PDF');
      await expect(store.splitPdfIntoCollection('nope', songs)).rejects.toThrow('not found');
      await expect(store.splitPdfIntoCollection(chart.id, [{ entryId: 'e1', title: 'Wave', first: 1, last: 1 }])).rejects.toThrow('not found');
      expect(client.createFile).not.toHaveBeenCalled();
      expect(client.updateMeta).not.toHaveBeenCalled();
    });

    it('a contents file that cannot be created leaves the chart as it was and never touches the PDF', async () => {
      const store = makeStore(client, { storage: fakeStorage() });
      const chart = await gigPdf(store);
      const refused = new Error('quota');
      vi.mocked(client.createFile).mockRejectedValueOnce(refused);
      await expect(store.splitPdfIntoCollection(chart.id, songs, { publisherSlug: 'nico', pages: 6 })).rejects.toBe(refused);
      expect(client.updateMeta).not.toHaveBeenCalled();
      expect((await store.listCharts()).map((c) => c.id)).toEqual([chart.id]);
      expect(await store.listCollections()).toEqual([]);
    });

    it('a PDF tag that cannot be flipped trashes the contents file just made and leaves the chart as it was', async () => {
      const store = makeStore(client, { storage: fakeStorage() });
      const chart = await gigPdf(store);
      const refused = new Error('offline');
      vi.mocked(client.updateMeta).mockRejectedValueOnce(refused);
      await expect(store.splitPdfIntoCollection(chart.id, songs, { publisherSlug: 'nico', pages: 6 })).rejects.toBe(refused);
      const contents = client.files.find((f) => f.appProperties?.mfKind === 'collectionContents')!;
      expect(client.trash).toHaveBeenCalledWith(contents.id);
      expect((await store.listCharts()).map((c) => c.id)).toEqual([chart.id]);
      expect(await store.listCollections()).toEqual([]);
    });

    it('a contents file that also cannot be trashed is warned about, and the tag error is still the one thrown', async () => {
      const store = makeStore(client, { storage: fakeStorage() });
      const chart = await gigPdf(store);
      const refused = new Error('offline');
      vi.mocked(client.updateMeta).mockRejectedValueOnce(refused);
      vi.mocked(client.trash).mockRejectedValueOnce(new Error('also offline'));
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      await expect(store.splitPdfIntoCollection(chart.id, songs)).rejects.toBe(refused);
      expect(warn).toHaveBeenCalledTimes(1);
      warn.mockRestore();
    });
  });
});
