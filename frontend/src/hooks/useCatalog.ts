import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import type { Instrument } from '@/types/catalog';
import { sortLetter } from '@/utils/textNormalize';
import { CATALOG_SOURCE, type CatalogSource } from '@/services/catalogSourceSetting';
import { useApiCatalogSource } from './useApiCatalogSource';
import { useFirestoreCatalogSource } from './useFirestoreCatalogSource';
import { useStorage } from '@/contexts/StorageContext';
import { useAuth } from '../contexts/AuthContext';
import { mergeCatalog } from '@/storage/catalogMergeLogic';
import type { StoredChart, StoredCollection } from '@/storage/driveTypes';
import { syncMirror } from '@/storage/mirrorSync';
import { takeMirrorWrites } from '@/storage/mirrorWrites';
import { useScoreMirror } from '@/contexts/MirrorContext';
import { useRenderSwitch } from '@/contexts/RenderSwitchContext';
import { SEED_WAIT_MS, nextMirrorSyncs, settledWithin, type MirrorSeed, type MirrorSyncs } from '@/utils/includeFillLogic';
import {
  driveListingSource as listingSourceOf, keptChartsRecord, keptCollectionsRecord, parseKeptCharts, parseKeptCollections,
  shouldClearKeptListing, type DriveListingSource,
} from '@/storage/keptListingLogic';

const NO_SYNCS: MirrorSyncs = { count: 0, fetchedKeys: [] };
const NO_MIRROR_SYNCS = { mirror: null as unknown, ...NO_SYNCS };

/** The kept listing read back from a mirror, tagged with the mirror and uid it was read for. */
interface KeptState {
  mirror: unknown;
  uid: string | null;
  charts: StoredChart[] | null;
  collections: StoredCollection[] | null;
}
const NO_CHARTS: StoredChart[] = [];
const NO_COLLECTIONS: StoredCollection[] = [];
const NO_KEPT: KeptState = { mirror: null, uid: null, charts: null, collections: null };

export interface UseCatalogOptions {
  /**
   * The fresh-device fill (useReleaseSeed), offered every Drive listing before
   * the mirror sync plans; the sync waits for it at most SEED_WAIT_MS. Must be
   * a stable callback: a new identity re-lists Drive.
   */
  seedMirror?: MirrorSeed;
}

export function useCatalog(instrument: Instrument | null | undefined, { seedMirror }: UseCatalogOptions = {}) {
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  // The build's setting, except for the uid whose Firestore session found no meta
  // doc (spec 2.2 item 5): that uid reads the route until reload. Scoped to the uid
  // so a late listener error during a sign-out cannot pin the next sign-in to the route.
  const [fellBackUid, setFellBackUid] = useState<string | null>(null);
  const toRoute = useCallback(() => setFellBackUid(uid), [uid]);
  const source: CatalogSource = fellBackUid !== null && fellBackUid === uid ? 'api' : CATALOG_SOURCE;
  // Both are called on every render (hook order is fixed); only the chosen one runs.
  const firestore = useFirestoreCatalogSource(instrument, { enabled: source === 'firestore', uid, onRouteFallback: toRoute });
  const route = useApiCatalogSource(instrument, { enabled: source === 'api' });
  const { songs: hostedRows, providers, status, retry, retrying } = source === 'firestore' ? firestore : route;

  // Merge in the signed-in user's Drive charts (slice 1 of docs/user-held-data.md).
  // Re-list on every `version` bump (a Drive mutate) so a newly saved/renamed/
  // deleted chart shows up without a full catalog refetch.
  const { store, version, status: storageStatus, remembered } = useStorage();
  const mirror = useScoreMirror();
  const renderSwitch = useRenderSwitch();
  const [driveCharts, setDriveCharts] = useState<StoredChart[]>([]);
  // The PDFs with many songs, listed beside the charts; each entry is a row. Never fed to the mirror sync.
  const [driveCollections, setDriveCollections] = useState<StoredCollection[]>([]);
  // #476: a failed list used to be console-only, so Browse silently showed none
  // of the user's charts. Keep the last-known list, expose the failure, and let
  // the user retry without a full reload.
  const [driveListError, setDriveListError] = useState<string | null>(null);
  const [driveAttempt, setDriveAttempt] = useState(0);
  // Completed mirror syncs, per mirror, and the keys they fetched, in order
  // (append-only): the signal the stamp waits on and what it reads
  // (useIncludeStamp, #916). The log also takes the keys a bundle import
  // wrote into the mirror (mirrorWrites). Both reset with the mirror, so a new
  // uid starts at none. With nothing new, `fetchedKeys` keeps the same array.
  const [mirrorSyncState, setMirrorSyncs] = useState<MirrorSyncs & { mirror: unknown }>(NO_MIRROR_SYNCS);
  const loggedSyncs = useRef(new WeakSet<object>());
  // The listing the last completed sync ran for, set with its count in one step:
  // the device holds that listing's charts.
  const [syncedListing, setSyncedListing] = useState<readonly StoredChart[] | null>(null);
  const retryDrive = useCallback(() => setDriveAttempt((n) => n + 1), []);
  // The store whose list has come back at least once (chart library stage 1).
  // Until the current store has listed, a setlist row's drv: id the shelf does
  // not hold may simply not be listed yet. A later re-list or a failed one
  // keeps the last-known list, so it stays listed.
  const [listedStore, setListedStore] = useState<typeof store>(null);
  // The uid a good charts listing came back for in this session. Tagged with
  // the uid, so a new uid starts at not listed.
  const [listedUid, setListedUid] = useState<string | null>(null);
  const listedThisSession = uid !== null && listedUid === uid;
  // The last good listing kept on the device (the offline Library), read once
  // per mirror and uid. Tagged as `mirrorSyncState` is, so a new uid's mirror
  // starts at none.
  const [keptState, setKeptState] = useState<KeptState>(NO_KEPT);
  const keptCurrent = keptState.mirror === mirror && keptState.uid === uid;
  const keptCharts = keptCurrent ? keptState.charts : null;
  const keptCollections = keptCurrent ? keptState.collections : null;
  useEffect(() => {
    if (!mirror || !uid) return;
    let cancelled = false;
    mirror.getKeptListing()
      .then((raw) => {
        if (!cancelled) setKeptState({ mirror, uid, charts: parseKeptCharts(raw.charts, uid), collections: parseKeptCollections(raw.collections, uid) });
      })
      .catch((err: unknown) => { console.warn('Failed to read the kept Drive listing:', err); });
    return () => { cancelled = true; };
  }, [mirror, uid]);
  // Cleared only on a positive signal (no grant, or Drive not set up): the
  // status reads 'disconnected' at every boot and sign-out too.
  useEffect(() => {
    if (store || !mirror || !shouldClearKeptListing(storageStatus, remembered)) return;
    void mirror.clearKeptListing()
      .catch((err: unknown) => { console.warn('Failed to clear the kept Drive listing:', err); })
      .finally(() => setKeptState(NO_KEPT));
  }, [store, storageStatus, remembered, mirror]);

  // One abort per signed-in uid and mirror (Task 3.5): a sign-out or a uid
  // change aborts the running mirror sync, which stops between charts.
  // Declared before the list effect so a re-run of both hands the list the
  // new controller. (`uid` is read at the top, before the catalog sources.)
  const mirrorSyncAbort = useRef<AbortController | null>(null);
  const currentMirror = useRef(mirror);
  // The uid a listing is taken for, read when it starts (as the signal is):
  // the listings do not re-run on a uid change alone.
  const currentUid = useRef(uid);
  useEffect(() => {
    const controller = new AbortController();
    mirrorSyncAbort.current = controller;
    currentMirror.current = mirror;
    currentUid.current = uid;
    return () => controller.abort();
  }, [uid, mirror]);

  useEffect(() => {
    if (!store) {
      // A token refresh failure ('error') is transient — the user's Drive
      // charts didn't go anywhere, and a background reconnect may repopulate
      // `store` shortly. Only an explicit disconnect (or never having been
      // configured) should empty the list; anything else would flash the
      // catalog down to just the shared charts on a blip.
      if (storageStatus === 'disconnected' || storageStatus === 'unconfigured') {
        setDriveCharts([]); // eslint-disable-line react-hooks/set-state-in-effect -- reset when Drive goes away (unreported while the route fetch lived in this hook)
        setDriveCollections([]);
      }
      // #491: whenever the store goes away — for any reason, including
      // 'error' — a stale list failure from before it went away must not
      // keep the "Couldn't load your Drive charts" banner up. Status 'error'
      // has its own reconnect stripe (#481); this banner is for list
      // failures against a live connection.
      setDriveListError(null);
      return;
    }
    let cancelled = false;
    // This uid's signal, taken now: a list that answers after a sign-out
    // syncs under the aborted signal, so it fetches nothing.
    const signal = mirrorSyncAbort.current?.signal;
    const listingUid = currentUid.current;
    store.listCharts()
      .then((charts) => { if (!cancelled) { setDriveCharts(charts); setDriveListError(null); setListedStore(store); setListedUid(listingUid);
      if (mirror && listingUid) {
        void mirror.putKeptListing(keptChartsRecord(listingUid, charts, Date.now()))
          .catch((err: unknown) => { console.warn('Failed to keep the Drive listing on the device:', err); });
      }
      if (mirror) {
        // The keys go into the log even when this listing was replaced
        // meanwhile: the mirror holds those scores and no later sync fetches
        // them again. They are dropped only when the mirror itself is no
        // longer the one in use (the uid left). Listings coalesced into one
        // run resolve with the same result, logged once. With them go the keys
        // written into the mirror outside a sync (a bundle import), which no
        // sync ever fetches. Only the count stays gated.
        const sync = () => syncMirror(store, mirror, charts, { signal }).then((r) => {
          const completed = !cancelled && !signal?.aborted;
          if (!completed && currentMirror.current !== mirror) return; // another uid's mirror by now
          const keys = [...(loggedSyncs.current.has(r) ? [] : r.fetchedKeys), ...takeMirrorWrites(mirror)];
          loggedSyncs.current.add(r);
          if (completed || keys.length > 0) setMirrorSyncs((p) => nextMirrorSyncs(p, mirror, keys, completed));
          if (completed) setSyncedListing(charts);
        });
        // The release fill first, so the sync plans over the scores it wrote;
        // past SEED_WAIT_MS the sync starts anyway and the fill carries on. A
        // listing replaced during the wait syncs nothing: its list is stale and
        // the newer listing syncs its own.
        const seeding = seedMirror?.({ mirror, listed: charts, signal }) ?? null;
        if (seeding) void settledWithin(seeding, SEED_WAIT_MS).then(() => (cancelled ? undefined : sync()));
        else void sync();
      } }
      })
      .catch((err: unknown) => {
        console.error('Failed to list Drive charts:', err);
        if (!cancelled) setDriveListError(err instanceof Error ? err.message : String(err));
      });
    return () => { cancelled = true; };
  }, [store, version, storageStatus, driveAttempt, mirror, seedMirror]);

  // The PDFs with many songs, listed on their own: the charts never wait on
  // them (each reads a contents file), and a failure there costs only their
  // rows, with no banner. A failed re-list keeps the last-known list, as the
  // charts do. The store whose listing has settled (listed or failed) is what
  // `driveListed` waits on, so a setlist line of one of their songs is not
  // judged missing before the first answer.
  const [collectionsSettledStore, setCollectionsSettledStore] = useState<typeof store>(null);
  useEffect(() => {
    if (!store) return;
    let cancelled = false;
    // The closure's mirror, as the charts listing does: a mirror that arrives
    // after the store re-lists, so its record is written.
    const listingUid = currentUid.current;
    store.listCollections()
      .then((held) => {
        if (cancelled) return;
        setDriveCollections(held);
        if (mirror && listingUid) {
          void mirror.putKeptListing(keptCollectionsRecord(listingUid, held, Date.now()))
            .catch((err: unknown) => { console.warn('Failed to keep the Drive collections listing on the device:', err); });
        }
      })
      .catch((err: unknown) => { console.warn('Failed to list Drive collections; the last list stays:', err); })
      .finally(() => { if (!cancelled) setCollectionsSettledStore(store); });
    return () => { cancelled = true; };
  }, [store, version, driveAttempt, mirror]);

  // Where the user's own rows come from: this session's listing, the kept
  // one (Drive cannot list), or none. 'connecting' is 'none', so a slow boot
  // online never flashes old rows.
  const driveListingSource: DriveListingSource = listingSourceOf({
    status: storageStatus,
    listedThisSession,
    listFailed: driveListError !== null,
    // The charts record is what makes a kept listing; collections alone are not one.
    hasKept: keptCharts !== null,
  });
  const fromKept = driveListingSource === 'kept';
  const shownCharts = fromKept ? keptCharts ?? NO_CHARTS : driveCharts;
  const shownCollections = fromKept ? keptCollections ?? NO_COLLECTIONS : driveCollections;

  // Disconnected or unconfigured: no store will ever list, so there is
  // nothing to wait for. Any other status with no store ('error',
  // 'connecting') is transient, and the list is not known, unless the kept
  // listing stands in for it.
  const driveListed = storageStatus === 'disconnected' || storageStatus === 'unconfigured'
    || (!!store && listedStore === store && collectionsSettledStore === store)
    || fromKept;

  const catalog = useMemo(
    // On the render-on-device switch, a Drive score wins over the hosted row for the same chart id.
    () => mergeCatalog(hostedRows, shownCharts, user?.uid ?? '', { driveWins: renderSwitch, collections: shownCollections }),
    [hostedRows, shownCharts, shownCollections, user, renderSwitch]
  );

  // Compute available letters from catalog for alphabet sidebar
  const availableLetters = useMemo(() => {
    if (!catalog || catalog.length === 0) return [];
    const letters = new Set<string>();
    catalog.forEach(song => {
      const letter = sortLetter(song.title);
      if (letter) letters.add(letter);
    });
    return Array.from(letters).sort();
  }, [catalog]);

  // This session's listing for the connected store, once the mirror sync that
  // follows it has completed, or null before that: never the kept listing, never
  // a list that outlived its store, and never one the device has not caught up
  // with. The held copy refresh writes over these files and compares each with
  // the device's copy, so it waits for both. A listing and its sync are one
  // event here: handed over at the listing, the same listing started a pass
  // then and another when its sync ended (public issue 193).
  const syncedDriveCharts = store && listedStore === store && listedThisSession && syncedListing === driveCharts ? driveCharts : null;

  const mirrorSyncs = useMemo<MirrorSyncs>(
    () => (mirrorSyncState.mirror === mirror
      ? { count: mirrorSyncState.count, fetchedKeys: mirrorSyncState.fetchedKeys }
      : NO_SYNCS),
    [mirrorSyncState, mirror],
  );

  return { catalog, hostedRows, availableLetters, providers, status, retry, retrying, driveListError, retryDrive, driveListed, driveListingSource, mirrorSyncs, syncedDriveCharts };
}
