/**
 * Key mode (major / minor) helpers — #275, phase 2 of #240.
 *
 * Phase 1 made every READ tolerant of the two spellings a key can have
 * (`normalizeKeyToApi`). This module is the write half: a key picker offers
 * one button per pitch, and the mode belongs to the song, not to the button.
 * So the picker labels and the value it emits both take their mode from the
 * song's key, and the preferred-key write stores the canonical API form.
 *
 * Mode is not a user choice — there is no UI that turns a minor song major —
 * which is why `canonicalKeyForSong` adopts the song's mode rather than
 * trusting its caller. Before this, a minor song's stored preference held a
 * major key (61 of 61 entries in the reporter's account) and the sparse-clear
 * comparison could never match, so a minor song's entry could only accumulate.
 *
 * Ported from the retired iOS app's KeyMode (KeyMode.swift). Contract fixture:
 * tests/fixtures/key-form-contracts.json (`modeCarrying`).
 */

import { normalizeKeyToApi } from './keyConvert';

/** Whether a key carries the minor mode, in any spelling ('am', 'Ebm', 'F# minor'). */
export function isMinorKey(key: string): boolean {
  const normalized = normalizeKeyToApi(key);
  return normalized.length > 1 && normalized.endsWith('m');
}

/** Form-insensitive key equality: 'Am' === 'am' === 'A minor'. */
export function sameKey(a: string, b: string): boolean {
  return normalizeKeyToApi(a) === normalizeKeyToApi(b);
}

/**
 * Give `key` the mode of `reference`, keeping `key`'s own spelling.
 *
 * This is what a picker button emits: the button carries a pitch ('Eb' on the
 * barstock viewer, 'ef' in Chart Options) and the song supplies the mode, so a
 * minor song's picker emits 'Ebm' / 'efm'. A reference that normalizes to
 * nothing (missing default key) leaves the pick alone.
 */
export function withModeOf(key: string, reference: string): string {
  const trimmed = key.trim();
  if (trimmed === '' || normalizeKeyToApi(reference) === '') return trimmed;

  const refMinor = isMinorKey(reference);
  if (isMinorKey(trimmed) === refMinor) return trimmed;
  if (refMinor) return `${trimmed}m`;
  // Dropping the mode: a trailing marker comes straight off; a word form
  // ('A minor') has no marker to drop, so fall back to the canonical root.
  return trimmed.endsWith('m') ? trimmed.slice(0, -1) : normalizeKeyToApi(trimmed).replace(/m$/, '');
}

/**
 * The value a preferred-key write stores: canonical API form, in the song's
 * mode. 'Am' for a song in 'am' -> 'am'; 'C' for that same song -> 'cm'.
 */
export function canonicalKeyForSong(key: string, songDefaultKey: string): string {
  return withModeOf(normalizeKeyToApi(key), songDefaultKey);
}

/**
 * A picker button's display label: the pitch label plus the song's mode
 * marker. 'E♭' on a minor song reads 'E♭m'.
 */
export function keyLabelForSong(label: string, songDefaultKey: string): string {
  return isMinorKey(songDefaultKey) ? `${label}m` : label;
}
