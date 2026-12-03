/**
 * One read of `catalogMeta/current` for its chart-options registry. Only
 * chartOptionsRegistry.ts reaches this, through a dynamic import(), so a test
 * that imports the registry module never loads src/firebase.ts.
 */
import { doc, getDoc } from 'firebase/firestore';
import { db } from '@/firebase';
import type { ChartOptionsRegistry } from '@/types/catalog';
import {
  CATALOG_META_COLLECTION,
  CATALOG_META_DOC,
  catalogMetaFromDoc,
} from '@/hooks/catalogMetaLogic';

/** The doc's registry, or null when the doc is missing or its registry is not usable. */
export async function readCatalogMetaRegistry(): Promise<ChartOptionsRegistry | null> {
  const snap = await getDoc(doc(db, CATALOG_META_COLLECTION, CATALOG_META_DOC));
  return snap.exists() ? catalogMetaFromDoc(snap.data()).registry : null;
}
