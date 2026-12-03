import type { WrapperPreset } from '@/types/catalog';
import { formatKey } from '@/types/catalog';
import { LAYOUT_PARAM_NAMES } from '@/utils/chartLayout';

/** The three layout names. A preset never reads or writes them: the Layout row
 *  owns them, and a preset click keeps whatever layout the player picked. So
 *  neither `applyPreset` nor `isPresetCurrent` looks at them (#987). */
const LAYOUT_NAMES: readonly string[] = LAYOUT_PARAM_NAMES;

/**
 * Compact chip label for a preset row.
 * Examples:
 *   "Standard Key (C)"
 *   "Blossom Dearie Key (G ↓1)"
 * Subtitle is the authored label; we append the key (and octave if non-zero)
 * so the user can read the chip without taping it.
 */
export function presetChipLabel(preset: WrapperPreset): string {
  return composeChipLabel(preset, preset.subtitle);
}

/** Subtitle text plus the key (and octave if non-zero) part, shared by both label paths. */
function composeChipLabel(preset: WrapperPreset, subtitleText: string): string {
  const keyDisplay = formatKey(preset.key);
  const octave =
    preset.octave === 0
      ? ''
      : preset.octave > 0
        ? ` ↑${preset.octave}`
        : ` ↓${Math.abs(preset.octave)}`;
  return `${subtitleText} (${keyDisplay}${octave})`;
}

/**
 * Visible chip labels for one song's whole preset list, in list order.
 * Starts from `presetChipLabel`. When two or more presets share a label and
 * differ in `options.hideLyrics`, the hideLyrics-on one(s) get ", No Lyrics"
 * after the subtitle ("Standard Key, No Lyrics (Dm)") so the chips can be told
 * apart. Unique labels never change, and presets that still collide after that
 * (same hideLyrics value) are left as they are. Chip text only: the engraved
 * subtitle (`currentPresetLabel`) keeps using `presetChipLabel`.
 */
export function presetChipLabels(presets: WrapperPreset[]): string[] {
  const labels = presets.map(presetChipLabel);
  return presets.map((preset, i) => {
    const label = labels[i];
    if (preset.options?.hideLyrics !== true) return label;
    const twinWithLyrics = presets.some(
      (other, j) => j !== i && labels[j] === label && other.options?.hideLyrics !== true,
    );
    return twinWithLyrics ? composeChipLabel(preset, `${preset.subtitle}, No Lyrics`) : label;
  });
}

/** Pitch-letter-only form of a key token ("efm" → "ef", "ef" → "ef"). */
function stripMode(key: string): string {
  return key.length > 1 && key.endsWith('m') ? key.slice(0, -1) : key;
}

const HIDE_LYRICS = 'hideLyrics';

type MatchState = {
  concertKey: string;
  octaveOffset: number;
  enabledToggles: Set<string>;
  choiceValues: Record<string, string>;
};

/**
 * #1054: the options another preset of the song sets and this one does not,
 * each with its kind (a boolean is a toggle, a string a choice). Layout names
 * are left out: the Layout row owns them (#987). An option no preset of the
 * song mentions is never here, so it stays as the person set it (#140).
 */
function siblingOnlyOptions(
  preset: WrapperPreset,
  presets: WrapperPreset[] | undefined,
): Map<string, 'toggle' | 'choice'> {
  const out = new Map<string, 'toggle' | 'choice'>();
  if (!presets) return out;
  const own = preset.options ?? {};
  for (const other of presets) {
    if (other === preset) continue;
    for (const [name, value] of Object.entries(other.options ?? {})) {
      if (LAYOUT_NAMES.includes(name) || name in own || out.has(name)) continue;
      out.set(name, typeof value === 'boolean' ? 'toggle' : 'choice');
    }
  }
  return out;
}

/**
 * True when the user's current modal state matches the preset, so the chip
 * can render in a "selected" style. Q3-decided: clef is NOT compared (it's a
 * reader-side preference, not a rendition field).
 *
 * Rules:
 *  - Concert key must match on the pitch letter (case-insensitive,
 *    mode-insensitive: a song's presets never change its mode, and the
 *    catalog's default_key doesn't reliably carry the 'm' minor suffix —
 *    e.g. Nature Boy 4/4 is default_key "d" with presets "am"/"em"/"gm")
 *  - Octave offset must match
 *  - For each non-empty option in the preset, current state must match
 *  - #1054, when the song's `presets` are given: an option another preset
 *    sets and this one does not must be at its default, as `applyPreset`
 *    leaves it (a toggle off; a choice at `choiceDefaults[name]`, or absent).
 *    `hideLyrics` is the exception: its default is the personal preference,
 *    so lyrics hidden by hand do not stop a preset that leaves lyrics alone.
 *  - Options no preset of the song mentions don't disqualify the match
 *    (#140: user toggles outside every preset's domain stay the user's)
 *  - The preset's layout names are not compared: applyPreset skips them
 *
 * Without `presets` this is the old sparse match. This is the subtitle's match
 * (`currentPresetLabel`); the lit chip uses the stricter
 * `presetLeavesChartUnchanged`.
 */
export function isPresetCurrent(
  preset: WrapperPreset,
  current: MatchState,
  presets?: WrapperPreset[],
  choiceDefaults?: Record<string, string>,
): boolean {
  if (stripMode(preset.key.toLowerCase()) !== stripMode(current.concertKey.toLowerCase())) {
    return false;
  }
  if (preset.octave !== current.octaveOffset) return false;

  const presetOpts = preset.options ?? {};
  for (const [name, value] of Object.entries(presetOpts)) {
    if (LAYOUT_NAMES.includes(name)) continue;
    if (typeof value === 'boolean') {
      const enabled = current.enabledToggles.has(name);
      if (value !== enabled) return false;
    } else {
      if (current.choiceValues[name] !== value) return false;
    }
  }

  for (const [name, kind] of siblingOnlyOptions(preset, presets)) {
    if (kind === 'toggle') {
      if (name === HIDE_LYRICS) continue;
      if (current.enabledToggles.has(name)) return false;
    } else {
      const value = current.choiceValues[name];
      if (value !== undefined && value !== choiceDefaults?.[name]) return false;
    }
  }
  return true;
}

/** The count that ranks matching presets: the most options wins. Layout names
 *  do not count: a preset never applies them (#987). */
function specificity(preset: WrapperPreset): number {
  return Object.keys(preset.options ?? {}).filter((name) => !LAYOUT_NAMES.includes(name)).length;
}

/** The modal's whole state, as a chip tap reads and writes it. */
export type ChipState = MatchState & { explicitOff?: Set<string> };

/** The toggles that are drawn on, without the layout names (a preset never
 *  touches them) and without `hideLyrics` (resolved on its own, below). */
function drawnToggles(names: Set<string>): Set<string> {
  return new Set([...names].filter((name) => name !== HIDE_LYRICS && !LAYOUT_NAMES.includes(name)));
}

function sameSet(a: Set<string>, b: Set<string>): boolean {
  return a.size === b.size && [...a].every((name) => b.has(name));
}

/** Whether lyrics are drawn hidden: an explicit Hide or Show wins, and My
 *  default (in neither set) follows the person's Hide lyrics preference. */
function lyricsHidden(
  enabledToggles: Set<string>,
  explicitOff: Set<string>,
  hideLyricsPreference: boolean,
): boolean {
  if (enabledToggles.has(HIDE_LYRICS)) return true;
  if (explicitOff.has(HIDE_LYRICS)) return false;
  return hideLyricsPreference;
}

/** Choice values with every known default filled in, so a missing choice and
 *  one at its default compare equal. */
function withDefaults(
  values: Record<string, string>,
  choiceDefaults: Record<string, string>,
): Record<string, string> {
  return { ...choiceDefaults, ...values };
}

/**
 * #1054 (controller ruling, fix round 2): true when tapping `preset` would
 * leave the CHART as it is drawn: same key and octave, same toggles on, same
 * choices, and lyrics hidden or shown the same once My default is resolved
 * through the person's Hide lyrics preference. Layout names are left out. This
 * is what a lit chip means: "a tap gives you this chart".
 *
 * So with a Show preference the plain "Standard Key" chip does not light while
 * lyrics are hidden by hand (a tap would show them), but the "with lyrics"
 * twin of Bernie's Tune does light on My default (a tap makes Show explicit,
 * the chart is the same). A change only to how the choice is stored (My
 * default to explicit) does not stop a chip lighting.
 */
export function presetLeavesChartUnchanged(
  preset: WrapperPreset,
  current: ChipState,
  presets: WrapperPreset[] | undefined,
  choiceDefaults: Record<string, string>,
  hideLyricsPreference: boolean,
): boolean {
  if (stripMode(preset.key.toLowerCase()) !== stripMode(current.concertKey.toLowerCase())) {
    return false;
  }
  if (preset.octave !== current.octaveOffset) return false;
  const explicitOff = current.explicitOff ?? new Set<string>();
  const next = applyPreset(
    preset,
    { enabledToggles: current.enabledToggles, explicitOff, choiceValues: current.choiceValues },
    presets,
    choiceDefaults,
  );
  if (!sameSet(drawnToggles(next.enabledToggles), drawnToggles(current.enabledToggles))) return false;
  if (
    lyricsHidden(next.enabledToggles, next.explicitOff, hideLyricsPreference) !==
    lyricsHidden(current.enabledToggles, explicitOff, hideLyricsPreference)
  ) {
    return false;
  }
  const before = withDefaults(current.choiceValues, choiceDefaults);
  const after = withDefaults(next.choiceValues, choiceDefaults);
  const names = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...names].every((name) => before[name] === after[name]);
}

/**
 * #1054: the index of the one chip that lights, or -1. A chip can light only
 * when tapping it would leave the chart as drawn (`presetLeavesChartUnchanged`);
 * among those the most specific wins and a tie keeps list order, so the pick
 * is deterministic. Zero lit chips is a valid answer.
 */
export function bestPresetIndex(
  presets: WrapperPreset[] | undefined,
  current: ChipState,
  choiceDefaults: Record<string, string>,
  hideLyricsPreference: boolean,
): number {
  if (!presets) return -1;
  let pick = -1;
  let pickSpecificity = -1;
  presets.forEach((p, i) => {
    if (!presetLeavesChartUnchanged(p, current, presets, choiceDefaults, hideLyricsPreference)) return;
    const s = specificity(p);
    if (s > pickSpecificity) {
      pick = i;
      pickSpecificity = s;
    }
  });
  return pick;
}

/**
 * #265: find the preset (if any) that matches the current modal state, so
 * its label can be engraved into the PDF subtitle.
 *
 * The plain Standard chart keeps a blank subtitle (#228): the base Standard
 * subtitle is the `subtitle` of the first `isStandard` preset, and an
 * `isStandard` preset carrying that same subtitle is never a candidate. An
 * `isStandard` preset with a different subtitle (a Standard-key variant such
 * as "Standard Key, Bill Evans Chords") is a candidate like any other.
 *
 * A candidate matches by `isPresetCurrent` with the song's list (#1054): an
 * option a sibling sets must be at its default, so the plain "Ella Fitzgerald
 * Key" no longer matches while Bill Evans chords are in view. Several
 * candidates can still match at once; the pick is the most specific one, the
 * one with the most keys in `options`; a tie keeps list order.
 * `choiceDefaults` is each choice's default (the song's first value); it is
 * required, since without it a choice at its default reads as a departure and
 * the label goes blank.
 *
 * This match is more lenient than the lit chip (`bestPresetIndex`): lyrics
 * hidden or shown by hand do not stop a preset that does not set `hideLyrics`,
 * because the subtitle names the key and chords, not the lyric state. So the
 * subtitle can name a preset whose chip is not lit.
 */
export function currentPresetLabel(
  presets: WrapperPreset[] | undefined,
  current: MatchState,
  choiceDefaults: Record<string, string>,
): string | undefined {
  if (!presets) return undefined;
  const baseStandardSubtitle = presets.find((p) => p.isStandard)?.subtitle;
  let pick: WrapperPreset | undefined;
  let pickSpecificity = -1;
  for (const p of presets) {
    if (p.isStandard && p.subtitle === baseStandardSubtitle) continue;
    if (!isPresetCurrent(p, current, presets, choiceDefaults)) continue;
    const s = specificity(p);
    if (s > pickSpecificity) {
      pick = p;
      pickSpecificity = s;
    }
  }
  return pick ? presetChipLabel(pick) : undefined;
}

/**
 * Apply a preset to current modal state. The preset wins on the options it
 * names.
 *
 * #1054 (ruled 2026-11-22): every option another preset of the song sets, and
 * this one does not, goes back to its default: a choice to
 * `choiceDefaults[name]` (removed when no default is known), a toggle off,
 * `hideLyrics` to My default (in neither set). So the plain "Standard Key"
 * chip undoes the Bill Evans chip, and the plain "Ella Fitzgerald Key" chip
 * drops Bill Evans chords. An option no preset of the song mentions stays as
 * the person set it (the #140 "Q2" sparse merge, kept for those).
 *
 * #987: a preset also settles the Lyrics row, so a click never leaves a stale
 * explicit choice behind. `explicitOff` holds the names written as `false`.
 *  - A preset with `hideLyrics: true` is an explicit Hide: `hideLyrics` is
 *    enabled and leaves `explicitOff`.
 *  - A preset that has a No Lyrics twin (another preset with the same chip
 *    label whose `options.hideLyrics` is true) is the "with lyrics" side of the
 *    pair: an explicit Show, `hideLyrics` goes to `explicitOff` and out of
 *    `enabledToggles`. So does a preset that says `hideLyrics: false`. The
 *    twin rule wins over the #1054 reset.
 *  - Otherwise a sibling's `hideLyrics` sends it to My default (above), and
 *    with no sibling naming it, it stays where it was.
 * Layout names are never touched, in the preset's options or in either set.
 * `presets` is the song's whole list, needed to find a twin and the siblings.
 */
export function applyPreset(
  preset: WrapperPreset,
  current: {
    enabledToggles: Set<string>;
    choiceValues: Record<string, string>;
    explicitOff?: Set<string>;
  },
  presets?: WrapperPreset[],
  choiceDefaults?: Record<string, string>,
): {
  concertKey: string;
  octaveOffset: number;
  enabledToggles: Set<string>;
  explicitOff: Set<string>;
  choiceValues: Record<string, string>;
} {
  const nextToggles = new Set(current.enabledToggles);
  const nextOff = new Set(current.explicitOff ?? []);
  const nextChoices = { ...current.choiceValues };

  for (const [name, kind] of siblingOnlyOptions(preset, presets)) {
    if (kind === 'toggle') {
      nextToggles.delete(name);
      nextOff.delete(name);
    } else if (choiceDefaults && name in choiceDefaults) {
      nextChoices[name] = choiceDefaults[name];
    } else {
      delete nextChoices[name];
    }
  }

  const presetOpts = preset.options ?? {};
  for (const [name, value] of Object.entries(presetOpts)) {
    if (LAYOUT_NAMES.includes(name)) continue;
    if (typeof value === 'boolean') {
      if (value) {
        nextToggles.add(name);
        nextOff.delete(name);
      } else {
        nextToggles.delete(name);
        // Only Lyrics has an explicit off to keep (an explicit Show).
        if (name === 'hideLyrics') nextOff.add(name);
      }
    } else {
      nextChoices[name] = value;
    }
  }

  if (presetOpts.hideLyrics === undefined && hasNoLyricsTwin(preset, presets)) {
    nextToggles.delete('hideLyrics');
    nextOff.add('hideLyrics');
  }

  return {
    concertKey: preset.key,
    octaveOffset: preset.octave,
    enabledToggles: nextToggles,
    explicitOff: nextOff,
    choiceValues: nextChoices,
  };
}

/** True when another preset has this one's chip label and `hideLyrics: true`
 *  (the same pairing `presetChipLabels` uses to tell the two chips apart). */
function hasNoLyricsTwin(preset: WrapperPreset, presets: WrapperPreset[] | undefined): boolean {
  if (!presets) return false;
  const label = presetChipLabel(preset);
  return presets.some(
    (other) => other !== preset && other.options?.hideLyrics === true && presetChipLabel(other) === label,
  );
}
