import { useCallback, useEffect, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { db } from '@/firebase';
import type { Instrument } from '@/types/catalog';
import { trailingDebounce } from '@/utils/debounce';
import { getCachedCatalog, putCachedCatalog } from '@/services/catalogCache';
import { subscribeFirestoreCatalog } from '@/services/firestoreCatalogSource';
import { metaVerdict } from './catalogMetaLogic';
import {
  CACHE_GRACE_MS,
  LATER_SNAPSHOT_DEBOUNCE_MS,
  firestoreCatalogStatus,
  firestoreSourceReducer,
  initialFirestoreSourceState,
  needsFallbackCopy,
  rowsToApply,
  shouldWriteCopy,
  shownCatalog,
  snapshotApplyTiming,
  stateFor,
  type FirestoreCatalogSignals,
  type IncomingRows,
  type SnapshotSource,
} from './firestoreCatalogLogic';
import type { CatalogSourceState } from './useApiCatalogSource';

function subscribeOnline(onChange: () => void): () => void {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

function noop(): void {}

function subscribeNothing(): () => void {
  return noop;
}

/**
 * The catalog from Firestore (VITE_CATALOG_SOURCE `firestore`): the rows from
 * the publishedSongs listener, the providers from catalogMeta/current. A thin
 * shell over firestoreCatalogLogic.ts, which makes every decision. One
 * subscription per signed-in uid and Retry; state from an older subscription
 * is never shown (`stateFor`). A meta doc the server says is missing, or a
 * meta listener error, calls `onRouteFallback` once (spec 2.2 item 5).
 */
export function useFirestoreCatalogSource(
  instrument: Instrument | null | undefined,
  { enabled, uid, onRouteFallback }: { enabled: boolean; uid: string | null; onRouteFallback: () => void },
): CatalogSourceState {
  const active = enabled && !!instrument && !!uid;
  const [attempt, setAttempt] = useState(0);
  const [retryKey, setRetryKey] = useState<string | null>(null);
  // Every subscription gets a fresh key: going off (sign-out, no instrument)
  // bumps the attempt, so coming back with the same uid never inherits the
  // old session's rows, error or grace from the reducer. Adjusted during
  // render, not in an effect.
  const [wasActive, setWasActive] = useState(active);
  if (wasActive !== active) {
    setWasActive(active);
    if (!active) setAttempt((n) => n + 1);
  }
  const subKey = active ? `${uid}|${attempt}` : 'off';
  const [state, dispatch] = useReducer(firestoreSourceReducer, 'off', initialFirestoreSourceState);
  const view = stateFor(state, subKey);

  // Switched off (the `api` setting), connectivity changes do not re-render the host.
  const online = useSyncExternalStore(enabled ? subscribeOnline : subscribeNothing, () => navigator.onLine, () => true);

  // Held in a ref so a new callback identity does not re-subscribe.
  const routeFallback = useRef(onRouteFallback);
  useEffect(() => {
    routeFallback.current = onRouteFallback;
  }, [onRouteFallback]);

  useEffect(() => {
    if (!active) return;
    console.info('[catalog] reading publishedSongs from Firestore');
    let live = true;
    let applied: SnapshotSource = 'none';
    let pending: IncomingRows | null = null;
    let routed = false;

    const apply = (incoming: IncomingRows) => {
      dispatch({ type: 'rows', key: subKey, fromCache: incoming.fromCache, rows: rowsToApply(incoming, pending) });
      applied = incoming.fromCache ? 'cache' : 'server';
      pending = null;
    };
    const later = trailingDebounce(() => {
      if (pending) apply(pending);
    }, LATER_SNAPSHOT_DEBOUNCE_MS);
    const grace = setTimeout(() => dispatch({ type: 'grace', key: subKey }), CACHE_GRACE_MS);

    const toRoute = (reason: string) => {
      if (routed) return;
      routed = true;
      console.warn(`[catalog] ${reason}; using /api/v2/catalog for this session`);
      routeFallback.current();
    };

    const unsubscribe = subscribeFirestoreCatalog(db, {
      onRows(s) {
        if (!live) return;
        if (snapshotApplyTiming(applied, s) === 'now') {
          later.cancel();
          apply(s);
        } else {
          pending = s;
          later.call();
        }
      },
      onRowsError(err) {
        if (!live) return;
        console.warn('[catalog] publishedSongs listener failed:', err.code);
        later.cancel();
        dispatch({ type: 'rowsError', key: subKey });
      },
      onMeta(m) {
        if (!live) return;
        const verdict = metaVerdict(m);
        if (verdict === 'use' && m.meta?.providers) {
          dispatch({ type: 'metaProviders', key: subKey, providers: m.meta.providers });
        } else if (verdict === 'route') {
          toRoute('no catalogMeta/current from the server');
        }
      },
      onMetaError(err) {
        if (!live) return;
        toRoute(`catalogMeta/current listener failed (${err.code})`);
      },
    });

    return () => {
      live = false;
      clearTimeout(grace);
      later.cancel();
      unsubscribe();
    };
  }, [active, subKey, uid]);

  const signals: FirestoreCatalogSignals = {
    latest: view.latest,
    latestRows: view.rows.length,
    error: view.error,
    online,
    graceElapsed: view.graceElapsed,
    copy: view.copyRead,
    // The meta doc's only; the copy's providers never count (they must not lead to a copy write).
    providersKnown: view.metaProviders !== undefined,
  };
  // `active` too: a source that is switched off reads nothing.
  const needs = active && needsFallbackCopy(signals);

  useEffect(() => {
    if (!needs) return;
    let live = true;
    void getCachedCatalog().then((copy) => {
      if (live) dispatch({ type: 'copyRead', key: subKey, copy });
    });
    return () => {
      live = false;
    };
  }, [needs, subKey]);

  useEffect(() => {
    if (!shouldWriteCopy({ latest: view.latest, error: view.error, providers: view.metaProviders })) return;
    void putCachedCatalog({ songs: view.rows, providers: view.metaProviders });
  }, [view.rows, view.latest, view.error, view.metaProviders]);

  const retry = useCallback(async () => {
    setAttempt((n) => n + 1);
    setRetryKey(`${uid}|${attempt + 1}`);
  }, [uid, attempt]);
  const retrying = retryKey === subKey && view.latest === 'none' && !view.error && !view.graceElapsed;

  return {
    ...shownCatalog({ latest: view.latest, rows: view.rows, copy: view.copy, metaProviders: view.metaProviders }),
    status: firestoreCatalogStatus(signals),
    retry,
    retrying,
  };
}
