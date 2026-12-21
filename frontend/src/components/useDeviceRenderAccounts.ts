// The reads behind the dashboard's "Render on device, by account" panel
// (#1051). The global switches doc and a profile are readable by any signed-in
// account. `renderFlags/<uid>` is readable by its own account and, once the
// rules that let the two dashboard uids read every one are deployed, by the
// viewer. Until then a read of another account's flag is refused, and that
// account is left out of `ownFlags`, so the panel falls back to what it can
// infer for it, never to "off".
//
// Profiles are read one by one, never listed: the rules refuse a list of
// `users` (it would let any signed-in account enumerate every profile) and
// allow a read by id. A query with a filter counts as a list, even when every
// id is known. Firestore keeps each profile doc it reads in the viewer's
// local cache, whole.
import { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { GLOBAL_SWITCHES_PATH, globalSwitchesFromDoc, type GlobalSwitches } from '@/contexts/globalSwitchLogic';
import { getProfile } from '@/services/userProfileService';
import { ownFlagFromDoc, type AccountProfile, type OwnFlag } from './deviceRenderAccountsLogic';

export interface DeviceRenderReads {
  /** null when the read failed. */
  global: GlobalSwitches | null;
  /** By uid, the own flags that could be read; an account whose read failed (refused) is absent. */
  ownFlags: Record<string, OwnFlag>;
  profiles: Record<string, AccountProfile>;
}

async function readAccountProfile(uid: string): Promise<[string, AccountProfile]> {
  try {
    const profile = await getProfile(uid);
    return [uid, profile
      ? { kind: 'read', createdAt: profile.createdAt, noticeSeenAt: profile.deviceRenderNoticeSeenAt, lastImportedRelease: profile.lastImportedRelease }
      : { kind: 'none' }];
  } catch {
    return [uid, { kind: 'failed' }];
  }
}

/**
 * One account's own flag; absent from the result when the read fails. A missing
 * doc is a read: no flag of its own. A snapshot from the local cache is not a
 * read: the app uses persistentLocalCache, so an offline getDoc answers with
 * whatever it last held, and the panel would call that exact. (getDoc online
 * answers from the server. getDocFromServer would reject instead, but this keeps
 * one read path with the other reads and lets the snapshot say where it came from.)
 */
async function readOwnFlag(uid: string): Promise<[string, OwnFlag][]> {
  try {
    const snap = await getDoc(doc(db, 'renderFlags', uid));
    if (snap.metadata.fromCache) return [];
    return [[uid, ownFlagFromDoc(snap.data())]];
  } catch {
    return [];
  }
}

/** The viewer is read too, so their own row stays exact before the rules are deployed. */
async function readAll(uids: string[], viewerUid: string | undefined): Promise<DeviceRenderReads> {
  const flagUids = viewerUid ? [...new Set([...uids, viewerUid])] : uids;
  const [global, flags, profiles] = await Promise.all([
    getDoc(doc(db, ...GLOBAL_SWITCHES_PATH)).then((snap) => globalSwitchesFromDoc(snap.data())).catch(() => null),
    Promise.all(flagUids.map(readOwnFlag)),
    Promise.all(uids.map(readAccountProfile)),
  ]);
  return { global, ownFlags: Object.fromEntries(flags.flat()), profiles: Object.fromEntries(profiles) };
}

/**
 * Everything the panel reads, at once; undefined until all of it has answered.
 * A changed set of uids reads again, and the last answers stand meanwhile.
 */
export function useDeviceRenderReads(uids: readonly string[], viewerUid: string | undefined): DeviceRenderReads | undefined {
  const [reads, setReads] = useState<DeviceRenderReads>();
  // Keyed on the set of uids, not on the array a fresh snapshot makes.
  const wantedKey = JSON.stringify([...new Set(uids)].sort());

  useEffect(() => {
    let live = true;
    void readAll(JSON.parse(wantedKey) as string[], viewerUid).then((next) => {
      if (live) setReads(next);
    });
    return () => { live = false; };
  }, [wantedKey, viewerUid]);

  return reads;
}
