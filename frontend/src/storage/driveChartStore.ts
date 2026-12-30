import type { DriveClient } from './driveClient';
import { DriveError, MF_FOLDER_NAME, type CollectionEntry, type StoredChart, type StoredCollection, type StoredDraft, type StoredSource } from './driveTypes';
import {
  rootFolderQuery, kindQuery, metaToChart, metaToDraft, chartFileName, draftFileName, chartAppProperties, draftAppProperties,
  fitAppPropertyValue, pdfUploadAppProperties, pdfDetailsProperties, sourceQuery, sourceAppProperties, metaToSource, sourceMimeType,
  collectionAppProperties, contentsAppProperties, contentsFileName, contentsOf, metaToCollectionHead, splitAppProperties,
} from './driveFileLogic';
import {
  chartIdMinter, chartTitleKey, DuplicateBytesError, DuplicateCollectionError, DuplicateTitleError, findCollectionBySha, findDuplicateTitle, findPdfBySha, findPdfClash, importedDefaultKey,
  liveSources, mintsUploadChartId, mintUploadChartId, newCollectionEntries, validPageCount, withEditedEntries, withEntryDetails, withoutEntry, type ChartStore,
  type PdfUploadInput,
} from './chartStore';
import { parseContents, serializeContents } from './collectionLogic';
import { parseHeaderFields } from '@/lib/chartParser';
import { addTombstone, filterTombstoned, pruneTombstones, readTombstones, writeTombstones, type Tombstones } from './driveTombstoneLogic';
import { mergeRoots, pickWriteRoot, readRootIds } from './driveRootLogic';

const TEXT = 'text/plain; charset=UTF-8';
const PDF = 'application/pdf';
const JSON_TYPE = 'application/json';

/** #556: how long to wait before a second root lookup. Drive's index lags a create by seconds. */
const ROOT_RETRY_MS = 1200;

export interface DriveChartStoreOptions {
  /** Where trash tombstones persist across reloads. Defaults to localStorage when available. */
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  now?: () => number;
  /** Injectable for tests, so the #556 retry costs no wall-clock time. */
  sleep?: (ms: number) => Promise<void>;
  rootRetryMs?: number;
}

function defaultStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  try { return globalThis.localStorage; } catch { return { getItem: () => null, setItem: () => {} }; }
}

export function createDriveChartStore(client: DriveClient, opts: DriveChartStoreOptions = {}): ChartStore {
  const storage = opts.storage ?? defaultStorage();
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const rootRetryMs = opts.rootRetryMs ?? ROOT_RETRY_MS;

  // Ids this client trashed. Drive's listing index lags a trash, so without
  // these a re-list right after a delete (or a reload) resurrects the file.
  // See driveTombstoneLogic.ts.
  let tombstones: Tombstones = pruneTombstones(readTombstones(storage), now());

  async function trash(id: string): Promise<void> {
    await client.trash(id);
    tombstones = addTombstone(pruneTombstones(tombstones, now()), id, now());
    writeTombstones(storage, tombstones);
  }

  function dropTombstoned<T extends { id: string }>(items: T[]): T[] {
    return filterTombstoned(items, tombstones, now());
  }

  // #476: `listCharts` runs on every storage version bump. Cache BarStock text
  // by (id, modifiedTime) so an unchanged chart costs one list call, not one
  // list call plus one download per chart. Per store instance, so a
  // reconnect starts clean.
  const textCache = new Map<string, { updatedAt: string; content: string }>();

  async function textFor(c: StoredChart): Promise<string> {
    const hit = textCache.get(c.id);
    // Guard: `updatedAt` can be '' when Drive omits modifiedTime. Without the
    // truthiness check, '' === '' would be a permanent cache hit.
    if (hit && c.updatedAt && hit.updatedAt === c.updatedAt) return hit.content;
    const content = await client.getText(c.id);
    textCache.set(c.id, { updatedAt: c.updatedAt, content });
    return content;
  }

  // #556. Resolved once per store: `write` is the single folder this session
  // saves into (the oldest), `read` is every root it lists from. The rules live
  // in driveRootLogic.ts; the three steps below are the fix directions from the
  // issue.
  let rootsResolved: { read: string[]; write: string } | null = null;
  let rootsInFlight: Promise<{ read: string[]; write: string }> | null = null;

  async function resolveRoots(): Promise<{ read: string[]; write: string }> {
    let found = await client.list(rootFolderQuery());
    // 1. An empty answer is not proof there is no root — Drive's search index
    //    lags. Creating one here is what stranded an account's charts in a
    //    second folder, so look once more before believing it.
    if (found.length === 0) {
      await sleep(rootRetryMs);
      found = await client.list(rootFolderQuery());
    }
    if (found.length === 0) {
      const created = await client.createFolder(MF_FOLDER_NAME, { mfRoot: '1' });
      // 2. A session that raced us may have created one in the meantime. Look
      //    again and adopt the oldest, so both converge now rather than at the
      //    next reload.
      found = mergeRoots(await client.list(rootFolderQuery()), [created]);
    }
    // 3. Read from every root, write to the oldest.
    return { read: readRootIds(found), write: pickWriteRoot(found)!.id };
  }

  async function roots(): Promise<{ read: string[]; write: string }> {
    if (rootsResolved) return rootsResolved;
    rootsInFlight ??= resolveRoots().then(
      (r) => { rootsResolved = r; rootsInFlight = null; return r; },
      (e) => { rootsInFlight = null; throw e; },
    );
    return rootsInFlight;
  }

  async function folder(): Promise<string> {
    return (await roots()).write;
  }

  async function readRoots(): Promise<string[]> {
    return (await roots()).read;
  }

  async function listChartMetas(): Promise<StoredChart[]> {
    const metas = await client.list(kindQuery(await readRoots(), 'chart'));
    return dropTombstoned(metas.map(metaToChart).filter((c): c is StoredChart => c !== null));
  }

  /** A new BarStock chart, under the duplicate-title rule every score save shares (checked against `listed`). */
  async function createBarstock(listed: readonly StoredChart[], title: string, content: string, chartId?: string): Promise<StoredChart> {
    if (findDuplicateTitle(listed, title, undefined, { scoresOnly: true })) throw new DuplicateTitleError(title);
    const meta = await client.createFile(
      { name: chartFileName(title, 'barstock'), parents: [await folder()], appProperties: chartAppProperties(title, 'barstock', { chartId }) },
      content, TEXT,
    );
    const saved = metaToChart(meta)!;
    textCache.set(saved.id, { updatedAt: saved.updatedAt, content });
    return { ...saved, content };
  }

  /**
   * Trash the sources of a chart just deleted. Best effort: the chart is gone
   * whatever happens here, and a source left behind is harmless (`listSources`
   * skips one whose chart is not listed).
   */
  async function trashSourcesOf(chartFileId: string): Promise<void> {
    try {
      const metas = dropTombstoned(await client.list(sourceQuery(await readRoots(), chartFileId)));
      for (const m of metas) await trash(m.id);
    } catch (e) {
      console.warn('A deleted chart\'s source could not be trashed:', e);
    }
  }

  // Contents files are cached as chart text is (#476): by (id, modifiedTime).
  const contentsCache = new Map<string, { updatedAt: string; text: string }>();

  async function contentsText(c: { id: string; updatedAt: string }): Promise<string> {
    const hit = contentsCache.get(c.id);
    if (hit && c.updatedAt && hit.updatedAt === c.updatedAt) return hit.text;
    const text = await client.getText(c.id);
    contentsCache.set(c.id, { updatedAt: c.updatedAt, text });
    return text;
  }

  async function listContentsMetas(ids: readonly string[]) {
    const metas = await client.list(kindQuery(ids, 'collectionContents'));
    return dropTombstoned(metas.map(contentsOf).filter((c): c is NonNullable<ReturnType<typeof contentsOf>> => c !== null));
  }

  /**
   * Every PDF with many songs joined to its contents file. A PDF with no
   * contents file is left out (one may be mid-save); one whose contents file
   * does not parse is left out with a warning, and the rest still list. One
   * whose contents file cannot be fetched is left out the same way when
   * `skipUnfetched` (the listing for the shelf and a mint); else the fetch's
   * error is thrown (a write that needs every collection: the duplicate check
   * of a save, the entry an edit or a remove changes).
   */
  async function listCollectionsNow(opts: { skipUnfetched?: boolean } = {}): Promise<StoredCollection[]> {
    const ids = await readRoots();
    const [pdfMetas, contents] = await Promise.all([client.list(kindQuery(ids, 'collection')), listContentsMetas(ids)]);
    const heads = dropTombstoned(pdfMetas.map(metaToCollectionHead).filter((h): h is NonNullable<typeof h> => h !== null));
    const contentsByPdf = new Map(contents.map((c) => [c.collectionId, c]));
    const listed = await Promise.all(heads.map(async (head): Promise<StoredCollection | null> => {
      const file = contentsByPdf.get(head.id);
      if (!file) return null;
      let text: string;
      try { text = await contentsText(file); } catch (e) {
        if (!opts.skipUnfetched) throw e;
        // One unfetched contents file costs only that PDF's songs.
        console.warn('A PDF with many songs was skipped: its contents file could not be fetched.', head.id, e);
        return null;
      }
      const parsed = parseContents(text);
      if (!parsed) {
        console.warn('A PDF with many songs was skipped: its contents file could not be read.', head.id);
        return null;
      }
      return {
        ...head,
        ...(!head.sha256 && parsed.sha256 ? { sha256: parsed.sha256 } : {}),
        ...(!head.pages && parsed.pages ? { pages: parsed.pages } : {}),
        contentsId: file.id, entries: parsed.entries, nextEntry: parsed.nextEntry,
      };
    }));
    return listed.filter((c): c is StoredCollection => c !== null);
  }

  /** The collections a new upload is checked against: listed only when a chart id is minted (its songs' ids are
   *  taken) or the file has a hash (its bytes may be held), and never for a save handed `listed` (a batch makes no
   *  list request per file). A failed listing is warned about and counts none. Either way the shelf's ids
   *  (`takenChartIds`) hold every song the shelf lists. */
  async function collectionsForUpload(input: Pick<PdfUploadInput, 'publisherSlug' | 'sha256'> | undefined): Promise<StoredCollection[]> {
    if (!mintsUploadChartId(input) && !input?.sha256) return [];
    try { return await listCollectionsNow({ skipUnfetched: true }); } catch (e) {
      console.warn('The PDFs with many songs could not be listed; a new upload is checked against the shelf only:', e);
      return [];
    }
  }

  async function findCollection(id: string): Promise<StoredCollection> {
    const c = (await listCollectionsNow()).find((x) => x.id === id);
    if (!c) throw new Error('not found');
    return c;
  }

  /** Writes the whole contents file with these entries, and keeps the cache in step (set only once the write resolves). */
  async function writeEntries(c: StoredCollection, entries: CollectionEntry[], nextEntry: number = c.nextEntry): Promise<StoredCollection> {
    const next = { ...c, entries, nextEntry };
    const text = serializeContents(next);
    const meta = await client.updateContent(c.contentsId, text, JSON_TYPE);
    contentsCache.set(c.contentsId, { updatedAt: meta.modifiedTime ?? '', text });
    return next;
  }

  /**
   * The contents files are found before anything is trashed, so a failed
   * listing leaves the collection whole. Once the PDF is trashed the delete has
   * happened: a contents file that fails to go is warned about, not thrown
   * (it is invisible without its PDF), as `trashSourcesOf` treats sources.
   */
  async function deleteCollectionNow(collectionId: string): Promise<void> {
    const contents = (await listContentsMetas(await readRoots())).filter((c) => c.collectionId === collectionId);
    await trash(collectionId);
    for (const c of contents) {
      contentsCache.delete(c.id);
      try { await trash(c.id); } catch (e) {
        console.warn('A deleted PDF with many songs\' contents file could not be trashed:', e);
      }
    }
  }

  return {
    async listCharts() {
      const charts = await listChartMetas();
      return Promise.all(charts.map(async (c) => (c.format === 'barstock' ? { ...c, content: await textFor(c) } : c)));
    },

    listCollections: () => listCollectionsNow({ skipUnfetched: true }),

    async saveCollection(input) {
      const [charts, collections] = await Promise.all([listChartMetas(), listCollectionsNow()]);
      const held = findCollectionBySha(collections, input.sha256);
      if (held) throw new DuplicateCollectionError(held.title);
      // No PDFs with many songs here: they were checked just above, to keep DuplicateCollectionError.
      const heldChart = findPdfBySha(charts, [], input.sha256);
      if (heldChart) throw new DuplicateBytesError(heldChart.title);
      const { entries, nextEntry } = newCollectionEntries(input, charts, collections);
      const parent = await folder();
      const pdfMeta = await client.createFile(
        { name: chartFileName(input.title, 'pdf-upload'), parents: [parent], appProperties: collectionAppProperties(input.title, input) },
        input.file, PDF,
      );
      const head = metaToCollectionHead(pdfMeta)!;
      const text = serializeContents({ sha256: head.sha256, pages: head.pages, entries, nextEntry });
      let contentsMeta;
      try {
        contentsMeta = await client.createFile(
          { name: contentsFileName(input.title), parents: [parent], appProperties: contentsAppProperties(pdfMeta.id) },
          text, JSON_TYPE,
        );
      } catch (e) {
        // Nothing half-saved: a PDF with no contents file is not left behind.
        try { await trash(pdfMeta.id); } catch (trashErr) {
          console.warn('A PDF with many songs whose contents file failed could not be trashed:', trashErr);
        }
        throw e;
      }
      contentsCache.set(contentsMeta.id, { updatedAt: contentsMeta.modifiedTime ?? '', text });
      return { ...head, contentsId: contentsMeta.id, entries, nextEntry };
    },

    async updateCollectionEntry(collectionId, entryId, details) {
      const c = await findCollection(collectionId);
      return writeEntries(c, withEntryDetails(c.entries, entryId, details));
    },

    async replaceCollectionEntries(collectionId, songs, opts) {
      const [charts, collections] = await Promise.all([listChartMetas(), listCollectionsNow()]);
      const c = collections.find((x) => x.id === collectionId);
      if (!c) throw new Error('not found');
      const mint = chartIdMinter(opts, charts, collections);
      const { entries, nextEntry } = withEditedEntries(c, songs, mint, { writtenFor: c.entries[0]?.writtenFor });
      return writeEntries(c, entries, nextEntry);
    },

    async splitPdfIntoCollection(chartId, songs, opts) {
      const [charts, collections] = await Promise.all([listChartMetas(), listCollectionsNow()]);
      const chart = charts.find((x) => x.id === chartId);
      if (!chart) throw new Error('not found');
      if (chart.format !== 'pdf-upload') throw new Error('not a PDF');
      const mint = chartIdMinter(opts, charts, collections);
      const { entries, nextEntry } = withEditedEntries({ entries: [], nextEntry: 1 }, songs, mint, { writtenFor: chart.writtenFor });
      const pages = validPageCount(opts?.pages) ?? chart.pages;
      const text = serializeContents({ sha256: chart.sha256, pages, entries, nextEntry });
      // The contents file first: a PDF with no contents file is not listed, so a failure here leaves the chart whole.
      const contentsMeta = await client.createFile(
        { name: contentsFileName(chart.title), parents: [await folder()], appProperties: contentsAppProperties(chartId) },
        text, JSON_TYPE,
      );
      let pdfMeta;
      try {
        pdfMeta = await client.updateMeta(chartId, { appProperties: splitAppProperties(opts?.pages) });
      } catch (e) {
        // The flip failed: the chart is still a chart, so the contents file just made is not left behind.
        try { await trash(contentsMeta.id); } catch (trashErr) {
          console.warn('A contents file whose PDF could not be split was not trashed:', trashErr);
        }
        throw e;
      }
      contentsCache.set(contentsMeta.id, { updatedAt: contentsMeta.modifiedTime ?? '', text });
      return { ...metaToCollectionHead(pdfMeta)!, contentsId: contentsMeta.id, entries, nextEntry };
    },

    async removeCollectionEntry(collectionId, entryId) {
      const c = await findCollection(collectionId);
      const entries = withoutEntry(c.entries, entryId);
      if (entries.length === 0) { await deleteCollectionNow(collectionId); return null; }
      return writeEntries(c, entries);
    },

    deleteCollection: (collectionId) => deleteCollectionNow(collectionId),

    async saveBarstockChart(title, content, existingId) {
      const charts = await listChartMetas();
      if (!existingId) return createBarstock(charts, title, content);
      if (findDuplicateTitle(charts, title, existingId, { scoresOnly: true })) throw new DuplicateTitleError(title);
      // An edit keeps the chart's canonical id but its bytes no longer match
      // the imported hash: clear `mfSha256` (null deletes it in Drive), so a
      // later bundle import sees the copy as diverged instead of skipping it
      // or revising over the edit. Drive merges appProperties, so `mfChartId`
      // survives untouched.
      const meta = await client.updateFile(
        existingId,
        { name: chartFileName(title, 'barstock'), appProperties: { ...chartAppProperties(title, 'barstock'), mfSha256: null } },
        content, TEXT,
      );
      const saved = metaToChart(meta)!;
      textCache.set(saved.id, { updatedAt: saved.updatedAt, content });
      return { ...saved, content };
    },

    async saveScoreWithSource(input, opts) {
      const listed = opts?.listed ?? await listChartMetas();
      const chartId = mintUploadChartId(input.title, input, listed, opts?.listed ? [] : await collectionsForUpload(input));
      const chart = await createBarstock(listed, input.title, input.barstock, chartId);
      const { fileName, bytes, sha256 } = input.source;
      try {
        // A fresh ArrayBuffer so a view over a larger buffer uploads only its own bytes.
        await client.createFile(
          { name: fileName, parents: [await folder()], appProperties: sourceAppProperties(chart.id, sha256) },
          new Blob([bytes.slice().buffer as ArrayBuffer]), sourceMimeType(fileName),
        );
        return { chart, sourceKept: true };
      } catch (e) {
        console.warn('A score was saved; its source was not kept:', e);
        return { chart, sourceKept: false };
      }
    },

    async listSources() {
      const [metas, charts] = await Promise.all([readRoots().then((ids) => client.list(sourceQuery(ids))), listChartMetas()]);
      const sources = dropTombstoned(metas.map(metaToSource).filter((s): s is StoredSource => s !== null));
      return liveSources(sources, charts);
    },

    async uploadPdf(title, file, input, opts) {
      const charts = opts?.listed ?? await listChartMetas();
      const collections = opts?.listed ? [] : await collectionsForUpload(input);
      const heldBytes = findPdfBySha(charts, collections, input?.sha256);
      if (heldBytes) throw new DuplicateBytesError(heldBytes.title);
      const clash = findPdfClash(charts, { title, key: input?.key, writtenFor: input?.writtenFor });
      if (clash) throw new DuplicateTitleError(title, clash.sameLabels);
      const chartId = mintUploadChartId(title, input, charts, collections);
      const meta = await client.createFile(
        { name: chartFileName(title, 'pdf-upload'), parents: [await folder()], appProperties: pdfUploadAppProperties(title, input ?? {}, chartId) },
        file, PDF,
      );
      return metaToChart(meta)!;
    },

    async updatePdfDetails(id, details) {
      const charts = await listChartMetas();
      const existing = charts.find((c) => c.id === id);
      if (!existing) throw new Error('not found');
      if (existing.format !== 'pdf-upload') throw new Error('not a PDF');
      const clash = findPdfClash(charts, details, id);
      if (clash) throw new DuplicateTitleError(details.title, clash.sameLabels);
      // Metadata only. Drive merges appProperties, so the hash, chart id and
      // page count are left unnamed and stay; the three detail tags are named,
      // null where the user left one out.
      const meta = await client.updateMeta(id, {
        name: chartFileName(details.title, 'pdf-upload'),
        appProperties: { mfTitle: fitAppPropertyValue('mfTitle', details.title), ...pdfDetailsProperties(details) },
      });
      return metaToChart(meta)!;
    },

    async saveImportedChart({ title, format, bytes, identity, id }, opts) {
      const charts = opts?.listed ?? await listChartMetas();
      if (findDuplicateTitle(charts, title)) throw new DuplicateTitleError(title);
      // A fresh ArrayBuffer so a view over a larger buffer uploads only its own bytes.
      const blob = new Blob([bytes.slice().buffer as ArrayBuffer]);
      const defaultKey = importedDefaultKey(format, bytes);
      const meta = await client.createFile(
        {
          ...(id ? { id } : {}),
          name: chartFileName(title, format), parents: [await folder()], appProperties: chartAppProperties(title, format, { ...identity, defaultKey }),
        },
        blob, format === 'pdf-upload' ? PDF : TEXT,
      );
      const saved = metaToChart(meta)!;
      if (format === 'barstock') {
        const content = new TextDecoder().decode(bytes);
        textCache.set(saved.id, { updatedAt: saved.updatedAt, content });
        return { ...saved, content };
      }
      return saved;
    },

    async updateImportedChart(id, { bytes, identity, title: newTitle }, opts) {
      const charts = opts?.listed ?? await listChartMetas();
      const existing = charts.find((c) => c.id === id);
      if (!existing) throw new Error('not found');
      const title = newTitle ?? existing.title;
      // A title kept is not checked: uploaded PDFs may share it (they differ by key or written for).
      const retitled = chartTitleKey(title) !== chartTitleKey(existing.title);
      if (retitled && findDuplicateTitle(charts, title, id)) throw new DuplicateTitleError(title);
      const { format } = existing;
      const blob = new Blob([bytes.slice().buffer as ArrayBuffer]);
      // Drive merges appProperties, so the hash is written explicitly — the new
      // one, or null to clear a stale one — never left to the merge. A LilyPond
      // chart's key always is: `importedDefaultKey` falls back to 'c', never
      // undefined, so the new bytes' key replaces the old one.
      const defaultKey = importedDefaultKey(format, bytes);
      const meta = await client.updateFile(
        id,
        { name: chartFileName(title, format), appProperties: { ...chartAppProperties(title, format, { ...identity, defaultKey }), mfSha256: identity.sha256 ?? null } },
        blob, format === 'pdf-upload' ? PDF : TEXT,
      );
      const saved = metaToChart(meta)!;
      if (format === 'barstock') {
        const content = new TextDecoder().decode(bytes);
        textCache.set(saved.id, { updatedAt: saved.updatedAt, content });
        return { ...saved, content };
      }
      return saved;
    },

    async readChartNow(id) {
      let meta;
      try { meta = await client.getMeta(id); } catch (e) {
        if (e instanceof DriveError && e.kind === 'not_found') return null;
        throw e;
      }
      const chart = metaToChart(meta);
      // Only an explicit "not trashed" counts: this read guards an overwrite.
      return chart ? { chart, trashed: meta.trashed !== false } : null;
    },

    reserveIds: (count) => client.generateIds(count),

    async setChartIdentity(id, identity) {
      // Metadata only: Drive merges appProperties, so the bytes, title and any
      // property not named here stay as they are.
      await client.updateMeta(id, {
        appProperties: {
          ...(identity.chartId ? { mfChartId: identity.chartId } : {}),
          ...(identity.sha256 ? { mfSha256: identity.sha256 } : {}),
          ...(identity.defaultKey ? { mfDefaultKey: identity.defaultKey } : {}),
        },
      });
    },

    getChartText: (id, opts) => client.getText(id, opts),
    getPdfBlob: (id, opts) => client.getBlob(id, opts),
    deleteChart: async (id) => { textCache.delete(id); await trash(id); await trashSourcesOf(id); },

    async listDrafts() {
      const metas = await client.list(kindQuery(await readRoots(), 'draft'));
      // Filter before the per-file getText fan-out so a tombstoned draft costs no reads.
      const drafts = dropTombstoned(metas.map(metaToDraft).filter((d): d is StoredDraft => d !== null));
      return Promise.all(drafts.map(async (d) => ({ ...d, content: await client.getText(d.id) })));
    },

    async createDraft(content) {
      const title = parseHeaderFields(content).title || 'Untitled';
      const meta = await client.createFile(
        { name: draftFileName(title), parents: [await folder()], appProperties: draftAppProperties(title, 'draft') },
        content, TEXT,
      );
      return { ...(metaToDraft(meta)!), content };
    },

    async updateDraftContent(id, content) {
      const title = parseHeaderFields(content).title || 'Untitled';
      await client.updateFile(id, { name: draftFileName(title), appProperties: { mfTitle: fitAppPropertyValue('mfTitle', title) } }, content, TEXT);
    },

    async setDraftCatalogStatus(id, status, savedChartFileId) {
      await client.updateMeta(id, { appProperties: { mfCatalogStatus: status, ...(savedChartFileId ? { mfChartId: savedChartFileId } : {}) } });
    },

    deleteDraft: (id) => trash(id),
  };
}
