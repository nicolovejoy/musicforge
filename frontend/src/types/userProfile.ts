import type { ListenService } from '@/utils/listenLink';
import type { MailingListPrefs } from '@/utils/mailingListsLogic';

/** `none`: no measure lines. `chords`: a short line in the chord row only.
 *  `full`: through the chord row and the lyric, as the paged viewer drew
 *  them before #667. */
export type BarlineStyle = 'none' | 'chords' | 'full';

export interface SongMetronomeSettings {
  bpm?: number;
  timeSignature?: string;
  subdivisionFeel?: string;
  /** Per-beat accent/normal/mute pattern (#200); loosely-typed strings on the
   *  wire — the reducer sanitizes unknown values on read. */
  beatLevels?: string[];
}

export interface BarstockDefaults {
  textScale?: number;
  spacing?: number;
  showBarlines?: boolean;
  /** Paged viewer only: steps larger (or one smaller) than the auto-fit size.
   *  Account-wide, never per chart, never in a ChartRendition (spec decision
   *  10). Resolve with `resolvePageTextStep` (lib/songbookTextStep.ts). */
  pageTextStep?: number;
  /** Paged viewer only: how the measure lines draw. Account-wide, never per
   *  chart, never in a ChartRendition (#667). Resolve with
   *  `resolveBarlineStyle` (lib/songbookBarlines.ts); `showBarlines` stays
   *  the scroll viewer's boolean and the fallback for accounts that never set
   *  a style. */
  barlineStyle?: BarlineStyle;
  /** The chords view's Lyrics switch (#1087). Account-wide, never per chart, never in a
   *  ChartRendition. Absent = on. Resolve with resolveChordsViewLyrics (utils/chordsViewLogic.ts). */
  chordsViewLyrics?: boolean;
}

/** Metronome preview on chart open (features plan 2026-09-25). Personal,
 *  never part of a ChartRendition. Stored sparse on the profile doc; resolve
 *  with `resolveMetronomePreviewPrefs` (components/metronomeReducer.ts). */
export interface MetronomePreviewPrefs {
  audio: boolean;
  visual: boolean;
  /** 0..4; 0 = off. */
  measures: number;
}

/** The release of Eric's library bundle this account last imported: the
 *  manifest's `release` (the zip is the truth), stamped when the import ended. */
export interface LastImportedRelease {
  ordinal: number;
  tag: string;
  /** ISO string. */
  importedAt: string;
}

export interface UserProfile {
  instrument: string;
  displayName: string;
  preferredKeys?: Record<string, string>;
  preferredLyricsLanguages?: Record<string, string>;  // songTitle -> language (sparse; historically written by the retired iOS app)
  preferredOctaveOffsets?: Record<string, number>; // songTitle/songID -> octaveOffset; written by the retired iOS app, read-only (#462)
  groups?: string[];           // group IDs user belongs to
  lastUsedGroupId?: string;    // for default group selection
  metronomeAutoStart?: boolean;
  metronomePreview?: Partial<MetronomePreviewPrefs>; // sparse; unset = defaults (measures 2, outputs off)
  printNoteNames?: boolean;    // per-user "always/never" render pref (#140 Part C)
  multiMeasureChords?: boolean; // show a chord symbol only when it changes (#524)
  chartLayout?: 'compact' | 'extraCompact'; // how tightly a LilyPond chart is laid out (#987); absent = Spacious
  hideLyrics?: boolean;        // draw LilyPond charts without lyrics (#987); absent = off
  barstockWrittenPitch?: boolean; // BarStock chords drawn in the player's written pitch (#197); absent = ON (the one pref that defaults on)
  barstockLowercaseMinorNumerals?: boolean; // minor, diminished and half-diminished chords drawn in lower-case numerals (iim7); absent = off. Personal, never in a rendition
  // printLayout (#258, #753) was removed by #772: a stored value is ignored.
  listenService?: ListenService; // Listen button target (#328); unset = YouTube
  mailingLists?: MailingListPrefs;           // per-list subscribe state (sparse; unset = list default, off: email is opt-in) (#398)
  lastImportedRelease?: LastImportedRelease; // Eric's library release last imported on any device (render on device, Task 3.2)
  acceptedTermsVersion?: string;             // the terms version agreed at sign-in; absent = never asked (#580)
  deviceRenderNoticeSeenAt?: string;         // ISO string, UTC: when the notice "Charts now draw on your device" was closed, or when the profile was made; absent = owed (device library, Phase 3)
  metronomeSettings?: Record<string, SongMetronomeSettings>;
  barstockDefaults?: BarstockDefaults;
  barstockSongPrefs?: Record<string, BarstockDefaults>;  // songTitle -> per-song display prefs (sparse)
  preferredVersions?: Record<string, string>;  // song group key -> pinned song id (chart import Phase 3); sparse
  barstockChordNames?: Record<string, 'numerals'>;  // songID (and title) -> 'numerals' (#1074); sparse, absent = letters. Your view, never in a rendition
  createdAt: Date;
  updatedAt: Date;
}

export interface UserProfileData {
  instrument: string;
  displayName: string;
  preferredKeys?: Record<string, string>;
  preferredLyricsLanguages?: Record<string, string>;
  preferredOctaveOffsets?: Record<string, number>;
  groups?: string[];
  lastUsedGroupId?: string;
  metronomeAutoStart?: boolean;
  metronomePreview?: Partial<MetronomePreviewPrefs>; // sparse; unset = defaults (measures 2, outputs off)
  printNoteNames?: boolean;    // per-user "always/never" render pref (#140 Part C)
  multiMeasureChords?: boolean; // show a chord symbol only when it changes (#524)
  chartLayout?: 'compact' | 'extraCompact'; // how tightly a LilyPond chart is laid out (#987); absent = Spacious
  hideLyrics?: boolean;        // draw LilyPond charts without lyrics (#987); absent = off
  barstockWrittenPitch?: boolean; // BarStock chords drawn in the player's written pitch (#197); absent = ON (the one pref that defaults on)
  barstockLowercaseMinorNumerals?: boolean;
  // printLayout (#258, #753) was removed by #772: a stored value is ignored.
  listenService?: ListenService; // Listen button target (#328); unset = YouTube
  mailingLists?: MailingListPrefs;           // per-list subscribe state (sparse; unset = list default, off: email is opt-in) (#398)
  lastImportedRelease?: LastImportedRelease; // Eric's library release last imported on any device (render on device, Task 3.2)
  acceptedTermsVersion?: string;             // the terms version agreed at sign-in; absent = never asked (#580)
  deviceRenderNoticeSeenAt?: string;         // ISO string, UTC; absent = the notice is owed (device library, Phase 3)
  metronomeSettings?: Record<string, SongMetronomeSettings>;
  barstockDefaults?: BarstockDefaults;
  barstockSongPrefs?: Record<string, BarstockDefaults>;
  barstockChordNames?: Record<string, 'numerals'>;
  preferredVersions?: Record<string, string>;
  createdAt: unknown;
  updatedAt: unknown;
}
