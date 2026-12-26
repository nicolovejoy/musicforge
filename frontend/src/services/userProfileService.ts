import {
  doc,
  getDoc,
  runTransaction,
  updateDoc,
  onSnapshot,
  serverTimestamp,
  deleteField,
  FieldPath,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../firebase';
import type { LastImportedRelease, MetronomePreviewPrefs, UserProfile, UserProfileData } from '@/types/userProfile';
import type { MailingListId } from '@/utils/mailingListsLogic';
import type { ChartLayout } from '@/utils/chartLayout';
import {
  decodePreferredKeysMap,
  decodeLyricsLanguagesMap,
  decodeMetronomeSettingsMap,
  decodeBarstockPrefsMap,
  decodeBarstockDefaults,
  decodeChordNamesMap,
  decodePreferredVersionsMap,
  decodeOctaveOffsetsMap,
} from './perSongPrefsLogic';

/** The stored release, or undefined when absent or not shaped like one. */
function decodeLastImportedRelease(raw: unknown): LastImportedRelease | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const { ordinal, tag, importedAt } = raw as Record<string, unknown>;
  if (typeof ordinal !== 'number' || !Number.isFinite(ordinal) || typeof tag !== 'string' || typeof importedAt !== 'string') return undefined;
  return { ordinal, tag, importedAt };
}

/** The stored level, or undefined when absent, 'spacious' (never stored) or not a known level. */
function decodeChartLayout(raw: unknown): 'compact' | 'extraCompact' | undefined {
  return raw === 'compact' || raw === 'extraCompact' ? raw : undefined;
}

function toUserProfile(data: UserProfileData): UserProfile {
  return {
    instrument: data.instrument,
    displayName: data.displayName,
    // Per-song pref maps decode entry-tolerantly (perSongPrefsLogic, #240):
    // a corrupt or legacy-fragment entry is skipped, never discards the map.
    preferredKeys: decodePreferredKeysMap(data.preferredKeys),
    preferredOctaveOffsets: decodeOctaveOffsetsMap(data.preferredOctaveOffsets),
    preferredLyricsLanguages: decodeLyricsLanguagesMap(data.preferredLyricsLanguages),
    groups: data.groups,
    lastUsedGroupId: data.lastUsedGroupId,
    metronomeAutoStart: data.metronomeAutoStart,
    metronomePreview: data.metronomePreview,
    printNoteNames: data.printNoteNames,
    multiMeasureChords: data.multiMeasureChords,
    chartLayout: decodeChartLayout(data.chartLayout),
    hideLyrics: typeof data.hideLyrics === 'boolean' ? data.hideLyrics : undefined,
    barstockWrittenPitch: data.barstockWrittenPitch,
    barstockLowercaseMinorNumerals: data.barstockLowercaseMinorNumerals,
    listenService: data.listenService,
    mailingLists: data.mailingLists,
    lastImportedRelease: decodeLastImportedRelease(data.lastImportedRelease),
    acceptedTermsVersion:
      typeof data.acceptedTermsVersion === 'string' ? data.acceptedTermsVersion : undefined,
    deviceRenderNoticeSeenAt:
      typeof data.deviceRenderNoticeSeenAt === 'string' ? data.deviceRenderNoticeSeenAt : undefined,
    metronomeSettings: decodeMetronomeSettingsMap(data.metronomeSettings),
    barstockDefaults: decodeBarstockDefaults(data.barstockDefaults),
    barstockSongPrefs: decodeBarstockPrefsMap(data.barstockSongPrefs),
    barstockChordNames: decodeChordNamesMap(data.barstockChordNames),
    preferredVersions: decodePreferredVersionsMap(data.preferredVersions),
    createdAt: data.createdAt instanceof Date ? data.createdAt : (data.createdAt as { toDate: () => Date })?.toDate?.() || new Date(),
    updatedAt: data.updatedAt instanceof Date ? data.updatedAt : (data.updatedAt as { toDate: () => Date })?.toDate?.() || new Date(),
  };
}

export async function getProfile(uid: string): Promise<UserProfile | null> {
  const docRef = doc(db, 'users', uid);
  const docSnap = await getDoc(docRef);

  if (!docSnap.exists()) {
    return null;
  }

  return toUserProfile(docSnap.data() as UserProfileData);
}

/**
 * Finishing onboarding (#999). It never replaces `users/{uid}`: onboarding also
 * shows for a document that exists (no instrument, or an id the app no longer
 * lists; the backend's band create and join repair can make the document
 * before the person has a profile), and everything the form does not ask for
 * must keep its value (bands, per-song keys, the accepted terms version, the
 * email choice).
 *
 * One transaction reads the document and writes by what it found, so the read
 * and the write cannot be split by another writer. A document that exists is
 * updated field by field, and gets a `createdAt` only when it has none. With
 * no document the four fields are written; the transaction refuses that write
 * if the document appeared meanwhile and runs again, and the merge keeps it
 * from replacing anything even so. A transaction needs the server, so this
 * rejects offline and the modal shows its "try again" line.
 *
 * A profile made here is born with `deviceRenderNoticeSeenAt` (ruled
 * 2026-11-21): a brand-new account has never had charts drawn any other way,
 * so it never sees the notice "Charts now draw on your device". A document
 * that already exists is not stamped: that account is owed the notice.
 */
export async function createProfile(
  uid: string,
  data: { instrument: string; displayName: string }
): Promise<void> {
  const docRef = doc(db, 'users', uid);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(docRef);
    const fields = {
      instrument: data.instrument,
      displayName: data.displayName,
      updatedAt: serverTimestamp(),
    };
    if (!snap.exists()) {
      tx.set(
        docRef,
        { ...fields, createdAt: serverTimestamp(), deviceRenderNoticeSeenAt: new Date().toISOString() },
        { merge: true },
      );
      return;
    }
    const held = snap.data() as { createdAt?: unknown };
    tx.update(docRef, held.createdAt == null ? { ...fields, createdAt: serverTimestamp() } : fields);
  });
}

export async function updateProfile(
  uid: string,
  data: Partial<Pick<UserProfile, 'instrument' | 'displayName'>>
): Promise<void> {
  const docRef = doc(db, 'users', uid);
  await updateDoc(docRef, {
    ...data,
    updatedAt: serverTimestamp(),
  });
}

/**
 * `onError` is not optional in practice, same reasoning as
 * `songAnnotations.subscribeToAnnotations`: an `onSnapshot` error terminates
 * the listener, and without a way to observe that, the caller has no signal
 * to leave its loading state or to resubscribe. Previously this had no error
 * parameter at all, so a subscription that errored before its first snapshot
 * left `UserProfileContext.loading` true forever with no diagnostic —
 * indistinguishable from a slow load. See UserProfileContext for how the
 * signal is used (never as a reason to blank an already-loaded profile).
 */
export function subscribeToProfile(
  uid: string,
  callback: (profile: UserProfile | null) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const docRef = doc(db, 'users', uid);

  return onSnapshot(
    docRef,
    (docSnap) => {
      if (!docSnap.exists()) {
        callback(null);
        return;
      }
      callback(toUserProfile(docSnap.data() as UserProfileData));
    },
    (err) => {
      console.error('profile subscription error:', err);
      onError?.(err);
    }
  );
}

export async function setMetronomeAutoStart(
  uid: string,
  enabled: boolean
): Promise<void> {
  const docRef = doc(db, 'users', uid);
  await updateDoc(docRef, {
    metronomeAutoStart: enabled,
    updatedAt: serverTimestamp(),
  });
}

export async function setPrintNoteNames(
  uid: string,
  enabled: boolean
): Promise<void> {
  const docRef = doc(db, 'users', uid);
  await updateDoc(docRef, {
    printNoteNames: enabled,
    updatedAt: serverTimestamp(),
  });
}

export async function setMultiMeasureChords(
  uid: string,
  enabled: boolean
): Promise<void> {
  const docRef = doc(db, 'users', uid);
  await updateDoc(docRef, {
    multiMeasureChords: enabled,
    updatedAt: serverTimestamp(),
  });
}

/** #987: how tightly a LilyPond chart is laid out. Spacious is the absence of the
 *  field, so choosing it deletes the field instead of storing a value. */
export async function setChartLayout(
  uid: string,
  level: ChartLayout
): Promise<void> {
  const docRef = doc(db, 'users', uid);
  await updateDoc(docRef, {
    chartLayout: level === 'spacious' ? deleteField() : level,
    updatedAt: serverTimestamp(),
  });
}

/** #987: draw LilyPond charts without lyrics. Named for the preference so it
 *  cannot be confused with a chart's own hideLyrics option. */
export async function setHideLyricsPreference(
  uid: string,
  enabled: boolean
): Promise<void> {
  const docRef = doc(db, 'users', uid);
  await updateDoc(docRef, {
    hideLyrics: enabled,
    updatedAt: serverTimestamp(),
  });
}

// #197: BarStock chords in written pitch. Default on, so `false` is the
// stored value that changes anything.
export async function setBarstockWrittenPitch(
  uid: string,
  enabled: boolean
): Promise<void> {
  const docRef = doc(db, 'users', uid);
  await updateDoc(docRef, {
    barstockWrittenPitch: enabled,
    updatedAt: serverTimestamp(),
  });
}

// Lower-case numerals for minor chords. Default off, so `true` is the stored
// value that changes anything. Personal: never in a rendition.
export async function setBarstockLowercaseMinorNumerals(
  uid: string,
  enabled: boolean
): Promise<void> {
  const docRef = doc(db, 'users', uid);
  await updateDoc(docRef, {
    barstockLowercaseMinorNumerals: enabled,
    updatedAt: serverTimestamp(),
  });
}

export async function setListenService(
  uid: string,
  service: import('@/utils/listenLink').ListenService
): Promise<void> {
  const docRef = doc(db, 'users', uid);
  await updateDoc(docRef, {
    listenService: service,
    updatedAt: serverTimestamp(),
  });
}

/** One control of the metronome panel's preview on chart open
 *  (features plan 2026-09-25). A FieldPath leaf, so the other two preview settings survive. */
export async function setMetronomePreviewItem<K extends keyof MetronomePreviewPrefs>(
  uid: string,
  key: K,
  value: MetronomePreviewPrefs[K],
): Promise<void> {
  const docRef = doc(db, 'users', uid);
  await updateDoc(docRef, new FieldPath('metronomePreview', key), value, 'updatedAt', serverTimestamp());
}

/** One switch of Settings → Account. A FieldPath (not a dotted string) so
 *  only that key changes and the other list's flag survives. */
export async function setMailingListItem(
  uid: string,
  key: MailingListId,
  subscribed: boolean
): Promise<void> {
  const docRef = doc(db, 'users', uid);
  await updateDoc(docRef, new FieldPath('mailingLists', key), subscribed, 'updatedAt', serverTimestamp());
}

/** Eric's library release this account last imported (render on device,
 *  Task 3.2): the import's manifest release, so every device knows what is held. */
export async function setLastImportedRelease(uid: string, release: LastImportedRelease): Promise<void> {
  const docRef = doc(db, 'users', uid);
  await updateDoc(docRef, {
    lastImportedRelease: release,
    updatedAt: serverTimestamp(),
  });
}

/** Device library, Phase 3: the notice "Charts now draw on your device" was
 *  closed. Once per account; an ISO string in UTC, as `importedAt` is. */
export async function setDeviceRenderNoticeSeen(uid: string): Promise<void> {
  const docRef = doc(db, 'users', uid);
  await updateDoc(docRef, {
    deviceRenderNoticeSeenAt: new Date().toISOString(),
    updatedAt: serverTimestamp(),
  });
}

// Per-song preference writes (preferred keys, metronome settings, barstock
// prefs, reset-all) live in perSongPrefs.ts — the store owns addressing and
// per-entry FieldPath writes (#240). No dotted-string field paths here.

/**
 * Get display names for multiple users.
 * Returns a map of userId -> displayName (or email prefix if no displayName).
 */
export async function getUserDisplayNames(
  userIds: string[]
): Promise<Map<string, string>> {
  const displayNames = new Map<string, string>();

  if (userIds.length === 0) return displayNames;

  // Preserve the 30-ID lookup cap without spending slots on repeated users.
  // Individual reads remain allowed
  // when profile listing is denied; even an ID-filtered query is a list.
  const limitedIds = Array.from(new Set(userIds)).slice(0, 30);

  const results = await Promise.allSettled(
    limitedIds.map((userId) => getDoc(doc(db, 'users', userId)))
  );

  results.forEach((result) => {
    // An uncached profile rejects offline; keep names from successful reads.
    if (result.status === 'rejected') return;
    const docSnap = result.value;
    if (!docSnap.exists()) return;
    const data = docSnap.data();
    const displayName = data.displayName || data.email?.split('@')[0] || docSnap.id.slice(0, 8);
    displayNames.set(docSnap.id, displayName);
  });

  // Fill in any missing users with truncated ID
  for (const userId of userIds) {
    if (!displayNames.has(userId)) {
      displayNames.set(userId, userId.slice(0, 8) + '...');
    }
  }

  return displayNames;
}
