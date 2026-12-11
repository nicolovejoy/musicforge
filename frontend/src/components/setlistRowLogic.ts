// What happens when a setlist row is opened on this device (chart library
// model, stage 1). One answer, used by the row tap, Spin, prefetch and the
// offline count, so they can no longer disagree.

import type { BarstockSongSummary, SongSummary } from '@/types/catalog';
import { chartPublisher, driveFileIdOf, entryIdOfSongId, isDriveSongId, refFromRow, type RowPointer } from '@/types/chartRef';
import { capabilitiesOf, holdingKind, type HoldingKind } from '@/types/songFormat';
import { findShelfEntry, holdingOf, resolveChart, type ShelfHolding } from '@/utils/chartHolding';
import { standInFor, type StandIn, type StandInContext } from '@/utils/standInLogic';
import { pdfRowOfflineState } from '@/utils/offlinePdfLogic';
import type { DriveListingSource } from '@/storage/keptListingLogic';

/**
 * Why a row does not open. `unlisted`: a Drive file whose list has not come
 * back yet (the row says nothing). `not-held`: a Drive file this person does
 * not have. `not-openable`: nothing here opens it from a setlist, whether
 * the chart is held with no opener for its kind, or a title row matches a
 * Drive entry that cannot be used yet.
 */
export type RefuseReason = 'unlisted' | 'not-held' | 'not-openable';

export type RowRoute =
  /** A chart ref nobody here holds. Not openable; the row says where to get it. */
  | { route: 'missing'; publisher: string }
  /** A row that does not open here, for one of the reasons above: a Drive file not listed yet or not on this shelf, or a chart with no way to open it from a setlist. */
  | { route: 'refuse'; reason: RefuseReason }
  /** Rendered in the browser by the BarStock viewer. */
  | { route: 'barstock'; entry: BarstockSongSummary; kind: HoldingKind; standIn?: StandIn }
  /** A Drive-held LilyPond chart, through the render route. */
  | { route: 'render'; entry: SongSummary; kind: HoldingKind; standIn?: StandIn }
  /** An uploaded PDF, read straight from the person's Drive. */
  | { route: 'pdf'; entry: SongSummary; kind: HoldingKind; standIn?: StandIn }
  /** The generate route: a hosted LilyPond chart, or a catalog/title row with no match (rendered by title, as it always has been). */
  | { route: 'generate'; entry?: SongSummary; kind?: HoldingKind; standIn?: StandIn };

/** A route that opens. `standIn` is set when the entry is the reader's own chart of the song, standing in for the row's (chart import Phase 3, Part B). */
type OpenRoute = Exclude<RowRoute, { route: 'missing' } | { route: 'refuse' }>;

/** What finding a stand-in needs; one type, standInLogic's. Re-exported for this module's importers. */
export type { StandInContext };

/** Which open handlers the caller has. All default to present. */
export interface RowOpeners {
  barstock: boolean;
  render: boolean;
  pdf: boolean;
}

export function routeRow(
  row: RowPointer,
  shelf: readonly SongSummary[],
  can: RowOpeners = { barstock: true, render: true, pdf: true },
  ctx: { driveListed?: boolean; standIn?: StandInContext } = {},
): RowRoute {
  const ref = refFromRow(row);
  const res = resolveChart(ref, shelf);
  if (!res.held) {
    // Until this device's Drive list has come back, a drv: id may name a file
    // that is here but not listed yet, so the row must not say "get it from
    // the publisher". Once the list is known, a miss is a miss, whoever owns
    // the setlist: a copied or transferred setlist keeps drv: ids that name
    // someone else's files.
    const driveRow = ref.kind === 'drive' || (ref.kind === 'chart' && isDriveSongId(ref.songID));
    if (driveRow && ctx.driveListed === false) return { route: 'refuse', reason: 'unlisted' };
    // A chart or a Drive file this person does not hold: their own chart of
    // the song stands in when they have one (chart import Phase 3, Part B).
    // An exact match never reaches here, and a title row is never a stand-in.
    if (ref.kind === 'chart') return standInRoute(row, shelf, can, ctx.standIn) ?? { route: 'missing', publisher: res.publisher ?? chartPublisher(ref.chartId) };
    if (ref.kind === 'drive') return standInRoute(row, shelf, can, ctx.standIn) ?? { route: 'refuse', reason: 'not-held' };
    // A catalog or title row whose title matches a Drive chart this device
    // cannot use yet (a BarStock file whose text has not loaded): never the
    // backend generate route, which would render some other chart by that title.
    const entry = findShelfEntry(ref, shelf);
    if (entry && driveFileIdOf(entry.song_id) !== null) return { route: 'refuse', reason: 'not-openable' };
    // Nothing usable behind it: the PDF path by title.
    return entry ? { route: 'generate', entry } : { route: 'generate' };
  }
  return routeHolding(res.holding, can);
}

/** The stand-in a route opens, or undefined for an exact match or a row that does not open. */
export function standInOf(route: RowRoute): StandIn | undefined {
  return route.route === 'missing' || route.route === 'refuse' ? undefined : route.standIn;
}

/**
 * The reader's own chart of the song, routed as a held entry routes, with
 * `standIn` set. Null with no context, no chart of the song on the shelf, or
 * a stand-in this caller cannot open: the row then says what it said.
 */
function standInRoute(
  row: RowPointer,
  shelf: readonly SongSummary[],
  can: RowOpeners,
  ctx: StandInContext | undefined,
): OpenRoute | null {
  if (!ctx) return null;
  // A line naming one entry of a PDF with many songs by its entry id, not
  // found: on the reader's own copy of that file the entry is gone, and the
  // file's other songs on those pages must not open in its place by their
  // bytes. Another reader's file id is not on this shelf, so nothing is left out.
  const notFileId = entryIdOfSongId(row.songID) !== null ? driveFileIdOf(row.songID) : null;
  const standIn = standInFor({ title: row.songTitle, sha256: row.pdfSha256, pages: row.pdfPages, notFileId }, shelf, ctx);
  const holding = standIn ? holdingOf(standIn.entry) : null;
  if (!standIn || !holding) return null;
  const route = routeHolding(holding, can);
  return route.route === 'refuse' ? null : { ...route, standIn };
}

/** How a chart on this shelf opens from a setlist, given the caller's openers. */
function routeHolding(holding: ShelfHolding, can: RowOpeners): OpenRoute | { route: 'refuse'; reason: RefuseReason } {
  const kind = holdingKind(holding);
  const caps = capabilitiesOf(kind);
  if (!caps.opensFromSetlist) return { route: 'refuse', reason: 'not-openable' };
  switch (caps.opensWith) {
    case 'barstock-viewer':
      // holdingOf only calls a chart BarStock when isBarstockSong(entry) holds.
      if (can.barstock) return { route: 'barstock', entry: holding.entry as BarstockSongSummary, kind };
      return holding.store === 'hosted' ? { route: 'generate', entry: holding.entry, kind } : { route: 'refuse', reason: 'not-openable' };
    case 'render-route':
      return can.render ? { route: 'render', entry: holding.entry, kind } : { route: 'refuse', reason: 'not-openable' };
    case 'generate':
      return { route: 'generate', entry: holding.entry, kind };
    case 'drive-blob':
      return can.pdf ? { route: 'pdf', entry: holding.entry, kind } : { route: 'refuse', reason: 'not-openable' };
  }
}

/**
 * The key label a setlist row gets with no network. The effective item key
 * (stored, or the reader's own preference on a book) wins whenever it is not
 * empty. With none, a hosted LilyPond row or a BarStock row takes its catalog
 * row's `default_key`, the same value the cached-keys route returns and the
 * BarStock prefetch already falls back to. Null for everything else.
 *
 * `render` (a Drive-held LilyPond chart) stays null on purpose: the only row
 * that route is built for is `storedChartToSummary`'s, whose `default_key` is
 * the Core's key recorded at import, or the placeholder 'c' until then. Nothing
 * in the row says which, so it stays unlabelled until its engrave or open
 * resolves it. A device-library row (Eric's release held on the device) is a
 * hosted row and takes the `generate` branch.
 */
export function rowKeyLabel(effectiveKey: string | null | undefined, route: RowRoute): string | null {
  if (effectiveKey) return effectiveKey;
  switch (route.route) {
    case 'barstock':
      return route.entry.default_key || null;
    case 'generate':
      return route.entry?.default_key || null;
    default:
      return null;
  }
}

/** Where a row's key label came from. Labels are held per item id, never per index. */
export type RowKeySource = 'item' | 'guess' | 'resolved';
export interface RowKeyEntry {
  concertKey: string;
  from: RowKeySource;
}

/**
 * What the labelling effect leaves for one item, given the entry held for it.
 * `effectiveKey` is the item's own (stored or reader-preference) key; `guess`
 * is rowKeyLabel with no key, or null. Returns the entry to hold, or null for
 * none. An entry a fetch or an engrave resolved is never replaced by a guess,
 * so a guess cannot overrule the key the chart is drawn in; the item's own key
 * still replaces it, as it always has. An `item` or `guess` entry is replaced
 * as soon as its source no longer says the same thing, so a cleared stored key
 * falls back to the guess.
 */
export function reconcileRowKey(
  prev: RowKeyEntry | undefined,
  effectiveKey: string | null | undefined,
  guess: string | null,
): RowKeyEntry | null {
  if (effectiveKey) {
    return prev?.from === 'item' && prev.concertKey === effectiveKey ? prev : { concertKey: effectiveKey, from: 'item' };
  }
  if (prev?.from === 'resolved') return prev;
  if (guess === null) return null;
  return prev?.from === 'guess' && prev.concertKey === guess ? prev : { concertKey: guess, from: 'guess' };
}

/** Whether Spin inside a setlist may land on this row: it opens here, it is a known chart, and its kind allows Spin. */
export function rowSpins(route: RowRoute): boolean {
  if (route.route === 'missing' || route.route === 'refuse') return false;
  if (!route.entry) return false;
  return route.kind ? capabilitiesOf(route.kind).spin : true;
}

/**
 * Whether a row that would open an uploaded PDF (its own, or the reader's standing in for it) cannot: the list
 * on screen is the kept listing and the device holds no copy. `kept` goes straight to `pdfRowOfflineState`.
 */
export function routeNotSaved(route: RowRoute, kept: ReadonlySet<string> | null, source: DriveListingSource): boolean {
  return route.route === 'pdf' && pdfRowOfflineState(route.entry, kept, source) === 'notSaved';
}
