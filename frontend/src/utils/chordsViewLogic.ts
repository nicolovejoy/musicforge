// The chords view of a LilyPond chart: when it can be offered, and the BarStock
// chart a Core's form file projects to. Pure; the fetch is in
// services/deviceLibraryFetch.ts and the state is in hooks/useChordsView.ts.
import type { CoreForm } from '@/lib/coreForm';
import { formToBarstock, type FormProjectionOptions } from '@/lib/formProjectionLogic';
import { lilyToChartKey } from '@/components/chartRendering';
import type { BarstockDefaults } from '@/types/userProfile';
import type { DerivedChart } from '@/utils/derivedChart';
import { LIBRARY_ID_PREFIX } from '@/utils/deviceLibraryLogic';

const VERSION_RE = /^[0-9a-f]{64}$/;

/** A hosted chart has a form file when its version is the Core's 64-hex hash. */
export function isChordsViewAvailable(chartId: string | undefined, chartVersion: string | undefined): boolean {
  return !!chartId?.startsWith(LIBRARY_ID_PREFIX) && !!chartVersion && VERSION_RE.test(chartVersion);
}

/**
 * The versions whose form file the chords view tries for a shelf row, in order: the row's own, then its hosted
 * twin's when that is another one. A Drive copy that won over the catalog row (render on device) keeps its own
 * hash, and form files are published only for the catalog's current versions, so an older copy has none: the
 * current version's form stands in (ruled 2026-12-28), and the reader is told.
 */
export function chordsFormVersions(
  row: { chart_sha256?: string | null; hosted_twin?: { chart_sha256?: string | null } | null } | undefined,
): string[] {
  const own = row?.chart_sha256 || undefined;
  const twin = row?.hosted_twin?.chart_sha256 || undefined;
  return [own, twin !== own ? twin : undefined].filter((v): v is string => !!v);
}

/** A Core with more than one score has no one set of chords to show. */
export function isChordsViewForm(form: CoreForm): boolean {
  return !form.unresolved.includes('multi-score');
}

export function chordsViewChart(
  form: CoreForm,
  sheet: { songID?: string | null; composer?: string | null },
  options: FormProjectionOptions,
): DerivedChart {
  return {
    docId: `form:${form.coreSha256}`,
    title: form.title,
    chartContent: formToBarstock(form, options),
    defaultKey: lilyToChartKey(form.key),
    composer: sheet.composer ?? null,
    tempoBpm: form.tempoBpm,
    timeSignature: form.time,
    sourceSongId: sheet.songID ?? null,
    warnings: [],
  };
}

/** The projected text, only while the held form is the open chart's and the viewer shows a derived chart one can return from.
 *  Null when the projection throws: the viewer keeps the text it was opened with. */
export function chordsViewContent(
  held: CoreForm | null,
  viewer: { kind: string; derived?: boolean; sheetReturn?: unknown } | null,
  chartVersion: string | undefined,
  options: FormProjectionOptions,
): string | null {
  if (!held || held.coreSha256 !== chartVersion) return null;
  if (viewer?.kind !== 'barstock' || !viewer.derived || !viewer.sheetReturn) return null;
  try {
    return formToBarstock(held, options);
  } catch {
    return null;
  }
}

/** The Lyrics switch as the account stored it: on unless the literal false. */
export function resolveChordsViewLyrics(defaults: BarstockDefaults | undefined): boolean {
  return defaults?.chordsViewLyrics !== false;
}

/** The account's defaults with the Lyrics choice set: on drops the key (absent = on), off stores false. A copy. */
export function withChordsViewLyrics(defaults: BarstockDefaults | undefined, on: boolean): BarstockDefaults {
  const next = { ...defaults };
  delete next.chordsViewLyrics;
  return on ? next : { ...next, chordsViewLyrics: false };
}
