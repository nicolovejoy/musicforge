import {
  MIRROR_PDF_MAX_ENTRIES, carriedPdf, filledScore, orderByPristineThenKey, pdfHeadOf, pdfsToEvict, pinnedPdf, saveFailureOf,
  type MirrorHead, type MirroredInclude, type MirroredPdf, type MirroredScore, type PdfHead,
} from './scoreMirrorLogic';
import type { KeptChartsRecord, KeptCollectionsRecord } from './keptListingLogic';
import { parseCoreForm, type CoreForm } from '@/lib/coreForm';

export { MIRROR_PDF_MAX_ENTRIES, saveFailureOf } from './scoreMirrorLogic';
export type { MirrorHead, MirroredInclude, MirroredPdf, MirroredScore, PdfHead } from './scoreMirrorLogic';
export { planMirrorSync, mirrorKeyOf, PENDING_TTL_MS, RELEASE_KEY_PREFIX, releaseKeyOf, isReleaseKey } from './scoreMirrorLogic';

export interface ScoreFieldMerge {
  key: string;
  version: string;
  fields: Pick<MirroredScore, 'baseOctave' | 'release' | 'includeVersion'>;
}

const mergedScore = (u: ScoreFieldMerge, stored: MirroredScore | undefined): MirroredScore | null =>
  stored && stored.version === u.version ? { ...stored, ...u.fields } : null;

/** A write that lands only while the key is still as the caller saw it. */
export interface GuardedScoreWrite {
  score: MirroredScore;
  /** What the caller saw under `score.key`: null when it was absent. */
  prior: { version: string; updatedAt: string } | null;
}

const sameAs = (stored: MirroredScore, v: { version: string; updatedAt: string }) =>
  stored.version === v.version && stored.updatedAt === v.updatedAt;

/**
 * Still as the caller saw it, or holding the write's own version and updatedAt
 * (identical bytes a sync stored in the gap: the write still lands, so its
 * bundle fields do).
 */
const stillAsSeen = (w: GuardedScoreWrite, stored: MirroredScore | undefined): boolean =>
  !stored ? w.prior === null : (w.prior !== null && sameAs(stored, w.prior)) || sameAs(stored, w.score);

export interface ScoreMirror {
  getScore(key: string): Promise<MirroredScore | undefined>;
  /** Every mirrored copy of a chart id: pristine copies (non-empty version) first, then by key. */
  findByChartId(chartId: string): Promise<readonly MirroredScore[]>;
  putScores(scores: readonly MirroredScore[]): Promise<void>;
  /**
   * Put each score in one transaction, only if its key is still as `prior`
   * says (absent, or the same version and updatedAt) or already holds the
   * score's own version and updatedAt: a score a sync rewrote to other bytes
   * or dropped meanwhile is left alone. Resolves with the keys left alone.
   */
  putScoresIfUnchanged(writes: readonly GuardedScoreWrite[]): Promise<readonly string[]>;
  /**
   * The Drive fill's write (filledScore over the copy held): read and written
   * in one step, so a bundle import's write of the same file is never lost
   * between the two.
   */
  fillScore(score: MirroredScore): Promise<void>;
  /**
   * Merge bundle fields into scores in one transaction, each only if its stored
   * `version` still equals `version` (the one the caller read): a score a sync
   * rewrote meanwhile, or deleted, is left untouched. Resolves with how many
   * merges were applied (0 when the transaction fails or there is no IndexedDB).
   */
  mergeScoreFields(updates: readonly ScoreFieldMerge[]): Promise<number>;
  deleteScores(keys: readonly string[]): Promise<void>;
  listHeads(): Promise<readonly MirrorHead[]>;
  getInclude(includeVersion: string): Promise<MirroredInclude | undefined>;
  putInclude(set: MirroredInclude): Promise<void>;
  getPdf(fileId: string): Promise<MirroredPdf | undefined>;
  /** Write a PDF under the 40-file eviction. A record with no `pinnedAt` over a saved copy keeps its mark and title (carriedPdf). */
  putPdf(pdf: MirroredPdf): Promise<void>;
  /** Drop a kept PDF (its Drive file is gone); resolves when none is held. */
  deletePdf(fileId: string): Promise<void>;
  /**
   * Write a PDF as given (the caller sets `pinnedAt`) under the same eviction
   * as putPdf. Never throws: 'quota' when the browser refused for space,
   * 'failed' for any other error or with no IndexedDB.
   */
  savePdf(pdf: MirroredPdf): Promise<'saved' | 'quota' | 'failed'>;
  /**
   * Mark a held copy as saved offline, without rewriting its bytes. False only
   * when no copy is held (or there is no IndexedDB); a copy already marked keeps
   * its `pinnedAt`. An IndexedDB mirror REJECTS on a storage failure, so a
   * caller never reports a copy as saved when the mark did not land: classify
   * the rejection with `saveFailureOf`.
   */
  pinPdf(fileId: string, title: string, now?: number): Promise<boolean>;
  /**
   * Drop these kept PDFs. With `keepSaved`, a copy that is marked saved offline
   * (`pinnedAt`) when the delete runs is left in place: the check and the delete
   * are one step, so a copy saved after the caller listed it survives.
   */
  deletePdfs(fileIds: readonly string[], opts?: { keepSaved?: boolean }): Promise<void>;
  /**
   * Every kept PDF without its blob. `[]` for an empty store or no IndexedDB;
   * an IndexedDB mirror rejects on a storage failure (so a caller can tell
   * "no PDFs" from "could not read"), as the in-memory one never fails.
   */
  listPdfHeads(): Promise<readonly PdfHead[]>;
  /**
   * The last good Drive listing, the two stored records raw (the caller
   * validates them): `{}` on failure, no IndexedDB or nothing stored.
   */
  getKeptListing(): Promise<{ charts?: unknown; collections?: unknown }>;
  /** Replace the stored record of the same kind (its `key`). */
  putKeptListing(record: KeptChartsRecord | KeptCollectionsRecord): Promise<void>;
  clearKeptListing(): Promise<void>;
  /** A Core's form file, keyed by `coreSha256`. Read back through parseCoreForm: a stored record that is not a form reads as undefined. */
  getForm(coreSha256: string): Promise<CoreForm | undefined>;
  putForms(forms: readonly CoreForm[]): Promise<void>;
  /** Every held form's `coreSha256`. */
  listFormKeys(): Promise<readonly string[]>;
  deleteForms(coreSha256s: readonly string[]): Promise<void>;
  /**
   * The same reads and merge, except that a storage failure rejects where the
   * plain method resolves with its empty answer. For a caller that must tell
   * "nothing there" from "could not read" (the stamp pass, #916). A score the
   * merge leaves alone for its version is still no failure. Absent on a mirror
   * whose plain methods already reject (InMemoryScoreMirror).
   */
  readonly strict?: Pick<ScoreMirror, 'listHeads' | 'getScore' | 'mergeScoreFields'>;
}

const headOf = (s: MirroredScore): MirrorHead => ({
  key: s.key, fileId: s.fileId, version: s.version, updatedAt: s.updatedAt,
  ...(s.pendingSince ? { pendingSince: s.pendingSince } : {}),
  ...(s.includeVersion ? { includeVersion: s.includeVersion } : {}),
});

export class InMemoryScoreMirror implements ScoreMirror {
  private scores = new Map<string, MirroredScore>();
  private includes = new Map<string, MirroredInclude>();
  private pdfs = new Map<string, MirroredPdf>();
  private forms = new Map<string, CoreForm>();
  private listing = new Map<string, KeptChartsRecord | KeptCollectionsRecord>();
  async getScore(key: string) { return this.scores.get(key); }
  async findByChartId(chartId: string) {
    return orderByPristineThenKey([...this.scores.values()].filter(s => s.chartId === chartId));
  }
  async putScores(scores: readonly MirroredScore[]) { for (const s of scores) this.scores.set(s.key, s); }
  async putScoresIfUnchanged(writes: readonly GuardedScoreWrite[]) {
    const skipped: string[] = [];
    for (const w of writes) {
      if (stillAsSeen(w, this.scores.get(w.score.key))) this.scores.set(w.score.key, w.score);
      else skipped.push(w.score.key);
    }
    return skipped;
  }
  async fillScore(score: MirroredScore) { this.scores.set(score.key, filledScore(score, this.scores.get(score.key))); }
  async mergeScoreFields(updates: readonly ScoreFieldMerge[]) {
    let applied = 0;
    for (const u of updates) {
      const next = mergedScore(u, this.scores.get(u.key));
      if (next) { this.scores.set(u.key, next); applied++; }
    }
    return applied;
  }
  async deleteScores(keys: readonly string[]) { for (const k of keys) this.scores.delete(k); }
  async listHeads() { return [...this.scores.values()].map(headOf); }
  async getInclude(v: string) { return this.includes.get(v); }
  async putInclude(set: MirroredInclude) { this.includes.set(set.includeVersion, set); }
  async getPdf(fileId: string) { return this.pdfs.get(fileId); }
  async putPdf(pdf: MirroredPdf) {
    this.pdfs.set(pdf.fileId, carriedPdf(pdf, this.pdfs.get(pdf.fileId)));
    for (const id of pdfsToEvict([...this.pdfs.values()], MIRROR_PDF_MAX_ENTRIES)) this.pdfs.delete(id);
  }
  async savePdf(pdf: MirroredPdf) { await this.putPdf(pdf); return 'saved' as const; }
  async pinPdf(fileId: string, title: string, now: number = Date.now()) {
    const held = this.pdfs.get(fileId);
    if (!held) return false;
    this.pdfs.set(fileId, pinnedPdf(held, title, now));
    return true;
  }
  async deletePdf(fileId: string) { this.pdfs.delete(fileId); }
  async deletePdfs(fileIds: readonly string[], opts?: { keepSaved?: boolean }) {
    for (const id of fileIds) {
      if (opts?.keepSaved && this.pdfs.get(id)?.pinnedAt !== undefined) continue;
      this.pdfs.delete(id);
    }
  }
  async listPdfHeads() { return [...this.pdfs.values()].map(pdfHeadOf); }
  async getKeptListing() {
    return { charts: this.listing.get('charts'), collections: this.listing.get('collections') };
  }
  async putKeptListing(record: KeptChartsRecord | KeptCollectionsRecord) { this.listing.set(record.key, record); }
  async clearKeptListing() { this.listing.clear(); }
  async getForm(coreSha256: string) { return parseCoreForm(this.forms.get(coreSha256)) ?? undefined; }
  async putForms(forms: readonly CoreForm[]) { for (const f of forms) this.forms.set(f.coreSha256, f); }
  async listFormKeys() { return [...this.forms.keys()]; }
  async deleteForms(coreSha256s: readonly string[]) { for (const k of coreSha256s) this.forms.delete(k); }
}

const STORES = [['scores', 'key'], ['includes', 'includeVersion'], ['pdfs', 'fileId']] as const;

function openDb(name: string): Promise<IDBDatabase | undefined> {
  return new Promise(resolve => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(undefined);
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => {
        for (const [store, keyPath] of STORES) {
          if (!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store, { keyPath });
        }
        // Version 1 is live for nobody yet, so the index joins version 1.
        const scores = req.transaction?.objectStore('scores');
        if (scores && !scores.indexNames.contains('chartId')) scores.createIndex('chartId', 'chartId');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(undefined);
      req.onblocked = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

/**
 * The forms database and the listing database: each a further database, not a
 * version bump of the mirror's, because a tab on the old build holds the mirror
 * open at version 1 and would block the upgrade.
 */
function openSideDb(name: string, store: string, keyPath: string): Promise<IDBDatabase | undefined> {
  return new Promise(resolve => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(undefined);
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store, { keyPath });
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };
      req.onerror = () => resolve(undefined);
      req.onblocked = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

const openFormsDb = (name: string) => openSideDb(name, 'forms', 'coreSha256');
const openListingDb = (name: string) => openSideDb(name, 'listing', 'key');

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/** Opens lazily; never throws at call time. With no IndexedDB every method is a no-op. */
export function createScoreMirror(dbName = 'musicforge-mirror'): ScoreMirror {
  const dbPromise = openDb(dbName);
  // Opened on the first call of a forms method, not when the mirror is created.
  let formsDbPromise: Promise<IDBDatabase | undefined> | undefined;
  const withFormsDb = async <T>(op: string, fallback: T, run: (db: IDBDatabase) => Promise<T>): Promise<T> => {
    const db = await (formsDbPromise ??= openFormsDb(`${dbName}-forms`));
    if (!db) return fallback;
    try {
      return await run(db);
    } catch (err) {
      console.warn(`Score mirror ${op} failed:`, err);
      return fallback;
    }
  };
  // The Drive listing's database, opened the same way on the first listing call.
  let listingDbPromise: Promise<IDBDatabase | undefined> | undefined;
  const withListingDb = async <T>(op: string, fallback: T, run: (db: IDBDatabase) => Promise<T>): Promise<T> => {
    const db = await (listingDbPromise ??= openListingDb(`${dbName}-listing`));
    if (!db) return fallback;
    try {
      return await run(db);
    } catch (err) {
      console.warn(`Score mirror ${op} failed:`, err);
      return fallback;
    }
  };
  const withDb = async <T>(op: string, fallback: T, run: (db: IDBDatabase) => Promise<T>): Promise<T> => {
    const db = await dbPromise;
    if (!db) return fallback;
    try {
      return await run(db);
    } catch (err) {
      console.warn(`Score mirror ${op} failed:`, err);
      return fallback;
    }
  };
  // With no IndexedDB the fallback, as withDb; a failure rejects.
  const strictly = async <T>(fallback: T, run: (db: IDBDatabase) => Promise<T>): Promise<T> => {
    const db = await dbPromise;
    return db ? run(db) : fallback;
  };
  // The write of putPdf and savePdf: put, then evict what the cap leaves over (never a saved copy).
  // A record with no mark reads the held one in the same transaction and carries its mark and
  // title (carriedPdf), so no putPdf can unpin a copy, whatever the caller read before.
  const putAndEvict = async (tx: IDBTransaction, pdf: MirroredPdf): Promise<void> => {
    const store = tx.objectStore('pdfs');
    const held = pdf.pinnedAt === undefined ? await wrap<MirroredPdf | undefined>(store.get(pdf.fileId)) : undefined;
    store.put(carriedPdf(pdf, held));
    const all = await wrap<MirroredPdf[]>(store.getAll());
    for (const id of pdfsToEvict(all, MIRROR_PDF_MAX_ENTRIES)) store.delete(id);
    await done(tx);
  };
  const getScore = (key: string) => (db: IDBDatabase) =>
    wrap<MirroredScore | undefined>(db.transaction('scores').objectStore('scores').get(key));
  const listHeads = async (db: IDBDatabase): Promise<readonly MirrorHead[]> =>
    (await wrap<MirroredScore[]>(db.transaction('scores').objectStore('scores').getAll())).map(headOf);
  const mergeScoreFields = (updates: readonly ScoreFieldMerge[]) => async (db: IDBDatabase) => {
    // One readwrite transaction: compare and write cannot interleave with a sync's fill.
    const tx = db.transaction('scores', 'readwrite');
    const store = tx.objectStore('scores');
    let applied = 0;
    for (const u of updates) {
      const next = mergedScore(u, await wrap<MirroredScore | undefined>(store.get(u.key)));
      if (next) { store.put(next); applied++; }
    }
    await done(tx);
    return applied;
  };
  return {
    strict: {
      getScore: key => strictly(undefined, getScore(key)),
      listHeads: () => strictly<readonly MirrorHead[]>([], listHeads),
      mergeScoreFields: updates => strictly(0, mergeScoreFields(updates)),
    },
    getScore: key => withDb('getScore', undefined, getScore(key)),
    putScores: scores => withDb('putScores', undefined, async db => {
      const tx = db.transaction('scores', 'readwrite');
      for (const s of scores) tx.objectStore('scores').put(s);
      await done(tx);
    }),
    putScoresIfUnchanged: writes => withDb<readonly string[]>('putScoresIfUnchanged', [], async db => {
      // One readwrite transaction: compare and write cannot interleave with a sync's fill or drop.
      const tx = db.transaction('scores', 'readwrite');
      const store = tx.objectStore('scores');
      const skipped: string[] = [];
      for (const w of writes) {
        if (stillAsSeen(w, await wrap<MirroredScore | undefined>(store.get(w.score.key)))) store.put(w.score);
        else skipped.push(w.score.key);
      }
      await done(tx);
      return skipped;
    }),
    fillScore: score => withDb('fillScore', undefined, async db => {
      // One readwrite transaction: IndexedDB runs no other write to the store in between.
      const tx = db.transaction('scores', 'readwrite');
      const store = tx.objectStore('scores');
      const prior = await wrap<MirroredScore | undefined>(store.get(score.key));
      store.put(filledScore(score, prior));
      await done(tx);
    }),
    mergeScoreFields: updates => withDb('mergeScoreFields', 0, mergeScoreFields(updates)),
    deleteScores: keys => withDb('deleteScores', undefined, async db => {
      const tx = db.transaction('scores', 'readwrite');
      for (const k of keys) tx.objectStore('scores').delete(k);
      await done(tx);
    }),
    findByChartId: chartId => withDb<readonly MirroredScore[]>('findByChartId', [], async db =>
      orderByPristineThenKey(await wrap<MirroredScore[]>(
        db.transaction('scores').objectStore('scores').index('chartId').getAll(chartId)))),
    listHeads: () => withDb<readonly MirrorHead[]>('listHeads', [], listHeads),
    getInclude: v => withDb('getInclude', undefined, db =>
      wrap<MirroredInclude | undefined>(db.transaction('includes').objectStore('includes').get(v))),
    putInclude: set => withDb('putInclude', undefined, async db => {
      const tx = db.transaction('includes', 'readwrite');
      tx.objectStore('includes').put(set);
      await done(tx);
    }),
    getPdf: fileId => withDb('getPdf', undefined, db =>
      wrap<MirroredPdf | undefined>(db.transaction('pdfs').objectStore('pdfs').get(fileId))),
    putPdf: pdf => withDb('putPdf', undefined, db => putAndEvict(db.transaction('pdfs', 'readwrite'), pdf)),
    savePdf: async pdf => {
      // Not through withDb, which swallows the error: quota can arrive as the
      // thrown error, the request's error or the transaction's error on abort.
      let tx: IDBTransaction | undefined;
      try {
        const db = await dbPromise;
        if (!db) return 'failed';
        tx = db.transaction('pdfs', 'readwrite');
        await putAndEvict(tx, pdf);
        return 'saved';
      } catch (err) {
        // An abort fails the pending getAll with an AbortError, so the cause is on the transaction.
        const failure = saveFailureOf(tx?.error) === 'quota' ? 'quota' : saveFailureOf(err);
        console.warn(`Score mirror savePdf failed (${failure}):`, err);
        return failure;
      }
    },
    pinPdf: (fileId, title, now = Date.now()) => strictly(false, async db => {
      // One readwrite transaction: read and put cannot interleave with another write.
      const tx = db.transaction('pdfs', 'readwrite');
      const store = tx.objectStore('pdfs');
      const held = await wrap<MirroredPdf | undefined>(store.get(fileId));
      if (held) store.put(pinnedPdf(held, title, now));
      await done(tx);
      return held !== undefined;
    }),
    deletePdfs: (fileIds, opts) => withDb('deletePdfs', undefined, async db => {
      // One readwrite transaction: with keepSaved, each record's pinnedAt is read and the
      // delete follows in the same step, so a Save offline that lands first is respected.
      const tx = db.transaction('pdfs', 'readwrite');
      const store = tx.objectStore('pdfs');
      for (const id of fileIds) {
        if (opts?.keepSaved) {
          const held = await wrap<MirroredPdf | undefined>(store.get(id));
          if (held?.pinnedAt !== undefined) continue;
        }
        store.delete(id);
      }
      await done(tx);
    }),
    deletePdf: fileId => withDb('deletePdf', undefined, async db => {
      const tx = db.transaction('pdfs', 'readwrite');
      tx.objectStore('pdfs').delete(fileId);
      await done(tx);
    }),
    listPdfHeads: () => strictly<readonly PdfHead[]>([], async db => {
      // A cursor, so no caller holds every blob at once.
      const tx = db.transaction('pdfs');
      const heads: PdfHead[] = [];
      await new Promise<void>((resolve, reject) => {
        const req = tx.objectStore('pdfs').openCursor();
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) return resolve();
          heads.push(pdfHeadOf(cursor.value as MirroredPdf));
          cursor.continue();
        };
      });
      return heads;
    }),
    getKeptListing: () => withListingDb<{ charts?: unknown; collections?: unknown }>('getKeptListing', {}, async db => {
      const store = db.transaction('listing').objectStore('listing');
      const [charts, collections] = await Promise.all([wrap<unknown>(store.get('charts')), wrap<unknown>(store.get('collections'))]);
      return { charts, collections };
    }),
    putKeptListing: record => withListingDb('putKeptListing', undefined, async db => {
      const tx = db.transaction('listing', 'readwrite');
      tx.objectStore('listing').put(record);
      await done(tx);
    }),
    clearKeptListing: () => withListingDb('clearKeptListing', undefined, async db => {
      const tx = db.transaction('listing', 'readwrite');
      tx.objectStore('listing').clear();
      await done(tx);
    }),
    getForm: coreSha256 => withFormsDb('getForm', undefined, async db =>
      parseCoreForm(await wrap<unknown>(db.transaction('forms').objectStore('forms').get(coreSha256))) ?? undefined),
    putForms: forms => withFormsDb('putForms', undefined, async db => {
      const tx = db.transaction('forms', 'readwrite');
      for (const f of forms) tx.objectStore('forms').put(f);
      await done(tx);
    }),
    listFormKeys: () => withFormsDb<readonly string[]>('listFormKeys', [], async db =>
      (await wrap<IDBValidKey[]>(db.transaction('forms').objectStore('forms').getAllKeys())).map(String)),
    deleteForms: coreSha256s => withFormsDb('deleteForms', undefined, async db => {
      const tx = db.transaction('forms', 'readwrite');
      for (const k of coreSha256s) tx.objectStore('forms').delete(k);
      await done(tx);
    }),
  };
}
