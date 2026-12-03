// Tag-formatting helpers for any rendition "badge" UI (history cards,
// setlist rows). Centralized so chord/lyrics/voice labels and the
// is-this-the-default-value question are answered in one place.
//
// #103: surface every non-default rendition field so two renders of the
// same chart with different options become visually distinct.

import type { ChartRendition } from '@/types/chartRendition';
import type { HistoryEntry } from '@/types/history';
import type { AvailableOptions, ChartOptionsRegistry } from '@/types/catalog';
import type { ChipKind } from '@/utils/renditionChipLogic';
import { LAYOUT_PARAM_NAMES, layoutFromOptions } from '@/utils/chartLayout';
import { CHART_LAYOUT_COPY } from '@/components/chartLayoutCopy';

export interface HistoryTag {
  text: string;
  /** What the tag represents. Set explicitly at every emit site so chip
   *  shortening never depends on styling (#585 final review). */
  kind: ChipKind;
  /** The chart-options option name, for `choice` tags only. */
  option?: string;
  /** Tailwind text-color class. One token ink for every kind: the chip's
   *  text says what it is. The old per-kind hues (cyan language, sky
   *  tempo/time, emerald toggles, amber choices) were dark-theme -400 tones
   *  that measured 1.5-1.9:1 on Paper's chip (readability sweep, 2026-10-29;
   *  ruling 10 already collapsed colour-coded states to ink). */
  className: string;
}

/** The chip ink: 7.2:1 on Paper's `bg-surface` chip, 9.5:1 on Studio's. */
const TAG_INK = 'text-ink-muted';

const HIDDEN_OPTION_KEYS = new Set([
  // Reserved keys never live in `options`, but be defensive.
  'whatKey',
  'whatClef',
  'lyricsLanguage',
  'tempoBpm',
  'timeSignature',
]);

/** "hideLyrics" → "hide lyrics"; "noIntro" → "no intro". */
function humanize(name: string): string {
  return name.replace(/([A-Z])/g, ' $1').trim().toLowerCase();
}

function capitalize(s: string): string {
  return s.length === 0 ? s : s[0].toUpperCase() + s.slice(1);
}

/** Resolve a friendly label for an option name. Prefers the registry's short
 *  `label` (e.g. "Hide lyrics"), then `description`, then a humanized
 *  conversion of the camelCase key. Matches the modal wording (#140). */
function labelOption(registry: ChartOptionsRegistry | null | undefined, name: string): string {
  const def = registry?.options.find((o) => o.name === name);
  const text = def?.label ?? def?.description;
  if (text) return text.toLowerCase();
  return humanize(name);
}

/** Resolve a friendly label for a choice value. For `alternateChords`,
 *  append " chords" so the chip reads "Hal Leonard chords" instead of
 *  bare "Hal Leonard". */
function labelChoice(
  registry: ChartOptionsRegistry | null | undefined,
  optionName: string,
  choiceValue: string,
): string {
  const c = registry?.choices.find((x) => x.option === optionName && x.name === choiceValue);
  const description = c?.label ?? c?.description;
  if (description) {
    // Append " chords" only when the label doesn't already say it — Eric's
    // choices.json descriptions often end in "Chords" (e.g. "Gil Evans Chords"),
    // and the hardcoded fallbacks don't (e.g. "Hal Leonard"). Avoids "… Chords chords".
    if (optionName === 'alternateChords') {
      return /chords?\b/i.test(description) ? description : `${description} chords`;
    }
    if (optionName === 'singerGender') return `${description.toLowerCase()} voice`;
    if (optionName === 'lyricsLanguage') return description;
    return description;
  }
  // No registry entry: bare humanized fallback.
  if (optionName === 'lyricsLanguage') return capitalize(choiceValue);
  return `${humanize(optionName)}: ${choiceValue}`;
}

/** Is `value` the song's default for `optionName`? The first element of
 *  `availableOptions.choices[name]` is the song-specific default per
 *  Eric's Customizer schema. Returns false when we don't have enough
 *  context to decide (then the chip shows). */
function isDefaultChoice(
  availableOptions: AvailableOptions | null | undefined,
  optionName: string,
  value: string,
): boolean {
  const list = availableOptions?.choices?.[optionName];
  return Array.isArray(list) && list.length > 0 && list[0] === value;
}

export interface RenditionTagOptions {
  registry?: ChartOptionsRegistry | null;
  /** Song-specific defaults — used to skip chips for default values. */
  availableOptions?: AvailableOptions | null;
  /** Catalog's canonical tempo. When set, only emit a tempo chip if the
   *  rendition's tempo differs. */
  catalogTempoBpm?: number | null;
  /** Skip the tempo chip entirely — for call sites that render tempo as a
   *  dedicated always-visible badge (setlist rows). */
  omitTempo?: boolean;
  /** Catalog's canonical time signature. Same rule as tempo. */
  catalogTimeSignature?: string | null;
  /** Fallbacks for legacy history entries that lack a chartRendition. */
  fallbackLang?: string;
  fallbackTempo?: number | null;
  fallbackTimeSig?: string | null;
  /** Whether the song's defaults (availableOptions, catalog tempo/time-sig)
   *  are knowable yet. Every per-field default-check below treats "no
   *  context" as "show the chip" — correct once the catalog has loaded and
   *  genuinely has no entry for this song, but wrong while the catalog is
   *  still loading: every rendition would flash all its chips, then lose
   *  the default ones once defaults arrive a moment later (read by Nico as
   *  "my chart modifications disappearing"). Set to `false` during that
   *  loading window to suppress every chip instead. Defaults to `true` —
   *  existing callers keep today's behavior once their catalog is ready. */
  defaultsKnown?: boolean;
}

/** Build the ordered list of differentiating tags for any ChartRendition.
 *  Key and octave are NOT included — they're rendered separately on the
 *  primary line. A "tag" is emitted only when the field is set AND
 *  differs from the song's default (when defaults are known). */
export function renditionTags(
  rendition: ChartRendition | undefined,
  opts: RenditionTagOptions = {},
): HistoryTag[] {
  // Loading window: defaults aren't knowable yet, so don't guess — show
  // nothing rather than flashing every chip and retracting the default ones.
  if (opts.defaultsKnown === false) return [];

  const tags: HistoryTag[] = [];

  // lyrics language
  const lang = rendition?.lyricsLanguage ?? opts.fallbackLang;
  if (lang && !isDefaultChoice(opts.availableOptions, 'lyricsLanguage', lang)) {
    tags.push({
      text: labelChoice(opts.registry, 'lyricsLanguage', lang),
      kind: 'language',
      className: TAG_INK,
    });
  }

  // tempo override
  const tempo = rendition?.tempoBpm ?? opts.fallbackTempo;
  if (!opts.omitTempo && tempo && (opts.catalogTempoBpm == null || tempo !== opts.catalogTempoBpm)) {
    tags.push({ text: `${tempo} bpm`, kind: 'tempo', className: TAG_INK });
  }

  // time signature override
  const ts = rendition?.timeSignature ?? opts.fallbackTimeSig;
  if (ts && (opts.catalogTimeSignature == null || ts !== opts.catalogTimeSignature)) {
    tags.push({ text: ts, kind: 'timeSignature', className: TAG_INK });
  }

  // chart-options registry: toggles + choices
  if (rendition?.options) {
    for (const [k, v] of Object.entries(rendition.options)) {
      if (HIDDEN_OPTION_KEYS.has(k)) continue;
      // The three layout names show as one chip, emitted after this loop.
      if ((LAYOUT_PARAM_NAMES as readonly string[]).includes(k)) continue;
      if (v === true) {
        // Toggles default off in Eric's schema, so any `true` is non-default.
        tags.push({ text: labelOption(opts.registry, k), kind: 'toggle', className: TAG_INK });
      } else if (typeof v === 'string' && v.length > 0) {
        if (isDefaultChoice(opts.availableOptions, k, v)) continue;
        tags.push({
          text: labelChoice(opts.registry, k, v),
          kind: 'choice',
          option: k,
          className: TAG_INK,
        });
      }
      // v === false: don't surface negative state.
    }
    // One chip for the layout, last among the option chips so its place does
    // not depend on the order the keys are stored in. Spacious is the default
    // and shows nothing.
    const layout = layoutFromOptions(rendition.options);
    if (layout === 'compact' || layout === 'extraCompact') {
      tags.push({
        text: CHART_LAYOUT_COPY.levels[layout].toLowerCase(),
        kind: 'toggle',
        className: TAG_INK,
      });
    }
  }
  return tags;
}

/** History-entry wrapper. Rendition is canonical (R-4 made it required); the
 *  HistoryEntry's flat tempo/time-sig/lang fields are written by the reducer
 *  in lockstep with the rendition and not used as a fallback here. */
export function historyCardTags(
  entry: HistoryEntry,
  opts: Omit<RenditionTagOptions, 'fallbackLang' | 'fallbackTempo' | 'fallbackTimeSig'> = {},
): HistoryTag[] {
  return renditionTags(entry.chartRendition, opts);
}
