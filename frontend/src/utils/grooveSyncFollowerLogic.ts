// What a Groove Sync follower opens for the leader's current song (#683;
// docs/superpowers/specs/2026-10-11-groove-sync-chart-ref-design.md,
// "Follower"). The follower opens their own copy of the leader's chart, found
// by its reference through the stage 1 resolver, or is told why they cannot.
// Pure: no services, no Firebase.

import type { CatalogStatus } from '@/hooks/catalogStatusLogic';
import type { CoreForm } from '@/lib/coreForm';
import type { SharedSong } from '@/services/grooveSyncService';
import type { ConnectionStatus } from '@/storage/driveConnectionLogic';
import { isDriveLilypondSong, isUploadedPdfSong, type BarstockSongSummary, type SongSummary } from '@/types/catalog';
import { isDriveSongId, type HoldingStore } from '@/types/chartRef';
import { capabilitiesOf, holdingKind, type HoldingKind } from '@/types/songFormat';
import { holdingOf, resolveChart, type ShelfHolding } from './chartHolding';
import { chordsViewChart, isChordsViewAvailable, isChordsViewForm } from './chordsViewLogic';
import type { DerivedChartLookup } from './derivedChart';
import { normalizeKeyToApi } from './keyConvert';
import { standInFor, type StandIn, type StandInContext } from './standInLogic';
import {
  buildFollowerSongKey,
  derivedChartAsBarstockSong,
  findCatalogSongByTitle,
  isUserHeldSong,
  resolveFollowerChartSource,
} from './grooveSyncHelpers';

/** What the follower opens. A `standIn` on `native`, `generate`, `render` or `drive-pdf`: the leader's chart is
 *  not held, and this is the follower's own chart of the same song (rule 6, chart import Phase 3, Part B). */
export type FollowerChart =
  /** User-held, not on the shelf, and the shelf is not ready yet: "Checking your library…". */
  | { kind: 'pending' }
  /** User-held and not on a ready shelf, or user-held with no id, and no uploaded PDF with the leader's hash.
   *  `publisher` is set when there is an id. */
  | { kind: 'not-held'; publisher?: string }
  /** BarStock text on the shelf, hosted or Drive: rendered in the browser. */
  | { kind: 'native'; entry: BarstockSongSummary; holdingKind: HoldingKind; differs: boolean; standIn?: StandIn }
  /** A hosted LilyPond row read from `derivedCharts` (#272). No resolver returns it since #1087: a
   *  leader on the chords view is followed from the form file (`chords`). */
  | { kind: 'derived'; entry: SongSummary; lookup: DerivedChartLookup; holdingKind: HoldingKind }
  /** The leader is on the chords view of a LilyPond chart the follower holds (#1087): the same form file, by the
   *  leader's Core hash. `fallback` is what the follower opens when the form cannot be had. */
  | { kind: 'chords'; entry: SongSummary; sha256: string; holdingKind: HoldingKind; fallback: FollowerChart }
  /** The generate route, keyed by title on the server. No entry: a hosted song the shelf does not have. */
  | { kind: 'generate'; entry?: SongSummary; holdingKind?: HoldingKind; standIn?: StandIn }
  /** A Drive LilyPond chart: the follower's own Core text through the render route. */
  | { kind: 'render'; entry: SongSummary; holdingKind: HoldingKind; differs: boolean; standIn?: StandIn }
  /** An uploaded PDF read from the follower's own Drive. */
  | { kind: 'drive-pdf'; entry: SongSummary; holdingKind: HoldingKind; differs: boolean; standIn?: StandIn };

/**
 * Whether a shelf entry is a copy in `store`. A Drive row that won over its
 * hosted twin (render switch, driveWins) is in both: it stands in for the
 * hosted row the merge dropped, so a hosted song opens it at once.
 */
function inStore(entry: SongSummary, store: HoldingStore): boolean {
  if (!isDriveSongId(entry.song_id)) return store === 'hosted';
  return store === 'drive' || !!entry.hosted_twin;
}

/**
 * The shelf entries the resolver may pick for an id (rule 2): the copies in
 * the leader's store when the follower has a usable one there. Otherwise,
 * once the shelf is ready, any usable copy, else every entry with the id (an
 * unusable match resolves to not held, never to a crash). Before the shelf is
 * ready the pool is empty instead: the leader's store may not have landed yet
 * (the Drive list, or the API catalog), and opening the other store's copy
 * would show one chart and swap to another a moment later. Title never widens
 * the pool.
 */
function sameChartPool(
  shelf: readonly SongSummary[],
  chartId: string,
  leaderStore: HoldingStore,
  shelfReady: boolean
): SongSummary[] {
  const sameChart = shelf.filter((s) => s.chart_id === chartId);
  const usable = sameChart.filter((s) => holdingOf(s) !== null);
  const inLeaderStore = usable.filter((s) => inStore(s, leaderStore));
  if (inLeaderStore.length > 0) return inLeaderStore;
  if (!shelfReady) return [];
  return usable.length > 0 ? usable : sameChart;
}

/** Rule 5: only a Drive copy can differ, and only when both versions are known. Unknown is not "differs". */
function copyDiffers(song: SharedSong, holding: ShelfHolding): boolean {
  return holding.store === 'drive' && !!song.version && !!holding.version && song.version !== holding.version;
}

/** The leader's Core hash when it shares a chords view of one of Eric's charts, else null. */
export function chordsViewShareHash(song: Pick<SharedSong, 'source' | 'view' | 'chartId' | 'version'>): string | null {
  return song.source === 'barstock' && song.view === 'chords' && isChordsViewAvailable(song.chartId, song.version)
    ? song.version ?? null
    : null;
}

/** A held copy, opened the way the capability table says its kind opens. `orChords` wraps a LilyPond outcome. */
function opensAs(
  holding: ShelfHolding,
  differs: boolean,
  orChords: (fallback: FollowerChart) => FollowerChart = (fallback) => fallback,
): FollowerChart {
  const kind = holdingKind(holding);
  const { entry } = holding;
  switch (capabilitiesOf(kind).opensWith) {
    case 'barstock-viewer':
      // holdingOf gives the BarStock form only to an entry isBarstockSong accepts.
      return { kind: 'native', entry: entry as BarstockSongSummary, holdingKind: kind, differs };
    case 'generate':
      return orChords({ kind: 'generate', entry, holdingKind: kind });
    case 'render-route':
      return orChords({ kind: 'render', entry, holdingKind: kind, differs });
    case 'drive-blob':
      return { kind: 'drive-pdf', entry, holdingKind: kind, differs };
  }
}

/** The leader's copy, held: opened as its kind opens, `differs` by rule 5. */
function fromHolding(song: SharedSong, holding: ShelfHolding): FollowerChart {
  // A LilyPond copy the leader shows as chords is followed from the form file; what it opens
  // without the form is its fallback (#1087).
  const orChords = (fallback: FollowerChart): FollowerChart => {
    const sha256 = chordsViewShareHash(song);
    return sha256 ? { kind: 'chords', entry: holding.entry, sha256, holdingKind: holdingKind(holding), fallback } : fallback;
  };
  return opensAs(holding, copyDiffers(song, holding), orChords);
}

/** How the stand-in is picked: Part A's order (`usePreferredVersion`'s `pick`) and the follower's uid. One type, standInLogic's. */
export type { StandInContext };

/**
 * Rule 6 (chart import Phase 3, Part B): where the leader's user-held chart is not held on a ready shelf, the
 * follower's own chart of the same song, by Part A's order. It opens as its kind opens, never differing and never
 * as the chords view (another chart: the leader's form is not its form), with the stand-in on it. The hash step is
 * `pdfByHash`, already tried, so only the song is looked for here. Null: still not held.
 */
function standInChart(song: SharedSong, shelf: readonly SongSummary[], ctx: StandInContext | undefined): FollowerChart | null {
  if (!ctx) return null;
  const standIn = standInFor({ title: song.title, theirKey: song.concertKey || null }, shelf, ctx);
  const holding = standIn ? holdingOf(standIn.entry) : null; // standInFor offers only usable entries
  if (!standIn || !holding) return null;
  const chart = opensAs(holding, false);
  // opensAs with no chords wrapper returns only these four kinds; the null branch narrows the type and is never taken.
  return chart.kind === 'native' || chart.kind === 'generate' || chart.kind === 'render' || chart.kind === 'drive-pdf'
    ? { ...chart, standIn }
    : null;
}

/**
 * The key a stand-in opens at: an uploaded PDF's own key first (API form; null with none), since a PDF is drawn
 * in the key it is in and History records that; else the leader's when it is not empty; else the stand-in's own
 * (null for a Drive LilyPond chart, whose Core carries it; its catalog `default_key` otherwise). `song` is
 * whatever key the load path reads for the leader. A PDF never loads at a key, so only History reads its answer.
 */
export function standInOpenKey(song: Pick<SharedSong, 'concertKey'>, entry: SongSummary): string | null {
  if (isUploadedPdfSong(entry)) return entry.default_key ? normalizeKeyToApi(entry.default_key) : null;
  if (song.concertKey) return song.concertKey;
  if (isDriveLilypondSong(entry)) return null;
  return entry.default_key || null;
}

/**
 * The chords view as the barstock row the follower's native path draws: the leader's projection of the
 * form, the follower's own Lyrics choice. Null for a form the view refuses (more than one score) or a
 * projection that throws.
 */
export function followerChordsSong(entry: SongSummary, form: CoreForm, lyrics: boolean): BarstockSongSummary | null {
  if (!isChordsViewForm(form)) return null;
  try {
    return derivedChartAsBarstockSong(
      entry,
      chordsViewChart(form, { songID: entry.song_id, composer: entry.composer }, { lyrics })
    );
  } catch {
    return null;
  }
}

/** A chords outcome whose form settled with no chart becomes its fallback; anything else is returned as it is. */
export function followerChartAfterForm(
  chart: FollowerChart | null,
  form: { pending: boolean; song: BarstockSongSummary | null }
): FollowerChart | null {
  return chart?.kind === 'chords' && !form.pending && !form.song ? chart.fallback : chart;
}

/** The follower's uploaded PDF with the leader's bytes (Decision 10): a `source: 'pdf'` share with a `version`,
 *  matched against Drive PDF rows' chart_sha256 — the one with the leader's title first, else the first in shelf
 *  order. Null when the share is not a PDF, has no version, or nothing matches. */
export function pdfByHash(song: Pick<SharedSong, 'source' | 'version' | 'title'>, shelf: readonly SongSummary[]): FollowerChart | null {
  if (song.source !== 'pdf' || !song.version) return null;
  const sameBytes = shelf.filter((s) => isUploadedPdfSong(s) && s.chart_sha256 === song.version);
  const entry = sameBytes.find((s) => s.title === song.title) ?? sameBytes[0];
  const holding = entry ? holdingOf(entry) : null;
  if (!holding) return null;
  // The same bytes, so never "differs" (rule 5 would say the same: both versions known and equal).
  return { kind: 'drive-pdf', entry: holding.entry, holdingKind: holdingKind(holding), differs: false };
}

/**
 * Rule 4: a hosted song with no id takes the pre-#683 title path, over hosted
 * entries only, so it can never land on the follower's same-titled Drive chart.
 */
function resolveByTitle(song: SharedSong, shelf: readonly SongSummary[]): FollowerChart {
  const hosted = shelf.filter((s) => !isDriveSongId(s.song_id));
  const match = findCatalogSongByTitle(hosted, song.title);
  if (!match) return { kind: 'generate' };
  const source = resolveFollowerChartSource(song.source, match);
  if (source.kind === 'native') return { kind: 'native', entry: source.song, holdingKind: 'hosted:barstock', differs: false };
  const holding = holdingOf(match); // a hosted entry is always a holding
  return holding ? { kind: 'generate', entry: match, holdingKind: holdingKind(holding) } : { kind: 'generate' };
}

export interface FollowerShelfSignals {
  /** `useCatalog`: the current Drive store has listed, or there is no Drive to wait for. */
  driveListed: boolean;
  /** `useStorage().status`. */
  storageStatus: ConnectionStatus;
  /** `useCatalog`: the last Drive list failed (null when it did not, or there is no store). */
  driveListError: string | null;
  /** `useCatalog`: the API catalog fetch. */
  catalogStatus: CatalogStatus;
}

/**
 * The follower's `shelfReady` (plan premise 1): the Drive half has settled and
 * the API catalog has settled. A shelf that cannot list is settled for this
 * purpose: storage in `'error'` (a token refresh failed; the store is gone
 * until the user reconnects) and a failed list both leave `driveListed` false
 * for as long as they last, and waiting on them would leave the follower on
 * "Checking your library…" for ever. Settled, the follower says "You don't
 * have this chart"; if the Drive comes back and the chart is on it, the
 * resolution changes, so does the load key, and the chart opens by itself.
 */
export function followerShelfReady({ driveListed, storageStatus, driveListError, catalogStatus }: FollowerShelfSignals): boolean {
  return (driveListed || storageStatus === 'error' || driveListError !== null) && catalogStatus !== 'loading';
}

/**
 * What the follower opens for the leader's song, from their own shelf.
 *
 * - With a `chartId`: resolved by id through `resolveChart` (rule 1; the
 *   leader's title only breaks a tie between entries carrying the id), the
 *   copy in the leader's store first (rule 2). The other store's copy is a
 *   fallback only once the shelf is ready: until then a song with no usable
 *   copy in the leader's store is resolved as if the follower held none.
 *   Not held: a user-held song is pending until the shelf is ready, then not
 *   held; a hosted one still opens through the generate route by title
 *   (rule 3: a degraded catalog must not cost the follower hosted charts).
 * - User-held with no id: an uploaded PDF the follower holds with the leader's
 *   bytes (`pdfByHash`, Decision 10); else, for a PDF share with a hash or
 *   whenever `standIn` is given, pending until the shelf is ready; else not held. Nothing else is that
 *   chart: it has never left the leader's Drive (#683 ruling 6). Another chart
 *   of the song can only stand in for it (below).
 * - User-held with an id that is not held: `pdfByHash` too, before pending or
 *   not held.
 * - Hosted with no id: the title path over hosted entries (rule 4).
 * - With `standIn` (rule 6, chart import Phase 3, Part B): wherever the above says not held on a ready shelf, the
 *   follower's own chart of the same song when they hold one (`standInChart`). Never at pending; never over an
 *   exact match (the id, then the same bytes).
 *
 * `shelfReady`: the follower's merged catalog has its Drive list (or the
 * Drive cannot list) and the API catalog has settled (`followerShelfReady`).
 */
export function resolveFollowerChart(
  song: SharedSong | null | undefined,
  shelf: readonly SongSummary[],
  shelfReady: boolean,
  standIn?: StandInContext
): FollowerChart | null {
  if (!song) return null;
  const userHeld = isUserHeldSong(song);
  // Rule 6: only where the leader's chart is not held, and only on a ready shelf (the exact chart may still land).
  const notHeld = (outcome: Extract<FollowerChart, { kind: 'not-held' }>): FollowerChart =>
    (shelfReady ? standInChart(song, shelf, standIn) : null) ?? outcome;
  if (!song.chartId) {
    if (!userHeld) return resolveByTitle(song, shelf);
    const byHash = pdfByHash(song, shelf);
    if (byHash) return byHash;
    // A PDF's hash can still land with the Drive list, and with `standIn` a chart of the song can (rule 6, Decision 8):
    // wait on "Checking your library…". Anything else with no id can never match.
    if (!shelfReady && (standIn || (song.source === 'pdf' && song.version))) return { kind: 'pending' };
    return notHeld({ kind: 'not-held' });
  }

  const pool = sameChartPool(shelf, song.chartId, userHeld ? 'drive' : 'hosted', shelfReady);
  const res = resolveChart({ kind: 'chart', chartId: song.chartId, title: song.title }, pool);
  if (res.held) return fromHolding(song, res.holding);
  if (!userHeld) return { kind: 'generate' };
  const byHash = pdfByHash(song, shelf);
  if (byHash) return byHash;
  if (!shelfReady) return { kind: 'pending' };
  return notHeld({ kind: 'not-held', ...(res.publisher ? { publisher: res.publisher } : {}) });
}

/**
 * The follower's load guard key: the song key (page turns and heartbeats do
 * not change it) plus the resolution's kind and entry, so a song that goes
 * from pending to held when the Drive list arrives loads with no song change.
 *
 * A `generate` resolution adds the title it asks the route for (its entry's
 * title, else the leader's), never its entry: a hosted song resolves to
 * generate with no entry while the API catalog loads and to generate with the
 * entry once it lands, and when the entry has the leader's title both fetch
 * the same PDF from the same title-keyed route. Keying on the entry would
 * fetch it twice (before #683 the key never changed when the catalog landed;
 * the load reads the entry's param gate through a latest-value ref instead).
 * An entry under another title is another request, so it reloads.
 */
export function followerLoadKey(song: SharedSong | null | undefined, chart: FollowerChart | null): string | null {
  const songKey = buildFollowerSongKey(song);
  if (!song || songKey === null) return null;
  const target = chart?.kind === 'generate'
    ? chart.entry?.title ?? song.title
    : chart && 'entry' in chart ? chart.entry.song_id ?? '' : '';
  return `${songKey}|${chart?.kind ?? ''}|${target}`;
}

export interface FollowedViewRecording {
  /** Write the History row a tap on this chart writes. */
  history: boolean;
  /** Send `song_open` and load-failure beacons (the holding kind's `telemetry` capability). */
  telemetry: boolean;
  /** The follower's own copy's title: what a tap on that chart records. Absent for a hosted song opened by title. */
  title?: string;
  /** The follower's own copy's song id, so History names the chart that opened, not a same-titled one. */
  songID?: string;
}

/**
 * Whether a followed view lands in History and telemetry. A chart the
 * follower does not hold records nothing; a held one records what a tap on it
 * records, and reports only when its kind reports (user-held charts never do).
 */
export function followedViewRecording(chart: FollowerChart | null): FollowedViewRecording {
  if (!chart || chart.kind === 'pending' || chart.kind === 'not-held') return { history: false, telemetry: false };
  if (!chart.entry) return { history: true, telemetry: true }; // hosted, by title, as before #683
  const telemetry = chart.holdingKind ? capabilitiesOf(chart.holdingKind).telemetry : true;
  return { history: true, telemetry, title: chart.entry.title, ...(chart.entry.song_id ? { songID: chart.entry.song_id } : {}) };
}
