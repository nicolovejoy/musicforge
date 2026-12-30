/**
 * The render-on-device switch (Task 2.8) — the STORE half.
 *
 * Subscribes to `renderFlags/<uid>` (rules: the owner reads, nobody writes
 * from a client; the admin route sets it) and to the global doc
 * `catalogMeta/switches`, and resolves both through `resolveSwitches`
 * (globalSwitchLogic.ts). `useRenderSwitch()` is on for every signed-in
 * account, unless the account's own doc says `renderOnDevice: false` or the
 * global doc does; signed out or either snapshot still on its way is off. The
 * own flag is the doc's `renderOnDevice` when that is a boolean
 * (`ownSwitchFromDoc`); a missing doc or any other value reads as
 * OWN_SWITCH_DEFAULT, which is on. The account's own flag also gives up after
 * GLOBAL_SWITCH_WAIT_MS with no value, settling as that same default, so a
 * start with nothing cached never waits on it for good; a value that arrives
 * later takes over. So an account turned off by its own doc can read on for a
 * while: after that give-up, or from a device cache older than the doc.
 * `useDeviceLibrarySwitch()` follows the global doc alone and is on unless it
 * says `deviceLibrary: false`. `useHeldCopyRefreshSwitch()` reads the same doc
 * and fails closed (`heldCopyRefreshSwitchOn`): on only once the server has
 * answered in this page load and did not say `heldCopyRefresh: false`.
 *
 * A failed read of the global doc never turns render on device or the device
 * library off: an error before
 * any value has arrived reads as on, and an error after a value keeps it. So
 * does silence: with no value and no error after GLOBAL_SWITCH_WAIT_MS (a hung
 * connection and nothing cached) the read counts as failed, so an offline or
 * hung start never waits on this doc; a value that arrives later takes over.
 * Three values are keyed by uid (the own flag, the global state and the
 * own-flag give-up), so the next person on a device never inherits the last
 * person's.
 *
 * `useSwitchesConfirmed()` says whether both docs are the server's, as Firestore
 * reports it (`fromCache: false`). That is not always a fresh round trip: the
 * SDK may report it from another tab's recent state kept in localStorage. Both
 * listeners ask for metadata changes for its sake (and the cached "no such doc"
 * guards', which need them too): without them, a server
 * answer that repeats the cached value raises no event.
 *
 * Reaches Firestore, so ONLY main.tsx imports this file; consumers take the
 * hooks from RenderSwitchContext.tsx.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '@/firebase';
import { useAuth } from './AuthContext';
import { DeviceLibrarySwitchContext, HeldCopyRefreshSwitchContext, RenderSwitchContext, RenderSwitchKnownContext, SwitchesConfirmedContext } from './RenderSwitchContext';
import { subscribeWithRetry } from '@/utils/subscribeWithRetry';
import { IS_E2E, e2eForcedDeviceLibraryOff, e2eForcedRenderSwitch } from '@/e2e/seam';
import {
  GLOBAL_SWITCHES_PATH,
  globalSwitchesFromDoc,
  globalSwitchesLine,
  GLOBAL_SWITCH_WAIT_MS,
  heldCopyRefreshSwitchOn,
  ownFlagGiveUpLine,
  ownSwitchFromDoc,
  resolveSwitches,
  switchesConfirmed,
  type GlobalSwitches,
} from './globalSwitchLogic';

interface GlobalState {
  uid: string;
  /** The last value the doc delivered; null until the first snapshot. */
  value: GlobalSwitches | null;
  /** The listener failed before any value arrived. */
  failed: boolean;
  /** The server's, as Firestore reports it, not only the device's cache. Stays true once true. */
  fromServer: boolean;
}

export function RenderSwitchProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  // Keyed by uid so one user's switch never shows for the next user while
  // their own first snapshot is still on its way.
  const [flag, setFlag] = useState<{ uid: string; on: boolean; fromServer: boolean } | null>(null);
  const [globalState, setGlobalState] = useState<GlobalState | null>(null);
  // The uid whose own flag gave up waiting; keyed by uid like the others.
  const [ownFailedUid, setOwnFailedUid] = useState<string | null>(null);

  useEffect(() => {
    if (IS_E2E || !uid) return; // e2e has no real Firestore; signed out is off.
    // With nothing cached and a connection that hangs, the account's own flag
    // may raise no first snapshot (and no error) for about 10 s. A direct link
    // waits for this switch, so if no value has arrived after
    // GLOBAL_SWITCH_WAIT_MS the flag counts as failed: settled, at
    // OWN_SWITCH_DEFAULT (on), the value a missing doc reads as;
    // `resolveSwitches` and the console line both take it from that constant.
    // A value that arrives later takes over.
    let ownArrived = false;
    let ownTimer: ReturnType<typeof setTimeout> | null = null;
    const stopOwnWait = () => {
      if (ownTimer !== null) {
        clearTimeout(ownTimer);
        ownTimer = null;
      }
    };
    ownTimer = setTimeout(() => {
      ownTimer = null;
      if (ownArrived) return;
      try {
        console.info(ownFlagGiveUpLine());
      } catch {
        /* A console that throws must not stop the switch from updating. */
      }
      setOwnFailedUid(uid);
    }, GLOBAL_SWITCH_WAIT_MS);
    // A listener error terminates onSnapshot; subscribeWithRetry resubscribes.
    // The error leaves the last known value alone: a transient failure must
    // not flip a user between render paths mid-session.
    let ownFromServer = false; // as Firestore reports it
    const unsubscribeOwn = subscribeWithRetry<{ on: boolean; exists: boolean; fromCache: boolean }>(
      (onNext, onError) =>
        onSnapshot(
          doc(db, 'renderFlags', uid),
          { includeMetadataChanges: true },
          (snap) => onNext({ on: ownSwitchFromDoc(snap.data()), exists: snap.exists(), fromCache: snap.metadata.fromCache }),
          onError,
        ),
      {
        onData: ({ on, exists, fromCache }) => {
          // A resubscribe while offline can raise "no such doc" from a cache
          // that does not hold it, or holds it as deleted; the server's answer
          // settles it. So a value already in stays; it must not read a known
          // value as the default. After a skipped event, a server "no such doc"
          // is a metadata-only event, so this guard (and the global doc's)
          // needs includeMetadataChanges whether or not the notice exists.
          if (fromCache && !exists && ownArrived) return;
          ownArrived = true;
          stopOwnWait();
          if (!fromCache) ownFromServer = true;
          setFlag({ uid, on, fromServer: ownFromServer });
        },
        onError: () => {},
      },
    );
    // The global doc. `previous` is the last value it delivered, kept across
    // resubscribes, for the console line and to tell "no value yet" from "kept".
    let previous: GlobalSwitches | null = null;
    // With nothing cached and a connection that hangs, Firestore may raise no
    // first snapshot (and no error) for about 10 s. An offline or hung start
    // must not wait on this doc: if neither has arrived after
    // GLOBAL_SWITCH_WAIT_MS, read it as a failed read (on, settled). A value
    // that arrives later still takes over.
    let waitTimer: ReturnType<typeof setTimeout> | null = null;
    const stopWait = () => {
      if (waitTimer !== null) {
        clearTimeout(waitTimer);
        waitTimer = null;
      }
    };
    waitTimer = setTimeout(() => {
      waitTimer = null;
      if (previous === null) setGlobalState({ uid, value: null, failed: true, fromServer: false });
    }, GLOBAL_SWITCH_WAIT_MS);
    // A first snapshot here may come from Firestore's device cache (as the
    // account's own flag does), so the first page load after a flip can read
    // the earlier value until the server's snapshot lands. Accepted so an
    // offline start settles at once; `fromServer` tells the two apart, as
    // Firestore reports it, for the one reader that must not act on the
    // earlier value.
    let globalFromServer = false;
    const unsubscribeGlobal = subscribeWithRetry<{ value: GlobalSwitches; exists: boolean; fromCache: boolean }>(
      (onNext, onError) =>
        onSnapshot(
          doc(db, ...GLOBAL_SWITCHES_PATH),
          { includeMetadataChanges: true },
          (snap) => onNext({ value: globalSwitchesFromDoc(snap.data()), exists: snap.exists(), fromCache: snap.metadata.fromCache }),
          onError,
        ),
      {
        onData: ({ value, exists, fromCache }) => {
          // As for the own flag: a "no such doc" from a cache that does not
          // hold it, or holds it as deleted, must not read a held off as all
          // on mid-session; the server's answer settles it.
          if (fromCache && !exists && previous !== null) return;
          try {
            const line = globalSwitchesLine(previous, value);
            if (line) console.info(line);
          } catch {
            /* A console that throws must not stop the switch from updating. */
          }
          previous = value;
          stopWait();
          if (!fromCache) globalFromServer = true;
          setGlobalState({ uid, value, failed: false, fromServer: globalFromServer });
        },
        // Only before any value: a failure then reads as on and settled. After
        // a value the value stays, so a failed read never flips anything.
        onError: () => {
          stopWait();
          if (previous === null) setGlobalState({ uid, value: null, failed: true, fromServer: false });
        },
      },
    );
    return () => {
      stopOwnWait();
      stopWait();
      unsubscribeOwn();
      unsubscribeGlobal();
      // Forget this user's values when the uid changes or goes null: the same
      // user signing back in starts off until their new snapshots land.
      setFlag(null);
      setGlobalState(null);
      setOwnFailedUid(null);
    };
  }, [uid]);

  // e2e has no Firestore: render on device is on only when a spec forces it
  // (the seam's localStorage flag), the device library is on unless a spec
  // forces it off, and signed out stays off. In a real build IS_E2E is the
  // literal false, so this branch is dead code.
  const resolved = IS_E2E
    ? { renderOnDevice: uid !== null && e2eForcedRenderSwitch(), deviceLibrary: !e2eForcedDeviceLibraryOff(), known: true }
    : resolveSwitches({
        signedIn: uid !== null,
        own: flag !== null && flag.uid === uid ? flag.on : null,
        ownFailed: ownFailedUid !== null && ownFailedUid === uid,
        global: globalState !== null && globalState.uid === uid ? globalState.value : null,
        globalFailed: globalState !== null && globalState.uid === uid && globalState.failed,
      });
  // e2e has no Firestore: nothing to wait for.
  const confirmed = IS_E2E || switchesConfirmed({
    signedIn: uid !== null,
    ownFromServer: flag !== null && flag.uid === uid && flag.fromServer,
    globalFromServer: globalState !== null && globalState.uid === uid && globalState.fromServer,
  });
  // The held copy refresh follows the global doc alone, as the device library
  // does, but only the server's own answer turns it on: before the doc
  // arrives, after a failed read or the give-up, and on a value from the
  // device cache it is off. e2e has no Firestore and no spec for it: off
  // there, so no existing spec's seeded Drive chart is rewritten under it.
  const heldCopyRefresh = !IS_E2E && heldCopyRefreshSwitchOn({ uid, global: globalState });
  return (
    <DeviceLibrarySwitchContext.Provider value={resolved.deviceLibrary}>
      <HeldCopyRefreshSwitchContext.Provider value={heldCopyRefresh}>
        <RenderSwitchContext.Provider value={resolved.renderOnDevice}>
          <RenderSwitchKnownContext.Provider value={resolved.known}>
            <SwitchesConfirmedContext.Provider value={confirmed}>{children}</SwitchesConfirmedContext.Provider>
          </RenderSwitchKnownContext.Provider>
        </RenderSwitchContext.Provider>
      </HeldCopyRefreshSwitchContext.Provider>
    </DeviceLibrarySwitchContext.Provider>
  );
}
