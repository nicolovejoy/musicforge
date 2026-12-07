// One entry point for drawing a LilyPond chart (render on device, Task 2.7).
// The thirteen places that used to call api.generatePDF call renderChart with
// the same values. With no renderer installed (everyone off the render switch:
// their own flag, renderFlags/<uid>, and the global doc, catalogMeta/switches,
// together) it is api.generatePDF with today's arguments, verbatim.
// App installs createChartRenderer while the score mirror is up; it engraves
// a mirrored score in the browser (the `mirror` path) and sends everything
// else to the server (the `hosted` path). The route is resolveRenderPath's.
//
// Fallback (Task 2.9): the renderer keeps the engine's health for the session
// (engineHealthAfter). A down engine sends a hosted chart to api.generatePDF
// and a Drive-only one to the ly_source route (api.renderLilypond, one pass,
// no crop); one chart's score error falls back for that chart alone, and a
// score that crashed or timed out the engine counts once toward its health and
// goes to the server for the rest of the session. Every fallback on the switch
// says so through notifyOnce. Off the switch, installed or not, a request is
// today's: a Drive one the ly_source request, the mirror unread.
//
// Crumbs (#911): on the switch every render says how it went in one console
// line, and a chart the device held (a mirrored score, or a Drive row) that
// the server drew instead sends one engrave_fallback, at most once per title
// and reason. Both go through deps.report; neither ever blocks a render.

import type { ChartOptionsRegistry, Instrument, SongSummary } from '@/types/catalog';
import type { PdfMetadata } from '@/types/app';
import type { PdfLoadSource } from '@/utils/pdfRetryLogic';
import { driveFileIdOf, driveSongId } from '@/types/chartRef';
import { allowedParamsForSong } from '@/utils/paramGate';
import { beginPdfLoadTiming } from '@/utils/pdfLoadTiming';
import { lilypondRenderInput } from '@/utils/lilypondRender';
import { resolveRenderPath } from '@/utils/renderResolver';
import { sha256Hex } from '@/utils/bundleHash';
import { getCachedPdf, putCachedPdf } from '@/components/pdfCacheStorage';
import { mirrorKeyOf, type MirroredInclude, type MirroredScore, type ScoreMirror } from '@/storage/scoreMirror';
import { engraveWithPageStarts } from '@/engine/lilypond/engraver';
import { engravingDate, generateWrapperContent } from '@/engine/lilypond/wrapperLogic';
import { chordSetLabels as chordSetLabelsOf } from '@/engine/lilypond/subtitleLogic';
import { FALLBACK, getChartOptionsRegistry } from './chartOptionsRegistry';
import { createLilyPondEngine, type LilyPondEngine } from '@/engine/lilypond/lilypondEngineClient';
import { ENGINE_BUILD, LilyPondEngineError, pageStartIncludeUrl } from '@/engine/lilypond/lilypondEngineLogic';
import {
  createFallbackDeduper,
  logTail,
  renderConsoleLine,
  type EngraveFallbackEvent,
  type FallbackReason,
  type RenderOutcome,
} from '@/utils/renderCrumbLogic';
import { api, getPersonalRenderParams, type GenerateResponse } from './api';
import { trackEngraveFallback } from './telemetry';
import { CHART_UNAVAILABLE_HERE, RENDER_FALLBACK_NOTICE } from './renderChartCopy';
import {
  ENGINE_SW_CACHE_NAME,
  ENGINE_UP,
  baseOctaveFor,
  coreFileName,
  currentIncludeToTry,
  includeForEngrave,
  ownIncludeToRetry,
  driveWonRowByTitle,
  engraveFiles,
  engraveSubtitle,
  engraveWrapperInput,
  engineHealthAfter,
  engravedCacheKey,
  hostedEntryByTitle,
  hostedRowByChartId,
  isStaleEngineCacheUrl,
  renderParamsFor,
  subtitleContextFor,
  usableChartScore,
} from './renderChartLogic';

export { baseOctaveFor } from './renderChartLogic';

export interface RenderChartRequest {
  title: string;
  /** The catalog row the site already holds; a Drive row (`drv:`) names its mirrored file. */
  entry?: SongSummary;
  chartId?: string;
  concertKey: string;
  instrument: Pick<Instrument, 'transposition' | 'clef' | 'label'>;
  octaveOffset?: number;
  params?: Record<string, string | boolean>;
  availableParams?: string[] | null;
  /** Present exactly when the site passed generatePDF a telemetry argument. */
  telemetry?: { source?: PdfLoadSource };
  /**
   * A Drive-held LilyPond chart, named even when the catalog row is gone: its
   * Core's file id, a reader for the Core's text, and the catalog base octave
   * (catalogBaseOctave) the ly_source route sends. Read only when the mirror
   * cannot draw the chart, or when no renderer is installed.
   */
  drive?: { fileId: string; readCore: () => Promise<string>; baseOctave: number };
}

export interface RenderChartResult extends GenerateResponse {
  includeVersion?: string | null;
  /** Drawn on this device by the engine (not by the server). */
  engravedHere: boolean;
  /**
   * `url` is a blob: URL this render created, engraved here or the ly_source
   * route's PDF: whoever takes the result owns it and revokes it. A
   * generatePDF URL is the server's and is never revoked.
   */
  ownsObjectUrl: boolean;
}

export interface ChartRendererDeps {
  api: Pick<typeof api, 'generatePDF' | 'renderLilypond'>;
  /** Created lazily, one per session: called at most once per renderer. */
  engine: () => LilyPondEngine;
  mirror: ScoreMirror;
  switchOn: () => boolean;
  catalog: () => readonly SongSummary[];
  /** Fetched once from pageStartIncludeUrl(). */
  pageStartInclude: () => Promise<string>;
  /** The fallback notice; the caller shows it at most once per session. */
  notifyOnce: (message: string) => void;
  /** Where the render crumbs go (#911); absent, they go nowhere. */
  report?: RenderReport;
  /**
   * True the first time a (title, reason) falls back: only then is the event
   * sent. Absent, the renderer keeps its own; the session wiring passes one
   * for the page, since App makes a new renderer when the mirror changes.
   */
  firstFallback?: (title: string, reason: FallbackReason) => boolean;
  /**
   * The Include version the provider holds now, the one a release score must
   * carry to be drawn from. Absent or undefined (an offline start) it does not
   * block a release score.
   */
  libraryIncludeVersion?: () => string | undefined;
  /**
   * Whether the device library is on (the remote off switch). Absent means on.
   * Read when a chart is rendered, never subscribed to: flipping it redraws
   * nothing that is open. Off, a release score is never drawn from (the server
   * draws, with no notice and no fallback event); a person's own copy still is.
   */
  libraryOn?: () => boolean;
  /**
   * The chord-set labels the subtitle names a chord set by (#232), read only when
   * an engrave may name one. Absent, the chart-options registry's (the
   * catalogMeta doc, else the route, else the bundled fallback), as Chart
   * Options shows them.
   */
  chordSetLabels?: () => Promise<Readonly<Record<string, string>>>;
  /**
   * Today's engraving date for the wrapper's `now` line (#232). Absent,
   * wrapperLogic's engravingDate (the day in America/Los_Angeles, as the server).
   */
  engravingDate?: () => string;
}

/** How long an engrave waits for the registry before it names chord sets from the bundled copy. */
const REGISTRY_WAIT_MS = 3000;

/**
 * The chord-set labels from the chart-options registry, as Chart Options shows
 * them. Offline, a first read of the registry can wait on Firestore; after
 * REGISTRY_WAIT_MS the bundled copy (FALLBACK) answers instead, which lacks
 * the chord sets Eric added since it was copied.
 */
async function registryChordSetLabels(): Promise<Readonly<Record<string, string>>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<ChartOptionsRegistry>((resolve) => {
    timer = setTimeout(() => resolve(FALLBACK), REGISTRY_WAIT_MS);
  });
  try {
    return chordSetLabelsOf(await Promise.race([getChartOptionsRegistry(), late]));
  } catch {
    return chordSetLabelsOf(FALLBACK);
  } finally {
    clearTimeout(timer);
  }
}

/** The render crumbs' sinks: the engrave_fallback event and the console line. */
export interface RenderReport {
  fallback(e: EngraveFallbackEvent): void;
  line(text: string): void;
}

export interface ChartRenderer {
  renderChart(req: RenderChartRequest): Promise<RenderChartResult>;
  /**
   * On the switch, a Drive file's Core text as the mirror holds it (no
   * network); undefined off the switch (the mirror is not read) or when the
   * file is not mirrored.
   */
  mirroredCoreText?(fileId: string): Promise<string | undefined>;
}

/** api.generatePDF with the site's arguments, verbatim (same arity: telemetry only when the site sent it). */
async function hostedRender(generatePDF: ChartRendererDeps['api']['generatePDF'], req: RenderChartRequest): Promise<RenderChartResult> {
  const { title, concertKey, instrument, octaveOffset, params, availableParams, telemetry } = req;
  const result = telemetry
    ? await generatePDF(title, concertKey, instrument.transposition, instrument.clef, instrument.label, octaveOffset, params, availableParams, telemetry)
    : await generatePDF(title, concertKey, instrument.transposition, instrument.clef, instrument.label, octaveOffset, params, availableParams);
  return { ...result, engravedHere: false, ownsObjectUrl: false };
}

/** The ly_source route (api.renderLilypond) for a Core's text: one pass, no crop, as a Drive chart renders today. */
async function lySourceRender(
  renderLilypond: ChartRendererDeps['api']['renderLilypond'],
  coreText: string,
  req: RenderChartRequest,
  baseOctave: number,
): Promise<RenderChartResult> {
  const startedAt = Date.now();
  const blob = await renderLilypond(lilypondRenderInput(
    coreText,
    { concertKey: req.concertKey, octaveOffset: req.octaveOffset ?? 0, params: req.params },
    req.instrument,
    baseOctave,
    req.availableParams,
  ));
  return {
    url: URL.createObjectURL(blob), cached: false, generation_time_ms: Date.now() - startedAt, engravedHere: false, ownsObjectUrl: true,
  };
}

/**
 * A Drive row's hosted twin as the entry the server renders, or undefined.
 * Pristine means the Drive copy still has its version (the mirrored score's,
 * else the row's `chart_sha256`, which an edit clears). The catalog row says
 * no hash of its own, so a pristine copy is taken to match its twin.
 */
function driveTwinEntry(row: SongSummary | undefined, score: MirroredScore | undefined): SongSummary | undefined {
  const twin = row?.hosted_twin;
  if (!row || !twin) return undefined;
  const pristine = score ? score.version !== '' : Boolean(row.chart_sha256);
  if (!pristine) return undefined;
  return { ...row, song_id: twin.song_id, title: twin.title } as SongSummary;
}

/** A mirrored score's version: its sha256, else (an edited copy) the sha256 of its text. */
async function versionOf(score: MirroredScore): Promise<string> {
  return score.version || sha256Hex(new TextEncoder().encode(score.text));
}

function httpStatusOf(err: unknown): number | undefined {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? status : undefined;
}

/**
 * Delete every service-worker cache entry under the engine path that belongs
 * to another engine build. Fail-soft: no Cache API, or one that throws, is
 * not an error.
 */
export async function purgeStaleEngineBuilds(build: string = ENGINE_BUILD): Promise<void> {
  try {
    if (typeof caches === 'undefined' || !caches) return;
    const cache = await caches.open(ENGINE_SW_CACHE_NAME);
    const stale = (await cache.keys()).filter((request) => isStaleEngineCacheUrl(request.url, build));
    await Promise.all(stale.map((request) => cache.delete(request)));
  } catch {
    // A purge that fails leaves the old build to the cache's own expiry.
  }
}

export function createChartRenderer(deps: ChartRendererDeps): ChartRenderer {
  let engine: LilyPondEngine | undefined;
  let pageStart: Promise<string> | undefined;
  let purged = false;
  let health = ENGINE_UP;
  let noticed = false;
  // The scores that crashed or timed out the engine this session, by mirror
  // key and version (#878: one chart can trap every time). Each counts once
  // toward the engine's health, and goes straight to the server after that,
  // so one sick score opened and transposed never downs the engine for the
  // rest; a revision of it (a new version under the same key) is tried again.
  const sickScores = new Set<string>();
  // Off the switch the installed renderer is today's requests, the same as
  // with no renderer installed.
  const offSwitch = createHostedOnlyRenderer(() => deps.api);
  const firstFallback = deps.firstFallback ?? createFallbackDeduper();

  const notice = () => {
    if (noticed) return;
    noticed = true;
    deps.notifyOnce(RENDER_FALLBACK_NOTICE);
  };

  const getEngine = () => (engine ??= deps.engine());
  const chordLabels = deps.chordSetLabels ?? registryChordSetLabels;
  const today = deps.engravingDate ?? (() => engravingDate());
  const getPageStart = () => {
    pageStart ??= deps.pageStartInclude().catch((err: unknown) => {
      pageStart = undefined; // a failed fetch is retried on the next engrave
      throw err;
    });
    return pageStart;
  };

  async function engrave(
    req: RenderChartRequest,
    score: MirroredScore,
    version: string,
    include: MirroredInclude,
    vocabularyEntry: SongSummary | undefined,
  ): Promise<RenderChartResult> {
    const startedAt = Date.now();
    const params = renderParamsFor(
      getPersonalRenderParams(),
      req.params,
      req.availableParams ?? allowedParamsForSong(vocabularyEntry),
    );
    const chartId = score.chartId ?? score.key;
    const baseOctave = baseOctaveFor(score, score.chartId ?? vocabularyEntry?.chart_id, deps.catalog());
    // #232: the preset label, then a hand-chosen chord set, as the server writes it. Worked out
    // before the cache lookup: a subtitle that names a chord set is part of the key.
    const { subtitle, keyed } = await engraveSubtitle(
      params,
      subtitleContextFor(vocabularyEntry, score.text, { concertKey: req.concertKey, octaveOffset: req.octaveOffset }),
      chordLabels,
    );
    // #232: every engrave writes the engraving date, so the key says so (a tag,
    // not the day): a PDF engraved before the date line is drawn again once.
    const cacheKey = engravedCacheKey({
      chartId, version, includeVersion: include.includeVersion,
      concertKey: req.concertKey, octaveOffset: req.octaveOffset, baseOctave, params, instrument: req.instrument,
      ...(keyed !== undefined ? { subtitle: keyed } : {}),
      dated: true,
    });

    let blob: Blob;
    let crop: GenerateResponse['crop'];
    let cached: boolean;
    const stored = await getCachedPdf(cacheKey);
    if (stored) {
      blob = stored.blob;
      crop = stored.metadata.crop;
      cached = true;
    } else {
      const coreFile = coreFileName(score);
      const wrapper = generateWrapperContent(engraveWrapperInput({
        coreFile,
        concertKey: req.concertKey,
        instrument: req.instrument,
        octaveOffset: req.octaveOffset,
        baseOctave,
        params,
        subtitle,
        engravedOn: today(),
      }));
      const files = engraveFiles(include, coreFile, score.text, await getPageStart());
      const out = await engraveWithPageStarts(getEngine(), { wrapper, files });
      // A transient result hid an engine failure (a later pass crashed or
      // timed out): it is not a clean compile, so it does not clear the count.
      if (!out.transient) health = engineHealthAfter(health, 'ok');
      if (!purged) {
        purged = true;
        void purgeStaleEngineBuilds();
      }
      blob = new Blob([out.pdf as BlobPart], { type: 'application/pdf' });
      crop = out.crop ?? undefined;
      cached = false;
      // A transient fallback may engrave better next time: never keep it.
      if (!out.transient) {
        const metadata: PdfMetadata = {
          songTitle: req.title,
          key: req.concertKey,
          defaultKey: vocabularyEntry?.default_key ?? req.concertKey,
          clef: req.instrument.clef,
          cached: false,
          generationTimeMs: Date.now() - startedAt,
          ...(crop ? { crop } : {}),
        };
        void putCachedPdf(cacheKey, blob, metadata, { pinned: false });
      }
    }

    const url = URL.createObjectURL(blob);
    const elapsed = Date.now() - startedAt;
    // The viewer's success timing is keyed by URL, as api.generatePDF records it.
    beginPdfLoadTiming(url, {
      title: req.title,
      source: req.telemetry?.source ?? 'tap',
      startedAt,
      generatedAt: Date.now(),
      cached,
      serverMs: elapsed,
      engravedHere: true,
    });
    return {
      url,
      cached,
      generation_time_ms: elapsed,
      ...(crop ? { crop } : {}),
      octave_offset: req.octaveOffset,
      includeVersion: include.includeVersion,
      engravedHere: true,
      ownsObjectUrl: true,
    };
  }

  return {
    async renderChart(req) {
      // The off-switch invariant, literal: today's requests, mirror untouched.
      if (!deps.switchOn()) return offSwitch.renderChart(req);
      const startedAt = Date.now();
      // A request that names only a title (a key change in Chart Options, a
      // follower): the hosted row of that title, else the Drive-won row that
      // took its place in the merged catalog. Without the second, a chart opened
      // by direct link before the Drive rows merged in goes to the server on
      // every later key change.
      const named = req.entry ?? (req.drive || req.chartId ? undefined : driveWonRowByTitle(deps.catalog(), req.title));
      const driveFileId = req.drive?.fileId ?? driveFileIdOf(named?.song_id);
      const chartId = req.chartId ?? named?.chart_id
        ?? (driveFileId ? undefined : hostedEntryByTitle(deps.catalog(), req.title)?.chart_id);

      // By chart id, a release score counts only while it is the catalog's
      // current one; a stale one leaves the server to draw (`found.behind`). With
      // the device library off none counts and the server draws (`found.off`).
      const found = driveFileId || !chartId ? undefined
        : usableChartScore(
          await deps.mirror.findByChartId(chartId),
          hostedRowByChartId(deps.catalog(), chartId),
          deps.libraryIncludeVersion?.(),
          deps.libraryOn?.() ?? true,
        );
      const score = driveFileId ? await deps.mirror.getScore(mirrorKeyOf({ id: driveFileId })) : found?.score;
      // A person's own copy stamped with another Include set than the current
      // one engraves with the current set when the device holds it (ruled
      // 2026-12-07); its text is its own, and nothing is restamped.
      const ownInclude = score?.includeVersion ? await deps.mirror.getInclude(score.includeVersion) : undefined;
      const currentVersion = currentIncludeToTry(score, deps.libraryIncludeVersion?.());
      const include = includeForEngrave(ownInclude, currentVersion ? await deps.mirror.getInclude(currentVersion) : undefined);
      // The set the last engrave attempt used (the own set, after a retry below).
      let usedInclude = include;

      // A Drive row is a hosted copy only through its hosted twin (Drive wins
      // merged it in, catalogMergeLogic), and only while the Drive copy is
      // pristine (it has a version): an edited copy is drawn from its own text.
      // A request with no entry is the hosted row of its title.
      const hostedEntry = driveFileId
        ? driveTwinEntry(named ?? deps.catalog().find((s) => s.song_id === driveSongId(driveFileId)), score)
        : (named ?? hostedEntryByTitle(deps.catalog(), req.title));
      // The server knows the twin by its own title (song identity is the title).
      const hostedReq = driveFileId && hostedEntry ? { ...req, title: hostedEntry.title } : req;

      const route = resolveRenderPath({ switchOn: true, engineOk: !health.down, entry: hostedEntry, score, include });

      // The server draws what the engine did not: the hosted copy by title,
      // else the Core through the ly_source route. This is a fallback, said
      // once when it lands; a 403 there means this person cannot be served.
      const serverRender = async (coreText: string | undefined): Promise<RenderChartResult> => {
        if (hostedEntry) return hostedRender(deps.api.generatePDF, hostedReq);
        const text = coreText ?? (await req.drive?.readCore());
        if (text === undefined) throw new Error(CHART_UNAVAILABLE_HERE, { cause: 'no-score' });
        try {
          return await lySourceRender(deps.api.renderLilypond, text, req, baseOctaveFor(score, chartId, deps.catalog()));
        } catch (err) {
          if (httpStatusOf(err) === 403) throw new Error(CHART_UNAVAILABLE_HERE, { cause: err });
          throw err;
        }
      };
      const fallBack = async (coreText: string | undefined): Promise<RenderChartResult> => {
        const result = await serverRender(coreText);
        notice();
        return result;
      };

      // Crumbs (#911). A report that throws is dropped: a crumb never blocks a render.
      const say = (outcome: RenderOutcome) => {
        try {
          deps.report?.line(renderConsoleLine(req.title, outcome));
        } catch { /* see above */ }
      };
      // The device held something it could have engraved from, and the server draws it.
      const handOff = (reason: FallbackReason, detail: { exitCode?: number; logs?: readonly string[] } = {}) => {
        say({ kind: 'fallback', reason, exitCode: detail.exitCode });
        try {
          if (!deps.report || !firstFallback(req.title, reason)) return;
          // The Core is engraved as Core/<name>.ly; a Drive-only score's name is its file id (no PII).
          const names = score ? [score.fileId, ...(score.chartId ? [] : [coreFileName(score).replace(/\.ly$/, '')])] : [];
          const tail = logTail(detail.logs ?? [], names);
          // The set the engrave used, else the one the score names (and the device lacks).
          const includeVersion = usedInclude?.includeVersion ?? score?.includeVersion;
          deps.report.fallback({
            title: req.title,
            reason,
            ...(detail.exitCode !== undefined ? { exitCode: detail.exitCode } : {}),
            ...(tail ? { logTail: tail } : {}),
            ...(includeVersion ? { includeVersion } : {}),
            engineBuild: ENGINE_BUILD,
            source: req.telemetry?.source ?? 'tap',
            ms: Date.now() - startedAt,
          });
        } catch { /* see above */ }
      };
      // Engine down, unless the Include set is what is missing.
      const heldReason = (): FallbackReason => (include ? 'engine-down' : 'no-include');

      switch (route.path) {
        case 'mirror': {
          const version = await versionOf(route.score);
          const scoreKey = `${route.score.key}\u0000${version}`;
          // A score that already crashed or timed out the engine this session.
          if (sickScores.has(scoreKey)) {
            handOff('sick-score');
            return fallBack(route.score.text);
          }
          let engraved: RenderChartResult;
          try {
            try {
              engraved = await engrave(req, route.score, version, route.include, hostedEntry ?? named);
            } catch (err) {
              // A score error under the current Include set: once more with the
              // score's own, so a score that compiled before still does.
              const own = ownIncludeToRetry(ownInclude, route.include, err instanceof LilyPondEngineError ? err.kind : undefined);
              if (!own) throw err;
              usedInclude = own;
              engraved = await engrave(req, route.score, version, own, hostedEntry ?? named);
            }
          } catch (err) {
            const engineError = err instanceof LilyPondEngineError ? err : undefined;
            const kind = engineError?.kind;
            if (kind === 'crash' || kind === 'timeout') {
              // Counted once per score (two opens in flight can both fail).
              if (!sickScores.has(scoreKey)) {
                sickScores.add(scoreKey);
                health = engineHealthAfter(health, kind);
              }
            } else if (kind) {
              health = engineHealthAfter(health, kind);
            }
            // A score error: the server compiles the same source, so only a hosted copy can help.
            if (kind === 'compile' && !hostedEntry) {
              say({ kind: 'failed-here', reason: 'compile', exitCode: engineError?.exitCode });
              throw err;
            }
            console.warn(`Engraving "${req.title}" here failed; asking the server instead:`, err);
            // An error from outside the engine (the page-start include's fetch)
            // is a load failure; its message stands in for the engine's log.
            handOff(kind ?? 'load', engineError
              ? { exitCode: engineError.exitCode, logs: engineError.logs }
              : { logs: [err instanceof Error ? err.message : String(err)] });
            return fallBack(route.score.text);
          }
          say({ kind: 'engraved', ms: Date.now() - startedAt, cached: engraved.cached });
          return engraved;
        }
        case 'hosted':
          // The engine would have drawn it but is down.
          if (health.down && score && include) {
            handOff('engine-down');
            return fallBack(undefined);
          }
          // The resolver sends a mirrored score without its Include set here
          // (the #908 case): the server draws it, with no notice, as before.
          if (score) handOff('no-include');
          else if (driveFileId) handOff('not-mirrored');
          // Catching up, or the library being off, is not a fault: no notice, no engrave_fallback.
          else say({ kind: found?.off ? 'library-off' : found?.behind ? 'library-behind' : 'not-in-library' });
          return hostedRender(deps.api.generatePDF, hostedReq);
        case 'drive-only':
          handOff(heldReason());
          return fallBack(route.score.text);
        case 'unavailable':
          // A title the catalog does not know and no Drive row: today's request by title.
          if (!driveFileId && route.reason === 'no-score') {
            say({ kind: 'not-in-library' });
            return hostedRender(deps.api.generatePDF, req);
          }
          // A score the mirror holds but cannot engrave (no include set), by
          // chart id or Drive file, or a Drive chart not mirrored yet: its Core
          // through the ly_source route.
          if (score || (driveFileId && req.drive)) {
            handOff(score ? heldReason() : 'not-mirrored');
            return fallBack(score?.text);
          }
          throw new Error(CHART_UNAVAILABLE_HERE, { cause: route.reason });
      }
    },

    async mirroredCoreText(fileId) {
      if (!deps.switchOn()) return undefined;
      return (await deps.mirror.getScore(mirrorKeyOf({ id: fileId })))?.text;
    },
  };
}

/**
 * For a site that copies the result into a blob of its own: release the
 * result's object URL once it is read (or dropped) when the render created it
 * (`ownsObjectUrl`: engraved here, or the ly_source route's PDF). A server URL
 * is left alone.
 */
export function releaseOwnedUrl(result: Pick<RenderChartResult, 'url' | 'ownsObjectUrl'>): void {
  if (result.ownsObjectUrl) URL.revokeObjectURL(result.url);
}

// Off the switch (no renderer installed, or an installed one whose switch is
// off): today's requests, a Drive chart's through the ly_source route with the
// server's own message on a refusal. The mirror is never read.
function createHostedOnlyRenderer(apiOf: () => ChartRendererDeps['api']): ChartRenderer {
  return {
    renderChart: async (req) => req.drive
      ? lySourceRender((input) => apiOf().renderLilypond(input), await req.drive.readCore(), req, req.drive.baseOctave)
      : hostedRender((...args) => apiOf().generatePDF(...args), req),
  };
}

const hostedOnly = createHostedOnlyRenderer(() => api);

let installed: ChartRenderer | null = null;

/** App installs one renderer per signed-in user while the mirror is up; null restores hosted-only. */
export function installChartRenderer(renderer: ChartRenderer | null): void {
  installed = renderer;
}

/** The thirteen call sites' entry point, and every first open of a Drive chart (Task 2.10). */
export function renderChart(req: RenderChartRequest): Promise<RenderChartResult> {
  return (installed ?? hostedOnly).renderChart(req);
}

/**
 * A Drive file's mirrored Core text while the installed renderer's switch is
 * on, else undefined (no renderer, switch off, or not mirrored). A Drive
 * chart's open reads its own key from this before it asks Drive, so a first
 * open on the switch needs no network.
 */
export async function mirroredCoreText(fileId: string): Promise<string | undefined> {
  return installed?.mirroredCoreText?.(fileId);
}

// One page session's engrave_fallback events: at most one per (title, reason),
// across the renderers App makes as the mirror changes.
const pageFallbacks = createFallbackDeduper();

const sessionReport: RenderReport = {
  fallback: trackEngraveFallback,
  line: (text) => console.info(text),
};

async function fetchPageStartInclude(): Promise<string> {
  const response = await fetch(pageStartIncludeUrl());
  if (!response.ok) throw new Error(`page-start include: HTTP ${response.status}`);
  return response.text();
}

/**
 * The browser wiring App installs: one lazily created engine for the session,
 * the page-start include from the engine directory. `dispose` stops the engine.
 */
export function createSessionChartRenderer(input: {
  mirror: ScoreMirror;
  switchOn: () => boolean;
  catalog: () => readonly SongSummary[];
  notifyOnce: (message: string) => void;
  libraryIncludeVersion?: () => string | undefined;
  libraryOn?: () => boolean;
}): { renderer: ChartRenderer; dispose: () => void } {
  let engine: LilyPondEngine | undefined;
  const renderer = createChartRenderer({
    api,
    engine: () => (engine ??= createLilyPondEngine()),
    mirror: input.mirror,
    switchOn: input.switchOn,
    catalog: input.catalog,
    pageStartInclude: fetchPageStartInclude,
    notifyOnce: input.notifyOnce,
    report: sessionReport,
    firstFallback: pageFallbacks,
    libraryIncludeVersion: input.libraryIncludeVersion,
    libraryOn: input.libraryOn,
  });
  return { renderer, dispose: () => engine?.dispose() };
}
