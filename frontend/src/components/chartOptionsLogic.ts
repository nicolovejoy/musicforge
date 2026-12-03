/**
 * Pure form-state → rendition-patch logic for the Chart Options modal.
 *
 * One-click Chart Options (2026-08-12): every control applies immediately, so
 * the patch is built per change rather than once on a confirm button. This
 * module is the single place that turns modal form state into the
 * Partial<ChartRendition> handed to onUpdateRendition — extracted from the
 * old handleGenerate so it stays testable without rendering the modal.
 */

import type { ChartRendition } from '@/types/chartRendition';
import type { WrapperPreset } from '@/types/catalog';
import { currentPresetLabel } from './presetsLogic';
import { clampBpm } from './metronomeReducer';
import {
  LAYOUT_PARAM_NAMES,
  layoutFromOptions,
  layoutToOptions,
  type ChartLayout,
  type RenderParams,
} from '@/utils/chartLayout';

/** The modal's form state, as the pitch portion + mode-less lily key. */
export interface ChartOptionsFormState {
  /** Pitch portion in lily form ('c', 'ef') — mode marker re-added via isMinor. */
  concertKey: string;
  octaveOffset: number;
  enabledToggles: Set<string>;
  /** Names written to `options` as `false` (an explicit off, #987). A name that
   *  is also in `enabledToggles` is written `true`: enabled wins. */
  explicitOff?: Set<string>;
  choiceValues: Record<string, string>;
  /** Features plan 2026-09-25: a tempo to carry in the patch. `buildRenditionPatch`
   *  clamps it to the metronome range when present. NOT set by ChartOptionsModal:
   *  the modal sends a tempo commit as a raw `{ tempoBpm }` patch, and its form
   *  patches (key / octave / options) never carry tempo, so a queued form patch
   *  cannot revert a later commit. Kept for callers that build a form directly. */
  tempoBpm?: number;
}

/** A row's value in Chart Options: 'default' follows the personal preference
 *  (the names are absent from the rendition); anything else is an explicit
 *  choice stored in the rendition. */
export type LayoutChoice = ChartLayout | 'default';
export type LyricsChoice = 'default' | 'show' | 'hide';

type Sets = Pick<ChartOptionsFormState, 'enabledToggles' | 'explicitOff'>;

const HIDE_LYRICS = 'hideLyrics';

/** The Layout row's value. Reads tolerantly: when any of the three layout names
 *  is in either set the choice is explicit and its level comes from the names
 *  those sets describe, so a phase 2 item at Compact (two true names, no
 *  `noSectionBreaks` key) reads as Compact and not as 'default'. */
export function layoutChoiceOf(form: Sets): LayoutChoice {
  const options: RenderParams = {};
  for (const name of LAYOUT_PARAM_NAMES) {
    if (form.enabledToggles.has(name)) options[name] = true;
    else if (form.explicitOff?.has(name)) options[name] = false;
  }
  return layoutFromOptions(options) ?? 'default';
}

/** The Lyrics row's value. An enabled name wins over an explicit off, as in
 *  `buildRenditionPatch`. */
export function lyricsChoiceOf(form: Sets): LyricsChoice {
  if (form.enabledToggles.has(HIDE_LYRICS)) return 'hide';
  if (form.explicitOff?.has(HIDE_LYRICS)) return 'show';
  return 'default';
}

/** Both sets with `name` placed by `state`: true -> enabled, false -> explicit
 *  off, null -> in neither. Returns new sets; never mutates the input. */
function placeName(form: Sets, name: string, state: boolean | null): Required<Sets> {
  const enabledToggles = new Set(form.enabledToggles);
  const explicitOff = new Set(form.explicitOff ?? []);
  enabledToggles.delete(name);
  explicitOff.delete(name);
  if (state === true) enabledToggles.add(name);
  else if (state === false) explicitOff.add(name);
  return { enabledToggles, explicitOff };
}

/** The sets after a Layout pick. 'default' removes the three names from both;
 *  a level writes each name `true` or `false` (`layoutToOptions`), so an
 *  explicit Spacious is three `false` names. */
export function withLayoutChoice(form: Sets, choice: LayoutChoice): Required<Sets> {
  let out: Required<Sets> = {
    enabledToggles: new Set(form.enabledToggles),
    explicitOff: new Set(form.explicitOff ?? []),
  };
  const marks = choice === 'default' ? null : layoutToOptions(choice);
  for (const name of LAYOUT_PARAM_NAMES) {
    out = placeName(out, name, marks ? marks[name] : null);
  }
  return out;
}

/** The sets after a Lyrics pick: Show writes `hideLyrics: false`, Hide writes
 *  `true`, My default removes the name. */
export function withLyricsChoice(form: Sets, choice: LyricsChoice): Required<Sets> {
  return placeName(form, HIDE_LYRICS, choice === 'hide' ? true : choice === 'show' ? false : null);
}

/**
 * Build the rendition patch for a form state.
 *
 * - Enabled toggles land in `options` as `true`.
 * - Choice values land in `options`, except `lyricsLanguage` (lifted to its
 *   own rendition field) and `singerPreset` (#265 — never carried over from
 *   stale hydration; recomputed fresh below from live form state).
 * - When the state matches a wrapper preset, that preset's label is engraved
 *   as `options.singerPreset` (#265). The most specific match wins (most
 *   `options` keys). A Standard preset counts only when its subtitle differs
 *   from the base Standard subtitle, so the plain Standard chart stays blank
 *   (#228) while "Standard Key, Bill Evans Chords" is engraved. A preset
 *   matches only when the options its siblings set are at their defaults
 *   (#1054), read from `song.choiceDefaults` (each choice's first value).
 * - A minor song's key gets its mode marker back ('ef' → 'efm') so the
 *   stored preference matches the song's own key (#275).
 */
export function buildRenditionPatch(
  form: ChartOptionsFormState,
  song: {
    isMinor: boolean;
    presets?: WrapperPreset[];
    /** Each choice's default. Required: without it a choice at its default
     *  reads as a departure and the subtitle goes blank (#1054). */
    choiceDefaults: Record<string, string>;
  },
): Partial<ChartRendition> {
  const options: Record<string, string | boolean> = {};
  for (const t of form.enabledToggles) options[t] = true;
  // An explicit off is stored as `false` so it can override a personal setting.
  // A name that is also enabled stays `true`.
  if (form.explicitOff) {
    for (const t of form.explicitOff) {
      if (!form.enabledToggles.has(t)) options[t] = false;
    }
  }
  for (const [name, value] of Object.entries(form.choiceValues)) {
    if (name === 'lyricsLanguage' || name === 'singerPreset') continue;
    options[name] = value;
  }

  const lyricsLanguage =
    typeof form.choiceValues.lyricsLanguage === 'string' &&
    form.choiceValues.lyricsLanguage.length > 0
      ? form.choiceValues.lyricsLanguage
      : undefined;

  const singerPreset = currentPresetLabel(song.presets, {
    concertKey: form.concertKey,
    octaveOffset: form.octaveOffset,
    enabledToggles: form.enabledToggles,
    choiceValues: form.choiceValues,
  }, song.choiceDefaults);
  if (singerPreset) options.singerPreset = singerPreset;

  const patch: Partial<ChartRendition> = {
    concertKey: song.isMinor ? `${form.concertKey}m` : form.concertKey,
    octaveOffset: form.octaveOffset,
    options,
  };
  if (lyricsLanguage !== undefined) patch.lyricsLanguage = lyricsLanguage;
  if (form.tempoBpm !== undefined) patch.tempoBpm = clampBpm(form.tempoBpm);
  return patch;
}
