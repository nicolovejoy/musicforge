/**
 * PerSongPrefs — the per-song preference store, Firestore side.
 * Phase 1 of docs/archive.md (#240, #223): songID-first
 * keying, dual-write transition (see perSongPrefsLogic.ts for the policy).
 *
 * Every write is a per-entry FieldPath (object form) write:
 * - never string interpolation into field paths — `preferredKeys.${title}`
 *   fragments dotted titles ("St. Thomas" becomes a nested map) and throws on
 *   trailing periods ("E.S.P."), silently losing the pref;
 * - never whole-map rewrites — a whole-map write from a stale in-memory
 *   profile resurrects entries another device just deleted (#219 bug class);
 * - a set()/clear() touches every key in writeKeys(ref) — storageKey and,
 *   when the song has a songID, the compat title key — in one updateDoc, so
 *   readers on either keying policy see a consistent value or none at all.
 *
 * Pure logic (registry, refs, keying, tolerant decode) lives in
 * perSongPrefsLogic.ts. This module is the only place preference writes touch
 * Firestore; the old userProfileService write helpers are gone so no bypass
 * path remains.
 */

import { doc, updateDoc, deleteField, serverTimestamp, FieldPath } from 'firebase/firestore';
import { db } from '../firebase';
import type { UserProfile, SongMetronomeSettings, BarstockDefaults } from '@/types/userProfile';
import type { ChordNames } from '@/lib/chordNumerals';
import {
  ASPECTS,
  SONG_KEYED_ASPECTS,
  chordNamesWriteValue,
  preferredKeyWriteValue,
  writeKeys,
  resolveEntry,
  type AspectId,
  type PrefRef,
  type SongRef,
} from './perSongPrefsLogic';

export { chartRefFor, BARSTOCK_CHART_KEY } from './perSongPrefsLogic';
export type { SongRef, ChartRef, PrefRef, AspectId } from './perSongPrefsLogic';

/** Every FieldPath a write to this aspect/ref must touch (dual-write, see module doc). */
function entryPaths(aspect: AspectId, ref: PrefRef): FieldPath[] {
  const field = ASPECTS[aspect].field;
  return writeKeys(ref).map((key) => new FieldPath(field, key));
}

function userDoc(uid: string) {
  return doc(db, 'users', uid);
}

// --- The five verbs ----------------------------------------------------------

/** Read one entry from a profile snapshot: songID-first with title fallback (tolerant: corrupt entries read as undefined). */
export function get(profile: UserProfile | null, aspect: AspectId, ref: PrefRef): unknown {
  const spec = ASPECTS[aspect];
  const map = (profile as Record<string, unknown> | null)?.[spec.field];
  if (typeof map !== 'object' || map === null) return undefined;
  return spec.decodeEntry(resolveEntry(map as Record<string, unknown>, ref));
}

/** Set one entry. null/undefined value clears it (sparse storage). Dual-writes every key in writeKeys(ref). */
export async function set(uid: string, aspect: AspectId, ref: PrefRef, value: unknown): Promise<void> {
  const isClear = value === null || value === undefined;
  const fieldsAndValues: unknown[] = [];
  for (const path of entryPaths(aspect, ref)) {
    fieldsAndValues.push(path, isClear ? deleteField() : value);
  }
  fieldsAndValues.push('updatedAt', serverTimestamp());
  const [first, second, ...rest] = fieldsAndValues;
  await updateDoc(userDoc(uid), first as FieldPath, second, ...rest);
}

/** Clear one entry — every key in writeKeys(ref); missing the compat key would leave a stale entry the title fallback resurrects. */
export async function clear(uid: string, aspect: AspectId, ref: PrefRef): Promise<void> {
  await set(uid, aspect, ref, null);
}

/** Clear every per-song aspect for one song, per-entry (octave excluded — Phase 1 owns it). */
export async function resetAll(uid: string, ref: PrefRef): Promise<void> {
  const fieldsAndValues: unknown[] = [];
  for (const aspect of SONG_KEYED_ASPECTS) {
    for (const path of entryPaths(aspect, ref)) {
      fieldsAndValues.push(path, deleteField());
    }
  }
  fieldsAndValues.push('updatedAt', serverTimestamp());
  const [first, second, ...rest] = fieldsAndValues;
  await updateDoc(userDoc(uid), first as FieldPath, second, ...rest);
}

/**
 * #202: sweep every per-song preference in one write. Deletes the song-keyed
 * maps (including the octave/lyrics maps the retired iOS app wrote, so a reset is complete
 * for them too) plus global barstock defaults. Setlist items/renditions
 * live in the setlists collection and are untouched by definition.
 */
export async function resetEverything(uid: string): Promise<void> {
  await updateDoc(userDoc(uid), {
    preferredKeys: deleteField(),
    preferredOctaveOffsets: deleteField(),
    preferredLyricsLanguages: deleteField(),
    metronomeSettings: deleteField(),
    barstockSongPrefs: deleteField(),
    barstockChordNames: deleteField(),
    preferredVersions: deleteField(),
    barstockDefaults: deleteField(),
    updatedAt: serverTimestamp(),
  });
}

// --- Typed per-aspect helpers (the call-site API) ----------------------------

export function getPreferredKey(profile: UserProfile | null, ref: SongRef): string | undefined {
  return get(profile, 'preferredKey', ref) as string | undefined;
}

/**
 * Sparse storage: a key equal to the song's default clears the entry.
 *
 * #275: both sides normalize first. The barstock viewer hands this chart form
 * ('Am') while the catalog default is API form ('am'), so a raw string compare
 * never matched and a barstock song's entry could only accumulate. The stored
 * value is the canonical API form in the song's mode — mode is a property of
 * the song, not of the picker button that was tapped.
 */
export async function setPreferredKey(uid: string, ref: SongRef, key: string, defaultKey: string): Promise<void> {
  await set(uid, 'preferredKey', ref, preferredKeyWriteValue(key, defaultKey));
}

export function getSongMetronomeSettings(profile: UserProfile | null, ref: SongRef): SongMetronomeSettings | undefined {
  return get(profile, 'metronome', ref) as SongMetronomeSettings | undefined;
}

/** Sparse storage: null or empty settings clear the entry. */
export async function setSongMetronomeSettings(
  uid: string,
  ref: SongRef,
  settings: SongMetronomeSettings | null
): Promise<void> {
  const value = settings === null || Object.keys(settings).length === 0 ? null : settings;
  await set(uid, 'metronome', ref, value);
}

/**
 * #1074: how this reader sees one song's BarStock chords. Sparse: letters
 * (the default) clears the entry; numerals stores 'numerals' on every key in
 * writeKeys(ref).
 */
export async function setChordNames(uid: string, ref: SongRef, choice: ChordNames): Promise<void> {
  await set(uid, 'chordNames', ref, chordNamesWriteValue(choice));
}

/**
 * Chart import Phase 3: pin one version of a song as the person's default.
 * `songId` null clears the pin. The ref is { title: groupKey }: no song id, so
 * no compat key.
 */
export async function setPreferredVersion(uid: string, groupKey: string, songId: string | null): Promise<void> {
  await set(uid, 'preferredVersion', { title: groupKey }, songId);
}

/** Global (user-scoped) barstock defaults — a single field, not title-keyed. */
export async function setBarstockDefaults(uid: string, defaults: BarstockDefaults | null): Promise<void> {
  await updateDoc(userDoc(uid), {
    barstockDefaults: defaults === null || Object.keys(defaults).length === 0 ? deleteField() : defaults,
    updatedAt: serverTimestamp(),
  });
}
