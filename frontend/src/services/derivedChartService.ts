import { collection, doc, getDoc, getDocs, limit, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import { IS_E2E } from '@/e2e/seam';
import {
  derivedChartLookupKey,
  parseDerivedChartDoc,
  type DerivedChart,
  type DerivedChartLookup,
} from '@/utils/derivedChart';

/** #267 P3. Written only by tools/materialize_barstock_derived.py (Admin SDK);
 *  clients read. See docs/archive.md for the doc shape. */
export const DERIVED_CHARTS_COLLECTION = 'derivedCharts';

// One in-flight/settled lookup per song for the tab's lifetime. Derived charts
// change only when the pipeline reruns, and most songs have none — re-querying
// on every viewer open would spend a round trip to learn "still nothing".
const cache = new Map<string, Promise<DerivedChart | null>>();

async function runLookup(lookup: DerivedChartLookup): Promise<DerivedChart | null> {
  if (lookup.kind === 'doc') {
    const snap = await getDoc(doc(db, DERIVED_CHARTS_COLLECTION, lookup.docId));
    return snap.exists() ? parseDerivedChartDoc(snap.id, snap.data()) : null;
  }
  if (lookup.kind === 'query') {
    const snap = await getDocs(query(
      collection(db, DERIVED_CHARTS_COLLECTION),
      where('sourceTitle', '==', lookup.sourceTitle),
      limit(1),
    ));
    const first = snap.docs[0];
    return first ? parseDerivedChartDoc(first.id, first.data()) : null;
  }
  return null;
}

/**
 * Fetch a song's derived chart, or null when it has none. Never rejects — the
 * switcher is an extra affordance, so an offline read or a missing doc just
 * leaves it hidden.
 */
export function fetchDerivedChart(lookup: DerivedChartLookup): Promise<DerivedChart | null> {
  // e2e runs against mocked /api routes with no Firestore behind it.
  if (lookup.kind === 'skip' || IS_E2E) return Promise.resolve(null);

  const key = derivedChartLookupKey(lookup);
  const cached = cache.get(key);
  if (cached) return cached;

  const pending = runLookup(lookup).catch((err) => {
    // Don't cache a failure — a transient offline read would otherwise hide
    // the chart for the rest of the session.
    cache.delete(key);
    console.warn('[derivedChart] lookup failed', err);
    return null;
  });
  cache.set(key, pending);
  return pending;
}

/** Test seam — drops the module-level lookup cache. */
export function clearDerivedChartCache(): void {
  cache.clear();
}
