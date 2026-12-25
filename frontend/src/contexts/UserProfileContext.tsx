/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo, type ReactNode } from 'react';
import { useAuth } from './AuthContext';
import type { LastImportedRelease, UserProfile, SongMetronomeSettings, BarstockDefaults, MetronomePreviewPrefs } from '@/types/userProfile';
import { isListenService, DEFAULT_LISTEN_SERVICE, type ListenService } from '@/utils/listenLink';
import {
  subscribeToProfile,
  createProfile as createProfileService,
  updateProfile as updateProfileService,
  setMetronomeAutoStart as setMetronomeAutoStartService,
  setPrintNoteNames as setPrintNoteNamesService,
  setMultiMeasureChords as setMultiMeasureChordsService,
  setChartLayout as setChartLayoutService,
  setHideLyricsPreference as setHideLyricsPreferenceService,
  setBarstockWrittenPitch as setBarstockWrittenPitchService,
  setBarstockLowercaseMinorNumerals as setBarstockLowercaseMinorNumeralsService,
  setListenService as setListenServiceService,
  setMetronomePreviewItem as setMetronomePreviewItemService,
  setMailingListItem as setMailingListItemService,
  setLastImportedRelease as setLastImportedReleaseService,
  setDeviceRenderNoticeSeen as setDeviceRenderNoticeSeenService,
} from '@/services/userProfileService';
import { recordConsent as recordConsentService } from '@/services/consentService';
import { TERMS_VERSION, type HeardAbout } from '@/utils/consentGateLogic';
import type { MailingListId, MailingListPrefs } from '@/utils/mailingListsLogic';
import * as perSongPrefs from '@/services/perSongPrefs';
import type { SongRef } from '@/services/perSongPrefsLogic';
import { setPersonalRenderParams } from '@/services/api';
import type { ChartLayout } from '@/utils/chartLayout';
import type { ChordNames } from '@/lib/chordNumerals';
import { personalRenderParamsFrom } from '@/utils/personalRenderParams';
import { profileContentEqual } from '@/utils/profileEquality';
import { subscribeWithRetry } from '@/utils/subscribeWithRetry';
import { IS_E2E, e2eProfile, e2eForcedNoProfile } from '@/e2e/seam';
import { profileNameToMirror } from './userProfileNameSyncLogic';

declare const __BUILD_TIME__: string;

interface UserProfileContextType {
  profile: UserProfile | null;
  loading: boolean;
  createProfile: (data: { instrument: string; displayName: string }) => Promise<void>;
  updateProfile: (data: Partial<Pick<UserProfile, 'instrument' | 'displayName'>>) => Promise<void>;
  getPreferredKey: (ref: SongRef, defaultKey: string) => string;
  setPreferredKey: (ref: SongRef, key: string, defaultKey: string) => Promise<void>;
  metronomeAutoStart: boolean;
  setMetronomeAutoStart: (enabled: boolean) => Promise<void>;
  printNoteNames: boolean;
  setPrintNoteNames: (enabled: boolean) => Promise<void>;
  multiMeasureChords: boolean;
  setMultiMeasureChords: (enabled: boolean) => Promise<void>;
  /** #987: how tightly LilyPond charts are laid out; always one of the three
   *  levels ('spacious' when the profile holds nothing or an unknown value). */
  chartLayout: ChartLayout;
  setChartLayout: (level: ChartLayout) => Promise<void>;
  /** #987: draw LilyPond charts without lyrics. Named for the preference so it
   *  is never confused with a chart's own `hideLyrics` option. */
  hideLyricsPreference: boolean;
  setHideLyricsPreference: (enabled: boolean) => Promise<void>;
  /** #197: BarStock chord symbols drawn in the player's written pitch. Default ON;
   *  the viewer still needs a transposing instrument and a chart with a Key: header. */
  barstockWrittenPitch: boolean;
  setBarstockWrittenPitch: (enabled: boolean) => Promise<void>;
  /** Minor, diminished and half-diminished chords drawn with lower-case numerals
   *  (iim7) wherever a chord chart shows numerals. Default OFF; personal. */
  lowercaseMinorNumerals: boolean;
  setLowercaseMinorNumerals: (enabled: boolean) => Promise<void>;
  listenService: ListenService;
  setListenService: (service: ListenService) => Promise<void>;
  /** Sparse stored prefs; resolve with `resolveMetronomePreviewPrefs`. */
  metronomePreview: Partial<MetronomePreviewPrefs> | undefined;
  setMetronomePreviewItem: <K extends keyof MetronomePreviewPrefs>(key: K, value: MetronomePreviewPrefs[K]) => Promise<void>;
  /** Sparse stored overrides; resolve with `resolveMailingListSubscriptions`. */
  mailingLists: MailingListPrefs | undefined;
  setMailingListItem: (key: MailingListId, subscribed: boolean) => Promise<void>;
  /** #580: record acceptance of the current terms version and mark the profile, in one batch. */
  recordConsent: (input: { heardAbout?: HeardAbout; emailOptIn?: boolean }) => Promise<void>;
  /** Render on device, Task 3.2: the library release this account now holds. */
  setLastImportedRelease: (release: LastImportedRelease) => Promise<void>;
  /** Device library, Phase 3: the notice "Charts now draw on your device" was closed. */
  setDeviceRenderNoticeSeen: () => Promise<void>;
  getSongMetronomeSettings: (ref: SongRef) => SongMetronomeSettings | null;
  setSongMetronomeSettings: (ref: SongRef, settings: SongMetronomeSettings | null) => Promise<void>;
  getBarstockDefaults: () => BarstockDefaults | undefined;
  setBarstockDefaults: (defaults: BarstockDefaults | null) => Promise<void>;
  /** #1074: Your view's Chords row, per song. Read it with `chordNamesFor(profile?.barstockChordNames, ref)`. */
  setChordNames: (ref: SongRef, choice: ChordNames) => Promise<void>;
  /** Chart import Phase 3: pin one version of a song (`songId`), or clear the pin (null). Read pins with `pinnedVersionFor(profile?.preferredVersions, groupKey)`. */
  setPreferredVersion: (groupKey: string, songId: string | null) => Promise<void>;
  resetAllSongPreferences: () => Promise<void>;
}

const UserProfileContext = createContext<UserProfileContextType | null>(null);

export function UserProfileProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  // The held answer is one value, `{ uid, profile }`, so the profile can never be
  // paired with another account's uid. `held.uid` is the account the answer is
  // for; `held.profile` is null when that account has no profile doc (a new
  // account in onboarding). #580: when the Auth uid changes straight from A to B
  // (no null user between), the held answer is still A's until B's first
  // snapshot, and the consent gate must not read it as B's.
  const [held, setHeld] = useState<{ uid: string; profile: UserProfile | null } | null>(null);
  // e2e: a fixed mock profile, exposed whatever the uid (no Firestore; compile-stripped in real builds).
  const [e2eFixed] = useState<UserProfile | null>(() => (IS_E2E && !e2eForcedNoProfile() ? e2eProfile : null));
  const heldIsCurrent = !!user && held !== null && held.uid === user.uid;
  const profile: UserProfile | null = IS_E2E ? e2eFixed : heldIsCurrent ? held.profile : null;
  // Loading while someone is signed in and no answer for them has arrived.
  const loading = IS_E2E ? false : !!user && !heldIsCurrent;
  // uid whose Auth name has already been mirrored into the profile this sign-in.
  const nameSyncedFor = useRef<string | null>(null);

  useEffect(() => {
    if (IS_E2E) return; // e2e: use mock profile, skip Firestore subscription (compile-stripped in real builds)
    if (!user) {
      setHeld(null); // eslint-disable-line react-hooks/set-state-in-effect -- reset on logout
      return;
    }

    const uid = user.uid;
    // subscribeWithRetry: `onSnapshot`'s error callback terminates the
    // listener, and without a resubscribe this profile — and everything
    // downstream of it (`instrument`, which gates the catalog fetch that
    // feeds Browse/History) — would be stuck exactly as it was at the moment
    // of the error, for the rest of the tab's life. Most likely to fire on a
    // cold second tab: no warm IndexedDB cache, so the very first listener
    // has to round-trip the server, widening the window where it can race
    // the auth credential attaching and see a transient permission error.
    //
    // `onError` deliberately touches NEITHER the held answer (so neither `profile` nor `loading`): this
    // context has no third "unavailable" state the way SongAnnotationsProvider
    // does, and flipping `loading` false while `profile` is still null would
    // render <OnboardingModal /> — asking an existing user to recreate their
    // profile — which is worse than the spinner it would replace. Leaving
    // both alone means a transient error here is invisible to the user: the
    // spinner just runs a little longer while the retry resubscribes, and a
    // real profile that was already loaded stays on screen untouched.
    const unsubscribe = subscribeWithRetry<UserProfile | null>(
      (onNext, onError) => subscribeToProfile(user.uid, onNext, onError),
      {
        onData: (newProfile) => {
          // Ignore touch-only writes (e.g. another device bumping updatedAt):
          // keeping the previous reference bails out of the provider re-render,
          // so the rest of the app doesn't flicker/refetch once per write.
          setHeld(prev => (prev && prev.uid === uid && profileContentEqual(prev.profile, newProfile)
            ? prev
            : { uid, profile: newProfile }));
        },
        onError: () => {
          // A resubscribe is already scheduled by subscribeWithRetry.
          // console.error already happened inside subscribeToProfile.
        },
      }
    );

    return unsubscribe;
  }, [user]);

  // #891: mirror the Auth display name into the profile when they differ, at
  // most one write per sign-in. The ref is set before the write so a snapshot
  // arriving before it lands cannot trigger a second one.
  useEffect(() => {
    if (IS_E2E) return;
    if (!user) {
      nameSyncedFor.current = null;
      return;
    }
    if (!profile || nameSyncedFor.current === user.uid) return;
    const name = profileNameToMirror(user.displayName, profile.displayName);
    if (name === null) return;
    nameSyncedFor.current = user.uid;
    updateProfileService(user.uid, { displayName: name }).catch((err) => {
      console.error('Failed to mirror Auth display name into profile:', err);
    });
  }, [user, profile]);

  // All exported functions are identity-stable across provider re-renders.
  // Downstream hooks put them in dependency arrays (useSongViewer's side-effect
  // executor -> dispatchAction -> viewer persist effects); an unstable identity
  // here once closed a write loop: persist -> profile snapshot -> new function
  // identities -> persist effect re-fires -> write, at ~1Hz.
  const createProfile = useCallback(async (data: { instrument: string; displayName: string }) => {
    if (!user) throw new Error('Must be signed in to create profile');
    await createProfileService(user.uid, data);
  }, [user]);

  const updateProfile = useCallback(async (data: Partial<Pick<UserProfile, 'instrument' | 'displayName'>>) => {
    if (!user) throw new Error('Must be signed in to update profile');
    await updateProfileService(user.uid, data);
  }, [user]);

  const getPreferredKey = useCallback((ref: SongRef, defaultKey: string): string => {
    return perSongPrefs.getPreferredKey(profile, ref) ?? defaultKey;
  }, [profile]);

  const setPreferredKey = useCallback(async (ref: SongRef, key: string, defaultKey: string) => {
    if (!user) throw new Error('Must be signed in to set preferred key');
    await perSongPrefs.setPreferredKey(user.uid, ref, key, defaultKey);
  }, [user]);

  const metronomeAutoStart = profile?.metronomeAutoStart ?? false;

  const setMetronomeAutoStart = useCallback(async (enabled: boolean) => {
    if (!user) throw new Error('Must be signed in to set metronome auto-start');
    await setMetronomeAutoStartService(user.uid, enabled);
  }, [user]);

  const printNoteNames = profile?.printNoteNames ?? false;

  const setPrintNoteNames = useCallback(async (enabled: boolean) => {
    if (!user) throw new Error('Must be signed in to set print note names');
    await setPrintNoteNamesService(user.uid, enabled);
  }, [user]);

  const multiMeasureChords = profile?.multiMeasureChords ?? false;

  const setMultiMeasureChords = useCallback(async (enabled: boolean) => {
    if (!user) throw new Error('Must be signed in to set chord-symbol repetition');
    await setMultiMeasureChordsService(user.uid, enabled);
  }, [user]);

  // #987: the two LilyPond layout preferences. The stored layout is only ever
  // 'compact' or 'extraCompact'; absent (or anything else) reads as Spacious.
  const chartLayout: ChartLayout =
    profile?.chartLayout === 'compact' || profile?.chartLayout === 'extraCompact'
      ? profile.chartLayout
      : 'spacious';

  const setChartLayout = useCallback(async (level: ChartLayout) => {
    if (!user) throw new Error('Must be signed in to set chart layout');
    await setChartLayoutService(user.uid, level);
  }, [user]);

  const hideLyricsPreference = profile?.hideLyrics ?? false;

  const setHideLyricsPreference = useCallback(async (enabled: boolean) => {
    if (!user) throw new Error('Must be signed in to set hide lyrics');
    await setHideLyricsPreferenceService(user.uid, enabled);
  }, [user]);

  // #197: BarStock chords in written pitch for a transposing instrument. The
  // one pref that defaults ON: an absent field reads true. Personal, never on
  // a rendition; the viewer applies it only for a Bb or Eb instrument.
  const barstockWrittenPitch = profile?.barstockWrittenPitch ?? true;

  const setBarstockWrittenPitch = useCallback(async (enabled: boolean) => {
    if (!user) throw new Error('Must be signed in to set written pitch');
    await setBarstockWrittenPitchService(user.uid, enabled);
  }, [user]);

  // Lower-case numerals for minor chords: an absent field reads false.
  // Personal, never on a rendition, a setlist item or a Groove Sync message.
  const lowercaseMinorNumerals = profile?.barstockLowercaseMinorNumerals ?? false;

  const setLowercaseMinorNumerals = useCallback(async (enabled: boolean) => {
    if (!user) throw new Error('Must be signed in to set lowercase numerals');
    await setBarstockLowercaseMinorNumeralsService(user.uid, enabled);
  }, [user]);

  // #328: Listen button target. Stored prefs may hold a retired id — guard
  // so a stale value falls back to the default instead of a dead URL.
  const listenService: ListenService = isListenService(profile?.listenService)
    ? profile.listenService
    : DEFAULT_LISTEN_SERVICE;

  const setListenService = useCallback(async (service: ListenService) => {
    if (!user) throw new Error('Must be signed in to set listen service');
    await setListenServiceService(user.uid, service);
  }, [user]);

  // Metronome preview on chart open (features plan 2026-09-25).
  const metronomePreview = profile?.metronomePreview;

  const setMetronomePreviewItem = useCallback(
    async <K extends keyof MetronomePreviewPrefs>(key: K, value: MetronomePreviewPrefs[K]) => {
      if (!user) throw new Error('Must be signed in to change the metronome preview');
      await setMetronomePreviewItemService(user.uid, key, value);
    },
    [user],
  );

  // Email preferences (#398): which lists an account is subscribed to.
  const mailingLists = profile?.mailingLists;

  const setMailingListItem = useCallback(async (key: MailingListId, subscribed: boolean) => {
    if (!user) throw new Error('Must be signed in to change mailing list preferences');
    await setMailingListItemService(user.uid, key, subscribed);
  }, [user]);

  const recordConsent = useCallback(async (input: { heardAbout?: HeardAbout; emailOptIn?: boolean }) => {
    if (IS_E2E) return; // e2e: no Firestore (compile-stripped in real builds)
    if (!user) throw new Error('Must be signed in to record consent');
    await recordConsentService(user.uid, { termsVersion: TERMS_VERSION, build: __BUILD_TIME__, ...input });
  }, [user]);

  const setLastImportedRelease = useCallback(async (release: LastImportedRelease) => {
    if (!user) throw new Error('Must be signed in to record the imported release');
    await setLastImportedReleaseService(user.uid, release);
  }, [user]);

  const setDeviceRenderNoticeSeen = useCallback(async () => {
    if (IS_E2E) return; // e2e: no Firestore (compile-stripped in real builds)
    if (!user) throw new Error('Must be signed in to record the notice as seen');
    await setDeviceRenderNoticeSeenService(user.uid);
  }, [user]);

  // Push personal render params into the api layer whenever they change, so
  // they are merged into every PDF render. When off/unset, omit each param so
  // the default cache key stays clean; backend defaults are off.
  // A layout effect, not a passive one: React runs a child's passive effects
  // before its parent's in one commit, so a descendant's fetch effect (a setlist
  // row refetching after a Layout change, #987) would otherwise start while the
  // holder still held the old preference and cache that PDF under the new
  // signature. Layout effects of the whole commit run before any passive effect.
  useLayoutEffect(() => {
    setPersonalRenderParams(personalRenderParamsFrom({
      printNoteNames: profile?.printNoteNames,
      multiMeasureChords: profile?.multiMeasureChords,
      chartLayout,
      hideLyrics: profile?.hideLyrics,
    }));
  }, [profile?.printNoteNames, profile?.multiMeasureChords, chartLayout, profile?.hideLyrics]);

  const getSongMetronomeSettings = useCallback((ref: SongRef): SongMetronomeSettings | null => {
    return perSongPrefs.getSongMetronomeSettings(profile, ref) ?? null;
  }, [profile]);

  const setSongMetronomeSettings = useCallback(async (ref: SongRef, settings: SongMetronomeSettings | null) => {
    if (!user) throw new Error('Must be signed in to set metronome settings');
    await perSongPrefs.setSongMetronomeSettings(user.uid, ref, settings);
  }, [user]);

  const getBarstockDefaults = useCallback((): BarstockDefaults | undefined => {
    return profile?.barstockDefaults;
  }, [profile]);

  const setBarstockDefaults = useCallback(async (defaults: BarstockDefaults | null) => {
    if (!user) throw new Error('Must be signed in to set barstock defaults');
    await perSongPrefs.setBarstockDefaults(user.uid, defaults);
  }, [user]);

  const setChordNames = useCallback(async (ref: SongRef, choice: ChordNames) => {
    if (!user) throw new Error('Must be signed in to set chord names');
    await perSongPrefs.setChordNames(user.uid, ref, choice);
  }, [user]);

  const setPreferredVersion = useCallback(async (groupKey: string, songId: string | null) => {
    if (!user || IS_E2E) return;
    await perSongPrefs.setPreferredVersion(user.uid, groupKey, songId);
  }, [user]);

  const resetAllSongPreferences = useCallback(async () => {
    if (!user) throw new Error('Must be signed in to reset song preferences');
    await perSongPrefs.resetEverything(user.uid);
  }, [user]);

  const value = useMemo(() => ({
    profile,
    loading,
    createProfile,
    updateProfile,
    getPreferredKey,
    setPreferredKey,
    metronomeAutoStart,
    setMetronomeAutoStart,
    printNoteNames,
    setPrintNoteNames,
    multiMeasureChords,
    setMultiMeasureChords,
    chartLayout,
    setChartLayout,
    hideLyricsPreference,
    setHideLyricsPreference,
    barstockWrittenPitch,
    setBarstockWrittenPitch,
    lowercaseMinorNumerals,
    setLowercaseMinorNumerals,
    listenService,
    setListenService,
    metronomePreview,
    setMetronomePreviewItem,
    mailingLists,
    setMailingListItem,
    recordConsent,
    setLastImportedRelease,
    setDeviceRenderNoticeSeen,
    getSongMetronomeSettings,
    setSongMetronomeSettings,
    getBarstockDefaults,
    setBarstockDefaults,
    setChordNames,
    setPreferredVersion,
    resetAllSongPreferences,
  }), [
    profile,
    loading,
    createProfile,
    updateProfile,
    getPreferredKey,
    setPreferredKey,
    metronomeAutoStart,
    setMetronomeAutoStart,
    printNoteNames,
    setPrintNoteNames,
    multiMeasureChords,
    setMultiMeasureChords,
    chartLayout,
    setChartLayout,
    hideLyricsPreference,
    setHideLyricsPreference,
    barstockWrittenPitch,
    setBarstockWrittenPitch,
    lowercaseMinorNumerals,
    setLowercaseMinorNumerals,
    listenService,
    setListenService,
    metronomePreview,
    setMetronomePreviewItem,
    mailingLists,
    setMailingListItem,
    recordConsent,
    setLastImportedRelease,
    setDeviceRenderNoticeSeen,
    getSongMetronomeSettings,
    setSongMetronomeSettings,
    getBarstockDefaults,
    setBarstockDefaults,
    setChordNames,
    setPreferredVersion,
    resetAllSongPreferences,
  ]);

  return (
    <UserProfileContext.Provider value={value}>
      {children}
    </UserProfileContext.Provider>
  );
}

export function useUserProfile() {
  const context = useContext(UserProfileContext);
  if (!context) {
    throw new Error('useUserProfile must be used within a UserProfileProvider');
  }
  return context;
}
