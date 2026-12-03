/**
 * The two Firestore listeners the catalog is read from when VITE_CATALOG_SOURCE is
 * `firestore`: `publishedSongs` (the rows) and `catalogMeta/current` (Include
 * versions and the chart-options registry). A thin shell: it maps snapshots with
 * the pure logic and hands the result to its caller; status, timing and cache
 * rules live in hooks/firestoreCatalogLogic.ts.
 *
 * Takes the Firestore as an argument and imports `firebase/firestore` only, never
 * `@/firebase`, so a test that imports this file never reaches the app's Firebase init.
 */
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import type { Firestore, FirestoreError } from 'firebase/firestore';
import type { SongSummary } from '@/types/catalog';
import { snapshotToCatalogRows } from '@/hooks/catalogRowLogic';
import {
  CATALOG_META_COLLECTION,
  CATALOG_META_DOC,
  catalogMetaFromDoc,
  type MetaSnapshot,
} from '@/hooks/catalogMetaLogic';

export interface CatalogRowsSnapshot {
  fromCache: boolean;
  /** null: this snapshot changed no doc (metadata only), so there is nothing new to map. */
  rows: SongSummary[] | null;
}

export interface FirestoreCatalogHandlers {
  onRows(snapshot: CatalogRowsSnapshot): void;
  onRowsError(error: FirestoreError): void;
  onMeta(snapshot: MetaSnapshot): void;
  onMetaError(error: FirestoreError): void;
}

/** Opens both listeners; the returned function closes both. */
export function subscribeFirestoreCatalog(db: Firestore, handlers: FirestoreCatalogHandlers): () => void {
  // The route's audience filter (app.py get_catalog), and the same query as useCatalog's listener.
  const rowsQuery = query(
    collection(db, 'publishedSongs'),
    where('audiences', 'array-contains', 'public'),
  );

  let first = true;
  const unsubRows = onSnapshot(
    rowsQuery,
    { includeMetadataChanges: true },
    (snap) => {
      const isFirst = first;
      first = false;
      let snapshot: CatalogRowsSnapshot;
      try {
        // snap.docs is in document id order, which is the route's stream order; the
        // mapper's sort is stable, so ties keep it. Do not reorder here.
        const rows = isFirst || snap.docChanges().length > 0
          ? snapshotToCatalogRows(snap.docs.map((d) => d.data()))
          : null;
        snapshot = { fromCache: snap.metadata.fromCache, rows };
      } catch (err) {
        // The SDK does not route an observer's exception to the error callback;
        // without this an unmappable doc would leave the catalog loading forever.
        console.warn('[catalog] a publishedSongs snapshot could not be mapped', err);
        handlers.onRowsError(err as FirestoreError);
        return;
      }
      handlers.onRows(snapshot);
    },
    handlers.onRowsError,
  );

  const unsubMeta = onSnapshot(
    doc(db, CATALOG_META_COLLECTION, CATALOG_META_DOC),
    { includeMetadataChanges: true },
    (snap) => {
      const exists = snap.exists();
      handlers.onMeta({
        exists,
        fromCache: snap.metadata.fromCache,
        meta: exists ? catalogMetaFromDoc(snap.data()) : null,
      });
    },
    handlers.onMetaError,
  );

  return () => {
    unsubRows();
    unsubMeta();
  };
}
