// Pure pieces of renderChart (render on device, Task 2.7): a request turned
// into the wrapper input and the engine's files map, the base-octave
// preference, the params partition, the engraved-PDF cache key, which
// service-worker engine cache entries belong to an older engine build, and
// the engine's health for the session (Task 2.9).
// No I/O here; renderChart.ts does the lookups, the engrave and the caching.

import type { Instrument, SongSummary, WrapperPreset } from '@/types/catalog';
import { isReleaseKey, type MirroredInclude, type MirroredScore } from '@/storage/scoreMirrorLogic';
import { isDriveSongId } from '@/types/chartRef';
import { catalogBaseOctave } from '@/utils/lilypondRender';
import { normalizeKey } from '@/utils/normalizeKey';
import { filterParamsForSong } from '@/utils/paramGate';
import { mergeRenderParams, type RenderParams } from '@/utils/chartLayout';
import { renditionCacheKey } from '@/components/setlistPrefetch';
import { concertToWritten } from '@/engine/lilypond/keyArithmetic';
import { renderOctave, type WrapperInput } from '@/engine/lilypond/wrapperLogic';
import {
  chartSubtitle,
  chordSetToName,
  defaultChordSetFor,
  legacySubtitle,
  type SubtitleRender,
} from '@/engine/lilypond/subtitleLogic';
import { PAGE_START_INCLUDE_NAME } from '@/engine/lilypond/engraver';
import { ENGINE_BASE_PATH, ENGINE_BUILD, type EngineErrorKind } from '@/engine/lilypond/lilypondEngineLogic';

type InstrumentPitch = Pick<Instrument, 'transposition' | 'clef'>;

/** The Workbox runtime cache that holds the engine files (frontend/vite.config.ts). */
export const ENGINE_SW_CACHE_NAME = 'musicforge-engine-v1';

/**
 * The base octave Eric's static wrapper sets on its `whatKey` line: the
 * bundle manifest's value on the mirrored score first, then the hosted
 * catalog row with the same chart id (`catalogBaseOctave`, the fallback), else
 * 0. Under Drive-wins the hosted twin is off the shelf, so the manifest is
 * what normally answers for a mirrored chart. The manifest has one value per
 * Core, its first row's wrapper's.
 */
export function baseOctaveFor(
  score: MirroredScore | undefined,
  chartId: string | undefined,
  catalog: readonly SongSummary[],
): number {
  if (Number.isInteger(score?.baseOctave)) return score!.baseOctave!;
  return catalogBaseOctave(chartId, catalog);
}

/**
 * The Core's file name in the engine's files map: the song part of the chart
 * id (`neonscribe/all-of-me` → `all-of-me.ly`), else the Drive file id, with
 * anything a path segment cannot carry replaced.
 */
export function coreFileName(score: Pick<MirroredScore, 'chartId' | 'fileId'>): string {
  const id = score.chartId ? score.chartId.slice(score.chartId.lastIndexOf('/') + 1) : score.fileId;
  const safe = id.replace(/[^A-Za-z0-9._-]/g, '_');
  return `${safe === '' || /^\.+$/.test(safe) ? 'score' : safe}.ly`;
}

/** The wrapper for one rendition, as app.py generate_wrapper_content gets it for a standard chart. */
export function engraveWrapperInput(input: {
  coreFile: string;
  concertKey: string;
  instrument: InstrumentPitch;
  octaveOffset?: number;
  baseOctave: number;
  params?: RenderParams;
  /** engraveSubtitle's result; absent, the wrapper writes the preset label alone. */
  subtitle?: string;
  /** The engraving date (wrapperLogic engravingDate, #232); absent, no date line. */
  engravedOn?: string;
}): WrapperInput {
  const { instrument } = input;
  return {
    coreInclude: `../Core/${input.coreFile}`,
    writtenKey: concertToWritten(normalizeKey(input.concertKey), instrument.transposition),
    clef: instrument.clef,
    renderOctave: renderOctave(input.octaveOffset ?? 0, input.baseOctave, instrument.clef, 'standard'),
    ...(input.params ? { params: input.params } : {}),
    ...(input.subtitle !== undefined ? { subtitle: input.subtitle } : {}),
    ...(input.engravedOn !== undefined ? { engravedOn: input.engravedOn } : {}),
  };
}

/** What chartSubtitle needs besides the params and the labels. */
export interface SubtitleContext {
  defaultChordSet: string | null;
  presets: readonly WrapperPreset[];
  /** The render's concert key (API form) and octave offset: which preset the label names. */
  render: SubtitleRender;
}

/**
 * The subtitle context for one engrave, as app.py _subtitle_context reads it on
 * the server: the default chord set by defaultChordSetFor (the catalog row's
 * Customizer list, else the Core's own; a Drive-only score may have no row), the
 * row's presets, and the render's key and octave.
 */
export function subtitleContextFor(
  entry: Pick<SongSummary, 'available_options' | 'presets'> | undefined,
  coreText: string,
  render: { concertKey: string; octaveOffset?: number },
): SubtitleContext {
  return {
    defaultChordSet: defaultChordSetFor(entry?.available_options, () => coreText),
    presets: Array.isArray(entry?.presets) ? entry.presets : [],
    render: { concertKey: normalizeKey(render.concertKey), octaveOffset: render.octaveOffset ?? 0 },
  };
}

/**
 * The subtitle for an engrave, and whether it differs from the preset label
 * alone that the wrapper wrote before #232 (only then does it go into the
 * cache key, so every other engraved PDF keeps its key). The chord-set labels
 * are fetched only when a chord set may be named (chordSetToName), so a plain
 * chart, or one on its default chord set, never waits for the registry.
 */
export async function engraveSubtitle(
  params: RenderParams,
  context: SubtitleContext,
  labels: () => Promise<Readonly<Record<string, string>>>,
): Promise<{ subtitle: string; keyed: string | undefined }> {
  const toName = chordSetToName(params, context.defaultChordSet, context.presets, context.render);
  const chordLabels = toName ? await labels() : {};
  const subtitle = chartSubtitle(params, context.defaultChordSet, context.presets, chordLabels, context.render);
  return { subtitle, keyed: subtitle === legacySubtitle(params) ? undefined : subtitle };
}

const INCLUDE_DIR = 'Include/';

/** An Include set name as the engine reads it: under Include/, never twice. */
export function includeFileName(name: string): string {
  return name.startsWith(INCLUDE_DIR) ? name : `${INCLUDE_DIR}${name}`;
}

/**
 * The engine's files map: Include/*, Core/<file> and the page-start include (as parity.mjs builds it).
 * The bundle import stores the Include set under its bundle path minus `includes/`, so its names
 * already start with `Include/` (`Include/utilities.ily`); a bare name gets the prefix. Never
 * `Include/Include/...`: LilyPond would not find the files and exit 1 on every chart.
 */
export function engraveFiles(
  include: MirroredInclude,
  coreFile: string,
  coreText: string,
  pageStartInclude: string,
): Record<string, string> {
  const files: Record<string, string> = {};
  for (const [name, text] of Object.entries(include.files)) files[includeFileName(name)] = text;
  files[`Core/${coreFile}`] = coreText;
  files[PAGE_START_INCLUDE_NAME] = pageStartInclude;
  return files;
}

/**
 * Personal params merged under the request's, then partitioned to the song's
 * vocabulary exactly as api.generatePDF does (app.py partition_song_params):
 * a param the song does not offer never reaches the wrapper or the cache key.
 * An unknown vocabulary passes everything through (fails open, as today).
 */
export function renderParamsFor(
  personal: RenderParams,
  params: RenderParams | undefined,
  vocabulary: string[] | null | undefined,
): RenderParams {
  return filterParamsForSong(mergeRenderParams(personal, params), vocabulary) ?? {};
}

/**
 * renditionCacheKey for an engraved PDF; the concert key in API form, a
 * missing offset as 0, the wrapper's base octave (baseOctaveFor), which
 * the bundle manifest and the catalog may disagree about, and the subtitle
 * when it is not the preset label alone (engraveSubtitle's `keyed`, #232), so
 * only a chart whose subtitle changed is engraved again. The Include version
 * is already here: Eric's page-number release (#1020) re-engraves every chart.
 *
 * `dated` (#232): the wrapper wrote the engraving date. It is a tag, never the
 * day, so a PDF engraved before the date line is not served as if it had one,
 * and a dated PDF stays a hit on later days, showing the day it was engraved.
 */
export function engravedCacheKey(input: {
  chartId: string;
  version: string;
  includeVersion: string;
  concertKey: string;
  octaveOffset?: number;
  baseOctave?: number;
  params: RenderParams;
  instrument: InstrumentPitch;
  subtitle?: string;
  dated?: boolean;
}): string {
  return renditionCacheKey({
    chartId: input.chartId,
    version: input.version,
    includeVersion: input.includeVersion,
    concertKey: normalizeKey(input.concertKey),
    octaveOffset: input.octaveOffset ?? 0,
    ...(input.baseOctave ? { baseOctave: input.baseOctave } : {}),
    params: input.params,
    instrument: { transposition: input.instrument.transposition, clef: input.instrument.clef },
    ...(input.subtitle !== undefined ? { subtitle: input.subtitle } : {}),
    ...(input.dated ? { dated: true } : {}),
  });
}

/**
 * True for a service-worker cache entry under the engine path that belongs to
 * another engine build: CacheFirst never drops one on a pin bump, so the
 * previous build's ~31 MB would sit there for a year.
 */
export function isStaleEngineCacheUrl(
  url: string,
  build: string = ENGINE_BUILD,
  basePath: string = ENGINE_BASE_PATH,
): boolean {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return false;
  }
  const base = basePath.endsWith('/') ? basePath : `${basePath}/`;
  return path.startsWith(base) && !path.startsWith(`${base}${encodeURIComponent(build)}/`);
}

/** The hosted catalog row for a title (song identity is the title), never a Drive row. */
export function hostedEntryByTitle(catalog: readonly SongSummary[], title: string): SongSummary | undefined {
  return catalog.find((s) => s.title === title && !isDriveSongId(s.song_id));
}

/** The hosted catalog row for a chart id, never a Drive row. */
export function hostedRowByChartId(catalog: readonly SongSummary[], chartId: string): SongSummary | undefined {
  return catalog.find((s) => s.chart_id === chartId && !isDriveSongId(s.song_id));
}

/**
 * The score to engrave a chart from, out of the mirror's copies of it (in the
 * mirror's order). A copy of the person's own (a Drive copy, any key that is
 * not `rel:`) wins over a release score whatever the order: it is used as it is,
 * and the mirror's pristine-first order (a release score always has a version, an
 * edited Drive copy has none) is not allowed to put the release score ahead of
 * it. A release score (the owner's chart held for everyone, `rel:<chartId>`) is
 * used only when no own copy is held and it is current: its hash is the hosted
 * row's `chart_sha256`, and its Include version is the provider's (unknown, as
 * on an offline start, does not block it). A release score that is not current is
 * skipped, and `behind` says one was: the device is catching up and the server
 * draws meanwhile.
 *
 * With the device library off (`libraryOn` false, the remote off switch) no
 * release score is ever used, current or not, and `behind` is false: the server
 * draws by choice, not because the device is catching up. `off` says a release
 * score was held and passed over for that reason. A person's own copy is still
 * used. The mirror is not touched: off never deletes a release score.
 */
export function usableChartScore(
  scores: readonly MirroredScore[],
  row: Pick<SongSummary, 'chart_sha256'> | undefined,
  includeVersion: string | undefined,
  libraryOn = true,
): { score: MirroredScore | undefined; behind: boolean; off: boolean } {
  const own = scores.find((s) => !isReleaseKey(s.key));
  if (own) return { score: own, behind: false, off: false };
  if (!libraryOn) return { score: undefined, behind: false, off: scores.length > 0 };
  let behind = false;
  for (const score of scores) {
    const current = row?.chart_sha256 === score.version
      && (includeVersion === undefined || score.includeVersion === includeVersion);
    if (current) return { score, behind, off: false };
    behind = true;
  }
  return { score: undefined, behind, off: false };
}

/**
 * The current Include version to look up for a score, or undefined when the
 * score's own set is the one to engrave with (ruled 2026-12-07). It is named
 * for a person's own copy (a Drive copy: any key that is not `rel:`) that
 * carries an Include version other than the provider's current one. Include
 * versions are content hashes with no order, so "another version" is read as
 * "behind"; includeForEngrave refuses the one case that can be told apart.
 *
 * Undefined when the current version is not known (an offline start), when the
 * score names no Include set (it is not engraved here, as before), and for a
 * release score, which usableChartScore already holds to the current set.
 */
export function currentIncludeToTry(
  score: Pick<MirroredScore, 'key' | 'includeVersion'> | undefined,
  currentIncludeVersion: string | undefined,
): string | undefined {
  if (!score?.includeVersion || !currentIncludeVersion || isReleaseKey(score.key)) return undefined;
  return score.includeVersion === currentIncludeVersion ? undefined : currentIncludeVersion;
}

/**
 * The Include set an engrave uses, out of the score's own (`own`, as the mirror
 * holds it) and the current one (`current`, looked up only when
 * currentIncludeToTry named it). The current set wins when the device holds it;
 * when it does not (offline, the library not filled yet) the score's own set is
 * used as before, so no engrave that worked stops working. A score whose own
 * set is gone is engraved with the current one.
 *
 * Never an older release: a set a bundle import wrote carries its release
 * ordinal, and when both sets carry one and the current set's is the lower, the
 * score's own stays. The device library's fetch writes no ordinal, so this
 * guard seldom has both to compare.
 *
 * Only the Include files change. The score's text is never touched, and
 * neither the mirror's copy nor the Drive file is restamped.
 */
export function includeForEngrave(
  own: MirroredInclude | undefined,
  current: MirroredInclude | undefined,
): MirroredInclude | undefined {
  if (!current) return own;
  if (!own) return current;
  if (own.release !== undefined && current.release !== undefined && current.release < own.release) return own;
  return current;
}

/**
 * The score's own Include set, when an engrave under another set (the current
 * one, by includeForEngrave) ended in a score error and the own set is held:
 * the engrave is tried once more with it, so a score that compiled before the
 * current set was preferred still does. Undefined otherwise: the engrave already
 * used the own set, the own set is not on the device, or the failure was not a
 * score error (a crash or a timeout is the engine's, and is not tried twice).
 */
export function ownIncludeToRetry(
  own: MirroredInclude | undefined,
  used: MirroredInclude,
  kind: EngineErrorKind | undefined,
): MirroredInclude | undefined {
  return kind === 'compile' && own && own.includeVersion !== used.includeVersion ? own : undefined;
}

/**
 * The Drive-won row standing in for a title's hosted row: with Drive wins the
 * merged catalog drops the hosted row and its Drive copy carries `hosted_twin`
 * (catalogMergeLogic). Undefined while a hosted row of that title is still
 * listed, and for a Drive chart that merely shares the title.
 */
export function driveWonRowByTitle(catalog: readonly SongSummary[], title: string): SongSummary | undefined {
  if (hostedEntryByTitle(catalog, title)) return undefined;
  return catalog.find((s) => isDriveSongId(s.song_id) && s.hosted_twin !== undefined
    && (s.title === title || s.hosted_twin.title === title));
}

/** The engine's standing for one session (one renderer). */
export interface EngineHealth {
  readonly down: boolean;
  /** Crash or timeout failures since the last successful compile. */
  readonly failuresInARow: number;
}

export const ENGINE_UP: EngineHealth = { down: false, failuresInARow: 0 };

/** Crashes or timeouts in a row that mark the engine down. */
export const ENGINE_DOWN_AFTER = 2;

/**
 * The engine's health after one engrave: a `load` or `worker` failure marks it
 * down at once, two `crash`/`timeout` failures in a row do, a successful
 * compile clears the count. A score error (`compile`), `protocol` and
 * `disposed` say nothing about the engine. Down is for the rest of the session.
 */
export function engineHealthAfter(state: EngineHealth, outcome: EngineErrorKind | 'ok'): EngineHealth {
  if (state.down) return state;
  switch (outcome) {
    case 'ok':
      return ENGINE_UP;
    case 'load':
    case 'worker':
      return { down: true, failuresInARow: state.failuresInARow };
    case 'crash':
    case 'timeout': {
      const failuresInARow = state.failuresInARow + 1;
      return { down: failuresInARow >= ENGINE_DOWN_AFTER, failuresInARow };
    }
    default:
      return state;
  }
}
