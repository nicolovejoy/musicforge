/**
 * The chart the chords view builds (`chordsViewChart` in chordsViewLogic.ts)
 * and the viewer opens as a derived BarStock chart. The `derivedCharts`
 * Firestore collection that once held such charts is no longer read.
 */

/** A chart derived from a LilyPond song's form file, shown as chords. */
export interface DerivedChart {
  /** `form:<core sha256>` for the chords view. */
  docId: string;
  title: string;
  chartContent: string;
  /** Concert key of the chart (the song's default). */
  defaultKey: string;
  composer: string | null;
  tempoBpm: number | null;
  timeSignature: string | null;
  sourceSongId: string | null;
  /** Converter warnings (bar-count mismatches and the like). Kept for support;
   *  the viewer doesn't surface them. */
  warnings: string[];
}
