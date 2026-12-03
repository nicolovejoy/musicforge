// The Firestore streams and the identities lookup behind the usage dashboard
// and the person view (#542). Extracted from UsageDashboard.tsx so the person
// view's own 30d stream is the same code, not a second copy.
import { useEffect, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  Timestamp,
  where,
  type QuerySnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../firebase';
import { API_BASE } from '../services/apiBase';
import { normalizeTelemetryDoc, type ClientErrorDoc, type GroupNames, type TelemetryDoc } from './usageDashboardLogic';

export interface TelemetryStream {
  docs: TelemetryDoc[];
  /** First snapshot has arrived. */
  loaded: boolean;
  failed: boolean;
  /** The raw error message from the listener's error callback, so a
   *  regression like the limit going over Firestore's cap is visible instead
   *  of silently masked by the cache. */
  errorDetail: string | undefined;
  /** Unfiltered size of the last page — the cap check needs the number
   *  Firestore returned, not the number `keep` let through. */
  rawCount: number;
  updatedAt: Date | null;
}

/**
 * A windowed `telemetry` subscription. The range `where` and the `orderBy`
 * are on the SAME field, so this is served by the single-field index and
 * never demands a composite one. `limit` stays as a safety ceiling; the
 * caller re-filters client-side against a ticking `now`.
 *
 * The window start is captured ONCE per subscription rather than derived
 * from a minute-ticking clock — as a dep, that would tear down and re-open
 * the Firestore stream every 60 seconds. On a long-lived session the query
 * therefore covers slightly more than the window; the client-side filter is
 * what keeps the *displayed* window a true rolling one.
 *
 * `keep` must be a stable function (module-level): it is a dependency, and
 * an inline lambda would re-subscribe on every render. Event filtering is
 * client-side — a `where('event', 'in', …)` would demand a composite index.
 */
export function useTelemetryStream(opts: {
  enabled: boolean;
  windowMs: number;
  limit: number;
  keep?: (doc: TelemetryDoc) => boolean;
}): TelemetryStream {
  const { enabled, windowMs, limit: limitN, keep } = opts;
  const [docs, setDocs] = useState<TelemetryDoc[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [errorDetail, setErrorDetail] = useState<string | undefined>(undefined);
  const [rawCount, setRawCount] = useState(0);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const windowStart = Timestamp.fromDate(new Date(Date.now() - windowMs));
    const unsub: Unsubscribe = onSnapshot(
      query(
        collection(db, 'telemetry'),
        where('receivedAt', '>=', windowStart),
        orderBy('receivedAt', 'desc'),
        limit(limitN)
      ),
      (snap) => {
        const mapped: TelemetryDoc[] = [];
        for (const d of snap.docs) {
          const data = d.data();
          // SERVER_TIMESTAMP is briefly null on a pending write — skip
          // rather than throw on `.toDate()`.
          const receivedAt = data.receivedAt?.toDate?.();
          if (!receivedAt) continue;
          const normalized = normalizeTelemetryDoc({ ...data, receivedAt } as TelemetryDoc);
          if (keep && !keep(normalized)) continue;
          mapped.push(normalized);
        }
        setDocs(mapped);
        setLoaded(true);
        setUpdatedAt(new Date());
        setFailed(false);
        setErrorDetail(undefined);
        setRawCount(snap.docs.length);
      },
      // Permission denied, network loss, a dropped stream: show the inline
      // note, never crash the page. Capture the message rather than dropping
      // it (see WEEK_LIMIT's comment in dashboardShared.ts).
      (error) => {
        setFailed(true);
        setErrorDetail(error.message);
      }
    );
    return () => unsub();
  }, [enabled, windowMs, limitN, keep]);

  return { docs, loaded, failed, errorDetail, rawCount, updatedAt };
}

/** Client errors stream (#289's collection) — the newest `limitN`. */
/** `clientErrors` docs as the dashboard reads them; a row without a
 *  `receivedAt` is skipped. */
function mapClientErrors(snap: Pick<QuerySnapshot, 'docs'>): ClientErrorDoc[] {
  const mapped: ClientErrorDoc[] = [];
  for (const d of snap.docs) {
    const data = d.data();
    const receivedAt = data.receivedAt?.toDate?.();
    if (!receivedAt) continue;
    mapped.push({
      id: d.id,
      message: String(data.message ?? 'Unknown error'),
      source: data.source ? String(data.source) : undefined,
      url: data.url ? String(data.url) : undefined,
      userAgent: data.userAgent ? String(data.userAgent) : undefined,
      platform: data.platform === 'ios' ? 'ios' : 'web',
      uid: data.uid ? String(data.uid) : undefined,
      claimedUid: data.claimedUid ? String(data.claimedUid) : undefined,
      receivedAt,
    });
  }
  return mapped;
}

/** Every client error received since `since`, newest first, up to `cap` —
 *  one read, for the Errors panel's Copy (#793). The live stream above holds
 *  only the newest few, so a window copy cannot be cut from it. */
export async function fetchClientErrorsSince(since: Date, cap: number): Promise<ClientErrorDoc[]> {
  const snap = await getDocs(
    query(
      collection(db, 'clientErrors'),
      where('receivedAt', '>=', Timestamp.fromDate(since)),
      orderBy('receivedAt', 'desc'),
      limit(cap)
    )
  );
  return mapClientErrors(snap);
}

export function useClientErrorStream(enabled: boolean, limitN: number): {
  errors: ClientErrorDoc[];
  failed: boolean;
} {
  const [errors, setErrors] = useState<ClientErrorDoc[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    const unsub: Unsubscribe = onSnapshot(
      query(collection(db, 'clientErrors'), orderBy('receivedAt', 'desc'), limit(limitN)),
      (snap) => {
        const mapped = mapClientErrors(snap);
        setErrors(mapped);
        setFailed(false);
      },
      () => setFailed(true)
    );
    return () => unsub();
  }, [enabled, limitN]);

  return { errors, failed };
}

/** The signed-in user as the lookup needs it — `useAuth().user` satisfies it. */
export interface TokenUser {
  getIdToken: () => Promise<string>;
}

/**
 * Resolve verified UIDs to display names through the admin-only backend
 * lookup. Historical displayName fields remain readable; no names are
 * written back to telemetry. `refreshKey` re-runs the lookup when it
 * changes (the dashboard passes its minute tick).
 */
export function useDisplayNames(
  enabled: boolean,
  user: TokenUser | null | undefined,
  uids: string[],
  refreshKey: number
): { names: Record<string, string>; failed: boolean } {
  const [names, setNames] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState(false);
  // Stringified + sorted so the effect keys on the SET of uids, not the
  // array identity a fresh snapshot produces on every render.
  const lookupUids = JSON.stringify([...new Set(uids)].sort());

  useEffect(() => {
    if (!enabled || !user) return;
    const controller = new AbortController();
    const wanted: string[] = JSON.parse(lookupUids);
    if (!wanted.length) return;
    const timeout = setTimeout(() => {
      setFailed(true);
      controller.abort();
    }, 15_000);
    void (async () => {
      try {
        const token = await user.getIdToken();
        const resolved: Record<string, string> = {};
        for (let i = 0; i < wanted.length; i += 100) {
          const response = await fetch(`${API_BASE}/v2/dashboard/identities`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ uids: wanted.slice(i, i + 100) }),
            signal: controller.signal,
          });
          if (!response.ok) throw new Error('Dashboard identity lookup failed');
          Object.assign(resolved, (await response.json()).names);
        }
        if (!controller.signal.aborted) { setNames(resolved); setFailed(false); }
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        clearTimeout(timeout);
      }
    })();
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [enabled, user, lookupUids, refreshKey]);

  return { names, failed };
}

/**
 * Resolve groupIds to band names for the Groove Sync sessions panel (#547) —
 * the same shape as `useDisplayNames`, against Firestore instead of the
 * backend: one `getDoc` on `groups/{id}` per id not yet asked about (a band
 * is readable by its members only; firestore.rules lets the two dashboard
 * accounts `get` one by id for this panel). Read-only, no query, so no index. A doc that does not exist resolves
 * to `null` ("Deleted band"); a refused or failed read leaves the id out and
 * sets `failed`, so the table falls back to the id.
 *
 * Reads are kept in a ref by id, as promises, so a read started by one
 * effect run is still applied when the set of ids changes under it — with
 * `persistentLocalCache` on, the telemetry stream often delivers a cached
 * snapshot and then the server's, and the first run's reads must not be
 * thrown away by the second (review on this PR). Only unmount stops a
 * result from landing. A failed read is forgotten, so it is tried again the
 * next time the set of ids changes; `failed` clears once a run has no
 * failure. Resolved names are kept for the life of the component — a band's
 * name changing mid-session is not worth a re-read on every snapshot.
 */
export function useGroupNames(enabled: boolean, groupIds: string[]): { groups: GroupNames; failed: boolean } {
  const [groups, setGroups] = useState<GroupNames>({});
  const [failed, setFailed] = useState(false);
  // Set-keyed like useDisplayNames: a fresh array on every render must not
  // re-run the lookup.
  const wantedKey = JSON.stringify([...new Set(groupIds)].sort());
  /** One in-flight or settled read per id, shared across effect runs. */
  const reads = useRef(new Map<string, Promise<[string, string | null]>>());
  const unmounted = useRef(false);

  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const wanted = JSON.parse(wantedKey) as string[];
    if (!wanted.length) return;
    for (const id of wanted) {
      if (reads.current.has(id)) continue;
      const read = (async (): Promise<[string, string | null]> => {
        const snap = await getDoc(doc(db, 'groups', id));
        if (!snap.exists()) return [id, null];
        const name = String(snap.data()?.name ?? '').trim();
        if (!name) throw new Error(`groups/${id} has no name`);
        return [id, name];
      })();
      reads.current.set(id, read);
      // Forget a failed read so the next change to the id set tries again.
      read.catch(() => reads.current.delete(id));
    }
    void (async () => {
      const results = await Promise.allSettled(wanted.map((id) => reads.current.get(id)!));
      if (unmounted.current) return;
      const resolved: GroupNames = {};
      let anyFailed = false;
      for (const r of results) {
        if (r.status === 'fulfilled') resolved[r.value[0]] = r.value[1];
        else anyFailed = true;
      }
      setGroups((prev) => ({ ...prev, ...resolved }));
      setFailed(anyFailed);
    })();
  }, [enabled, wantedKey]);

  return { groups, failed };
}

/** Wall clock for a rolling window, re-ticked once a minute so the window
 *  edge keeps advancing even on a quiet stream. Held in state rather than
 *  read during render: a bare Date.now() in a useMemo is an impure call
 *  (react-hooks/purity). */
export function useMinuteTick(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  return now;
}
