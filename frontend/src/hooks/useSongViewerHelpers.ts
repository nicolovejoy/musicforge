// Pure transforms extracted from useSongViewer.ts (#100). Keeping these out of
// the hook lets them be unit-tested directly and removes duplication across the
// open* methods. The hook stays a thin orchestration shell over these + the
// songViewerReducer.

import { lilyToChartKey } from '@/components/chartRendering';
import type { PdfMetadata } from '@/types/app';
import type { SongSummary } from '@/types/catalog';
import { renditionToGenerateParams, type ChartRendition } from '@/types/chartRendition';
import { capabilitiesOf, holdingKindOfView } from '@/types/songFormat';
import type { OpenSource, SetlistInfo, SongViewerAction } from './songViewerReducer';

/**
 * Resolve the chart-default key and the display ("view") key for a barstock
 * song. The chart's own `key:` header (if present in `chart_content`) wins as
 * the default; otherwise fall back to the chart-key form of the catalog
 * `default_key`. The view key is always the chart-key form of the requested
 * concert key.
 */
export function resolveBarstockKeys(
  song: { chart_content?: string; default_key: string },
  concertKey: string,
): { defaultKey: string; viewKey: string } {
  const keyMatch = song.chart_content?.match(/^\s*key\s*:\s*(.+)$/im);
  const defaultKey = keyMatch ? keyMatch[1].trim() : lilyToChartKey(song.default_key);
  return { defaultKey, viewKey: lilyToChartKey(concertKey) };
}

/**
 * Merge tempo / time-signature overrides onto base PDF metadata. A provided
 * value wins; a null/undefined override falls back to the base value. Returns a
 * new object — never mutates `base`. (Always-merge is behaviour-identical to
 * the previous guarded call sites because `?? base.x` reproduces the base value
 * when no override is supplied.)
 */
export function applyTempoOverrideToMetadata(
  base: PdfMetadata,
  override: { tempoBpm?: number | null; timeSignature?: string | null },
): PdfMetadata {
  return {
    ...base,
    tempoBpm: override.tempoBpm ?? base.tempoBpm,
    // Truthy (not `??`) so an empty-string override is treated as absent and
    // falls back to base — matches the original openFromHistory guard, which
    // only overrode on a non-empty time signature.
    timeSignature: override.timeSignature || base.timeSignature,
  };
}

/**
 * Whether a rendition patch changes what is ENGRAVED — the key, the octave,
 * or the params renditionToGenerateParams would send (chart options + lyrics
 * language). Tempo and time signature never are. `{}` and absent options are
 * the same chart, and option order does not matter, so a full Chart Options
 * form that repeats the current values is not render-affecting.
 * Rendition propagation review, fix round 1.
 */
export function isRenderAffectingPatch(prior: ChartRendition, patch: Partial<ChartRendition>): boolean {
  const next: ChartRendition = { ...prior, ...patch };
  if (next.concertKey !== prior.concertKey) return true;
  if ((next.octaveOffset ?? 0) !== (prior.octaveOffset ?? 0)) return true;
  return engravedParamsSignature(next) !== engravedParamsSignature(prior);
}

function engravedParamsSignature(r: ChartRendition): string {
  const params = renditionToGenerateParams(r) ?? {};
  return JSON.stringify(Object.keys(params).sort().map((k) => [k, params[k]]));
}

/**
 * Determine the `OpenSource` for a viewer open. Priority: explicit override >
 * active setlist info > on-a-setlist-route placeholder > catalog index >
 * catalog index 0. `catalogIndex` of `undefined` means "no catalog index";
 * callers using a sentinel (e.g. `indexOf` returning -1) must map it to
 * `undefined` before calling.
 */
export function resolveViewerSource(args: {
  sourceOverride?: OpenSource;
  setlistInfo: SetlistInfo | null;
  onSetlistRoute: boolean;
  catalogIndex?: number;
}): OpenSource {
  const { sourceOverride, setlistInfo, onSetlistRoute, catalogIndex } = args;
  if (sourceOverride) return sourceOverride;
  if (setlistInfo) {
    return { from: 'setlist', setlistId: setlistInfo.setlistId, itemId: setlistInfo.itemId };
  }
  if (onSetlistRoute) return { from: 'setlist', setlistId: '', itemId: '' };
  if (catalogIndex !== undefined) return { from: 'catalog', catalogIndex };
  return { from: 'catalog', catalogIndex: 0 };
}

/**
 * The open chart's index in the catalog list: by songID when the metadata has
 * one (so two uploaded PDFs of one title are told apart), else the first exact
 * title; -1 if neither. A songID no row carries falls back to the title.
 */
export function catalogIndexForOpen(
  catalog: readonly SongSummary[],
  metadata: { songID?: string | null; songTitle?: string },
): number {
  if (metadata.songID) {
    const byId = catalog.findIndex((s) => s.song_id === metadata.songID);
    if (byId >= 0) return byId;
  }
  return catalog.findIndex((s) => s.title === metadata.songTitle);
}

/**
 * Whether a pathname is inside the song-viewing context (a song route or a
 * setlist DETAIL route) for browser-back detection. `/setlist/` keeps its
 * trailing slash deliberately: a bare `startsWith('/setlist')` also matched
 * `/setlists` (the list page), so backing out of a setlist to the list kept
 * the PDF overlay open (2026-07-29).
 */
export function isSongViewerContextPath(pathname: string): boolean {
  return pathname.startsWith('/song/') || pathname.startsWith('/setlist/');
}

/**
 * What chartOpenWatch is told about an action that puts a BarStock chart on
 * screen, or null for any other action. The title goes along only for a chart
 * we host, the same gate the `song_open` beacon uses: a user-held chart's
 * title never leaves the device (docs/user-held-data.md).
 */
export function barstockOpenOf(action: SongViewerAction): { title?: string; chars: number } | null {
  if (action.type !== 'OPEN_BARSTOCK' && action.type !== 'CATALOG_NAV_BARSTOCK' && action.type !== 'SWITCH_TO_DERIVED_CHART') {
    return null;
  }
  const hosted = capabilitiesOf(holdingKindOfView({ songID: action.songID, barstock: true })).telemetry;
  return { ...(hosted ? { title: action.songTitle } : {}), chars: action.chartContent.length };
}

/** Whether `action` opens a chart, swaps the one on screen for another, or
 *  closes it. A version swap in flight lands only if no such action came
 *  between its start and its result (chart import Phase 3). In-place updates
 *  (a refresh, a rendition edit, tempo, details, setlist info) do not count. */
export function changesOpenChart(action: SongViewerAction): boolean {
  switch (action.type) {
    case 'OPEN_PDF':
    case 'OPEN_BARSTOCK':
    case 'CATALOG_NAV_PDF':
    case 'CATALOG_NAV_BARSTOCK':
    case 'SWITCH_TO_DERIVED_CHART':
    case 'SWITCH_TO_SHEET':
    case 'CLOSE':
    case 'BROWSER_NAVIGATED_AWAY':
      return true;
    default:
      return false;
  }
}
